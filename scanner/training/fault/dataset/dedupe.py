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

Candidate search is fast for 20k+ images: hashes use multi-index buckets (64 bits cut into 5
chunks; by pigeonhole two hashes within hamming 4 share one chunk exactly), and the feature test
is a blocked matrix product (20k x 900 floats).
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass

import numpy as np

FEAT_SIDE = 32
_CHUNKS = ((0, 13), (13, 26), (26, 39), (39, 52), (52, 64))
_BLOCK = 1024
_POP8 = np.array([bin(i).count("1") for i in range(256)], dtype=np.uint8)


@dataclass(frozen=True)
class Fingerprint:
    sha1: str
    dhash: int
    phash: int
    feat: np.ndarray  # float32 ((FEAT_SIDE - 2) ** 2,), unit norm (zeros for flat images)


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


def fingerprint(rgb: np.ndarray) -> Fingerprint:
    return Fingerprint(pixel_sha1(rgb), dhash(rgb), phash(rgb), highpass_feat(rgb))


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


def near_pairs(
    fps: list[Fingerprint], max_hamming: int = 4, min_corr: float = 0.90
) -> list[tuple[int, int, int, int, float]]:
    """Confirmed near-duplicate pairs (i, j, dhash_dist, phash_dist, corr), i < j."""
    if len(fps) < 2:
        return []
    dh = np.array([f.dhash for f in fps], dtype=np.uint64)
    ph = np.array([f.phash for f in fps], dtype=np.uint64)
    feats = np.stack([f.feat for f in fps]).astype(np.float32)
    cand = _unique_pairs(
        [
            hash_candidates(dh, max_hamming),
            hash_candidates(ph, max_hamming),
            corr_candidates(feats, min_corr),
        ]
    )
    if not len(cand):
        return []
    out: list[tuple[int, int, int, int, float]] = []
    for s in range(0, len(cand), 65536):
        c = cand[s : s + 65536]
        corr = np.einsum("ij,ij->i", feats[c[:, 0]], feats[c[:, 1]])
        ok = corr >= min_corr
        a, b = c[ok, 0], c[ok, 1]
        d = popcount64(dh[a] ^ dh[b])
        p = popcount64(ph[a] ^ ph[b])
        for i, j, di, pi, r in zip(a, b, d, p, corr[ok], strict=True):
            out.append((int(i), int(j), int(di), int(pi), float(r)))
    out.sort()
    return out


def _rank(c: Candidate) -> tuple:
    return (-c.priority, -int(c.is_defect), -int(c.has_mask), -c.area, c.path)


def dedupe(
    items: list[Candidate], max_hamming: int = 4, min_corr: float = 0.90
) -> tuple[list[int], list[dict]]:
    """Indices to keep (ascending) and one report row per removed item.

    Keep rule inside a duplicate cluster: higher source priority, then a defect over a good copy,
    then an item with a mask, then larger resolution, then the smaller original path."""
    n = len(items)
    uf = _UnionFind(n)
    by_sha: dict[str, int] = {}
    for i, c in enumerate(items):
        first = by_sha.setdefault(c.fp.sha1, i)
        if first != i:
            uf.union(first, i)
    direct: set[tuple[int, int]] = set()
    for i, j, *_ in near_pairs([c.fp for c in items], max_hamming, min_corr):
        uf.union(i, j)
        direct.add((i, j))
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
            corr = float(np.dot(a.fp.feat, b.fp.feat))
            report.append(
                {
                    "removed": a.path,
                    "removed_source": a.source,
                    "kept": b.path,
                    "kept_source": b.source,
                    "reason": "exact" if exact else "near",
                    "dhash_dist": hamming(a.fp.dhash, b.fp.dhash),
                    "phash_dist": hamming(a.fp.phash, b.fp.phash),
                    "corr": round(corr, 4),
                    "label_conflict": len(labels) > 1,
                    "direct_pair": exact or (min(i, best), max(i, best)) in direct,
                }
            )
    keep.sort()
    report.sort(key=lambda r: (r["removed_source"], r["removed"]))
    return keep, report
