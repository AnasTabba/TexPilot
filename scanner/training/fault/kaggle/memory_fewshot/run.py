"""Few-shot fabric memory (FabricMemory, DINOv2 patch nearest neighbour) on public fabric sets.

For each fabric category, keep only K good training photos (K = 1, 4, 16; seeded), fit the memory,
set the threshold on the category's held-out good photos at FAR 0.5 %, then score the full test set
with the same protocol as training/fault/bench.py. Reports macro F1 first, then image AUROC.

Datasets: WFDD (4 fabrics), MVTec AD textures (carpet, grid, leather, tile, wood), AITEX, and the
team's own photos if the private Kaggle dataset texpilot-factory is attached. That dataset may be in
MVTec layout, or in the layout docs/PHOTO_CAPTURE_GUIDE.md asks for ([factory/]<fabric>/good/*.jpg,
[factory/]<fabric>/<defect_class>/*.jpg, optional <stem>_mask.png beside a defect photo). In the
guide's layout each good photo goes to train or test by the sha1 of its bytes (about 70/30, stable
when photos are added later); every defect photo is a test photo.
The code comes from the public repo branch, so no code dataset upload is needed.
Runs on a Kaggle T4 in well under an hour; SMOKE=1 runs K=1 on one category per dataset.
"""

import hashlib
import json
import os
import random
import subprocess
import sys
import time
from pathlib import Path

INPUT = Path(os.environ.get("KAGGLE_INPUT", "/kaggle/input"))
WORK = Path(os.environ.get("KAGGLE_WORKING", "/kaggle/working"))
REPO = "https://github.com/AnasTabba/TexPilot.git"
BRANCH = os.environ.get("TEXPILOT_BRANCH", "claude/fyp-upgrades")
SHOTS = [1, 4, 16]
SEED = 2026
SMOKE = os.environ.get("SMOKE") == "1"
# Reference numbers already measured in this repo (scanner/docs/results.md): the deployed Dinomaly
# model trained on all WFDD good images. Same WFDD test split and FAR 0.5 % threshold rule.
REFERENCE = {"wfdd": {"method": "dinomaly_vitb (full training set)", "macro_f1": 0.871}}
FACTORY_TEST_FRACTION = 0.3  # share of each fabric's good photos held out for testing
FACTORY_MIN_TRAIN = 2  # train pool needs >= 2 good photos so data.py can carve one calib photo


def setup():
    if local := os.environ.get("TEXPILOT_LOCAL_CODE"):  # local smoke run: use this checkout
        sys.path.insert(0, local)
        return
    code = WORK / "code"
    if not code.exists():
        subprocess.run(
            ["git", "clone", "-q", "--depth", "1", "-b", BRANCH, REPO, str(code)], check=True
        )
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "timm==1.0.30"], check=True)
    sys.path.insert(0, str(code / "scanner"))


def datasets():
    from training.fault.data import index_aitex, index_mvtec_layout

    found = {}

    def one(marker):
        hits = [p for p in INPUT.rglob(marker) if p.is_dir()]
        return hits[0] if hits else None

    if (root := one("WFDD")) is not None:
        inner = root / "WFDD" if (root / "WFDD").is_dir() else root
        found["wfdd"] = index_mvtec_layout(inner, "wfdd")
    if (root := one("carpet")) is not None:
        cats = ["carpet"] if SMOKE else ["carpet", "grid", "leather", "tile", "wood"]
        found["mvtec"] = index_mvtec_layout(root.parent, "mvtec", cats)
    if (root := one("Defect_images")) is not None:
        found["aitex"] = index_aitex(root.parent)
    if (root := one("texpilot-factory")) is not None:  # the team's own photos
        samples = index_factory_dataset(root)
        if samples:
            found["factory"] = samples
    return found


def _mvtec_root(base):
    """First dir under base (base included) whose subfolders hold train/good, else None."""
    from training.fault.dataset.sources import walk_dirs

    for d in walk_dirs(base):
        if any((c / "train" / "good").is_dir() for c in d.iterdir() if c.is_dir()):
            return d
    return None


def _guide_root(base):
    """First dir under base (base included) with a <fabric>/good/ subfolder, else None."""
    from training.fault.dataset.sources import walk_dirs

    for d in walk_dirs(base):
        if any((c / "good").is_dir() for c in d.iterdir() if c.is_dir() and c.name != "good"):
            return d
    return None


def _hash_fraction(path):
    """Position of the file's sha1 in [0, 1): same bytes, same split, whatever the file name."""
    digest = hashlib.sha1(Path(path).read_bytes()).hexdigest()
    return int(digest[:8], 16) / 0x100000000


