"""Write and check a fault-model folder the scanner loads (``services.vision.fault.FaultDetector``).

The folder contract is ``training/fault/EXPORT_FORMAT.md``. A Kaggle notebook that trained
Dinomaly calls, in this order::

    from training.fault import export
    scores = export.calibration_scores(model.score_tiles, calib_good)  # [(category, path), ...]
    cal = export.calibrate(scores)
    export.export_dinomaly(model, "/kaggle/working/fault-v2", threshold=cal["thresholds"],
                           max_map_median=cal["max_map_median"], metrics=bench_rows,
                           data_manifest="/kaggle/input/.../manifest.csv",
                           backbone=model.backbone, calibration=cal["calibration"])

Check a folder (no torch needed)::

    python -m training.fault.export --check models/fault-combined-v2 [--deep]

torch is imported only to write ``weights.pt``.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import re
import shutil
import sys
import time
import zipfile
from collections import Counter
from collections.abc import Iterable, Mapping
from pathlib import Path

import numpy as np

from services.vision.fault import (
    BACKBONE_ALIASES,
    MEMORY_DIR,
    RELATIVE_Z,
    TILE,
    _fit_scale,
    _stitch,
    find_memory_banks,
    normalize_backbone,
    tile_boxes,
)

FORMAT = 2
METHODS = ("dinomaly", "selfref", "memory")
#: False alarms allowed on calibration good tiles, as in ``training.fault.bench``.
FAR = 0.005
#: ``max_map_median`` = MEDIAN_GATE x the largest calibration-photo map median. The served v1
#: model saw medians up to 0.097 on WFDD and from 0.108 on other fabric, so the margin is small.
MEDIAN_GATE = 1.1
DINOMALY_REPO = "Dinomaly"
ENCODER_DIR = "backbones/weights"
#: Dinomaly backbone -> (encoder file in Dinomaly/backbones/weights, smallest plausible size).
#: Real files: ViT-S/14 ~88 MB, ViT-B/14 ~347 MB, ViT-L/14 ~1.2 GB; half that catches truncation.
ENCODERS = {
    "dinov2reg_vit_small_14": ("dinov2_vits14_reg4_pretrain.pth", 40_000_000),
    "dinov2reg_vit_base_14": ("dinov2_vitb14_reg4_pretrain.pth", 150_000_000),
    "dinov2reg_vit_large_14": ("dinov2_vitl14_reg4_pretrain.pth", 500_000_000),
}
#: Trained bottleneck + decoder: ViT-S ~30 MB, ViT-B ~120 MB, ViT-L ~210 MB (fp32 state_dict).
MIN_WEIGHTS_BYTES = 1_000_000
MANIFEST_FILE = "data_manifest.csv"
FABRIC_NAME = re.compile(r"^[a-z0-9][a-z0-9_.-]*$")
SHA256 = re.compile(r"^[0-9a-f]{64}$")


# ---- small helpers ----------------------------------------------------------------------------


def sha256_file(path: Path, chunk: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with Path(path).open("rb") as f:
        for block in iter(lambda: f.read(chunk), b""):
            h.update(block)
    return h.hexdigest()


def _jsonable(obj):
    """Round floats, turn numpy scalars and tuples into JSON types (metrics come from bench)."""
    if isinstance(obj, Mapping):
        return {str(k): _jsonable(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_jsonable(v) for v in obj]
    if isinstance(obj, np.generic):
        obj = obj.item()
    if isinstance(obj, float):
        return round(obj, 6) if math.isfinite(obj) else None
    return obj


def manifest_summary(path: Path) -> dict:
    """``trained_on`` block for a dataset ``manifest.csv`` (columns as in the dataset builder)."""
    path = Path(path)
    rows = list(csv.DictReader(path.open(newline="")))
    if not rows:
        raise ValueError(f"empty data manifest: {path}")
    train_good = [r for r in rows if r.get("split") == "train" and r.get("label") == "good"]
    return {
        "manifest_file": MANIFEST_FILE,
        "manifest_sha256": sha256_file(path),
        "rows": len(rows),
        "train_good": len(train_good),
        "sources": dict(sorted(Counter(r.get("source", "") for r in rows).items())),
        "splits": dict(sorted(Counter(r.get("split", "") for r in rows).items())),
        "synthetic": sum(r.get("synthetic", "").lower() in ("1", "true") for r in rows),
        "categories": sorted({r["category"] for r in train_good if r.get("category")}),
    }


# ---- calibration ------------------------------------------------------------------------------


def served_map(score_tiles, image: np.ndarray) -> np.ndarray:
    """The anomaly map ``FaultDetector.detect(image, None)`` would stitch for a whole photo:
    scaled to at most MAX_TILES tiles, each tile sent as TILE x TILE, maps resized back."""
    import cv2

    h, w = image.shape[:2]
    s = _fit_scale(h, w)
    if s < 1:
        size = (max(1, round(w * s)), max(1, round(h * s)))
        image = cv2.resize(image, size, interpolation=cv2.INTER_AREA)
    hh, ww = image.shape[:2]
    boxes = tile_boxes(hh, ww)
    tiles = []
    for x0, y0, x1, y1 in boxes:
        t = image[y0:y1, x0:x1]
        if t.shape[:2] != (TILE, TILE):
            t = cv2.resize(t, (TILE, TILE), interpolation=cv2.INTER_LINEAR)
        tiles.append(np.ascontiguousarray(t))
    maps = score_tiles(tiles)
    if len(maps) != len(tiles):
        raise ValueError(f"score_tiles returned {len(maps)} maps for {len(tiles)} tiles")
    return _stitch(maps, boxes, hh, ww)


def calibration_scores(score_tiles, photos: Iterable[tuple[str, object]]) -> dict:
    """Score held-out GOOD photos exactly as the scanner does.

    ``photos``: (category, RGB uint8 array or image path) pairs, e.g.
    ``[(s.category, s.path) for s in samples if s.split == "calib" and s.label == 0]``.
    Returns ``{"tile_max": {cat: [...]}, "photo_max": {cat: [...]}, "median": {cat: [...]}}``:
    per-tile maxima (bench's FAR rule), per-photo maxima (the scan score) and map medians.
    """
    from training.fault.tiles import load_rgb

    out: dict[str, dict[str, list[float]]] = {"tile_max": {}, "photo_max": {}, "median": {}}
    for category, photo in photos:
        image = photo if isinstance(photo, np.ndarray) else load_rgb(str(photo))
        tile_max: list[float] = []

        def score(tiles, _keep=tile_max):
            maps = [np.asarray(m, np.float32) for m in score_tiles(tiles)]
            _keep += [float(m.max()) for m in maps]
            return maps

        amap = served_map(score, image)
        cat = str(category)
        out["tile_max"].setdefault(cat, []).extend(tile_max)
        out["photo_max"].setdefault(cat, []).append(float(amap.max()))
        out["median"].setdefault(cat, []).append(float(np.median(amap)))
    if not out["median"]:
        raise ValueError("calibration needs at least one good photo")
    return out


def calibrate(
    scores: dict,
    *,
    far: float = FAR,
    median_gate: float = MEDIAN_GATE,
    median_quantile: float = 1.0,
    level: str = "tile",
    margin: float = 1.0,
) -> dict:
    """Threshold(s) and ``max_map_median`` from ``calibration_scores`` output (good photos only).

    Threshold = the (1 - far) quantile of good calibration scores (``level`` "tile": tile maxima,
    as ``training.fault.bench`` does; "photo": photo maxima, the scan score) x ``margin``.
    ``thresholds["default"]`` pools every category (the scanner uses it for any photo); each
    category also gets its own. ``max_map_median`` = ``median_gate`` x the ``median_quantile``
    quantile of the photos' map medians: a scan above it is not like the trained fabrics and is
    judged by the per-photo ``self_relative`` rule instead.
    """
    from training.fault.metrics import threshold_at_far

    key = {"tile": "tile_max", "photo": "photo_max"}.get(level)
    if key is None:
        raise ValueError(f"level must be 'tile' or 'photo', got {level!r}")
    if not 0 < far < 1 or margin <= 0 or median_gate <= 0 or not 0 < median_quantile <= 1:
        raise ValueError("need 0 < far < 1, margin > 0, median_gate > 0, 0 < median_quantile <= 1")
    per_cat = {c: v for c, v in scores[key].items() if v}
    if not per_cat:
        raise ValueError("no calibration scores")
    pooled = np.concatenate([np.asarray(v, float) for v in per_cat.values()])
    medians = np.concatenate([np.asarray(v, float) for v in scores["median"].values() if v])
    thresholds = {"default": round(threshold_at_far(pooled, far) * margin, 6)}
    for cat in sorted(per_cat):
        thresholds[cat] = round(threshold_at_far(np.asarray(per_cat[cat]), far) * margin, 6)
    gate = float(np.quantile(medians, median_quantile)) * median_gate
    return {
        "thresholds": thresholds,
        "max_map_median": round(gate, 6),
        "calibration": {
            "far": far,
            "level": level,
            "margin": margin,
            "median_gate": median_gate,
            "median_quantile": median_quantile,
            "photos": int(medians.size),
            "scores": int(pooled.size),
            "photos_per_category": {c: len(v) for c, v in sorted(scores["median"].items())},
            "median_max": round(float(medians.max()), 6),
        },
    }


# ---- export -----------------------------------------------------------------------------------


def _save_weights(payload: dict, path: Path) -> None:
    import torch

    torch.save(payload, path)


def _weights_payload(obj, backbone: str | None) -> tuple[dict, str, str | None]:
    """(payload for weights.pt, canonical backbone, repo dir or None) from what training holds:
    a ``Dinomaly`` after fit/load, a saved checkpoint dict, or a bare trainable state_dict."""
    repo = None
    if hasattr(obj, "_trainable"):
        if obj._trainable is None:
            raise ValueError("the Dinomaly model has no trained weights: call fit() or load()")
        state = obj._trainable.state_dict()
        backbone = backbone or getattr(obj, "backbone", None)
        repo = getattr(obj, "repo_dir", None)
        commit = obj._repo_commit() if hasattr(obj, "_repo_commit") else None
        provenance = dict(getattr(obj, "training_provenance", {}) or {})
    elif isinstance(obj, Mapping) and "state_dict" in obj:
        state = obj["state_dict"]
        if (
            backbone
            and obj.get("backbone")
            and normalize_backbone(obj["backbone"]) != (normalize_backbone(backbone))
        ):
            raise ValueError(f"checkpoint is for {obj['backbone']}, not {backbone}")
        backbone = backbone or obj.get("backbone")
        commit = obj.get("repo_commit")
        provenance = dict(obj.get("training_provenance", {}) or {})
    elif isinstance(obj, Mapping):
        state, commit, provenance = obj, None, {}
    else:
        raise TypeError("export_dinomaly needs a Dinomaly model, a checkpoint or a state_dict")
    if not backbone:
        raise ValueError("backbone unknown: pass backbone= (e.g. 'vitb14')")
    backbone = normalize_backbone(backbone)
    if backbone not in ENCODERS:
        raise ValueError(f"unknown Dinomaly backbone {backbone!r}; one of {sorted(ENCODERS)}")
    payload = {
        "state_dict": state,
        "backbone": backbone,
        "repo_commit": commit,
        "training_provenance": provenance,
    }
    return payload, backbone, repo


def _copy_repo(repo: Path, dest: Path, backbone: str) -> None:
    """The Dinomaly checkout without .git and caches, keeping only this backbone's encoder."""
    keep = ENCODERS[backbone][0]
    if not (repo / ENCODER_DIR / keep).is_file():
        raise FileNotFoundError(f"encoder weights missing: {repo / ENCODER_DIR / keep}")

    def ignore(folder, names):
        drop = {n for n in names if n in (".git", "__pycache__", ".ipynb_checkpoints")}
        if Path(folder).resolve() == (repo / ENCODER_DIR).resolve():
            drop |= {n for n in names if n != keep}
        return drop

    shutil.copytree(repo, dest, ignore=ignore)


def _file_sizes(out: Path, names: Iterable[str]) -> dict:
    return {n: (out / n).stat().st_size for n in sorted(names) if (out / n).is_file()}


def export_dinomaly(
    method_obj_or_state,
    out_dir,
    *,
    threshold,
    max_map_median: float,
    metrics,
    data_manifest,
    backbone: str | None = None,
    repo_dir=None,
    version: str | None = None,
    categories: list[str] | None = None,
    calibration: dict | None = None,
    relative_z: float = RELATIVE_Z,
    mode: str = "unified",
    notes: str | None = None,
    overwrite: bool = False,
    check: bool = True,
) -> dict:
    """Write a format-2 Dinomaly fault folder and return its config.

    ``method_obj_or_state``: the trained ``Dinomaly`` (its ``repo_dir`` checkout is copied), a
    checkpoint dict ``{"state_dict", "backbone", ...}`` or a bare trainable state_dict.
    ``threshold``: a float or ``calibrate()["thresholds"]`` (needs ``"default"``).
    ``metrics``: bench rows or any JSON-able summary (test metrics, never used for the threshold).
    ``data_manifest``: the dataset's ``manifest.csv`` (copied in and hashed) or a ``trained_on``
    dict that has ``manifest_sha256``. ``repo_dir`` overrides the model's own checkout; without
    one the folder is written but ``check`` fails until ``Dinomaly/`` is added.
    ``check``: raise ``ValueError`` listing every problem ``validate_model_dir`` finds.
    """
    out = Path(out_dir)
    if out.exists() and any(out.iterdir()):
        if not overwrite:
            raise FileExistsError(f"{out} is not empty (pass overwrite=True)")
        shutil.rmtree(out)
    payload, backbone, own_repo = _weights_payload(method_obj_or_state, backbone)
    thresholds = (
        {"default": float(threshold)}
        if isinstance(threshold, (int, float))
        else {str(k): float(v) for k, v in dict(threshold).items()}
    )
    if "default" not in thresholds:
        raise ValueError("threshold dict needs a 'default' key")
    if max_map_median is None or not float(max_map_median) > 0:
        raise ValueError("max_map_median must be a positive number (see calibrate())")

    out.mkdir(parents=True, exist_ok=True)
    if isinstance(data_manifest, Mapping):
        trained_on = dict(data_manifest)
        if not SHA256.match(str(trained_on.get("manifest_sha256", ""))):
            raise ValueError("data_manifest dict needs a 64-hex 'manifest_sha256'")
    else:
        trained_on = manifest_summary(Path(data_manifest))
        shutil.copyfile(data_manifest, out / MANIFEST_FILE)
    cats = list(categories) if categories is not None else list(trained_on.get("categories", []))
    arch = next(k for k, v in BACKBONE_ALIASES.items() if v == backbone)
    version = version or f"fault-dinomaly-{arch}-d{trained_on['manifest_sha256'][:8]}"

    _save_weights(payload, out / "weights.pt")
    repo = repo_dir or own_repo
    if repo is not None:
        _copy_repo(Path(repo), out / DINOMALY_REPO, backbone)

    files = ["weights.pt", MANIFEST_FILE]
    encoder = f"{DINOMALY_REPO}/{ENCODER_DIR}/{ENCODERS[backbone][0]}"
    files.append(encoder)
    cfg = {
        "format": FORMAT,
        "method": "dinomaly",
        "version": version,
        "backbone": backbone,
        "arch": arch,
        "image_size": TILE,
        "tile": TILE,
        "mode": mode,
        "thresholds": thresholds,
        "max_map_median": round(float(max_map_median), 6),
        "relative_z": float(relative_z),
        "categories": cats,
        "trained_on": trained_on,
        "calibration": calibration or {"far": FAR},
        "metrics": metrics,
        "repo_commit": payload["repo_commit"],
        "training": payload["training_provenance"],
        "files": _file_sizes(out, files),
        "created_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "exporter": "training.fault.export",
    }
    if notes:
        cfg["notes"] = notes
    cfg = _jsonable(cfg)
    (out / "config.json").write_text(json.dumps(cfg, indent=2) + "\n")
    if check:
        problems = validate_model_dir(out)
        if problems:
            raise ValueError(f"exported folder {out} has problems:\n- " + "\n- ".join(problems))
    return cfg


def add_memory_bank(
    model_dir, enroll_dir, fabric: str | None = None, encoder_file=None, default: bool = False
) -> dict:
    """Copy one ``training.fault.enroll`` output folder into ``model_dir`` as
    ``memory/<fabric>.npz`` + ``memory/<fabric>.json``; returns the updated config.

    ``encoder_file``: the timm DINOv2 ViT-B/14 reg4 file the bank was built with; copied to
    ``encoders/`` once and named in config ``memory.encoder_file`` (needed by the first bank).
    ``default``: make this fabric the folder's default (``memory.default_fabric``).
    """
    model_dir, enroll_dir = Path(model_dir), Path(enroll_dir)
    cfg = json.loads((model_dir / "config.json").read_text())
    bank = json.loads((enroll_dir / "config.json").read_text())
    fabric = str(fabric or bank.get("fabric", "")).lower()
    if not FABRIC_NAME.match(fabric) or fabric == "default":
        raise ValueError(
            f"fabric name must match {FABRIC_NAME.pattern} (not 'default'): {fabric!r}"
        )
    memory = dict(cfg.get("memory") or {})
    if encoder_file is not None:
        rel = f"encoders/{Path(encoder_file).name}"
        (model_dir / "encoders").mkdir(exist_ok=True)
        if not (model_dir / rel).is_file():
            shutil.copyfile(encoder_file, model_dir / rel)
        memory["encoder_file"] = rel
    if "encoder_file" not in memory:
        raise ValueError("the first memory bank needs encoder_file= (the bank's DINOv2 encoder)")
    folder = model_dir / MEMORY_DIR
    folder.mkdir(exist_ok=True)
    shutil.copyfile(enroll_dir / bank.get("memory_file", "memory.npz"), folder / f"{fabric}.npz")
    bank["fabric"] = fabric
    bank["encoder_file"] = memory["encoder_file"]  # relative to the model folder now
    (folder / f"{fabric}.json").write_text(json.dumps(bank, indent=2) + "\n")
    memory["fabrics"] = sorted(find_memory_banks(model_dir))
    if default:
        memory["default_fabric"] = fabric
    cfg["memory"] = memory
    (model_dir / "config.json").write_text(json.dumps(cfg, indent=2) + "\n")
    return cfg


# ---- validation (no torch) --------------------------------------------------------------------


def _positive(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0


def _check_weights_pickle(path: Path, backbone: str) -> list[str]:
    """torch.save writes a zip with ``*/data.pkl``; its keys and strings are plain bytes there."""
    if not zipfile.is_zipfile(path):
        return [f"{path.name} is not a torch zip checkpoint"]
    with zipfile.ZipFile(path) as z:
        pkl = [n for n in z.namelist() if n.endswith("/data.pkl") or n == "data.pkl"]
        if not pkl:
            return [f"{path.name} has no data.pkl"]
        data = z.read(pkl[0])
    problems = []
    for key in (b"state_dict", b"backbone"):
        if key not in data:
            problems.append(f"{path.name} has no {key.decode()!r} entry")
    if b"backbone" in data and backbone.encode() not in data:
        problems.append(f"{path.name} was not saved for backbone {backbone!r}")
    return problems


def _check_banks(model_dir: Path, cfg: dict) -> list[str]:
    problems = []
    banks = find_memory_banks(model_dir)
    memory = cfg.get("memory") or {}
    if not banks:
        if memory.get("default_fabric"):
            problems.append("memory.default_fabric set but memory/ holds no .npz bank")
        return problems
    enc = memory.get("encoder_file")
    if not enc:
        problems.append("memory banks present but config has no memory.encoder_file")
    elif not (model_dir / enc).is_file():
        problems.append(f"memory encoder missing: {enc}")
    for fabric, (npz, sidecar) in banks.items():
        if not FABRIC_NAME.match(fabric) or fabric == "default":
            problems.append(f"bad fabric name {fabric!r} (lowercase [a-z0-9_.-], not 'default')")
        if not sidecar.is_file():
            problems.append(f"memory/{fabric}.json missing (the bank's enrolment config)")
        else:
            try:
                bank = json.loads(sidecar.read_text())
                thr = bank.get("thresholds") or {}
                if not thr or not all(_positive(v) for v in thr.values()):
                    problems.append(f"memory/{fabric}.json: thresholds missing or not positive")
                gate = bank.get("max_map_median")
                if gate is not None and not _positive(gate):
                    problems.append(f"memory/{fabric}.json: max_map_median not positive")
            except (json.JSONDecodeError, AttributeError) as e:
                problems.append(f"memory/{fabric}.json unreadable: {e}")
        try:
            with np.load(npz) as z:
                if "bank" not in z or "meta" not in z:
                    problems.append(f"memory/{fabric}.npz needs 'bank' and 'meta' arrays")
                elif z["bank"].ndim != 3 or z["bank"].shape[1] == 0:
                    problems.append(f"memory/{fabric}.npz bank must be (layers, patches, dim)")
                else:
                    meta = json.loads(str(z["meta"]))
                    if len(meta.get("layers", [])) != z["bank"].shape[0]:
                        problems.append(f"memory/{fabric}.npz: meta layers != bank layers")
        except Exception as e:  # noqa: BLE001 - any unreadable bank is one problem line
            problems.append(f"memory/{fabric}.npz unreadable: {type(e).__name__}: {e}")
    listed = memory.get("fabrics")
    if listed is not None and sorted(listed) != sorted(banks):
        problems.append(f"memory.fabrics {sorted(listed)} != banks on disk {sorted(banks)}")
    default = memory.get("default_fabric")
    if default and default not in banks:
        problems.append(f"memory.default_fabric {default!r} has no bank")
    return problems


def validate_model_dir(path, deep: bool = False) -> list[str]:
    """Every problem that would stop ``FaultDetector`` loading or serving this folder (empty list:
    fine). Reads config and file headers only; ``deep`` also hashes the data manifest."""
    model_dir = Path(path)
    if not model_dir.is_dir():
        return [f"not a folder: {model_dir}"]
    cfg_path = model_dir / "config.json"
    if not cfg_path.is_file():
        return ["config.json missing"]
    try:
        cfg = json.loads(cfg_path.read_text())
    except json.JSONDecodeError as e:
        return [f"config.json is not JSON: {e}"]
    if not isinstance(cfg, dict):
        return ["config.json must be an object"]

    problems = []
    method = cfg.get("method", "dinomaly")
    fmt = cfg.get("format", 1)
    if method not in METHODS:
        problems.append(f"method {method!r} not one of {METHODS}")
    if fmt not in (1, FORMAT):
        problems.append(f"format {fmt!r} not 1 or {FORMAT}")
    if not isinstance(cfg.get("version"), str) or not cfg.get("version"):
        problems.append("version missing (a non-empty string)")
    if not isinstance(cfg.get("image_size"), int):
        problems.append("image_size missing (an int)")
    tile = cfg.get("tile")
    if tile is not None and tile != TILE:
        problems.append(f"tile {tile} != {TILE}: the scanner cuts {TILE}-pixel tiles")
    thr = cfg.get("thresholds")
    if not isinstance(thr, dict) or not thr:
        problems.append("thresholds missing (an object with at least 'default')")
    elif not all(_positive(v) for v in thr.values()):
        problems.append("every threshold must be a positive number")
    elif fmt == FORMAT and "default" not in thr:
        problems.append("thresholds needs 'default' in format 2")
    gate = cfg.get("max_map_median")
    if gate is None and fmt == FORMAT:
        problems.append("max_map_median missing (format 2 needs the unfamiliar-fabric gate)")
    elif gate is not None and not _positive(gate):
        problems.append("max_map_median must be a positive number")
    if "relative_z" in cfg and not _positive(cfg["relative_z"]):
        problems.append("relative_z must be a positive number")

    if method == "dinomaly":
        raw = cfg.get("backbone", cfg.get("arch"))
        backbone = normalize_backbone(raw) if raw else None
        if backbone is None:
            problems.append("backbone (or arch) missing")
        elif backbone not in ENCODERS:
            problems.append(f"backbone {raw!r} unknown; one of {sorted(ENCODERS)} or aliases")
        weights = model_dir / "weights.pt"
        if not weights.is_file():
            problems.append("weights.pt missing")
        elif weights.stat().st_size < MIN_WEIGHTS_BYTES:
            problems.append(f"weights.pt is {weights.stat().st_size} bytes: truncated?")
        elif backbone in ENCODERS:
            problems += _check_weights_pickle(weights, backbone)
        repo = model_dir / DINOMALY_REPO
        if not (repo / "models" / "vit_encoder.py").is_file():
            problems.append("Dinomaly/ checkout missing (needs models/vit_encoder.py)")
        if backbone in ENCODERS:
            name, smallest = ENCODERS[backbone]
            enc = repo / ENCODER_DIR / name
            if not enc.is_file():
                problems.append(f"encoder weights missing: {DINOMALY_REPO}/{ENCODER_DIR}/{name}")
            elif enc.stat().st_size < smallest:
                problems.append(f"{name} is {enc.stat().st_size} bytes: truncated?")
        problems += _check_banks(model_dir, cfg)
    else:
        keys = ("encoder_file", "memory_file") if method == "memory" else ("encoder_file",)
        for key in keys:
            if key not in cfg:
                problems.append(f"{method} config needs {key!r}")
            elif not (model_dir / cfg[key]).is_file():
                problems.append(f"{key} missing: {cfg[key]}")

    for name, size in (cfg.get("files") or {}).items():
        f = model_dir / name
        if not f.is_file():
            problems.append(f"listed file missing: {name}")
        elif f.stat().st_size != size:
            problems.append(f"{name} is {f.stat().st_size} bytes, config says {size}")

    trained_on = cfg.get("trained_on")
    if fmt == FORMAT:
        if not isinstance(trained_on, dict):
            problems.append("trained_on missing (format 2 records the training data)")
        if not isinstance(cfg.get("categories"), list):
            problems.append("categories missing (a list of trained categories)")
    if isinstance(trained_on, dict):
        digest = str(trained_on.get("manifest_sha256", ""))
        if not SHA256.match(digest):
            problems.append("trained_on.manifest_sha256 must be 64 lowercase hex")
        manifest = model_dir / str(trained_on.get("manifest_file", MANIFEST_FILE))
        if deep and manifest.is_file() and sha256_file(manifest) != digest:
            problems.append(f"{manifest.name} does not match trained_on.manifest_sha256")
    return problems


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--check", type=Path, required=True, metavar="DIR", help="fault model folder")
    ap.add_argument("--deep", action="store_true", help="also hash the data manifest")
    args = ap.parse_args(argv)
    problems = validate_model_dir(args.check, deep=args.deep)
    if problems:
        print(f"{args.check}: {len(problems)} problem(s)")
        for p in problems:
            print(f"- {p}")
        return 1
    cfg = json.loads((args.check / "config.json").read_text())
    banks = sorted(find_memory_banks(args.check))
    print(
        f"{args.check}: OK ({cfg.get('method', 'dinomaly')}, version {cfg['version']}, "
        f"format {cfg.get('format', 1)}, banks {banks or 'none'})"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
