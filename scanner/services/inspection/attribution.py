"""Which machine or process a roll's defect pattern points to.

A single fault says little about its cause. Where the faults sit on the roll says a lot, and
web-inspection systems have used this for decades (e.g. US 7,797,133, 3M: a fault repeating at
the same cross-web position every N mm is a damaged roller of circumference N):

* repeating   same position across the width, a constant spacing along the length: a roller,
              cylinder or drum marks the cloth once per turn. spacing = circumference, so the
              diameter is spacing / pi, and a factory list of rollers names the one;
* lengthwise  a line along the length at one position: a warp end (woven: broken, tight or
              wrongly drawn end, reed mark) or a needle line (knit: bent or damaged needle);
* widthwise   a mark across the width: a loom stop or start-up (weft bar) or a knit course mark;
* selvedge    faults crowding the edges: edge tension, temples, curling in finishing;
* cluster     a burst within one linear unit: something happened at that point of production;
* scattered   none of the above: yarn faults and contamination, no single machine.

Every statistical finding carries a p-value: the chance that the same number of faults placed
at random on the same cloth would show at least as strong a pattern. Only p < ALPHA is reported,
so a roll of random faults rarely gets a false machine diagnosis (measured in DEPTH.md).
"""

from __future__ import annotations

import math

import numpy as np

from services.inspection.schemas import Finding, Machine, RollDefect

ALPHA = 0.01
MIN_PERIOD_MM = 60.0
SIMS = 200
STOP_HITS = 5
#: A repeat needs at least this many faults in phase: three can line up by chance easily.
MIN_REPEATS = 4
#: Shape thresholds: a "line" is at least this many times longer than it is wide.
ELONGATION = 3.0
LINE_MIN_MM = 150.0
WIDTHWISE_SHARE = 0.6


def _centre(d: RollDefect) -> tuple[float, float]:
    x0, y0, x1, y1 = d.box_mm
    return (x0 + x1) / 2, (y0 + y1) / 2


def _size(d: RollDefect) -> tuple[float, float]:
    x0, y0, x1, y1 = d.box_mm
    return x1 - x0, y1 - y0


def _lanes(xs: np.ndarray, tol: float) -> list[np.ndarray]:
    """Indices grouped by across position: consecutive sorted x within ``tol``."""
    if xs.size == 0:
        return []
    order = np.argsort(xs)
    lanes, cur = [], [order[0]]
    for a, b in zip(order[:-1], order[1:], strict=True):
        if xs[b] - xs[a] <= tol:
            cur.append(b)
        else:
            lanes.append(np.array(cur))
            cur = [b]
    lanes.append(np.array(cur))
    return lanes


def _phase_members(y: np.ndarray, p: float, tol: float) -> np.ndarray:
    """Indices of the faults sharing the most common phase modulo ``p``, one per turn."""
    phase = np.mod(y, p)
    # Circular distance of every phase to every other; the anchor with most neighbours wins.
    d = np.abs(phase[:, None] - phase[None, :])
    d = np.minimum(d, p - d)
    anchor = int(np.argmax((d <= tol).sum(axis=1)))
    near = np.flatnonzero(d[anchor] <= tol)
    turns = np.floor((y[near] - phase[anchor] + p / 2) / p)
    keep = {}
    for i, t in zip(near, turns, strict=True):
        off = abs((y[i] - phase[anchor]) - t * p)
        if t not in keep or off < keep[t][0]:
            keep[t] = (off, i)
    return np.array(sorted(i for _, i in keep.values()), int)


def _best_chain(ys: np.ndarray, max_period: float) -> tuple[int, float, list[int]]:
    """Most faults that share one position modulo a period (a roller marking once per turn,
    turns may be missed). Returns (members, period, member indices into ys)."""
    n = ys.size
    if n < 3:
        return 0, 0.0, []
    y = np.asarray(ys, float)
    # Candidate periods: spacings to the next few faults (a roller's turns are neighbours,
    # with up to two turns missed); all pairs would cost n^2 candidates for nothing.
    ys_sorted = np.sort(y)
    diffs = np.concatenate([ys_sorted[k:] - ys_sorted[:-k] for k in range(1, min(n, 5))])
    cands = np.concatenate([diffs / k for k in (1, 2, 3)])
    cands = np.unique(np.round(cands[(cands >= MIN_PERIOD_MM) & (cands <= max_period)] * 2) / 2)
    best = (0, 0.0, np.array([], int))
    for p in cands:
        tol = max(6.0, 0.015 * p)
        members = _phase_members(y, p, tol)
        if members.size < 3:
            continue
        # Refine the period on the members (y = y0 + turn * p), then count again.
        ym = y[members]
        turns = np.round((ym - ym[0]) / p)
        if np.ptp(turns) > 0:
            p2 = float(np.polyfit(turns, ym, 1)[0])
            if MIN_PERIOD_MM <= p2 <= max_period:
                m2 = _phase_members(y, p2, max(6.0, 0.015 * p2))
                if m2.size >= members.size:
                    p, members = p2, m2
        if members.size > best[0] or (members.size == best[0] and p < best[1]):
            best = (int(members.size), float(p), members)
    if best[0] < 3:
        return best[0], best[1], []
    # A fraction of the true period (p/2, p/3) also lines up every fault, plus chance ones.
    # Take the longest multiple that still keeps almost all of them.
    size, period, members = best
    for k in range(2, 9):
        q = best[1] * k
        if q > max_period:
            break
        m = _phase_members(y, q, max(6.0, 0.015 * q))
        if m.size >= 3 and m.size >= 0.85 * best[0]:
            size, period, members = int(m.size), q, m
    return size, period, [int(i) for i in members]


