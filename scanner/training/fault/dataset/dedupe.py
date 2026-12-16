"""Exact and near-duplicate removal across all sources.

Fingerprints are taken from the decoded, resized RGB pixels (not file bytes), so a PNG and a JPEG
of the same picture, or a re-saved copy, still match:
  sha1   of the raw pixel buffer (+ shape)                 -> exact duplicates
  dHash  64-bit difference hash of a 9x8 grey thumb        -> candidates (hamming <= max_hamming)
  pHash  64-bit DCT hash of a 32x32 grey thumb             -> candidates (hamming <= max_hamming)
  feat   Laplacian of a 32x32 grey thumb, unit norm        -> candidates AND confirmation
                                                              (correlation >= min_corr)

Why not hashes alone: on fabric, a 9x8 or 8x8 DCT summary is dominated by lighting falloff, so
different swatches shot under one lamp get identical hashes, while a JPEG re-save of one swatch
can flip 6+ dHash bits because neighbouring cells of a uniform texture are nearly equal. The
Laplacian cancels lighting ramps and keeps the yarn texture: unrelated swatches correlate near 0,
re-encoded or resized copies above 0.9. So a pair is a near duplicate when any candidate test
fires AND the Laplacian correlation is >= min_corr (the hash tests only add candidates; the
correlation search alone already finds every confirmed pair, they are kept as the SPEC's rule).
Known blind spot: two different photos of a perfectly periodic fabric taken at the same pixel
phase look identical at thumbnail scale; real woven fabric drifts in phase, so this is rare.

Rotated and mirrored copies (augmented re-uploads): the Laplacian thumbnail of a rotated or
mirrored image is the same rotation/mirror of the original's thumbnail, so each image is also
compared under the 7 other symmetries of the square (``dihedral``; same min_corr). Eight
chances make the 32x32 test too loose on regular weaves (different photos of one weave can share
a thumbnail up to a rotation: 62 such pairs among 4000 synthetic weaves), so a rotated match must
also pass the crop test's pixel check on the rotated ``thumb`` (``rotated_score``: same NCC and
margin thresholds, shifts up to ROT_SHIFT px); that rejected all 62 and kept every real copy.

Crops (a re-upload that trims or cuts a photo): the global thumbnail moves with the crop, so a
second test runs on a blur-normalised grey ``thumb`` (max side VERIFY_SIDE) kept per image:
  candidates  the crop's 16x16 Laplacian vs 90 windows of every other image (3 x 3 anchors:
              corners, edge centres, centre; side 0.95 .. 0.5 of the image), top CROP_TOP_K per
              image with correlation >= CROP_MIN_CAND (a blocked matrix product)
  verify      the crop is warped into the candidate's frame at the scale the native sizes imply
              (a native-resolution crop) and at the window scale +-4 %, with matched blur, then
              normalised cross-correlation of a band-pass (sigma 0.5..2 px) over the whole crop
              and every position, refined to sub-pixel. A pair is a crop when the peak is
              >= CROP_MIN_NCC AND beats the best peak more than 3 px away by >= CROP_MIN_MARGIN.
The margin is what keeps different photos of one periodic fabric apart: their correlation can
reach 0.94 at some alignment, but a periodic texture aligns about as well one period further, so
their peak is never unique (margin <= 0.015 on the real-photo check), while a true crop's is.
Measured on 165 real fabric photos, each copy kind tested alone (originals + one kind): crops
90/80 % centre and 85 % corner 120/120 (before: 0/120), rotations 90/180 and mirrors 160/160
(before: 0/160), JPEG q40 40/40 (before 37/40); with all kinds together pairwise precision 1.0,
no cluster mixing two originals, and two AITEX windows of one fabric that overlap by half (corr
0.882) not merged. Not caught: crops placed anywhere but a corner, an edge centre or the centre
(the candidate windows miss them; 18/40 alone), crops under 50 % of the side, and crops that are
also rotated (0/40).

Candidate search is fast for 20k+ images: hashes use multi-index buckets (64 bits cut into 5
chunks; by pigeonhole two hashes within hamming 4 share one chunk exactly), and the feature tests
are blocked matrix products (20k x 900 floats, x 8 symmetries; crop windows 20k x 20k x 90 x 196).
"""

from __future__ import annotations

import hashlib
import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass

import numpy as np

FEAT_SIDE = 32
_CHUNKS = ((0, 13), (13, 26), (26, 39), (39, 52), (52, 64))
_BLOCK = 1024
_POP8 = np.array([bin(i).count("1") for i in range(256)], dtype=np.uint8)

