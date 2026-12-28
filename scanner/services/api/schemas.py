"""Wire contract for the scanner API.

Spec section 6. This is the boundary between P1 (vision), P2 (OCR/serving) and
P3 (app) -- change it in a PR that all three review, not unilaterally.
"""

from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field


class Outcome(str, Enum):
    PASS = "PASS"
    FLAG = "FLAG"
    INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE"


class CompositionSource(str, Enum):
    CARE_LABEL = "care_label"
    PURCHASE_ORDER = "purchase_order"


class HeadPrediction(BaseModel):
    label: str
    confidence: float = Field(ge=0.0, le=1.0)
    topk: list[tuple[str, float]] = []


class StructureAnswer(BaseModel):
    """The fabric answer. unknown=true: the head abstained; label is its most likely class only."""

    label: str
    confidence: float = Field(ge=0.0, le=1.0)
    unknown: bool
    # Additive: why the answer differs from the structure head, e.g. a t-shirt is knitted.
    note: str | None = None


class FabricFamily(BaseModel):
    label: str  # "sheer", "light cotton" ... or a type that is its own family, e.g. "denim"
    confidence: float = Field(ge=0.0, le=1.0)
    types: list[str] = []  # the family's types this head knows


class FabricTypeAnswer(BaseModel):
    """The fabric type (khaddar, lawn, karandi ...) from the served fabric-type head.
    answered=false: the head declined, so label and confidence are null (not sure); candidates
    are only what it was weighing, for the details view, never the answer."""

    head: str  # which taught head answered, e.g. "local_fabric_pk" or "local_fabric"
    answered: bool
    label: str | None = None
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    candidates: list[tuple[str, float]] = []
    # Additive: why the answer differs from the head's own top class, e.g. a t-shirt is knitted.
    note: str | None = None
    # Additive: the family of look-alike types (services/vision/fabric_sets.py), e.g. "sheer"
    # with chiffon, georgette, organza and net, and its summed probability. Shown even when the
    # exact type is unsure.
    family: FabricFamily | None = None
    # Additive: the types that together hold the right one on ``set_coverage`` of photos
    # (split conformal prediction, calibrated per head and view). Empty when not calibrated.
    answer_set: list[str] = []
    set_coverage: float | None = Field(default=None, ge=0.0, le=1.0)


class GarmentPrediction(BaseModel):
    label: str  # services.vision.garment vocabulary, e.g. "pants"
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)  # None: scoreless detector
    box: tuple[float, float, float, float]  # normalised 0-1 (x0, y0, x1, y1)


class FiberComponent(BaseModel):
    name: str
    pct: float = Field(ge=0.0, le=100.0)


class StatedComposition(BaseModel):
    source: CompositionSource | None = None
    fibers: list[FiberComponent] = []
    ocr_confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    section: str | None = None  # e.g. "shell"; None when the label is unsectioned


class FlagModel(BaseModel):
    code: str  # Includes NO_FABRIC_FOUND when the surface photo is rejected.
    message: str
    severity: str  # "high" | "medium" | "info" (info explains an abstention)


class CaptureQuality(BaseModel):
    blur: float | None = None
    exposure: str | None = None
    framing: str | None = None


class FaultRegionModel(BaseModel):
    box: tuple[float, float, float, float]  # normalised 0-1 (x0, y0, x1, y1) of the full photo
    score: float
    type: str | None = None  # defect type once the naming classifier is wired in
    type_confidence: float | None = None
    # Additive: which check found it, "model" or "pattern" (the training-free pattern check).
    found_by: Literal["model", "pattern"] | None = None
    # Additive: true on FaultModel.hints, spots worth a quick look that are not faults.
    hint: bool | None = None


