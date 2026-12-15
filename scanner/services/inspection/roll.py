"""Grade a roll from its photos: place, merge, measure, score, cover, explain.

1. Each photo's fault regions are placed on the roll in millimetres (scale.py).
2. Regions from different photos that touch are one defect: the same fault seen in two
   overlapping photos, or a running fault that continues into the next photo. Regions inside
   one photo are never merged: the fault model already separated them.
3. A defect's length is its longest extent in the plane of the cloth. A box cannot say whether
   the fault runs along a side or across the diagonal, so the length is an interval from the
   longest side to the diagonal, widened by the scale's uncertainty. Every point total is
   therefore a (low, high) pair, and a roll whose limit falls inside it is BORDERLINE: the
   defects that move it are listed for a person to measure with a tape.
4. Four-point rules (fourpoint.py) per linear yard (or metre), capped at 4.
5. Coverage is measured on a 10 mm grid. Photos whose fault check did not run or whose capture
   failed are not inspected cloth: their area is a gap to re-shoot, not clean cloth, and it is
   left out of the points-per-area denominator.
6. attribution.py names the machine or process the pattern points to.
"""

from __future__ import annotations

import math

import numpy as np

from services.inspection import attribution, fourpoint
from services.inspection.scale import frame_extent, to_roll
from services.inspection.schemas import (
    Interval,
    LinearUnit,
    RollDefect,
    RollGrade,
    RollReport,
    RollRequest,
)

METHOD_VERSION = "roll-inspection-1"
#: Regions from different photos closer than this are one defect (box edges, mm).
JOIN_MM = 10.0
#: Absolute measurement error of a box edge on the cloth, in mm (fault-map resolution).
EDGE_MM = 1.0
#: A defect spanning this share of the width is a full-width defect (4 points).
FULL_WIDTH = 0.9
CELL_MM = 10.0
#: A row of the coverage grid counts as inspected when this share of the width is covered.
ROW_COVERED = 0.98


class _UnionFind:
    def __init__(self, n: int):
        self.parent = list(range(n))

    def find(self, i: int) -> int:
        while self.parent[i] != i:
            self.parent[i] = self.parent[self.parent[i]]
            i = self.parent[i]
        return i

    def union(self, a: int, b: int) -> None:
        self.parent[self.find(a)] = self.find(b)


def _touch(a, b, gap: float) -> bool:
    return a[0] - gap <= b[2] and b[0] - gap <= a[2] and a[1] - gap <= b[3] and b[1] - gap <= a[3]


def _raw_regions(req: RollRequest):
    """(box_mm, score, type, frame_id, frame_index, rel_uncertainty) for inspected photos."""
    out = []
    for i, frame in enumerate(req.frames):
        if not (frame.fault_checked and frame.capture_ok):
            continue
        for r in frame.regions:
            x0, y0, x1, y1 = to_roll(frame, r.box)
            x0, x1 = max(0.0, x0), min(req.width_mm, x1)
            if x1 <= x0:
                continue  # entirely off the cloth (photo wider than the roll)
            out.append(((x0, y0, x1, y1), r.score, r.type, frame.frame_id, i, frame.scale))
    return out


def _merge(raw):
    """Groups of raw regions that are one defect (different photos, touching)."""
    uf = _UnionFind(len(raw))
    order = sorted(range(len(raw)), key=lambda i: raw[i][0][1])
    for a_pos, a in enumerate(order):
        ay1 = raw[a][0][3]
        for b in order[a_pos + 1 :]:
            if raw[b][0][1] > ay1 + JOIN_MM:
                break
            if raw[a][4] != raw[b][4] and _touch(raw[a][0], raw[b][0], JOIN_MM):
                uf.union(a, b)
    groups: dict[int, list[int]] = {}
    for i in range(len(raw)):
        groups.setdefault(uf.find(i), []).append(i)
    return list(groups.values())


