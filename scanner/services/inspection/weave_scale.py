"""Scale from the weave itself, for photos taken without the printed card.

A woven fabric is its own ruler: the buyer's spec sheet gives its ends and picks per inch, and
the photo shows how many pixels one thread takes. Ends per pixel / ends per inch is inches per
pixel. The threads are measured the same way as the flatbed spec scan (services/vision/threads.py),
averaging along each thread direction so the weave's diagonal cancels.

When it works and when it does not:
- It needs a rough idea of the scale first: ``approx_frame_width_mm`` (how wide the photo is
  on the cloth, a guess within about 25 % is enough) or ``expected_mm_per_px`` (the rig's
  calibration). Threads too fine for the photo make a false, coarser beat pattern, and on 240
  varied synthetic photos no test on the photo alone told such a beat from real threads every
  time: some beats even pass the warp/weft cross-check. A rough scale rules them out, because
  a beat is far (25-95 %) from the threads' true spacing.
- It needs the threads resolved: at least ``MIN_PERIOD_PX`` (3) pixels per thread. A 500 mm wide
  frame on a 4000 px phone photo is 8 px/mm, so only fabrics up to about 65 threads per inch
  resolve; a finer shirting needs a closer photo, or the card. When the rough scale leaves room
  for threads finer than that, spacings under 3.9 px are refused too (a beat can sit there).
- Declared counts must be the finished counts: greige counts shift with finishing shrinkage
  (often 3-8 %). ``count_tolerance`` (default 3 %) is how far the declared counts may be off.
- With both counts declared, the warp and weft give two independent scales, which must agree.
  That catches a wrong count, a harmonic of the weave, aliasing from threads too fine for the
  photo, and a camera that is not square to the cloth. With one count there is no such check,
  so the result says so and its uncertainty is wider.
- With the rig's calibration as ``expected_mm_per_px``, the result also says whether the two
  agree: a check that the camera has not moved since calibration.
"""

from __future__ import annotations

import math

import numpy as np

from services.vision.errors import UnsupportedImage
from services.vision.threads import _count, _peak_of, _power, _skew, _unrotate

#: Fewer pixels per thread than this and the count aliases to a false, coarser one.
MIN_PERIOD_PX = 3.0
#: The centre crop measured (the cloth is uniform; this keeps the tilt search fast).
CROP_PX = 1536
TILE_PX = 512
#: Threads are searched within this factor of the spacing the rough scale predicts.
PRIOR_WINDOW = 1.3
#: Single-count results carry at least this relative uncertainty (no cross-check).
SINGLE_COUNT_FLOOR = 0.05
#: Tiles of one uniform cloth agree on the thread spacing (interquartile range / median 0.0 on
#: every resolvable synthetic photo). A beat from threads too fine for the photo does not: the
#: two blurred 1.8 px cloths whose beat passed the warp/weft cross-check had 0.52 and 0.62.
MAX_TILE_SPREAD = 0.2


def _crop(gray: np.ndarray) -> np.ndarray:
    h, w = gray.shape
    s = min(CROP_PX, h, w)
    y0, x0 = (h - s) // 2, (w - s) // 2
    return gray[y0 : y0 + s, x0 : x0 + s]


