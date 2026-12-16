"""Exact, near, rotated/mirrored and crop duplicate detection used by the dataset builder."""

import io
import time

import cv2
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


def periodic_fabric(h: int, w: int, seed: int = 0) -> np.ndarray:
    """A woven-looking periodic cloth: one weave everywhere, slow yarn-thickness drift and yarn
    noise. Different windows of it correlate ~0.85 at thumbnail scale (like the AITEX crops of
    one fabric, 0.882), the case that must not be merged."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    g = 25 * np.sin(2 * np.pi * x / 6.0) * np.sin(2 * np.pi * y / 7.0) + 10 * np.sin(y / 3.1)
    drift = cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype(np.float32), (0, 0), 4)
    g = g + 3 * drift / drift.std() + rng.normal(0, 6, (h, w))
    return np.clip(np.array([140, 130, 120], np.float32) + g[..., None], 0, 255).astype(np.uint8)


def jpeg(img: np.ndarray, quality: int = 70) -> np.ndarray:
    buf = io.BytesIO()
    Image.fromarray(img).save(buf, format="JPEG", quality=quality)
    return np.asarray(Image.open(io.BytesIO(buf.getvalue())).convert("RGB"))


def test_rotated_and_mirrored_copies_are_found() -> None:
    a = texture(21, 120, 120)
    copies = {
        "rot90.png": np.rot90(a),
        "mirror.png": a[:, ::-1],
        "rot180_jpeg.jpg": jpeg(np.ascontiguousarray(a[::-1, ::-1]), 80),
        "transpose.png": np.transpose(a, (1, 0, 2)),
    }
    items = [cand(a, path="a.png")]
    items += [cand(np.ascontiguousarray(v), path=k) for k, v in copies.items()]
    items.append(cand(texture(22, 120, 120), path="other.png"))
    keep, report = dd.dedupe(items, crops=False)
    assert keep == [0, 5]
    assert {r["removed"] for r in report} == set(copies)
    assert all(r["reason"] == "rotated" and r["corr"] >= 0.9 for r in report)
    # the old behaviour, for comparison: none of them is caught
    assert dd.dedupe(items, dihedral=False, crops=False)[0] == list(range(6))
    fps = [i.fp for i in items]
    assert {(i, j) for i, j, *_ in dd.near_pairs(fps)} == {(0, k) for k in range(1, 5)} | {
        (i, j) for i in range(1, 5) for j in range(i + 1, 5)
    }


def test_d4_features_match_the_rotated_image() -> None:
    a = texture(24, 120, 160)  # non-square, so the axis swap is exercised
    f = dd.highpass_feat(a)[None]
    for t, (k, mirror) in enumerate(dd.D4):
        r = np.rot90(a, k)
        r = np.ascontiguousarray(r[:, ::-1] if mirror else r)
        assert float(dd.d4_feats(f, t)[0] @ dd.highpass_feat(r)) > 0.95, dd.D4_NAMES[t]


def test_crops_are_found_and_the_original_is_kept() -> None:
    a = texture(31, 200, 200)
    crops = {
        "centre90.png": a[10:190, 10:190],
        "centre80.png": a[20:180, 20:180],
        "corner85.png": a[:170, :170],
        "edge80_jpeg.jpg": jpeg(np.ascontiguousarray(a[40:200, 20:180]), 75),
    }
    items = [cand(np.ascontiguousarray(v), path=k) for k, v in crops.items()]
    items += [cand(a, path="orig.png"), cand(texture(32, 200, 200), path="other.png")]
    keep, report = dd.dedupe(items)
    assert keep == [4, 5]  # the uncropped photo has the largest area
    assert {r["removed"] for r in report} == set(crops)
    assert all(r["kept"] == "orig.png" for r in report)
    assert {r["reason"] for r in report} <= {"crop", "near"}
    assert sum(r["reason"] == "crop" for r in report) >= 3
    assert dd.dedupe(items, crops=False)[0] == list(range(6))  # the old test misses all four


def test_windows_of_one_periodic_fabric_are_not_merged() -> None:
    """Different photos (windows) of one periodic weave correlate highly at some alignment, but
    their best alignment is not unique; a true crop's is."""
    cloth = periodic_fabric(200, 1000, seed=4)
    windows = [np.ascontiguousarray(cloth[:, x : x + 200]) for x in range(0, 1000, 200)]
    fps = [dd.fingerprint(w) for w in windows]
    corr = [c for *_, c in dd.near_pairs(fps, max_hamming=64, min_corr=0.0)]
    assert len(corr) == 10 and 0.8 < max(corr) < 0.9  # alike, but below the near threshold
    for b in range(5):
        for a in range(5):
            if a != b:
                small = np.ascontiguousarray(windows[b][15:185, 15:185])
                peak, margin, _ = dd.crop_score(
                    dd.crop_thumb(small), fps[a].thumb, small.shape[:2], fps[a].size, 13
                )
                assert peak < dd.CROP_MIN_NCC or margin < dd.CROP_MIN_MARGIN, (b, a, peak, margin)
    crop = np.ascontiguousarray(windows[2][15:185, 15:185])
    items = [cand(w, path=f"w{k}.png") for k, w in enumerate(windows)]
    items.append(cand(crop, path="crop_of_w2.png"))
    keep, report = dd.dedupe(items)
    assert keep == [0, 1, 2, 3, 4]
    assert [(r["removed"], r["kept"], r["reason"]) for r in report] == [
        ("crop_of_w2.png", "w2.png", "crop")
    ]


