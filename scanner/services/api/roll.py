"""Roll inspection endpoints (services/inspection). Additive to the v1 contract.

POST /api/v1/roll/grade      JSON RollRequest -> RollReport. Pure arithmetic on the fault
                             regions the app already has from POST /api/v1/scan; no model runs,
                             so it answers in well under a second and works with the stub too.
POST /api/v1/roll/calibrate  one rig photo with the printed card -> mm per pixel for the rig.
POST /api/v1/roll/calibrate-weave  one photo of woven cloth + its declared ends/picks per inch
                             -> mm per pixel with no card; or a check that the rig has not moved.
"""

from __future__ import annotations

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from services.api.uploads import check_upload
from services.inspection.roll import grade_roll
from services.inspection.scale import calibrate
from services.inspection.schemas import (
    CalibrationResult,
    RollReport,
    RollRequest,
    WeaveScaleResult,
)
from services.inspection.weave_scale import scale_from_weave
from services.vision.errors import UnsupportedImage
from services.vision.imageio import decode_image
from services.vision.marker import MARKER_MM

router = APIRouter(prefix="/api/v1/roll", tags=["roll"])


@router.post("/grade", response_model=RollReport)
def grade(request: RollRequest) -> RollReport:
    """Grade a roll from its photos' fault regions: four-point points per linear yard and per
    100 sq yd (an interval, from measurement error), coverage and gaps to re-shoot, and the
    machine or process the defect pattern points to."""
    return grade_roll(request)


@router.post("/calibrate", response_model=CalibrationResult)
def calibrate_rig(
    image: UploadFile = File(...), marker_mm: float = Form(default=MARKER_MM)
) -> CalibrationResult:
    """The rig's scale from one photo with the printed card lying flat in view. Keep the
    camera and its zoom fixed afterwards; a moved camera needs a new calibration."""
    if not 5.0 <= marker_mm <= 500.0:
        raise HTTPException(status_code=422, detail="marker_mm must be between 5 and 500")
    data = image.file.read()
    try:
        check_upload(data, "image")
        # Full resolution up to 4000 px: the marker's corners set the scale.
        pixels = decode_image(data, max_side=4000)
        return CalibrationResult(**calibrate(pixels, marker_mm))
    except UnsupportedImage as e:
        raise HTTPException(status_code=422, detail=str(e)) from e


@router.post("/calibrate-weave", response_model=WeaveScaleResult)
def calibrate_from_weave(
    image: UploadFile = File(...),
    ends_per_inch: float | None = Form(default=None),
    picks_per_inch: float | None = Form(default=None),
    count_tolerance: float = Form(default=0.03),
    warp_axis: str = Form(default="y"),
    expected_mm_per_px: float | None = Form(default=None),
    approx_frame_width_mm: float | None = Form(default=None),
) -> WeaveScaleResult:
    """The scale of a photo of woven cloth, from the finished ends and picks per inch on its
    spec sheet: no card needed. Give both counts for a checked answer. A rough scale is
    required, because a photo alone cannot tell threads from a beat pattern: either the rig's
    calibrated ``expected_mm_per_px`` (which also checks that the camera has not moved) or
    ``approx_frame_width_mm``, the photo's width on the cloth to within about 25 %."""
    if ends_per_inch is None and picks_per_inch is None:
        raise HTTPException(status_code=422, detail="give ends_per_inch, picks_per_inch or both")
    if not 0.0 <= count_tolerance <= 0.3:
        raise HTTPException(status_code=422, detail="count_tolerance must be between 0 and 0.3")
    if expected_mm_per_px is not None and not 0.001 <= expected_mm_per_px <= 10.0:
        raise HTTPException(status_code=422, detail="expected_mm_per_px must be 0.001 to 10")
    if approx_frame_width_mm is not None and not 1.0 <= approx_frame_width_mm <= 10000.0:
        raise HTTPException(status_code=422, detail="approx_frame_width_mm must be 1 to 10000")
    if expected_mm_per_px is None and approx_frame_width_mm is None:
        raise HTTPException(
            status_code=422,
            detail="give approx_frame_width_mm (rough photo width on the cloth) or "
            "expected_mm_per_px",
        )
    data = image.file.read()
    try:
        check_upload(data, "image")
        pixels = decode_image(data, max_side=4000)
        return WeaveScaleResult(
            **scale_from_weave(
                pixels,
                ends_per_inch=ends_per_inch,
                picks_per_inch=picks_per_inch,
                count_tolerance=count_tolerance,
                warp_axis=warp_axis,
                expected_mm_per_px=expected_mm_per_px,
                approx_frame_width_mm=approx_frame_width_mm,
            )
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    except UnsupportedImage as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
