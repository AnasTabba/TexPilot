"""TexPilot fault model v2 on Kaggle: build the combined fabric set, retrain, evaluate, export.

Stages (the notebook notebooks/retrain_kaggle.ipynb runs the same stages one cell each):
  1. setup     clone the public repo branch (no code upload), pip install the pinned timm
  2. build     python -m training.fault.dataset.build over the attached Kaggle datasets plus the
               HTTP sources the builder can download (internet on), into /kaggle/working/
  3. train     Dinomaly ViT-B unified (AMP, T4) on every train/good tile of the training sources
  4. evaluate  bench.run_benchmark per source and per category: real defects, synthetic defects
               (test/synth_*) and phone-capture categories (*__phone*) reported apart; FabricMemory
               at k = 1, 4, 16; held-out sources (factory, fabrid) are never trained on
  5. export    export.export_dinomaly -> /kaggle/working/model/fault-texpilot-v2/, then
               validate_model_dir
  6. report    report.md + metrics.json + the dataset's stats.json, manifest.csv, DATASET_CARD.md

Settings come from environment variables (the notebook's first cell sets them), then from BAKED
(the GitHub workflow writes it into the copy it pushes, because a kernel cannot read GitHub's
environment), then from the mode defaults: MODE (smoke or full), BRANCH, COMMIT, SOURCES, ITERS,
SYNTH_PER_CATEGORY, PHONE_COPIES, MAX_SIDE, LIMIT_PER_SOURCE, HOLDOUT_SOURCES, MEMORY_SHOTS,
BASELINE (auto, on or off: the current recipe retrained on WFDD only), MAX_TRAIN_TILES,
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
REPO = "https://github.com/AnasTabba/TexPilot.git"
KERNEL_ID = "anastabba/texpilot-retrain-v2"
DATASET_DIR = "texpilot-fabric-v1"
MODEL_NAME = "fault-texpilot-v2"
TIMM = "timm==1.0.30"
SEED = 2026
GIB = 1024**3
KEEP_DATASET_BELOW = 5 * GIB
# Measured on a Kaggle T4 with AMP, batch 16 (kaggle/full_a2.py pilot): 1.232 s per iteration,
# 104 s per 1872 evaluation tiles. Rounded up for the estimates printed before each stage.
SECONDS_PER_ITER = 1.3
SECONDS_PER_EVAL_TILE = 0.06
SECONDS_PER_MEMORY_TILE = 0.05
WEIGHT_SHA256 = "73182a088cf94833c94b1666d1c99e02fe87e2007bff57b564fb6206e25dba71"
# Measured in this repo (scanner/docs/results.md): the served model, Dinomaly ViT-B trained on all
# WFDD good images, on the original WFDD test split (444 photos) with a fixed 0.118 threshold.
REFERENCE = {
    "model": "fault-wfdd-v1 (served)",
    "dataset": "WFDD original test split, 444 photos",
    "macro_f1_two_class": 0.871,
    "note": "pooled over photos, fixed threshold; v2 numbers use the rebuilt split and per-fabric "
    "calibration, so compare with the WFDD-only baseline below when it ran",
}

MODE_DEFAULTS = {
    "smoke": {
        "iters": 200,
        "synth_per_category": 3,
        "phone_copies": 1,
        "max_side": 1024,
        "limit_per_source": 200,
        "hard_negative_cap": 200,
        "download_max_mb": 500,
        "memory_shots": "1",
        "baseline": "off",
        "max_train_tiles": 4000,
        "budget_hours": 2.0,
    },
    "full": {
        "iters": 10000,
        "synth_per_category": 40,
        "phone_copies": 2,
        "max_side": 1024,
        "limit_per_source": 0,
        "hard_negative_cap": 750,
        "download_max_mb": 0,
        "memory_shots": "1,4,16",
        "baseline": "auto",
        "max_train_tiles": 24000,
        "budget_hours": 11.0,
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
    limit_per_source: int
    hard_negative_cap: int
    download_max_mb: int
    holdout_sources: list[str]
    memory_shots: list[int]
    baseline: str
    max_train_tiles: int
    budget_hours: float
    gpus: int
    download: bool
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
        raise ValueError(f"MODE must be smoke or full, got {mode!r}")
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
        branch=str(get("branch", "claude/dataset-retrain")),
        commit=str(get("commit", "")),
        sources=str(get("sources", "default")),
        iters=int(get("iters", d["iters"])),
        synth_per_category=int(get("synth_per_category", d["synth_per_category"])),
        phone_copies=int(get("phone_copies", d["phone_copies"])),
        max_side=int(get("max_side", d["max_side"])),
        limit_per_source=int(get("limit_per_source", d["limit_per_source"])),
        hard_negative_cap=int(get("hard_negative_cap", d["hard_negative_cap"])),
        download_max_mb=int(get("download_max_mb", d["download_max_mb"])),
        holdout_sources=words(get("holdout_sources", "factory,fabrid")),
        memory_shots=ints(get("memory_shots", d["memory_shots"])),
        baseline=baseline,
        max_train_tiles=int(get("max_train_tiles", d["max_train_tiles"])),
        budget_hours=float(get("budget_hours", d["budget_hours"])),
        gpus=int(get("gpus", 1)),
        download=str(get("download", "1")).lower() not in ("0", "false", "no"),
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


@functools.cache
def tile_count(path: str) -> int:
    from PIL import Image

    from training.fault.tiles import tile_boxes

    with Image.open(path) as img:
        w, h = img.size
    return len(tile_boxes(h, w))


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


# ---- the pipeline ----------------------------------------------------------------------------


class Pipeline:
    def __init__(self, cfg: Config | None = None):
        self.cfg = cfg or load_config()
        self.started = time.time()
        self.deadline = self.started + self.cfg.budget_hours * 3600
        start = datetime.now(timezone.utc)
        self.run_id = f"{start:%Y%m%d-%H%M%S}-{self.cfg.mode}"
        self.code: Path | None = None
        self.out = WORK / DATASET_DIR
        self.model_dir = WORK / "model" / MODEL_NAME
        self.samples: list = []
        self.rows: dict[str, list[dict]] = {}
        self.model = None
        self.dinomaly_repo: Path | None = None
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
        max_images = cfg.limit_per_source if cfg.limit_per_source > 0 else None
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
                "--overwrite",
            ]  # fmt: skip
            if cfg.limit_per_source:
                args += ["--limit-per-source", cfg.limit_per_source]
            args += ["--hard-negative-cap", cfg.hard_negative_cap]
            t0 = time.time()
            self.run(*args, cwd=self.code)
            stats_file = self.out / "stats.json"
            if not stats_file.is_file():
                raise RuntimeError(f"builder wrote no {stats_file}")
            self.metrics["dataset"] = {
                "stats": json.loads(stats_file.read_text()),
                "build_minutes": round((time.time() - t0) / 60, 1),
                "bytes": dir_size(self.out),
            }
            self.load_samples()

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

        from training.fault.bench import _train_tiles
        from training.fault.methods.dinomaly import Dinomaly

        repo = self.dinomaly_repo or self.prepare_dinomaly()
        counts = {s.path: tile_count(s.path) for s in train}
        kept = cap_train(train, self.cfg.max_train_tiles, counts)
        n_tiles = sum(counts[s.path] for s in kept)
        info = {
            "model": name,
            "train_photos": len(train),
            "train_photos_used": len(kept),
            "train_tiles": n_tiles,
            "categories": len({s.category for s in kept}),
            "iters": self.cfg.iters,
            "estimated_fit_minutes": round(
                self.cfg.iters * SECONDS_PER_ITER / max(1, self.cfg.gpus) / 60, 1
            ),
        }
        if len(kept) < len(train):
            print(
                f"train capped at {self.cfg.max_train_tiles} tiles: {len(kept)} of {len(train)} "
                "photos, round-robin over fabrics",
                flush=True,
            )
        print("TRAIN_PLAN", json.dumps(info), flush=True)
        t0 = time.time()
        tiles = _train_tiles(kept)
        gpus = self.cfg.gpus
        if gpus == 2 and torch.cuda.device_count() < 2:
            self.skip("two-GPU training", "fewer than two CUDA devices; training on one")
            gpus = 1
        info["gpus"] = gpus
        model = Dinomaly(
            str(repo), backbone="dinov2reg_vit_base_14", iters=self.cfg.iters, amp=True, gpus=gpus
        )
        if torch.cuda.is_available():
            torch.cuda.reset_peak_memory_stats()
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
        minutes = round((time.time() - t0) / 60, 1)
        groups = group_rows(rows, self.cfg.holdout_sources)
        block = {"minutes": minutes, "groups": {g: summarize(r) for g, r in groups.items()}}
        self.metrics["results"][tag] = block
        self.rows[tag] = rows
        for g, summary in block["groups"].items():
            self.result({"eval": tag, "group": g, **summary})
        self.save_progress()
        return rows

    def eval_tiles(self, samples) -> int:
        return sum(tile_count(s.path) for s in samples if s.split in ("calib", "test"))

    def evaluate_dinomaly(self, model, samples, name: str) -> None:
        frozen = Frozen(model)
        trained = {s.category for s in self.training_samples()}
        seen = [s for s in samples if s.category in trained]
        unseen = [s for s in samples if s.category not in trained]
        self.bench(frozen, eval_view(seen, is_real), f"{name}__real", "unified")
        self.bench(frozen, eval_view(seen, is_synthetic), f"{name}__synthetic", "unified")
        if unseen:  # fabric the model never saw (held-out sources): the scanner's real situation
            view = eval_view(unseen, is_real)
            self.bench(frozen, view, f"{name}__held_out_real", "unified")

    def evaluate(self) -> None:
        with self.stage("evaluate"):
            if self.model is None:
                raise RuntimeError("train() first")
            est = self.eval_tiles(self.samples) * SECONDS_PER_EVAL_TILE * 2 / 60
            print(f"estimated evaluation: {est:.0f} min (two passes over test good)", flush=True)
            self.evaluate_dinomaly(self.model, self.samples, "dinomaly_v2")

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
                    method = FabricMemory(rotations=True)
                    method.name = f"memory_k{k}"
                    samples = few_shot(eval_view(self.samples, keep, trim_train=False), k)
                    self.bench(method, samples, f"memory_k{k}__{view}", "per_category")
                    del method
                    free_gpu()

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
            photos = [
                (s.category, s.path)
                for s in self.samples
                if s.split == "calib" and s.label == 0 and s.category in trained
            ]
            cal = exporter.calibrate(exporter.calibration_scores(self.model.score_tiles, photos))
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
                if size > KEEP_DATASET_BELOW:
                    for p in self.out.rglob("*"):
                        if p.is_file() and p.suffix.lower() in (".png", ".jpg", ".jpeg"):
                            p.unlink()
                    self.metrics["dataset"]["images_dropped"] = (
                        f"{size / GIB:.1f} GB is over the 5 GB output limit; manifest kept"
                    )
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

    # -- all -----------------------------------------------------------------------------------
    def run_all(self) -> None:
        failed = None
        try:
            self.setup()
            self.build()
            if not torch_available():
                self.skip("train, evaluate, export", "torch is not installed here")
                return
            self.train()
            steps = (
                self.evaluate,
                self.export,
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
            "pooled over photos (the measure of the served model's 0.871).",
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