def split_factory(items, dataset="factory", test_fraction=FACTORY_TEST_FRACTION):
    """RawItems in the capture guide's layout -> Samples. Good photos: test when their sha1
    fraction is below test_fraction, else train (data.py's rule then carves calib from train);
    at least FACTORY_MIN_TRAIN stay in train. Defect photos: test. Fabrics with no good photo
    are dropped, since the model can only learn a fabric from its good photos."""
    from training.fault.data import Sample, _split_calib

    goods, defects = {}, {}
    for it in items:
        bucket = goods if it.label == "good" else defects
        bucket.setdefault(it.fabric, []).append(it)
    out = []
    for fabric in sorted(set(goods) | set(defects)):
        good = sorted(goods.get(fabric, []), key=lambda it: it.path)
        if not good:
            print(f"factory: skipping {fabric}: no good photos", flush=True)
            continue
        frac = {it.path: _hash_fraction(it.path) for it in good}
        test = sorted((p for p in frac if frac[p] < test_fraction), key=lambda p: (frac[p], p))
        while len(good) - len(test) < min(FACTORY_MIN_TRAIN, len(good)):
            test.pop()  # move the highest-fraction test photo back to train
        test_paths = set(test)
        calib, train = _split_calib(sorted(p for p in frac if p not in test_paths))
        out += [Sample(p, 0, None, fabric, dataset, "train") for p in train]
        out += [Sample(p, 0, None, fabric, dataset, "calib") for p in calib]
        out += [Sample(p, 0, None, fabric, dataset, "test") for p in sorted(test_paths)]
        for it in sorted(defects.get(fabric, []), key=lambda it: it.path):
            mask = ";".join(it.mask_paths) or None
            out.append(Sample(it.path, 1, mask, fabric, dataset, "test"))
    return out


def index_factory_dataset(base, dataset="factory"):
    """The texpilot-factory dataset: MVTec layout if found, else the capture guide's layout."""
    from training.fault.data import index_mvtec_layout
    from training.fault.dataset.sources import index_factory

    if (root := _mvtec_root(base)) is not None:
        print(f"factory: MVTec layout at {root}", flush=True)
        return index_mvtec_layout(root, dataset)
    if (root := _guide_root(base)) is not None:
        print(f"factory: capture-guide layout at {root}", flush=True)
        return split_factory(index_factory(root), dataset)
    print(
        f"factory: no photos found under {base}; expected [factory/]<fabric>/good/*.jpg and "
        "[factory/]<fabric>/<defect_class>/*.jpg (see docs/PHOTO_CAPTURE_GUIDE.md)",
        flush=True,
    )
    return []


def few_shot(samples, k):
    """Keep k train photos per category (seeded); calib and test stay whole."""
    by_cat = {}
    for s in samples:
        if s.split == "train":
            by_cat.setdefault(s.category, []).append(s)
    keep = set()
    for cat, items in by_cat.items():
        rng = random.Random(f"{SEED}-{cat}-{k}")
        keep |= {s.path for s in rng.sample(items, min(k, len(items)))}
    out = [s for s in samples if s.split != "train" or s.path in keep]
    if SMOKE:
        first = sorted({s.category for s in out})[0]
        out = [s for s in out if s.category == first]
    return out


def macro(rows, key):
    vals = [r[key] for r in rows if r.get(key) is not None]
    return round(sum(vals) / len(vals), 4) if vals else None


def main():
    setup()
    import torch

    from training.fault.bench import run_benchmark
    from training.fault.methods.memory import FabricMemory

    device = "cuda" if torch.cuda.is_available() else "cpu"
    found = datasets()
    if not found:
        raise RuntimeError("no dataset attached: add WFDD, MVTec AD, AITEX or texpilot-factory")
    print("datasets:", {k: len(v) for k, v in found.items()}, "device:", device, flush=True)
    summary = []
    for name, samples in found.items():
        for k in [1] if SMOKE else SHOTS:
            started = time.time()
            method = FabricMemory(device=device, rotations=True)
            method.name = f"memory_k{k}"
            result = run_benchmark(method, few_shot(samples, k), WORK / f"{name}_k{k}.json")
            rows = result["rows"]
            line = {
                "dataset": name,
                "shots": k,
                "categories": len(rows),
                "macro_f1": macro(rows, "f1"),
                "macro_auroc": macro(rows, "auroc"),
                "false_alarms_per_1000": macro(rows, "false_alarms_per_1000"),
                "minutes": round((time.time() - started) / 60, 1),
            }
            summary.append(line)
            print("RESULT", json.dumps(line), flush=True)
    report = {"results": summary, "reference": REFERENCE}
    (WORK / "summary.json").write_text(json.dumps(report, indent=2))
    print("\nmacro F1 / image AUROC by good photos per fabric")
    for line in summary:
        print(
            f"{line['dataset']:8} K={line['shots']:<3} "
            f"F1 {line['macro_f1']}  AUROC {line['macro_auroc']}"
        )
    print("reference:", REFERENCE)


if __name__ == "__main__":
    main()
