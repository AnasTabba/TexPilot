"""Compare ways of turning the pattern check's per-channel scores into one photo score.

    .venv/bin/python scripts/pattern_rule_search.py ROWS.csv [--target 0.05]

ROWS.csv needs, per photo: source, label (0 clean, 1 defect), usable, error and channels, the
JSON of ``PatternBreak.channels`` ({channel: [strongest, second] tail scores}). The real-photo
Kaggle run writes it once its runner records that field. Each rule is judged as the hint
threshold is: for each source, the threshold is chosen on the others (lowest keeping their
clean false alarms at or under --target) and measured on the source left out. A rule is only
better if it flags more defect photos at the same held-out false-alarm rate.
"""

from __future__ import annotations

import argparse
import csv
import json
from collections import defaultdict

CH = ("L", "a", "b", "E", "N", "R")


def _top(c: dict, names=CH) -> list[float]:
    return sorted((c[n][0] for n in names if n in c), reverse=True)


def _without(c: dict, x: str) -> float:
    return max(_top(c, [n for n in CH if n != x]) or [0.0])


RULES = {
    "max (today)": lambda c: max(_top(c) or [0.0]),
    **{f"max without {x}": (lambda c, x=x: _without(c, x)) for x in CH},
    "second channel (two must agree)": lambda c: (_top(c) + [0.0, 0.0])[1],
    "max minus own runner-up": lambda c: max(
        (c[n][0] - c[n][1] for n in CH if n in c), default=0.0
    ),
    "max, only if it stands 1 above its runner-up": lambda c: max(
        (c[n][0] for n in CH if n in c and c[n][0] - c[n][1] >= 1.0), default=0.0
    ),
    "sum of top two channels": lambda c: sum((_top(c) + [0.0, 0.0])[:2]),
}


def held_out(rows, key, target):
    srcs = sorted({r["source"] for r in rows})
    grid = sorted({round(r[key], 2) for r in rows})
    tot = defaultdict(float)
    for s in srcs:
        train = [r for r in rows if r["source"] != s]
        clean = sorted(r[key] for r in train if r["label"] == 0)
        if not clean:
            continue
        t = next((g for g in grid if sum(x > g for x in clean) <= target * len(clean)), grid[-1])
        for r in rows:
            if r["source"] == s:
                k = "fa" if r["label"] == 0 else "fl"
                tot[k] += r[key] > t
                tot["n" + k] += 1
    return tot["fa"] / max(1, tot["nfa"]), tot["fl"] / max(1, tot["nfl"])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("rows")
    ap.add_argument("--target", type=float, default=0.05)
    a = ap.parse_args()
    rows = []
    with open(a.rows, newline="") as f:
        for r in csv.DictReader(f):
            if str(r.get("usable")) != "True" or r.get("error") or not r.get("channels"):
                continue
            c = json.loads(r["channels"])
            row = {"source": r.get("source") or r.get("kind"), "label": int(r["label"])}
            row.update({name: float(fn(c)) for name, fn in RULES.items()})
            rows.append(row)
    print(f"{len(rows)} photos; held-out false alarms target {a.target:.0%}")
    print("rule | held-out false alarms | flagged on defect")
    for name in RULES:
        fa, fl = held_out(rows, name, a.target)
        print(f"{name} | {fa:.1%} | {fl:.1%}")


if __name__ == "__main__":
    main()
