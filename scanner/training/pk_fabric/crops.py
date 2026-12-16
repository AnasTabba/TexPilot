"""Weave close-ups from shop photos: square windows that lie wholly on the labelled garment.

Shop photos mostly show a model wearing the outfit. A clothes-parsing model marks the shirt
(upper clothes or dress); windows are kept where at least ``min_cover`` of their pixels are shirt
and the patch has texture (not a blown-out highlight or a flat shadow). With nobody in the photo
(an unstitched flat lay or a close-up) every clothing pixel counts, but only for listings whose
pieces are all the labelled fabric (labels.label "uniform"), since a flat lay shows every piece.
"""

from __future__ import annotations

import numpy as np

SEG_MODEL = "mattmdjaga/segformer_b2_clothes"
# Its classes: 0 background, 2 hair, 4 upper clothes, 5 skirt, 6 pants, 7 dress, 11 face,
# 12/13 legs, 14/15 arms, 17 scarf.
SHIRT = (4, 7)
BOTTOM = (5, 6)
CLOTHES = (4, 5, 6, 7, 17)
PERSON = (2, 11, 12, 13, 14, 15)


def garment_mask(
    seg: np.ndarray, uniform: bool, piece: str = "top", person_min: float = 0.005
) -> np.ndarray | None:
    """Pixels that show the labelled fabric, from a (H, W) class map; None when none can.
    ``piece`` is labels.piece: the shirt for a top or a worn suit, the legs for a bottom."""
    if piece == "wrap":
        return None
    person = np.isin(seg, PERSON).mean() >= person_min
    if person:
        return np.isin(seg, BOTTOM if piece == "bottom" else SHIRT)
    if not uniform:
        return None
    return np.isin(seg, CLOTHES)  # flat lay: every clothing pixel


def windows(
    mask: np.ndarray, size: int, stride: int | None = None, min_cover: float = 0.95, k: int = 3
) -> list[tuple[int, int, float]]:
    """Up to ``k`` (y, x, cover) windows of ``size`` px with cover >= ``min_cover``, best cover
    first, no two overlapping by more than a quarter of their area."""
    h, w = mask.shape
    if h < size or w < size:
        return []
    stride = stride or size // 4
    ii = np.pad(mask.astype(np.int32).cumsum(0).cumsum(1), ((1, 0), (1, 0)))
    ys = np.arange(0, h - size + 1, stride)
    xs = np.arange(0, w - size + 1, stride)
    Y, X = np.meshgrid(ys, xs, indexing="ij")
    cover = (ii[Y + size, X + size] - ii[Y, X + size] - ii[Y + size, X] + ii[Y, X]) / float(
        size * size
    )
    order = np.argsort(-cover, axis=None, kind="stable")
    picked: list[tuple[int, int, float]] = []
    for idx in order:
        c = float(cover.flat[idx])
        if c < min_cover or len(picked) >= k:
            break
        y, x = int(Y.flat[idx]), int(X.flat[idx])
        if all(
            max(0, size - abs(y - py)) * max(0, size - abs(x - px)) <= size * size / 4
            for py, px, _ in picked
        ):
            picked.append((y, x, c))
    return picked


def has_texture(patch: np.ndarray, min_std: float = 6.0, max_clipped: float = 0.25) -> bool:
    """A patch worth learning from: some grey-level variation, not mostly clipped highlights."""
    grey = patch.astype(np.float32).mean(-1)
    clipped = ((grey > 250) | (grey < 5)).mean()
    return bool(grey.std() >= min_std and clipped <= max_clipped)


def crop_photo(
    img: np.ndarray, seg: np.ndarray, uniform: bool, piece: str = "top", size: int = 224, k: int = 3
) -> list[tuple[np.ndarray, dict]]:
    """The weave crops of one photo with their boxes; ``seg`` is the class map at img's size."""
    mask = garment_mask(seg, uniform, piece)
    if mask is None or mask.mean() < 0.02:
        return []
    out = []
    for y, x, c in windows(mask, size, k=k * 2):
        patch = img[y : y + size, x : x + size]
        if has_texture(patch):
            out.append((patch, {"y": y, "x": x, "size": size, "cover": round(c, 3)}))
        if len(out) == k:
            break
    return out
