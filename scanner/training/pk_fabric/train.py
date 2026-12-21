"""Retrain the fabric-type head on the Pakistani shop photos and compare it with the installed one.

Runs on Kaggle (training/pk_fabric/kaggle/train), both T4s, mixed precision:

1. the collector's photos (kernel output of training/pk_fabric/kaggle/scrape), split by product
   70/15/15 so no product is on both sides;
2. weave close-ups: a clothes-parsing model marks the shirt, crops.py keeps 224 px windows on it;
3. pooled features of the served encoder (the scanner-v8 Head A encoder the installed
   local_fabric head reads), from the released models; a public SigLIP2 if they can't be fetched;
4. the installed local_fabric head scored on the same test crops (classes matched by name);
5. a new linear head (balanced logistic regression, C chosen on validation), scored on test once,
   exported in the custom-head format (services/vision/custom.py).

Writes report.md, metrics.json, DATASET_CARD.md, crops.csv, crops.tar and model/local_fabric_pk/.
"""

from __future__ import annotations

import csv
import glob
import hashlib
import json
import os
import subprocess
import tarfile
import time
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

from training.pk_fabric import stores

MODELS_URL = "https://drive.google.com/drive/folders/1YOY4hRylEaxD8dpRfGTt134gvJMxfv4J"
FALLBACK_ENCODER = "vit_base_patch16_siglip_384.v2_webli"
#: The installed head's held-out figures on the older shop test split (docs/results.md).
INSTALLED_REFERENCE = {"head": "local_fabric", "test_macro_f1": 0.625, "test_top1": 0.6742}


def split_of(store: str, product_id: str) -> str:
    h = int(hashlib.md5(f"{store}:{product_id}".encode()).hexdigest(), 16) % 100
    return "train" if h < 70 else "val" if h < 85 else "test"


def norm(name: str) -> str:
    return name.lower().replace("&", "and").replace("-", " ").replace(" ", "_").replace("__", "_")


def macro_f1(y: np.ndarray, p: np.ndarray, n: int) -> tuple[float, list[float]]:
    f1s = []
    for c in range(n):
        tp = int(((p == c) & (y == c)).sum())
        fp = int(((p == c) & (y != c)).sum())
        fn = int(((p != c) & (y == c)).sum())
        f1s.append(2 * tp / (2 * tp + fp + fn) if tp + fp + fn else 0.0)
    present = [f for c, f in enumerate(f1s) if (y == c).any()]
    return (float(np.mean(present)) if present else 0.0), f1s


def by_product(probs: np.ndarray, keys: list[str]) -> tuple[np.ndarray, list[str]]:
    groups: dict[str, list[int]] = defaultdict(list)
    for i, k in enumerate(keys):
        groups[k].append(i)
    order = sorted(groups)
    return np.stack([probs[groups[k]].mean(0) for k in order]), order


# ---- data -----------------------------------------------------------------------------------


def load_photos(srcs: list[Path], work: Path, limit: int, cap: int = 0) -> list[dict]:
    """Photos of every attached collection; labels from the newest manifest, which lists all.
    Only the photos kept (``limit`` in all, ``cap`` per fabric) are unpacked."""
    from training.pk_fabric.scrape import newest

    src = newest(srcs)
    print("labels from", src, flush=True)
    with open(src / "manifest.csv") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        r["split"] = split_of(r["store"], r["product_id"])
        r["uniform"] = r.get("uniform") in ("1", "True", "true")
        r.setdefault("piece", "top")
    if limit:
        rng = np.random.default_rng(0)
        rows = [rows[i] for i in sorted(rng.choice(len(rows), min(limit, len(rows)), False))]
    if cap:
        before = len(rows)
        rows = cap_per_class(rows, cap)
        print(f"capped at {cap} photos per fabric: {len(rows)} of {before}", flush=True)
    wanted = {r["path"] for r in rows}
    work.mkdir(parents=True, exist_ok=True)
    for d in srcs:
        for t in sorted(d.glob("*.tar")):
            with tarfile.open(t) as tar:
                members = [m for m in tar.getmembers() if m.name in wanted]
                tar.extractall(work, members=members, filter="data")
    return [r for r in rows if (work / r["path"]).is_file()]