class FaultModel(BaseModel):
    """Fabric fault check on the garment crop. skipped_reason set: the check did not run."""

    score: float
    is_fault: bool
    threshold: float
    regions: list[FaultRegionModel] = []
    heatmap_png_b64: str | None = None  # JET overlay, <= 512 px long side
    model_version: str
    skipped_reason: str | None = None
    # Which rule judged the photo; None on older scanners or when the check was skipped.
    reference: Literal["trained", "self_relative"] | None = None
    # Additive: the answer in plain words (services/vision/fault_verdict.py). no_fault: usable
    # photo, nothing stood out; possible_fault: see regions; retake: the photo is the problem,
    # retake_reasons say what to fix; not_checked: the check could not run.
    verdict: Literal["no_fault", "possible_fault", "retake", "not_checked"] | None = None
    verdict_text: str | None = None
    # no_fault only: high on a fabric like the trained ones, medium when judged within the photo.
    confidence: Literal["high", "medium", "low"] | None = None
    retake_reasons: list[str] = []
    checked_by: list[str] = []
    verdict_note: str | None = None  # what the answer can miss, when that matters
    # The pattern-break check's strongest break and threshold, when it ran.
    pattern_score: float | None = None
    pattern_threshold: float | None = None
    # Additive: spots only the pattern check found (found_by "pattern", hint true). Worth a
    # quick look, never faults: they do not change is_fault, verdict or regions.
    hints: list[FaultRegionModel] = []


class ScanResult(BaseModel):
    scan_id: str
    verdict: Outcome
    flat_fabric: bool = False  # operator requested a full-frame inspection without a garment crop
    structure: HeadPrediction | None = None
    # Additive: {label, confidence, unknown} for the fabric head; unknown=true when it abstained.
    structure_answer: StructureAnswer | None = None
    treatment: HeadPrediction | None = None
    fibre_family: HeadPrediction | None = None
    garment: GarmentPrediction | None = None
    stated_composition: StatedComposition = StatedComposition()
    flags: list[FlagModel] = []
    capture_quality: CaptureQuality = CaptureQuality()
    # For heads that abstained (null above): what they were weighing, most likely first.
    # Low-confidence by definition; the verdict never uses them.
    candidates: dict[str, list[tuple[str, float]]] = {}
    # Heads the factory taught itself (e.g. "wash"): null when that head abstained.
    custom: dict[str, HeadPrediction | None] = {}
    # Additive: the fabric type, with an explicit not-sure (answered=false, label null) when the
    # fabric-type head declined. Null on older scanners or when no fabric-type head ran.
    fabric_type: FabricTypeAnswer | None = None
    # What to order, from the label that was read (services.consistency.engine.yarn_advice).
    yarn_advice: list[str] = []
    # How long each model took on this scan, in ms (garment_detector, fibre_model, fabric_model,
    # label_reader, total): evidence that every scan runs the models.
    timings_ms: dict[str, float] = {}
    model_version: str
    kb_version: str
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    # Additive: the fabric fault check; null when the fault model is not served.
    fault: FaultModel | None = None


class SpecDensity(BaseModel):
    """Measured on the scan. Knits: ends = wales, picks = courses."""

    ends_per_inch: float
    picks_per_inch: float
    spread_pct: float  # how much the scan's tiles disagree; high = irregular yarns
    tiles: int
    skew_deg: float


class YarnCount(BaseModel):
    """Cotton count (Ne) ranges; the standard counts are the nearest a spinner sells."""

    warp_ne: tuple[float, float]  # knits: the one yarn
    weft_ne: tuple[float, float] | None = None  # None for weft knits
    warp_standard_ne: int
    weft_standard_ne: int | None = None
    basis: str  # the assumptions behind the range


class SpecResult(BaseModel):
    """POST /api/v1/spec: what to order to make this fabric again. Additive to the contract."""

    spec_id: str
    construction: str  # woven | knit
    dpi: float  # pixels per inch the threads were measured at
    scale_source: str | None = None  # form | file (the scan's dpi) | card (printed marker)
    weave: str | None = None  # e.g. "3/1 twill, right-hand"; None for knits or no clear repeat
    density: SpecDensity
    weight_gsm: float | None = None
    yarn: YarnCount | None = None  # None without a weight
    stated_composition: StatedComposition = StatedComposition()
    yarn_order: list[str] = []
    flags: list[FlagModel] = []
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
