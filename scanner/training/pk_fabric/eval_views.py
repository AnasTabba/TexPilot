"""What the fabric-type head sees at scan time: whole photo vs weave close-ups, on test products.

The head is fitted on 224 px weave crops cut from the shirt with a clothes-parsing model. A scan
(services/vision/scanner.py) used to give it the whole photo; with TEXPILOT_FABRIC_CROPS=1 it
gives it up to four textured windows cut by services/vision/weave.py, with no clothes-parsing
model, only the garment box (here the whole photo, the hardest case). This scores both, per photo
and per product (photos of a product averaged), on the run's test products, with the head the
run just fitted. Called from train.run when the setting ``eval_views`` is on (default).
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
    from training.pk_fabric.train import features, softmax

    cid = {c: i for i, c in enumerate(classes)}
    test = [r for r in rows if r["split"] == "test" and r.get("fabric") in cid]
    test = sorted(test, key=lambda r: r["path"])[:max_photos]
    temp.mkdir(parents=True, exist_ok=True)
    crop_paths, crop_owner = [], []
    for i, r in enumerate(test):
        img = np.asarray(Image.open(work / r["path"]).convert("RGB"))
        for j, patch in enumerate(weave_crops(img, None)):
            p = temp / f"{i}_{j}.jpg"
            Image.fromarray(patch).save(p, quality=95)
            crop_paths.append(p)
            crop_owner.append(i)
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
    return out