def cap_per_class(rows: list[dict], cap: int) -> list[dict]:
    """At most about ``cap`` photos per fabric, taken whole product by whole product in a fixed
    pseudo-random order, so the big classes don't spend the GPU time the rare ones need."""
    if not cap:
        return rows
    by_product: dict[tuple, list[dict]] = defaultdict(list)
    for r in rows:
        by_product[(r["fabric"], r["store"], str(r["product_id"]))].append(r)
    order = sorted(by_product, key=lambda k: hashlib.md5(f"cap:{k[1]}:{k[2]}".encode()).hexdigest())
    taken: Counter = Counter()
    keep = []
    for k in order:
        if taken[k[0]] < cap:
            keep += by_product[k]
            taken[k[0]] += len(by_product[k])
    return keep


def make_crops(rows: list[dict], work: Path, crop_dir: Path, size: int, k: int, batch: int):
    """Clothes-parse every photo on the GPUs and keep its weave crops."""
    import torch
    from PIL import Image
    from torch.utils.data import DataLoader, Dataset
    from transformers import SegformerForSemanticSegmentation, SegformerImageProcessor

    from training.pk_fabric.crops import SEG_MODEL, crop_photo

    proc = SegformerImageProcessor.from_pretrained(SEG_MODEL)
    # One GPU on purpose: transformers 5 collects Segformer's stage outputs with hooks,
    # and under DataParallel the replicas' outputs get mixed up (shape error in the head).
    model = SegformerForSemanticSegmentation.from_pretrained(SEG_MODEL).eval().half().cuda()

    class Photos(Dataset):
        def __len__(self):
            return len(rows)

        def __getitem__(self, i):
            img = Image.open(work / rows[i]["path"]).convert("RGB")
            img.thumbnail((1024, 1024))
            arr = np.asarray(img)
            px = proc(images=img, return_tensors="pt")["pixel_values"][0]
            return i, arr, px

    def collate(items):
        return (
            [i for i, _, _ in items],
            [a for _, a, _ in items],
            torch.stack([p for *_, p in items]),
        )

    loader = DataLoader(Photos(), batch_size=batch, num_workers=4, collate_fn=collate)
    out, t0 = [], time.time()
    crop_dir.mkdir(parents=True, exist_ok=True)
    for n, (idx, arrs, px) in enumerate(loader):
        with torch.no_grad(), torch.autocast("cuda", dtype=torch.float16):
            logits = model(pixel_values=px.cuda().half())
            logits = logits.logits if hasattr(logits, "logits") else logits[0]
        for i, arr, lg in zip(idx, arrs, logits, strict=True):
            seg = (
                torch.nn.functional.interpolate(
                    lg[None].float(), size=arr.shape[:2], mode="bilinear", align_corners=False
                )[0]
                .argmax(0)
                .cpu()
                .numpy()
            )
            r = rows[i]
            for j, (patch, box) in enumerate(
                crop_photo(arr, seg, r["uniform"], r["piece"], size, k)
            ):
                name = f"{r['fabric']}/{Path(r['path']).stem}_{r['store'].split('.')[-2]}_{j}.jpg"
                (crop_dir / r["fabric"]).mkdir(exist_ok=True)
                Image.fromarray(patch).save(crop_dir / name, quality=92)
                out.append(
                    {
                        "crop": name,
                        "photo": r["path"],
                        "store": r["store"],
                        "product_id": r["product_id"],
                        "url": r["url"],
                        "image_url": r["image_url"],
                        "fabric": r["fabric"],
                        "split": r["split"],
                        **box,
                    }
                )
        if n % 50 == 0:
            print(
                f"crops: {min((n + 1) * batch, len(rows))}/{len(rows)} photos, "
                f"{len(out)} crops, {time.time() - t0:.0f} s",
                flush=True,
            )
    del model
    torch.cuda.empty_cache()
    return out


