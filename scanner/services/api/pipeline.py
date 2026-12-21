"""Wires vision + OCR + consistency into one scan. Spec §3, §5, §7."""

from __future__ import annotations

import logging
import math
import os
import re
import threading
import time
import uuid

from services.api.schemas import (
    CaptureQuality,
    CompositionSource,
    FabricTypeAnswer,
    FaultModel,
    FaultRegionModel,
    FiberComponent,
    FlagModel,
    GarmentPrediction,
    HeadPrediction,
    Outcome,
    ScanResult,
    StatedComposition,
)
from services.consistency.engine import evaluate, yarn_advice
from services.ocr.parser import parse_composition
from services.vision.errors import UnsupportedImage
from services.vision.predictor import (
    NO_FABRIC_FOUND,
    FaultOutput,
    HeadOutput,
    Note,
    Predictor,
    VisionOutput,
    fabric_type_answer,
    structure_answer,
)

log = logging.getLogger(__name__)

#: Seconds one scan may wait for its models. The app's client gives up after 120 s, so the
#: server answers first with an honest "not sure" (flag TIMEOUT) instead of letting it hang.
#: 0 or less waits forever. Override with TEXPILOT_SCAN_TIMEOUT_S.
DEFAULT_SCAN_TIMEOUT_S = 90.0
#: Timed-out model calls that may still be running before new scans are refused straight away.
#: Python cannot kill a thread, so without this cap a stuck GPU would collect one per request.
MAX_STRANDED = 2
TIMEOUT = "TIMEOUT"
_stranded = 0
_stranded_lock = threading.Lock()


def scan_timeout_s() -> float | None:
    raw = os.environ.get("TEXPILOT_SCAN_TIMEOUT_S")
    try:
        value = DEFAULT_SCAN_TIMEOUT_S if raw is None or not raw.strip() else float(raw)
    except ValueError:
        log.warning(
            "TEXPILOT_SCAN_TIMEOUT_S=%r is not a number; using %s s", raw, DEFAULT_SCAN_TIMEOUT_S
        )
        value = DEFAULT_SCAN_TIMEOUT_S
    if not math.isfinite(value):
        log.warning(
            "TEXPILOT_SCAN_TIMEOUT_S=%r is not finite; using %s s", raw, DEFAULT_SCAN_TIMEOUT_S
        )
        value = DEFAULT_SCAN_TIMEOUT_S
    return value if value > 0 else None


def stranded_calls() -> int:
    return _stranded


class _Job:
    """One call on a daemon thread that the request can stop waiting for.

    A call still running when its request gives up is "stranded": it is counted until it
    returns, and its late result is thrown away.
    """

    def __init__(self, fn):
        self._fn = fn
        self._done = threading.Event()
        self._abandoned = False
        self._value = None
        self._error: BaseException | None = None
        threading.Thread(target=self._run, name="scan-job", daemon=True).start()

    def _run(self) -> None:
        global _stranded
        try:
            self._value = self._fn()
        except BaseException as e:  # noqa: BLE001 -- re-raised in the request thread
            self._error = e
        finally:
            with _stranded_lock:
                self._done.set()
                if self._abandoned:
                    _stranded -= 1

    def wait(self, timeout: float | None) -> bool:
        """True when the call finished in time; otherwise it is stranded and counted."""
        global _stranded
        if self._done.wait(timeout):
            return True
        with _stranded_lock:
            if self._done.is_set():
                return True
            self._abandoned = True
            _stranded += 1
        return False

    def result(self):
        if self._error is not None:
            raise self._error
        return self._value


def _remaining(deadline: float | None) -> float | None:
    return None if deadline is None else max(0.0, deadline - time.monotonic())


_REASONS = {
    "NO_LABEL_TEXT": ("NO_LABEL_TEXT", "No composition text found in the label photo."),
    "UNREADABLE": (
        "LABEL_UNREADABLE",
        "Label text was found, but no single valid composition could be read.",
    ),
}


def _head(out: HeadOutput | None) -> HeadPrediction | None:
    if out is None:
        return None
    return HeadPrediction(label=out.label, confidence=out.confidence, topk=out.topk)


def _info(code: str, message: str) -> FlagModel:
    return FlagModel(code=code, message=message, severity="info")


