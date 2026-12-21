"""Protocol of the replay study: can TexPilot tell a reused fabric photo from a new one?

An honest new roll photo and a replay of an old one look alike at a glance, so the study asks
each method to score every query against every stored photo of the same cloth:

- Stored: ``n`` photos of one fabric category (different metres of the same cloth).
- Queries: each stored photo, altered the way a cheat would reuse it (``TRANSFORMS``): a crop,
  a turn and zoom, a tilted reshoot, other lighting, heavy compression and blur, a phone photo
  of a screen, and all of these together.
- Positive pair: a query and the photo it came from. Negative pairs: a query and every other
  stored photo, which is the honest case (a new metre of the same cloth must not be flagged).

Reported per method and alteration: AUROC, the share of replays caught when 1 in 1000 honest
photos may be flagged (the cut-off is set on the negatives), and top-1 identification (the
source scores highest). The cut-off for ``services.evidence.replay`` is chosen on MVTec AD
textures and checked on WFDD.
"""

from __future__ import annotations

import math
import zlib

import numpy as np

#: Per-fabric cut-off: factor on the most features two different stored photos share, and a floor.
ALPHAS = (1.0, 1.25, 1.5, 2.0, 3.0)
MIN_CUT = 12

TRANSFORMS = ("crop", "turn_zoom", "tilt", "light", "jpeg_blur", "screen", "all")


def _rng(seed) -> np.random.Generator:
    return np.random.default_rng(zlib.crc32(repr(seed).encode()))


def _warp(img: np.ndarray, M: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    import cv2

    return cv2.warpPerspective(img, M, size, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)


def crop(img, rng):
    h, w = img.shape[:2]
    f = rng.uniform(0.5, 0.8)
    ch, cw = int(h * f), int(w * f)
    y, x = rng.integers(0, h - ch + 1), rng.integers(0, w - cw + 1)
    return img[y : y + ch, x : x + cw]


def turn_zoom(img, rng):
    import cv2

    h, w = img.shape[:2]
    ang, sc = rng.uniform(-25, 25), rng.uniform(0.75, 1.35)
    M = np.vstack([cv2.getRotationMatrix2D((w / 2, h / 2), ang, sc), [0, 0, 1]])
    return _warp(img, M, (w, h))


def tilt(img, rng):
    import cv2

    h, w = img.shape[:2]
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    dst = (src + rng.uniform(-0.1, 0.1, (4, 2)) * [w, h]).astype(np.float32)
    return _warp(img, cv2.getPerspectiveTransform(src, dst), (w, h))


def light(img, rng):
    x = img.astype(np.float32) / 255.0
    x = x ** rng.uniform(0.6, 1.6)
    x = x * rng.uniform(0.6, 1.3) + rng.uniform(-0.1, 0.1)
    x = x * rng.uniform(0.85, 1.15, 3)  # colour cast
    return np.clip(x * 255, 0, 255).astype(np.uint8)


def _jpeg(img, q):
    import cv2

    ok, buf = cv2.imencode(".jpg", img[..., ::-1], [cv2.IMWRITE_JPEG_QUALITY, int(q)])
    return cv2.imdecode(buf, cv2.IMREAD_COLOR)[..., ::-1]


def jpeg_blur(img, rng):
    import cv2

    s = rng.uniform(0.8, 1.6)
    return _jpeg(cv2.GaussianBlur(img, (0, 0), s), rng.integers(35, 70))


def screen(img, rng):
    """A phone photo of the photo shown on a screen: pixel grid, moire, glare, blur."""
    import cv2

    h, w = img.shape[:2]
    f = rng.uniform(0.45, 0.7)  # the screen shows it smaller than the original
    small = cv2.resize(img, (int(w * f), int(h * f)), interpolation=cv2.INTER_AREA)
    grid = cv2.resize(small, (w, h), interpolation=cv2.INTER_NEAREST).astype(np.float32)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    period, ang = rng.uniform(3.0, 7.0), rng.uniform(0, math.pi)
    moire = 1 + 0.08 * np.sin(2 * math.pi * (xx * math.cos(ang) + yy * math.sin(ang)) / period)
    glare = 1 + 0.25 * np.exp(
        -(((xx - rng.uniform(0, w)) ** 2 + (yy - rng.uniform(0, h)) ** 2) / (0.1 * w * h))
    )
    x = grid * (moire * glare)[..., None]
    x = cv2.GaussianBlur(np.clip(x, 0, 255).astype(np.uint8), (0, 0), rng.uniform(0.6, 1.2))
    return _jpeg(tilt(x, rng), rng.integers(60, 85))


def all_of_them(img, rng):
    return jpeg_blur(light(tilt(turn_zoom(crop(img, rng), rng), rng), rng), rng)


_FN = dict(
    crop=crop,
    turn_zoom=turn_zoom,
    tilt=tilt,
    light=light,
    jpeg_blur=jpeg_blur,
    screen=screen,
    all=all_of_them,
)


def alter(img: np.ndarray, name: str, seed) -> np.ndarray:
    return np.ascontiguousarray(_FN[name](img, _rng((name, seed))))


def phash(img: np.ndarray) -> np.ndarray:
    """64-bit perceptual hash (DCT of a 32 x 32 grey thumbnail), as a 0/1 vector."""
    import cv2

    g = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY) if img.ndim == 3 else img
    g = cv2.resize(g, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32)
    d = cv2.dct(g)[:8, :8].flatten()
    return (d > np.median(d[1:])).astype(np.uint8)


def auroc(neg, pos) -> float:
    neg, pos = np.asarray(neg, float), np.asarray(pos, float)
    allv = np.concatenate([neg, pos])
    order = allv.argsort(kind="mergesort")
    ranks = np.empty(len(allv))
    ranks[order] = np.arange(1, len(allv) + 1)
    _, inv, counts = np.unique(allv, return_inverse=True, return_counts=True)
    sums = np.bincount(inv, ranks)
    ranks = (sums / counts)[inv]
    rp = ranks[len(neg) :].sum()
    return float((rp - len(pos) * (len(pos) + 1) / 2) / (len(neg) * len(pos)))


def evaluate(scores: np.ndarray, far: float = 0.001) -> dict:
    """``scores[i, j]``: query made from stored photo i against stored photo j."""
    n = scores.shape[0]
    pos = np.diag(scores)
    neg = scores[~np.eye(n, dtype=bool)]
    cut = float(np.quantile(neg, 1 - far, method="higher"))
    top1 = float((scores.argmax(1) == np.arange(n)).mean())
    return dict(
        auroc=auroc(neg, pos),
        caught_at_far=float((pos > cut).mean()),
        cut=cut,
        top1=top1,
        neg_max=float(neg.max()),
        pos_median=float(np.median(pos)),
    )


def caught_at(scores: np.ndarray, cut: float) -> tuple[float, float]:
    """(share of replays caught, share of honest pairs flagged) at a fixed cut-off."""
    n = scores.shape[0]
    pos = np.diag(scores)
    neg = scores[~np.eye(n, dtype=bool)]
    return float((pos >= cut).mean()), float((neg >= cut).mean())
