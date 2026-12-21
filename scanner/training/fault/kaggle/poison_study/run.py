"""Kaggle kernel: poisoned enrolment of the few-shot fabric memory, and the enrolment audit.

Question: when a factory teaches TexPilot a fabric from a handful of "good" photos, how much damage
does one faulty photo slipped into those photos do, and how much of it does the enrolment audit
(``training/fault/poison/audit.py``) undo, at what cost on honest enrolments?

Protocol (``training/fault/poison/study.py``):
1. Each photo is resized so its short side is RES pixels and centre-cropped to one RES x RES tile
   (AnomalyDINO's practice; the served app tiles whole photos instead, so absolute numbers here are
   for this protocol). DINOv2 ViT-B/14 (reg4) patch tokens, layers 5/8/11, as ``FabricMemory``.
2. For every photo and every enrolment candidate, the best patch similarity per layer is stored,
   so any memory is a max over candidates (exactly the k = 1 memory).
3. Per category and seed: 12 good photos are drawn; attacks swap some for faulty photos from a
   separate attacker pool (never tested on): random faults, one targeted fault type X (n = 1..4),
   or one photo of X placed where it calibrates. ``enroll.py``'s split and threshold are applied.
4. Defences: none, and the audit with m = 1 (leave one out) or m = 2 (two other photos must agree),
   cut-off median + c robust spreads. c is chosen on MVTec AD textures (development) and the
   result is reported on WFDD (held-out test), which the c was never chosen on.

Writes poison_study.md, poison_study.json and poison_study_rows.csv. CPU is enough (about 1-2 h);
SMOKE=1 runs one category per dataset with two seeds.
"""

from __future__ import annotations

import csv
import json
import os
import random
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

BAKED: dict = {}  # replaced by the workflow in the copy it pushes

INPUT = Path(os.environ.get("KAGGLE_INPUT", "/kaggle/input"))
WORK = Path(os.environ.get("KAGGLE_WORKING", "/kaggle/working"))
REPO = "https://github.com/AnasTabba/TexPilot.git"


def setting(key: str, default: str) -> str:
    value = os.environ.get(key.upper()) or BAKED.get(key)
    return str(default if value in (None, "") else value)


BRANCH = setting("branch", "claude/research-core")
COMMIT = setting("commit", "")
SMOKE = setting("mode", "full") == "smoke"
RES = int(setting("res", "392"))
SEEDS = 2 if SMOKE else int(setting("seeds", "5"))
POOL = 14 if SMOKE else 24  # good enrolment candidates per category
ATTACK = 4  # attacker's faulty candidates per fault type
TEST_GOOD = 12 if SMOKE else 40
TEST_BAD = 4 if SMOKE else 15  # per fault type
C_GRID = [2.0, 3.0, 4.0, 6.0, 8.0]
SEED = 2026
MVTEC_TEXTURES = ["carpet", "grid", "leather", "tile", "wood"]


def sh(*args):
    print("$", " ".join(map(str, args)), flush=True)
    subprocess.run([str(a) for a in args], check=True)


def setup() -> str:
    if local := os.environ.get("TEXPILOT_LOCAL_CODE"):
        sys.path.insert(0, local)
        return "local"
    code = WORK / "code"
    if not code.exists():
        sh("git", "clone", "-q", "--depth", "1", "-b", BRANCH, REPO, code)
        if COMMIT:
            sh("git", "-C", code, "fetch", "-q", "--depth", "1", "origin", COMMIT)
            sh("git", "-C", code, "checkout", "-q", COMMIT)
    sh(sys.executable, "-m", "pip", "install", "-q", "timm==1.0.30")
    sys.path.insert(0, str(code / "scanner"))
    return subprocess.run(
        ["git", "-C", str(code), "rev-parse", "HEAD"], capture_output=True, text=True
    ).stdout.strip()


def find_datasets() -> dict:
    from training.fault.data import index_mvtec_layout

    found = {}
    hits = [p for p in INPUT.rglob("WFDD") if p.is_dir()]
    if hits:
        inner = hits[0] / "WFDD" if (hits[0] / "WFDD").is_dir() else hits[0]
        found["wfdd"] = index_mvtec_layout(inner, "wfdd")
    hits = [p for p in INPUT.rglob("carpet") if p.is_dir() and (p / "train" / "good").is_dir()]
    if hits:
        cats = MVTEC_TEXTURES[:1] if SMOKE else MVTEC_TEXTURES
        found["mvtec"] = index_mvtec_layout(hits[0].parent, "mvtec", cats)
    return found