def scale_from_weave(
    image: np.ndarray,
    *,
    ends_per_inch: float | None = None,
    picks_per_inch: float | None = None,
    count_tolerance: float = 0.03,
    warp_axis: str = "y",
    expected_mm_per_px: float | None = None,
    approx_frame_width_mm: float | None = None,
) -> dict:
    """mm per pixel of a photo of woven cloth with declared thread counts.

    ``warp_axis`` is the photo axis the warp yarns run along ("y": vertical, the usual roll
    photo where the cloth runs top to bottom). Raises UnsupportedImage when the threads cannot
    be resolved or the two counts disagree. Needs ``approx_frame_width_mm`` (the photo's
    width on the cloth, roughly) or ``expected_mm_per_px``.
    """
    if ends_per_inch is None and picks_per_inch is None:
        raise ValueError("give ends_per_inch, picks_per_inch or both")
    for name, v in (("ends_per_inch", ends_per_inch), ("picks_per_inch", picks_per_inch)):
        if v is not None and not (5.0 <= v <= 400.0 and math.isfinite(v)):
            raise ValueError(f"{name} must be between 5 and 400")
    if warp_axis not in ("x", "y"):
        raise ValueError("warp_axis must be 'x' or 'y'")
    if expected_mm_per_px is None and approx_frame_width_mm is None:
        raise ValueError(
            "give approx_frame_width_mm (how wide the photo is on the cloth; a rough guess is "
            "enough) or expected_mm_per_px"
        )
    for name, v in (
        ("expected_mm_per_px", expected_mm_per_px),
        ("approx_frame_width_mm", approx_frame_width_mm),
    ):
        if v is not None and not (v > 0 and math.isfinite(v)):
            raise ValueError(f"{name} must be a positive number")
    gray = image.mean(2) if image.ndim == 3 else image.astype(float)
    full_h, full_w = gray.shape
    if warp_axis == "x":
        gray = gray.T  # thread_density wants the warp vertical: ends repeat across x
    crop = _crop(np.asarray(gray, float))

    prior = expected_mm_per_px if expected_mm_per_px is not None else approx_frame_width_mm / full_w
    counts = {"ends": ends_per_inch, "picks": picks_per_inch}
    # Each direction is searched only near the spacing the rough scale predicts, in cycles per
    # pixel: thread_density with ppi=1 reports "threads per inch" that are threads per pixel.
    windows = {}
    for key, declared in counts.items():
        if declared is None:
            continue
        wanted = declared * prior / 25.4
        fmin, fmax = wanted / PRIOR_WINDOW, min(wanted * PRIOR_WINDOW, 1 / MIN_PERIOD_PX)
        if fmin >= fmax:
            raise UnsupportedImage(
                f"At this scale the {key} are about {1 / wanted:.1f} pixels apart, finer than "
                f"{MIN_PERIOD_PX:g} pixels each can be counted. Take the photo closer, or use "
                "the card."
            )
        # When the rough scale allows threads finer than can be counted, a beat pattern from
        # them can sit just above the limit: the held-out set's one wrong answer (a 2.6 px
        # satin read as 3.2 px, -19 %) was that. Then only a spacing clear of it is trusted.
        floor = MIN_PERIOD_PX * PRIOR_WINDOW if wanted * PRIOR_WINDOW > 1 / MIN_PERIOD_PX else 0.0
        windows[key] = (fmin, fmax, floor)
    # Straighten once, judged on both directions together: a window that holds one
    # direction only lets a twill's diagonal win at a wrong angle (a 3 deg photo read -6.6).
    lo, hi = min(w[0] for w in windows.values()), max(w[1] for w in windows.values())
    if len(windows) == 1:
        lo, hi = lo / 1.5, min(hi * 1.5, 1 / MIN_PERIOD_PX)
    if min(crop.shape) < 4 / lo:
        raise UnsupportedImage("The photo is too small to count threads in. Retake it larger.")
    skew = _skew(crop, lo, hi)
    img = _unrotate(crop, skew)
    h, w = img.shape
    margin = int(math.ceil(math.sin(math.radians(abs(skew))) * max(h, w)))
    img = img[margin : h - margin, margin : w - margin]
    size = min(TILE_PX, *img.shape)
    step = max(size // 2, 1)
    tiles = [
        img[y : y + size, x : x + size]
        for y in range(0, img.shape[0] - size + 1, step)
        for x in range(0, img.shape[1] - size + 1, step)
    ]
    # Each direction is searched only near the spacing the rough scale predicts, in cycles
    # per pixel, the same way services/vision/threads.py measures a scan: the peak of the
    # tiles' summed spectra, refined by counting threads across the whole photo.
    measured: dict[str, tuple[float | None, float | None, int, float]] = {}
    for key, (fmin, fmax, floor) in windows.items():
        axis = 0 if key == "ends" else 1  # column means -> ends (x); row means -> picks (y)
        spectra = [_power(t.mean(axis)) for t in tiles]
        f, _ = _peak_of(np.sum(spectra, axis=0), fmin, fmax)
        counted = _count(img.mean(axis), f)
        f = counted if counted and abs(counted / f - 1) < 0.15 else f
        per_tile = np.array([_peak_of(sp, fmin, fmax)[0] for sp in spectra])
        q1, q3 = np.percentile(per_tile, [25, 75])
        spread = float((q3 - q1) / f)
        # A peak on the window's edge is the edge, not the threads.
        if not (fmin * 1.01 < f < fmax * 0.99):
            f = None
        measured[key] = (f, spread, len(tiles), floor)

    estimates = []  # (mm per px, relative measurement error)
    for key, declared in counts.items():
        if declared is None:
            continue
        f, spread, tiles, floor = measured[key]
        if f is None or not f > 0:
            raise UnsupportedImage(
                f"The {key} could not be counted near the expected spacing. Check the declared "
                "count and the rough photo width, or use the card."
            )
        if 1 / f < MIN_PERIOD_PX * 1.02:
            raise UnsupportedImage(
                f"The {key} are about {1 / f:.1f} pixels apart, too fine to count without "
                "aliasing. Take the photo closer, or use the card."
            )
        if 1 / f < floor:
            raise UnsupportedImage(
                f"The {key} look {1 / f:.1f} pixels apart, close to the finest spacing a photo "
                "can count, and the rough scale also allows finer threads that would look the "
                "same. Give a closer photo width, take the photo closer, or use the card."
            )
        if spread is not None and spread > MAX_TILE_SPREAD:
            raise UnsupportedImage(
                f"The {key} spacing differs across the photo ({100 * spread:.0f} % between "
                "parts), so it is not the thread spacing: the threads may be too fine for this "
                "photo, or the cloth is not flat. Take the photo closer, or use the card."
            )
        # Tiles' interquartile spread / 1.35 ~ one tile's sigma; the answer pools the tiles.
        meas = (spread or 0.0) / 1.35 / math.sqrt(max(tiles, 1))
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
        "skew_deg": round(float(skew), 2),
        "agrees_with_expected": agrees,
        "note": note,
    }
