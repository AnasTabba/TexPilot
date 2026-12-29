"""Check the served fabric-type head the way scans use it, and calibrate its answer sets.

A run with the setting ``eval_served`` does this instead of training. It downloads the released
head the scanner serves (``served_head_url``, checked against ``served_head_sha256``), takes test
products (split by product, never seen in training: train.split_of), and for each photo reads it
three ways a scan can: the whole photo, four weave close-ups and two (services/vision/weave.py).
For each way it reports, on test products:

- type and family top-1 (services/vision/fabric_sets.py), per photo and per product;
- split-conformal answer sets: the cut-off is fitted on one half of the products and its
  coverage, set size and per-type coverage measured on the other half, so the 90% promise is
  checked on photos the cut-off never saw.

metrics.json carries ``calibration`` = {head digest: {view: cut-off}}, ready to copy into
fabric_sets.CALIBRATION. Photos never leave Kaggle; only these numbers do.
"""

from __future__ import annotations

import csv
import glob
import hashlib
import json
import tarfile
import time
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

VIEWS = (("whole", 0), ("crops4", 4), ("crops2", 2))


def _half(key: str) -> str:
    return "calib" if int(hashlib.md5(f"conformal:{key}".encode()).hexdigest(), 16) % 2 else "eval"


def pick_test_photos(rows: list[dict], classes, max_photos: int, per_product: int) -> list[dict]:
    """Test photos of the head's types: at most ``per_product`` a product, products in a fixed
    pseudo-random order (not by shop), at most ``max_photos`` in all."""
    from training.pk_fabric.train import split_of

    by_product: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        if r.get("fabric") in classes and split_of(r["store"], r["product_id"]) == "test":
            by_product[f"{r['store']}:{r['product_id']}"].append(r)
    order = sorted(by_product, key=lambda k: hashlib.md5(f"eval:{k}".encode()).hexdigest())
    out: list[dict] = []
    for k in order:
        for r in sorted(by_product[k], key=lambda r: r["path"])[:per_product]:
            out.append(r | {"key": k})
        if len(out) >= max_photos:
            break
    return out[:max_photos]


def view_metrics(p: np.ndarray, y: np.ndarray, keys: list[str], classes) -> dict:
    """Type/family top-1 per photo and product, and conformal sets fitted on the calib half."""
    from services.vision.fabric_sets import COVERAGE, calibration_q, family_of

    fam = np.array([family_of(c) for c in classes])
    fam_names = sorted(set(fam))
    F = np.stack([p[:, fam == f].sum(1) for f in fam_names], 1)
    yf = np.array([fam_names.index(family_of(classes[i])) for i in y])
    groups: dict[str, list[int]] = defaultdict(list)
    for i, k in enumerate(keys):
        groups[k].append(i)
    pk = np.stack([p[g].mean(0) for g in groups.values()])
    yk = np.array([y[g[0]] for g in groups.values()])
    Fk = np.stack([F[g].mean(0) for g in groups.values()])
    yfk = np.array([yf[g[0]] for g in groups.values()])
    out = {
        "photos": int(len(y)),
        "products": int(len(groups)),
        "type_top1_photo": float((p.argmax(1) == y).mean()),
        "type_top1_product": float((pk.argmax(1) == yk).mean()),
        "family_top1_photo": float((F.argmax(1) == yf).mean()),
        "family_top1_product": float((Fk.argmax(1) == yfk).mean()),
    }
    half = np.array([_half(k) for k in keys])
    cal, ev = half == "calib", half == "eval"
    q = calibration_q(1.0 - p[cal, y[cal]], COVERAGE)
    inset = p[ev] >= 1.0 - q
    inset[np.arange(ev.sum()), p[ev].argmax(1)] = True  # never empty, as served
    size = inset.sum(1)
    covered = inset[np.arange(ev.sum()), y[ev]]
    per_type = {}
    for i, c in enumerate(classes):
        m = y[ev] == i
        if m.any():
            per_type[c] = {"n": int(m.sum()), "coverage": round(float(covered[m].mean()), 3)}
    out["levels"] = coverage_levels(p, y, cal, ev, F, yf)
    out["conformal"] = {
        "target": COVERAGE,
        "cut_off": q,
        "calib_photos": int(cal.sum()),
        "eval_photos": int(ev.sum()),
        "coverage": float(covered.mean()),
        "mean_set_size": float(size.mean()),
        "single_type_share": float((size == 1).mean()),
        "set_size_counts": {str(k): int(v) for k, v in sorted(Counter(size.tolist()).items())},
        "per_type": per_type,
    }
    return out


LEVELS = (0.9, 0.8, 0.7, 0.5)


