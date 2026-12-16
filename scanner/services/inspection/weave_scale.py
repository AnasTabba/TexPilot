"""Scale from the weave itself, for photos taken without the printed card.

A woven fabric is its own ruler: the buyer's spec sheet gives its ends and picks per inch, and
the photo shows how many pixels one thread takes. Ends per pixel / ends per inch is inches per
pixel. The threads are measured the same way as the flatbed spec scan (services/vision/threads.py),
averaging along each thread direction so the weave's diagonal cancels.

When it works and when it does not:
- It needs the threads resolved: at least ``MIN_PERIOD_PX`` (3) pixels per thread. A 500 mm wide
  frame on a 4000 px phone photo is 8 px/mm, so only fabrics up to about 65 threads per inch
  resolve; a finer shirting needs a closer photo, or the card.
- Declared counts must be the finished counts: greige counts shift with finishing shrinkage
  (often 3-8 %). ``count_tolerance`` (default 3 %) is how far the declared counts may be off.
- With both counts declared, the warp and weft give two independent scales, which must agree.
  That catches a wrong count, a harmonic of the weave, aliasing from threads too fine for the
  photo, and a camera that is not square to the cloth. With one count there is no such check,
  so the result says so and its uncertainty is wider.
- With a scale already known (``expected_mm_per_px``, e.g. the rig's calibration), the search is
  narrowed around it and the result says whether the two agree: a check that the camera has not
  moved since calibration.
"""

from __future__ import annotations

import math

import numpy as np

from services.vision.errors import UnsupportedImage
from services.vision.threads import _power, thread_density

#: Fewer pixels per thread than this and the count aliases to a false, coarser one.
MIN_PERIOD_PX = 3.0
#: Coarsest thread searched when no prior scale narrows the search, in pixels per thread.
MAX_PERIOD_PX = 64.0
#: The centre crop measured (the cloth is uniform; this keeps the tilt search fast).
CROP_PX = 1536
#: With a prior scale, threads are searched within this factor of the expected period.
PRIOR_WINDOW = 1.35
#: Single-count results carry at least this relative uncertainty (no cross-check).
SINGLE_COUNT_FLOOR = 0.05
#: Threads finer than the photo can resolve leave strong power near the Nyquist limit (period
#: 2-2.5 px) and a false, coarser beat in the search band. On synthetic plain and twill cloth,
#: resolved threads (period >= 3.2 px) put at most 0.13 of the band's peak power above 0.4
#: cycles/px, and threads of period <= 2.4 px put 0.25-100 000 times it there; this is the cut.
NYQUIST_RATIO = 0.5


def _crop(gray: np.ndarray) -> np.ndarray:
    h, w = gray.shape
    s = min(CROP_PX, h, w)
    y0, x0 = (h - s) // 2, (w - s) // 2
    return gray[y0 : y0 + s, x0 : x0 + s]


