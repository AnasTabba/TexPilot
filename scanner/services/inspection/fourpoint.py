"""ASTM D5430 Option A, the four-point system, on measured defects.

From the standard's text (D5430-93, section 10.6 and Option A):

* a defect is scored by its length in the plane of the fabric: up to 3 in (75 mm) 1 point,
  over 3 to 6 in (150 mm) 2, over 6 to 9 in (230 mm) 3, over 9 in 4;
* no linear yard (or metre) carries more than 4 points, however many defects it has;
* every consecutive linear yard holding a continuous running defect over 9 in gets 4 points;
* a seam or other full-width defect gets 4 points;
* points per 100 sq yd = 3600 x points / (width in x length yd);
  per 100 m2 = 100 000 x points / (width mm x length m).

Not in the standard, and therefore options here: the acceptance limit (buyer and seller agree it;
40 per 100 sq yd is common) and the trade rule for holes (up to 1 in: 2 points, larger: 4).
"""

from __future__ import annotations

MM_PER_IN = 25.4
YARD_MM = 914.4
METRE_MM = 1000.0
#: Upper edges of the 1-, 2- and 3-point bands, in mm (3, 6 and 9 inches; the standard pairs
#: them with 75, 150 and 230 mm, which this keeps for metric reporting).
BANDS_IN = (3.0, 6.0, 9.0)
BANDS_MM = (75.0, 150.0, 230.0)
LONG_IN, LONG_MM = 9.0, 230.0
CAP = 4
HOLE_TYPES = frozenset({"hole", "cut", "tear", "opening"})
SCHEME = "ASTM D5430 Option A (four-point)"


def length_points(length_mm: float, units: str = "imperial") -> int:
    """Points for a defect of this length."""
    if units == "imperial":
        inches = length_mm / MM_PER_IN
        bands, value = BANDS_IN, inches
    else:
        bands, value = BANDS_MM, length_mm
    for points, edge in enumerate(bands, start=1):
        if value <= edge:
            return points
    return CAP


def is_long(length_mm: float, units: str = "imperial") -> bool:
    """Over 9 in (230 mm): a running defect, 4 points in each linear unit it crosses."""
    return length_mm / MM_PER_IN > LONG_IN if units == "imperial" else length_mm > LONG_MM


def hole_points(size_mm: float) -> int:
    """The common trade rule for holes and openings: up to 1 in is 2 points, larger is 4."""
    return 2 if size_mm <= MM_PER_IN else CAP


def defect_points(
    length_mm: float,
    *,
    defect_type: str | None = None,
    full_width: bool = False,
    units: str = "imperial",
    hole_rule: str = "common",
) -> int:
    if full_width:
        return CAP
    if hole_rule == "common" and defect_type and defect_type.lower() in HOLE_TYPES:
        return hole_points(length_mm)
    return length_points(length_mm, units)


def unit_mm(units: str) -> float:
    return YARD_MM if units == "imperial" else METRE_MM


def per_100(points: float, width_mm: float, length_mm: float, units: str = "imperial") -> float:
    """Points per 100 sq yd (imperial) or per 100 m2 (metric) of inspected cloth."""
    if width_mm <= 0 or length_mm <= 0:
        return float("nan")
    if units == "imperial":
        return 3600.0 * points / ((width_mm / MM_PER_IN) * (length_mm / YARD_MM))
    return 100_000.0 * points / (width_mm * (length_mm / METRE_MM))
