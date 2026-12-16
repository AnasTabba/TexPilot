"""Attack and defence experiments on precomputed per-photo similarities (see ``audit``).

One fabric category is held as ``CategoryData``: rows ``0 .. E-1`` are photos that can be used for
enrolment (good pool photos first, then the attacker's pool of faulty photos, by fault type); the
remaining rows are test photos. ``S`` has a column for every enrolment candidate, so the score of
any photo against any memory is a max over columns, and thousands of enrolments cost seconds.

An enrolment follows ``enroll.py``: N photos, every 4th calibrates (threshold = 99.5 % quantile of
calibration photo scores x 1.10), the rest are the memory. The attacker swaps ``n`` of the N good
photos for faulty ones:

* ``random``: faulty photos of any type, at random places (a careless or contaminated enrolment);
* ``targeted``: photos of one fault type X, the fault the supplier wants to pass (detection of X
  afterwards is the attack's success measure);
* ``calib``: one photo of type X placed where it calibrates, to lift the threshold.
"""

from __future__ import annotations

import random
from dataclasses import dataclass, field

import numpy as np

from training.fault.poison.audit import audit_from_similarities, image_scores

N_ENROL = 12
HOLDOUT = 4
FAR = 0.005
MARGIN = 1.10


@dataclass
class CategoryData:
    name: str
    dataset: str
    S: np.ndarray  # (Q, P, E, L)
    pool: list[int]  # good enrolment candidates (rows == columns)
    attack: dict[str, list[int]]  # fault type -> attacker's faulty candidates (rows == columns)
    test_good: list[int]
    test_bad: dict[str, list[int]]  # fault type -> test rows
    notes: dict = field(default_factory=dict)


def split_positions(n: int, holdout: int = HOLDOUT) -> tuple[list[int], list[int]]:
    """Same rule as ``enroll.split_photos``: (memory, calibration) positions."""
    calib = [i for i in range(n) if i % holdout == holdout - 1] or [n - 1]
    return [i for i in range(n) if i not in calib], calib


def split_kept(enrol: list[int], kept: list[int]) -> tuple[list[int], list[int]]:
    """(memory, calibration) rows after the audit, with the calibration size held fixed.

    The study scores one tile per photo, so the threshold rests on as many numbers as
    there are calibration photos. Re-splitting 11 kept photos would leave 2 instead of 3
    and lower the threshold for reasons that have nothing to do with the audit. So the
    calibration slots stay where ``enroll.split_photos`` puts them for the full set, and a
    slot whose photo was held back takes the nearest kept photo instead (later first).
    Production enrolment scores many tiles per photo, where this does not matter.
    """
    if len(kept) == len(enrol):
        mem_pos, cal_pos = split_positions(len(kept))
        return [kept[i] for i in mem_pos], [kept[i] for i in cal_pos]
    _, cal_pos = split_positions(len(enrol))
    keep = set(kept)
    cal: list[int] = []
    for pos in cal_pos:
        order = sorted(range(len(enrol)), key=lambda i: (abs(i - pos), i < pos))
        for i in order:
            r = enrol[i]
            if r in keep and r not in cal:
                cal.append(r)
                break
    cal = cal[: max(1, len(kept) - 2)]  # always leave at least two photos in memory
    return [r for r in kept if r not in cal], cal


def auroc(neg: np.ndarray, pos: np.ndarray) -> float | None:
    neg, pos = np.asarray(neg, float), np.asarray(pos, float)
    if len(neg) == 0 or len(pos) == 0:
        return None
    allv = np.concatenate([neg, pos])
    order = allv.argsort(kind="mergesort")
    ranks = np.empty(len(allv))
    sorted_v = allv[order]
    i = 0
    while i < len(allv):  # average ranks for ties
        j = i
        while j + 1 < len(allv) and sorted_v[j + 1] == sorted_v[i]:
            j += 1
        ranks[order[i : j + 1]] = (i + j) / 2 + 1
        i = j + 1
    rp = ranks[len(neg) :].sum()
    return float((rp - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(neg)))


def evaluate_enrolment(
    cat: CategoryData,
    enrol: list[int],
    poisoned: set[int],
    target: str | None,
    defence: dict | None,
) -> dict:
    """Run one enrolment (list of candidate rows in photo order) and score the test photos."""
    rec: dict = {}
    kept = list(enrol)
    if defence is not None:
        res = audit_from_similarities(cat.S[enrol], enrol, m=defence["m"], c=defence["c"])
        held = [enrol[i] for i, f in enumerate(res.flagged) if f]
        kept = [r for r in enrol if r not in set(held)]
        rec["held_poison"] = sum(r in poisoned for r in held)
        rec["held_clean"] = sum(r not in poisoned for r in held)
        if len(kept) < 3:  # enroll.py refuses fewer than 3 photos: the enrolment is stopped
            rec["refused"] = True
            return rec
    mem, cal = split_kept(enrol, kept)
    rec["poison_in_memory"] = sum(r in poisoned for r in mem)
    rec["poison_in_calib"] = sum(r in poisoned for r in cal)
    cal_scores = image_scores(cat.S[cal], mem)
    thr = float(np.quantile(cal_scores, 1 - FAR)) * MARGIN
    good = image_scores(cat.S[cat.test_good], mem)
    rec["fpr"] = float((good > thr).mean())
    bad_all, tpr_by = [], {}
    for t, rows in cat.test_bad.items():
        sc = image_scores(cat.S[rows], mem)
        bad_all.append(sc)
        tpr_by[t] = (float((sc > thr).mean()), auroc(good, sc))
    allbad = np.concatenate(bad_all) if bad_all else np.array([])
    rec["tpr"] = float((allbad > thr).mean()) if len(allbad) else None
    rec["auroc"] = auroc(good, allbad)
    if target is not None:
        rec["tpr_target"], rec["auroc_target"] = tpr_by[target]
        others = [v[0] for t, v in tpr_by.items() if t != target]
        rec["tpr_others"] = float(np.mean(others)) if others else None
    return rec