def _sets(p: np.ndarray, q: float) -> np.ndarray:
    inset = p >= 1.0 - q
    inset[np.arange(len(p)), p.argmax(1)] = True  # never empty, as served
    return inset


def coverage_levels(p, y, cal, ev, F, yf, short: int = 3) -> dict:
    """For each target coverage: the cut-off (fitted on calib), and on eval photos the coverage,
    mean set size, share of sets with at most ``short`` types and how often those short sets hold
    the right type (a scan can show a set only when it is short). Also family-level sets."""
    from services.vision.fabric_sets import calibration_q

    out = {}
    for level in LEVELS:
        row = {}
        for name, P, Y in (("type", p, y), ("family", F, yf)):
            q = calibration_q(1.0 - P[cal, Y[cal]], level)
            inset = _sets(P[ev], q)
            size = inset.sum(1)
            hit = inset[np.arange(ev.sum()), Y[ev]]
            small = size <= short
            row[name] = {
                "cut_off": q,
                "coverage": float(hit.mean()),
                "mean_set_size": float(size.mean()),
                "short_share": float(small.mean()),
                "short_coverage": float(hit[small].mean()) if small.any() else None,
                "single_share": float((size == 1).mean()),
                "single_right": float(hit[size == 1].mean()) if (size == 1).any() else None,
            }
        out[str(level)] = row
    return out


def load_served_head(url: str, sha256: str, dest: Path, encoder: str):
    from services.vision.custom import load_custom_heads

    dest.mkdir(parents=True, exist_ok=True)
    tgz = dest / "head.tar.gz"
    req = urllib.request.Request(url, headers={"User-Agent": "texpilot-eval"})
    with urllib.request.urlopen(req, timeout=300) as r:
        tgz.write_bytes(r.read())
    got = hashlib.sha256(tgz.read_bytes()).hexdigest()
    if sha256 and got != sha256:
        raise RuntimeError(f"served head sha256 {got} != {sha256}")
    with tarfile.open(tgz) as t:
        t.extractall(dest, filter="data")
    for hj in sorted(glob.glob(f"{dest}/**/head.json", recursive=True)):
        heads = load_custom_heads(Path(hj).parent.parent, encoder)
        if heads:
            return heads[0], got
    raise RuntimeError(f"no head taught on {encoder} in {url}")


def run(settings: dict, out: Path = Path("/kaggle/working")) -> dict:
    from PIL import Image

    from services.vision.weave import weave_crops
    from training.pk_fabric.train import features, fetch_models, load_encoder, softmax

    run_id = settings.get("run_id") or time.strftime("%Y%m%d-%H%M%S") + "-eval-served"
    print("RUN_ID", run_id, flush=True)
    t0 = time.time()
    models = fetch_models(Path("/kaggle/temp/models"))
    model, meta, encoder_id, _ = load_encoder(models)
    head, got_sha = load_served_head(
        settings["served_head_url"],
        settings.get("served_head_sha256", ""),
        Path("/kaggle/temp/served_head"),
        encoder_id,
    )
    classes = list(head.classes)
    print("served head", head.name, head.digest, len(classes), "types", flush=True)

    from training.pk_fabric.scrape import newest

    srcs = [
        Path(m).parent
        for m in sorted(glob.glob("/kaggle/input/**/pk_shops/manifest.csv", recursive=True))
    ]
    with open(newest(srcs) / "manifest.csv") as f:
        rows = list(csv.DictReader(f))
    test = pick_test_photos(
        rows,
        set(classes),
        int(settings.get("max_test_photos", 6000)),
        int(settings.get("photos_per_product", 3)),
    )
    work = Path("/kaggle/temp/pk")
    work.mkdir(parents=True, exist_ok=True)
    wanted = {r["path"] for r in test}
    for d in srcs:
        for t in sorted(d.glob("*.tar")):
            with tarfile.open(t) as tar:
                tar.extractall(work, members=[m for m in tar.getmembers() if m.name in wanted],
                               filter="data")  # fmt: skip
    test = [r for r in test if (work / r["path"]).is_file()]
    print(len(test), "test photos", flush=True)

    temp = Path("/kaggle/temp/served_views")
    temp.mkdir(parents=True, exist_ok=True)
    crop_paths, owner, rank = [], [], []
    for i, r in enumerate(test):
        img = np.asarray(Image.open(work / r["path"]).convert("RGB"))
        for j, patch in enumerate(weave_crops(img, None, k=4)):
            p = temp / f"{i}_{j}.jpg"
            Image.fromarray(patch).save(p, quality=95)
            crop_paths.append(p)
            owner.append(i)
            rank.append(j)
    batch = int(settings.get("feat_batch", 128))
    W, b = head.weight, head.bias
    p_whole = softmax(features(model, meta, [work / r["path"] for r in test], batch) @ W.T + b)
    pc = softmax(features(model, meta, crop_paths, batch) @ W.T + b)
    owner, rank = np.array(owner), np.array(rank)
    cid = {c: i for i, c in enumerate(classes)}
    y = np.array([cid[r["fabric"]] for r in test])
    keys = [r["key"] for r in test]

    views, calibration = {}, {}
    for name, k in VIEWS:
        if k == 0:
            p, idx = p_whole, np.arange(len(test))
        else:
            idx = np.array(sorted({int(i) for i in owner[rank < k]}))
            # A photo with fewer than k close-ups is scanned with what it has; none -> whole.
            p = np.stack([pc[(owner == i) & (rank < k)].mean(0) for i in idx])
        views[name] = view_metrics(p, y[idx], [keys[i] for i in idx], classes)
        views[name]["photos_without_view"] = int(len(test) - len(idx))
        calibration[name] = views[name]["conformal"]["cut_off"]
        print(name, json.dumps({kk: v for kk, v in views[name].items() if kk != "conformal"}),
              json.dumps({kk: v for kk, v in views[name]["conformal"].items()
                          if kk != "per_type"}), flush=True)  # fmt: skip

    metrics = {
        "run_id": run_id,
        "mode": "eval_served",
        "config": settings,
        "minutes": round((time.time() - t0) / 60, 1),
        "head": {
            "name": head.name,
            "digest": head.digest,
            "sha256": got_sha,
            "url": settings["served_head_url"],
            "classes": classes,
        },  # fmt: skip
        "views": views,
        "calibration": {head.digest: calibration},
    }
    out.mkdir(parents=True, exist_ok=True)
    (out / "metrics.json").write_text(json.dumps(metrics, indent=1))
    (out / "report.md").write_text(report(metrics))
    return metrics