# ---- encoder ----------------------------------------------------------------------------------


def fetch_models(dest: Path) -> Path | None:
    """The released scanner models (Makefile `models`), or None when Drive won't hand them out."""
    try:
        subprocess.run(["pip", "install", "-q", "gdown"], check=True)
        dl = dest / ".download"
        subprocess.run(["gdown", "--folder", MODELS_URL, "-O", str(dl)], check=True, timeout=3600)
        parts = sorted(glob.glob(f"{dl}/**/scanner-models.tar.part-*", recursive=True))
        if not parts:
            return None
        cat = subprocess.Popen(["cat", *parts], stdout=subprocess.PIPE)
        subprocess.run(["tar", "-xf", "-", "-C", str(dest)], stdin=cat.stdout, check=True)
        cat.wait()
        hits = glob.glob(f"{dest}/**/custom/local_fabric/head.json", recursive=True)
        return Path(hits[0]).parents[2] if hits else None
    except Exception as exc:  # noqa: BLE001 -- the run goes on with the public encoder
        print("models download failed:", repr(exc), flush=True)
        return None


def load_encoder(models: Path | None):
    """(timm model, preprocessing meta, encoder id, installed CustomHead or None)."""
    import torch

    from services.vision.custom import load_custom_heads
    from services.vision.heads import FineTunedHead, timm_classifier

    dev = torch.device("cuda")
    if models is not None:
        want = json.loads((models / "custom/local_fabric/head.json").read_text())["encoder"]
        for hj in sorted(glob.glob(f"{models}/**/head_a/head.json", recursive=True)):
            try:
                head = FineTunedHead(Path(hj).parent, dev)
            except Exception as exc:  # noqa: BLE001
                print("skip", hj, repr(exc), flush=True)
                continue
            if head.encoder_id == want and head.probe is not None:
                installed = {
                    h.name: h for h in load_custom_heads(models / "custom", head.encoder_id)
                }.get("local_fabric")
                return head.model, head.meta, head.encoder_id, installed
            del head
        print("no Head A matches the local_fabric head's encoder", flush=True)
    model = timm_classifier(FALLBACK_ENCODER, 0, 384, pretrained=True).eval().half().to(dev)
    meta = {"mean": [0.5] * 3, "std": [0.5] * 3, "img_size": 384, "crop_pct": 1.0}
    return model, meta, FALLBACK_ENCODER, None


def features(model, meta: dict, paths: list[Path], batch: int, flip: bool = False) -> np.ndarray:
    """Pooled encoder features of each crop (mirrored left to right with ``flip``)."""
    import torch
    from PIL import Image
    from torch.utils.data import DataLoader, Dataset

    from services.vision.backbone import pool_features, preprocess

    class Pool(torch.nn.Module):
        def __init__(self, m):
            super().__init__()
            self.m = m

        def forward(self, x):
            return pool_features(self.m, x)

    net = Pool(model.half())
    if torch.cuda.device_count() > 1:
        net = torch.nn.DataParallel(net)

    class Crops(Dataset):
        def __len__(self):
            return len(paths)

        def __getitem__(self, i):
            arr = np.asarray(Image.open(paths[i]).convert("RGB"))
            if flip:
                arr = np.ascontiguousarray(arr[:, ::-1])
            x = preprocess(arr, meta["mean"], meta["std"], meta["img_size"], meta["crop_pct"])
            return torch.from_numpy(x)

    out, t0 = [], time.time()
    for n, x in enumerate(DataLoader(Crops(), batch_size=batch, num_workers=4)):
        with torch.no_grad(), torch.autocast("cuda", dtype=torch.float16):
            f = net(x.cuda().half()).float()
        if not torch.isfinite(f).all():  # fp16 overflow: this batch again in fp32
            with torch.no_grad():
                f = net.float()(x.cuda().float()).float()
            net = net.half()
        out.append(f.cpu().numpy())
        if n % 50 == 0:
            print(
                f"features: {min((n + 1) * batch, len(paths))}/{len(paths)}, "
                f"{time.time() - t0:.0f} s",
                flush=True,
            )
    return np.concatenate(out)


