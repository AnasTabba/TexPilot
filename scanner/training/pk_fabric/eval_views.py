"""What the fabric-type head sees at scan time: whole photo vs weave close-ups, on test products.

The head is fitted on 224 px weave crops cut from the shirt with a clothes-parsing model. A scan
(services/vision/scanner.py) used to give it the whole photo; with TEXPILOT_FABRIC_CROPS=1 it
gives it up to four textured windows cut by services/vision/weave.py, with no clothes-parsing
model, only the garment box (here the whole photo, the hardest case). This scores both, per photo
and per product (photos of a product averaged), on the run's test products, with the head the
run just fitted. Called from train.run when the setting ``eval_views`` is on (default).

Also recorded, to decide how the scanner should use the close-ups:
- ``per_class``: product-level F1 per fabric for whole photo, close-ups and both averaged;
- ``variants``: product scores with only two close-ups a photo (a faster scan) and with whole
  photo and close-ups averaged;
- ``mixups``: the most common wrong close-up answers (cambric/lawn, khaddar/slub/karandi ...);
- ``cpu_latency``: encoder time on CPU, 4 threads as the Modal scanner has, for one whole photo
  against four and two close-ups, so the scan-time cost is measured, not guessed.
"""

from __future__ import annotations

from collections import defaultdict
from pathlib import Path

import numpy as np


def _scores(probs: np.ndarray, y: np.ndarray, n: int) -> dict:
    from training.pk_fabric.train import macro_f1

    pred = probs.argmax(1)
    f1, _ = macro_f1(y, pred, n)
    return {"n": int(len(y)), "top1": float((pred == y).mean()), "macro_f1": float(f1)}


def _per_class(probs: np.ndarray, y: np.ndarray, classes: list[str]) -> dict:
    from training.pk_fabric.train import macro_f1

    _, f1s = macro_f1(y, probs.argmax(1), len(classes))
    return {
        c: round(f, 3) for i, (c, f) in enumerate(zip(classes, f1s, strict=True)) if (y == i).any()
    }


def _cpu_latency(model, meta: dict, photos: list, crops: list, threads: int = 4, reps: int = 3):
    """Median ms of one encoder pass on CPU for 1 whole photo, 4 and 2 close-ups (fp32)."""
    import copy
    import statistics
    import time

    import torch

    from services.vision.backbone import pool_features, preprocess

    torch.set_num_threads(threads)
    cpu = copy.deepcopy(model).float().cpu().eval()

    def batch(views):
        x = [preprocess(v, meta["mean"], meta["std"], meta["img_size"], meta["crop_pct"])
             for v in views]  # fmt: skip
        return torch.from_numpy(np.stack(x))

    def ms(views):
        x = batch(views)
        with torch.no_grad():
            pool_features(cpu, x)  # warm-up
            times = []
            for _ in range(reps):
                t = time.perf_counter()
                pool_features(cpu, x)
                times.append(1000 * (time.perf_counter() - t))
        return round(statistics.median(times), 1)

    out = {"threads": threads, "photos": len(photos)}
    out["whole_1"] = statistics.median(ms([p]) for p in photos)
    out["crops_4"] = statistics.median(ms(c[:4]) for c in crops if len(c) >= 4)
    out["crops_2"] = statistics.median(ms(c[:2]) for c in crops if len(c) >= 2)
    return out


def _by_product(probs: np.ndarray, keys: list[str], y: np.ndarray):
    groups: dict[str, list[int]] = defaultdict(list)
    for i, k in enumerate(keys):
        groups[k].append(i)
    order = sorted(groups)
    return (
        np.stack([probs[groups[k]].mean(0) for k in order]),
        np.array([y[groups[k][0]] for k in order]),
    )


def eval_views(
    rows: list[dict],
    work: Path,
    classes: list[str],
    model,
    meta: dict,
    W: np.ndarray,
    b: np.ndarray,
    batch: int,
    temp: Path = Path("/kaggle/temp/scan_views"),
    max_photos: int = 4000,
) -> dict:
    """{whole, scan_crops: {photo, product}} on test photos of the run's classes."""
    from PIL import Image

    from services.vision.weave import weave_crops
    from training.pk_fabric.train import confusion, features, softmax, top_mixups

    cid = {c: i for i, c in enumerate(classes)}
    test = [r for r in rows if r["split"] == "test" and r.get("fabric") in cid]
    test = sorted(test, key=lambda r: r["path"])[:max_photos]
    temp.mkdir(parents=True, exist_ok=True)
    crop_paths, crop_owner, crop_rank = [], [], []
    sample_photos, sample_crops = [], []  # a few, for the CPU timing
    for i, r in enumerate(test):
        img = np.asarray(Image.open(work / r["path"]).convert("RGB"))
        patches = weave_crops(img, None)
        for j, patch in enumerate(patches):
            p = temp / f"{i}_{j}.jpg"
            Image.fromarray(patch).save(p, quality=95)
            crop_paths.append(p)
            crop_owner.append(i)
            crop_rank.append(j)
        if len(patches) >= 4 and len(sample_photos) < 4:
            sample_photos.append(img)
            sample_crops.append(patches)
    y = np.array([cid[r["fabric"]] for r in test])
    keys = [f"{r['store']}:{r['product_id']}" for r in test]
    n = len(classes)
    out = {"photos": len(test), "scan_crops_total": len(crop_paths)}
    p_whole = softmax(features(model, meta, [work / r["path"] for r in test], batch) @ W.T + b)
    pw, yw = _by_product(p_whole, keys, y)
    out["whole"] = {"photo": _scores(p_whole, y, n), "product": _scores(pw, yw, n)}
    if crop_paths:
        pc = softmax(features(model, meta, crop_paths, batch) @ W.T + b)
        owner = np.array(crop_owner)
        have = sorted(set(crop_owner))
        p_scan = np.stack([pc[owner == i].mean(0) for i in have])
        ys = y[have]
        # Photos with no window fall back to the whole photo, as the scanner does.
        p_mix = p_whole.copy()
        p_mix[have] = p_scan
        pm, ym = _by_product(p_mix, keys, y)
        out["scan_crops"] = {
            "photos_with_crops": len(have),
            "photo_with_crops_only": _scores(p_scan, ys, n),
            "whole_same_photos": _scores(p_whole[have], ys, n),
            "photo": _scores(p_mix, y, n),
            "product": _scores(pm, ym, n),
        }
        rank = np.array(crop_rank)
        two = np.stack([pc[(owner == i) & (rank < 2)].mean(0) for i in have])
        p_two = p_whole.copy()
        p_two[have] = two
        p_both = p_whole.copy()
        p_both[have] = (p_scan + p_whole[have]) / 2
        p2, y2 = _by_product(p_two, keys, y)
        pb, yb = _by_product(p_both, keys, y)
        out["variants"] = {
            "crops_2_product": _scores(p2, y2, n),
            "whole_and_crops_product": _scores(pb, yb, n),
        }
        out["per_class"] = {
            "whole": _per_class(pw, yw, classes),
            "crops": _per_class(pm, ym, classes),
            "whole_and_crops": _per_class(pb, yb, classes),
        }
        out["mixups"] = top_mixups(confusion(pm, ym, n), classes)
    if model is not None and sample_photos:
        try:
            out["cpu_latency"] = _cpu_latency(model, meta, sample_photos, sample_crops)
        except Exception as exc:  # noqa: BLE001 -- timing is a note, never a reason to fail
            out["cpu_latency"] = {"error": str(exc)[:200]}
    return out
