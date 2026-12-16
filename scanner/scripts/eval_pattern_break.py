"""The no-reference fault check: false alarms on clean cloth, catches on faulty cloth.

    .venv/bin/python scripts/eval_pattern_break.py bench [--seeds 1000 1040] [--out FILE]
    .venv/bin/python scripts/eval_pattern_break.py folder DIR [--out FILE]

bench: synthetic photos from tests/fault_bench.py, ten knit and woven fabrics, one clean
photo and the same photo with one defect per fabric and seed. Seeds 0-29 were used to tune
the check; 1000 and up never were. A catch counts only if a marked box touches the defect.
Drawn cloth, not camera photos: it tests the logic, not real-world accuracy.

folder: real photos for which the fault model has no reference. DIR holds clean/ and
defect/ (any image files). A catch here is a photo flagged at all, since real sets rarely
come with boxes. This is the number that matters; run it wherever real photos can be read.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from collections import defaultdict
from multiprocessing import Pool
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

from services.vision.pattern_break import THRESHOLD, pattern_break  # noqa: E402

IMAGE_EXT = {".jpg", ".jpeg", ".png", ".bmp", ".webp", ".tif", ".tiff"}


def _touch(a, b, pad=0.03):
    return a[0] < b[2] + pad and a[2] > b[0] - pad and a[1] < b[3] + pad and a[3] > b[1] - pad


def _bench_one(job):
    from fault_bench import make_photo, make_photo_meta

    kind, seed, defect = job
    img, truth = make_photo(kind, seed, defect)
    meta = make_photo_meta(kind, seed, defect)
    t = time.time()
    r = pattern_break(img)
    hit = None
    if truth:
        hit = any(b.score > r.threshold and _touch(b.box, t) for b in r.breaks for t in truth)
    return {
        "kind": kind,
        "seed": seed,
        "defect": meta["defect"],
        "difficulty": meta["difficulty"],
        "score": round(r.score, 3),
        "flagged": r.is_fault,
        "caught": hit,
        "channels": json.dumps(r.channels),
        "seconds": round(time.time() - t, 3),
    }


def _folder_one(path):
    import cv2

    bgr = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if bgr is None:
        return {"file": str(path), "error": "unreadable"}
    r = pattern_break(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
    return {
        "file": str(path),
        "score": round(r.score, 3),
        "flagged": r.is_fault,
        "usable": r.usable,
    }


def _rate(rows, key):
    n = len(rows)
    k = sum(bool(r[key]) for r in rows)
    return {"n": n, "count": k, "rate": round(k / n, 4) if n else None}


def bench(lo: int, hi: int) -> dict:
    from fault_bench import KINDS, defects_for

    jobs = []
    for kind in KINDS:
        for seed in range(lo, hi):
            ds = defects_for(kind)
            jobs += [(kind, seed, None), (kind, seed, ds[seed % len(ds)])]
    with Pool() as pool:
        rows = pool.map(_bench_one, jobs, chunksize=4)
    clean = [r for r in rows if r["defect"] is None]
    bad = [r for r in rows if r["defect"] is not None]
    by_defect = defaultdict(list)
    for r in bad:
        by_defect[r["defect"]].append(r)
    return {
        "source": "synthetic (tests/fault_bench.py)",
        "seeds": [lo, hi],
        "threshold": THRESHOLD,
        "false_alarms_on_clean": _rate(clean, "flagged"),
        "caught_with_box_on_defect": _rate(bad, "caught"),
        "caught_by_defect": {d: _rate(v, "caught") for d, v in sorted(by_defect.items())},
        "mean_seconds": round(float(np.mean([r["seconds"] for r in rows])), 3),
        "rows": rows,
    }


def folder(root: Path) -> dict:
    files = {
        s: sorted(p for p in (root / s).rglob("*") if p.suffix.lower() in IMAGE_EXT)
        for s in ("clean", "defect")
    }
    with Pool() as pool:
        rows = {s: pool.map(_folder_one, f, chunksize=2) for s, f in files.items()}
    ok = {s: [r for r in v if "error" not in r and r["usable"]] for s, v in rows.items()}
    return {
        "source": f"real photos in {root}",
        "threshold": THRESHOLD,
        "false_alarms_on_clean": _rate(ok["clean"], "flagged"),
        "flagged_on_defect": _rate(ok["defect"], "flagged"),
        "not_judged": {s: len(v) - len(ok[s]) for s, v in rows.items()},
        "rows": rows,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="mode", required=True)
    b = sub.add_parser("bench")
    b.add_argument("--seeds", nargs=2, type=int, default=[1000, 1040])
    b.add_argument("--out", type=Path)
    f = sub.add_parser("folder")
    f.add_argument("dir", type=Path)
    f.add_argument("--out", type=Path)
    a = ap.parse_args()
    res = bench(*a.seeds) if a.mode == "bench" else folder(a.dir)
    if a.out:
        a.out.write_text(json.dumps(res, indent=1))
    print(json.dumps({k: v for k, v in res.items() if k != "rows"}, indent=1))


if __name__ == "__main__":
    main()
