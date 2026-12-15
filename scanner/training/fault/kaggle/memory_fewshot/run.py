"""Few-shot fabric memory (FabricMemory, DINOv2 patch nearest neighbour) on public fabric sets.

For each fabric category, keep only K good training photos (K = 1, 4, 16; seeded), fit the memory,
set the threshold on the category's held-out good photos at FAR 0.5 %, then score the full test set
with the same protocol as training/fault/bench.py. Reports macro F1 first, then image AUROC.

Datasets: WFDD (4 fabrics), MVTec AD textures (carpet, grid, leather, tile, wood), AITEX, and the
team's own photos if a Kaggle dataset in MVTec layout is attached (see docs/PHOTO_CAPTURE_GUIDE.md).
The code comes from the public repo branch, so no code dataset upload is needed.
Runs on a Kaggle T4 in well under an hour; SMOKE=1 runs K=1 on one category per dataset.
"""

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
    if (root := one("texpilot-factory")) is not None:  # the team's own photos, MVTec layout
        found["factory"] = index_mvtec_layout(root, "factory")
    return found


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
    (WORK / "summary.json").write_text(
        json.dumps({"results": summary, "reference": REFERENCE}, indent=2)
    )
    print("\nmacro F1 / image AUROC by good photos per fabric")
    for line in summary:
        print(
            f"{line['dataset']:8} K={line['shots']:<3} "
            f"F1 {line['macro_f1']}  AUROC {line['macro_auroc']}"
        )
    print("reference:", REFERENCE)


if __name__ == "__main__":
    main()