def _coverage(req: RollRequest, roll_len: float):
    """(covered grid, rows inspected) on CELL_MM cells over width x roll_len."""
    cols = max(1, math.ceil(req.width_mm / CELL_MM))
    rows = max(1, math.ceil(roll_len / CELL_MM))
    grid = np.zeros((rows, cols), bool)
    for frame in req.frames:
        if not (frame.fault_checked and frame.capture_ok):
            continue
        x0, y0, x1, y1 = frame_extent(frame)
        # A cell counts only when the photo covers it whole (floor/ceil inward).
        c0, c1 = math.ceil(x0 / CELL_MM - 1e-6), math.floor(min(x1, req.width_mm) / CELL_MM + 1e-6)
        r0, r1 = math.ceil(y0 / CELL_MM - 1e-6), math.floor(min(y1, roll_len) / CELL_MM + 1e-6)
        if x1 >= req.width_mm - 1e-6:
            c1 = cols  # reaching the selvedge covers the last, partial column
        if y1 >= roll_len - 1e-6:
            r1 = rows
        if c1 > c0 and r1 > r0:
            grid[r0:r1, c0:c1] = True
    return grid, grid.mean(axis=1) >= ROW_COVERED


def _gaps(rows_ok: np.ndarray, roll_len: float) -> list[Interval]:
    gaps, start = [], None
    for r, ok in enumerate(rows_ok):
        if not ok and start is None:
            start = r
        if ok and start is not None:
            gaps.append(Interval(start_mm=start * CELL_MM, end_mm=min(r * CELL_MM, roll_len)))
            start = None
    if start is not None:
        gaps.append(Interval(start_mm=start * CELL_MM, end_mm=roll_len))
    return gaps


