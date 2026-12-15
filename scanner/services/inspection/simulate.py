"""Synthetic rolls with known faults and known causes, photographed by a simulated rig.

Used by the tests and by scripts/eval_roll.py. A simulated roll is not a real roll: it checks
that the geometry, the four-point arithmetic and the cause tests do what they claim when the
fault boxes are noisy, split across photos, sometimes missed and sometimes false. It says
nothing about how well the fault model sees real faults; that needs labelled factory rolls.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from services.inspection import fourpoint
from services.inspection.schemas import (
    FrameRegion,
    FrameScale,
    Machine,
    RollFrame,
    RollRequest,
)


@dataclass
class TrueDefect:
    box: tuple[float, float, float, float]  # mm on the roll
    cause: str  # random | roller | warp | stop | selvedge | burst
    type: str | None = None


@dataclass
class Rig:
    frame_mm: tuple[float, float] = (500.0, 400.0)  # what one photo covers (across, along)
    overlap: float = 0.1  # along the roll, between consecutive photos
    jitter_mm: float = 2.0  # box edge noise, 1 sigma
    miss: float = 0.05  # chance a fault is missed in one photo
    false_per_frame: float = 0.02  # spurious small regions per photo
    rel_uncertainty: float = 0.01
    skip: float = 0.0  # chance a photo is unusable (blur, glare): not inspected
    # Off by default, so the default rigs draw the same random numbers as before.
    scale_error: bool = False  # each photo's true scale is off by N(0, rel_uncertainty)
    position_mm: float = 0.0  # error of each photo's start_mm, 1 sigma (encoder slip, hand-held)
    duplicate: float = 0.0  # chance a photo is sent twice (a retake both kept)
    drop: float = 0.0  # chance a photo is never sent at all (the gap is just missing)


@dataclass
class SimRoll:
    request: RollRequest
    truth: list[TrueDefect]
    period_mm: float | None = None
    machines: list[Machine] = field(default_factory=list)


def _spot(rng, x, y, size):
    w, h = size * rng.uniform(0.5, 1.0), size * rng.uniform(0.5, 1.0)
    return (x - w / 2, y - h / 2, x + w / 2, y + h / 2)


def make_roll(
    seed: int,
    *,
    width_mm: float = 1500.0,
    length_mm: float = 30_000.0,
    random_faults: int = 8,
    roller_period: float | None = None,
    warp_line: bool = False,
    stops: int = 0,
    selvedge: int = 0,
    burst: int = 0,
    construction: str = "woven",
    rig: Rig | None = None,
) -> SimRoll:
    rng = np.random.default_rng(seed)
    rig = rig or Rig()
    truth: list[TrueDefect] = []
    m = 10.0
    for _ in range(random_faults):
        size = rng.choice([20.0, 60.0, 110.0, 180.0, 260.0], p=[0.45, 0.25, 0.15, 0.1, 0.05])
        truth.append(
            TrueDefect(
                _spot(
                    rng,
                    rng.uniform(m + size, width_mm - m - size),
                    rng.uniform(size, length_mm - size),
                    size,
                ),
                "random",
            )
        )
    machines = []
    if roller_period:
        x = rng.uniform(200, width_mm - 200)
        y = rng.uniform(50, roller_period)
        while y < length_mm - 50:
            truth.append(TrueDefect(_spot(rng, x, y, 25.0), "roller"))
            y += roller_period
        machines = [
            Machine(name="calender roll 2", circumference_mm=roller_period),
            Machine(name="padder roll", circumference_mm=roller_period * 1.37),
        ]
    if warp_line:
        x = rng.uniform(100, width_mm - 100)
        y0 = rng.uniform(0, length_mm / 2)
        y1 = min(length_mm, y0 + rng.uniform(1500, 5000))
        truth.append(TrueDefect((x - 2, y0, x + 2, y1), "warp"))
    for _ in range(stops):
        y = rng.uniform(100, length_mm - 100)
        truth.append(TrueDefect((0.0, y - 4, width_mm, y + 4), "stop"))
    for _ in range(selvedge):
        x = rng.choice([rng.uniform(3, 20), rng.uniform(width_mm - 20, width_mm - 3)])
        truth.append(TrueDefect(_spot(rng, x, rng.uniform(50, length_mm - 50), 20.0), "selvedge"))
    if burst:
        y = rng.uniform(1000, length_mm - 1500)
        for _ in range(burst):
            truth.append(
                TrueDefect(
                    _spot(rng, rng.uniform(100, width_mm - 100), y + rng.uniform(0, 800), 30.0),
                    "burst",
                )
            )

    fw, fh = rig.frame_mm
    step = fh * (1 - rig.overlap)
    cols = int(np.ceil(width_mm / fw))
    frames: list[RollFrame] = []
    n = 0
    y = 0.0
    while y < length_mm:
        for c in range(cols):
            x_off = min(c * fw, max(0.0, width_mm - fw))
            # The photo truly covers (tw, th) from (x_off, y); the grader is told (fw, fh) from
            # (x_off, y + dy). Both equal unless the rig's scale or position errors are on.
            e = rng.normal(0, rig.rel_uncertainty) if rig.scale_error else 0.0
            tw, th = fw * (1 + e), fh * (1 + e)
            dy = rng.normal(0, rig.position_mm) if rig.position_mm else 0.0
            regions = []
            for t in truth:
                x0, y0, x1, y1 = t.box
                ix0, iy0 = max(x0, x_off), max(y0, y)
                ix1, iy1 = min(x1, x_off + tw), min(y1, y + th)
                if ix1 <= ix0 or iy1 <= iy0 or rng.random() < rig.miss:
                    continue
                j = rng.normal(0, rig.jitter_mm, 4)
                bx = sorted(((ix0 - x_off + j[0]) / tw, (ix1 - x_off + j[2]) / tw))
                by = sorted(((iy0 - y + j[1]) / th, (iy1 - y + j[3]) / th))
                regions.append(
                    FrameRegion(
                        box=(bx[0], by[0], bx[1], by[1]), score=float(rng.uniform(0.5, 1.0))
                    )
                )
            for _ in range(rng.poisson(rig.false_per_frame)):
                cx, cy, s = rng.uniform(0.05, 0.95), rng.uniform(0.05, 0.95), 0.02
                regions.append(FrameRegion(box=(cx - s, cy - s, cx + s, cy + s), score=0.4))
            usable = rng.random() >= rig.skip
            copies = 1
            if rig.drop and rng.random() < rig.drop:
                copies = 0
            elif rig.duplicate and rng.random() < rig.duplicate:
                copies = 2
            for k in range(copies):
                frames.append(
                    RollFrame(
                        frame_id=f"F{n}" if k == 0 else f"F{n}-retake",
                        start_mm=max(0.0, y + dy),
                        x_offset_mm=x_off,
                        position_uncertainty_mm=rig.position_mm,
                        scale=FrameScale(
                            frame_mm=(fw, fh), rel_uncertainty=rig.rel_uncertainty, source="rig"
                        ),
                        regions=regions if usable else [],
                        capture_ok=usable,
                    )
                )
            n += 1
        y += step
    req = RollRequest(
        roll_id=f"sim-{seed}",
        width_mm=width_mm,
        length_mm=length_mm,
        construction=construction,
        machines=machines,
        frames=frames,
    )
    return SimRoll(req, truth, roller_period, machines)


def true_points(sim: SimRoll, units: str = "imperial") -> int:
    """Four-point total from the true defects (exact lengths), capped per linear unit."""
    req = sim.request
    unit = fourpoint.unit_mm(units)
    n_units = int(np.ceil(req.length_mm / unit))
    sums = np.zeros(n_units, int)
    for t in sim.truth:
        x0, y0, x1, y1 = t.box
        w, h = x1 - x0, y1 - y0
        full = w >= 0.9 * req.width_mm
        length = float(np.hypot(w, h))  # a filled rectangle's longest extent is its diagonal
        if fourpoint.is_long(h, units) and not full:
            for k in range(int(y0 // unit), int((y1 - 1e-6) // unit) + 1):
                sums[min(k, n_units - 1)] += fourpoint.CAP
            continue
        p = fourpoint.defect_points(length, full_width=full, units=units)
        sums[min(int(((y0 + y1) / 2) // unit), n_units - 1)] += p
    return int(np.minimum(sums, fourpoint.CAP).sum())
