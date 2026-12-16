"""Wire contract for roll inspection (POST /api/v1/roll/grade, POST /api/v1/roll/calibrate).

Additive: nothing in services/api/schemas.py changes. The app sends the fault regions it already
gets from POST /api/v1/scan, one entry per photo, with where on the roll each photo was taken.

Coordinates on the roll: ``x`` across the width from the left selvedge, ``y`` along the length
from the start of the roll, both in millimetres. In a photo, ``along_axis`` says which photo
axis runs along the roll (``"y"``: the cloth moves top to bottom through the frame).
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, model_validator

Box = tuple[float, float, float, float]


class FrameScale(BaseModel):
    """How big one photo is on the cloth. Give ``frame_mm`` (a fixed rig: the area the photo
    covers, measured once) or ``mm_per_px`` (from POST /api/v1/roll/calibrate) with the
    photo's pixel size."""

    frame_mm: tuple[float, float] | None = None  # (width, height) the photo covers, in mm
    mm_per_px: float | None = Field(default=None, gt=0)
    image_px: tuple[int, int] | None = None  # (width, height) of the photo in pixels
    rel_uncertainty: float = Field(default=0.02, ge=0.0, le=0.5)  # of the scale, 1 sigma-ish
    source: Literal["rig", "card", "weave", "declared"] = "declared"

    @model_validator(mode="after")
    def _one_way(self):
        if self.frame_mm is None and (self.mm_per_px is None or self.image_px is None):
            raise ValueError("give frame_mm, or mm_per_px with image_px")
        if self.frame_mm is not None and min(self.frame_mm) <= 0:
            raise ValueError("frame_mm must be positive")
        if self.image_px is not None and min(self.image_px) <= 0:
            raise ValueError("image_px must be positive")
        return self


class FrameRegion(BaseModel):
    """One fault region as POST /api/v1/scan returns it (``fault.regions[i]``)."""

    box: Box  # normalised 0-1 (x0, y0, x1, y1) of the photo
    score: float
    type: str | None = None
    type_confidence: float | None = None


class RollFrame(BaseModel):
    """One photo of the roll and its fault result."""

    frame_id: str
    start_mm: float = Field(ge=0)  # along the roll, where the photo's top edge (or left) sits
    x_offset_mm: float = Field(default=0.0, ge=0)  # across the roll, the photo's left edge
    # How far start_mm / x_offset_mm may be off, in mm, 1 sigma: about 0 for a rig with an
    # encoder, tens of mm for photos placed by hand. Wider tolerance when matching duplicates.
    position_uncertainty_mm: float = Field(default=0.0, ge=0, le=1000)
    scale: FrameScale
    along_axis: Literal["y", "x"] = "y"
    regions: list[FrameRegion] = []
    # The scan's fault check: None = it did not run; the frame then counts as not inspected.
    fault_checked: bool = True
    reference: Literal["trained", "self_relative"] | None = None
    capture_ok: bool = True  # False: blurred, dark, cut off: the frame counts as not inspected


class Machine(BaseModel):
    """A roller, cylinder or drum whose circumference the factory knows."""

    name: str
    circumference_mm: float = Field(gt=0)


class RollRequest(BaseModel):
    roll_id: str
    width_mm: float = Field(gt=0)  # cuttable width
    length_mm: float | None = Field(default=None, gt=0)  # declared roll length, for coverage
    construction: Literal["woven", "knit"] = "woven"
    units: Literal["imperial", "metric"] = "imperial"  # points per 100 sq yd, or per 100 m2
    acceptance_points: float = Field(default=40.0, gt=0)  # buyer's limit, per 100 sq units
    min_coverage: float = Field(default=0.95, ge=0.0, le=1.0)
    # Holes and openings are not in the D5430 text; "common" is the usual trade rule
    # (up to 1 in: 2 points, larger: 4). "none" scores them by length like any defect.
    hole_rule: Literal["common", "none"] = "common"
    machines: list[Machine] = []
    frames: list[RollFrame] = Field(min_length=1, max_length=5000)


class Interval(BaseModel):
    start_mm: float
    end_mm: float


class RollDefect(BaseModel):
    defect_id: str
    box_mm: Box  # (x0, y0, x1, y1) on the roll
    length_mm: tuple[float, float]  # (low, high): longest extent, measurement interval
    points: tuple[int, int]  # (low, high) four-point points for this defect
    continuous: bool  # a running defect joined across photos
    full_width: bool
    type: str | None = None
    score: float
    frames: list[str]  # photos it was seen in
    yards: list[int]  # linear units (yards or metres) it was scored in


class LinearUnit(BaseModel):
    index: int  # 0 = the first yard (or metre) of the roll
    points: tuple[int, int]  # after the 4-point cap, (low, high)
    inspected: bool


class Finding(BaseModel):
    """A pattern that points to a cause. ``p_value``: the chance that defects placed at random
    would show at least this pattern (Monte Carlo, fixed seed); None where not applicable."""

    kind: Literal[
        "repeating", "lengthwise_line", "widthwise_mark", "selvedge", "cluster", "scattered"
    ]
    message: str
    likely_cause: str
    defect_ids: list[str]
    position_mm: float | None = None  # across (lines, repeats) or along (marks, clusters)
    period_mm: float | None = None
    roller_diameter_mm: float | None = None
    machine: str | None = None
    p_value: float | None = None


class RollGrade(BaseModel):
    verdict: Literal["PASS", "FAIL", "BORDERLINE", "INSUFFICIENT_COVERAGE"]
    points: tuple[int, int]  # total, (low, high)
    points_per_100: tuple[float, float]  # per 100 sq yd (imperial) or 100 m2 (metric)
    unit_area: Literal["100 sq yd", "100 m2"]
    acceptance_points: float
    inspected_length_mm: float
    coverage: float  # inspected share of the roll area (declared length, else frames' span)
    scheme: str


class RollReport(BaseModel):
    roll_id: str
    grade: RollGrade
    defects: list[RollDefect]
    linear_units: list[LinearUnit]
    findings: list[Finding]
    gaps: list[Interval]  # along the roll, not fully inspected: re-shoot these
    borderline_defects: list[str]  # defects whose points depend on measurement error
    frames_used: int
    frames_not_inspected: list[str]
    frames_self_relative: list[str]  # judged against their own level, not a trained fabric
    notes: list[str]
    method_version: str


class CalibrationResult(BaseModel):
    """POST /api/v1/roll/calibrate: the rig's scale from one photo with the printed card."""

    mm_per_px: float
    rel_uncertainty: float
    image_px: tuple[int, int]
    frame_mm: tuple[float, float]
    marker_mm: float
    tilt_ratio: float  # longest / shortest marker side; 1.0 = camera square to the cloth


class WeaveScaleResult(BaseModel):
    """POST /api/v1/roll/calibrate-weave: a photo's scale from its declared thread counts."""

    mm_per_px: float
    rel_uncertainty: float
    image_px: tuple[int, int]
    frame_mm: tuple[float, float]
    source: Literal["weave"] = "weave"
    thread_period_px: dict[str, float]  # "ends" and/or "picks": pixels from one thread to the next
    cross_checked: bool  # both counts given and their scales agree
    skew_deg: float  # how far the threads lean from the photo's axes
    agrees_with_expected: bool | None = None  # None when no expected scale was given
    note: str = ""
