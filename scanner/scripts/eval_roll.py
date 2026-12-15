"""Evaluate roll inspection on simulated rolls with known faults and causes.

    .venv/bin/python scripts/eval_roll.py [--seeds 50] [--out docs/roll_eval.json]

Simulated rolls, not factory rolls: this measures the grading and cause-finding logic under
noisy, split, missed and false fault boxes. It does not measure the fault model.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np

from services.inspection import fourpoint
from services.inspection.roll import grade_roll
from services.inspection.simulate import Rig, make_roll, true_points

SCENARIOS = {
    "random only (8 faults)": dict(random_faults=8),
    "random only (25 faults)": dict(random_faults=25),
    "random only (60 faults)": dict(random_faults=60),
    "roller 471 mm + 8 random": dict(roller_period=471.0),
    "roller 1200 mm + 20 random": dict(roller_period=1200.0, random_faults=20),
    "warp line + 8 random": dict(warp_line=True),
    "2 loom stops + 8 random": dict(stops=2),
    "selvedge (7) + 8 random": dict(selvedge=7),
    "burst (8) + 8 random": dict(burst=8),
}
CAUSE = {
    "roller": "repeating",
    "warp": "lengthwise_line",
    "stop": "widthwise_mark",
    "selvedge": "selvedge",
    "burst": "cluster",
}
RIGS = {
    "perfect detection (exact boxes, nothing missed or false)": Rig(
        jitter_mm=0.0, miss=0.0, false_per_frame=0.0, rel_uncertainty=0.0
    ),
    "default rig (2 mm jitter, 5 % missed, 0.02 false/photo)": Rig(),
    "harsh rig (5 mm jitter, 20 % missed, 0.1 false/photo, 5 % photos unusable)": Rig(
        jitter_mm=5.0, miss=0.2, false_per_frame=0.1, skip=0.05
    ),
}
LIMIT = 40.0


def run(seeds: int) -> dict:
    out = {}
    for rig_name, rig in RIGS.items():
        rows = {}
        for name, kw in SCENARIOS.items():
            found, false, contains, err, verdict_ok, verdict_border, verdict_wrong = (
                0,
                0,
                0,
                [],
                0,
                0,
                0,
            )
            period_err, machine_ok, secs = [], 0, []
            causes = {t for t in ("roller", "warp", "stop", "selvedge", "burst") if _has(kw, t)}
            for seed in range(seeds):
                sim = make_roll(1000 + seed, rig=rig, **kw)
                t = time.perf_counter()
                rep = grade_roll(sim.request)
                secs.append(time.perf_counter() - t)
                kinds = {f.kind for f in rep.findings}
                want = {CAUSE[c] for c in causes}
                found += want <= kinds if want else 0
                stat = {"repeating", "selvedge", "cluster"} - want
                false += bool(kinds & stat)
                tp = true_points(sim)
                lo, hi = rep.grade.points
                contains += lo <= tp <= hi
                err.append((lo + hi) / 2 - tp)
                true_per = fourpoint.per_100(tp, sim.request.width_mm, sim.request.length_mm)
                truth_fail = true_per > LIMIT
                if rep.grade.verdict == "BORDERLINE":
                    verdict_border += 1
                elif rep.grade.verdict in ("PASS", "FAIL"):
                    if (rep.grade.verdict == "FAIL") == truth_fail:
                        verdict_ok += 1
                    else:
                        verdict_wrong += 1
                rep_f = [f for f in rep.findings if f.kind == "repeating"]
                if "roller" in causes and rep_f:
                    period_err.append(abs(rep_f[0].period_mm - sim.period_mm))
                    machine_ok += rep_f[0].machine == "calender roll 2"
            n = seeds
            rows[name] = {
                "rolls": n,
                "cause_found": None if not causes else round(found / n, 3),
                "false_machine_diagnosis": round(false / n, 3),
                "points_interval_contains_truth": round(contains / n, 3),
                "points_mean_error": round(float(np.mean(err)), 2),
                "verdict_correct": round(verdict_ok / n, 3),
                "verdict_borderline": round(verdict_border / n, 3),
                "verdict_wrong": round(verdict_wrong / n, 3),
                "verdict_insufficient_coverage": round(
                    (n - verdict_ok - verdict_border - verdict_wrong) / n, 3
                ),
                "period_abs_error_mm": None
                if not period_err
                else round(float(np.median(period_err)), 2),
                "machine_named": None if "roller" not in causes else round(machine_ok / n, 3),
                "seconds_median": round(float(np.median(secs)), 3),
            }
        out[rig_name] = rows
    return out


def _has(kw: dict, cause: str) -> bool:
    return {
        "roller": bool(kw.get("roller_period")),
        "warp": bool(kw.get("warp_line")),
        "stop": bool(kw.get("stops")),
        "selvedge": bool(kw.get("selvedge")),
        "burst": bool(kw.get("burst")),
    }[cause]


def false_alarm_sweep(seeds: int) -> dict:
    """Verdict accuracy as the fault model's false regions per photo grow (10-25 faults)."""
    out = {}
    for fp in (0.0, 0.005, 0.02, 0.05, 0.1):
        ok = n = 0
        err = []
        for seed in range(seeds):
            sim = make_roll(5000 + seed, random_faults=10 + seed % 16, rig=Rig(false_per_frame=fp))
            rep = grade_roll(sim.request)
            tp = true_points(sim)
            err.append(sum(rep.grade.points) / 2 - tp)
            truth_fail = fourpoint.per_100(tp, sim.request.width_mm, sim.request.length_mm) > LIMIT
            ok += (
                rep.grade.verdict in ("PASS", "FAIL")
                and (rep.grade.verdict == "FAIL") == truth_fail
            )
            n += 1
        out[str(fp)] = {
            "verdict_correct": round(ok / n, 3),
            "points_mean_error": round(float(np.mean(err)), 2),
        }
    return out


