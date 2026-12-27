"""Build one MVTec-layout fabric-defect dataset from several raw sources.

    python -m training.fault.dataset.build --raw RAW --out OUT [--sources default|all|a,b]
        [--download] [--synthetic-per-category N] [--phone-copies K] [--seed 2026] [--max-side 1024]
        [--limit-per-source N] [--hard-negative-cap N] [--no-source-caps] [--workers 4]
        [--root id=PATH ...]

Stages: index sources -> load, crop, resize, fingerprint (parallel) -> dedupe across all sources
-> split per category -> write real images -> synthetic defects -> phone-capture copies ->
manifest.csv, stats.json, duplicates.csv, DATASET_CARD.md. Output layout and manifest columns are
in the module docstring of training.fault.dataset and in DATASET_CARD.md.

Split rules (per category = "<source>__<fabric>"):
- good images: ~70% train / 30% test, ordered by a seeded hash of the pixel sha1 so reruns and
  added images move as few files as possible;
- a category with fewer than --min-good good images puts all of them in test and is flagged
  eval_only (its train/good folder exists but is empty);
- every real defect goes to test;
- synthetic defects are drawn on 'synth_base' good images held out of train (never written as
  images, never in test), so no synthetic image is a near-copy of a train or test image;
- hard-negative sources (clean fabric only, kind 'hard_negative') give good-only categories:
  train/good + test/good + synthetic defects on held-out bases; each such source is capped at
  --hard-negative-cap images at index time (round-robin over its fabrics, seeded sha1 order) so
  they do not swamp the defect sources;
- per-source caps (Source.good_cap / defect_cap) are applied after dedupe, so a duplicate is
  first resolved by priority and only then capped (--no-source-caps keeps everything);
- phone copies: K per train good image (train/good/<id>_ph<k>.png) plus a parallel category
  "<category>__phone" holding one phone-style copy of every train and test image (masks warped),
  so evaluation can report clean vs phone-capture conditions.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import multiprocessing
import os
import shutil
import sys
import time
from collections import Counter
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from training.fault.dataset import dedupe as dd
from training.fault.dataset.labels import GOOD, OTHER, UNIFIED_CLASSES, LabelMapper
from training.fault.dataset.sources import (
    REGISTRY,
    RawItem,
    Source,
    download_source,
    resolve,
    round_robin_pick,
    slug,
)

MANIFEST_FIELDS = [
    "id",
    "path",
    "source",
    "category",
    "label",
    "source_class",
    "unified_class",
    "split",
    "synthetic",
    "phone_aug",
    "sha1",
    "dhash",
    "orig_path",
    "licence",
    "width",
    "height",
    "mask",
]
PHONE_SUFFIX = "__phone"
STAGE_DIR = ".staging"
IMAGE_EXT = ".png"  # set from Config.image_format in build(); workers are forked after
JPEG_QUALITY = 95


@dataclass
class Config:
    raw: Path
    out: Path
    sources: str = "default"
    download: bool = False
    synthetic_per_category: int = 40
    phone_copies: int = 1
    phone_category: bool = True
    seed: int = 2026
    max_side: int = 1024
    image_format: str = "png"  # png (lossless) or jpg (quality 95, about 5x smaller)
    min_free_gb: float = 2.0  # keep this much disk free; phone copies are cut first
    limit_per_source: int | None = None
    hard_negative_cap: int = 1500  # images per hard-negative source; 0 = no cap
    source_caps: bool = True  # apply Source.good_cap / defect_cap after dedupe
    workers: int = 4
    test_fraction: float = 0.3
    min_good: int = 8
    synth_base_max: int = 5
    max_hamming: int = 4
    min_corr: float = 0.90
    roots: dict[str, Path] = field(default_factory=dict)
    overwrite: bool = False
    quiet: bool = False


_STARTED = [time.time()]  # build() resets it; stage lines carry the minutes since


def log(cfg: Config, msg: str) -> None:
    """Print ``msg``; a stage line ("[load] ...") also gets the build's elapsed minutes, so a
    run's log shows where the build time goes (43 of 60 build minutes on 26 Dec, unsplit)."""
    if not cfg.quiet:
        if msg.startswith("["):
            msg = f"{msg} (+{(time.time() - _STARTED[0]) / 60:.1f} min)"
        print(msg, flush=True)


# ----------------------------------------------------------------------------- image helpers


def load_rgb(path: str) -> np.ndarray:
    from PIL import Image, ImageOps

    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im)
        if im.mode.startswith("I;16") or im.mode == "I":
            arr = np.asarray(im, dtype=np.float64) / 257.0
            return np.round(arr).clip(0, 255).astype(np.uint8)[..., None].repeat(3, axis=2)
        return np.asarray(im.convert("RGB"), dtype=np.uint8)


def load_mask(paths: tuple[str, ...], size_wh: tuple[int, int]) -> np.ndarray | None:
    """Union of binary masks (> 127), resized (nearest) to size_wh when they differ."""
    from PIL import Image

    out = None
    for p in paths:
        with Image.open(p) as im:
            m = im.convert("L")
            if m.size != size_wh:
                m = m.resize(size_wh, Image.Resampling.NEAREST)
            arr = np.asarray(m) > 127
        out = arr if out is None else out | arr
    return out


def rasterise(polygons, size_wh: tuple[int, int]) -> np.ndarray:
    from PIL import Image, ImageDraw

    w, h = size_wh
    canvas = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(canvas)
    for poly in polygons:
        pts = [(poly[i] * w, poly[i + 1] * h) for i in range(0, len(poly) - 1, 2)]
        if len(pts) >= 3:
            draw.polygon(pts, fill=255)
    return np.asarray(canvas) > 127


