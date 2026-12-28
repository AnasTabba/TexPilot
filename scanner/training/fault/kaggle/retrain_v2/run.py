"""TexPilot fault model v2 on Kaggle: build the combined fabric set, retrain, evaluate, export.

Stages (the notebook notebooks/retrain_kaggle.ipynb runs the same stages one cell each):
  1. setup     clone the public repo branch (no code upload), pip install the pinned timm
  2. build     python -m training.fault.dataset.build over the attached Kaggle datasets plus the
               HTTP sources the builder can download (internet on), into /kaggle/working/
  3. train     Dinomaly ViT-B unified (AMP, T4) on every train/good tile of the training sources
  4. evaluate  bench.run_benchmark per source and per category: real defects, synthetic defects
               (test/synth_*) and phone-capture categories (*__phone*) reported apart; FabricMemory
               at k = 1, 4, 16; held-out sources (factory, fabrid) are never trained on. Then the
               served view (export.served_map, the scanner's own tiling): every clean test photo
               of every fabric scored for false alarms at the exported default threshold, at the
               fabric's own calibrated threshold, and for the unfamiliar-fabric gate (map median
               > max_map_median: the scanner falls back to 'check by eye'); and every test photo
               of the eval-only fabrics (no train or calib photos, which bench cannot score) at
               the exported default threshold
  5. export    export.export_dinomaly -> /kaggle/working/model/fault-texpilot-v2/, then
               validate_model_dir
  6. report    report.md + metrics.json + the dataset's stats.json, manifest.csv, DATASET_CARD.md

Settings come from environment variables (the notebook's first cell sets them), then from BAKED
(the GitHub workflow writes it into the copy it pushes, because a kernel cannot read GitHub's
environment), then from the mode defaults: MODE (smoke or full), BRANCH, COMMIT, SOURCES, ITERS,
SYNTH_PER_CATEGORY, PHONE_COPIES, MAX_SIDE, LIMIT_PER_SOURCE, HOLDOUT_SOURCES, MEMORY_SHOTS,
BASELINE (auto, on or off: the current recipe retrained on WFDD only), MAX_TRAIN_TILES,
CLEAN_EVAL_MAX (clean test photos scored per fabric by the served path for the false-alarm and
'check by eye' view; smoke 40, full 0 = all),
BUDGET_HOURS, GPUS (1, or 2 for Dinomaly's DDP path on Kaggle's T4 x2: about half the training
time, but not yet measured on Kaggle), DOWNLOAD (default on in both modes: Mendeley, Hugging
Face and GitHub sources are fetched over HTTP; smoke fetches at most LIMIT_PER_SOURCE images per
Mendeley source and skips any file or archive over DOWNLOAD_MAX_MB), DOWNLOAD_MAX_MB (smoke 500,
full 0 = no limit), HARD_NEGATIVE_CAP (images per clean-fabric source; smoke 200, full 750).
SOURCES defaults to "default": every registry source except the opt-in ones. Local runs:
KAGGLE_INPUT, KAGGLE_WORKING and TEXPILOT_LOCAL_CODE (a scanner/ folder to use instead of a
clone), as in memory_fewshot.
"""

from __future__ import annotations

import contextlib
import dataclasses
import functools
import gc
import json
import os
import random
import re
import shutil
import subprocess
import sys
import time
import traceback
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

BAKED: dict = {}  # replaced by .github/workflows/kaggle-retrain.yml in the copy it pushes

INPUT = Path(os.environ.get("KAGGLE_INPUT", "/kaggle/input"))
WORK = Path(os.environ.get("KAGGLE_WORKING", "/kaggle/working"))
RAW = Path(os.environ.get("TEXPILOT_RAW", "/tmp/texpilot-raw"))  # writable, not kernel output
# Where the builder writes the image set. /kaggle/working holds about 20 GB, and the first full
# run filled it while writing phone copies, so on Kaggle the set is built under /tmp and only its
# tar (when it fits) goes to the output.
BUILD = Path(
    os.environ.get("TEXPILOT_BUILD", "/tmp" if str(WORK) == "/kaggle/working" else str(WORK))
)
REPO = "https://github.com/AnasTabba/TexPilot.git"
KERNEL_ID = str(BAKED.get("kernel") or "anastabba/texpilot-retrain-v2")
DATASET_DIR = "texpilot-fabric-v1"
MODEL_NAME = "fault-texpilot-v2"
TIMM = "timm==1.0.30"
SEED = 2026
GIB = 1024**3
#: Largest built set packed into the output (Kaggle keeps about 20 GB of /kaggle/working). The
#: 28 Dec set was 12.2 GiB, over the old 12 GiB, so no tar was kept and the next run could not
#: reuse it (reuse_build); the free-space check below still guards the disk.
KEEP_DATASET_BELOW = 16 * GIB
# Measured on a Kaggle T4 with AMP, batch 16 (kaggle/full_a2.py pilot): 1.232 s per iteration,
# 104 s per 1872 evaluation tiles. Rounded up for the estimates printed before each stage.
SECONDS_PER_ITER = 1.3
#: First guess at seconds per scored tile on a T4, before bench() measures the run's own rate.
#: The 21 Dec run (20261220-234835-full) estimated 396 min for two passes at 0.06 and its real
#: and synthetic views took 151 min, so the true rate was between about 0.023 and 0.046.
SECONDS_PER_EVAL_TILE = 0.04
#: Time kept back for export, the served view and the report after evaluation.
EXPORT_RESERVE = 20 * 60
#: Share of the time left after the build that training may use; evaluation (and the served
#: model scored on the same photos) gets the rest. The 21 Dec daily run trained 228 min and
#: evaluated 181 min on a 3.3 h budget because neither was bounded.
TRAIN_SHARE = 0.5
#: Fewest Dinomaly iterations worth exporting; a budget that buys fewer still trains this many.
MIN_FIT_ITERS = 2000
#: Share of the post-training evaluation time for the new model's own views; the served model
#: is scored on the same photos afterwards and gets about as much.
NEW_MODEL_EVAL_SHARE = 0.45
#: Per-category caps tried, in order, when an evaluation view is too big for the time left:
#: (test good photos, calib good photos); None keeps all. Defects always stay.
VIEW_CAPS = ((200, None), (100, None), (50, None), (25, None), (10, None), (10, 50), (10, 20))
#: The fault model the scanner serves (scanner/Makefile FAULT_V2_URL / FAULT_V2_SHA256; a test keeps
#: them equal). Each run scores it on the same real photos as the new model, so a switch can be
#: judged like for like.
SERVED_URL = (
    "https://github.com/AnasTabba/TexPilot/releases/download/retrain-v2-2026-12-16-full-2/"
    "fault-texpilot-v2-20261216-101238-full.tar.gz"
)
SERVED_SHA256 = "7b62b6f367e66ba241c494af967f666a9fad65ab79b958d71b7f4186175dd690"
SERVED_NAME = "served_v2"
CANDIDATE_NAME = "candidate"
SECONDS_PER_MEMORY_TILE = 0.05
MAX_SERVED_TILES = 6  # services/vision/fault.py MAX_TILES: the scanner scores at most 6 tiles
WEIGHT_SHA256 = "73182a088cf94833c94b1666d1c99e02fe87e2007bff57b564fb6206e25dba71"
# Measured in this repo (scanner/docs/results.md): the served model, Dinomaly ViT-B trained on all
# WFDD good images, on the original WFDD test split (444 photos) with a fixed 0.118 threshold.
REFERENCE = {
    "model": "fault-wfdd-v1 (served)",
    "dataset": "WFDD original test split, 444 photos",
    "macro_f1_two_class": 0.871,
    # The failure v2 is meant to fix: real phone uploads of clean, unfamiliar or patterned fabric
    # whose map median was over the gate, so the scanner fell back to 'check by eye'.
    "real_uploads_check_by_eye": {"photos": 125, "fallback": 121},
    "note": "pooled over photos, fixed threshold; v2 numbers use the rebuilt split and per-fabric "
    "calibration, so compare with the WFDD-only baseline below when it ran",
}

MODE_DEFAULTS = {
    "smoke": {
        "iters": 200,
        "synth_per_category": 3,
        "phone_copies": 1,
        "max_side": 1024,
        "image_format": "jpg",
        "limit_per_source": 200,
        "hard_negative_cap": 200,
        "download_max_mb": 500,
        "memory_shots": "1",
        "baseline": "off",
        "max_train_tiles": 4000,
        "budget_hours": 2.0,
        "clean_eval_max": 40,
    },
    "full": {
        "iters": 10000,
        "synth_per_category": 40,
        # first full run: 29,163 photos loaded as PNG plus 2 phone copies filled the 20 GB output
        # disk after 89 min. Every photo is kept; the set is JPEG under /tmp, 1 phone copy, and
        # the builder cuts phone images to fit the disk.
        "phone_copies": 1,
        "max_side": 1024,
        "image_format": "jpg",
        "limit_per_source": 0,
        "hard_negative_cap": 750,
        "download_max_mb": 0,
        "memory_shots": "1,4,16",
        "baseline": "auto",
        "max_train_tiles": 24000,
        # 3 random tiles of each photo (of ~8): the 24,000-tile cap then holds ~8,000 photos
        # instead of the 2,898 of 30,746 clean photos the 21 Dec run trained on
        "max_tiles_per_photo": 3,
        "budget_hours": 11.0,
        # the kernel's accelerator (NvidiaTeslaT4) is two T4s; DDP halves training, and a DDP
        # failure falls back to one GPU (fit_dinomaly)
        "gpus": 2,
        "clean_eval_max": 0,
    },
    # FabricMemory at k = 1, 4, 16 alone, no training: real photos of v2's weakest sources, 1,500
    # per source like the capped full run, so FabriD (held out) is the set that run scored v2 on.
    # About 1.5 GPU hours; the budget stops it at 2.5.
    "memory": {
        "iters": 0,
        "synth_per_category": 0,
        "phone_copies": 0,
        "max_side": 1024,
        "image_format": "jpg",
        "limit_per_source": 1500,
        "hard_negative_cap": 750,
        "download_max_mb": 0,
        "memory_shots": "1,4,16",
        "baseline": "off",
        "max_train_tiles": 0,
        "budget_hours": 2.5,
        "gpus": 1,
        "clean_eval_max": 0,
        "sources": "fabrid,aitex,fabricspot",
    },
    # Two exported models on the same real photos, no training: the served model (SERVED_URL)
    # and a candidate release (candidate_url + candidate_sha256), every photo like the daily run,
    # held-out sources included. About 2 GPU hours.
    "compare": {
        "iters": 0,
        "synth_per_category": 0,
        "phone_copies": 0,
        "max_side": 1024,
        "image_format": "jpg",
        "limit_per_source": 0,
        "hard_negative_cap": 2500,
        "download_max_mb": 0,
        "memory_shots": "",
        "baseline": "off",
        "max_train_tiles": 0,
        "budget_hours": 3.0,
        "gpus": 1,
        "clean_eval_max": 0,
    },
}


# ---- configuration ---------------------------------------------------------------------------


@dataclasses.dataclass
class Config:
    mode: str
    branch: str
    commit: str
    sources: str
    iters: int
    synth_per_category: int
    phone_copies: int
    max_side: int
    image_format: str
    limit_per_source: int
    hard_negative_cap: int
    source_caps: bool
    accept_changed_downloads: bool
    candidate_url: str
    candidate_sha256: str
    download_max_mb: int
    holdout_sources: list[str]
    memory_shots: list[int]
    baseline: str
    max_train_tiles: int
    max_tiles_per_photo: int
    budget_hours: float
    clean_eval_max: int
    gpus: int
    download: bool
    reuse_build: bool
    note: str