# ---- heads --------------------------------------------------------------------------------------


def fit_head(  # noqa: N803
    X: np.ndarray,
    y: np.ndarray,
    Xv: np.ndarray,
    yv: np.ndarray,
    keys_v,
    n: int,
    C: float | None = None,
):
    """Balanced logistic regression on standardised features; C by validation product macro F1.

    With ``C`` given, fits once with it (the refit on train + validation)."""
    from sklearn.linear_model import LogisticRegression

    if C is not None:
        Xa = X if Xv is None else np.concatenate([X, Xv])
        ya = y if yv is None else np.concatenate([y, yv])
        mu, sd = Xa.mean(0), Xa.std(0) + 1e-6
        clf = LogisticRegression(C=C, max_iter=3000, class_weight="balanced")
        clf.fit((Xa - mu) / sd, ya)
        return (*fold(clf, mu, sd, n, Xa.shape[1]), C, float("nan"))
    mu, sd = X.mean(0), X.std(0) + 1e-6
    Z, Zv = (X - mu) / sd, (Xv - mu) / sd
    best = None
    for C in (0.01, 0.03, 0.1, 0.3, 1.0):
        clf = LogisticRegression(C=C, max_iter=3000, class_weight="balanced")
        clf.fit(Z, y)
        pv, order = by_product(clf.predict_proba(Zv), keys_v)
        first = {k: int(c) for k, c in zip(keys_v, yv, strict=True)}
        yp = np.array([first[k] for k in order])
        f1, _ = macro_f1(yp, pv.argmax(1), n)
        print(f"C={C}: val product macro F1 {f1:.4f}", flush=True)
        if best is None or f1 > best[0]:
            best = (f1, C, clf)
    f1, C, clf = best
    return (*fold(clf, mu, sd, n, X.shape[1]), C, f1)


def fold(clf, mu: np.ndarray, sd: np.ndarray, n: int, d: int) -> tuple[np.ndarray, np.ndarray]:
    """(W, b) on raw features: the standardisation folded in, absent classes never chosen."""
    coef, icpt = clf.coef_, clf.intercept_
    if coef.shape[0] == 1:  # two classes: sklearn keeps one row; softmax([0, z]) is the same
        coef, icpt = np.vstack([np.zeros_like(coef), coef]), np.array([0.0, icpt[0]])
    W = np.zeros((n, d), np.float32)
    b = np.zeros(n, np.float32)
    W[clf.classes_] = coef / sd
    b[clf.classes_] = icpt - (coef * (mu / sd)).sum(1)
    b[[c for c in range(n) if c not in clf.classes_]] = -1e4
    return W, b


def confusion(probs: np.ndarray, y: np.ndarray, n: int) -> np.ndarray:
    m = np.zeros((n, n), int)
    np.add.at(m, (y, probs.argmax(1)), 1)
    return m


def top_mixups(m: np.ndarray, classes: list[str], k: int = 10) -> list[dict]:
    """The most frequent wrong answers: true class, answer, count, share of the true class."""
    pairs = []
    for i in range(len(classes)):
        for j in range(len(classes)):
            if i != j and m[i, j]:
                pairs.append(
                    {
                        "true": classes[i],
                        "predicted": classes[j],
                        "count": int(m[i, j]),
                        "share_of_true": round(float(m[i, j] / max(m[i].sum(), 1)), 3),
                    }
                )
    return sorted(pairs, key=lambda p: -p["count"])[:k]