def resize_pair(img: np.ndarray, mask: np.ndarray | None, max_side: int):
    from PIL import Image

    h, w = img.shape[:2]
    if max_side <= 0 or max(h, w) <= max_side:
        return img, mask
    s = max_side / max(h, w)
    nw, nh = max(1, round(w * s)), max(1, round(h * s))
    img = np.asarray(Image.fromarray(img).resize((nw, nh), Image.Resampling.LANCZOS))
    if mask is not None:
        m = Image.fromarray(mask.astype(np.uint8) * 255).resize((nw, nh), Image.Resampling.BILINEAR)
        mask = np.asarray(m) > 127
    return img, mask


def save_png(arr: np.ndarray, path: Path) -> None:
    """Save an image; the suffix picks the format (.jpg/.jpeg -> JPEG q95, anything else PNG)."""
    from PIL import Image

    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    if path.suffix.lower() in (".jpg", ".jpeg"):
        Image.fromarray(arr).save(tmp, format="JPEG", quality=JPEG_QUALITY, subsampling=0)
    else:
        Image.fromarray(arr).save(tmp, format="PNG", compress_level=6)
    os.replace(tmp, path)


def save_mask(mask: np.ndarray, path: Path) -> None:
    save_png((np.asarray(mask) > 0).astype(np.uint8) * 255, path)


def binary_mask(mask, shape_hw: tuple[int, int]) -> np.ndarray:
    m = np.asarray(mask)
    if m.ndim == 3:
        m = m.max(axis=2)
    m = m > (127 if m.dtype == np.uint8 and m.max() > 1 else 0)
    if m.shape != shape_hw:
        from PIL import Image

        im = Image.fromarray(m.astype(np.uint8) * 255).resize(
            (shape_hw[1], shape_hw[0]), Image.Resampling.NEAREST
        )
        m = np.asarray(im) > 127
    return m


def _hex64(v: int) -> str:
    return f"{v & ((1 << 64) - 1):016x}"


def _rng(seed: int, *parts) -> np.random.Generator:
    words = [seed & 0xFFFFFFFF]
    for p in parts:
        if isinstance(p, str):
            words.append(int(hashlib.sha1(p.encode()).hexdigest()[:8], 16))
        else:
            words.append(int(p) & 0xFFFFFFFF)
    return np.random.default_rng(words)


# ----------------------------------------------------------------------------- parallel map


def pool_map(fn, jobs: list, workers: int, cfg: Config | None = None, label: str = ""):
    if workers <= 1 or len(jobs) < 2:
        out = []
        for i, j in enumerate(jobs, 1):
            out.append(fn(j))
            if cfg is not None and i % 500 == 0:
                log(cfg, f"  {label}: {i}/{len(jobs)}")
        return out
    import threading

    if threading.active_count() > 1:
        # fork copies a process whose other threads may hold locks (logging, imports, BLAS);
        # the children can then hang forever, as they did under the full test suite. The CLI
        # builder (and the Kaggle kernel, which runs it as a subprocess) is single-threaded.
        if cfg is not None:
            log(cfg, f"  {label}: other threads are running; working in one process")
        return pool_map(fn, jobs, 1, cfg, label)
    methods = multiprocessing.get_all_start_methods()
    ctx = multiprocessing.get_context("fork" if "fork" in methods else None)
    out = []
    with _no_cv2_pool(), ctx.Pool(workers) as pool:
        # chunksize 1: imap then returns an IMapIterator whose next() takes a timeout (a chunked
        # imap is a plain generator); one image per task costs little next to decoding it
        it = pool.imap(fn, jobs, chunksize=1)
        for i in range(1, len(jobs) + 1):
            try:
                r = it.next(timeout=POOL_RESULT_TIMEOUT)
            except multiprocessing.TimeoutError:
                raise RuntimeError(
                    f"{label}: no result from the worker pool in {POOL_RESULT_TIMEOUT} s "
                    f"({i - 1}/{len(jobs)} done); a worker is stuck"
                ) from None
            out.append(r)
            if cfg is not None and i % 500 == 0:
                log(cfg, f"  {label}: {i}/{len(jobs)}")
    return out


POOL_RESULT_TIMEOUT = 1800  # seconds to wait for the next result before calling a worker stuck


@contextmanager
def _no_cv2_pool():
    """Stop OpenCV's thread pool in this process while workers fork, then restore it.

    If anything here used OpenCV with its default threading (another test, a library), its pool
    threads exist only in this process; a forked child that touches cv2's thread setting then
    waits forever on their locks (this hung the scanner test suite). setNumThreads(0) joins those
    threads before the fork."""
    cv2 = sys.modules.get("cv2")
    if cv2 is None or not hasattr(cv2, "setNumThreads"):
        yield
        return
    prev = cv2.getNumThreads()
    cv2.setNumThreads(0)
    try:
        yield
    finally:
        cv2.setNumThreads(prev)


# ----------------------------------------------------------------------------- stage: load