#: The 8 symmetries of the square as (quarter turns, mirror); index 0 is the identity.
D4 = tuple((k, m) for k in range(4) for m in (False, True))
D4_NAMES = tuple(f"rot{90 * k}{'+mirror' if m else ''}" for k, m in D4)

#: Crop test (see the module docstring). Thumb: grey, max side VERIFY_SIDE, Gaussian blur of
#: VERIFY_SIGMA thumb pixels (so every thumb has the same blur whatever its native size), then
#: stretched to 0..255 (correlation ignores gain and offset; it keeps low-contrast cloth above
#: the 8-bit step). Images with grey std < FLAT_STD get no thumb (blank, nothing to match).
VERIFY_SIDE = 160
VERIFY_SIGMA = 0.8
FLAT_STD = 2.0
MIN_THUMB_SIDE = 24
WIN_SIDE = 16
WIN_ANCHORS = (0.0, 0.5, 1.0)
WIN_SCALES = (0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5)
CROP_MIN_CAND = 0.5
CROP_TOP_K = 6
CROP_MIN_NCC = 0.88
CROP_MIN_MARGIN = 0.03
_BAND = (0.5, 2.0)  # band-pass sigmas (thumb px) for the crop correlation
_PEAK_RADIUS = 3  # px around the peak left out when finding the runner-up peak
ROT_SHIFT = 12  # rotated-copy check: shifts searched, px of the thumb


@dataclass(frozen=True)
class Fingerprint:
    sha1: str
    dhash: int
    phash: int
    feat: np.ndarray  # float32 ((FEAT_SIDE - 2) ** 2,), unit norm (zeros for flat images)
    size: tuple[int, int] = (0, 0)  # (h, w) of the fingerprinted image
    thumb: np.ndarray | None = None  # uint8 crop-test thumb (see VERIFY_SIDE); None: no crop test


@dataclass(frozen=True)
class Candidate:
    """What the keep rule needs to know about one item."""

    fp: Fingerprint
    source: str
    priority: int
    path: str
    area: int
    has_mask: bool = False
    is_defect: bool = False