def load_config(env=None, baked=None) -> Config:
    """Environment first, then BAKED, then the defaults of the chosen mode."""
    env = os.environ if env is None else env
    baked = BAKED if baked is None else baked

    def get(key, default=None):
        value = env.get(key.upper())
        if value not in (None, ""):
            return value
        value = baked.get(key)
        return default if value in (None, "") else value

    mode = str(get("mode", "smoke")).lower()
    if mode not in MODE_DEFAULTS:
        raise ValueError(f"MODE must be smoke, full, memory or compare, got {mode!r}")
    d = MODE_DEFAULTS[mode]

    def ints(text):
        return [int(x) for x in str(text).replace(" ", "").split(",") if x]

    def words(text):
        return [x for x in str(text).replace(" ", "").lower().split(",") if x]

    baseline = str(get("baseline", d["baseline"])).lower()
    if baseline not in ("auto", "on", "off"):
        raise ValueError(f"BASELINE must be auto, on or off, got {baseline!r}")
    return Config(
        mode=mode,
        branch=str(get("branch", "main")),
        commit=str(get("commit", "")),
        sources=str(get("sources", d.get("sources", "default"))),
        iters=int(get("iters", d["iters"])),
        synth_per_category=int(get("synth_per_category", d["synth_per_category"])),
        phone_copies=int(get("phone_copies", d["phone_copies"])),
        max_side=int(get("max_side", d["max_side"])),
        image_format=str(get("image_format", d["image_format"])).lower(),
        limit_per_source=int(get("limit_per_source", d["limit_per_source"])),
        hard_negative_cap=int(get("hard_negative_cap", d["hard_negative_cap"])),
        # per-source good/defect caps (Source.good_cap/defect_cap); off keeps every photo
        source_caps=str(get("source_caps", "1")).lower() not in ("0", "false", "no"),
        # keep a pinned download that changed upstream when it is still a valid zip
        accept_changed_downloads=str(get("accept_changed_downloads", "0")).lower()
        in ("1", "true", "yes"),
        candidate_url=str(get("candidate_url", "")),
        candidate_sha256=str(get("candidate_sha256", "")).lower(),
        download_max_mb=int(get("download_max_mb", d["download_max_mb"])),
        holdout_sources=words(get("holdout_sources", "factory,fabrid")),
        memory_shots=ints(get("memory_shots", d["memory_shots"])),
        baseline=baseline,
        max_train_tiles=int(get("max_train_tiles", d["max_train_tiles"])),
        max_tiles_per_photo=int(get("max_tiles_per_photo", d.get("max_tiles_per_photo", 0))),
        budget_hours=float(get("budget_hours", d["budget_hours"])),
        clean_eval_max=int(get("clean_eval_max", d["clean_eval_max"])),
        gpus=int(get("gpus", d.get("gpus", 1))),
        download=str(get("download", "1")).lower() not in ("0", "false", "no"),
        # unpack an attached earlier run's set with the same build key instead of rebuilding
        reuse_build=str(get("reuse_build", "1")).lower() not in ("0", "false", "no"),
        note=str(get("note", "")),
    )


# ---- small helpers (no torch) ----------------------------------------------------------------


class Tee:
    """Copy stdout/stderr to the log; ``console`` is what kaggle/common.command writes to."""

    def __init__(self, console, log):
        self.console, self.log = console, log

    def write(self, text):
        self.console.write(text)
        self.log.write(text)
        self.flush()

    def flush(self):
        self.console.flush()
        self.log.flush()

    def isatty(self):
        return False


def source_of(category: str) -> str:
    """Categories are ``<source>__<fabric>`` (SPEC); the source is the part before ``__``."""
    return category.split("__", 1)[0]


def is_phone_category(category: str) -> bool:
    return "__phone" in category


def is_synthetic(sample) -> bool:
    return "/test/synth_" in Path(sample.path).as_posix()


def is_real(sample) -> bool:
    return not is_synthetic(sample)


def tag_sources(samples):
    """Give every Sample its source as ``dataset`` so bench rows can be grouped per source."""
    return [dataclasses.replace(s, dataset=source_of(s.category)) for s in samples]


def phone_base(path: str) -> str:
    """``abc_ph2.png`` -> ``abc``: the photo a phone-capture copy was made from."""
    stem = Path(path).stem
    head, sep, tail = stem.rpartition("_ph")
    return head if sep and tail.isdigit() else stem


def fix_phone_leak(samples):
    """data.py carves calib at random from train/good, phone copies included, so a copy of a
    training photo could set the threshold. Keep each photo and its copies in one split (the
    split of the original). Returns (samples, number moved)."""
    groups = defaultdict(list)
    for i, s in enumerate(samples):
        if s.split in ("train", "calib"):
            groups[(s.category, phone_base(s.path))].append(i)
    out, moved = list(samples), 0
    for members in groups.values():
        if len({samples[i].split for i in members}) < 2:
            continue
        original = [i for i in members if phone_base(samples[i].path) == Path(samples[i].path).stem]
        split = samples[original[0]].split if original else "train"
        for i in members:
            if out[i].split != split:
                out[i] = dataclasses.replace(out[i], split=split)
                moved += 1
    return out, moved


BUILD_KEY_FILE = "build_key.txt"


def build_key(args, code: Path | None, accept_changed: bool) -> str:
    """What decides the built set: the builder's arguments (paths left out), the sources that
    could be used, and the builder's own code. Equal keys build byte-for-byte the same set
    (the builder is seeded), so a set packed by an earlier run with this key can be reused."""
    import hashlib

    paths = {str(RAW), str(BUILD / DATASET_DIR)}
    parts = [str(a) for a in args if str(a) not in paths]
    h = hashlib.sha256(json.dumps({"args": parts, "accept_changed": accept_changed}).encode())
    root = (code / "training" / "fault" / "dataset") if code else None
    if root and root.is_dir():
        for f in sorted(root.rglob("*.py")):
            h.update(f.relative_to(root).as_posix().encode())
            h.update(f.read_bytes())
    return h.hexdigest()


def find_prebuilt(root: Path, key: str, depth: int = 4) -> Path | None:
    """A ``<DATASET_DIR>.tar`` under ``root`` (an attached notebook's output) whose
    ``<DATASET_DIR>.key`` beside it holds ``key``."""
    if not root.is_dir():
        return None
    found = []
    for level in range(depth + 1):
        found += sorted(root.glob("*/" * level + f"{DATASET_DIR}.tar"))
    for tar in found:
        side = tar.with_suffix(".key")
        if side.is_file() and side.read_text().strip() == key:
            return tar
    return None


@functools.cache
def tile_count(path: str) -> int:
    from PIL import Image

    from training.fault.tiles import tile_boxes

    with Image.open(path) as img:
        w, h = img.size
    return len(tile_boxes(h, w))


def compare_candidates(urls: str, shas: str) -> list[tuple[str, str, str]]:
    """(name, url, sha256) per candidate of MODE=compare: comma-separated, paired in order."""
    u = [x.strip() for x in str(urls).split(",") if x.strip()]
    h = [x.strip().lower() for x in str(shas).split(",") if x.strip()]
    if not u or len(u) != len(h) or not all(re.fullmatch(r"[0-9a-f]{64}", x) for x in h):
        raise ValueError("compare needs candidate_url and a 64-hex candidate_sha256 for each")
    names = [CANDIDATE_NAME] + [f"{CANDIDATE_NAME}_{i}" for i in range(2, len(u) + 1)]
    return list(zip(names, u, h, strict=True))


def tile_pick(n: int, k: int, key: str) -> list[int]:
    """Indices of the ``k`` tiles (of ``n``) a photo gives to training, seeded by ``key``; all of
    them when ``k`` is 0 or at least ``n``."""
    if k <= 0 or k >= n:
        return list(range(n))
    return sorted(random.Random(f"{SEED}-tiles-{key}").sample(range(n), k))


def train_tiles(samples, per_photo: int) -> list:
    """Training tiles of ``samples``, at most ``per_photo`` from each photo (tile_pick)."""
    from training.fault.bench import _tiles
    from training.fault.tiles import load_rgb

    out = []
    for s in samples:
        tiles = _tiles(load_rgb(s.path))[0]
        out += [tiles[i] for i in tile_pick(len(tiles), per_photo, s.path)]
    return out


def cap_train(train, max_tiles: int, counts: dict[str, int]):
    """Round-robin over categories in a seeded order until ``max_tiles`` training tiles, so every
    fabric keeps photos when the set is too big for host RAM (a 392 tile is 0.46 MB)."""
    if sum(counts[s.path] for s in train) <= max_tiles:
        return list(train)
    by_cat = defaultdict(list)
    for s in train:
        by_cat[s.category].append(s)
    for cat, items in by_cat.items():
        random.Random(f"{SEED}-{cat}").shuffle(items)
    keep, total = [], 0
    while any(by_cat.values()):
        for cat in sorted(by_cat):
            if by_cat[cat]:
                s = by_cat[cat].pop()
                if total + counts[s.path] > max_tiles:
                    by_cat[cat].clear()
                    continue
                keep.append(s)
                total += counts[s.path]
    return keep


def plan_iters(seconds: float, gpus: int, wanted: int) -> int:
    """Dinomaly iterations that fit ``seconds`` of training on ``gpus``: at most ``wanted``, at
    least MIN_FIT_ITERS (or ``wanted`` when that is smaller), in whole hundreds."""
    fits = int(max(0.0, seconds) * max(1, gpus) / SECONDS_PER_ITER) // 100 * 100
    return max(min(wanted, MIN_FIT_ITERS), min(wanted, fits))


def view_tiles(samples, counts) -> int:
    return sum(counts[s.path] for s in samples if s.split in ("calib", "test"))


def trim_view(samples, max_tiles: int, counts: dict[str, int], salt: str):
    """``samples`` (an eval_view) cut to at most ``max_tiles`` scored tiles: test good photos
    per category first, then calib good photos, by the caps in VIEW_CAPS; defects and train
    photos all stay. Returns (samples, cap) with cap None when nothing was cut, or (None, None)
    when even the smallest cap is too big."""
    if view_tiles(samples, counts) <= max_tiles:
        return list(samples), None
    fixed = [s for s in samples if not (s.label == 0 and s.split in ("test", "calib"))]
    good = {
        split: [s for s in samples if s.label == 0 and s.split == split]
        for split in ("test", "calib")
    }
    for test_cap, calib_cap in VIEW_CAPS:
        kept = list(fixed)
        kept += cap_per_category(good["test"], test_cap, f"{salt}-test")
        kept += cap_per_category(good["calib"], calib_cap or 0, f"{salt}-calib")
        if view_tiles(kept, counts) <= max_tiles:
            order = {id(s): i for i, s in enumerate(samples)}
            return sorted(kept, key=lambda s: order[id(s)]), (test_cap, calib_cap)
    return None, None


def eval_view(samples, keep_defect, trim_train=True):
    """Samples for one evaluation pass of an already fitted model: calib whole, test good plus the
    defects ``keep_defect`` accepts, train cut to one photo per category (bench needs a train
    sample to call a category valid; the frozen model ignores it). Categories with no kept defect
    are dropped, since F1 needs defects."""
    test_defects = defaultdict(int)
    for s in samples:
        if s.split == "test" and s.label == 1 and keep_defect(s):
            test_defects[s.category] += 1
    out, first_train = [], set()
    for s in samples:
        if test_defects[s.category] == 0:
            continue
        if s.split == "train":
            if trim_train and s.category in first_train:
                continue
            first_train.add(s.category)
        elif s.split == "test" and s.label == 1 and not keep_defect(s):
            continue
        out.append(s)
    return out


def few_shot(samples, k: int):
    """Keep k train photos per category (seeded, phone copies excluded); calib and test whole."""
    by_cat = defaultdict(list)
    for s in samples:
        if s.split == "train" and phone_base(s.path) == Path(s.path).stem:
            by_cat[s.category].append(s)
    keep = set()
    for cat, items in by_cat.items():
        rng = random.Random(f"{SEED}-{cat}-{k}")
        keep |= {s.path for s in rng.sample(items, min(k, len(items)))}
    return [s for s in samples if s.split != "train" or s.path in keep]


def photo_calibrated(rows: list[dict], point: str = "photo") -> list[dict]:
    """Bench rows re-read at one of their recorded operating points (empty if not recorded)."""
    out = []
    for r in rows:
        op = (r.get("operating_points") or {}).get(point)
        if op is None:
            return []
        out.append({**r, **op})
    return out


