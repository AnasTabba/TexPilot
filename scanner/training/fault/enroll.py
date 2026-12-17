"""Enrol one factory fabric: good photos in, a fault-model folder for ``FaultDetector`` out.

    python -m training.fault.enroll --name denim-3x1 --encoder models/encoders/dinov2.pt \
        --out models/fabrics/denim-3x1 photos/denim/*.jpg

Every photo must show good cloth only, flat, filling the frame. Photos are tiled exactly as the
scanner tiles a flat-fabric scan. The photos are split into ``--holdout`` folds; each photo is
scored by a memory built from the other folds, so the threshold is measured on good cloth that
memory never saw, every photo counts towards it, and the served memory then holds all of them. A
photo is judged by its hottest tile, as the scanner judges it. A photo of a
different fabric raises the whole map; ``max_map_median`` catches that and the scanner falls back
to its per-photo rule ("check by eye") instead of trusting this fabric's threshold.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np

from services.vision.fault import TILE, _fit_scale, tile_boxes
from training.fault.methods.memory import MEMORY_FILE, FabricMemory
from training.fault.metrics import threshold_at_far

MIN_PHOTOS = 3
FAR = 0.005
#: A scan whose map median exceeds this multiple of the largest held-out median is another fabric.
MEDIAN_GATE = 2.0
#: Headroom over the held-out threshold; few held-out tiles make the top quantile optimistic.
MARGIN = 1.10
#: ``crossfold`` (default): every photo calibrates once, scored by a memory built from the other
#: folds, and the served memory holds all photos. ``holdout``: every Nth photo only calibrates
#: (the earlier rule, which left 3 calibration photos out of 12).
CALIBRATIONS = ("crossfold", "holdout")


def photo_tiles(image: np.ndarray) -> list[np.ndarray]:
    """TILE x TILE tiles of a whole flat-fabric photo, as ``FaultDetector.detect`` cuts them."""
    import cv2

    h, w = image.shape[:2]
    s = _fit_scale(h, w)
    if s < 1:
        image = cv2.resize(
            image, (max(1, round(w * s)), max(1, round(h * s))), interpolation=cv2.INTER_AREA
        )
    hh, ww = image.shape[:2]
    out = []
    for x0, y0, x1, y1 in tile_boxes(hh, ww):
        t = image[y0:y1, x0:x1]
        if t.shape[:2] != (TILE, TILE):
            t = cv2.resize(t, (TILE, TILE), interpolation=cv2.INTER_LINEAR)
        out.append(np.ascontiguousarray(t))
    return out


def crossfold(n: int, holdout: int) -> list[tuple[list[int], list[int]]]:
    """(memory, held-out) index pairs: photo i is held out in fold ``i % holdout``, so every photo
    is scored once by a memory that never saw it (at least two folds)."""
    if n < MIN_PHOTOS:
        raise ValueError(f"enrolment needs at least {MIN_PHOTOS} good photos, got {n}")
    k = max(2, min(holdout, n))
    out = []
    for f in range(k):
        held = [i for i in range(n) if i % k == f]
        out.append(([i for i in range(n) if i % k != f], held))
    return out


def split_photos(n: int, holdout: int) -> tuple[list[int], list[int]]:
    """Indices (memory, calibration): every ``holdout``-th photo calibrates, at least one each."""
    if n < MIN_PHOTOS:
        raise ValueError(f"enrolment needs at least {MIN_PHOTOS} good photos, got {n}")
    calib = [i for i in range(n) if i % holdout == holdout - 1] or [n - 1]
    memory = [i for i in range(n) if i not in calib]
    return memory, calib


def enroll(
    images: list[np.ndarray],
    out_dir: Path,
    name: str,
    encoder_file: str,
    method: FabricMemory | None = None,
    holdout: int = 4,
    params: dict | None = None,
    audit: bool = True,
    calibration: str = "crossfold",
) -> dict:
    """Build the memory, calibrate on held-out photos, write ``config.json`` + memory. Returns the
    config. ``method`` may be passed in (tests use a stub encoder).

    With ``audit`` (the default), every photo is first checked against the others
    (``poison/audit.py``): a photo showing something no two other photos show is held back, so one
    photo of faulty cloth can neither become "normal" in the memory nor lift the threshold. The
    held-back photos are listed in ``config.json`` for a person to look at."""
    params = dict(params or {})
    t0 = time.perf_counter()
    net = method or FabricMemory(encoder_file=encoder_file, **params)
    photos_given = len(images)
    audit_info = None
    if audit and len(images) >= MIN_PHOTOS:
        from training.fault.poison.audit import audit_photos

        res = audit_photos(net, [photo_tiles(im) for im in images])
        audit_info = res.to_json()
        kept = res.kept()
        if len(kept) < MIN_PHOTOS:
            raise ValueError(
                f"the audit held back {len(images) - len(kept)} of {len(images)} photos as unlike "
                "the others; check them and take more photos of good cloth"
            )
        images = [images[i] for i in kept]
    if calibration not in CALIBRATIONS:
        raise ValueError(f"calibration must be one of {CALIBRATIONS}, got {calibration!r}")
    tiles = [photo_tiles(im) for im in images]
    if calibration == "holdout":
        mem_idx, cal_idx = split_photos(len(images), holdout)
        folds = [(mem_idx, cal_idx)]
    else:
        mem_idx = list(range(len(images)))
        folds = crossfold(len(images), holdout)
        cal_idx = [i for _, held in folds for i in held]

    photo_max, medians, n_tiles = [], [], 0
    for fit_idx, held in folds:
        net.fit([t for i in fit_idx for t in tiles[i]])
        for i in held:
            maps = net.score_tiles(tiles[i])
            n_tiles += len(maps)
            # the scanner stitches by per-pixel max, so a photo scores its hottest tile
            photo_max.append(max(float(np.max(m)) for m in maps))
            medians.append(float(np.median(np.stack(maps))))
    if calibration == "crossfold":
        net.fit([t for ts in tiles for t in ts])  # the served memory holds every photo
    thr = threshold_at_far(np.array(photo_max), FAR) * MARGIN

    out_dir = Path(out_dir)
    net.save(out_dir)
    cfg = {
        "method": "memory",
        "version": f"fabric-{name}",
        "fabric": name,
        "encoder_file": str(encoder_file),
        "memory_file": MEMORY_FILE,
        "params": {"layers": list(net.layers), "k": net.k},
        "image_size": TILE,
        "thresholds": {"default": round(thr, 6)},
        "max_map_median": round(MEDIAN_GATE * max(medians), 6),
        "enrolment": {
            "photos": photos_given,
            "photos_used": len(images),
            "memory_photos": len(mem_idx),
            "calibration": calibration,
            "calibration_photos": len(cal_idx),
            "calibration_tiles": n_tiles,
            # A threshold set on n clean photos can't be shown to false-alarm on fewer than about
            # 1 in n + 1 new clean photos, whatever FAR says; more photos lower this floor.
            "false_alarm_floor": round(1.0 / (len(cal_idx) + 1), 4),
            "far": FAR,
            "margin": MARGIN,
            "audit": audit_info,
            "seconds": round(time.perf_counter() - t0, 1),
        },
    }
    (out_dir / "config.json").write_text(json.dumps(cfg, indent=2) + "\n")
    return cfg


def main(argv: list[str] | None = None) -> None:
    from training.fault.tiles import load_rgb

    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("photos", nargs="+", help="good photos of one fabric, flat, filling the frame")
    ap.add_argument("--name", required=True, help="short fabric name, e.g. denim-3x1")
    ap.add_argument("--encoder", required=True, help="DINOv2 ViT-B/14 reg4 weights file")
    ap.add_argument("--out", required=True, type=Path, help="output folder for the fault model")
    ap.add_argument("--holdout", type=int, default=4, help="calibration folds (default 4)")
    ap.add_argument(
        "--calibration",
        choices=CALIBRATIONS,
        default="crossfold",
        help="crossfold: every photo calibrates once (default); holdout: every Nth photo only",
    )
    ap.add_argument("--rotations", action="store_true", help="add rotated copies to the memory")
    ap.add_argument(
        "--no-audit",
        action="store_true",
        help="skip the check that holds back photos unlike the others (not recommended)",
    )
    args = ap.parse_args(argv)
    images = [load_rgb(p) for p in sorted(args.photos)]
    cfg = enroll(
        images,
        args.out,
        args.name,
        args.encoder,
        holdout=args.holdout,
        params={"rotations": args.rotations},
        audit=not args.no_audit,
        calibration=args.calibration,
    )
    print(json.dumps(cfg, indent=2))


if __name__ == "__main__":
    main()
