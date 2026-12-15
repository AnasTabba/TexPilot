"""Exact and near-duplicate detection used by the dataset builder."""

import io
import time

import numpy as np
from PIL import Image

from training.fault.dataset import dedupe as dd


def texture(seed: int, h: int = 96, w: int = 96, gradient: float = 0.0) -> np.ndarray:
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    f1, f2 = rng.uniform(0.3, 0.9, 2)
    p1, p2 = rng.uniform(0, 2 * np.pi, 2)
    g = 20 * np.sin(f1 * x + p1) * np.sin(f2 * y + p2) + rng.normal(0, 10, (h, w))
    g = g + gradient * (x / w - 0.5)
    base = np.array([150, 140, 130], np.float32) + rng.normal(0, 5, 3)
    return np.clip(base + g[..., None], 0, 255).astype(np.uint8)


def jpeg_resized(img: np.ndarray, side: int, quality: int = 90) -> np.ndarray:
    buf = io.BytesIO()
    Image.fromarray(img).resize((side, side), Image.Resampling.BILINEAR).save(
        buf, format="JPEG", quality=quality
    )
    return np.asarray(Image.open(io.BytesIO(buf.getvalue())).convert("RGB"))


def cand(img: np.ndarray, source: str = "a", priority: int = 1, path: str = "p", **kw):
    h, w = img.shape[:2]
    return dd.Candidate(dd.fingerprint(img), source, priority, path, h * w, **kw)


def test_popcount_matches_python() -> None:
    rng = np.random.default_rng(0)
    xs = rng.integers(0, 2**63, size=200, dtype=np.uint64) * np.uint64(2) + np.uint64(1)
    got = dd.popcount64(xs)
    assert [int(v) for v in got] == [bin(int(v)).count("1") for v in xs]
    assert dd.hamming(0, (1 << 64) - 1) == 64


def test_exact_and_near_duplicates_are_found() -> None:
    a = texture(1)
    items = [
        cand(a, "low", 1, "low/a.png"),
        cand(a.copy(), "high", 9, "high/a.png"),  # exact copy in a higher-priority source
        cand(jpeg_resized(a, 90), "low", 1, "low/a_small.jpg"),  # re-encoded and resized
        cand(texture(2), "low", 1, "low/b.png"),
    ]
    keep, report = dd.dedupe(items)
    assert keep == [1, 3]
    reasons = {r["removed"]: r["reason"] for r in report}
    assert reasons == {"low/a.png": "exact", "low/a_small.jpg": "near"}
    assert all(r["kept"] == "high/a.png" for r in report)
    near = next(r for r in report if r["reason"] == "near")
    assert near["corr"] >= 0.9


def test_same_lighting_different_swatches_are_not_merged() -> None:
    # A strong lighting gradient gives different swatches the same dHash; the high-pass
    # correlation keeps them apart.
    imgs = [texture(s, gradient=400.0) for s in range(10, 20)]
    fps = [dd.fingerprint(i) for i in imgs]
    assert (
        len({f.dhash for f in fps}) < len(fps)
        or min(dd.hamming(fps[0].dhash, f.dhash) for f in fps[1:]) <= 4
    )
    keep, report = dd.dedupe([cand(i, path=f"p{k}") for k, i in enumerate(imgs)])
    assert keep == list(range(10)) and report == []


def test_keep_rule_priority_then_mask_then_resolution_then_path() -> None:
    a = texture(3)
    big = np.asarray(Image.fromarray(a).resize((120, 120), Image.Resampling.LANCZOS))
    items = [
        cand(a, "s", 5, "z.png"),
        cand(a.copy(), "s", 5, "a.png"),  # same priority and size: smaller path wins
    ]
    assert dd.dedupe(items)[0] == [1]
    items = [cand(a, "s", 5, "a.png"), cand(big, "s", 5, "b.png")]
    assert dd.dedupe(items)[0] == [1]  # larger resolution wins
    items = [cand(big, "s", 5, "a.png"), cand(a, "s", 5, "b.png", has_mask=True)]
    assert dd.dedupe(items)[0] == [1]  # a mask beats resolution
    items = [cand(a, "s", 5, "a.png", has_mask=True), cand(big, "t", 6, "b.png")]
    assert dd.dedupe(items)[0] == [1]  # priority beats everything


def test_label_conflict_is_reported() -> None:
    a = texture(4)
    keep, report = dd.dedupe([cand(a, path="g.png"), cand(a.copy(), path="d.png", is_defect=True)])
    assert keep == [1]
    assert report[0]["label_conflict"] is True


def test_candidate_search_scales_and_finds_planted_pairs() -> None:
    rng = np.random.default_rng(7)
    n = 20000
    dh = rng.integers(0, 2**63, size=n, dtype=np.uint64)
    ph = rng.integers(0, 2**63, size=n, dtype=np.uint64)
    feats = rng.normal(size=(n, (dd.FEAT_SIDE - 2) ** 2)).astype(np.float32)
    feats /= np.linalg.norm(feats, axis=1, keepdims=True)
    by_dhash, by_phash, by_feat = (5, 17000), (100, 101), (9000, 19999)
    dh[by_dhash[1]] = dh[by_dhash[0]] ^ np.uint64(0b1011)  # 3 bits apart
    ph[by_phash[1]] = ph[by_phash[0]] ^ np.uint64(1 << 40)
    feats[by_feat[1]] = feats[by_feat[0]]
    for i, j in (by_dhash, by_phash):
        feats[j] = 0.95 * feats[i] + 0.05 * feats[j]  # confirmed by the texture correlation
        feats[j] /= np.linalg.norm(feats[j])
    # a hash collision whose texture differs is not a duplicate
    dh[300] = dh[301]
    fps = [dd.Fingerprint(str(i), int(dh[i]), int(ph[i]), feats[i]) for i in range(n)]
    t0 = time.time()
    pairs = dd.near_pairs(fps)
    assert time.time() - t0 < 60
    assert [(i, j) for i, j, *_ in pairs] == sorted([by_dhash, by_phash, by_feat])