def two_class(row: dict) -> dict:
    """Confusion counts of one bench row (defect recall and false alarms per 1000 good)."""
    n_good, n_defect = row["n_good"], row["n_defect"]
    tp = round((row["recall"] or 0.0) * n_defect)
    fp = round((row["false_alarms_per_1000"] or 0.0) * n_good / 1000.0)
    return {"tp": tp, "fn": n_defect - tp, "fp": fp, "tn": n_good - fp}


def _f1(tp, fp, fn):
    d = 2 * tp + fp + fn
    return 2 * tp / d if d else None


def summarize(rows: list[dict]) -> dict:
    """Mean over categories of defect F1 / AUROC / false alarms (bench convention), plus the
    two-class macro F1 pooled over photos (the measure behind the served model's 0.871)."""

    def mean(key):
        vals = [r[key] for r in rows if r.get(key) is not None]
        return round(sum(vals) / len(vals), 4) if vals else None

    c = {"tp": 0, "fn": 0, "fp": 0, "tn": 0}
    for r in rows:
        for k, v in two_class(r).items():
            c[k] += v
    f_def, f_good = _f1(c["tp"], c["fp"], c["fn"]), _f1(c["tn"], c["fn"], c["fp"])
    pooled = None if f_def is None or f_good is None else round((f_def + f_good) / 2, 4)
    return {
        "categories": len(rows),
        "n_good": sum(r["n_good"] for r in rows),
        "n_defect": sum(r["n_defect"] for r in rows),
        "defect_f1": mean("f1"),
        "auroc": mean("auroc"),
        "pixel_auroc": mean("pixel_auroc"),
        "false_alarms_per_1000": mean("false_alarms_per_1000"),
        "macro_f1_two_class_pooled": pooled,
    }


def group_rows(rows: list[dict], holdout: list[str]) -> dict[str, list[dict]]:
    """all / per source / phone categories / held-out sources."""
    groups: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        cat = r["category"]
        groups["all"].append(r)
        groups[f"source:{source_of(cat)}"].append(r)
        groups["phone" if is_phone_category(cat) else "not_phone"].append(r)
        if source_of(cat) in holdout:
            groups["held_out"].append(r)
    return dict(groups)


def dir_size(path: Path) -> int:
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file() and not p.is_symlink())


def combine_views(real_rows: list[dict], synth_rows: list[dict]) -> list[dict]:
    """Per fabric, real and synthetic defects together. Both views score the same good photos
    with the same frozen model and calibrated threshold, so the defect counts add up and the
    false alarms are those of either view. AUROC and pixel scores cannot be pooled from rows."""
    real = {r["category"]: r for r in real_rows}
    synth = {r["category"]: r for r in synth_rows}
    out = []
    for cat in sorted(set(real) | set(synth)):
        rows = [r for r in (real.get(cat), synth.get(cat)) if r]
        base = rows[0]
        n_defect = sum(r["n_defect"] for r in rows)
        tp = sum(two_class(r)["tp"] for r in rows)
        fp = two_class(base)["fp"]
        out.append(
            {
                "category": cat,
                "n_good": base["n_good"],
                "n_defect": n_defect,
                "recall": tp / n_defect if n_defect else None,
                "false_alarms_per_1000": base["false_alarms_per_1000"],
                "f1": _f1(tp, fp, n_defect - tp) if n_defect else None,
                "auroc": None,
                "pixel_auroc": None,
            }
        )
    return out


# ---- served-path views: clean-fabric false alarms, 'check by eye', eval-only fabrics ----------


def source_kinds() -> dict[str, str]:
    """{source id: 'defect' or 'hard_negative'} from the registry ({} without it)."""
    try:
        from training.fault.dataset import sources as registry
    except ImportError:
        return {}
    return {s.id: s.kind for s in registry.REGISTRY.values()}


def cap_per_category(samples, limit: int, salt: str):
    """At most ``limit`` samples per (category, label), seeded; 0 keeps all."""
    if limit <= 0:
        return list(samples)
    by_key = defaultdict(list)
    for s in samples:
        by_key[(s.category, s.label)].append(s)
    out = []
    for key in sorted(by_key):
        items = sorted(by_key[key], key=lambda s: s.path)
        random.Random(f"{SEED}-{salt}-{key[0]}-{key[1]}").shuffle(items)
        out += items[:limit]
    return out


def served_records(score_tiles, samples, relative_z: float) -> list[dict]:
    """Score each sample's whole photo exactly as the scanner does (export.served_map: scaled to
    at most MAX_TILES tiles, stitched by per-pixel max). Per photo: the scan score (map max, so
    the largest tile maximum), the map median (what the unfamiliar-fabric gate reads) and the
    verdict of the scanner's self-relative rule, used when the gate fires."""
    import numpy as np

    from training.fault.export import served_map
    from training.fault.tiles import load_rgb

    out = []
    for s in samples:
        amap = served_map(score_tiles, load_rgb(s.path))
        med = float(np.median(amap))
        mad = float(np.median(np.abs(amap - med)))
        score = float(amap.max())
        out.append(
            {
                "path": s.path,
                "category": s.category,
                "label": int(s.label),
                "synthetic": is_synthetic(s),
                "score": round(score, 6),
                "median": round(med, 6),
                "self_relative_fault": bool(score > med + relative_z * 1.4826 * mad),
            }
        )
    return out


def served_fault(rec: dict, threshold: float, gate: float | None) -> bool:
    """FaultDetector.detect's verdict: over the gate, the self-relative rule; else the threshold."""
    if gate is not None and rec["median"] > gate:
        return rec["self_relative_fault"]
    return rec["score"] > threshold


def _rate(k: int, n: int) -> float | None:
    return round(k / n, 4) if n else None


def _group_key(g: str) -> tuple:
    order = ("all", "kind:", "held_out", "unseen_fabric", "not_phone", "phone", "source:")
    return (next(i for i, p in enumerate(order) if g.startswith(p)), g)


def clean_view(
    records: list[dict],
    thresholds: dict,
    gate: float | None,
    holdout: list[str],
    trained: set[str],
    kinds: dict[str, str],
) -> dict[str, dict]:
    """False alarms on clean photos (label 0), per group: at the default threshold, at the
    fabric's own calibrated threshold (photos whose fabric has calib photos), the 'check by eye'
    fallback (map median over ``gate``) and the scanner's actual verdict (threshold, or the
    self-relative rule after a fallback). Groups: all, kind:<source kind>, held_out (sources never
    trained on), unseen_fabric (any fabric not trained on), phone / not_phone, source:<id>."""
    default = thresholds["default"]
    acc: dict[str, dict] = defaultdict(lambda: defaultdict(int))
    for r in records:
        if r["label"] != 0:
            continue
        cat = r["category"]
        src = source_of(cat)
        own = thresholds.get(cat) if cat != "default" else None
        groups = ["all", f"kind:{kinds.get(src, 'unknown')}", f"source:{src}"]
        groups.append("phone" if is_phone_category(cat) else "not_phone")
        if src in holdout:
            groups.append("held_out")
        if cat not in trained:
            groups.append("unseen_fabric")
        for g in groups:
            a = acc[g]
            a["photos"] += 1
            a["fa_default"] += r["score"] > default
            if own is not None:
                a["with_own"] += 1
                a["fa_own"] += r["score"] > own
            a["check_by_eye"] += gate is not None and r["median"] > gate
            a["fa_served"] += served_fault(r, default, gate)
    out = {}
    for g in sorted(acc, key=_group_key):
        a, n = acc[g], acc[g]["photos"]
        out[g] = {
            "photos": n,
            "false_alarms_default": a["fa_default"],
            "false_alarm_rate_default": _rate(a["fa_default"], n),
            "photos_with_own_threshold": a["with_own"],
            "false_alarm_rate_own_threshold": _rate(a["fa_own"], a["with_own"]),
            "check_by_eye": a["check_by_eye"],
            "check_by_eye_rate": _rate(a["check_by_eye"], n),
            "served_false_alarm_rate": _rate(a["fa_served"], n),
        }
    return out


def eval_only_rows(records: list[dict], threshold: float, gate: float | None, method: str):
    """bench-style rows for fabrics bench cannot score (no train or calib photos): image level,
    a defect is detected when the photo's map max (its largest tile maximum) is over the exported
    default ``threshold``. Also the scanner's own verdict (with the gate) and the fallback rate."""
    import numpy as np

    from training.fault.metrics import image_metrics, operating_point

    by_cat = defaultdict(list)
    for r in records:
        by_cat[r["category"]].append(r)
    rows = []
    for cat in sorted(by_cat):
        rs = by_cat[cat]
        y = np.array([r["label"] for r in rs])
        s = np.array([r["score"] for r in rs])
        im = image_metrics(y, s)
        op = operating_point(y, s, threshold)
        served = np.array([served_fault(r, threshold, gate) for r in rs])
        good, bad = y == 0, y == 1
        rows.append(
            {
                "dataset": source_of(cat),
                "category": cat,
                "method": method,
                "mode": "eval_only_default_threshold",
                "perturbation": None,
                "auroc": im["auroc"],
                "ap": im["ap"],
                "pixel_auroc": None,
                "pixel_ap": None,
                "aupro": None,
                **{k: op[k] for k in ("f1", "recall", "precision", "false_alarms_per_1000")},
                "fa_ci95": op["fa_ci95"],
                "n_good": op["n_good"],
                "n_defect": op["n_defect"],
                "threshold": threshold,
                "check_by_eye_rate": _rate(sum(r["median"] > gate for r in rs), len(rs))
                if gate is not None
                else None,
                "served_recall": _rate(int(served[bad].sum()), int(bad.sum())),
                "served_false_alarms_per_1000": round(1000 * float(served[good].mean()), 1)
                if good.any()
                else None,
            }
        )
    return rows


# ---- the pipeline ----------------------------------------------------------------------------