def _strongest_repeat(xs, ys, lane_tol, max_period, need: int = 3):
    """Best chain over lanes anchored on each fault: the faults within ``lane_tol`` of its across
    position (a fixed window, so dense random faults cannot chain into one wide lane)."""
    best = (0, 0.0, [], 0.0)
    seen: set[tuple[int, ...]] = set()
    for x in xs:
        lane = np.flatnonzero(np.abs(xs - x) <= lane_tol)
        key = tuple(lane.tolist())
        if lane.size < max(3, need) or key in seen:
            continue
        seen.add(key)
        n, period, members = _best_chain(ys[lane], max_period)
        if n > best[0]:
            best = (n, period, [int(lane[m]) for m in members], float(np.median(xs[lane])))
    return best


def _repeat_p(n_obs, count, width, y_range, lane_tol, max_period, rng) -> float:
    """Monte Carlo p-value, stopped early once it clearly exceeds ALPHA (Besag and Clifford's
    sequential test: after ``STOP_HITS`` chance matches the estimate is already far above it)."""
    hits = 0
    for i in range(SIMS):
        xs = rng.uniform(0, width, count)
        ys = rng.uniform(*y_range, count)
        if _strongest_repeat(xs, ys, lane_tol, max_period, need=n_obs)[0] >= n_obs:
            hits += 1
            if hits >= STOP_HITS:
                return hits / (i + 1)
    return (hits + 1) / (SIMS + 1)


def _binom_tail(k: int, n: int, q: float) -> float:
    return float(sum(math.comb(n, i) * q**i * (1 - q) ** (n - i) for i in range(k, n + 1)))


def _poisson_tail(k: int, lam: float) -> float:
    if lam <= 0:
        return 0.0 if k > 0 else 1.0
    return float(1 - sum(math.exp(-lam) * lam**i / math.factorial(i) for i in range(k)))


def _machine(period: float, machines: list[Machine]) -> str | None:
    best, err = None, None
    for m in machines:
        e = abs(period - m.circumference_mm) / m.circumference_mm
        if e <= 0.03 and (err is None or e < err):
            best, err = m.name, e
    return best