def test_crop_score_and_thumbs() -> None:
    a = texture(41, 240, 180)
    b = np.ascontiguousarray(a[48:240, 0:144])  # 80 % crop, bottom-left corner
    fa, fb = dd.fingerprint(a), dd.fingerprint(b)
    assert fa.size == (240, 180) and fa.thumb.shape == (160, 120) and fa.thumb.dtype == np.uint8
    assert fb.thumb.shape == (192 * 160 // 192, 144 * 160 // 192)  # max side 160, aspect kept
    cands = dd.crop_candidates([fb.thumb, fa.thumb])
    (b_i, a_i, score, window) = next(c for c in cands if c[0] == 0)
    assert a_i == 1 and score >= dd.CROP_MIN_CAND
    peak, margin, scale = dd.crop_score(fb.thumb, fa.thumb, fb.size, fa.size, window)
    assert peak > 0.95 and margin > 0.1 and abs(scale - 0.8) < 0.01
    flat = np.full((64, 64, 3), 200, np.uint8)
    assert dd.crop_thumb(flat) is None and dd.fingerprint(flat).thumb is None
    assert dd.fingerprint(a, thumb=False).thumb is None
    # fingerprints made without a thumb (older callers) skip the crop test quietly
    old = [dd.Fingerprint(f.sha1, f.dhash, f.phash, f.feat) for f in (fb, fa)]
    assert dd.crop_pairs(old) == []
    assert dd.crop_pairs([fb, fa]) == [(0, 1, peak, margin, scale)]


def test_crop_search_scales_and_finds_a_planted_crop() -> None:
    rng = np.random.default_rng(5)
    thumbs = [
        np.asarray(
            dd.crop_thumb(
                rng.integers(0, 255, (int(rng.integers(60, 160)), 140, 3), dtype=np.uint8)
            )
        )
        for _ in range(1500)
    ]
    big = texture(51, 160, 160)
    crop = np.ascontiguousarray(big[16:144, 0:128])
    fps = [
        dd.Fingerprint(str(i), i, i, np.zeros(900, np.float32), (0, 0), t)
        for i, t in enumerate(thumbs)
    ]
    fps[700] = dd.fingerprint(big)
    fps[1200] = dd.fingerprint(crop)
    t0 = time.time()
    pairs = dd.crop_pairs(fps)
    assert time.time() - t0 < 60
    assert [(b, a) for b, a, *_ in pairs] == [(1200, 700)]


def test_rotated_matches_need_the_pixel_check() -> None:
    cloth = periodic_fabric(200, 600, seed=7)
    a, other = np.ascontiguousarray(cloth[:, :200]), np.ascontiguousarray(cloth[:, 300:500])
    copy = jpeg(np.ascontiguousarray(np.rot90(a)), 80)
    fa, fc, fo = dd.fingerprint(a), dd.fingerprint(copy), dd.fingerprint(other)
    t = dd.D4_NAMES.index("rot90")
    peak, margin = dd.rotated_score(fa.thumb, fc.thumb, t)
    assert peak > 0.95 and margin > 0.1
    peak, margin = dd.rotated_score(fa.thumb, fo.thumb, t)  # another photo of the weave
    assert peak < dd.CROP_MIN_NCC or margin < dd.CROP_MIN_MARGIN
    # a coarse rotated match between two different photos is dropped by the pixel check ...
    rows = [(0, 1, 0, 0, 0.93, t), (0, 2, 0, 0, 0.95, t), (0, 2, 0, 0, 0.95, 0)]
    assert dd._verify_rotated([fa, fo, fc], rows) == rows[1:]
    # ... unless there is no thumb to check (blank image, or an old-style fingerprint)
    old = [dd.Fingerprint(f.sha1, f.dhash, f.phash, f.feat) for f in (fa, fo)]
    assert dd._verify_rotated(old, rows[:1]) == rows[:1]
