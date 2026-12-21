"""Benchmark a fault-detection method: fit on train tiles, threshold on calib good tiles at
FAR 0.5 %, then image and pixel metrics on test images. Images are held one category at a time."""

from __future__ import annotations

import json
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Protocol

import cv2
import numpy as np
from PIL import Image

from training.fault.data import Sample
from training.fault.metrics import image_metrics, operating_point, pixel_metrics, threshold_at_far
from training.fault.perturb import PERTURBATIONS
from training.fault.tiles import load_rgb, stitch, tile_boxes

TILE = 392
OVERLAP = 0.25
FAR = 0.005
SEED = 2026
MODES = ("per_category", "unified")
#: How the threshold is set: at FAR on calib good tiles (historical, default) or on calib good
#: photos, the unit a photo is judged by. Every row also carries both operating points.
CALIBRATIONS = ("tile", "photo")
#: Share of a photo's map averaged into its "top" score (AnomalyDINO, WACV 2025, scores an image
#: by the mean of its 1% most anomalous patches rather than the single hottest one).
TOP_SHARE = 0.01


def top_score(amap: np.ndarray, share: float = TOP_SHARE) -> float:
    """Mean of the ``share`` highest values of a map (at least one value)."""
    flat = np.asarray(amap, dtype=np.float32).ravel()
    n = max(1, int(np.ceil(share * flat.size)))
    return float(np.partition(flat, flat.size - n)[flat.size - n :].mean())


class Method(Protocol):
    name: str

    def fit(self, train: list[np.ndarray]) -> None: ...

    def score_tiles(self, tiles: list[np.ndarray]) -> list[np.ndarray]:  # one H×W map per tile
        ...


def _tiles(img: np.ndarray) -> tuple[list[np.ndarray], list[tuple[int, int, int, int]]]:
    h, w = img.shape[:2]
    boxes = tile_boxes(h, w, TILE, OVERLAP)
    tiles = []
    for x0, y0, x1, y1 in boxes:
        t = img[y0:y1, x0:x1]
        if t.shape[:2] != (TILE, TILE):
            shrink = t.shape[0] > TILE or t.shape[1] > TILE
            interp = cv2.INTER_AREA if shrink else cv2.INTER_LINEAR
            t = cv2.resize(t, (TILE, TILE), interpolation=interp)
        tiles.append(np.ascontiguousarray(t))
    return tiles, boxes


def _train_tiles(samples: list[Sample]) -> list[np.ndarray]:
    out: list[np.ndarray] = []
    for s in samples:
        out += _tiles(load_rgb(s.path))[0]
    return out


def _calib_scores(
    method: Method, samples: list[Sample]
) -> tuple[list[float], list[float], list[float]]:
    """(tile maxima, photo maxima, photo top-1% means) of the calib good images, the photo
    scores taken over the stitched map exactly as a test photo is scored."""
    loaded = []
    for s in samples:
        img = load_rgb(s.path)
        tiles, boxes = _tiles(img)
        loaded.append((img.shape[:2], tiles, boxes))
    if getattr(method, "transductive", False):  # all calib tiles of the category in one call
        flat = method.score_tiles([t for _, tiles, _ in loaded for t in tiles])
        maps, i = [], 0
        for _, tiles, _ in loaded:
            maps.append(flat[i : i + len(tiles)])
            i += len(tiles)
    else:
        maps = [method.score_tiles(tiles) for _, tiles, _ in loaded]
    tile_max = [float(np.max(m)) for per_photo in maps for m in per_photo]
    stitched = [
        stitch(per_photo, boxes, h, w)
        for ((h, w), _, boxes), per_photo in zip(loaded, maps, strict=True)
    ]
    return tile_max, [float(m.max()) for m in stitched], [top_score(m) for m in stitched]


def _calib_threshold(method: Method, samples: list[Sample]) -> float:
    """Threshold at FAR on calib good *tiles* (the historical rule; a photo of N tiles then
    raises roughly N times more false alarms than FAR)."""
    return threshold_at_far(np.array(_calib_scores(method, samples)[0]), FAR)


