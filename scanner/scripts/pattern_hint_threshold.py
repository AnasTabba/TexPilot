"""Choose the pattern-hint threshold from a real-photo run, checked source by source.

    .venv/bin/python scripts/pattern_hint_threshold.py \
        docs/pattern-break-real/2026-12-16/pattern_break_real_rows.csv [--target 0.05]

For each source, the threshold is chosen on all the other sources (the lowest that keeps
their clean-photo false alarms at or under the target) and then measured on the source left
out, so no source grades a threshold it helped choose. Prints the per-source results, the
pooled held-out rates, and the rates on all photos for a few thresholds.
"""

from __future__ import annotations

import argparse
import csv
from collections import defaultdict

GRID = [x / 10 for x in range(15, 100)]


def rates(rows, t):
    clean = [r["score"] for r in rows if r["label"] == 0]
    bad = [r["score"] for r in rows if r["label"] == 1]
    fa = sum(s > t for s in clean) / len(clean) if clean else None
    fl = sum(s > t for s in bad) / len(bad) if bad else None
    return fa, fl, len(clean), len(bad)


def choose(rows, target):
    return min(t for t in GRID if rates(rows, t)[0] <= target)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("rows")
    ap.add_argument("--target", type=float, default=0.05)
    a = ap.parse_args()
    with open(a.rows, newline="") as f:
        rows = [
            {"source": r["source"], "label": int(r["label"]), "score": float(r["score"])}
            for r in csv.DictReader(f)
            if r["usable"] == "True" and not r["error"]
        ]
    by = defaultdict(list)
    for r in rows:
        by[r["source"]].append(r)
    tot = defaultdict(float)
    print("source | threshold | false alarms | flagged on defect")
    for src, test in sorted(by.items()):
        t = choose([r for r in rows if r["source"] != src], a.target)
        fa, fl, nc, nb = rates(test, t)
        tot["fa"] += (fa or 0) * nc
        tot["nc"] += nc
        tot["fl"] += (fl or 0) * nb
        tot["nb"] += nb
        f = lambda x, n: "n/a" if x is None else f"{100 * x:.1f}% of {n}"  # noqa: E731
        print(f"{src} | {t} | {f(fa, nc)} | {f(fl, nb)}")
    print(
        f"held out, pooled: false alarms {100 * tot['fa'] / tot['nc']:.1f}%, "
        f"flagged on defect {100 * tot['fl'] / tot['nb']:.1f}%"
    )
    for t in (1.9, 3.5, choose(rows, a.target), 6.0):
        fa, fl, _, _ = rates(rows, t)
        print(f"all photos at {t}: false alarms {100 * fa:.1f}%, flagged on defect {100 * fl:.1f}%")


if __name__ == "__main__":
    main()
