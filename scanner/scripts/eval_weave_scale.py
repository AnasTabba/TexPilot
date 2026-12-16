"""Scale-from-weave on synthetic cloth: how often it is right, wrong, or refuses.

    .venv/bin/python scripts/eval_weave_scale.py [--out docs/weave_scale_eval.json]

Six weaves x nine thread spacings (1.8 to 20 pixels per thread) x clean or degraded (2 deg
tilt, blur, JPEG 80, uneven light), both counts declared, no expected scale. "Right" means the
true scale is within two of the reported uncertainties. Synthetic cloth, not phone photos of
real cloth: it tests the method's logic and its refusals, not real-world accuracy.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tests"))

from fabric_sim import degrade, render  # noqa: E402

from services.inspection.weave_scale import MIN_PERIOD_PX, scale_from_weave  # noqa: E402
from services.vision.errors import UnsupportedImage  # noqa: E402

WEAVES = ("plain", "2/1 twill", "3/1 twill", "2/2 twill", "5-satin", "basket 2x2")
PERIODS = (1.8, 2.2, 2.6, 3.2, 4.0, 5.5, 8.0, 12.0, 20.0)
PPI = 254


def run() -> dict:
    rows = []
    for weave in WEAVES:
        for period in PERIODS:
            for degraded in (False, True):
                ends = PPI / period
                picks = ends * 0.85
                img = render(weave, ends, picks, PPI, size=1600, angle=2.0 if degraded else 0.0)
                if degraded:
                    img = degrade(img, blur=0.8, jpeg=80, light=0.2)
                true = 25.4 / PPI
                try:
                    r = scale_from_weave(np.asarray(img), ends_per_inch=ends, picks_per_inch=picks)
                    err = r["mm_per_px"] / true - 1
                    outcome = "right" if abs(err) <= 2 * r["rel_uncertainty"] else "wrong"
                    rows.append((weave, period, degraded, outcome, round(err, 4)))
                except UnsupportedImage:
                    rows.append((weave, period, degraded, "refused", None))

    def tally(sel):
        out = {"right": 0, "wrong": 0, "refused": 0}
        for r in sel:
            out[r[3]] += 1
        return out

    resolvable = [r for r in rows if r[1] >= MIN_PERIOD_PX]
    too_fine = [r for r in rows if r[1] < MIN_PERIOD_PX]
    accepted = [r for r in rows if r[3] != "refused"]
    return {
        "photos": len(rows),
        "resolvable (>= 3 px per thread)": tally(resolvable),
        "too fine (< 3 px per thread)": tally(too_fine),
        "accepted": tally(accepted),
        "median_abs_error_when_right": float(
            np.median([abs(r[4]) for r in rows if r[3] == "right"])
        ),
        "wrong": [r for r in rows if r[3] == "wrong"],
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=Path("docs/weave_scale_eval.json"))
    args = ap.parse_args()
    res = run()
    args.out.write_text(json.dumps(res, indent=2) + "\n")
    print(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
