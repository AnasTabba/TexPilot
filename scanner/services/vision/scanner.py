"""Detector -> segmenter -> cropper -> heads, as the API's Predictor. Spec §3, §4.

A failing model degrades the scan and says why (COMPONENT_FAILED); it never 500s and
never guesses.
"""

from __future__ import annotations

import logging
import os
import time
from dataclasses import replace
from pathlib import Path

from services.vision.fabric_presence import FabricPresence, load_fabric_presence
from services.vision.garment import choose_primary
from services.vision.imageio import decode_image
from services.vision.predictor import NO_FABRIC_FOUND, GarmentOutput, Note, VisionOutput
from services.vision.quality import capture_quality

log = logging.getLogger(__name__)


class ScannerPredictor:
    def __init__(
        self,
        detector,
        segmenter,
        cropper,
        heads,
        min_det_score: float | None = None,
        whole_photo: bool = False,
        fabric_crops: bool | None = None,
        fault=None,
        fabric_presence: FabricPresence | None = None,
    ):
        self.detector, self.segmenter, self.cropper, self.heads = (
            detector,
            segmenter,
            cropper,
            heads,
        )
        self.fault = fault  # FaultDetector-like: detect(image, box) -> FaultOutput; optional
        # Classify the whole photo, not the garment cut-out: heads trained on whole catalog
        # images (e.g. scanner-v4's SigLIP2) lose ~11 pts top-1 on the white-filled cut-out.
        self.whole_photo = whole_photo
        # The fabric-type head reads weave close-ups, as in training (services/vision/weave.py).
        # Turned on with TEXPILOT_FABRIC_CROPS=1 (the Modal deploy sets it). Each close-up is one
        # more encoder pass, about as long as the whole photo's (fabric_model in timings_ms), so
        # TEXPILOT_FABRIC_CROPS_K (1-4, default 4) trades accuracy for scan time.
        if fabric_crops is None:
            fabric_crops = os.environ.get("TEXPILOT_FABRIC_CROPS", "").strip() in ("1", "on")
        self.fabric_crops = fabric_crops
        try:
            k = int(os.environ.get("TEXPILOT_FABRIC_CROPS_K", "4"))
        except ValueError:
            k = 4
        self.fabric_crops_k = min(max(k, 1), 4)
        self.fabric_presence = fabric_presence
        self.min_det_score = detector.default_min_score if min_det_score is None else min_det_score

    def predict(
        self, image_bytes: bytes, *, flat_fabric: bool = False, fault_fabric: str | None = None
    ) -> VisionOutput:
        """``fault_fabric`` names the fault model's fabric (memory bank or threshold category)
        for this scan only; the API checks it against ``fault_fabrics`` first. None: the
        folder's default, as before. Nothing on the shared detector changes."""
        from services.vision.segment import box_mask

        image = decode_image(image_bytes)  # UnsupportedImage propagates -> HTTP 422
        h, w = image.shape[:2]
        notes: list[Note] = []
        timings: dict[str, float] = {}
        backbone_features = None
        backbone_ms = 0.0
        if self.fabric_presence is not None:
            t = time.perf_counter()
            backbone_features = self._try(
                notes, "fabric backbone", lambda: self.heads.features([image])
            )
            backbone_ms = 1000 * (time.perf_counter() - t)
            timings["fibre_model"] = round(backbone_ms, 1)
            if backbone_features is None:
                return VisionOutput(None, None, None, notes=tuple(notes), timings_ms=timings)
            t = time.perf_counter()
            present = self._try(
                notes, "fabric presence", lambda: self.fabric_presence.keeps(backbone_features)
            )
            timings["fabric_presence"] = round(1000 * (time.perf_counter() - t), 3)
            if present is False:
                notes.append(
                    Note(
                        NO_FABRIC_FOUND,
                        "No fabric found in this photo. "
                        "Photograph a garment or a close-up of the fabric.",
                    )
                )
            if present is not True:
                return VisionOutput(None, None, None, notes=tuple(notes), timings_ms=timings)
        # A cutting layout covers the full rectangle. An inferred garment box would
        # silently leave part of that rectangle outside the fault model's view.
        dets = None
        if not flat_fabric:
            t = time.perf_counter()
            dets = self._try(notes, "garment detector", lambda: self.detector.detect(image))
            timings["garment_detector"] = round(1000 * (time.perf_counter() - t), 1)
        primary = choose_primary(dets or [], w, h, self.min_det_score)
        garment = None
        if primary is None:
            if dets is not None:
                notes.append(
                    Note("NO_GARMENT_DETECTED", "No garment found; the whole photo was classified.")
                )
            views = [image]
        else:
            x0, y0, x1, y1 = primary.box
            garment = GarmentOutput(primary.label, primary.score, (x0 / w, y0 / h, x1 / w, y1 / h))
            if self.whole_photo:
                views = [image]
            else:
                mask = self._try(
                    notes, "segmenter", lambda: self.segmenter.segment(image, primary.box)
                )
                if mask is None:
                    mask = box_mask((h, w), primary.box)
                views = self._try(notes, "cropper", lambda: self.cropper.views(image, mask))
                views = views or [image]
        cached = (
            {"backbone_features": backbone_features, "backbone_ms": backbone_ms}
            if backbone_features is not None and self.whole_photo
            else {}
        )
        if self.fabric_crops and getattr(self.heads, "fabric_type", None):
            from services.vision.weave import weave_crops

            box = garment.box if garment else None
            t = time.perf_counter()
            k = self.fabric_crops_k
            crops = self._try(notes, "weave crops", lambda: weave_crops(image, box, k=k))
            timings["weave_crops"] = round(1000 * (time.perf_counter() - t), 1)
            if crops:
                cached["fabric_views"] = crops
        heads = self._try(notes, "fabric heads", lambda: self.heads.predict(views, **cached))
        fault = None
        if self.fault is not None:
            t = time.perf_counter()
            box = garment.box if garment else None
            pick = {} if fault_fabric is None else {"fabric": fault_fabric}
            fault = self._try(
                notes, "fault detector", lambda: self.fault.detect(image, box, **pick)
            )
            timings["fault_model"] = round(1000 * (time.perf_counter() - t), 1)
            if fault is not None and fault.reference == "self_relative":
                from services.vision.fault import add_pattern_check

                t = time.perf_counter()
                checked = self._try(
                    notes, "pattern check", lambda: add_pattern_check(fault, image, box)
                )
                fault = checked or fault
                timings["pattern_check"] = round(1000 * (time.perf_counter() - t), 1)
        try:
            quality = capture_quality(image, garment.box if garment else None)
        except Exception:  # noqa: BLE001 -- a quality number must never cost the scan
            log.exception("capture quality failed")
            quality = None
        out = heads or VisionOutput(None, None, None)
        timings |= out.timings_ms
        return replace(
            out,
            garment=garment,
            notes=tuple(notes),
            quality=quality,
            timings_ms=timings,
            fault=fault,
        )

    def fault_fabrics(self) -> list[str]:
        """The fabrics a scan may name in ``fault_fabric``; [] without a fault model."""
        names = getattr(self.fault, "fabric_names", None)
        return list(names()) if callable(names) else []

    @staticmethod
    def _try(notes: list[Note], component: str, fn):
        try:
            return fn()
        except Exception as e:  # noqa: BLE001 -- a failing model must abstain, not crash
            log.exception("%s failed", component)
            notes.append(Note("COMPONENT_FAILED", f"{component} failed: {type(e).__name__}"))
            return None


def build_scanner(
    bundle_dir: Path,
    detector_name: str,
    device,
    patches: bool = False,
    fault_dir: Path | None = None,
):
    import json

    from services.vision.crop import FabricCropper
    from services.vision.detectors import load_detector
    from services.vision.fault import FaultDetector
    from services.vision.heads import LinearHeads
    from services.vision.segment import Sam2Segmenter

    meta = json.loads((Path(bundle_dir) / "bundle.json").read_text())
    whole = meta.get("views") == "whole"
    # The probe was fitted on scanner-v8's whole-photo embedding.
    presence = (
        load_fabric_presence(meta["backbone"]) if meta.get("version") == 8 and whole else None
    )
    return ScannerPredictor(
        load_detector(detector_name, device),
        None if whole else Sam2Segmenter(device),  # the cut-out is all SAM is for
        FabricCropper(patches),
        LinearHeads(bundle_dir, device),
        whole_photo=whole,
        fault=None if fault_dir is None else FaultDetector(Path(fault_dir), device),
        fabric_presence=presence,
    )