def _grey(rgb: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    from PIL import Image

    img = Image.fromarray(np.ascontiguousarray(rgb)).convert("L")
    return np.asarray(img.resize(size, Image.Resampling.BOX), dtype=np.float32)


def _bits_to_int(bits: np.ndarray) -> int:
    out = 0
    for b in bits.ravel():
        out = (out << 1) | int(bool(b))
    return out


def _dct_matrix(n: int) -> np.ndarray:
    k = np.arange(n)[:, None]
    i = np.arange(n)[None, :]
    m = np.cos(np.pi * (2 * i + 1) * k / (2 * n)) * np.sqrt(2.0 / n)
    m[0] /= np.sqrt(2.0)
    return m.astype(np.float64)


_DCT32 = _dct_matrix(32)


def pixel_sha1(rgb: np.ndarray) -> str:
    h = hashlib.sha1()
    h.update(f"{rgb.shape}|{rgb.dtype}|".encode())
    h.update(np.ascontiguousarray(rgb).tobytes())
    return h.hexdigest()


def dhash(rgb: np.ndarray) -> int:
    g = _grey(rgb, (9, 8))
    return _bits_to_int(g[:, 1:] > g[:, :-1])


def phash(rgb: np.ndarray) -> int:
    g = _grey(rgb, (32, 32)).astype(np.float64)
    c = (_DCT32 @ g @ _DCT32.T)[:8, :8]
    med = np.median(c.ravel()[1:])
    return _bits_to_int(c > med)


def laplacian_feat(grey: np.ndarray) -> np.ndarray:
    """Discrete Laplacian of a grey thumbnail (interior pixels), zero mean, unit norm. The
    Laplacian cancels any linear lighting ramp, leaving the fine texture."""
    g = np.asarray(grey, dtype=np.float32)
    lap = 4 * g[1:-1, 1:-1] - g[:-2, 1:-1] - g[2:, 1:-1] - g[1:-1, :-2] - g[1:-1, 2:]
    v = (lap - lap.mean()).ravel().astype(np.float32)
    n = float(np.linalg.norm(v))
    return v / n if n > 1e-6 else np.zeros_like(v)


def highpass_feat(rgb: np.ndarray) -> np.ndarray:
    return laplacian_feat(_grey(rgb, (FEAT_SIDE, FEAT_SIDE)))


@contextmanager
def _serial_cv2():
    """Run OpenCV single-threaded inside the block, then restore its setting. OpenCV otherwise
    starts a thread pool on first use, and the dataset builder forks worker processes after
    fingerprinting (fork with live threads can deadlock the children). Restoring the setting
    does not start the pool."""
    import cv2

    prev = cv2.getNumThreads()
    if prev <= 1:
        # Already serial. Don't touch the setting: in a child forked from a process whose OpenCV
        # pool had started, any setNumThreads call waits forever on the parent's pool locks (the
        # builder's pool_map sets 0 before forking for exactly this case).
        yield cv2
        return
    cv2.setNumThreads(1)
    try:
        yield cv2
    finally:
        cv2.setNumThreads(prev)


def crop_thumb(rgb: np.ndarray, side: int = VERIFY_SIDE) -> np.ndarray | None:
    """Grey thumb for the crop test: max side ``side`` (never enlarged), blurred to VERIFY_SIGMA
    thumb pixels whatever the native size, stretched to 0..255. None for a flat image."""
    with _serial_cv2() as cv2:
        return _crop_thumb(cv2, rgb, side)


def _crop_thumb(cv2, rgb: np.ndarray, side: int) -> np.ndarray | None:
    g = np.asarray(rgb)
    g = cv2.cvtColor(g, cv2.COLOR_RGB2GRAY) if g.ndim == 3 else g
    g = g.astype(np.float32)
    if float(g.std()) < FLAT_STD:
        return None
    h, w = g.shape
    s = min(1.0, side / max(h, w))
    g = cv2.GaussianBlur(g, (0, 0), VERIFY_SIGMA / s)
    if s < 1:
        g = cv2.resize(
            g, (max(1, round(w * s)), max(1, round(h * s))), interpolation=cv2.INTER_AREA
        )
    if min(g.shape) < MIN_THUMB_SIDE:
        return None
    lo, hi = float(g.min()), float(g.max())
    return np.round((g - lo) * (255.0 / max(hi - lo, 1e-6))).astype(np.uint8)


def fingerprint(rgb: np.ndarray, thumb: bool = True) -> Fingerprint:
    """All fingerprints of one RGB image; ``thumb=False`` skips the crop-test thumb."""
    return Fingerprint(
        pixel_sha1(rgb),
        dhash(rgb),
        phash(rgb),
        highpass_feat(rgb),
        (int(rgb.shape[0]), int(rgb.shape[1])),
        crop_thumb(rgb) if thumb else None,
    )


def popcount64(x: np.ndarray) -> np.ndarray:
    x = np.ascontiguousarray(x, dtype=np.uint64)
    return _POP8[x.view(np.uint8)].reshape(*x.shape, 8).sum(axis=-1, dtype=np.int64)


def hamming(a: int, b: int) -> int:
    return bin((a ^ b) & ((1 << 64) - 1)).count("1")


class _UnionFind:
    def __init__(self, n: int) -> None:
        self.parent = list(range(n))

    def find(self, i: int) -> int:
        while self.parent[i] != i:
            self.parent[i] = self.parent[self.parent[i]]
            i = self.parent[i]
        return i

    def union(self, a: int, b: int) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.parent[max(ra, rb)] = min(ra, rb)


def _unique_pairs(parts: list[np.ndarray]) -> np.ndarray:
    parts = [p for p in parts if len(p)]
    if not parts:
        return np.zeros((0, 2), np.int64)
    return np.unique(np.concatenate(parts).astype(np.int64), axis=0)


def hash_candidates(h: np.ndarray, max_hamming: int) -> np.ndarray:
    """Pairs (i < j) with hamming(h[i], h[j]) <= max_hamming (exact for max_hamming <= 4), as a
    (k, 2) int64 array, via multi-index buckets."""
    h = np.asarray(h, dtype=np.uint64)
    found: list[np.ndarray] = []
    for lo, hi in _CHUNKS:
        mask = np.uint64((1 << (hi - lo)) - 1)
        keys = (h >> np.uint64(lo)) & mask
        order = np.argsort(keys, kind="stable")
        sk = keys[order]
        cuts = np.flatnonzero(sk[1:] != sk[:-1]) + 1
        for g in np.split(order, cuts):
            if len(g) < 2:
                continue
            g = np.sort(g)
            for s in range(0, len(g), _BLOCK):
                rows = g[s : s + _BLOCK]
                ham = popcount64(h[rows, None] ^ h[None, g])
                ii, jj = np.nonzero(ham <= max_hamming)
                a, b = rows[ii], g[jj]
                keep = a < b
                if keep.any():
                    found.append(np.stack([a[keep], b[keep]], axis=1))
    return _unique_pairs(found)


def corr_candidates(feats: np.ndarray, min_corr: float) -> np.ndarray:
    """Pairs (i < j) with feats[i] . feats[j] >= min_corr, by blocked matrix products."""
    f = np.asarray(feats, dtype=np.float32)
    found: list[np.ndarray] = []
    for s in range(0, len(f), _BLOCK):
        sims = f[s : s + _BLOCK] @ f[s:].T  # only columns j >= block start
        ii, jj = np.nonzero(sims >= min_corr)
        a, b = ii + s, jj + s
        keep = a < b
        if keep.any():
            found.append(np.stack([a[keep], b[keep]], axis=1))
    return _unique_pairs(found)


def d4_feats(feats: np.ndarray, t: int) -> np.ndarray:
    """Laplacian thumbnail features (n, d) under symmetry ``D4[t]``: the feature of the rotated
    or mirrored image, without recomputing it."""
    k, mirror = D4[t]
    side = FEAT_SIDE - 2
    f = np.asarray(feats, np.float32).reshape(-1, side, side)
    f = np.rot90(f, k, axes=(1, 2))
    if mirror:
        f = f[:, :, ::-1]
    return np.ascontiguousarray(f).reshape(len(f), -1)


def dihedral_candidates(feats: np.ndarray, min_corr: float) -> np.ndarray:
    """Pairs (i < j) where some rotation or mirror of i correlates >= min_corr with j."""
    f = np.asarray(feats, dtype=np.float32)
    found: list[np.ndarray] = []
    for s in range(0, len(f), _BLOCK):
        cols = f[s:].T
        for t in range(1, len(D4)):
            sims = d4_feats(f[s : s + _BLOCK], t) @ cols
            ii, jj = np.nonzero(sims >= min_corr)
            a, b = ii + s, jj + s
            keep = a < b
            if keep.any():
                found.append(np.stack([a[keep], b[keep]], axis=1))
    return _unique_pairs(found)


def _best_d4(
    feats: np.ndarray, pairs: np.ndarray, dihedral: bool, min_corr: float = 2.0
) -> tuple[np.ndarray, ...]:
    """(best correlation, its symmetry index) of each pair, over D4 when ``dihedral``. A pair
    that already reaches ``min_corr`` unrotated stays unrotated (symmetric weaves can score a
    hair higher under a symmetry; that is still a plain near copy)."""
    a, b = feats[pairs[:, 0]], feats[pairs[:, 1]]
    best = np.einsum("ij,ij->i", a, b)
    which = np.zeros(len(pairs), np.int64)
    if dihedral:
        plain = best >= min_corr
        for t in range(1, len(D4)):
            c = np.einsum("ij,ij->i", d4_feats(a, t), b)
            better = (c > best + 1e-6) & ~plain
            best, which = np.where(better, c, best), np.where(better, t, which)
    return best, which


def _threaded(fn, jobs: list, workers: int | None = None) -> list:
    """fn over jobs in threads (OpenCV releases the GIL), OpenCV itself single-threaded."""
    workers = workers or min(8, os.cpu_count() or 1)
    with _serial_cv2():
        if workers > 1 and len(jobs) > 16:
            with ThreadPoolExecutor(workers) as pool:
                return list(pool.map(fn, jobs, chunksize=8))
        return [fn(j) for j in jobs]


def _verify_rotated(fps: list[Fingerprint], rows: list[tuple]) -> list[tuple]:
    """Drop rotated/mirrored pairs whose thumbs do not match pixel for pixel (``rotated_score``).
    The 32x32 test alone is too coarse under 8 symmetries: different photos of one regular
    weave can share a thumbnail up to a rotation. Pairs without thumbs (flat images, or
    fingerprints made without one) keep the thumbnail verdict."""
    todo = [
        k
        for k, r in enumerate(rows)
        if r[5] and fps[r[0]].thumb is not None and fps[r[1]].thumb is not None
    ]
    if not todo:
        return rows

    def one(k):
        i, j, *_, t = rows[k]
        return rotated_score(fps[i].thumb, fps[j].thumb, t)

    scores = _threaded(one, todo)
    bad = {
        k
        for k, (peak, margin) in zip(todo, scores, strict=True)
        if peak < CROP_MIN_NCC or margin < CROP_MIN_MARGIN
    }
    return [r for k, r in enumerate(rows) if k not in bad]


def _near(
    fps: list[Fingerprint], max_hamming: int, min_corr: float, dihedral: bool
) -> list[tuple[int, int, int, int, float, int]]:
    """Confirmed pairs (i, j, dhash_dist, phash_dist, corr, symmetry index), i < j."""
    if len(fps) < 2:
        return []
    dh = np.array([f.dhash for f in fps], dtype=np.uint64)
    ph = np.array([f.phash for f in fps], dtype=np.uint64)
    feats = np.stack([f.feat for f in fps]).astype(np.float32)
    parts = [
        hash_candidates(dh, max_hamming),
        hash_candidates(ph, max_hamming),
        corr_candidates(feats, min_corr),
    ]
    out = _score_pairs(feats, dh, ph, _unique_pairs(parts), min_corr, False)
    if not dihedral:
        return sorted(out)
    # Pairs found only under a symmetry. A hash is not rotation invariant, so only the symmetry
    # search's own pairs need the 8 symmetries scored (hash candidates can number millions on
    # look-alike fabric). A pair that is already a plain near copy keeps symmetry 0 there.
    rot = _score_pairs(feats, dh, ph, dihedral_candidates(feats, min_corr), min_corr, True)
    out += _verify_rotated(fps, [r for r in rot if r[5]])
    return sorted(out)


def _score_pairs(feats, dh, ph, cand: np.ndarray, min_corr: float, dihedral: bool) -> list[tuple]:
    out: list[tuple[int, int, int, int, float, int]] = []
    for s in range(0, len(cand), 16384):
        c = cand[s : s + 16384]
        corr, which = _best_d4(feats, c, dihedral, min_corr)
        ok = corr >= min_corr
        a, b = c[ok, 0], c[ok, 1]
        d = popcount64(dh[a] ^ dh[b])
        p = popcount64(ph[a] ^ ph[b])
        for i, j, di, pi, r, t in zip(a, b, d, p, corr[ok], which[ok], strict=True):
            out.append((int(i), int(j), int(di), int(pi), float(r), int(t)))
    return out


def near_pairs(
    fps: list[Fingerprint], max_hamming: int = 4, min_corr: float = 0.90, dihedral: bool = True
) -> list[tuple[int, int, int, int, float]]:
    """Confirmed near-duplicate pairs (i, j, dhash_dist, phash_dist, corr), i < j. With
    ``dihedral`` a rotated or mirrored copy counts too (corr is then the best over the 8
    symmetries of the square)."""
    return [r[:5] for r in _near(fps, max_hamming, min_corr, dihedral)]


# ---- crops ------------------------------------------------------------------------------------


def _windows(thumb: np.ndarray, scales=WIN_SCALES) -> np.ndarray:
    """Laplacian features (WIN_SIDE - 2)^2 of the anchored windows of a thumb, scale-major
    (window index = scale index * 9 + anchor). Cell means come from one integral image, so all
    windows of an image cost about as much as one resize."""
    t = np.asarray(thumb, np.float64)
    h, w = t.shape
    ii = np.zeros((h + 1, w + 1))
    ii[1:, 1:] = t.cumsum(0).cumsum(1)
    edges = np.linspace(0.0, 1.0, WIN_SIDE + 1)
    ys, xs = [], []
    for c in scales:
        hh, ww = c * h, c * w
        for ay in WIN_ANCHORS:
            for ax in WIN_ANCHORS:
                ys.append(ay * (h - hh) + edges * hh)
                xs.append(ax * (w - ww) + edges * ww)
    y = np.clip(np.round(np.array(ys)).astype(np.int64), 0, h)  # (n_win, WIN_SIDE + 1)
    x = np.clip(np.round(np.array(xs)).astype(np.int64), 0, w)
    y1, y0 = y[:, 1:, None], y[:, :-1, None]
    x1, x0 = x[:, None, 1:], x[:, None, :-1]
    area = np.maximum((y1 - y0) * (x1 - x0), 1)
    cells = (ii[y1, x1] - ii[y0, x1] - ii[y1, x0] + ii[y0, x0]) / area
    lap = (
        4 * cells[:, 1:-1, 1:-1]
        - cells[:, :-2, 1:-1]
        - cells[:, 2:, 1:-1]
        - cells[:, 1:-1, :-2]
        - cells[:, 1:-1, 2:]
    ).reshape(len(y), -1)
    lap -= lap.mean(axis=1, keepdims=True)
    norm = np.linalg.norm(lap, axis=1, keepdims=True)
    return np.where(norm > 1e-6, lap / np.maximum(norm, 1e-12), 0.0).astype(np.float32)


def _full_feat(thumb: np.ndarray) -> np.ndarray:
    return _windows(thumb, (1.0,))[4]  # scale 1: every anchor is the whole thumb


def crop_candidates(
    thumbs: list[np.ndarray | None], min_score: float = CROP_MIN_CAND, top_k: int = CROP_TOP_K
) -> list[tuple[int, int, float, int]]:
    """(b, a, score, window index): image b may be a crop of image a. For each b, the top_k
    images a whose best anchored window correlates >= min_score with the whole of b."""
    idx = [i for i, t in enumerate(thumbs) if t is not None]
    if len(idx) < 2 or top_k <= 0:
        return []
    full = np.stack([_full_feat(thumbs[i]) for i in idx]).astype(np.float32)
    n, nw = len(idx), len(WIN_SCALES) * len(WIN_ANCHORS) ** 2
    top_s = np.full((n, top_k), -np.inf, np.float32)
    top_a = np.zeros((n, top_k), np.int64)
    top_w = np.zeros((n, top_k), np.int64)
    gal = 256
    for g0 in range(0, n, gal):
        wins = np.concatenate([_windows(thumbs[i]) for i in idx[g0 : g0 + gal]]).astype(np.float32)
        ng = len(wins) // nw
        for r0 in range(0, n, 512):
            sims = (full[r0 : r0 + 512] @ wins.T).reshape(-1, ng, nw)
            best_w = sims.argmax(axis=2)
            best = np.take_along_axis(sims, best_w[..., None], axis=2)[..., 0]
            rows = np.arange(r0, r0 + len(best))
            self_cols = rows - g0
            inside = (self_cols >= 0) & (self_cols < ng)
            best[np.flatnonzero(inside), self_cols[inside]] = -np.inf  # not itself
            all_s = np.concatenate([top_s[rows], best], axis=1)
            all_a = np.concatenate(
                [top_a[rows], np.broadcast_to(np.arange(g0, g0 + ng), best.shape)], 1
            )
            all_w = np.concatenate([top_w[rows], best_w], axis=1)
            pick = np.argpartition(-all_s, top_k - 1, axis=1)[:, :top_k]
            top_s[rows] = np.take_along_axis(all_s, pick, 1)
            top_a[rows] = np.take_along_axis(all_a, pick, 1)
            top_w[rows] = np.take_along_axis(all_w, pick, 1)
    out = []
    for r in range(n):
        for s_, a_, w_ in zip(top_s[r], top_a[r], top_w[r], strict=True):
            if s_ >= min_score:
                out.append((idx[r], idx[int(a_)], float(s_), int(w_)))
    return out


def _band(x: np.ndarray) -> np.ndarray:
    import cv2

    lo, hi = _BAND
    return cv2.GaussianBlur(x, (0, 0), lo) - cv2.GaussianBlur(x, (0, 0), hi)


def _into_frame(tb: np.ndarray, r: float, dx: float = 0.0, dy: float = 0.0):
    """Thumb b scaled by r (and shifted by dx, dy) into a's pixels with a's blur. Returns the
    warped b and the extra blur a then needs (b enlarged: its blur grew by r)."""
    import cv2

    if r < 1:
        tb = cv2.GaussianBlur(tb, (0, 0), VERIFY_SIGMA * float(np.sqrt(1 / r**2 - 1)))
    w, h = int(tb.shape[1] * r), int(tb.shape[0] * r)
    m = np.float32([[r, 0, dx], [0, r, dy]])
    out = cv2.warpAffine(tb, m, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    return out, (VERIFY_SIGMA * float(np.sqrt(r**2 - 1)) if r > 1.001 else 0.0)


def _subpixel(left: float, mid: float, right: float) -> float:
    d = left - 2 * mid + right
    return 0.0 if abs(d) < 1e-9 else float(np.clip(0.5 * (left - right) / d, -0.5, 0.5))


def crop_score(
    thumb_b: np.ndarray, thumb_a: np.ndarray, size_b, size_a, window: int
) -> tuple[float, float, float]:
    """(peak, margin, scale) of b found inside a: peak normalised cross-correlation of the
    band-passed thumbs over every position, how far it beats the best peak > 3 px away, and the
    side of b as a fraction of a's at the peak. ``window`` (from crop_candidates) sets the
    scales tried."""
    import cv2

    tb, ta = np.asarray(thumb_b, np.float32), np.asarray(thumb_a, np.float32)
    ha, wa = ta.shape
    c = WIN_SCALES[window // len(WIN_ANCHORS) ** 2]
    scales = [c * (1 + d) for d in (-0.04, -0.03, -0.02, -0.01, 0.0, 0.01, 0.02, 0.03, 0.04)]
    if size_a[0] and size_a[1]:
        native = size_b[1] / size_a[1]  # a crop kept at native resolution: the exact scale
        if abs(size_b[0] / size_a[0] - native) < 0.01 and abs(native - c) < 0.12:
            scales.insert(0, native)
    pad = int(np.ceil(2 * _BAND[1]))
    best = None
    for cc in scales:
        r = cc * wa / tb.shape[1]
        h, w = int(tb.shape[0] * r), int(tb.shape[1] * r)
        if min(h, w) - 2 * pad < 12 or h > ha or w > wa:  # b does not fit inside a
            continue
        wb, extra = _into_frame(tb, r)
        band_a = _band(cv2.GaussianBlur(ta, (0, 0), extra) if extra else ta)
        tpl = _band(wb)[pad:-pad, pad:-pad]
        res = cv2.matchTemplate(band_a, tpl, cv2.TM_CCOEFF_NORMED)
        py, px = np.unravel_index(int(res.argmax()), res.shape)
        if best is None or res[py, px] > best[0]:
            best = (float(res[py, px]), r, extra, res, int(py), int(px))
    if best is None:
        return -1.0, 0.0, 0.0
    peak, r, extra, res, py, px = best
    rest = res.copy()
    k = _PEAK_RADIUS
    rest[max(0, py - k) : py + k + 1, max(0, px - k) : px + k + 1] = -1.0
    runner_up = max(0.0, float(rest.max()))
    # sub-pixel: shift b by the parabola's fraction and look again around the peak
    dy = (
        _subpixel(res[py - 1, px], res[py, px], res[py + 1, px]) if 0 < py < res.shape[0] - 1 else 0
    )
    dx = (
        _subpixel(res[py, px - 1], res[py, px], res[py, px + 1]) if 0 < px < res.shape[1] - 1 else 0
    )
    if dx or dy:
        wb, _ = _into_frame(tb, r, -dx, -dy)
        band_a = _band(cv2.GaussianBlur(ta, (0, 0), extra) if extra else ta)
        tpl = _band(wb)[pad:-pad, pad:-pad]
        sub = band_a[max(0, py - 1) : py + 2 + tpl.shape[0], max(0, px - 1) : px + 2 + tpl.shape[1]]
        if sub.shape[0] >= tpl.shape[0] and sub.shape[1] >= tpl.shape[1]:
            peak = max(peak, float(cv2.matchTemplate(sub, tpl, cv2.TM_CCOEFF_NORMED).max()))
    return peak, peak - runner_up, r * tb.shape[1] / wa


def rotated_score(thumb_a: np.ndarray, thumb_b: np.ndarray, t: int) -> tuple[float, float]:
    """(peak, margin) of thumb a under symmetry ``D4[t]`` against thumb b, same frame: normalised
    cross-correlation of the band-passed thumbs over shifts up to ROT_SHIFT px, and how far the
    peak beats the best shift > 3 px from it (as in ``crop_score``)."""
    import cv2

    k, mirror = D4[t]
    ta = np.rot90(np.asarray(thumb_a, np.float32), k)
    ta = np.ascontiguousarray(ta[:, ::-1] if mirror else ta)
    tb = np.asarray(thumb_b, np.float32)
    if abs(np.log((ta.shape[0] / ta.shape[1]) / (tb.shape[0] / tb.shape[1]))) > 0.03:
        return -1.0, 0.0  # different aspect ratios: not a rotated copy
    if ta.shape != tb.shape:
        ta = cv2.resize(ta, (tb.shape[1], tb.shape[0]), interpolation=cv2.INTER_LINEAR)
    pad = ROT_SHIFT + int(np.ceil(2 * _BAND[1]))
    tpl = _band(ta)[pad:-pad, pad:-pad]
    if min(tpl.shape) < 12:
        return -1.0, 0.0
    res = cv2.matchTemplate(_band(tb), tpl, cv2.TM_CCOEFF_NORMED)
    py, px = np.unravel_index(int(res.argmax()), res.shape)
    peak = float(res[py, px])
    r = _PEAK_RADIUS
    res[max(0, py - r) : py + r + 1, max(0, px - r) : px + r + 1] = -1.0
    return peak, peak - max(0.0, float(res.max()))


def crop_pairs(
    fps: list[Fingerprint],
    min_ncc: float = CROP_MIN_NCC,
    min_margin: float = CROP_MIN_MARGIN,
    skip=None,
    workers: int | None = None,
) -> list[tuple[int, int, float, float, float]]:
    """(b, a, peak, margin, scale): image b is a crop of image a (scale ~1: a heavily re-encoded
    full copy the thumbnail test missed). ``skip(b, a)`` -> True leaves a pair
    out (e.g. already in one duplicate cluster). Verification runs in threads (OpenCV releases
    the GIL)."""
    cand = crop_candidates([f.thumb for f in fps])
    seen: set[tuple[int, int]] = set()
    todo = []
    for b, a, _, w in cand:  # both directions may come up; only b inside a can verify
        if (b, a) in seen or (skip is not None and skip(b, a)):
            continue
        seen.add((b, a))
        todo.append((b, a, w))

    def one(job):
        b, a, w = job
        fb, fa = fps[b], fps[a]
        return crop_score(fb.thumb, fa.thumb, fb.size, fa.size, w)

    scores = _threaded(one, todo, workers)
    out = [
        (b, a, peak, margin, scale)
        for (b, a, _), (peak, margin, scale) in zip(todo, scores, strict=True)
        if peak >= min_ncc and margin >= min_margin
    ]
    return sorted(out)


def _rank(c: Candidate) -> tuple:
    return (-c.priority, -int(c.is_defect), -int(c.has_mask), -c.area, c.path)


def dedupe(
    items: list[Candidate],
    max_hamming: int = 4,
    min_corr: float = 0.90,
    dihedral: bool = True,
    crops: bool = True,
) -> tuple[list[int], list[dict]]:
    """Indices to keep (ascending) and one report row per removed item.

    A cluster joins exact copies, near copies (``dihedral``: also rotated or mirrored) and
    (``crops``) crops with the photo they were cut from. Keep rule inside a cluster: higher
    source priority, then a defect over a good copy, then an item with a mask, then larger
    resolution, then the smaller original path. Report ``reason``: exact, near, rotated (a
    rotation or mirror; ``corr`` is the best over the symmetries) or crop (``corr`` is the
    crop test's peak correlation; a full-size copy found by the crop test is reported near)."""
    n = len(items)
    uf = _UnionFind(n)
    by_sha: dict[str, int] = {}
    for i, c in enumerate(items):
        first = by_sha.setdefault(c.fp.sha1, i)
        if first != i:
            uf.union(first, i)
    direct: dict[tuple[int, int], tuple[str, float]] = {}
    for i, j, _, _, corr, t in _near([c.fp for c in items], max_hamming, min_corr, dihedral):
        uf.union(i, j)
        direct[(i, j)] = ("near" if t == 0 else "rotated", corr)
    if crops:
        skip = lambda b, a: uf.find(a) == uf.find(b)  # noqa: E731
        for b, a, peak, _, scale in crop_pairs([c.fp for c in items], skip=skip):
            uf.union(a, b)
            direct[(min(a, b), max(a, b))] = ("crop" if scale < 0.98 else "near", peak)
    node_reason: dict[int, str] = {}
    for (i, j), (reason, _) in sorted(direct.items()):
        node_reason.setdefault(i, reason)
        node_reason.setdefault(j, reason)
    clusters: dict[int, list[int]] = {}
    for i in range(n):
        clusters.setdefault(uf.find(i), []).append(i)
    keep: list[int] = []
    report: list[dict] = []
    for members in clusters.values():
        best = min(members, key=lambda i: _rank(items[i]))
        keep.append(best)
        labels = {items[i].is_defect for i in members}
        for i in sorted(members):
            if i == best:
                continue
            a, b = items[i], items[best]
            exact = a.fp.sha1 == b.fp.sha1
            key = (min(i, best), max(i, best))
            if exact:
                reason, corr = "exact", 1.0
            elif key in direct:
                reason, corr = direct[key]
            else:  # joined through other members: how it was joined, and how alike the two are
                c, t = _best_d4(np.stack([a.fp.feat, b.fp.feat]), np.array([[0, 1]]), dihedral)
                reason = node_reason.get(i) or ("near" if int(t[0]) == 0 else "rotated")
                corr = float(c[0])
            report.append(
                {
                    "removed": a.path,
                    "removed_source": a.source,
                    "kept": b.path,
                    "kept_source": b.source,
                    "reason": reason,
                    "dhash_dist": hamming(a.fp.dhash, b.fp.dhash),
                    "phash_dist": hamming(a.fp.phash, b.fp.phash),
                    "corr": round(corr, 4),
                    "label_conflict": len(labels) > 1,
                    "direct_pair": exact or key in direct,
                }
            )
    keep.sort()
    report.sort(key=lambda r: (r["removed_source"], r["removed"]))
    return keep, report