def softmax(z: np.ndarray) -> np.ndarray:
    z = z - z.max(1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(1, keepdims=True)


def threshold_for(probs: np.ndarray, y: np.ndarray, target: float = 0.9) -> float:
    """Lowest confidence at which answered products are right ``target`` of the time."""
    conf, right = probs.max(1), probs.argmax(1) == y
    for t in np.arange(0.0, 1.0, 0.01):
        m = conf >= t
        if m.sum() >= 10 and right[m].mean() >= target:
            return float(t)
    return 0.99


def scores(probs: np.ndarray, y: np.ndarray, n: int, threshold: float | None = None) -> dict:
    pred = probs.argmax(1)
    f1, per = macro_f1(y, pred, n)
    s = {"n": int(len(y)), "top1": float((pred == y).mean()), "macro_f1": f1, "per_class_f1": per}
    if threshold is not None:
        m = probs.max(1) >= threshold
        s |= {
            "answered": float(m.mean()),
            "right_when_answering": float((pred[m] == y[m]).mean()) if m.any() else 0.0,
        }
    return s


# ---- main -------------------------------------------------------------------------------------


def run(settings: dict, out: Path = Path("/kaggle/working")) -> dict:
    run_id = settings.get("run_id") or time.strftime("%Y%m%d-%H%M%S") + "-train"
    print("RUN_ID", run_id, flush=True)
    t0 = time.time()
    srcs = [
        Path(m).parent
        for m in sorted(glob.glob("/kaggle/input/**/pk_shops/manifest.csv", recursive=True))
    ]
    work, crop_dir = Path("/kaggle/temp/pk"), Path("/kaggle/temp/crops")
    limit = int(settings.get("limit_photos", 800 if settings.get("mode") == "smoke" else 0))
    rows = load_photos(srcs, work, limit, int(settings.get("max_photos_per_class", 0)))
    print(len(rows), "photos", flush=True)
    crops = make_crops(
        rows,
        work,
        crop_dir,
        int(settings.get("crop_size", 224)),
        int(settings.get("crops_per_photo", 3)),
        int(settings.get("seg_batch", 8)),
    )
    t_crops = time.time() - t0

    # Classes: fabrics with enough products that have crops, on every split.
    min_products = int(settings.get("min_products", 60 if settings.get("mode") != "smoke" else 3))
    prods: dict[str, set] = defaultdict(set)
    for c in crops:
        prods[c["fabric"]].add((c["store"], c["product_id"]))
    classes = sorted(f for f, p in prods.items() if len(p) >= min_products)
    dropped = {f: len(p) for f, p in prods.items() if f not in classes}
    crops = [c for c in crops if c["fabric"] in classes]
    cid = {c: i for i, c in enumerate(classes)}
    n = len(classes)
    print("classes:", classes, "dropped:", dropped, flush=True)

    models = (
        fetch_models(Path("/kaggle/temp/models")) if settings.get("served_encoder", True) else None
    )
    model, meta, encoder_id, installed = load_encoder(models)
    X = features(
        model, meta, [crop_dir / c["crop"] for c in crops], int(settings.get("feat_batch", 128))
    )
    y = np.array([cid[c["fabric"]] for c in crops])
    key = [f"{c['store']}:{c['product_id']}" for c in crops]
    sp = np.array([c["split"] for c in crops])
    tr, va, te = (sp == "train"), (sp == "val"), (sp == "test")
    sel = lambda m, a: [a[i] for i in np.flatnonzero(m)]  # noqa: E731
    label_of = {k: int(c) for k, c in zip(key, y, strict=True)}

    W, b, C, val_f1 = fit_head(X[tr], y[tr], X[va], y[va], sel(va, key), n)
    Xtr, ytr, use_flip = X[tr], y[tr], False
    if settings.get("flip_aug", True):  # mirrored training crops: a weave reads the same mirrored
        fit_idx = np.flatnonzero(tr | va)
        Xflip = features(
            model,
            meta,
            [crop_dir / crops[i]["crop"] for i in fit_idx],
            int(settings.get("feat_batch", 128)),
            flip=True,
        )
        flipped = dict(zip(fit_idx.tolist(), Xflip, strict=True))
        Xtr = np.concatenate([Xtr, np.stack([flipped[i] for i in np.flatnonzero(tr)])])
        ytr = np.concatenate([ytr, y[tr]])
        Wf, bf, Cf, f1f = fit_head(Xtr, ytr, X[va], y[va], sel(va, key), n)
        print(f"mirrored crops: val product macro F1 {f1f:.4f} vs {val_f1:.4f} without", flush=True)
        if f1f > val_f1:  # kept only if it helps on validation
            W, b, C, val_f1, use_flip = Wf, bf, Cf, f1f, True
        else:
            Xtr, ytr = X[tr], y[tr]
    pv, ov = by_product(softmax(X[va] @ W.T + b), sel(va, key))
    yv = np.array([label_of[k] for k in ov])
    thr = threshold_for(pv, yv)  # set before the refit, on products the head hasn't seen
    if settings.get("refit_trainval", True):  # same C, 15% more photos to learn from
        Xva, yva = X[va], y[va]
        if use_flip:
            Xva = np.concatenate([Xva, np.stack([flipped[i] for i in np.flatnonzero(va)])])
            yva = np.concatenate([yva, y[va]])
        W, b, _, _ = fit_head(Xtr, ytr, Xva, yva, None, n, C=C)
    p_crop = softmax(X[te] @ W.T + b)
    p_prod, ot = by_product(p_crop, sel(te, key))
    yt = np.array([label_of[k] for k in ot])
    new = {"crop": scores(p_crop, y[te], n), "product": scores(p_prod, yt, n, thr)}
    cm = confusion(p_prod, yt, n)
    new["mixups"] = top_mixups(cm, classes)
    with open(out / "confusion.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["true \\ predicted", *classes])
        for i, c in enumerate(classes):
            w.writerow([c, *cm[i].tolist()])

    base = None
    if installed is not None:
        names = [norm(c) for c in installed.classes]
        to_ours = np.full(len(names), -1)
        for j, nm in enumerate(names):
            if nm in cid:
                to_ours[j] = cid[nm]
        shared = sorted({int(t) for t in to_ours if t >= 0})

        def mapped(p):  # installed probabilities summed onto our classes; theirs-only -> "other"
            q = np.zeros((len(p), n + 1))
            for j, t in enumerate(to_ours):
                q[:, t if t >= 0 else n] += p[:, j]
            return q

        bc = mapped(softmax(X[te] @ installed.weight.T + installed.bias))
        bp, _ = by_product(bc, sel(te, key))
        base = {
            "classes": list(installed.classes),
            "shared_classes": [classes[i] for i in shared],
            "crop": scores(bc, y[te], n + 1),
            "product": scores(bp, yt, n + 1, installed.threshold),
        }
        sm = np.isin(yt, shared)
        if sm.any():
            base["product_shared_only"] = scores(bp[sm], yt[sm], n + 1)
            new["product_shared_only"] = scores(p_prod[sm], yt[sm], n)

    tuned = None
    if settings.get("finetune"):  # tune the encoder's last blocks too (training/pk_fabric/finetune)
        from training.pk_fabric import finetune

        tuned = finetune.run(
            model,
            meta,
            [crop_dir / c["crop"] for c in crops],
            y,
            sp,
            key,
            n,
            classes,
            settings,
            out,
            init=(W, b),
        )
        print("fine-tuned:", json.dumps({k: tuned[k] for k in ("epoch", "product")}), flush=True)

    # Outputs: the head, the crops (one tar), their manifest, the card and the report.
    from services.vision.custom import CustomHead

    counts = {
        s: Counter(c["fabric"] for c in crops if c["split"] == s) for s in ("train", "val", "test")
    }
    report = {
        "run_id": run_id,
        "classes": classes,
        "encoder": encoder_id,
        "C": C,
        "val_product_macro_f1": val_f1,
        "mirrored_crops": use_flip,
        "threshold": thr,
        "test_products": int(len(yt)),
    }
    CustomHead("local_fabric_pk", tuple(classes), W, b, thr, encoder_id, report).save(out / "model")
    with open(out / "crops.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(crops[0]))
        w.writeheader()
        w.writerows(crops)
    with tarfile.open(out / "crops.tar", "w") as tar:
        tar.add(crop_dir, arcname="crops")
    metrics = {
        "run_id": run_id,
        "config": settings,
        "classes": classes,
        "dropped_classes": dropped,
        "encoder": encoder_id,
        "served_encoder": installed is not None,
        "new_head": new,
        "finetuned": tuned,
        "installed_head": base,
        "installed_reference_old_split": INSTALLED_REFERENCE,
        "photos": len(rows),
        "crops": len(crops),
        "minutes": round((time.time() - t0) / 60, 1),
        "crop_minutes": round(t_crops / 60, 1),
    }
    (out / "metrics.json").write_text(json.dumps(metrics, indent=1))
    (out / "DATASET_CARD.md").write_text(card(rows, crops, classes, dropped, counts))
    (out / "report.md").write_text(write_report(metrics))
    print((out / "report.md").read_text(), flush=True)
    return metrics


def card(rows, crops, classes, dropped, counts) -> str:
    by_store = Counter(r["store"] for r in rows)
    crops_store = Counter(c["store"] for c in crops)
    prod_cls = {
        f: len({(c["store"], c["product_id"]) for c in crops if c["fabric"] == f}) for f in classes
    }
    lines = [
        "# Pakistani shop fabric-type dataset",
        "",
        "Fabric-type labels (khaddar, lawn, karandi, cambric ...) from Pakistani clothing shops'",
        "public product listings, with 224 px weave close-ups cut from the shirt in each photo.",
        "Collected for an academic project only. The photos stay private and are not",
        "redistributed; crops.csv keeps every crop's product page and image address.",
        "",
        "## How it was made",
        "",
        '- Label: the fabric the listing names for the shirt ("Shirt: Printed Khaddar"), else',
        "  its title, else a description that names exactly one fabric. Tags are not used.",
        "- Crops: a clothes-parsing model (segformer_b2_clothes) marks the shirt, or the legs for",
        "  trousers; windows at least 95% on it with visible texture are kept, up to 3 per photo.",
        "  Flat lays count only when every piece is the labelled fabric.",
        "- Split by product, 70/15/15: no product's photos are on both sides.",
        f"- Classes need at least the run's minimum products with crops; dropped: {dropped}.",
        "- Labels come from shop text and were not checked by hand.",
        "",
        "## Crops per class",
        "",
        "| Fabric | Products | Train | Val | Test |",
        "|---|---:|---:|---:|---:|",
    ]
    for f in classes:
        lines.append(
            f"| {f} | {prod_cls[f]} | {counts['train'][f]} | {counts['val'][f]} | "
            f"{counts['test'][f]} |"
        )
    lines += ["", "## Sources", "", "| Shop | Photos | Crops |", "|---|---:|---:|"]
    for s in sorted(by_store):
        lines.append(f"| {s} | {by_store[s]} | {crops_store.get(s, 0)} |")
    lines += [
        "",
        f"## Shops checked on {stores.CHECKED}",
        "",
        "Used only where robots.txt allows product pages and the terms don't forbid it.",
        "",
    ]
    lines += [f"- Used: {s} ({why})" for s, why in stores.USABLE.items()]
    lines += [f"- Not used yet: {s} ({why})" for s, why in stores.DEFERRED.items()]
    lines += [f"- Skipped: {s} ({why})" for s, why in stores.SKIPPED.items()]
    return "\n".join(lines) + "\n"


def write_report(m: dict) -> str:
    new, base = m["new_head"], m["installed_head"]
    pct = lambda v: f"{100 * v:.1f}%"  # noqa: E731
    lines = [
        f"# Fabric-type retrain on Pakistani shop photos ({m['run_id']})",
        "",
        f"{m['photos']} photos, {m['crops']} weave crops, {len(m['classes'])} classes, "
        f"encoder `{m['encoder']}`. Test = products never seen in training.",
        "",
        "| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    if base:
        p = base["product"]
        lines.append(
            f"| Installed local_fabric (17 classes) | {p['n']} | {p['macro_f1']:.3f} | "
            f"{pct(p['top1'])} | {pct(p['answered'])} | {pct(p['right_when_answering'])} |"
        )
    p = new["product"]
    lines.append(
        f"| New PK head | {p['n']} | **{p['macro_f1']:.3f}** | **{pct(p['top1'])}** | "
        f"{pct(p['answered'])} | {pct(p['right_when_answering'])} |"
    )
    lines += [
        "",
        "Product = average over the product's test crops. Crop-level: new "
        f"{new['crop']['macro_f1']:.3f} macro F1, {pct(new['crop']['top1'])} top-1"
        + (
            f"; installed {base['crop']['macro_f1']:.3f}, {pct(base['crop']['top1'])}."
            if base
            else "."
        ),
    ]
    if base and "product_shared_only" in base:
        a, b = base["product_shared_only"], new["product_shared_only"]
        lines += [
            "",
            f"On test products whose fabric the installed head knows "
            f"({', '.join(base['shared_classes'])}): installed {a['macro_f1']:.3f} macro F1 / "
            f"{pct(a['top1'])}, new {b['macro_f1']:.3f} / {pct(b['top1'])}.",
        ]
    if not base:
        lines += [
            "",
            "The served encoder could not be fetched, so this run used a public SigLIP2 "
            "and could not score the installed head on the same photos.",
        ]
    ref = m["installed_reference_old_split"]
    lines += [
        "",
        f"For reference, the installed head scored {ref['test_macro_f1']} macro F1 on its "
        "own (older) shop test split; that number is not on these photos.",
        "",
        "| Class | New head F1 |" + (" Installed F1 |" if base else ""),
        "|---|---:|" + ("---:|" if base else ""),
    ]
    for i, c in enumerate(m["classes"]):
        row = f"| {c} | {new['product']['per_class_f1'][i]:.3f} |"
        if base:
            row += f" {base['product']['per_class_f1'][i]:.3f} |"
        lines.append(row)
    ft = m.get("finetuned")
    if ft:
        p = ft["product"]
        lines += [
            "",
            f"Fine-tuned encoder (last {ft['config']['blocks']} blocks, epoch {ft['epoch']}, "
            f"{ft['minutes']} min), same test products: **{p['macro_f1']:.3f}** macro F1, "
            f"**{pct(p['top1'])}** top-1, answers {pct(p['answered'])}, right when answering "
            f"{pct(p['right_when_answering'])}. Linear head on frozen features: "
            f"{new['product']['macro_f1']:.3f} / {pct(new['product']['top1'])}.",
            "",
            "| Class | Fine-tuned F1 | Linear F1 |",
            "|---|---:|---:|",
        ]
        lines += [
            f"| {c} | {p['per_class_f1'][i]:.3f} | {new['product']['per_class_f1'][i]:.3f} |"
            for i, c in enumerate(m["classes"])
        ]
        if ft.get("mixups"):
            lines += ["", "Fine-tuned mix-ups: " + "; ".join(
                f"{x['true']} as {x['predicted']} {x['count']}" for x in ft["mixups"][:6]
            ) + "."]  # fmt: skip
    if new.get("mixups"):
        lines += [
            "",
            "Most common mix-ups (new head, test products):",
            "",
            "| True fabric | Answered as | Products | Share of the true fabric |",
            "|---|---|---:|---:|",
        ]
        lines += [
            f"| {x['true']} | {x['predicted']} | {x['count']} | {pct(x['share_of_true'])} |"
            for x in new["mixups"]
        ]
    lines += [
        "",
        f"Dropped (too few products): {m['dropped_classes']}.",
        f"Run time {m['minutes']} min ({m['crop_minutes']} min finding crops).",
    ]
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    run(json.loads(os.environ.get("PK_SETTINGS", "{}")))