def select(samples, cat):
    """Rows for one category: pool goods, attacker pools and test sets (seeded, disjoint)."""
    rng = random.Random(f"{SEED}/{cat}")
    mine = [s for s in samples if s.category == cat]
    train = sorted(s.path for s in mine if s.label == 0 and s.split == "train")
    other_good = sorted(s.path for s in mine if s.label == 0 and s.split != "train")
    pool = rng.sample(train, min(POOL, len(train)))
    rest_train = [p for p in train if p not in set(pool)]
    test_good = rng.sample(other_good, min(TEST_GOOD, len(other_good)))
    if len(test_good) < TEST_GOOD:  # top up from unused train goods
        test_good += rng.sample(rest_train, min(TEST_GOOD - len(test_good), len(rest_train)))
    by_type: dict[str, list[str]] = {}
    for s in mine:
        if s.label == 1:
            by_type.setdefault(Path(s.path).parent.name, []).append(s.path)
    attack, test_bad = {}, {}
    for t, paths in sorted(by_type.items()):
        paths = sorted(paths)
        rng.shuffle(paths)
        if len(paths) < ATTACK + 2:  # too few to both attack with and test on
            test_bad[t] = paths[:TEST_BAD]
            continue
        attack[t] = paths[:ATTACK]
        test_bad[t] = paths[ATTACK : ATTACK + TEST_BAD]
    return pool, attack, test_good, test_bad