class Pipeline:
    def __init__(self, cfg: Config | None = None):
        self.cfg = cfg or load_config()
        self.started = time.time()
        self.deadline = self.started + self.cfg.budget_hours * 3600
        start = datetime.now(timezone.utc)
        self.run_id = f"{start:%Y%m%d-%H%M%S}-{self.cfg.mode}"
        self.code: Path | None = None
        self.out = BUILD / DATASET_DIR
        self.model_dir = WORK / "model" / MODEL_NAME
        self.samples: list = []
        self.rows: dict[str, list[dict]] = {}
        self.model = None
        self.dinomaly_repo: Path | None = None
        self._calib: dict[str, dict] = {}  # model name -> export.calibration_scores, per fabric
        self.eval_rate = SECONDS_PER_EVAL_TILE  # seconds per scored tile, measured by bench()
        self.eval_views: dict[str, list] = {}  # the (trimmed) views the new model was scored on
        self.trimmed: set[str] = set()  # eval tags scored on fewer clean photos (fit_view)
        self.build_key = ""
        self.metrics: dict = {
            "run_id": self.run_id,
            "kernel": KERNEL_ID,
            "started_utc": start.isoformat(timespec="seconds"),
            "config": dataclasses.asdict(self.cfg),
            "reference": REFERENCE,
            "stages": {},
            "results": {},
            "skipped": [],
            "errors": [],
        }
        self._log = None

    # -- bookkeeping ---------------------------------------------------------------------------
    def remaining(self) -> float:
        return self.deadline - time.time()

    def result(self, line: dict) -> None:
        print("RESULT", json.dumps(line), flush=True)

    def skip(self, what: str, why: str) -> None:
        print(f"SKIP {what}: {why}", flush=True)
        self.metrics["skipped"].append({"what": what, "why": why})

    def save_progress(self) -> None:
        WORK.mkdir(parents=True, exist_ok=True)
        self.metrics["elapsed_minutes"] = round((time.time() - self.started) / 60, 1)
        (WORK / "metrics.json").write_text(json.dumps(self.metrics, indent=2, default=str) + "\n")

    @contextlib.contextmanager
    def stage(self, name: str):
        WORK.mkdir(parents=True, exist_ok=True)
        console_out, console_err = sys.stdout, sys.stderr
        own = self._log is None
        if own:
            self._log = (WORK / "log.txt").open("a", buffering=1)
            sys.stdout, sys.stderr = Tee(console_out, self._log), Tee(console_err, self._log)
        t0 = time.time()
        print(f"\n=== {name} ({datetime.now(timezone.utc):%H:%M:%S} UTC) ===", flush=True)
        entry = {"status": "running"}
        self.metrics["stages"][name] = entry
        try:
            yield
            entry["status"] = "ok"
        except Exception as exc:
            entry["status"] = "error"
            entry["error"] = f"{type(exc).__name__}: {exc}"
            self.metrics["errors"].append({"stage": name, "traceback": traceback.format_exc()})
            print(f"STAGE_ERROR {name}: {entry['error']}", flush=True)
            raise
        finally:
            entry["minutes"] = round((time.time() - t0) / 60, 2)
            self.save_progress()
            if own:
                sys.stdout, sys.stderr = console_out, console_err
                self._log.close()
                self._log = None

    def run(self, *args, cwd=None) -> None:
        """Run a command, streaming its output through print (so the log keeps it)."""
        print("$", " ".join(str(a) for a in args), flush=True)
        proc = subprocess.Popen(
            [str(a) for a in args],
            cwd=cwd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )
        assert proc.stdout is not None
        for line in proc.stdout:
            print(line, end="", flush=True)
        if proc.wait():
            raise RuntimeError(f"command failed ({proc.returncode}): {args[:4]}")

    # -- 1. setup ------------------------------------------------------------------------------
    def setup(self) -> None:
        with self.stage("setup"):
            cfg = self.cfg
            if local := os.environ.get("TEXPILOT_LOCAL_CODE"):
                scanner = Path(local).resolve()
            else:
                repo = WORK / "code"
                if not repo.exists():
                    self.run("git", "clone", "-q", "--depth", "1", "-b", cfg.branch, REPO, repo)
                    if cfg.commit:
                        self.run(
                            "git", "-C", repo, "fetch", "-q", "--depth", "1", "origin", cfg.commit
                        )
                        self.run("git", "-C", repo, "checkout", "-q", cfg.commit)
                scanner = repo / "scanner"
                self.run(sys.executable, "-m", "pip", "install", "-q", TIMM)
            if str(scanner) not in sys.path:
                sys.path.insert(0, str(scanner))
            self.code = scanner
            head = subprocess.run(
                ["git", "rev-parse", "HEAD"], cwd=scanner, capture_output=True, text=True
            )
            self.metrics["code"] = {
                "repo": REPO,
                "branch": cfg.branch,
                "commit": head.stdout.strip() if head.returncode == 0 else None,
                "local": bool(os.environ.get("TEXPILOT_LOCAL_CODE")),
            }
            print("RUN_ID", self.run_id, flush=True)
            print("config:", json.dumps(dataclasses.asdict(cfg)), flush=True)
            print("code:", json.dumps(self.metrics["code"]), flush=True)
            with contextlib.suppress(ImportError):
                import torch

                gpu = torch.cuda.get_device_name(0) if torch.cuda.is_available() else None
                self.metrics["gpu"] = gpu
                print("torch", torch.__version__, "gpu", gpu, flush=True)

    # -- 2. build ------------------------------------------------------------------------------
    def link_inputs(self) -> dict[str, str]:
        """Link each attached Kaggle dataset into RAW/<source id> for the builder (the inputs are
        read-only; downloads go to RAW too)."""
        RAW.mkdir(parents=True, exist_ok=True)
        mounts = {}
        if INPUT.is_dir():
            for top in sorted(INPUT.iterdir()):
                if top.name == "datasets" and top.is_dir():  # newer layout: datasets/<owner>/<slug>
                    for owner in sorted(p for p in top.iterdir() if p.is_dir()):
                        mounts.update({p.name: p for p in owner.iterdir() if p.is_dir()})
                elif top.is_dir():
                    mounts[top.name] = top
        slugs = {}
        try:
            from training.fault.dataset import sources as registry

            slugs = registry_slugs(registry)
        except ImportError as exc:
            print("WARNING: no source registry:", exc, flush=True)
        linked = {}
        for name, path in mounts.items():
            source = slugs.get(name)
            if "texpilot-factory" in name:  # the team's own photos (PHOTO_CAPTURE_GUIDE.md)
                source, path = "factory", factory_root(path)
            target = RAW / (source or name)
            if not target.exists():
                target.symlink_to(path, target_is_directory=True)
            linked[target.name] = str(path)
        print("inputs linked into", RAW, json.dumps(linked, indent=1), flush=True)
        return linked

    def plan_sources(self) -> list[str]:
        """Sources the build can use: found under RAW, or (with DOWNLOAD) fetched over HTTP now.
        A source that is neither, or whose download fails, is skipped with a note instead of
        stopping the run (the builder itself stops on a missing source)."""
        from training.fault.dataset import sources as registry

        cfg = self.cfg
        max_bytes = cfg.download_max_mb * 1024**2 if cfg.download_max_mb > 0 else None
        # Only smoke caps downloads by count; the full run downloads everything and the builder's
        # stratified --limit-per-source picks the subset, so a cut download can't skew labels.
        smoke_cap = cfg.mode == "smoke" and cfg.limit_per_source > 0
        max_images = cfg.limit_per_source if smoke_cap else None
        keep = []
        for src in registry.resolve(cfg.sources):
            root = src.find_root(RAW)
            if root is None and cfg.download and (src.downloads or src.mendeley):
                try:
                    registry.download_source(
                        src,
                        RAW,
                        log=lambda m: print(m, flush=True),
                        max_bytes=max_bytes,
                        max_images=max_images,
                    )
                    root = src.find_root(RAW)
                except registry.TooLarge as exc:  # smoke: archive over DOWNLOAD_MAX_MB
                    self.skip(f"source {src.id}", f"not downloaded in {cfg.mode} mode: {exc}")
                    continue
                except Exception as exc:  # network, moved file, bad archive: skip this source
                    self.skip(f"source {src.id}", f"download failed: {exc}")
                    continue
            if root is None:
                where = f"attach Kaggle dataset {src.kaggle_slug}" if src.kaggle_slug else ""
                where = where or ("upload texpilot-factory" if src.id == "factory" else "")
                self.skip(
                    f"source {src.id}", f"not found under {RAW}" + (f"; {where}" if where else "")
                )
                continue
            print(f"source {src.id}: {root}", flush=True)
            keep.append(src.id)
        if not keep:
            raise RuntimeError(f"no usable source for SOURCES={self.cfg.sources!r}")
        return keep

    def build(self) -> None:
        with self.stage("build"):
            cfg = self.cfg
            self.metrics["inputs"] = self.link_inputs()
            sources = self.plan_sources()
            self.metrics["sources_used"] = sources
            args = [
                sys.executable, "-m", "training.fault.dataset.build",
                "--raw", RAW, "--out", self.out, "--sources", ",".join(sources),
                "--synthetic-per-category", cfg.synth_per_category,
                "--phone-copies", cfg.phone_copies, "--seed", SEED, "--max-side", cfg.max_side,
                "--image-format", cfg.image_format,
                "--overwrite",
            ]  # fmt: skip
            if cfg.limit_per_source:
                args += ["--limit-per-source", cfg.limit_per_source]
            args += ["--hard-negative-cap", cfg.hard_negative_cap]
            if not cfg.source_caps:
                args.append("--no-source-caps")
            if cfg.accept_changed_downloads:
                # sources.ACCEPT_CHANGED_ENV; the build subprocess inherits it
                os.environ["TEXPILOT_ACCEPT_CHANGED_DOWNLOADS"] = "1"
            free = {str(p): round(shutil.disk_usage(p).free / GIB, 1) for p in (BUILD, WORK)}
            self.metrics["disk_free_gb_before_build"] = free
            print("disk free (GB) before build:", free, flush=True)
            t0 = time.time()
            self.build_key = build_key(args, self.code, cfg.accept_changed_downloads)
            reused = self.reuse_build(self.build_key)
            if not reused:
                self.run(*args, cwd=self.code)
                (self.out / BUILD_KEY_FILE).write_text(self.build_key + "\n")
            # Later stages read only the built set; drop downloads (inputs are only symlinks).
            shutil.rmtree(RAW, ignore_errors=True)
            stats_file = self.out / "stats.json"
            if not stats_file.is_file():
                raise RuntimeError(f"builder wrote no {stats_file}")
            self.metrics["dataset"] = {
                "stats": json.loads(stats_file.read_text()),
                "build_minutes": round((time.time() - t0) / 60, 1),
                "bytes": dir_size(self.out),
                "build_key": self.build_key,
                "reused_from": reused,
            }
            self.load_samples()

    def reuse_build(self, key: str) -> str | None:
        """Unpack an earlier run's packed set with the same build key, found among the attached
        notebook outputs (kernel_sources in kaggle-run.json), instead of rebuilding it (46 of
        the 55 build minutes on 21 Dec). Returns where it came from, or None to build."""
        if not self.cfg.reuse_build:
            return None
        tar = find_prebuilt(INPUT, key)
        if tar is None:
            print("no earlier built set with this build key attached; building", flush=True)
            return None
        import tarfile

        print("reusing the built set", tar, flush=True)
        shutil.rmtree(self.out, ignore_errors=True)
        self.out.parent.mkdir(parents=True, exist_ok=True)
        with tarfile.open(tar) as archive:
            members = [
                m
                for m in archive.getmembers()
                if (m.isfile() or m.isdir())
                and (m.name == DATASET_DIR or m.name.startswith(DATASET_DIR + "/"))
                and ".." not in Path(m.name).parts
            ]
            safe = {"filter": "data"} if hasattr(tarfile, "data_filter") else {}  # Python 3.12+
            archive.extractall(self.out.parent, members=members, **safe)
        packed = self.out / BUILD_KEY_FILE
        if not packed.is_file() or packed.read_text().strip() != key:
            self.skip("reuse of the built set", f"{tar} holds another build key; rebuilding")
            shutil.rmtree(self.out, ignore_errors=True)
            return None
        return str(tar)

    def load_samples(self) -> None:
        from training.fault.data import index_mvtec_layout

        samples = tag_sources(index_mvtec_layout(self.out, "texpilot"))
        samples, moved = fix_phone_leak(samples)
        self.samples = samples
        cats = sorted({s.category for s in samples})
        info = {
            "categories": len(cats),
            "sources": sorted({source_of(c) for c in cats}),
            "train": sum(s.split == "train" for s in samples),
            "calib": sum(s.split == "calib" for s in samples),
            "test_good": sum(s.split == "test" and s.label == 0 for s in samples),
            "test_real_defects": sum(s.label == 1 and not is_synthetic(s) for s in samples),
            "test_synthetic_defects": sum(s.label == 1 and is_synthetic(s) for s in samples),
            "phone_copies_moved_to_original_split": moved,
        }
        self.metrics.setdefault("dataset", {})["indexed"] = info
        self.result({"stage": "dataset", **info})

    # -- 3. train ------------------------------------------------------------------------------
    def training_samples(self):
        held = set(self.cfg.holdout_sources)
        return [s for s in self.samples if s.split == "train" and source_of(s.category) not in held]

    def prepare_dinomaly(self) -> Path:
        from training.fault.kaggle.full_a2 import PIN, digest

        repo = WORK / "repos" / "Dinomaly"
        if not repo.exists():
            repo.parent.mkdir(parents=True, exist_ok=True)
            self.run("git", "clone", "-q", "https://github.com/guojiajeremy/Dinomaly", repo)
            self.run("git", "-C", repo, "checkout", "-q", PIN)
        for module, package in (("skimage", "scikit-image"), ("tabulate", "tabulate")):
            try:
                __import__(module)
            except ModuleNotFoundError:
                self.run(sys.executable, "-m", "pip", "install", "-q", package)
        weight = repo / "backbones/weights/dinov2_vitb14_reg4_pretrain.pth"
        if not weight.is_file():
            self.download_encoder(weight)
        if digest(weight) != WEIGHT_SHA256:
            raise RuntimeError("DINOv2 ViT-B/14 reg4 weight digest mismatch")
        self.dinomaly_repo = repo
        return repo

    def download_encoder(self, dest: Path) -> None:
        """kaggle/common.download_weights without its console redirect (a notebook's stdout has
        no file descriptor): curl, and on a certificate-date error (curl 60) retry under faketime
        at 2026-11-10 as common.py does."""
        url = f"https://dl.fbaipublicfiles.com/dinov2/dinov2_vitb14/{dest.name}"
        dest.parent.mkdir(parents=True, exist_ok=True)
        args = ["curl", "-fsSL", "-o", str(dest), url]
        result = subprocess.run(args, capture_output=True, text=True)
        if result.returncode == 60:
            print(result.stderr, "certificate check failed; retrying under faketime", flush=True)
            self.run("apt-get", "install", "-y", "-qq", "faketime")
            self.run("faketime", "2026-11-10 12:00:00", *args)
        elif result.returncode:
            raise RuntimeError(
                f"encoder download failed (curl {result.returncode}): {result.stderr}"
            )
        print("WEIGHT", dest.name, dest.stat().st_size, flush=True)

    def fit_dinomaly(self, train, name: str):
        """Fit Dinomaly unified on ``train`` samples; returns the fitted method."""
        import torch

        from training.fault.methods.dinomaly import Dinomaly

        repo = self.dinomaly_repo or self.prepare_dinomaly()
        per_photo = self.cfg.max_tiles_per_photo
        counts = {s.path: len(tile_pick(tile_count(s.path), per_photo, s.path)) for s in train}
        kept = cap_train(train, self.cfg.max_train_tiles, counts)
        n_tiles = sum(counts[s.path] for s in kept)
        gpus = self.cfg.gpus
        train_seconds = (self.remaining() - EXPORT_RESERVE) * TRAIN_SHARE
        iters = plan_iters(train_seconds, gpus, self.cfg.iters)
        if iters < self.cfg.iters:
            self.skip(
                "full training length",
                f"{iters} of {self.cfg.iters} iterations fit {train_seconds / 60:.0f} min on "
                f"{gpus} GPU(s)",
            )
        info = {
            "model": name,
            "train_photos": len(train),
            "train_photos_used": len(kept),
            "train_tiles": n_tiles,
            "max_tiles_per_photo": per_photo,
            "categories": len({s.category for s in kept}),
            "iters": iters,
            "iters_wanted": self.cfg.iters,
            "estimated_fit_minutes": round(iters * SECONDS_PER_ITER / max(1, gpus) / 60, 1),
        }
        if len(kept) < len(train):
            print(
                f"train capped at {self.cfg.max_train_tiles} tiles: {len(kept)} of {len(train)} "
                "photos, round-robin over fabrics",
                flush=True,
            )
        print("TRAIN_PLAN", json.dumps(info), flush=True)
        t0 = time.time()
        tiles = train_tiles(kept, per_photo)
        if gpus == 2 and torch.cuda.device_count() < 2:
            self.skip("two-GPU training", "fewer than two CUDA devices; training on one")
            gpus = 1
        info["gpus"] = gpus
        model = Dinomaly(
            str(repo), backbone="dinov2reg_vit_base_14", iters=iters, amp=True, gpus=gpus
        )
        if torch.cuda.is_available():
            torch.cuda.reset_peak_memory_stats()
        if gpus == 2:
            # DDP copies every tile into a memmap (~11 GB at 24k tiles) under tempfile's dir:
            # use whichever of /tmp and the output disk has more room, then clean it up
            import tempfile

            roots = [Path(tempfile.gettempdir()), WORK]
            tempfile.tempdir = str(max(roots, key=lambda p: shutil.disk_usage(p).free))
            print("DDP scratch dir:", tempfile.tempdir, flush=True)
        try:
            model.fit(tiles)
        except Exception as e:  # noqa: BLE001 - two-GPU DDP is new on Kaggle; one GPU still works
            if gpus == 1:
                raise
            # one GPU is half the speed and the failed attempt already spent time: retrain only
            # as long as the training share still left allows (the 21 Dec run retrained the full
            # 10,000 iterations here, 228 min on a 3.3 h budget)
            left = train_seconds - (time.time() - t0)
            iters = plan_iters(left, 1, iters)
            self.skip(
                "two-GPU training",
                f"{type(e).__name__}: {e}; retrained on one GPU for {iters} iterations",
            )
            info.update(gpus=1, iters=iters)
            free_gpu()
            model = Dinomaly(
                str(repo), backbone="dinov2reg_vit_base_14", iters=iters, amp=True, gpus=1
            )
            model.fit(tiles)
        del tiles
        gc.collect()
        info["fit_minutes"] = round((time.time() - t0) / 60, 1)
        info["training_provenance"] = getattr(model, "training_provenance", {})
        if torch.cuda.is_available():
            info["gpu_peak_gib"] = round(torch.cuda.max_memory_allocated() / GIB, 2)
        info["train_categories"] = sorted({s.category for s in kept})
        self.metrics.setdefault("training", {})[name] = info
        self.result({k: v for k, v in info.items() if k != "train_categories"})
        return model

    def train(self) -> None:
        with self.stage("train"):
            if self.model is not None:
                return
            if not self.samples:
                self.load_samples()
            train = self.training_samples()
            if not train:
                raise RuntimeError("no train/good photos outside the held-out sources")
            self.model = self.fit_dinomaly(train, MODEL_NAME)
            weights = WORK / "tmp" / "weights.pt"  # kept at once: an eval crash keeps the model
            weights.parent.mkdir(parents=True, exist_ok=True)
            self.model.save(weights)
            print("WEIGHTS_KEPT", weights, weights.stat().st_size, flush=True)

    # -- 4. evaluate ---------------------------------------------------------------------------
    def bench(self, method, samples, tag: str, mode: str) -> list[dict]:
        from training.fault.bench import run_benchmark

        if not samples:
            self.skip(tag, "no category with defects of this kind")
            return []
        out = WORK / "results" / f"{tag}.json"
        t0 = time.time()
        rows = run_benchmark(method, samples, out, mode=mode)["rows"]
        seconds = time.time() - t0
        minutes = round(seconds / 60, 1)
        tiles = self.eval_tiles(samples)
        if tiles >= 500 and mode == "unified":  # the next views' estimates use the measured rate
            self.eval_rate = seconds / tiles
        groups = group_rows(rows, self.cfg.holdout_sources)
        block = {"minutes": minutes, "groups": {g: summarize(r) for g, r in groups.items()}}
        self.metrics["results"][tag] = block
        self.rows[tag] = rows
        for g, summary in block["groups"].items():
            self.result({"eval": tag, "group": g, **summary})
        # The same scores judged at a threshold set on calib good *photos* rather than tiles:
        # the unit a photo is decided by, so its false alarms should sit near FAR.
        # ...and by the mean of the photo's hottest 1% (AnomalyDINO's image score), calibrated
        # the same way; that block carries its own AUROC.
        for point, suffix in (("photo", "photo_calibrated"), ("photo_top", "top1pct")):
            alt = photo_calibrated(rows, point)
            if alt:
                self.metrics["results"][f"{tag}__{suffix}"] = {
                    "minutes": 0.0,
                    "groups": {
                        g: summarize(r)
                        for g, r in group_rows(alt, self.cfg.holdout_sources).items()
                    },
                }
        self.save_progress()
        return rows

    def eval_tiles(self, samples) -> int:
        return sum(tile_count(s.path) for s in samples if s.split in ("calib", "test"))

    def fit_view(self, view, seconds: float, tag: str):
        """``view`` trimmed to what ``seconds`` of scoring buys at the measured rate (trim_view),
        with a note of what was cut; None when not even the smallest cap fits."""
        if not view:
            return view
        counts = {s.path: tile_count(s.path) for s in view}
        max_tiles = int(max(0.0, seconds) / max(self.eval_rate, 1e-6))
        kept, cap = trim_view(view, max_tiles, counts, tag)
        need = view_tiles(view, counts) * self.eval_rate / 60
        if kept is None:
            self.skip(tag, f"needs ~{need:.0f} min, {seconds / 60:.0f} min allowed")
        elif cap is not None:
            self.trimmed.add(tag)
            self.skip(
                f"{tag} (part)",
                f"~{need:.0f} min for every photo, {seconds / 60:.0f} min allowed; at most "
                f"{cap[0]} test and {cap[1] or 'all'} calib good photos per fabric",
            )
        return kept

    def evaluate_dinomaly(self, model, samples, name: str) -> None:
        """Real defects on trained fabrics, then held-out fabrics, then synthetic defects, each
        trimmed to the time left: the new model's views share NEW_MODEL_EVAL_SHARE of it, so the
        served model can be scored on the same photos afterwards."""
        frozen = Frozen(model)
        trained = {s.category for s in self.training_samples()}
        seen = [s for s in samples if s.category in trained]
        unseen = [s for s in samples if s.category not in trained]
        views = [("real", eval_view(seen, is_real), 0.6)]
        if unseen:  # fabric the model never saw (held-out sources): the scanner's real situation
            views.append(("held_out_real", eval_view(unseen, is_real), 0.6))
        views.append(("synthetic", eval_view(seen, is_synthetic), 1.0))
        # the export calibration scores every calib good photo the scanner's way next: keep it
        calib = sum(1 for s in self.samples if s.split == "calib" and s.label == 0)
        export_calib = calib * MAX_SERVED_TILES * self.eval_rate
        allowed = max(0.0, self.remaining() - EXPORT_RESERVE - export_calib) * NEW_MODEL_EVAL_SHARE
        t0 = time.time()
        for view_name, view, share in views:
            tag = f"{name}__{view_name}"
            if not view:
                self.skip(tag, "no category with defects of this kind")
                continue
            view = self.fit_view(view, (allowed - (time.time() - t0)) * share, tag)
            if view is None:
                continue
            self.eval_views[view_name] = view
            self.bench(frozen, view, tag, "unified")

    def evaluate(self) -> None:
        with self.stage("evaluate"):
            if self.model is None:
                raise RuntimeError("train() first")
            est = self.eval_tiles(self.samples) * self.eval_rate * 2 / 60
            print(
                f"evaluation of every photo would take ~{est:.0f} min; "
                f"{self.remaining() / 60:.0f} min left",
                flush=True,
            )
            self.evaluate_dinomaly(self.model, self.samples, "dinomaly_v2")
            real, synth = (self.rows.get(f"dinomaly_v2__{v}", []) for v in ("real", "synthetic"))
            cut = {"dinomaly_v2__real", "dinomaly_v2__synthetic"} & self.trimmed
            if cut:  # the two views no longer share their clean photos, so they cannot pool
                self.skip("dinomaly_v2__real_plus_synthetic", "real or synthetic view was cut")
            elif real and synth:
                both = combine_views(real, synth)
                self.metrics["results"]["dinomaly_v2__real_plus_synthetic"] = {
                    "note": "real and synthetic defects together; AUROC cannot be pooled",
                    "groups": {
                        g: summarize(r)
                        for g, r in group_rows(both, self.cfg.holdout_sources).items()
                    },
                }
            trained = sorted({s.category for s in self.training_samples()})
            calibrated = sorted({s.category for s in self.samples if s.split == "calib"})
            self.evaluate_served(self.model, "dinomaly_v2", trained, calibrated, set(trained))

    def calib_scores(self, model, name: str, categories) -> dict:
        """export.calibration_scores of ``model`` on the calib good photos of ``categories``,
        cached per model name: export() and the served views score each photo once."""
        cache = self._calib.setdefault(name, {"tile_max": {}, "photo_max": {}, "median": {}})
        todo = set(categories) - set(cache["median"])
        photos = [
            (s.category, s.path)
            for s in self.samples
            if s.split == "calib" and s.label == 0 and s.category in todo
        ]
        if photos:
            from training.fault import export as exporter

            new = exporter.calibration_scores(model.score_tiles, photos)
            for key, per_cat in new.items():
                cache[key].update(per_cat)
        keep = set(categories)
        return {key: {c: v for c, v in d.items() if c in keep} for key, d in cache.items()}

    def evaluate_served(self, model, name: str, cal_categories, own_categories, trained) -> None:
        """The scanner's own view (export.served_map tiling), with the threshold and gate the
        export would write (calibrated on ``cal_categories``):

        * clean fabric false alarms: every test/good photo of every fabric (CLEAN_EVAL_MAX per
          fabric when set), at the default threshold, at the fabric's own calibrated threshold
          (``own_categories``), and the share whose map median is over max_map_median, where the
          scanner falls back to 'check by eye' (the analogue of 121 of 125 real uploads);
        * eval-only fabrics (no calib photos, so bench skips them): every test photo at the
          default threshold, reported as ``<name>__eval_only`` rows."""
        from training.fault import export as exporter

        cfg = self.cfg
        cal = exporter.calibrate(self.calib_scores(model, name, cal_categories))
        own = exporter.calibrate(self.calib_scores(model, name, own_categories))["thresholds"]
        default, gate = cal["thresholds"]["default"], cal["max_map_median"]
        thresholds = {**{c: t for c, t in own.items() if c != "default"}, "default": default}
        has_calib = {s.category for s in self.samples if s.split == "calib"}
        eval_only = sorted({s.category for s in self.samples} - has_calib)
        test = [s for s in self.samples if s.split == "test"]
        photos = [s for s in test if s.label == 0 or s.category in eval_only]
        cap = cfg.clean_eval_max
        per_photo = MAX_SERVED_TILES * self.eval_rate
        # leave the export and the served model's pass over the same eval views their time
        reference = (
            sum(self.eval_tiles(self.eval_views.get(v, [])) for v in ("real", "held_out_real"))
            * self.eval_rate
        )  # the synthetic view is not scored again
        allowed = self.remaining() - EXPORT_RESERVE - reference
        est = len(cap_per_category(photos, cap, name)) * per_photo
        if est > allowed:
            caps = [c for c in (50, 20, 10) if cap <= 0 or c < cap]
            fits = [
                c for c in caps if len(cap_per_category(photos, c, name)) * per_photo <= allowed
            ]
            if not fits:
                self.skip(
                    f"{name} served view", f"~{est / 60:.0f} min, {allowed / 60:.0f} min allowed"
                )
                return
            cap = fits[0]
            self.skip(
                f"{name} served view (part)", f"~{est / 60:.0f} min; capped at {cap} per fabric"
            )
        photos = cap_per_category(photos, cap, name)
        print(
            f"{name} served view: {len(photos)} photos ({len(eval_only)} eval-only fabrics), "
            f"~{len(photos) * per_photo / 60:.0f} min at most",
            flush=True,
        )
        t0 = time.time()
        relative_z = exporter.RELATIVE_Z
        records = served_records(model.score_tiles, photos, relative_z)
        out = WORK / "results" / f"{name}__served_photos.json"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(records))
        groups = clean_view(
            records, thresholds, gate, cfg.holdout_sources, set(trained), source_kinds()
        )
        self.metrics.setdefault("clean_false_alarms", {})[name] = {
            "default_threshold": default,
            "max_map_median": gate,
            "relative_z": relative_z,
            "calibrated_on": len(cal_categories),
            "per_fabric_cap": cap,
            "minutes": round((time.time() - t0) / 60, 1),
            "groups": groups,
        }
        for g, v in groups.items():
            if not g.startswith("source:"):
                self.result({"eval": f"{name}__clean", "group": g, **v})
        rows = eval_only_rows(
            [r for r in records if r["category"] in eval_only], default, gate, name
        )
        if rows:
            (WORK / "results" / f"{name}__eval_only.json").write_text(json.dumps(rows, indent=2))
            groups = group_rows(rows, cfg.holdout_sources)
            self.metrics["results"][f"{name}__eval_only"] = {
                "threshold": default,
                "groups": {g: summarize(r) for g, r in groups.items()},
            }
            self.rows[f"{name}__eval_only"] = rows
            self.result({"eval": f"{name}__eval_only", **summarize(rows)})
        elif eval_only:
            self.skip(f"{name}__eval_only", "eval-only fabrics have no test photos")
        self.save_progress()

    def evaluate_memory(self) -> None:
        """FabricMemory at each k on every category, real and synthetic defects apart; the
        held-out sources are its main question (factory cloth it was never trained on)."""
        with self.stage("evaluate_memory"):
            from training.fault.methods.memory import FabricMemory

            tiles = self.eval_tiles(self.samples)
            for k in self.cfg.memory_shots:
                est = 2 * tiles * SECONDS_PER_MEMORY_TILE
                if est > self.remaining() - 1800:
                    self.skip(f"memory_k{k}", f"needs ~{est / 60:.0f} min, too little time left")
                    continue
                for view, keep in (("real", is_real), ("synthetic", is_synthetic)):
                    samples = few_shot(eval_view(self.samples, keep, trim_train=False), k)
                    if not any(s.split == "test" and s.label == 1 for s in samples):
                        continue  # e.g. no synthetic defects in memory mode
                    method = FabricMemory(rotations=True)
                    method.name = f"memory_k{k}"
                    self.bench(method, samples, f"memory_k{k}__{view}", "per_category")
                    del method
                    free_gpu()

    def fetch_model(self, url: str, sha256: str, name: str) -> Path:
        """An exported model folder from a release archive, checked against ``sha256``."""
        import hashlib
        import tarfile
        import urllib.request

        root = WORK / "tmp" / "models" / name
        tar = root / "model.tar.gz"
        root.mkdir(parents=True, exist_ok=True)
        urllib.request.urlretrieve(url, tar)
        h = hashlib.sha256()
        with tar.open("rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        if h.hexdigest() != sha256:
            raise RuntimeError(f"{name}: sha256 {h.hexdigest()} is not {sha256}")
        with tarfile.open(tar) as t:
            t.extractall(root, filter="data")
        tar.unlink()
        folders = [p.parent for p in root.glob("*/config.json")]
        if len(folders) != 1:
            raise RuntimeError(f"{name}: archive holds {len(folders)} model folders, not 1")
        return folders[0]

    def reference_views(self, models: int = 1):
        """(seen, unseen) real-defect views: fabrics of the training sources, and the rest. The
        very photos the new model was scored on when it ran (so the comparison is like for like);
        otherwise built here and trimmed so ``models`` exported models fit the time left."""
        if "real" in self.eval_views:
            return self.eval_views["real"], self.eval_views.get("held_out_real", [])
        trained = {s.category for s in self.training_samples()}
        seen = eval_view([s for s in self.samples if s.category in trained], is_real)
        unseen = eval_view([s for s in self.samples if s.category not in trained], is_real)
        allowed = max(0.0, self.remaining() - EXPORT_RESERVE) / max(1, models)
        seen = self.fit_view(seen, allowed * 0.7, "reference__real") or []
        spent = self.eval_tiles(seen) * self.eval_rate
        unseen = self.fit_view(unseen, allowed - spent, "reference__held_out_real") or []
        return seen, unseen

    def score_exported(self, name: str, url: str, sha256: str, seen, unseen) -> bool:
        """Bench an exported model folder on ``seen`` (and ``unseen``) as ``<name>__real`` and
        ``<name>__held_out_real``; False when there is too little time left."""
        est = (self.eval_tiles(seen) + self.eval_tiles(unseen)) * self.eval_rate
        if not seen or est > self.remaining() - 600:
            self.skip(name, f"needs ~{est / 60:.0f} min, {self.remaining() / 60:.0f} min left")
            return False
        import torch

        from services.vision.fault import FaultDetector

        folder = self.fetch_model(url, sha256, name)
        device = "cuda" if torch.cuda.is_available() else "cpu"
        method = ServedModel(FaultDetector(folder, device), name)
        self.bench(method, seen, f"{name}__real", "unified")
        if unseen:
            self.bench(method, unseen, f"{name}__held_out_real", "unified")
        del method
        shutil.rmtree(folder.parent, ignore_errors=True)
        free_gpu()
        return True

    def pair_results(self, a: str, b: str) -> None:
        """metrics results 'served_vs_new': the 'all' group of both models, real and held out."""
        results = self.metrics["results"]
        results["served_vs_new"] = {
            kind: {
                who: ((results.get(f"{prefix}{suffix}") or {}).get("groups") or {}).get("all")
                for who, prefix in (("served", a), ("new", b))
            }
            for kind, suffix in (("real", "__real"), ("held_out", "__held_out_real"))
        }

    def evaluate_served_reference(self) -> None:
        """The model the scanner serves today, scored on the same real photos (and held-out
        fabrics) as the new model, at each fabric's calibrated threshold."""
        with self.stage("served_reference"):
            seen, unseen = self.reference_views()
            if self.score_exported(SERVED_NAME, SERVED_URL, SERVED_SHA256, seen, unseen):
                self.pair_results(SERVED_NAME, "dinomaly_v2")

    def compare_models(self) -> None:
        """MODE=compare: the served model and one or more candidate releases on the same real
        photos, one dataset build for all (candidate_url / candidate_sha256 may be
        comma-separated lists, paired in order: 'candidate', 'candidate_2', ...)."""
        with self.stage("compare"):
            candidates = compare_candidates(self.cfg.candidate_url, self.cfg.candidate_sha256)
            seen, unseen = self.reference_views(models=1 + len(candidates))
            self.score_exported(SERVED_NAME, SERVED_URL, SERVED_SHA256, seen, unseen)
            for name, url, sha in candidates:
                self.score_exported(name, url, sha, seen, unseen)
            self.pair_results(SERVED_NAME, CANDIDATE_NAME)
            results = self.metrics["results"]
            results["served_vs_candidates"] = {
                name: {
                    kind: ((results.get(f"{name}{suffix}") or {}).get("groups") or {}).get("all")
                    for kind, suffix in (("real", "__real"), ("held_out", "__held_out_real"))
                }
                for name, _, _ in candidates
            }

    def evaluate_baseline(self) -> None:
        """The served recipe (Dinomaly ViT-B unified, AMP, same iterations) on WFDD only, scored on
        the same rebuilt WFDD test photos as v2, so the comparison is like for like."""
        with self.stage("baseline_wfdd_only"):
            cfg = self.cfg
            wfdd = [s for s in self.samples if source_of(s.category) == "wfdd"]
            if cfg.baseline == "off":
                self.skip("baseline", "BASELINE=off; the 0.871 reference is reported instead")
                return
            if not wfdd:
                self.skip("baseline", "no wfdd__* category in the built dataset")
                return
            est = cfg.iters * SECONDS_PER_ITER / max(1, cfg.gpus)
            est += self.eval_tiles(wfdd) * SECONDS_PER_EVAL_TILE
            if cfg.baseline == "auto" and est > self.remaining() - 900:
                self.skip(
                    "baseline",
                    f"needs ~{est / 60:.0f} min, "
                    f"{self.remaining() / 60:.0f} min left; BASELINE=on forces it",
                )
                return
            # the served recipe saw clean WFDD only: no phone copies, no __phone categories
            train = [
                s
                for s in wfdd
                if s.split == "train"
                and not is_phone_category(s.category)
                and phone_base(s.path) == Path(s.path).stem
            ]
            model = self.fit_dinomaly(train, "dinomaly_wfdd_only")
            view = eval_view(wfdd, is_real)
            base = self.bench(Frozen(model), view, "dinomaly_wfdd_only__real", "unified")
            v2 = [
                r
                for r in self.rows.get("dinomaly_v2__real", [])
                if source_of(r["category"]) == "wfdd"
            ]
            if v2 and base:
                self.metrics["results"]["wfdd_comparison"] = {
                    f"{who}_{kind}": summarize(
                        [r for r in rows if is_phone_category(r["category"]) == (kind == "phone")]
                    )
                    for who, rows in (("v2", v2), ("wfdd_only", base))
                    for kind in ("clean", "phone")
                }
            # The same clean photos as v2, through the scanner's path with the baseline's own
            # threshold and gate (calibrated on WFDD, as the served v1 was).
            cats = sorted({s.category for s in train})
            photos = [s for s in self.samples if s.split == "test" and s.label == 0]
            n = len(cap_per_category(photos, cfg.clean_eval_max, "baseline"))
            if n * MAX_SERVED_TILES * SECONDS_PER_EVAL_TILE > self.remaining() - 600:
                self.skip("dinomaly_wfdd_only served view", f"{n} photos, too little time left")
            else:
                self.evaluate_served(model, "dinomaly_wfdd_only", cats, cats, set(cats))
            del model
            free_gpu()

    # -- 5. export ------------------------------------------------------------------------------
    def export(self) -> None:
        """Calibrate on the trained fabrics' held-out good photos exactly as the scanner tiles a
        scan (export.calibration_scores), then write and check the served folder format."""
        with self.stage("export"):
            from training.fault import export as exporter

            if self.model is None:
                raise RuntimeError("train() first")
            manifest = self.out / "manifest.csv"
            if not manifest.is_file():
                raise RuntimeError(f"no {manifest}: the model folder must record its data")
            trained = sorted({s.category for s in self.training_samples()})
            cal = exporter.calibrate(self.calib_scores(self.model, "dinomaly_v2", trained))
            test_metrics = {
                tag: block["groups"]
                for tag, block in self.metrics["results"].items()
                if tag.startswith("dinomaly_v2") and "groups" in block
            }
            exporter.export_dinomaly(
                self.model,
                self.model_dir,
                threshold=cal["thresholds"],
                max_map_median=cal["max_map_median"],
                metrics=test_metrics,
                data_manifest=manifest,
                backbone=self.model.backbone,
                repo_dir=self.dinomaly_repo,
                version=f"{MODEL_NAME}-{self.run_id}",
                categories=trained,
                calibration=cal["calibration"],
                notes=f"Kaggle {KERNEL_ID} run {self.run_id}; code "
                f"{(self.metrics.get('code') or {}).get('commit')}",
                overwrite=True,
                check=False,
            )
            problems = exporter.validate_model_dir(self.model_dir, deep=True)
            self.metrics["export"] = {
                "model_dir": str(self.model_dir.relative_to(WORK)),
                "bytes": dir_size(self.model_dir),
                "default_threshold": cal["thresholds"]["default"],
                "max_map_median": cal["max_map_median"],
                "calibration": cal["calibration"],
                "valid": not problems,
                "problems": problems,
            }
            self.result(
                {"stage": "export", "valid": not problems, "bytes": self.metrics["export"]["bytes"]}
            )
            if problems:
                raise RuntimeError(f"exported model folder failed validation: {problems}")

    def export_memory(self) -> None:
        """Enrol each fabric of the team's own photos (source ``factory``) as a FabricMemory bank
        inside the model folder (export.add_memory_bank), so the scanner can use few-shot memory on
        exactly those fabrics. Phone copies are left out (they would leak into calibration)."""
        with self.stage("export_memory"):
            if not self.metrics.get("export", {}).get("valid"):
                self.skip("memory banks", "the Dinomaly folder was not exported")
                return
            cats = sorted(
                {
                    s.category
                    for s in self.samples
                    if source_of(s.category) == "factory" and not is_phone_category(s.category)
                }
            )
            if not cats:
                self.skip("memory banks", "no factory photos attached (texpilot-factory)")
                return
            from training.fault import export as exporter
            from training.fault.enroll import MIN_PHOTOS, enroll
            from training.fault.methods.memory import FabricMemory
            from training.fault.methods.selfref import ENCODER
            from training.fault.tiles import load_rgb

            try:
                from huggingface_hub import hf_hub_download

                encoder = hf_hub_download(f"timm/{ENCODER}", "model.safetensors")
            except Exception as exc:  # no hub client or no network: banks are optional
                self.skip("memory banks", f"DINOv2 encoder file unavailable: {exc}")
                return
            banks = []
            for cat in cats:
                photos = [
                    s.path
                    for s in self.samples
                    if s.category == cat
                    and s.split in ("train", "calib")
                    and s.label == 0
                    and phone_base(s.path) == Path(s.path).stem
                ]
                if len(photos) < MIN_PHOTOS:
                    self.skip(f"memory bank {cat}", f"{len(photos)} good photos (< {MIN_PHOTOS})")
                    continue
                fabric = cat.split("__", 1)[1] if "__" in cat else cat
                folder = WORK / "tmp" / "enroll" / fabric
                method = FabricMemory(encoder_file=encoder, rotations=True)
                enroll([load_rgb(p) for p in photos], folder, fabric, encoder, method=method)
                exporter.add_memory_bank(
                    self.model_dir, folder, fabric=fabric, encoder_file=None if banks else encoder
                )
                banks.append(fabric)
                del method
                free_gpu()
            problems = exporter.validate_model_dir(self.model_dir)
            self.metrics["export"].update(
                memory_banks=banks, bytes=dir_size(self.model_dir), valid=not problems
            )
            self.metrics["export"]["problems"] = problems
            self.result({"stage": "export_memory", "banks": banks, "valid": not problems})
            if problems:
                raise RuntimeError(f"model folder invalid after adding memory banks: {problems}")

    # -- 6. report -----------------------------------------------------------------------------
    def report(self) -> None:
        with self.stage("report"):
            for name in ("stats.json", "manifest.csv", "DATASET_CARD.md"):
                if (self.out / name).is_file():
                    shutil.copy(self.out / name, WORK / name)
            if self.out.is_dir():
                size = dir_size(self.out)
                self.metrics.setdefault("dataset", {})["bytes"] = size
                # Loose images make Kaggle's output listing page through thousands of files and
                # the download gets rate-limited (429), so ship the set as one tar or drop it.
                free = shutil.disk_usage(WORK).free
                if size <= KEEP_DATASET_BELOW and free > size * 1.1 + GIB:
                    import tarfile

                    archive = WORK / f"{self.out.name}.tar"
                    with tarfile.open(archive, "w") as tar:
                        tar.add(self.out, arcname=self.out.name)
                    self.metrics["dataset"]["archive"] = archive.name
                    key = self.out / BUILD_KEY_FILE
                    if key.is_file():  # beside the tar, so a later run can match it unpacked
                        shutil.copy(key, archive.with_suffix(".key"))
                    note = f"packed into {archive.name} ({archive.stat().st_size / GIB:.1f} GB)"
                else:
                    note = f"{size / GIB:.1f} GB is over the output limit; manifest kept"
                shutil.rmtree(self.out, ignore_errors=True)
                self.metrics["dataset"]["images_dropped"] = note
            self.metrics["headline"] = headline(self.metrics)
            self.metrics["finished_utc"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
            self.save_progress()
            (WORK / "report.md").write_text(render_report(self.metrics))
            print((WORK / "report.md").read_text(), flush=True)

    def cleanup(self) -> None:
        """Drop weight caches and clones (like kaggle/common.cleanup) but keep the export."""
        keep = [self.model_dir.resolve()]
        trained = WORK / "tmp" / "weights.pt"
        if trained.is_file() and not self.metrics.get("export", {}).get("valid"):
            # Export failed: keep the trained bottleneck/decoder so the 3+ GPU hours survive.
            rescue = WORK / "unexported" / "weights.pt"
            rescue.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(trained), rescue)
            keep.append(rescue.parent.resolve())
            print("export not valid; trained weights kept at", rescue, flush=True)
        for folder in (WORK / "repos", WORK / "code", WORK / "tmp"):
            shutil.rmtree(folder, ignore_errors=True)
        for root in (WORK, Path.home() / ".cache/torch/hub/checkpoints"):
            if not root.is_dir():
                continue
            for pattern in ("*.pth", "*.pt", "*.ckpt", "*.safetensors"):
                for weight in root.rglob(pattern):
                    if not any(k in weight.resolve().parents for k in keep):
                        weight.unlink(missing_ok=True)
        shutil.rmtree(RAW, ignore_errors=True)
        self.pack_model()

    def pack_model(self) -> None:
        """One archive instead of thousands of loose files: Kaggle's output API rate-limits a
        download of every file in the Dinomaly checkout (429 on the first smoke run)."""
        if not self.model_dir.is_dir():
            return
        import tarfile

        archive = self.model_dir.parent / f"{MODEL_NAME}.tar.gz"
        with tarfile.open(archive, "w:gz") as tar:
            tar.add(self.model_dir, arcname=MODEL_NAME)
        print(f"model packed: {archive} ({archive.stat().st_size / 1e6:.0f} MB)", flush=True)
        for name in ("config.json", "data_manifest.csv"):  # small copies stay readable
            if (self.model_dir / name).is_file():
                shutil.copy(self.model_dir / name, self.model_dir.parent / f"{MODEL_NAME}.{name}")
        shutil.rmtree(self.model_dir, ignore_errors=True)

    # -- all -----------------------------------------------------------------------------------
    def run_all(self) -> None:
        failed = None
        try:
            self.setup()
            self.build()
            if not torch_available():
                self.skip("train, evaluate, export", "torch is not installed here")
                return
            if self.cfg.mode == "memory":  # few-shot memory alone: nothing to train or export
                self.evaluate_memory()
                return
            if self.cfg.mode == "compare":  # two exported models, same photos, no training
                self.compare_models()
                return
            self.train()
            steps = (
                self.evaluate,
                self.export,
                self.evaluate_served_reference,
                self.export_memory,
                self.evaluate_memory,
                self.evaluate_baseline,
            )
            for step in steps:
                try:
                    step()
                except Exception as exc:  # one failed stage must not cost the trained model
                    failed = failed or exc
        except Exception as exc:
            failed = exc
        finally:
            try:
                self.report()
            finally:
                self.cleanup()
        if failed is not None:
            raise failed


class ServedModel:
    """A served model folder (FaultDetector) as a bench method: scores tiles, fits nothing."""

    transductive = False

    def __init__(self, detector, name: str):
        self.detector = detector
        self.name = name

    def fit(self, train) -> None:
        return None

    def score_tiles(self, tiles):
        return self.detector._score_tiles(tiles)


class Frozen:
    """A fitted method whose ``fit`` does nothing, so run_benchmark(mode="unified") scores an
    already trained model on any view without retraining it."""

    def __init__(self, inner):
        self.inner = inner
        self.name = inner.name
        self.transductive = getattr(inner, "transductive", False)

    def fit(self, train) -> None:
        return None

    def score_tiles(self, tiles):
        return self.inner.score_tiles(tiles)


def registry_slugs(registry) -> dict[str, str]:
    """{Kaggle dataset folder name: source id} from dataset/sources.py REGISTRY."""
    out = {}
    for src in registry.REGISTRY.values():
        if getattr(src, "kaggle_slug", None):
            out[src.kaggle_slug.split("/")[1]] = src.id
    return out


def factory_root(mount: Path) -> Path:
    """The folder whose children are fabrics (each with a good/ folder), wherever the zip put it:
    texpilot-factory/<fabric>/good or texpilot-factory/factory/<fabric>/good, and so on."""
    for d in [mount, *sorted(p for p in mount.rglob("*") if p.is_dir())]:
        if len(d.relative_to(mount).parts) > 3:
            continue
        if any((c / "good").is_dir() for c in d.iterdir() if c.is_dir()):
            return d
    return mount


def torch_available() -> bool:
    try:
        import torch  # noqa: F401
    except ImportError:
        return False
    return True


def free_gpu() -> None:
    gc.collect()
    with contextlib.suppress(ImportError):
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()


def _fmt(v) -> str:
    if v is None:
        return "-"
    return f"{v:.3f}" if isinstance(v, float) else str(v)


def _pct(v) -> str:
    return "-" if v is None else f"{100 * v:.1f} %"


def headline(m: dict) -> list[dict]:
    """The compact comparison at the top of report.md (also saved in metrics.json): defect F1,
    AUROC, two-class macro F1 on real defects; clean-photo false alarms at the default threshold
    and the 'check by eye' fallback rate, through the scanner's tiling."""
    res = m.get("results", {})
    clean = m.get("clean_false_alarms", {})

    def scores(tag, group):
        return (res.get(tag, {}).get("groups") or {}).get(group) or {}

    def served(name, group):
        return (clean.get(name, {}).get("groups") or {}).get(group) or {}

    rows = []

    def add(model, defects, s, clean_set, c, **extra):
        if not s and not c:
            return
        rows.append(
            {
                "model": model,
                "defects": defects,
                "defect_f1": s.get("defect_f1"),
                "macro_f1_two_class": s.get("macro_f1_two_class_pooled"),
                "auroc": s.get("auroc"),
                "clean_photos": clean_set,
                "clean_n": c.get("photos"),
                "clean_false_alarm_rate": c.get("false_alarm_rate_default"),
                "check_by_eye_rate": c.get("check_by_eye_rate"),
                **extra,
            }
        )

    add("v2", "real, all trained fabrics", scores("dinomaly_v2__real", "all"),
        "all fabrics", served("dinomaly_v2", "all"))  # fmt: skip
    add("v2", "real, held-out sources", scores("dinomaly_v2__held_out_real", "all"),
        "held-out sources", served("dinomaly_v2", "held_out"))  # fmt: skip
    add("v2", "real, WFDD", scores("dinomaly_v2__real", "source:wfdd"),
        "WFDD", served("dinomaly_v2", "source:wfdd"))  # fmt: skip
    # the model the scanner serves, on the same photos (served_reference stage); clean-photo
    # rates come from bench here, so those columns stay empty
    add("served v2 (same photos)", "real, all trained fabrics", scores("served_v2__real", "all"),
        "-", {})  # fmt: skip
    add("served v2 (same photos)", "real, held-out sources",
        scores("served_v2__held_out_real", "all"), "-", {})  # fmt: skip
    add("served v2 (same photos)", "real, WFDD", scores("served_v2__real", "source:wfdd"),
        "-", {})  # fmt: skip
    add("candidate (same photos)", "real, all trained fabrics", scores("candidate__real", "all"),
        "-", {})  # fmt: skip
    add("candidate (same photos)", "real, held-out sources",
        scores("candidate__held_out_real", "all"), "-", {})  # fmt: skip
    add("candidate (same photos)", "real, WFDD", scores("candidate__real", "source:wfdd"),
        "-", {})  # fmt: skip
    for i in range(2, 6):  # further candidates of one comparison run
        name = f"candidate_{i}"
        add(f"candidate {i} (same photos)", "real, all trained fabrics",
            scores(f"{name}__real", "all"), "-", {})  # fmt: skip
        add(f"candidate {i} (same photos)", "real, held-out sources",
            scores(f"{name}__held_out_real", "all"), "-", {})  # fmt: skip
    add("WFDD-only baseline", "real, WFDD", scores("dinomaly_wfdd_only__real", "all"),
        "WFDD", served("dinomaly_wfdd_only", "source:wfdd"))  # fmt: skip
    add("WFDD-only baseline", "-", {}, "all fabrics", served("dinomaly_wfdd_only", "all"))
    ref = m.get("reference") or REFERENCE
    up = ref.get("real_uploads_check_by_eye") or {}
    rows.append(
        {
            "model": "v1 served (reference)",
            "defects": ref.get("dataset"),
            "defect_f1": None,
            "macro_f1_two_class": ref.get("macro_f1_two_class"),
            "auroc": None,
            "clean_photos": "real phone uploads",
            "clean_n": up.get("photos"),
            "clean_false_alarm_rate": None,
            "check_by_eye_rate": round(up["fallback"] / up["photos"], 4) if up else None,
        }
    )
    return rows


def render_headline(rows: list[dict]) -> list[str]:
    lines = [
        "| Model | Defects scored | Defect F1 | Macro F1 (2-class) | AUROC | Clean photos | "
        "False alarms (default thr.) | Check by eye |",
        "|---|---|---:|---:|---:|---|---:|---:|",
    ]
    for r in rows:
        n = f" ({r['clean_n']})" if r.get("clean_n") else ""
        lines.append(
            f"| {r['model']} | {r['defects']} | {_fmt(r['defect_f1'])} | "
            f"{_fmt(r['macro_f1_two_class'])} | {_fmt(r['auroc'])} | {r['clean_photos']}{n} | "
            f"{_pct(r['clean_false_alarm_rate'])} | {_pct(r['check_by_eye_rate'])} |"
        )
    return lines


def render_clean(name: str, block: dict) -> list[str]:
    lines = [
        "",
        f"### {name}: default threshold {_fmt(block.get('default_threshold'))}, gate "
        f"(max_map_median) {_fmt(block.get('max_map_median'))}"
        + (
            f", at most {block['per_fabric_cap']} photos per fabric"
            if block.get("per_fabric_cap")
            else ""
        ),
        "",
        "| Group | Clean photos | False alarms, default thr. | Own-fabric thr. (photos) | "
        "Check by eye | Scanner verdict false alarms |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for g, v in block.get("groups", {}).items():
        own = v.get("false_alarm_rate_own_threshold")
        lines.append(
            f"| {g} | {v['photos']} | {_pct(v['false_alarm_rate_default'])} | "
            f"{_pct(own)} ({v['photos_with_own_threshold']}) | "
            f"**{_pct(v['check_by_eye_rate'])}** ({v['check_by_eye']}) | "
            f"{_pct(v['served_false_alarm_rate'])} |"
        )
    return lines


def render_report(m: dict) -> str:
    cfg = m.get("config", {})
    code = m.get("code") or {}
    lines = [
        f"# Fault model v2 retrain: {m.get('run_id')}",
        "",
        f"Kernel `{m.get('kernel')}`, mode **{cfg.get('mode')}**, branch `{code.get('branch')}`, "
        f"commit `{code.get('commit')}`. Started {m.get('started_utc')}, "
        f"{m.get('elapsed_minutes')} min. GPU: {m.get('gpu')}.",
    ]
    if cfg.get("note"):
        lines += ["", f"Note: {cfg['note']}"]
    top = m.get("headline") or headline(m)
    if any(r["model"] != "v1 served (reference)" for r in top):
        lines += [
            "",
            "## Headline",
            "",
            "Defect F1 and AUROC are means over fabrics at each fabric's calibrated threshold "
            "(bench.py); clean photos go through the scanner's own tiling: a false alarm is a "
            "clean photo scored over the exported default threshold, and 'check by eye' is a "
            "photo whose map median is over the unfamiliar-fabric gate, where the scanner gives "
            "up on the trained threshold (the served v1 did that for 121 of 125 real uploads).",
            "",
            *render_headline(top),
        ]
    ds = m.get("dataset", {})
    idx = ds.get("indexed", {})
    if idx:
        lines += [
            "",
            "## Dataset",
            "",
            f"{idx.get('categories')} fabrics from {len(idx.get('sources', []))} sources "
            f"({', '.join(idx.get('sources', []))}). Train {idx.get('train')}, calib "
            f"{idx.get('calib')}, test good {idx.get('test_good')}, real defects "
            f"{idx.get('test_real_defects')}, synthetic defects "
            f"{idx.get('test_synthetic_defects')}. Built in {ds.get('build_minutes')} min. "
            "Full counts: stats.json and DATASET_CARD.md.",
        ]
        if ds.get("images_dropped"):
            lines.append(f"Images not kept as output: {ds['images_dropped']}.")
    for name, t in m.get("training", {}).items():
        lines += [
            "",
            f"## Training: {name}",
            "",
            f"{t.get('train_photos_used')} of {t.get('train_photos')} good photos "
            f"({t.get('train_tiles')} tiles, {t.get('categories')} fabrics), {t.get('iters')} "
            f"iterations, {t.get('fit_minutes')} min, GPU peak {t.get('gpu_peak_gib')} GiB.",
        ]
    results = {k: v for k, v in m.get("results", {}).items() if "groups" in v}
    if results:
        lines += [
            "",
            "## Results",
            "",
            "Threshold per fabric at 0.5 % false alarms on held-out good photos (bench.py). "
            "Defect F1, AUROC and false alarms are means over fabrics; two-class macro F1 is "
            "pooled over photos (the measure of the served model's 0.871). __real has no "
            "synthetic defects, __synthetic only synthetic ones, __real_plus_synthetic both "
            "(no AUROC: it cannot be pooled from rows). __eval_only: fabrics with no train or "
            "calib photos, which bench skips, scored with the scanner's tiling at the exported "
            "default threshold (a defect is found when the photo's largest tile score is over "
            "it). Groups: all, source:<id>, phone / not_phone, held_out.",
            "",
            "| Evaluation | Group | Fabrics | Good | Defect | Defect F1 | AUROC | "
            "False alarms /1000 | Macro F1 (2-class) |",
            "|---|---|---:|---:|---:|---:|---:|---:|---:|",
        ]
        for tag, block in results.items():
            for g, s in block["groups"].items():
                lines.append(
                    f"| {tag} | {g} | {s['categories']} | {s['n_good']} | {s['n_defect']} | "
                    f"{_fmt(s['defect_f1'])} | {_fmt(s['auroc'])} | "
                    f"{_fmt(s['false_alarms_per_1000'])} | "
                    f"{_fmt(s['macro_f1_two_class_pooled'])} |"
                )
    clean = m.get("clean_false_alarms", {})
    if clean:
        lines += [
            "",
            "## Clean fabric false alarms and 'check by eye'",
            "",
            "Every clean test photo (test/good) scored as the scanner scores a scan "
            "(export.served_map). Columns: share over the exported default threshold; share "
            "over the fabric's own calibrated threshold, for fabrics with calib photos; share "
            "whose map median is over max_map_median, where the scanner falls back to its "
            "self-relative rule and shows 'check by eye' (served v1: 121 of 125 real uploads); "
            "share the scanner would actually call a fault. kind:hard_negative is clean, "
            "patterned or unfamiliar fabric; held_out / unseen_fabric were never trained on.",
        ]
        for name, block in clean.items():
            lines += render_clean(name, block)
    ref = m.get("reference", {})
    lines += [
        "",
        f"Reference: {ref.get('model')} on the {ref.get('dataset')}: macro F1 "
        f"{ref.get('macro_f1_two_class')} ({ref.get('note')}).",
    ]
    if "wfdd_comparison" in m.get("results", {}):
        c = m["results"]["wfdd_comparison"]

        def f1(key):
            return _fmt((c.get(key) or {}).get("macro_f1_two_class_pooled"))

        lines += [
            "",
            "Like for like on the rebuilt WFDD test photos (two-class macro F1): v2 "
            f"{f1('v2_clean')} clean / {f1('v2_phone')} phone-style; the served recipe retrained "
            f"on WFDD only {f1('wfdd_only_clean')} clean / {f1('wfdd_only_phone')} phone-style.",
        ]
    ex = m.get("export")
    if ex:
        lines += [
            "",
            "## Exported model",
            "",
            f"`{ex['model_dir']}` ({ex['bytes'] / 1e6:.0f} MB), default threshold "
            f"{ex['default_threshold']:.4f} (0.5 % false alarms on "
            f"{ex['calibration'].get('scores')} calibration tiles of "
            f"{ex['calibration'].get('photos')} good photos, tiled as the scanner does), "
            f"unfamiliar-fabric gate {ex['max_map_median']:.4f}, memory banks "
            f"{', '.join(ex.get('memory_banks') or []) or 'none'}, validation "
            f"{'passed' if ex['valid'] else 'FAILED: ' + '; '.join(ex['problems'])}.",
        ]
    if m.get("skipped"):
        lines += ["", "## Skipped", ""] + [f"- {s['what']}: {s['why']}" for s in m["skipped"]]
    if m.get("errors"):
        lines += ["", "## Errors", ""]
        for e in m["errors"]:
            lines += [f"Stage `{e['stage']}`:", "", "```", e["traceback"].strip()[-3000:], "```"]
    stages = m.get("stages", {})
    if stages:
        lines += ["", "## Stages", "", "| Stage | Status | Minutes |", "|---|---|---:|"]
        lines += [
            f"| {k} | {v.get('status')} | {v.get('minutes')} |"
            for k, v in stages.items()
            if k != "report"
        ]
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    Pipeline().run_all()