def _mask(sample: Sample, h: int, w: int) -> np.ndarray:
    out = np.zeros((h, w), np.uint8)
    if sample.mask is None:
        return out
    for path in sample.mask.split(";"):  # several masks mean their union
        m = (np.asarray(Image.open(path).convert("L")) > 127).astype(np.uint8)
        if m.shape != (h, w):
            m = cv2.resize(m, (w, h), interpolation=cv2.INTER_NEAREST)
        out |= m
    return out


def _score_test(
    method: Method, test: list[Sample], perturbation: str | None
) -> Iterator[tuple[Sample, tuple[int, int], list, list[np.ndarray], float, int]]:
    """Yield (sample, (h, w), tile boxes, tile maps, latency ms, tile count) per test image.
    A transductive method scores all test tiles in one call; latency is that call per image."""
    rng = np.random.default_rng(SEED)

    def load(sample: Sample) -> tuple[Sample, tuple[int, int], list[np.ndarray], list]:
        img = load_rgb(sample.path)
        if perturbation is not None:
            img = PERTURBATIONS[perturbation](img, rng)
        tiles, boxes = _tiles(img)
        return sample, img.shape[:2], tiles, boxes

    if getattr(method, "transductive", False):
        loaded = [load(s) for s in test]
        if not loaded:
            return
        t0 = time.perf_counter()
        flat = method.score_tiles([t for _, _, tiles, _ in loaded for t in tiles])
        ms = (time.perf_counter() - t0) * 1000.0 / len(loaded)
        i = 0
        for s, hw, tiles, boxes in loaded:
            yield s, hw, boxes, flat[i : i + len(tiles)], ms, len(tiles)
            i += len(tiles)
        return
    for s0 in test:
        s, hw, tiles, boxes = load(s0)
        t0 = time.perf_counter()
        tile_maps = method.score_tiles(tiles)
        yield s, hw, boxes, tile_maps, (time.perf_counter() - t0) * 1000.0, len(tiles)


def _op_fields(op: dict) -> dict:
    keys = ("f1", "recall", "precision", "false_alarms_per_1000", "fa_ci95")
    return {k: op[k] for k in keys}


def _other_point(y: np.ndarray, scores: np.ndarray, thr: float) -> dict:
    """An operating point at ``thr`` with the image AUROC/AP of the scores it judges."""
    im = image_metrics(y, scores)
    return {"threshold": thr, "auroc": im["auroc"], "ap": im["ap"],
            **_op_fields(operating_point(y, scores, thr))}  # fmt: skip


def _evaluate(
    method: Method,
    key: tuple[str, str],
    test: list[Sample],
    threshold: float,
    perturbation: str | None,
    mode: str,
    other_thresholds: dict[str, float] | None = None,
) -> dict:
    has_real_mask = any(s.mask is not None for s in test)
    unmasked_defects = sum(1 for s in test if s.label == 1 and s.mask is None)
    scores: list[float] = []
    tops: list[float] = []
    labels: list[int] = []
    maps: list[np.ndarray] = []
    masks: list[np.ndarray] = []
    latencies: list[float] = []
    tile_counts: list[int] = []
    for s, (h, w), boxes, tile_maps, ms, n_tiles in _score_test(method, test, perturbation):
        latencies.append(ms)
        tile_counts.append(n_tiles)
        stitched = stitch(tile_maps, boxes, h, w)
        scores.append(float(stitched.max()))
        tops.append(top_score(stitched))
        labels.append(s.label)
        if has_real_mask and not (s.label == 1 and s.mask is None):
            maps.append(stitched)
            masks.append(_mask(s, h, w))

    if unmasked_defects:
        print(
            f"WARNING: {key[0]}/{key[1]}: {unmasked_defects} defect image(s) had no mask; "
            "excluded from pixel metrics"
        )
    y, s_arr, t_arr = np.array(labels), np.array(scores), np.array(tops)
    im = image_metrics(y, s_arr)
    if has_real_mask:
        px = pixel_metrics(masks, maps)
    else:
        px = {"pixel_auroc": None, "pixel_ap": None, "aupro": None}
    op = operating_point(y, s_arr, threshold)
    return {
        "dataset": key[0],
        "category": key[1],
        "method": method.name,
        "mode": mode,
        "perturbation": perturbation,
        "auroc": im["auroc"],
        "ap": im["ap"],
        "pixel_auroc": px["pixel_auroc"],
        "pixel_ap": px["pixel_ap"],
        "aupro": px["aupro"],
        "f1": op["f1"],
        "recall": op["recall"],
        "precision": op["precision"],
        "false_alarms_per_1000": op["false_alarms_per_1000"],
        "fa_ci95": op["fa_ci95"],
        "n_good": op["n_good"],
        "n_defect": op["n_defect"],
        "threshold": threshold,
        "operating_points": {
            name: _other_point(y, t_arr if name.endswith("_top") else s_arr, thr)
            for name, thr in (other_thresholds or {}).items()
        },
        "latency_ms": float(np.mean(latencies)) if latencies else None,
        "tiles_per_image": float(np.mean(tile_counts)) if tile_counts else None,
    }