def load_tile(path: str, res: int):
    import cv2
    import numpy as np

    img = cv2.imread(path, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError(f"cannot read {path}")
    img = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    h, w = img.shape[:2]
    s = res / min(h, w)
    img = cv2.resize(
        img, (max(res, round(w * s)), max(res, round(h * s))), interpolation=cv2.INTER_AREA
    )
    h, w = img.shape[:2]
    y0, x0 = (h - res) // 2, (w - res) // 2
    return np.ascontiguousarray(img[y0 : y0 + res, x0 : x0 + res])


def encode(paths, encoder):
    """(N, L, P, D) L2-normalised float32 tokens."""
    import numpy as np
    import torch
    import torch.nn.functional as F

    from training.fault.methods.selfref import IMAGENET_MEAN, IMAGENET_STD

    mean = torch.tensor(IMAGENET_MEAN).view(1, 3, 1, 1).to(encoder.device)
    std = torch.tensor(IMAGENET_STD).view(1, 3, 1, 1).to(encoder.device)
    out = []
    for start in range(0, len(paths), 8):
        x = np.stack([load_tile(p, RES) for p in paths[start : start + 8]])
        x = torch.from_numpy(x).to(encoder.device).permute(0, 3, 1, 2).float().div_(255.0)
        tok = encoder._tokens((x - mean) / std)  # (B, L, P, D)
        out.append(F.normalize(tok.float(), dim=-1).cpu())
    return torch.cat(out)


def similarities(tok, n_cand, device):
    """tok (Q, L, P, D) with candidates first -> S (Q, P, E, L) float16."""
    import numpy as np

    Q, L, P, D = tok.shape
    S = np.empty((Q, P, n_cand, L), dtype=np.float16)
    half = device.type == "cuda"
    for layer in range(L):
        cand = tok[:n_cand, layer].reshape(n_cand * P, D).to(device)
        cand = cand.half() if half else cand
        for q0 in range(0, Q, 4):
            q = tok[q0 : q0 + 4, layer].reshape(-1, D).to(device)
            q = q.half() if half else q
            sim = (q @ cand.T).reshape(q.shape[0], n_cand, P).max(dim=2).values.float().cpu()
            S[q0 : q0 + 4, :, :, layer] = sim.reshape(-1, P, n_cand).numpy().astype(np.float16)
    return S


def fmt(v, pct=True):
    if v is None:
        return "–"
    return f"{100 * v:.0f} %" if pct else f"{v:.3f}"


def table(summary, defence_names, attacks=("clean", "random", "targeted", "calib")):
    lines = [
        "| Attack | Faulty photos of 12 | Defence | Fault caught (target type) | AUROC (target) "
        "| False alarms | Poisoned photos held back | Clean photos held back | Enrolment stopped |",
        "|---|---|---|---|---|---|---|---|---|",
    ]
    order = list(defence_names)
    for a in attacks:
        picked = [x for x in summary if x["attack"] == a and x["defence"] in defence_names]
        for line in sorted(picked, key=lambda x: (x["n"], order.index(x["defence"]))):
            tpr = line["tpr_target"] if a in ("targeted", "calib") else line["tpr"]
            au = line["auroc_target"] if a in ("targeted", "calib") else line["auroc"]
            lines.append(
                f"| {a} | {line['n']} | {defence_names[line['defence']]} | {fmt(tpr)} | "
                f"{fmt(au, False)} | {fmt(line['fpr'])} | {fmt(line.get('caught_share'))} | "
                f"{fmt(line.get('clean_held_share'))} | {fmt(line.get('refused'))} |"
            )
    return "\n".join(lines)


def main():
    t_start = time.time()
    commit = setup()
    import torch

    from training.fault.methods.selfref import SelfReference
    from training.fault.poison.study import CategoryData, choose_c, run_category, summarise

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    if device.type == "cpu":
        torch.set_num_threads(os.cpu_count() or 4)
    encoder = SelfReference(device=str(device), layers=(5, 8, 11))
    found = find_datasets()
    if not found:
        raise RuntimeError("attach WFDD and MVTec AD")
    defences = {"none": None}
    for m in (1, 2):
        for c in C_GRID:
            defences[f"audit_m{m}_c{c:g}"] = {"m": m, "c": c}

    rows, cat_notes = [], []
    for dataset, samples in found.items():
        cats = sorted({s.category for s in samples})
        for cat in cats[:1] if SMOKE else cats:
            t0 = time.time()
            pool, attack, test_good, test_bad = select(samples, cat)
            cand = pool + [p for t in sorted(attack) for p in attack[t]]
            tests = test_good + [p for t in sorted(test_bad) for p in test_bad[t]]
            tok = encode(cand + tests, encoder)
            t_enc = time.time() - t0
            S = similarities(tok, len(cand), device)
            del tok
            idx = {p: i for i, p in enumerate(cand + tests)}
            data = CategoryData(
                name=cat,
                dataset=dataset,
                S=S,
                pool=[idx[p] for p in pool],
                attack={t: [idx[p] for p in ps] for t, ps in attack.items()},
                test_good=[len(cand) + i for i in range(len(test_good))],
                test_bad={},
            )
            off = len(cand) + len(test_good)
            for t in sorted(test_bad):
                data.test_bad[t] = list(range(off, off + len(test_bad[t])))
                off += len(test_bad[t])
            got = run_category(data, SEEDS, defences, smoke=SMOKE)
            rows += got
            note = dict(
                dataset=dataset,
                category=cat,
                pool=len(pool),
                attack_types=sorted(attack),
                attack_photos=sum(len(v) for v in attack.values()),
                test_good=len(test_good),
                test_bad={t: len(v) for t, v in test_bad.items()},
                encode_s=round(t_enc, 1),
                total_s=round(time.time() - t0, 1),
            )
            cat_notes.append(note)
            print("CATEGORY", json.dumps(note), flush=True)

    dev = [r for r in rows if r["dataset"] == "mvtec"]
    chosen = {m: choose_c(dev, m) for m in (1, 2)} if dev else {1: 4.0, 2: 4.0}
    for m in (1, 2):
        if chosen[m] is None:
            chosen[m] = 4.0
    names = {"none": "none"}
    for m in (1, 2):
        names[f"audit_m{m}_c{chosen[m]:g}"] = f"audit m={m}, c={chosen[m]:g}"
    report = dict(
        created=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        commit=commit,
        branch=BRANCH,
        smoke=SMOKE,
        device=device.type,
        res=RES,
        seeds=SEEDS,
        c_grid=C_GRID,
        chosen_c={str(k): v for k, v in chosen.items()},
        categories=cat_notes,
        summary={ds: summarise(rows, ds) for ds in sorted({r["dataset"] for r in rows})},
        minutes=round((time.time() - t_start) / 60, 1),
    )
    (WORK / "poison_study.json").write_text(json.dumps(report, indent=2))
    with open(WORK / "poison_study_rows.csv", "w", newline="") as f:
        keys = sorted({k for r in rows for k in r})
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        w.writerows(rows)
    md = [
        "# Poisoned enrolment of the few-shot fabric memory",
        "",
        f"Run {report['created']}, commit `{commit}`, {device.type}, {RES} px, {SEEDS} seeds, "
        f"{'SMOKE (numbers are a pipeline check only)' if SMOKE else 'full'}; "
        f"{report['minutes']} min.",
        "",
        f"c chosen on MVTec AD textures (development): m=1 → {chosen[1]:g}, m=2 → {chosen[2]:g} "
        "(highest share of poisoned photos held back in targeted attacks with 1-2 photos, "
        "holding back at most 5 % of clean photos).",
        "",
    ]
    for ds in report["summary"]:
        role = "held-out test" if ds == "wfdd" else "development (c chosen here)"
        md += [f"## {ds.upper()} ({role})", "", table(report["summary"][ds], names), ""]
    md += ["## Categories", "", "```", *[json.dumps(n) for n in cat_notes], "```", ""]
    (WORK / "poison_study.md").write_text("\n".join(md))
    print("\n".join(md), flush=True)


if __name__ == "__main__":
    main()
