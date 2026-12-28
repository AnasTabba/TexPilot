"""Vision inference boundary.

The API depends on ``Predictor``, never on a concrete model, so the service runs
end-to-end from day one and P3 is not blocked waiting on P1's checkpoint.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol, runtime_checkable

import numpy as np

from services.vision.fabric_sets import COVERAGE, answer_set, calibrated_q, family_of, top_family

NO_FABRIC_FOUND = "NO_FABRIC_FOUND"


@dataclass(frozen=True)
class HeadOutput:
    label: str
    confidence: float
    topk: list[tuple[str, float]]


@dataclass(frozen=True)
class GarmentOutput:
    label: str  # services.vision.garment.GARMENT_VOCAB key
    confidence: float | None  # None for detectors without scores
    box: tuple[float, float, float, float]  # normalised 0-1 (x0, y0, x1, y1)


@dataclass(frozen=True)
class Note:
    """Why a scan abstained or degraded; surfaces as an `info` flag."""

    code: str
    message: str


@dataclass(frozen=True)
class FaultRegion:
    box: tuple[float, float, float, float]  # normalised 0-1 (x0, y0, x1, y1) of the full photo
    score: float
    type: str | None = None  # defect type once the naming classifier is wired in
    type_confidence: float | None = None
    # Which check found it: "model" (the fault model's map) or "pattern" (pattern_break.py).
    found_by: str | None = None


@dataclass(frozen=True)
class FaultOutput:
    score: float
    is_fault: bool
    threshold: float
    regions: tuple[FaultRegion, ...]
    heatmap_png_b64: str | None  # JET overlay, <= 512 px long side
    model_version: str
    skipped_reason: str | None = None
    reference: str | None = None  # "trained" | "self_relative"; None when the check did not run
    # The pattern-break check (services/vision/pattern_break.py), run on unfamiliar fabric:
    # its strongest break and its threshold; None when it did not run.
    pattern_score: float | None = None
    pattern_threshold: float | None = None
    # Spots only the pattern check found: hints worth a quick look, never faults on their own
    # (it flagged 22% of clean real photos, docs/pattern-break-real/2026-12-16). is_fault and
    # regions are the fault model's alone.
    hints: tuple[FaultRegion, ...] = ()


@dataclass(frozen=True)
class VisionOutput:
    structure: HeadOutput | None
    treatment: HeadOutput | None
    fibre_family: HeadOutput | None
    garment: GarmentOutput | None = None
    notes: tuple[Note, ...] = ()
    quality: dict | None = None  # blur / exposure / framing (services.vision.quality)
    # head -> its closest matches, only for heads that abstained. Shown, never a verdict.
    candidates: dict[str, list[tuple[str, float]]] = field(default_factory=dict)
    # Heads the factory taught (services/vision/custom.py): name -> answer, None if it abstained.
    custom: dict[str, HeadOutput | None] = field(default_factory=dict)
    # model -> milliseconds it took on this scan (shown with the result as evidence of the work)
    timings_ms: dict[str, float] = field(default_factory=dict)
    # Fabric fault check on the garment crop (services/vision/fault.py). None when not run.
    fault: FaultOutput | None = None
    # Which ``custom`` head answers the fabric type (services/vision/fabric_type.py); None when
    # no fabric-type head ran.
    fabric_type_head: str | None = None
    # That head's full probabilities, classes, digest and view ("whole" or "crops<k>"), for the
    # family and the answer set (services/vision/fabric_sets.py); None when it didn't run.
    fabric_type_probs: dict | None = None


@runtime_checkable
class Predictor(Protocol):
    # A predictor with a fault model may also take ``fault_fabric=`` (ScannerPredictor); the
    # pipeline passes it only when a scan names one, so a predictor without it still works.
    def predict(self, image_bytes: bytes, *, flat_fabric: bool = False) -> VisionOutput: ...


class StubPredictor:
    """Returns nothing, so every scan abstains.

    This is the correct placeholder: abstention is a real verdict in this system
    (spec 3), not an error path, so a model-less service is honest rather than
    broken. Replace with the trained model -- do not make this one guess.
    """

    def predict(self, image_bytes: bytes, *, flat_fabric: bool = False) -> VisionOutput:
        return VisionOutput(structure=None, treatment=None, fibre_family=None)


#: Garments whose fabric is settled by what they are, whatever the fabric heads say. Each maps to
#: the fabric types it can be (the 24-fabric head's names) and whether it is knitted. A t-shirt,
#: polo, hoodie or sweater is knitted; jeans are denim. Other garments (shirt, kurta, suit ...)
#: can be many fabrics, so they are left to the heads.
GARMENT_FABRICS: dict[str, tuple[frozenset[str], bool]] = {
    "t_shirt": (frozenset({"jersey", "fleece"}), True),
    "polo": (frozenset({"jersey"}), True),
    "hoodie": (frozenset({"fleece", "jersey"}), True),
    "sweater": (frozenset({"wool", "fleece", "jersey"}), True),
    "jeans": (frozenset({"denim"}), False),
}
GARMENT_NAMES = {
    "t_shirt": "a t-shirt",
    "polo": "a polo shirt",
    "hoodie": "a hoodie",
    "sweater": "a sweater",
    "jeans": "jeans",
}
KNIT_STRUCTURES = frozenset({"knit"})
GARMENT_MIN = 0.8  # the garment-type head's confidence needed to overrule a fabric head


def _settled_garment(out: VisionOutput):
    """(garment answer, allowed fabric types, knitted) for a confident such garment, else None."""
    g = (out.custom or {}).get("garment_type")
    if g is not None and g.label in GARMENT_FABRICS and g.confidence >= GARMENT_MIN:
        return (g, *GARMENT_FABRICS[g.label])
    return None


def _garment_note(g, said: str, chose: str | None, why: str) -> str:
    garment = GARMENT_NAMES.get(g.label, g.label.replace("_", " "))
    if chose is None:
        return (
            f"The photo looks like {garment} ({g.confidence:.0%}), which is {why}, but the "
            f"fabric model said {said}; not sure."
        )
    return (
        f"The photo looks like {garment} ({g.confidence:.0%}), which is {why}, so {chose} was "
        f"chosen over {said}."
    )


def _why(allowed: frozenset[str], knit: bool) -> str:
    return "knitted" if knit else "made of " + " or ".join(sorted(allowed))


def fabric_type_answer(out: VisionOutput) -> dict | None:
    """The fabric type as {head, answered, label, confidence, candidates}. A head that declined
    is ``answered: False`` with label and confidence None: not sure, never a forced guess. Its
    closest classes stay in ``candidates`` for the details view only. None when no fabric-type
    head ran (an older scanner, the stub, or no Head A features)."""
    name = out.fabric_type_head
    if not name or name not in out.custom:
        return None
    h = out.custom[name]
    if h is None:
        near = [(c, float(p)) for c, p in out.candidates.get(name, [])]
        return {"head": name, "answered": False, "label": None, "confidence": None,
                "candidates": near} | _family_and_set(out, name)  # fmt: skip
    ans = {"head": name, "answered": True, "label": h.label, "confidence": h.confidence,
           "candidates": [(c, float(p)) for c, p in h.topk[:3]]}  # fmt: skip
    ans |= _family_and_set(out, name)
    settled = _settled_garment(out)
    if settled is not None and h.label not in settled[1]:
        g, allowed, knit = settled
        pick = [(c, p) for c, p in h.topk if c in allowed]
        if pick:
            ans.update(label=pick[0][0], confidence=float(g.confidence))
            ans["note"] = _garment_note(g, h.label, pick[0][0], _why(allowed, knit))
        else:
            ans.update(answered=False, label=None, confidence=None)
            ans["note"] = _garment_note(g, h.label, None, _why(allowed, knit))
        # The garment overrules the photo's fabric reading, so the head's set and family no
        # longer describe the answer: the family follows the chosen type, and no set is shown.
        ans.pop("answer_set", None)
        ans.pop("set_coverage", None)
        if pick:
            ans["family"] = {"label": family_of(pick[0][0]), "confidence": float(g.confidence),
                             "types": [pick[0][0]]}  # fmt: skip
        else:
            ans.pop("family", None)
    return ans


def _family_and_set(out: VisionOutput, name: str) -> dict:
    """{family, answer_set, set_coverage} from the fabric-type head's full probabilities; the
    set only where the run calibrated this head and view (services/vision/fabric_sets.py)."""
    ft = out.fabric_type_probs
    if not ft or out.fabric_type_head != name:
        return {}
    probs, classes = np.asarray(ft["probs"], float), list(ft["classes"])
    fam, fp, types = top_family(probs, classes)
    extra: dict = {"family": {"label": fam, "confidence": fp, "types": types}}
    q = calibrated_q(ft.get("digest"), ft.get("view"))
    if q is not None:
        extra["answer_set"] = answer_set(probs, classes, q)
        extra["set_coverage"] = COVERAGE
    return extra


def structure_answer(out: VisionOutput) -> dict | None:
    """The fabric answer as {label, confidence, unknown}. An abstaining head has no answer, so
    ``unknown`` carries its most likely class and that class's calibrated probability (the head
    already reports its top-3 in ``candidates``). None when the structure head did not run."""
    if out.structure is not None:
        h = out.structure
        settled = _settled_garment(out)
        if settled is not None and settled[2] and h.label not in KNIT_STRUCTURES:
            g = settled[0]
            return {"label": "knit", "confidence": float(g.confidence), "unknown": False,
                    "note": _garment_note(g, h.label, "knit", "knitted")}  # fmt: skip
        return {"label": h.label, "confidence": h.confidence, "unknown": False}
    top = out.candidates.get("structure")
    if not top:
        return None
    return {"label": top[0][0], "confidence": top[0][1], "unknown": True}