def run_benchmark(
    method: Method,
    samples: list[Sample],
    out_json: Path,
    perturbation: str | None = None,
    mode: str = "per_category",
    calibration: str = "tile",
) -> dict:
    if mode not in MODES:
        raise ValueError(f"mode must be one of {MODES}, got {mode!r}")
    if calibration not in CALIBRATIONS:
        raise ValueError(f"calibration must be one of {CALIBRATIONS}, got {calibration!r}")
    if perturbation is not None and perturbation not in PERTURBATIONS:
        raise ValueError(f"unknown perturbation {perturbation!r}")

    groups: dict[tuple[str, str], dict[str, list[Sample]]] = {}
    for s in samples:
        parts = groups.setdefault((s.dataset, s.category), {"train": [], "calib": [], "test": []})
        parts[s.split].append(s)

    valid: list[tuple[str, str]] = []
    for key, parts in groups.items():
        if parts["train"] and parts["calib"]:
            valid.append(key)
        else:
            print(f"WARNING: skipping {key[0]}/{key[1]}: no train or no calib samples")

    timing = {
        "load_tile_seconds": 0.0,
        "fit_seconds": 0.0,
        "evaluation_seconds": 0.0,
        "train_tiles": 0,
        "test_images": 0,
        "test_tiles": 0,
    }

    def fit(train_samples):
        started = time.perf_counter()
        tiles = _train_tiles(train_samples)
        timing["load_tile_seconds"] += time.perf_counter() - started
        timing["train_tiles"] += len(tiles)
        started = time.perf_counter()
        method.fit(tiles)
        timing["fit_seconds"] += time.perf_counter() - started

    if mode == "unified" and valid:
        fit([s for key in valid for s in groups[key]["train"]])

    rows: list[dict] = []
    for key in valid:
        parts = groups[key]
        if mode == "per_category":
            fit(parts["train"])
        started = time.perf_counter()
        tile_max, photo_max, photo_top = _calib_scores(method, parts["calib"])
        thresholds = {
            "tile": threshold_at_far(np.array(tile_max), FAR),
            "photo": threshold_at_far(np.array(photo_max), FAR),
            # a name ending in _top judges the photo's top-1% mean, not its maximum
            "photo_top": threshold_at_far(np.array(photo_top), FAR),
        }
        row = _evaluate(
            method, key, parts["test"], thresholds[calibration], perturbation, mode, thresholds
        )
        row["calibration"] = calibration
        row["calib_photos"] = len(photo_max)
        rows.append(row)
        timing["evaluation_seconds"] += time.perf_counter() - started
        timing["test_images"] += len(parts["test"])
        timing["test_tiles"] += round((row["tiles_per_image"] or 0) * len(parts["test"]))

    out_json = Path(out_json)
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(rows, indent=2))
    return {"rows": rows, "timing": timing}