def grade_roll(req: RollRequest, *, seed: int = 0) -> RollReport:
    units = req.units
    unit = fourpoint.unit_mm(units)
    ends = [frame_extent(f)[3] for f in req.frames]
    roll_len = req.length_mm or max(ends)
    notes: list[str] = []
    if req.length_mm and max(ends) > req.length_mm + JOIN_MM:
        notes.append("Some photos lie past the declared roll length; that part is ignored.")

    raw = _raw_regions(req)
    groups = _merge(raw)

    defects: list[dict] = []
    for g in groups:
        boxes = np.array([raw[i][0] for i in g])
        x0, y0 = boxes[:, 0].min(), boxes[:, 1].min()
        x1, y1 = boxes[:, 2].max(), boxes[:, 3].max()
        if y0 >= roll_len:
            continue
        y1 = min(y1, roll_len)
        frames = sorted({raw[i][3] for i in g})
        rel = max(raw[i][5].rel_uncertainty for i in g)
        w, h = x1 - x0, y1 - y0
        longest = max(w, h)
        member_max = max(max(b[2] - b[0], b[3] - b[1]) for b in boxes)
        lo = max(0.0, longest * (1 - 2 * rel) - 2 * EDGE_MM)
        hi = math.hypot(w, h) * (1 + 2 * rel) + 2 * EDGE_MM
        types = [raw[i][2] for i in g if raw[i][2]]
        defects.append(
            {
                "box": (float(x0), float(y0), float(x1), float(y1)),
                "length": (lo, hi),
                "along": (
                    max(0.0, h * (1 - 2 * rel) - 2 * EDGE_MM),
                    h * (1 + 2 * rel) + 2 * EDGE_MM,
                ),
                "continuous": len(frames) > 1 and longest > 1.2 * member_max,
                "full_width": w >= FULL_WIDTH * req.width_mm,
                "type": max(set(types), key=types.count) if types else None,
                "score": float(max(raw[i][1] for i in g)),
                "frames": frames,
            }
        )
    defects.sort(key=lambda d: (d["box"][1], d["box"][0]))

    grid, rows_ok = _coverage(req, roll_len)
    n_units = max(1, math.ceil(roll_len / unit))
    rows_per_unit = unit / CELL_MM
    unit_inspected = []
    for k in range(n_units):
        r0, r1 = int(round(k * rows_per_unit)), int(round((k + 1) * rows_per_unit))
        seg = rows_ok[r0 : max(r1, r0 + 1)]
        unit_inspected.append(bool(seg.size) and float(seg.mean()) >= 0.5)

    sums = np.zeros((2, n_units), int)  # low, high scenario
    out_defects: list[RollDefect] = []
    borderline: list[str] = []
    for n, d in enumerate(defects, start=1):
        did = f"D{n}"
        x0, y0, x1, y1 = d["box"]
        pts, yards = [], set()
        for s, length in enumerate(d["length"]):
            p = fourpoint.defect_points(
                length,
                defect_type=d["type"],
                full_width=d["full_width"],
                units=units,
                hole_rule=req.hole_rule,
            )
            along = d["along"][s]
            runs = fourpoint.is_long(along, units)
            if runs and not d["full_width"]:
                ks = range(int(y0 // unit), int(max(y0, y1 - 1e-6) // unit) + 1)
                for k in ks:
                    sums[s, min(k, n_units - 1)] += fourpoint.CAP
                    yards.add(min(k, n_units - 1))
                p = fourpoint.CAP
            else:
                k = min(int(((y0 + y1) / 2) // unit), n_units - 1)
                sums[s, k] += p
                yards.add(k)
            pts.append(p)
        if pts[0] != pts[1]:
            borderline.append(did)
        out_defects.append(
            RollDefect(
                defect_id=did,
                box_mm=d["box"],
                length_mm=(round(d["length"][0], 1), round(d["length"][1], 1)),
                points=(min(pts), max(pts)),
                continuous=d["continuous"],
                full_width=d["full_width"],
                type=d["type"],
                score=d["score"],
                frames=d["frames"],
                yards=sorted(yards),
            )
        )

    capped = np.minimum(sums, fourpoint.CAP)
    lo_total, hi_total = int(capped[0].sum()), int(max(capped[0].sum(), capped[1].sum()))
    coverage = float(grid.mean())
    inspected_len = coverage * roll_len
    per_lo = fourpoint.per_100(lo_total, req.width_mm, inspected_len, units)
    per_hi = fourpoint.per_100(hi_total, req.width_mm, inspected_len, units)
    if coverage < req.min_coverage or inspected_len <= 0:
        verdict = "INSUFFICIENT_COVERAGE"
    elif per_hi <= req.acceptance_points:
        verdict = "PASS"
    elif per_lo > req.acceptance_points:
        verdict = "FAIL"
    else:
        verdict = "BORDERLINE"

    not_inspected = [f.frame_id for f in req.frames if not (f.fault_checked and f.capture_ok)]
    self_rel = [
        f.frame_id
        for f in req.frames
        if f.reference == "self_relative" and f.fault_checked and f.capture_ok
    ]
    if self_rel:
        notes.append(
            f"{len(self_rel)} of {len(req.frames)} photos were judged against their own level, "
            "not a trained reference for this fabric: enrol the fabric for a firmer grade."
        )
    if req.hole_rule == "common":
        notes.append("Holes: trade rule (up to 1 in: 2 points, larger: 4), not in D5430's text.")
    notes.append(
        f"Acceptance limit {req.acceptance_points:g} is the buyer's choice, not the standard's."
    )
    notes.append("Face side only; defects hidden inside the cloth are not seen by a camera.")

    findings = attribution.analyse(
        out_defects,
        width_mm=req.width_mm,
        inspected=(0.0, roll_len),
        construction=req.construction,
        machines=req.machines,
        seed=seed,
    )
    nan_safe = lambda v: 0.0 if math.isnan(v) else round(v, 2)  # noqa: E731
    return RollReport(
        roll_id=req.roll_id,
        grade=RollGrade(
            verdict=verdict,
            points=(lo_total, hi_total),
            points_per_100=(nan_safe(per_lo), nan_safe(per_hi)),
            unit_area="100 sq yd" if units == "imperial" else "100 m2",
            acceptance_points=req.acceptance_points,
            inspected_length_mm=round(inspected_len, 1),
            coverage=round(coverage, 4),
            scheme=fourpoint.SCHEME,
        ),
        defects=out_defects,
        linear_units=[
            LinearUnit(
                index=k,
                points=(int(capped[0, k]), int(max(capped[0, k], capped[1, k]))),
                inspected=unit_inspected[k],
            )
            for k in range(n_units)
        ],
        findings=findings,
        gaps=_gaps(rows_ok, roll_len),
        borderline_defects=borderline,
        frames_used=len(req.frames) - len(not_inspected),
        frames_not_inspected=not_inspected,
        frames_self_relative=self_rel,
        notes=notes,
        method_version=METHOD_VERSION,
    )