def _load_job(job: tuple) -> dict:
    idx, item, max_side, stage, ext = job
    res: dict = {"idx": idx, "ok": False}
    try:
        img = load_rgb(item.path)
    except Exception as e:  # noqa: BLE001 - any decode failure skips the file
        res["error"] = f"unreadable: {type(e).__name__}: {e}"
        res["kind"] = "unreadable"
        return res
    h, w = img.shape[:2]
    mask = None
    try:
        if item.label != GOOD and item.mask_paths:
            mask = load_mask(item.mask_paths, (w, h))
        if item.label != GOOD and item.polygons:
            poly = rasterise(item.polygons, (w, h))
            mask = poly if mask is None else mask | poly
    except Exception as e:  # noqa: BLE001
        res["mask_error"] = f"{type(e).__name__}: {e}"
        mask = None
    if item.crop_box is not None:
        x0, y0, x1, y1 = item.crop_box
        img = img[y0:y1, x0:x1]
        mask = None if mask is None else mask[y0:y1, x0:x1]
        grey = img.astype(np.float32).mean(axis=2)
        if img.size == 0 or float(grey.std()) < 2.0:
            res["kind"] = "blank"
            return res
    img, mask = resize_pair(np.ascontiguousarray(img), mask, max_side)
    if mask is not None and not mask.any():
        res["empty_mask"] = True
        mask = None
    fp = dd.fingerprint(img)
    img_path = Path(stage) / f"{idx:07d}{ext}"
    save_png(img, img_path)
    mask_path = None
    if mask is not None:
        mask_path = Path(stage) / f"{idx:07d}_mask.png"
        save_mask(mask, mask_path)
    res.update(
        ok=True,
        fp=fp,
        width=int(img.shape[1]),
        height=int(img.shape[0]),
        stage_img=str(img_path),
        stage_mask=str(mask_path) if mask_path else None,
    )
    return res


# ----------------------------------------------------------------------------- records


@dataclass
class Rec:
    id: str
    source: str
    category: str
    label: int
    source_class: str
    unified: str
    sha1: str
    dhash: int
    orig: str
    licence: str
    width: int
    height: int
    stage_img: str
    stage_mask: str | None
    split: str = ""
    path: str = ""
    mask: str = ""
    synthetic: int = 0
    phone_aug: int = 0

    def row(self) -> dict:
        return {
            "id": self.id,
            "path": self.path,
            "source": self.source,
            "category": self.category,
            "label": self.label,
            "source_class": self.source_class,
            "unified_class": self.unified,
            "split": self.split,
            "synthetic": self.synthetic,
            "phone_aug": self.phone_aug,
            "sha1": self.sha1,
            "dhash": _hex64(self.dhash),
            "orig_path": self.orig,
            "licence": self.licence,
            "width": self.width,
            "height": self.height,
            "mask": self.mask,
        }


def _class_dir(rec: Rec) -> str:
    if rec.label == 0:
        return "good"
    return f"synth_{rec.unified}" if rec.synthetic else rec.unified


def _rel_paths(rec: Rec, category: str | None = None, name: str | None = None) -> tuple[str, str]:
    cat = category or rec.category
    stem = name or rec.id
    top = "train" if rec.split == "train" else "test"
    img = f"{cat}/{top}/{_class_dir(rec)}/{stem}{IMAGE_EXT}"
    mask = f"{cat}/ground_truth/{_class_dir(rec)}/{stem}_mask.png" if rec.label else ""
    return img, mask


# ----------------------------------------------------------------------------- stage: index


def limit_items(items: list[RawItem], n: int) -> list[RawItem]:
    """Deterministic stratified subset: round-robin over (fabric, label) groups."""
    groups: dict[tuple[str, str], list[RawItem]] = {}
    for it in sorted(items, key=lambda i: i.orig):
        groups.setdefault((it.fabric, it.label), []).append(it)
    keys = sorted(groups)
    out: list[RawItem] = []
    depth = 0
    while len(out) < n and any(depth < len(groups[k]) for k in keys):
        for k in keys:
            if depth < len(groups[k]) and len(out) < n:
                out.append(groups[k][depth])
        depth += 1
    return out


def index_sources(cfg: Config, chosen: list[Source], stats: dict) -> list[tuple[Source, RawItem]]:
    explicit = cfg.sources.strip().lower() not in ("all", "default")
    pairs: list[tuple[Source, RawItem]] = []
    for src in chosen:
        info = stats["sources"].setdefault(src.id, src.meta())
        root = cfg.roots.get(src.id) or src.find_root(cfg.raw)
        if root is None and cfg.download:
            download_source(src, cfg.raw, log=lambda m: log(cfg, m))
            root = src.find_root(cfg.raw)
        if root is None:
            msg = f"[index] {src.id}: not found under {cfg.raw} (expected {src.layout})"
            if explicit:
                raise FileNotFoundError(msg + "; add --download or attach the dataset")
            log(cfg, msg + " - skipped")
            info["status"] = "missing"
            continue
        items = src.index(Path(root))
        info.update(status="indexed", root=str(root), raw_items=len(items))
        if src.kind == "hard_negative":
            items = cap_hard_negative(cfg, src, items, info)
        if cfg.limit_per_source is not None:
            items = limit_items(items, cfg.limit_per_source)
            info["limited_to"] = len(items)
        n_def = sum(1 for i in items if i.label != GOOD)
        log(
            cfg, f"[index] {src.id}: {len(items)} items ({len(items) - n_def} good, {n_def} defect)"
        )
        pairs += [(src, it) for it in items]
    return pairs


