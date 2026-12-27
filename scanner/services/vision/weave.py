"""Weave close-ups for the fabric-type head at scan time, cut the way it was trained.

The retrained fabric-type head (training/pk_fabric) learned from 224 px windows that lie wholly on
the shirt of a shop photo (training/pk_fabric/crops.py), never from a whole photo. A scan used to
show it the whole photo instead: a garment, a background and a person at a scale it never saw.
This cuts the same kind of windows from the scan, inside the garment box, so the head reads
texture again; its probabilities are averaged over the windows as they were over a product's
crops in training.

``LONG_SIDE`` brings a phone photo near the size of the shop photos the windows were cut from, so
a 224 px window covers a similar stretch of cloth. It is a starting value to tune with
scripts/eval_fabric_views.py on real photos.

numpy and OpenCV only.
"""

from __future__ import annotations

import numpy as np

SIZE = 224  # px, the training window (crops.py)
K = 4  # windows per scan
LONG_SIDE = 1200  # px, the photo is resized to this long side before cutting (tune)
INSET = 0.08  # share of the garment box trimmed from each side: edges are often background
MIN_COVER = 0.95


def _windows(mask: np.ndarray, size: int, k: int, min_cover: float = MIN_COVER):
    from training.pk_fabric.crops import windows

    return windows(mask, size, min_cover=min_cover, k=k)


def _has_texture(patch: np.ndarray) -> bool:
    from training.pk_fabric.crops import has_texture

    return has_texture(patch)


def weave_crops(
    image: np.ndarray,
    box: tuple[float, float, float, float] | None,
    *,
    size: int = SIZE,
    k: int = K,
    long_side: int = LONG_SIDE,
) -> list[np.ndarray]:
    """Up to ``k`` textured ``size`` px windows of ``image`` (RGB uint8) inside ``box``, the
    garment's normalised (x0, y0, x1, y1), or the whole photo when None. [] when none fit."""
    import cv2

    if image.ndim != 3 or min(image.shape[:2]) < 8:
        return []
    h, w = image.shape[:2]
    s = long_side / max(h, w)
    if s < 1.0:
        image = cv2.resize(image, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)
        h, w = image.shape[:2]
    x0, y0, x1, y1 = box if box is not None else (0.0, 0.0, 1.0, 1.0)
    dx, dy = (x1 - x0) * INSET, (y1 - y0) * INSET
    mask = np.zeros((h, w), bool)
    r0, r1 = max(0, round((y0 + dy) * h)), min(h, round((y1 - dy) * h))
    c0, c1 = max(0, round((x0 + dx) * w)), min(w, round((x1 - dx) * w))
    if r1 - r0 < size or c1 - c0 < size:
        return []
    mask[r0:r1, c0:c1] = True
    out = []
    for y, x, _ in _windows(mask, size, k * 2):
        patch = image[y : y + size, x : x + size]
        if _has_texture(patch):
            out.append(np.ascontiguousarray(patch))
        if len(out) == k:
            break
    return out