def _too_fine(crop: np.ndarray, fmin: float, fmax: float) -> bool:
    """True when either thread direction has strong power near Nyquist: threads too fine."""
    size = min(512, *crop.shape)
    step = max(size // 2, 1)
    h, w = crop.shape
    tiles = [
        crop[y : y + size, x : x + size]
        for y in range(0, h - size + 1, step)
        for x in range(0, w - size + 1, step)
    ]
    for axis in (0, 1):
        power = np.sum([_power(t.mean(axis)) for t in tiles], axis=0)
        f = np.arange(len(power)) / (2 * (len(power) - 1))
        band = power[(f >= fmin) & (f <= fmax)]
        high = power[f >= 0.4]
        if band.size and high.size and high.max() > NYQUIST_RATIO * band.max():
            return True
    return False


def scale_from_weave(
    image: np.ndarray,
    *,
    ends_per_inch: float | None = None,
    picks_per_inch: float | None = None,
    count_tolerance: float = 0.03,
    warp_axis: str = "y",
    expected_mm_per_px: float | None = None,
) -> dict:
    """mm per pixel of a photo of woven cloth with declared thread counts.

    ``warp_axis`` is the photo axis the warp yarns run along ("y": vertical, the usual roll
    photo where the cloth runs top to bottom). Raises UnsupportedImage when the threads cannot
    be resolved or the two counts disagree.
    """
    if ends_per_inch is None and picks_per_inch is None:
        raise ValueError("give ends_per_inch, picks_per_inch or both")
    for name, v in (("ends_per_inch", ends_per_inch), ("picks_per_inch", picks_per_inch)):
        if v is not None and not (5.0 <= v <= 400.0 and math.isfinite(v)):
            raise ValueError(f"{name} must be between 5 and 400")
    if warp_axis not in ("x", "y"):
        raise ValueError("warp_axis must be 'x' or 'y'")
    gray = image.mean(2) if image.ndim == 3 else image.astype(float)
    full_h, full_w = gray.shape
    if warp_axis == "x":
        gray = gray.T  # thread_density wants the warp vertical: ends repeat across x
    crop = _crop(np.asarray(gray, float))

    counts = {"ends": ends_per_inch, "picks": picks_per_inch}
    # Frequencies are searched in cycles per pixel: thread_density with ppi=1 reports
    # "threads per inch" that are threads per pixel.
    if expected_mm_per_px is not None:
        wanted = [c * expected_mm_per_px / 25.4 for c in counts.values() if c is not None]
        fmin, fmax = min(wanted) / PRIOR_WINDOW, max(wanted) * PRIOR_WINDOW
        fmax = min(fmax, 1 / MIN_PERIOD_PX)
        if fmin >= fmax:
            raise UnsupportedImage(
                "At the expected scale the threads are finer than "
                f"{MIN_PERIOD_PX:g} pixels each. Take the photo closer, or use the card."
            )
    else:
        fmin, fmax = 1 / MAX_PERIOD_PX, 1 / MIN_PERIOD_PX
    if min(crop.shape) < 4 / fmin:
        raise UnsupportedImage("The photo is too small to count threads in. Retake it larger.")
    if _too_fine(crop, fmin, fmax):
        raise UnsupportedImage(
            "The threads are too fine for this photo to count (they blur into a false, coarser "
            "pattern). Take the photo closer, or use the card."
        )
    d = thread_density(crop, 1.0, min_tpi=fmin, max_tpi=fmax, tile=min(512, min(crop.shape)))
    if d.ends_per_inch is None and d.picks_per_inch is None:
        raise UnsupportedImage(f"The threads could not be counted: {d.note}")

    measured = {
        "ends": (d.ends_per_inch, d.ends_spread),
        "picks": (d.picks_per_inch, d.picks_spread),
    }
    estimates = []  # (mm per px, relative measurement error)
    for key, declared in counts.items():
        if declared is None:
            continue
        f, spread = measured[key]
        if f is None or not f > 0:
            raise UnsupportedImage(f"The {key} could not be counted in this photo.")
        if 1 / f < MIN_PERIOD_PX * 1.02:
            raise UnsupportedImage(
                f"The {key} are about {1 / f:.1f} pixels apart, too fine to count without "
                "aliasing. Take the photo closer, or use the card."
            )
        # Tiles' interquartile spread / 1.35 ~ one tile's sigma; the answer pools the tiles.
        meas = (spread or 0.0) / 1.35 / math.sqrt(max(d.tiles, 1))
        estimates.append((key, 25.4 * f / declared, max(meas, 0.002), 1 / f))

    note = ""
    if len(estimates) == 2:
        (_, m_e, r_e, _), (_, m_p, r_p, _) = estimates
        allowed = 3 * math.hypot(count_tolerance, r_e, r_p)
        ratio = m_e / m_p
        if abs(math.log(ratio)) > allowed:
            raise UnsupportedImage(
                f"The warp and the weft give scales {100 * (ratio - 1):+.0f} % apart. Check the "
                "declared ends and picks per inch (finished, not greige), and that the camera "
                "points straight down at the cloth."
            )
        mm_per_px = math.sqrt(m_e * m_p)
        rel = math.hypot(count_tolerance, 0.5 * math.hypot(r_e, r_p))
        checked = True
    else:
        _, mm_per_px, r, _ = estimates[0]
        rel = max(math.hypot(count_tolerance, r), SINGLE_COUNT_FLOOR)
        checked = False
        note = (
            "One thread count only: nothing cross-checks it, so a harmonic of the weave or a "
            "wrong count would go unnoticed. Declare both counts for a checked scale."
        )

    agrees = None
    if expected_mm_per_px is not None:
        agrees = bool(abs(mm_per_px / expected_mm_per_px - 1) <= 2 * rel)
        if not agrees:
            note = (
                f"The weave gives {mm_per_px:.4f} mm/px; the expected scale was "
                f"{expected_mm_per_px:.4f} ({100 * (mm_per_px / expected_mm_per_px - 1):+.1f} %). "
                "If the counts are right, the camera has moved since it was calibrated."
            )
    return {
        "mm_per_px": float(mm_per_px),
        "rel_uncertainty": float(rel),
        "image_px": (int(full_w), int(full_h)),
        "frame_mm": (full_w * mm_per_px, full_h * mm_per_px),
        "source": "weave",
        "thread_period_px": {k: round(float(p), 3) for k, _, _, p in estimates},
        "cross_checked": checked,
        "skew_deg": round(float(d.skew_deg), 2),
        "agrees_with_expected": agrees,
        "note": note,
    }