def cap_hard_negative(cfg: Config, src: Source, items: list[RawItem], info: dict) -> list[RawItem]:
    """Hard negatives are clean fabric: drop anything labelled defect, then keep at most
    cfg.hard_negative_cap images, round-robin over fabrics in a seeded sha1 order of the path."""
    good = [i for i in items if i.label == GOOD]
    if len(good) < len(items):
        info["dropped_not_good"] = len(items) - len(good)
        log(cfg, f"[index] {src.id}: dropped {len(items) - len(good)} non-good hard-negative items")
    if cfg.hard_negative_cap and len(good) > cfg.hard_negative_cap:
        good = round_robin_pick(
            good,
            cfg.hard_negative_cap,
            group=lambda i: i.fabric,
            key=lambda i: _order_key(cfg.seed, "hard_negative", i.orig),
        )
        info["hard_negative_capped_to"] = len(good)
        log(cfg, f"[index] {src.id}: hard negatives capped to {len(good)}")
    return good


def apply_source_caps(cfg: Config, recs: list[Rec], stats: dict) -> list[Rec]:
    """Source.good_cap / defect_cap after dedupe: round-robin over categories (defects: over
    category and unified class) in a seeded sha1 order. Dropped images are counted in stats."""
    if not cfg.source_caps:
        return recs
    drop: set[str] = set()
    for sid in sorted({r.source for r in recs}):
        src = REGISTRY.get(sid)
        if src is None:
            continue
        for label, cap in ((0, src.good_cap), (1, src.defect_cap)):
            rows = [r for r in recs if r.source == sid and r.label == label]
            if cap is None or len(rows) <= cap:
                continue
            keep = round_robin_pick(
                rows,
                cap,
                group=lambda r: (r.category, r.unified),
                key=lambda r: _order_key(cfg.seed, "cap", r.sha1),
            )
            kept = {r.id for r in keep}
            gone = [r.id for r in rows if r.id not in kept]
            drop |= set(gone)
            key = "capped_good" if label == 0 else "capped_defect"
            stats["sources"][sid][key] = len(gone)
            log(cfg, f"[caps] {sid}: {'good' if label == 0 else 'defect'} {len(rows)} -> {cap}")
    if not drop:
        return recs
    for r in recs:
        if r.id in drop:
            Path(r.stage_img).unlink(missing_ok=True)
            if r.stage_mask:
                Path(r.stage_mask).unlink(missing_ok=True)
    return [r for r in recs if r.id not in drop]


# ----------------------------------------------------------------------------- stage: split


def _order_key(seed: int, salt: str, sha1: str) -> str:
    return hashlib.sha1(f"{seed}:{salt}:{sha1}".encode()).hexdigest()