def _fault(out: FaultOutput | None, quality: dict | None = None) -> FaultModel | None:
    if out is None:
        return None
    from services.vision.fault_verdict import fault_verdict

    v = fault_verdict(out, quality)
    return FaultModel(
        score=out.score,
        is_fault=out.is_fault,
        threshold=out.threshold,
        regions=[
            FaultRegionModel(
                box=r.box,
                score=r.score,
                type=r.type,
                type_confidence=r.type_confidence,
                found_by=r.found_by,
            )
            for r in out.regions
        ],
        heatmap_png_b64=out.heatmap_png_b64,
        model_version=out.model_version,
        skipped_reason=out.skipped_reason,
        reference=out.reference,
        verdict=v.verdict if v else None,
        verdict_text=v.text if v else None,
        confidence=v.confidence if v else None,
        retake_reasons=list(v.retake_reasons) if v else [],
        checked_by=list(v.checked_by) if v else [],
        verdict_note=v.note if v else None,
        pattern_score=out.pattern_score,
        pattern_threshold=out.pattern_threshold,
        hints=[
            FaultRegionModel(box=r.box, score=r.score, found_by="pattern", hint=True)
            for r in out.hints
        ],
    )


def _fault_flags(out: FaultOutput | None) -> list[FlagModel]:
    if out is None or not out.is_fault:
        return []
    if out.reference == "self_relative":
        message = (
            f"Possible fabric fault: a spot unlike the rest of the cloth (score {out.score:.2f})"
        )
        return [FlagModel(code="FAULT_DETECTED", message=message, severity="medium")]
    top = max(out.regions, key=lambda r: r.score, default=None)
    kind = top.type if top is not None and top.type else "unknown type"
    message = f"Possible fabric fault: {kind} (score {out.score:.2f})"
    return [FlagModel(code="FAULT_DETECTED", message=message, severity="medium")]


def _read_label(ocr, label_image: bytes, flags: list[FlagModel]):
    from services.ocr.extract import read_composition
    from services.vision.imageio import decode_image

    try:
        image = decode_image(label_image)
    except UnsupportedImage:
        flags.append(_info("LABEL_UNREADABLE", "The label photo could not be read."))
        return None
    try:
        return read_composition(ocr, image)
    except Exception as e:  # noqa: BLE001 -- a failing engine abstains, it does not 500
        log.exception("OCR failed")
        flags.append(_info("COMPONENT_FAILED", f"OCR engine failed: {type(e).__name__}"))
        return None


def stated_composition(label_text, label_image, ocr, notes: list[FlagModel]):
    """(fibres, StatedComposition) from typed label text (wins: a human correction) or a label
    photo read by OCR; explains in ``notes`` when a photo gave nothing usable."""
    if label_text:
        main_text = re.split(
            r"\b(?:lining|trim|rib|filling|padding|pocketing|contrast)\b",
            label_text,
            maxsplit=1,
            flags=re.IGNORECASE,
        )[0]
        composition = parse_composition(main_text)
        if composition is not None:
            return composition, StatedComposition(
                source=CompositionSource.CARE_LABEL,
                fibers=[FiberComponent(name=c.name, pct=c.pct) for c in composition],
            )
        notes.append(
            _info(
                "LABEL_TEXT_UNREADABLE",
                "The typed label text could not be read as fibre percentages.",
            )
        )
    if label_image is not None and ocr is not None:
        ex = _read_label(ocr, label_image, notes)
        if ex is not None and ex.fibers:
            return ex.fibers, StatedComposition(
                source=CompositionSource.CARE_LABEL,
                fibers=[FiberComponent(name=c.name, pct=c.pct) for c in ex.fibers],
                ocr_confidence=ex.confidence,
                section=ex.section,
            )
        if ex is not None and ex.reason in _REASONS:
            notes.append(_info(*_REASONS[ex.reason]))
    return None, StatedComposition()


