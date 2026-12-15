"""Pixels to millimetres on the cloth.

A fixed inspection rig (camera on a stand over the table, cloth pulled under it) keeps the same
scale for every photo, so it is measured once: lay the printed TexPilot card on the cloth, take
one photo, and ``calibrate`` turns the marker's four corners into mm per pixel. A camera square
to the table sees the marker as a square; a tilted one stretches it, which makes one scale wrong
across the frame, so a stretch past ``MAX_TILT`` is refused instead of averaged.
"""

from __future__ import annotations

import numpy as np

from services.inspection.schemas import Box, FrameScale, RollFrame
from services.vision.errors import UnsupportedImage
from services.vision.marker import CARD_ID, MARKER_MM

#: Longest / shortest marker side above this: the camera is not square to the cloth.
MAX_TILT = 1.05
#: Corner localisation error assumed for the marker, in pixels (sub-pixel refined).
CORNER_PX = 0.5


def frame_size_mm(scale: FrameScale) -> tuple[float, float]:
    """(width, height) in mm that the photo covers."""
    if scale.frame_mm is not None:
        return float(scale.frame_mm[0]), float(scale.frame_mm[1])
    w, h = scale.image_px
    return w * scale.mm_per_px, h * scale.mm_per_px


def frame_extent(frame: RollFrame) -> tuple[float, float, float, float]:
    """The photo's rectangle on the roll: (x0, y0, x1, y1) in mm."""
    fw, fh = frame_size_mm(frame.scale)
    across, along = (fw, fh) if frame.along_axis == "y" else (fh, fw)
    x0, y0 = frame.x_offset_mm, frame.start_mm
    return x0, y0, x0 + across, y0 + along


def to_roll(frame: RollFrame, box: Box) -> Box:
    """A normalised photo box to (x0, y0, x1, y1) mm on the roll."""
    fw, fh = frame_size_mm(frame.scale)
    bx0, by0, bx1, by1 = (min(1.0, max(0.0, float(v))) for v in box)
    bx0, bx1 = sorted((bx0, bx1))
    by0, by1 = sorted((by0, by1))
    if frame.along_axis == "y":
        xs, ys = (bx0 * fw, bx1 * fw), (by0 * fh, by1 * fh)
    else:  # the photo's x runs along the roll, its y across
        xs, ys = (by0 * fh, by1 * fh), (bx0 * fw, bx1 * fw)
    return (
        frame.x_offset_mm + xs[0],
        frame.start_mm + ys[0],
        frame.x_offset_mm + xs[1],
        frame.start_mm + ys[1],
    )


def calibrate(image: np.ndarray, marker_mm: float = MARKER_MM) -> dict:
    """mm per pixel of a rig photo that shows the printed card. Raises UnsupportedImage when the
    card is not found or the camera is too tilted for one scale to hold across the frame."""
    import cv2

    gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY) if image.ndim == 3 else image
    gray = np.ascontiguousarray(gray, np.uint8)
    params = cv2.aruco.DetectorParameters()
    params.cornerRefinementMethod = cv2.aruco.CORNER_REFINE_SUBPIX
    dictionary = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
    corners, ids, _ = cv2.aruco.ArucoDetector(dictionary, params).detectMarkers(gray)
    if ids is None or CARD_ID not in ids.ravel():
        raise UnsupportedImage("The TexPilot card was not found. Lay it flat in view and retake.")
    quad = corners[list(ids.ravel()).index(CARD_ID)][0].astype(np.float64)
    sides = np.linalg.norm(quad - np.roll(quad, -1, 0), axis=1)
    tilt = float(sides.max() / sides.min())
    if tilt > MAX_TILT:
        raise UnsupportedImage(
            "The camera is not square to the cloth (card sides differ by "
            f"{100 * (tilt - 1):.0f} %). Point it straight down and retake."
        )
    side = float(sides.mean())
    mm_per_px = marker_mm / side
    # Corner error spread over the side, plus how unequal the sides are (residual tilt).
    rel = float(np.hypot(CORNER_PX * np.sqrt(2) / side, sides.std() / side))
    h, w = gray.shape
    return {
        "mm_per_px": mm_per_px,
        "rel_uncertainty": max(rel, 0.002),
        "image_px": (int(w), int(h)),
        "frame_mm": (w * mm_per_px, h * mm_per_px),
        "marker_mm": float(marker_mm),
        "tilt_ratio": tilt,
    }
