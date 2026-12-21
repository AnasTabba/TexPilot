"""Scale-from-weave on synthetic cloth: how often it is right, wrong, or refuses.

    .venv/bin/python scripts/eval_weave_scale.py [--out docs/weave_scale_eval.json]

Every photo gets a rough guess of its width on the cloth, off by a random factor between 0.8
and 1.25 (the method requires one: the photo alone cannot tell threads from a beat pattern).
Both counts are declared. "Right" means the true scale is within two of the reported
uncertainties.

* grid: six weaves x nine thread spacings (1.8 to 20 pixels per thread) x clean or degraded
  (2 deg tilt, blur, JPEG 80, uneven light). This is the set the method was tuned on.
* held_out: 360 random photos (three seeds, never used while tuning): random weave, 150-320
  ppi, 1.5-16 px per thread, +-5 deg tilt, uneven spacing, thick yarns, noise, and on 60 %
  of them blur, JPEG and uneven light.

Synthetic cloth, not phone photos of real cloth: it tests the method's logic and its
refusals, not real-world accuracy.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tests"))

from fabric_sim import WEAVES as ALL_WEAVES  # noqa: E402
from fabric_sim import degrade, render  # noqa: E402

from services.inspection.weave_scale import MIN_PERIOD_PX, scale_from_weave  # noqa: E402
from services.vision.errors import UnsupportedImage  # noqa: E402

WEAVES = ("plain", "2/1 twill", "3/1 twill", "2/2 twill", "5-satin", "basket 2x2")
PERIODS = (1.8, 2.2, 2.6, 3.2, 4.0, 5.5, 8.0, 12.0, 20.0)
PPI = 254
GUESS = (0.8, 1.25)  # how far off the rough width guess may be
HELD_OUT_SEEDS = (123, 999, 4242)


def _guess(rng: np.random.Generator) -> float:
    return float(np.exp(rng.uniform(np.log(GUESS[0]), np.log(GUESS[1]))))


def _try(img, ends, picks, true, width_px, off):
    try:
        r = scale_from_weave(
            np.asarray(img),
            ends_per_inch=ends,
            picks_per_inch=picks,
            approx_frame_width_mm=width_px * true * off,
        )
    except UnsupportedImage:
        return "refused", None
    err = r["mm_per_px"] / true - 1
    return ("right" if abs(err) <= 2 * r["rel_uncertainty"] else "wrong"), round(err, 4)


def grid() -> list:
    rng = np.random.default_rng(1)
    rows = []
    for weave in WEAVES:
        for period in PERIODS:
            for degraded in (False, True):
                ends = PPI / period
                picks = ends * 0.85
                img = render(weave, ends, picks, PPI, size=1600, angle=2.0 if degraded else 0.0)
                if degraded:
                    img = degrade(img, blur=0.8, jpeg=80, light=0.2)
                out, err = _try(img, ends, picks, 25.4 / PPI, 1600, _guess(rng))
                rows.append((weave, period, degraded, out, err))
    return rows


def held_out(seed: int, n: int = 120) -> list:
    rng = np.random.default_rng(seed)
    rows = []
    for i in range(n):
        weave = str(rng.choice(list(ALL_WEAVES)))
        ppi = float(rng.uniform(150, 320))
        period = float(rng.uniform(1.5, 16))
        ends = ppi / period
        picks = ends * float(rng.uniform(0.7, 1.1))
        img = render(
            weave,
            ends,
            picks,
            ppi,
            size=1400,
            angle=float(rng.uniform(-5, 5)),
            jitter=float(rng.uniform(0, 0.12)),
            thick=float(rng.uniform(0, 0.3)),
            seed=i,
            noise=int(rng.integers(5, 25)),
        )
        if rng.random() < 0.6:
            img = degrade(
                img,
                blur=float(rng.uniform(0, 1.3)),
                jpeg=int(rng.integers(55, 95)),
                light=float(rng.uniform(0, 0.35)),
            )
        finest = min(ppi / ends, ppi / picks)
        out, err = _try(img, ends, picks, 25.4 / ppi, 1400, _guess(rng))
        rows.append((weave, round(finest, 2), None, out, err))
    return rows


def _tally(sel) -> dict:
    out = {"right": 0, "wrong": 0, "refused": 0}
    for r in sel:
        out[r[3]] += 1
    return out


def _summary(rows) -> dict:
    return {
        "photos": len(rows),
        "resolvable (>= 3 px per thread)": _tally([r for r in rows if r[1] >= MIN_PERIOD_PX]),
        "too fine (< 3 px per thread)": _tally([r for r in rows if r[1] < MIN_PERIOD_PX]),
        "accepted": _tally([r for r in rows if r[3] != "refused"]),
        "median_abs_error_when_right": float(
            np.median([abs(r[4]) for r in rows if r[3] == "right"])
        ),
        "wrong": [r for r in rows if r[3] == "wrong"],
    }


def run() -> dict:
    held = [r for s in HELD_OUT_SEEDS for r in held_out(s)]
    return {
        "rough_width_guess_off_by": list(GUESS),
        "grid": _summary(grid()),
        "held_out": _summary(held),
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