PLACEMENT = {
    "photos as planned (10 % overlap)": {},
    "50 % overlap": {"overlap": 0.5},
    "scale off by 3 % per photo, 30 % overlap": {
        "overlap": 0.3,
        "scale_error": True,
        "rel_uncertainty": 0.03,
    },
    "photos placed 15 mm off (1 sigma), 30 % overlap": {"overlap": 0.3, "position_mm": 15.0},
    "photos placed 30 mm off (1 sigma), 30 % overlap": {"overlap": 0.3, "position_mm": 30.0},
    "20 % of photos sent twice": {"duplicate": 0.2},
}


def placement_sweep(seeds: int) -> dict:
    """Exact fault boxes, imperfect photo placement: does each fault count once?

    12 random faults, a warp streak and two loom stops (which cross the streak) per roll.
    "over" means the low end of the points interval is above the truth: something counted
    twice. "under": the high end is below it: separate faults were joined.
    """
    out = {}
    for name, knobs in PLACEMENT.items():
        rig = Rig(miss=0.0, false_per_frame=0.0, jitter_mm=1.0, **knobs)
        inside = over = under = 0
        extra = []
        for seed in range(seeds):
            sim = make_roll(7000 + seed, random_faults=12, warp_line=True, stops=2, rig=rig)
            rep = grade_roll(sim.request, seed=seed)
            tp = true_points(sim)
            lo, hi = rep.grade.points
            inside += lo <= tp <= hi
            over += lo > tp
            under += hi < tp
            extra.append(len(rep.defects) - len(sim.truth))
        out[name] = {
            "truth_in_points_interval": round(inside / seeds, 3),
            "counted_twice_over": round(over / seeds, 3),
            "joined_under": round(under / seeds, 3),
            "defects_found_minus_true_mean": round(float(np.mean(extra)), 2),
        }
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seeds", type=int, default=50)
    ap.add_argument("--out", type=Path, default=Path("docs/roll_eval.json"))
    args = ap.parse_args()
    res = run(args.seeds)
    res["false_alarm_sweep (false regions per photo -> verdict)"] = false_alarm_sweep(args.seeds)
    res["placement_sweep (exact boxes, imperfect photo placement)"] = placement_sweep(args.seeds)
    args.out.write_text(json.dumps(res, indent=2) + "\n")
    for rig, rows in res.items():
        print(f"\n{rig}")
        if rig.startswith(("false_alarm", "placement")):
            print(json.dumps(rows, indent=1))
            continue
        print(
            "| scenario | cause found | false diagnosis | truth in points interval |"
            " verdict right / borderline / wrong / low coverage | period err mm | machine named |"
        )
        print("|---|---|---|---|---|---|---|")
        for name, r in rows.items():
            print(
                f"| {name} | {r['cause_found']} | {r['false_machine_diagnosis']} |"
                f" {r['points_interval_contains_truth']} | {r['verdict_correct']} /"
                f" {r['verdict_borderline']} / {r['verdict_wrong']} /"
                f" {r['verdict_insufficient_coverage']} |"
                f" {r['period_abs_error_mm']} | {r['machine_named']} |"
            )


if __name__ == "__main__":
    main()
