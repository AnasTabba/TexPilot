"""The fault check's answer in plain words: no faults found, possible fault here, or retake.

The fault model gives a map and a score; this turns them, the capture quality and which rule
judged the photo into the one answer a person acts on:

- ``no_fault``: the photo is usable and nothing stood out. Confidence is ``high`` when the
  fabric is like the ones the fault model was trained and measured on (``reference:
  "trained"``), ``medium`` when it was judged against the rest of its own photo (unfamiliar
  fabric, knits included). Either way it is an answer, not a shrug.
- ``possible_fault``: the fault model marked at least one spot; the regions say where. Only
  the fault model's own findings make it: the pattern check's spots are ``hints``, places worth
  a quick look, and are mentioned in the text without changing the verdict.
- ``retake``: the photo itself is the problem (too dark, glare, blurred, cloth too far away),
  and ``retake_reasons`` say exactly what to fix. A clear fault on a poor photo is still
  reported as ``possible_fault``, with the retake reasons alongside.
- ``not_checked``: the check could not run (it failed or ran out of time); the reason says why.

The cut-offs: exposure and framing use services/vision/quality.py's rules. ``BLUR_RETAKE`` is
the sharpness number (Laplacian variance at 512 px wide) below which a photo is blurred beyond
use: on the synthetic photos of tests/fault_bench.py, sharp photos of every fabric kind measure
540 or more, and the same photos blurred by 6 px at 2000 px wide measure 3 to 75, by 10 px about
2. 5 only catches the badly blurred ones, so a smooth fabric is not sent back for being smooth.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from services.vision.fault import SMALL_REASON
from services.vision.predictor import FaultOutput

BLUR_RETAKE = 5.0

RETAKE_TEXT = {
    "dark": "The photo is too dark. Take it in brighter light.",
    "bright": "The photo is too bright or has glare. Turn off the flash and avoid direct light "
    "on the cloth.",
    "blurred": "The photo is blurred. Hold the phone still and tap the cloth to focus.",
    "too_far": "The cloth is too far away. Move closer so the cloth fills most of the photo.",
}

CHECKED_BY = {
    "trained": "the fault model, on a fabric like the ones it was trained on",
    "self_relative": "every part of the cloth compared with the rest of the photo",
    "pattern": "a check for spots that break the cloth's repeat",
}


def hint_text(n: int) -> str:
    """The sentence for the pattern check's hints: worth a look, not a fault."""
    where = "one spot" if n == 1 else f"{n} spots"
    return f"Worth a quick look: the weave changes in {where}, marked on the photo."


UNFAMILIAR_NOTE = (
    "This fabric is unlike the ones the fault model was trained on, so the photo was checked "
    "against itself. That finds holes and spots well; a faint stain or a single missing yarn can "
    "be missed."
)


@dataclass(frozen=True)
class Verdict:
    verdict: str  # no_fault | possible_fault | retake | not_checked
    text: str
    confidence: str | None = None  # high | medium | low
    retake_reasons: tuple[str, ...] = ()
    checked_by: tuple[str, ...] = field(default_factory=tuple)
    note: str | None = None  # what this answer can miss, when that matters


def retake_reasons(quality: dict | None, fault: FaultOutput | None) -> tuple[str, ...]:
    """What is wrong with the photo itself, in the order to fix it; empty when it is usable."""
    out = []
    q = quality or {}
    if q.get("exposure") == "under":
        out.append(RETAKE_TEXT["dark"])
    elif q.get("exposure") == "over":
        out.append(RETAKE_TEXT["bright"])
    blur = q.get("blur")
    if blur is not None and blur < BLUR_RETAKE:
        out.append(RETAKE_TEXT["blurred"])
    too_far = q.get("framing") == "too_small" or (
        fault is not None and fault.skipped_reason == SMALL_REASON
    )
    if too_far:
        out.append(RETAKE_TEXT["too_far"])
    return tuple(out)


def fault_verdict(fault: FaultOutput | None, quality: dict | None) -> Verdict | None:
    """None when no fault check is served on this scanner (nothing to say)."""
    if fault is None:
        return None
    reasons = retake_reasons(quality, fault)
    checked = []
    if fault.reference in CHECKED_BY:
        checked.append(CHECKED_BY[fault.reference])
    if fault.pattern_score is not None:
        checked.append(CHECKED_BY["pattern"])

    if fault.skipped_reason is not None:
        if reasons:
            return Verdict("retake", reasons[0], None, reasons, tuple(checked))
        return Verdict(
            "not_checked",
            f"The fault check did not run: {fault.skipped_reason}.",
            None,
            (),
            tuple(checked),
        )
    hints = len(getattr(fault, "hints", ()) or ())
    also = f" {hint_text(hints)}" if hints else ""
    if fault.is_fault:
        n = len(fault.regions)
        where = "one spot" if n <= 1 else f"{n} spots"
        if fault.reference == "trained":
            text = f"Possible fault: {where} marked on the photo."
        else:
            text = f"Possible fault: {where} unlike the rest of the cloth, marked on the photo."
        return Verdict("possible_fault", text + also, None, reasons, tuple(checked))
    if reasons:  # a clean answer from a poor photo is not worth giving
        return Verdict("retake", reasons[0], None, reasons, tuple(checked))
    if fault.reference != "self_relative":  # trained, or an older scanner that does not say
        conf = "high" if fault.reference == "trained" else None
        return Verdict("no_fault", "No faults found." + also, conf, (), tuple(checked))
    return Verdict(
        "no_fault",
        "No faults found." + (also or " Every part of the cloth looks like the rest of it."),
        "medium",
        (),
        tuple(checked),
        UNFAMILIAR_NOTE,
    )