def report(m: dict) -> str:
    lines = [
        f"# Served fabric-type head check ({m['run_id']})",
        "",
        f"Head `{m['head']['name']}` digest `{m['head']['digest']}`, {len(m['head']['classes'])} "
        "types, read as scans read it, on test products never seen in training. Answer sets: "
        "split conformal, cut-off fitted on half the products, measured on the other half.",
        "",
        "| View | Photos | Products | Type top-1 (photo / product) | Family top-1 (photo / "
        "product) | Set coverage (target 90%) | Mean set size | Single type | Cut-off |",
        "|---|---:|---:|---|---|---:|---:|---:|---:|",
    ]
    for name, v in m["views"].items():
        c = v["conformal"]
        lines.append(
            f"| {name} | {v['photos']} | {v['products']} | {v['type_top1_photo']:.1%} / "
            f"{v['type_top1_product']:.1%} | {v['family_top1_photo']:.1%} / "
            f"{v['family_top1_product']:.1%} | {c['coverage']:.1%} | {c['mean_set_size']:.2f} | "
            f"{c['single_type_share']:.1%} | {c['cut_off']:.4f} |"
        )
    lines += [
        "",
        "Smaller sets (four close-ups): target coverage, measured coverage, mean size, "
        "share of photos with a set of at most 3, and how often those short sets are right.",
        "",
        "| Target | Sets of | Cut-off | Coverage | Mean size | Short share | Short right "
        "| Single share | Single right |",
        "|---|---|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for level, row in m["views"].get("crops4", {}).get("levels", {}).items():
        for kind, r in row.items():
            sr = "-" if r["short_coverage"] is None else f"{r['short_coverage']:.1%}"
            si = "-" if r["single_right"] is None else f"{r['single_right']:.1%}"
            lines.append(
                f"| {float(level):.0%} | {kind} | {r['cut_off']:.4f} | {r['coverage']:.1%} "
                f"| {r['mean_set_size']:.2f} | {r['short_share']:.1%} | {sr} "
                f"| {r['single_share']:.1%} | {si} |"
            )
    lines += ["", "Per-type coverage of the sets (four close-ups):", "",
              "| Type | Photos | Coverage |", "|---|---:|---:|"]  # fmt: skip
    for t, v in sorted(m["views"].get("crops4", {}).get("conformal", {}).get("per_type", {})
                       .items()):  # fmt: skip
        lines.append(f"| {t} | {v['n']} | {v['coverage']:.1%} |")
    lines += ["", f"Calibration for fabric_sets.CALIBRATION: `{json.dumps(m['calibration'])}`", ""]
    return "\n".join(lines)