def assign_splits(cfg: Config, recs: list[Rec], stats: dict) -> dict[str, dict]:
    cats: dict[str, dict] = {}
    by_cat: dict[str, list[Rec]] = {}
    for r in recs:
        by_cat.setdefault(r.category, []).append(r)
    for cat in sorted(by_cat):
        rows = by_cat[cat]
        goods = sorted(
            (r for r in rows if r.label == 0), key=lambda r: _order_key(cfg.seed, "split", r.sha1)
        )
        eval_only = len(goods) < cfg.min_good
        if eval_only:
            test, train = goods, []
        else:
            n_test = max(1, round(cfg.test_fraction * len(goods)))
            test, train = goods[:n_test], goods[n_test:]
        bases: list[Rec] = []
        if cfg.synthetic_per_category > 0 and not eval_only:
            n_base = min(cfg.synth_base_max, max(1, len(train) // 10))
            if len(train) - n_base >= cfg.min_good:
                ordered = sorted(train, key=lambda r: _order_key(cfg.seed, "base", r.sha1))
                bases = ordered[:n_base]
                base_ids = {r.id for r in bases}
                train = [r for r in train if r.id not in base_ids]
        for r in test:
            r.split = "test"
        for r in train:
            r.split = "train"
        for r in bases:
            r.split = "synth_base"
        for r in rows:
            if r.label == 1:
                r.split = "test"
        cats[cat] = {
            "source": rows[0].source,
            "eval_only": eval_only,
            "synth_bases": [r.id for r in sorted(bases, key=lambda r: r.id)],
        }
    stats["eval_only"] = sorted(c for c, v in cats.items() if v["eval_only"])
    return cats


# ----------------------------------------------------------------------------- stage: synth


def _synth_job(job: tuple) -> dict:
    out_dir, cat, k, base, want, seed, licence = job
    from training.fault.dataset import synth  # lazy: optional heavy module

    img = load_rgb(base["stage_img"])
    rng = _rng(seed, "synth", cat, k)
    try:
        sd = synth.synthesize(img, want, rng)
    except (ValueError, KeyError, NotImplementedError):
        sd = synth.random_defect(img, rng)
    out_img = np.ascontiguousarray(np.asarray(sd.image, dtype=np.uint8))
    if out_img.ndim == 2:
        out_img = np.repeat(out_img[..., None], 3, axis=2)
    mask = binary_mask(sd.mask, out_img.shape[:2])
    cls = str(sd.defect_class)
    if not mask.any():
        return {"ok": False, "reason": "empty mask", "class": cls}
    rec = Rec(
        id=f"synth_{base['id']}_{k:03d}",
        source=base["source"],
        category=cat,
        label=1,
        source_class=f"synth:{cls}",
        unified=cls if cls in UNIFIED_CLASSES else OTHER,
        sha1=dd.pixel_sha1(out_img),
        dhash=dd.dhash(out_img),
        orig=base["orig"],
        licence=licence,
        width=int(out_img.shape[1]),
        height=int(out_img.shape[0]),
        stage_img="",
        stage_mask=None,
        split="test",
        synthetic=1,
    )
    rec.path, rec.mask = _rel_paths(rec)
    save_png(out_img, Path(out_dir) / rec.path)
    save_mask(mask, Path(out_dir) / rec.mask)
    return {"ok": True, "rec": rec, "params": _jsonable(getattr(sd, "params", {}))}


def _jsonable(x):
    try:
        json.dumps(x)
        return x
    except TypeError:
        if isinstance(x, dict):
            return {str(k): _jsonable(v) for k, v in x.items()}
        if isinstance(x, (list, tuple)):
            return [_jsonable(v) for v in x]
        if isinstance(x, np.generic):
            return x.item()
        if isinstance(x, np.ndarray):
            return x.tolist() if x.size <= 64 else f"<array {x.shape}>"
        return str(x)


def make_synthetic(cfg: Config, recs: list[Rec], cats: dict, stats: dict) -> list[Rec]:
    n = cfg.synthetic_per_category
    syn = stats["synthetic"]
    if n <= 0:
        syn["skipped_reason"] = "disabled"
        return []
    try:
        from training.fault.dataset import synth  # noqa: F401
    except ImportError as e:
        log(cfg, f"[synth] synth module unavailable ({e}); no synthetic defects")
        syn["skipped_reason"] = f"synth module unavailable: {e}"
        return []
    by_id = {r.id: r for r in recs}
    classes = [c for c in UNIFIED_CLASSES if c != OTHER]
    jobs = []
    for cat in sorted(cats):
        bases = cats[cat]["synth_bases"]
        if not bases:
            syn["categories_without_bases"].append(cat)
            continue
        for k in range(n):
            b = by_id[bases[k % len(bases)]]
            base = {
                "id": b.id,
                "source": b.source,
                "orig": b.orig,
                "stage_img": b.stage_img,
            }
            jobs.append(
                (str(cfg.out), cat, k, base, classes[k % len(classes)], cfg.seed, b.licence)
            )
    log(cfg, f"[synth] {len(jobs)} synthetic defects over {len(cats)} categories")
    out: list[Rec] = []
    for res in pool_map(_synth_job, jobs, cfg.workers, cfg, "synth"):
        if not res["ok"]:
            syn["failed"] += 1
            continue
        out.append(res["rec"])
    return out


# ----------------------------------------------------------------------------- stage: phone


def _phone_job(job: tuple) -> dict:
    out_dir, src_img, src_mask, seed, salt, rel_img, rel_mask, strength = job
    from training.fault.dataset import phone_aug  # lazy: optional heavy module

    img = load_rgb(src_img)
    rng = _rng(seed, "phone", salt)
    out_img, params = phone_aug.phone_capture(img, rng, strength=strength)
    out_img = np.ascontiguousarray(np.asarray(out_img, dtype=np.uint8))
    if out_img.ndim == 2:
        out_img = np.repeat(out_img[..., None], 3, axis=2)
    save_png(out_img, Path(out_dir) / rel_img)
    has_mask = False
    if src_mask and rel_mask:
        from PIL import Image

        with Image.open(src_mask) as im:
            m = np.asarray(im.convert("L"))
        warped = binary_mask(phone_aug.apply_to_mask(m, params), out_img.shape[:2])
        if warped.any():
            save_mask(warped, Path(out_dir) / rel_mask)
            has_mask = True
    return {
        "sha1": dd.pixel_sha1(out_img),
        "dhash": dd.dhash(out_img),
        "width": int(out_img.shape[1]),
        "height": int(out_img.shape[0]),
        "has_mask": has_mask,
    }


def make_phone(cfg: Config, recs: list[Rec], cats: dict, stats: dict) -> list[Rec]:
    ph = stats["phone"]
    if cfg.phone_copies <= 0:
        ph["skipped_reason"] = "disabled"
        return []
    try:
        from training.fault.dataset import phone_aug  # noqa: F401
    except ImportError as e:
        log(cfg, f"[phone] phone_aug module unavailable ({e}); no phone copies")
        ph["skipped_reason"] = f"phone_aug module unavailable: {e}"
        return []
    out_dir = cfg.out
    jobs: list[tuple] = []
    new: list[Rec] = []
    for r in sorted(recs, key=lambda r: r.path):
        if r.split == "train" and r.label == 0:
            for k in range(1, cfg.phone_copies + 1):
                c = _copy(r, id=f"{r.id}_ph{k}", phone_aug=1)
                c.path, c.mask = _rel_paths(c)
                src_img = str(out_dir / r.path)
                jobs.append((str(out_dir), src_img, None, cfg.seed, f"{r.id}:{k}", c.path, "", 1.0))
                new.append(c)
    n_train_copies = len(new)
    if cfg.phone_category:
        for r in sorted(recs, key=lambda r: r.path):
            if r.split not in ("train", "test"):
                continue
            c = _copy(r, id=f"{r.id}_phone", category=r.category + PHONE_SUFFIX, phone_aug=1)
            c.path, c.mask = _rel_paths(c)
            src_mask = str(out_dir / r.mask) if r.mask else None
            jobs.append(
                (
                    str(out_dir),
                    str(out_dir / r.path),
                    src_mask,
                    cfg.seed,
                    f"{r.id}:cat",
                    c.path,
                    c.mask,
                    1.0,
                )
            )
            new.append(c)
    jobs, new, n_train_copies = fit_phone_to_disk(cfg, recs, jobs, new, n_train_copies, ph)
    log(cfg, f"[phone] {len(jobs)} phone-capture images ({n_train_copies} train copies)")
    for c, res in zip(new, pool_map(_phone_job, jobs, cfg.workers, cfg, "phone"), strict=True):
        c.sha1, c.dhash = res["sha1"], res["dhash"]
        c.width, c.height = res["width"], res["height"]
        if c.label == 1 and not res["has_mask"]:
            c.mask = ""
    ph["train_copies"] = n_train_copies
    ph["phone_category_images"] = len(new) - n_train_copies
    ph["phone_categories"] = sorted({c.category for c in new if c.category.endswith(PHONE_SUFFIX)})
    for cat in ph["phone_categories"]:
        base = cats[cat[: -len(PHONE_SUFFIX)]]
        cats[cat] = {"source": base["source"], "eval_only": base["eval_only"], "synth_bases": []}
    return new


def _avg_image_bytes(cfg: Config, recs: list[Rec], sample: int = 200) -> float:
    sizes = []
    for r in recs[:: max(1, len(recs) // sample)][:sample]:
        try:
            sizes.append((cfg.out / r.path).stat().st_size)
        except OSError:
            continue
    return float(np.mean(sizes)) if sizes else 2e6


def fit_phone_to_disk(cfg, recs, jobs, new, n_train_copies, ph):
    """Cut phone images so the build keeps cfg.min_free_gb free: the parallel phone category
    goes first (it is evaluation only), then train copies. A full disk mid-build loses the run."""
    if not jobs:
        return jobs, new, n_train_copies
    free = shutil.disk_usage(cfg.out).free - cfg.min_free_gb * (1 << 30)
    per = _avg_image_bytes(cfg, [r for r in recs if r.path]) * 1.15
    fit = max(0, int(free // per))
    if fit >= len(jobs):
        return jobs, new, n_train_copies
    keep_train = min(n_train_copies, fit)
    keep_cat = min(len(jobs) - n_train_copies, fit - keep_train)
    idx = list(range(keep_train)) + list(range(n_train_copies, n_train_copies + keep_cat))
    note = (
        f"disk: room for {fit} of {len(jobs)} phone images "
        f"({free / (1 << 30):.1f} GB spare, about {per / 1e6:.2f} MB each)"
    )
    log(cfg, f"[phone] {note}; keeping {keep_train} train copies, {keep_cat} phone-category")
    ph["disk_cut"] = note
    if keep_cat < len(jobs) - n_train_copies:
        # a partial phone category would be a biased evaluation set: drop it whole
        idx = list(range(keep_train))
        ph["disk_cut"] += "; phone category dropped"
    return [jobs[i] for i in idx], [new[i] for i in idx], keep_train


def _copy(r: Rec, **kw) -> Rec:
    d = dict(r.__dict__)
    d.update(kw)
    return Rec(**d)


# ----------------------------------------------------------------------------- main build


def _new_stats(cfg: Config) -> dict:
    return {
        "version": 1,
        "config": {
            "sources": cfg.sources,
            "synthetic_per_category": cfg.synthetic_per_category,
            "phone_copies": cfg.phone_copies,
            "phone_category": cfg.phone_category,
            "seed": cfg.seed,
            "max_side": cfg.max_side,
            "limit_per_source": cfg.limit_per_source,
            "hard_negative_cap": cfg.hard_negative_cap,
            "source_caps": cfg.source_caps,
            "test_fraction": cfg.test_fraction,
            "min_good": cfg.min_good,
            "synth_base_max": cfg.synth_base_max,
            "dedupe": {
                "max_hamming": cfg.max_hamming,
                "min_corr": cfg.min_corr,
            },
        },
        "sources": {},
        "skipped": Counter(),
        "synthetic": {"failed": 0, "categories_without_bases": []},
        "phone": {},
    }


def _prepare_out(cfg: Config) -> None:
    out = cfg.out
    if out.exists() and any(out.iterdir()):
        previous = (out / "manifest.csv").is_file() or (out / STAGE_DIR).is_dir()
        if not (cfg.overwrite and previous):
            raise FileExistsError(
                f"{out} is not empty; pass --overwrite to replace an earlier build "
                "(only folders holding a manifest.csv are removed)"
            )
        shutil.rmtree(out)
    out.mkdir(parents=True, exist_ok=True)


def build(cfg: Config) -> dict:
    global IMAGE_EXT
    if cfg.image_format not in ("png", "jpg"):
        raise ValueError(f"image_format must be png or jpg, not {cfg.image_format!r}")
    IMAGE_EXT = "." + cfg.image_format
    t0 = _STARTED[0] = time.time()
    chosen = resolve(cfg.sources)
    _prepare_out(cfg)
    stats = _new_stats(cfg)
    mapper = LabelMapper()

    pairs = index_sources(cfg, chosen, stats)
    stage = cfg.out / STAGE_DIR
    stage.mkdir(parents=True, exist_ok=True)
    jobs = [(i, it, cfg.max_side, str(stage), IMAGE_EXT) for i, (_, it) in enumerate(pairs)]
    log(cfg, f"[load] {len(jobs)} images with {cfg.workers} workers (max side {cfg.max_side})")
    loaded = pool_map(_load_job, jobs, cfg.workers, cfg, "load")

    cands: list[dd.Candidate] = []
    pending: list[Rec] = []
    for res in loaded:
        src, it = pairs[res["idx"]]
        if res.get("empty_mask"):
            stats["skipped"]["empty_mask_after_crop"] += 1
        if res.get("mask_error"):
            stats["skipped"]["mask_unreadable"] += 1
        if not res["ok"]:
            stats["skipped"][res.get("kind", "error")] += 1
            continue
        fp: dd.Fingerprint = res["fp"]
        is_defect = it.label != GOOD
        unified = GOOD
        if is_defect:
            unified = mapper.map(src.id, it.source_class)
            if unified == GOOD:
                unified = OTHER
        rec = Rec(
            id=f"{src.id}_{fp.sha1[:12]}",
            source=src.id,
            category=f"{src.id}__{slug(it.fabric)}",
            label=int(is_defect),
            source_class=it.source_class,
            unified=unified,
            sha1=fp.sha1,
            dhash=fp.dhash,
            orig=it.orig,
            licence=src.licence,
            width=res["width"],
            height=res["height"],
            stage_img=res["stage_img"],
            stage_mask=res["stage_mask"],
        )
        pending.append(rec)
        cands.append(
            dd.Candidate(
                fp=fp,
                source=src.id,
                priority=src.priority,
                path=it.orig,
                area=res["width"] * res["height"],
                has_mask=res["stage_mask"] is not None,
                is_defect=is_defect,
            )
        )
        stats["sources"][src.id]["loaded"] = stats["sources"][src.id].get("loaded", 0) + 1

    log(cfg, f"[dedupe] {len(cands)} images (hash <= {cfg.max_hamming}, corr >= {cfg.min_corr})")
    keep, report = dd.dedupe(cands, cfg.max_hamming, cfg.min_corr)
    recs = [pending[i] for i in keep]
    pair_counts = Counter(f"{r['removed_source']}->{r['kept_source']}" for r in report)
    stats["duplicates"] = {
        "removed": len(report),
        "exact": sum(1 for r in report if r["reason"] == "exact"),
        "near": sum(1 for r in report if r["reason"] == "near"),
        "label_conflicts": sum(1 for r in report if r["label_conflict"]),
        "by_source_pair": dict(sorted(pair_counts.items())),
    }
    for r in recs:
        info = stats["sources"][r.source]
        info["after_dedupe"] = info.get("after_dedupe", 0) + 1
    log(cfg, f"[dedupe] kept {len(recs)}, removed {len(report)}")
    _write_duplicates(cfg.out / "duplicates.csv", report)
    recs = apply_source_caps(cfg, recs, stats)
    for r in recs:
        info = stats["sources"][r.source]
        info["kept"] = info.get("kept", 0) + 1

    cats = assign_splits(cfg, recs, stats)
    log(cfg, f"[split] {len(cats)} categories, eval_only: {stats['eval_only'] or 'none'}")

    written: list[Rec] = []
    for r in recs:
        if r.split == "synth_base":
            r.path, r.mask = "", ""
            continue
        r.path, r.mask = _rel_paths(r)
        dest = cfg.out / r.path
        dest.parent.mkdir(parents=True, exist_ok=True)
        os.replace(r.stage_img, dest)
        if r.mask and r.stage_mask:
            mdest = cfg.out / r.mask
            mdest.parent.mkdir(parents=True, exist_ok=True)
            os.replace(r.stage_mask, mdest)
        else:
            r.mask = ""
        written.append(r)
    for cat in cats:
        (cfg.out / cat / "train" / "good").mkdir(parents=True, exist_ok=True)
        (cfg.out / cat / "test").mkdir(parents=True, exist_ok=True)
    log(cfg, f"[write] {len(written)} real images")

    synth_recs = make_synthetic(cfg, recs, cats, stats)
    all_recs = recs + synth_recs
    phone_recs = make_phone(cfg, [r for r in all_recs if r.split != "synth_base"], cats, stats)
    for cat in cats:
        if cat.endswith(PHONE_SUFFIX):
            (cfg.out / cat / "train" / "good").mkdir(parents=True, exist_ok=True)
            (cfg.out / cat / "test").mkdir(parents=True, exist_ok=True)
    all_recs += phone_recs
    shutil.rmtree(stage, ignore_errors=True)

    rows = sorted((r.row() for r in all_recs), key=lambda r: (r["path"] == "", r["path"], r["id"]))
    with (cfg.out / "manifest.csv").open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=MANIFEST_FIELDS)
        w.writeheader()
        w.writerows(rows)
    _finish_stats(stats, rows, cats, mapper)
    stats["skipped"] = dict(sorted(stats["skipped"].items()))
    (cfg.out / "stats.json").write_text(json.dumps(stats, indent=2, sort_keys=True) + "\n")
    from training.fault.dataset.card import write_card

    write_card(cfg.out, stats)
    log(cfg, f"[done] {len(rows)} manifest rows in {time.time() - t0:.1f}s -> {cfg.out}")
    return stats


def _write_duplicates(path: Path, report: list[dict]) -> None:
    fields = [
        "removed",
        "removed_source",
        "kept",
        "kept_source",
        "reason",
        "dhash_dist",
        "phash_dist",
        "corr",
        "label_conflict",
        "direct_pair",
    ]
    with path.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(report)


def _finish_stats(stats: dict, rows: list[dict], cats: dict, mapper: LabelMapper) -> None:
    written = [r for r in rows if r["path"]]
    per_cat: dict[str, dict] = {}
    for c in sorted(cats):
        per_cat[c] = {
            "source": cats[c]["source"],
            "eval_only": cats[c]["eval_only"],
            "phone": c.endswith(PHONE_SUFFIX),
            "splits": {},
            "classes": {},
        }
    per_source: dict[str, dict] = {}
    for r in rows:
        cat = per_cat[r["category"]]
        cat["splits"][r["split"]] = cat["splits"].get(r["split"], 0) + 1
        if r["split"] in ("train", "test"):
            key = f"{r['split']}/{Path(r['path']).parent.name}"
            cat["classes"][key] = cat["classes"].get(key, 0) + 1
        if not int(r["phone_aug"]) and not int(r["synthetic"]):
            s = per_source.setdefault(r["source"], {})
            s.setdefault(r["split"], {})
            s[r["split"]][r["unified_class"]] = s[r["split"]].get(r["unified_class"], 0) + 1
    for c in per_cat.values():
        c["splits"] = dict(sorted(c["splits"].items()))
        c["classes"] = dict(sorted(c["classes"].items()))
    synth = [r for r in written if int(r["synthetic"]) and not int(r["phone_aug"])]
    stats["categories"] = per_cat
    stats["per_source"] = {k: per_source[k] for k in sorted(per_source)}
    stats["synthetic"]["total"] = len(synth)
    stats["synthetic"]["per_class"] = dict(
        sorted(Counter(r["unified_class"] for r in synth).items())
    )
    stats["synthetic"]["categories_without_bases"] = sorted(
        stats["synthetic"]["categories_without_bases"]
    )
    stats["phone"]["images"] = sum(1 for r in written if int(r["phone_aug"]))
    real = [r for r in written if not int(r["synthetic"]) and not int(r["phone_aug"])]
    stats["totals"] = {
        "images": len(written),
        "masks": sum(1 for r in written if r["mask"]),
        "real": len(real),
        "real_good": sum(1 for r in real if int(r["label"]) == 0),
        "real_defect": sum(1 for r in real if int(r["label"]) == 1),
        "synthetic": len(synth),
        "phone": stats["phone"]["images"],
        "synth_base": sum(1 for r in rows if r["split"] == "synth_base"),
        "train": sum(1 for r in written if r["split"] == "train"),
        "test": sum(1 for r in written if r["split"] == "test"),
        "categories": len(per_cat),
    }
    stats["label_fallbacks"] = mapper.fallback_report()
    stats["label_mapping"] = mapper.mapping_report()


# ----------------------------------------------------------------------------- CLI


def parse_args(argv: list[str] | None = None) -> Config:
    p = argparse.ArgumentParser(
        prog="python -m training.fault.dataset.build", description=__doc__.split("\n\n")[0]
    )
    p.add_argument("--raw", type=Path, required=True, help="raw sources folder (or /kaggle/input)")
    p.add_argument("--out", type=Path, required=True, help="output dataset folder")
    p.add_argument(
        "--sources",
        default="default",
        help="default (every source except the opt-in ones), all, or a comma list of "
        f"{sorted(REGISTRY)}; missing sources are skipped unless named explicitly",
    )
    p.add_argument("--download", action="store_true", help="fetch missing sources into RAW/<id>/")
    p.add_argument("--synthetic-per-category", type=int, default=40)
    p.add_argument("--phone-copies", type=int, default=1)
    p.add_argument(
        "--no-phone-category", action="store_true", help="skip the <category>__phone categories"
    )
    p.add_argument("--seed", type=int, default=2026)
    p.add_argument("--max-side", type=int, default=1024, help="0 keeps the original size")
    p.add_argument(
        "--image-format",
        choices=("png", "jpg"),
        default="png",
        help="png keeps images lossless; jpg (quality 95) is about 5x smaller on disk",
    )
    p.add_argument(
        "--min-free-gb",
        type=float,
        default=2.0,
        help="disk to keep free; phone copies are cut to fit when space runs short",
    )
    p.add_argument("--limit-per-source", type=int, default=None)
    p.add_argument(
        "--hard-negative-cap",
        type=int,
        default=1500,
        help="at most N images per hard-negative (clean fabric) source; 0 = no cap",
    )
    p.add_argument(
        "--no-source-caps",
        action="store_true",
        help="ignore the per-source good/defect caps of the registry",
    )
    p.add_argument("--workers", type=int, default=min(4, os.cpu_count() or 1))
    p.add_argument("--test-fraction", type=float, default=0.3)
    p.add_argument("--min-good", type=int, default=8)
    p.add_argument("--synth-base-max", type=int, default=5)
    p.add_argument("--max-hamming", type=int, default=4)
    p.add_argument("--min-corr", type=float, default=0.90)
    p.add_argument(
        "--root", action="append", default=[], metavar="ID=PATH", help="explicit source root"
    )
    p.add_argument("--overwrite", action="store_true")
    p.add_argument("--quiet", action="store_true")
    a = p.parse_args(argv)
    roots = {}
    for spec in a.root:
        if "=" not in spec:
            p.error(f"--root wants ID=PATH, got {spec!r}")
        k, v = spec.split("=", 1)
        if k not in REGISTRY:
            p.error(f"--root: unknown source {k!r}")
        roots[k] = Path(v)
    return Config(
        raw=a.raw,
        out=a.out,
        sources=a.sources,
        download=a.download,
        synthetic_per_category=a.synthetic_per_category,
        phone_copies=a.phone_copies,
        phone_category=not a.no_phone_category,
        seed=a.seed,
        max_side=a.max_side,
        image_format=a.image_format,
        min_free_gb=a.min_free_gb,
        limit_per_source=a.limit_per_source,
        hard_negative_cap=max(0, a.hard_negative_cap),
        source_caps=not a.no_source_caps,
        workers=max(1, a.workers),
        test_fraction=a.test_fraction,
        min_good=a.min_good,
        synth_base_max=a.synth_base_max,
        max_hamming=a.max_hamming,
        min_corr=a.min_corr,
        roots=roots,
        overwrite=a.overwrite,
        quiet=a.quiet,
    )


def main(argv: list[str] | None = None) -> int:
    cfg = parse_args(argv)
    try:
        build(cfg)
    except (FileNotFoundError, FileExistsError, KeyError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