def analyse(
    defects: list[RollDefect],
    *,
    width_mm: float,
    inspected: tuple[float, float],
    construction: str = "woven",
    machines: list[Machine] | None = None,
    seed: int = 0,
) -> list[Finding]:
    machines = machines or []
    rng = np.random.default_rng(seed)
    findings: list[Finding] = []
    y_lo, y_hi = inspected
    span = max(y_hi - y_lo, 1.0)
    woven = construction == "woven"

    lines, marks, spots = [], [], []
    for d in defects:
        w, h = _size(d)
        if d.full_width or (w >= WIDTHWISE_SHARE * width_mm and w >= ELONGATION * h):
            marks.append(d)
        elif h >= ELONGATION * max(w, 1.0) and h >= LINE_MIN_MM:
            lines.append(d)
        else:
            spots.append(d)

    # Lengthwise lines, grouped by across position.
    if lines:
        xs = np.array([_centre(d)[0] for d in lines])
        for lane in _lanes(xs, max(15.0, 0.01 * width_mm)):
            group = [lines[i] for i in lane]
            x = float(np.median(xs[lane]))
            total = sum(_size(d)[1] for d in group)
            cause = (
                "a warp end: broken, tight or wrongly drawn end, or a reed mark"
                if woven
                else "a needle line: a bent or damaged needle (or sinker) at that position"
            )
            findings.append(
                Finding(
                    kind="lengthwise_line",
                    message=(
                        f"A line along the length {x:.0f} mm from the left edge, "
                        f"{total / 1000:.2f} m in total."
                    ),
                    likely_cause=cause,
                    defect_ids=[d.defect_id for d in group],
                    position_mm=round(x, 1),
                )
            )

    # Widthwise marks.
    for d in marks:
        y = _centre(d)[1]
        cause = (
            "a loom stop or restart (weft bar or start-up mark)"
            if woven
            else "a course mark: yarn tension or feeder change"
        )
        findings.append(
            Finding(
                kind="widthwise_mark",
                message=f"A mark across the width at {y / 1000:.2f} m.",
                likely_cause=cause,
                defect_ids=[d.defect_id],
                position_mm=round(y, 1),
            )
        )

    explained: set[str] = set()
    if len(spots) >= 3:
        xs = np.array([_centre(d)[0] for d in spots])
        ys = np.array([_centre(d)[1] for d in spots])
        lane_tol = max(15.0, 0.01 * width_mm)
        max_period = span / 2
        n, period, members, x = _strongest_repeat(xs, ys, lane_tol, max_period)
        if n >= MIN_REPEATS:
            p = _repeat_p(n, len(spots), width_mm, (y_lo, y_hi), lane_tol, max_period, rng)
            if p < ALPHA:
                name = _machine(period, machines)
                diameter = period / math.pi
                where = f"likely {name}" if name else f"a roller about {diameter:.0f} mm across"
                findings.append(
                    Finding(
                        kind="repeating",
                        message=(
                            f"{n} faults repeat every {period:.0f} mm, {x:.0f} mm from the left "
                            f"edge: {where}."
                        ),
                        likely_cause=(
                            "a roller, cylinder or drum marking the cloth once per turn "
                            "(damage, a stuck deposit or a wound fibre at that point)"
                        ),
                        defect_ids=[spots[i].defect_id for i in members],
                        position_mm=round(x, 1),
                        period_mm=round(period, 1),
                        roller_diameter_mm=round(diameter, 1),
                        machine=name,
                        p_value=round(p, 4),
                    )
                )
                explained |= {spots[i].defect_id for i in members}

    rest = [d for d in spots if d.defect_id not in explained]

    # Selvedge: more faults in the edge bands than their share of the width explains.
    band = max(25.0, 0.03 * width_mm)
    edge = [d for d in rest if _centre(d)[0] <= band or _centre(d)[0] >= width_mm - band]
    q = min(1.0, 2 * band / width_mm)
    if len(edge) >= 3 and rest:
        p = _binom_tail(len(edge), len(rest), q)
        if p < ALPHA:
            findings.append(
                Finding(
                    kind="selvedge",
                    message=(
                        f"{len(edge)} of {len(rest)} faults sit within {band:.0f} mm of an edge."
                    ),
                    likely_cause="edge tension, temple marks, or edges curling in finishing",
                    defect_ids=[d.defect_id for d in edge],
                    p_value=round(p, 4),
                )
            )
            explained |= {d.defect_id for d in edge}
            rest = [d for d in rest if d.defect_id not in explained]

    # Clusters: a window of one metre along the length with far more faults than the roll's rate.
    if len(rest) >= 4:
        ys = np.sort([_centre(d)[1] for d in rest])
        window = 1000.0
        lam = len(rest) * window / span
        windows = max(1, int(math.ceil(span / window)))
        best = None
        for i, y0 in enumerate(ys):
            k = int(np.searchsorted(ys, y0 + window, side="right") - i)
            p = _poisson_tail(k, lam) * windows  # Bonferroni over the windows
            if k >= 4 and p < ALPHA and (best is None or p < best[0]):
                best = (p, y0, k)
        if best is not None:
            p, y0, k = best
            ids = [d.defect_id for d in rest if y0 <= _centre(d)[1] <= y0 + window]
            findings.append(
                Finding(
                    kind="cluster",
                    message=(
                        f"{k} faults within one metre from {y0 / 1000:.2f} m, against "
                        f"{lam:.1f} expected."
                    ),
                    likely_cause=(
                        "a short event in production at that length: a stop, contamination or "
                        "a handling mark; check the machine log for that point"
                    ),
                    defect_ids=ids,
                    position_mm=round(float(y0), 1),
                    p_value=round(min(1.0, p), 4),
                )
            )
            explained |= set(ids)
            rest = [d for d in rest if d.defect_id not in explained]

    if rest:
        findings.append(
            Finding(
                kind="scattered",
                message=f"{len(rest)} faults with no machine pattern.",
                likely_cause="yarn faults (slubs, knots, thick places) or contamination",
                defect_ids=[d.defect_id for d in rest],
            )
        )
    return findings