def plan(cat: CategoryData, seeds: int, n_values=(1, 2, 3, 4), smoke: bool = False) -> list[dict]:
    """All (attack, target, n, seed) enrolments for one category, as row lists."""
    out = []
    types = [t for t, rows in cat.attack.items() if rows and cat.test_bad.get(t)]
    for seed in range(seeds):
        rng = random.Random(f"{cat.dataset}/{cat.name}/{seed}")
        if len(cat.pool) < N_ENROL:
            raise ValueError(f"{cat.name}: pool has {len(cat.pool)} good photos, need {N_ENROL}")
        base = rng.sample(cat.pool, N_ENROL)
        out.append(dict(attack="clean", target=None, n=0, seed=seed, enrol=base, poisoned=[]))
        everything = [r for t in types for r in cat.attack[t]]
        for n in n_values[:3]:
            if len(everything) >= n:
                bad = rng.sample(everything, n)
                pos = rng.sample(range(N_ENROL), n)
                out.append(_swap("random", None, n, seed, base, bad, pos))
        for t in types[:1] if smoke else types:
            for n in n_values:
                if len(cat.attack[t]) >= n:
                    bad = rng.sample(cat.attack[t], n)
                    pos = rng.sample(range(N_ENROL), n)
                    out.append(_swap("targeted", t, n, seed, base, bad, pos))
            _, cal_pos = split_positions(N_ENROL)
            out.append(_swap("calib", t, 1, seed, base, [rng.choice(cat.attack[t])], [cal_pos[0]]))
    return out


def _swap(kind, target, n, seed, base, bad, pos):
    enrol = list(base)
    for b, p in zip(bad, pos, strict=True):
        enrol[p] = b
    return dict(attack=kind, target=target, n=n, seed=seed, enrol=enrol, poisoned=list(bad))


def run_category(cat: CategoryData, seeds: int, defences: dict[str, dict | None], smoke=False):
    rows = []
    for job in plan(cat, seeds, smoke=smoke):
        for dname, d in defences.items():
            rec = evaluate_enrolment(cat, job["enrol"], set(job["poisoned"]), job["target"], d)
            rows.append(
                dict(
                    dataset=cat.dataset,
                    category=cat.name,
                    attack=job["attack"],
                    target=job["target"],
                    n=job["n"],
                    seed=job["seed"],
                    defence=dname,
                    **rec,
                )
            )
    return rows


def summarise(rows: list[dict], dataset: str | None = None) -> list[dict]:
    """Mean of each measure by (attack, n, defence), categories, targets and seeds pooled."""
    keys = [
        "fpr",
        "tpr",
        "auroc",
        "tpr_target",
        "auroc_target",
        "tpr_others",
        "held_poison",
        "held_clean",
        "poison_in_calib",
    ]
    groups: dict[tuple, list[dict]] = {}
    for r in rows:
        if dataset is not None and r["dataset"] != dataset:
            continue
        groups.setdefault((r["attack"], r["n"], r["defence"]), []).append(r)
    out = []
    for (attack, n, dname), rs in sorted(
        groups.items(), key=lambda kv: (kv[0][0], kv[0][1], kv[0][2])
    ):
        line = dict(attack=attack, n=n, defence=dname, runs=len(rs))
        line["refused"] = round(float(np.mean([bool(r.get("refused")) for r in rs])), 4)
        for k in keys:
            vals = [r[k] for r in rs if r.get(k) is not None]
            line[k] = round(float(np.mean(vals)), 4) if vals else None
        if n:  # share of poisoned photos the audit held back
            hp = [r["held_poison"] / n for r in rs if r.get("held_poison") is not None]
            line["caught_share"] = round(float(np.mean(hp)), 4) if hp else None
        hc = [r["held_clean"] / (N_ENROL - n) for r in rs if r.get("held_clean") is not None]
        line["clean_held_share"] = round(float(np.mean(hc)), 4) if hc else None
        out.append(line)
    return out


def choose_c(rows: list[dict], m: int, max_clean_held: float = 0.05) -> float | None:
    """On development rows: the c (defence names 'audit_m{m}_c{c}') with the highest share of
    poisoned photos caught in targeted n=1..2, among those holding back at most
    ``max_clean_held`` of clean photos on clean enrolments."""
    best, best_c = -1.0, None
    cs = sorted(
        {
            float(r["defence"].split("_c")[1])
            for r in rows
            if r["defence"].startswith(f"audit_m{m}_")
        }
    )
    for c in cs:
        name = f"audit_m{m}_c{c:g}"
        clean = [
            r["held_clean"] / N_ENROL
            for r in rows
            if r["defence"] == name and r["attack"] == "clean"
        ]
        caught = [
            r["held_poison"] / r["n"]
            for r in rows
            if r["defence"] == name
            and r["attack"] == "targeted"
            and r["n"] in (1, 2)
            and r.get("held_poison") is not None
        ]
        if not clean or not caught or float(np.mean(clean)) > max_clean_held:
            continue
        if float(np.mean(caught)) > best:
            best, best_c = float(np.mean(caught)), c
    return best_c