def run_scan(
    predictor: Predictor,
    surface_image: bytes,
    label_text: str | None = None,
    *,
    flat_fabric: bool = False,
    label_image: bytes | None = None,
    ocr=None,
    model_version: str = "stub-0",
    fault_fabric: str | None = None,
) -> ScanResult:
    """``fault_fabric`` (already checked by the API) goes to the predictor for this scan only."""
    start = time.perf_counter()
    label_notes: list[FlagModel] = []
    label_ms = 0.0

    def read_label():
        nonlocal label_ms
        t = time.perf_counter()
        out = stated_composition(label_text, label_image, ocr, label_notes)
        label_ms = round(1000 * (time.perf_counter() - t), 1)
        return out

    timeout = scan_timeout_s()
    deadline = None if timeout is None else time.monotonic() + timeout
    if stranded_calls() >= MAX_STRANDED:
        # The models are still stuck on earlier scans: answer now rather than queue behind them.
        note = Note(TIMEOUT, "the models are still busy with earlier scans that ran out of time")
        return _timed_out(
            vision_note=note, flat_fabric=flat_fabric, start=start, model_version=model_version
        )

    # The label reader is a separate OCR process, so it runs while the vision models do.
    label_job = _Job(read_label)
    # Only the keywords a scan uses are passed, so a predictor without them still works.
    options: dict = {}
    if flat_fabric:
        options["flat_fabric"] = True
    if fault_fabric is not None:
        options["fault_fabric"] = fault_fabric
    vision_job = _Job(lambda: predictor.predict(surface_image, **options))
    if not vision_job.wait(_remaining(deadline)):
        log.error("vision predictor gave no answer within %s s", timeout)
        note = Note(TIMEOUT, f"the vision models gave no answer within {timeout:g} s")
        vision = VisionOutput(None, None, None, notes=(note,))
    else:
        try:
            vision = vision_job.result()
        except UnsupportedImage:
            raise
        except Exception as e:  # noqa: BLE001 -- a crashed model abstains; a 500 is retried forever
            log.exception("vision predictor failed")
            note = Note("COMPONENT_FAILED", f"vision predictor failed: {type(e).__name__}")
            vision = VisionOutput(None, None, None, notes=(note,))
    notes = [_info(n.code, n.message) for n in vision.notes]
    timings = dict(vision.timings_ms)
    no_fabric = next((flag for flag in notes if flag.code == NO_FABRIC_FOUND), None)
    if no_fabric is not None:
        # The label cannot change "no fabric", so its reader is left to finish on its own.
        verdict = evaluate(vision, None)
        timings["total"] = round(1000 * (time.perf_counter() - start), 1)
        return ScanResult(
            scan_id=str(uuid.uuid4()),
            verdict=Outcome.INSUFFICIENT_EVIDENCE,
            flat_fabric=flat_fabric,
            flags=[no_fabric],
            timings_ms=timings,
            model_version=model_version,
            kb_version=str(verdict.kb_version),
        )
    if label_job.wait(_remaining(deadline)):
        composition, stated = label_job.result()
    else:
        log.error("label reader gave no answer within %s s", timeout)
        composition, stated = None, StatedComposition()
        label_notes.append(_info(TIMEOUT, f"The label reader gave no answer within {timeout:g} s."))
    notes += label_notes
    if label_image is not None and not label_text:
        timings["label_reader"] = label_ms
    timings["total"] = round(1000 * (time.perf_counter() - start), 1)

    verdict = evaluate(vision, composition)
    if any(f.code == TIMEOUT for f in notes):
        # A scan that ran out of time is never a pass or a fail: what was checked is incomplete.
        outcome = Outcome.INSUFFICIENT_EVIDENCE
    else:
        outcome = Outcome(verdict.outcome)
    g = vision.garment
    return ScanResult(
        scan_id=str(uuid.uuid4()),
        verdict=outcome,
        flat_fabric=flat_fabric,
        structure=_head(vision.structure),
        structure_answer=structure_answer(vision),
        treatment=_head(vision.treatment),
        fibre_family=_head(vision.fibre_family),
        garment=None
        if g is None
        else GarmentPrediction(label=g.label, confidence=g.confidence, box=g.box),
        stated_composition=stated,
        capture_quality=CaptureQuality(**vision.quality) if vision.quality else CaptureQuality(),
        candidates=vision.candidates,
        custom={name: _head(out) for name, out in vision.custom.items()},
        fabric_type=FabricTypeAnswer(**ft) if (ft := fabric_type_answer(vision)) else None,
        yarn_advice=yarn_advice(composition),
        timings_ms=timings,
        flags=[
            FlagModel(code=f.code, message=f.message, severity=f.severity) for f in verdict.flags
        ]
        + notes
        + _fault_flags(vision.fault),
        fault=_fault(vision.fault, vision.quality),
        model_version=model_version,
        kb_version=str(verdict.kb_version),
    )


def _timed_out(
    *, vision_note: Note, flat_fabric: bool, start: float, model_version: str
) -> ScanResult:
    vision = VisionOutput(None, None, None, notes=(vision_note,))
    verdict = evaluate(vision, None)
    return ScanResult(
        scan_id=str(uuid.uuid4()),
        verdict=Outcome.INSUFFICIENT_EVIDENCE,
        flat_fabric=flat_fabric,
        flags=[_info(vision_note.code, vision_note.message)],
        timings_ms={"total": round(1000 * (time.perf_counter() - start), 1)},
        model_version=model_version,
        kb_version=str(verdict.kb_version),
    )
