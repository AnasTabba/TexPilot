"""Roll inspection (services/inspection): four-point arithmetic, roll geometry, coverage,
cause finding, the API, and one run from pixels to points."""

from __future__ import annotations

import io
import json

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from services.api.main import app
from services.inspection import fourpoint
from services.inspection.attribution import analyse
from services.inspection.roll import grade_roll
from services.inspection.scale import calibrate, to_roll
from services.inspection.schemas import (
    FrameRegion,
    FrameScale,
    RollDefect,
    RollFrame,
    RollRequest,
)
from services.inspection.simulate import Rig, make_roll, true_points
from services.vision.errors import UnsupportedImage

IN = 25.4
YD = 914.4
W = 1500.0  # roll width, mm
RIG = FrameScale(frame_mm=(W, 500.0), rel_uncertainty=0.0, source="rig")


def _frame(i, start, regions=(), **kw):
    return RollFrame(
        frame_id=f"F{i}",
        start_mm=start,
        scale=kw.pop("scale", RIG),
        regions=[FrameRegion(box=b, score=0.9, type=t) for b, t in regions],
        **kw,
    )


def _box_mm(x0, y0, x1, y1, start=0.0, frame=(W, 500.0)):
    """A region box in a full-width 500 mm photo starting at ``start`` along the roll."""
    fw, fh = frame
    return (x0 / fw, (y0 - start) / fh, x1 / fw, (y1 - start) / fh)


def _tiled(length, regions_by_frame=None, **kw):
    """Full-width photos of 500 mm, no overlap, covering ``length``."""
    regions_by_frame = regions_by_frame or {}
    n = int(np.ceil(length / 500.0))
    frames = [_frame(i, i * 500.0, regions_by_frame.get(i, ())) for i in range(n)]
    return RollRequest(roll_id="r", width_mm=W, length_mm=length, frames=frames, **kw)


# Four-point arithmetic (ASTM D5430 Option A).


@pytest.mark.parametrize(
    ("inches", "points"),
    [(0.5, 1), (3.0, 1), (3.01, 2), (6.0, 2), (6.01, 3), (9.0, 3), (9.01, 4), (40, 4)],
)
def test_length_bands_imperial(inches, points):
    assert fourpoint.length_points(inches * IN) == points


@pytest.mark.parametrize(("mm", "points"), [(75, 1), (76, 2), (150, 2), (151, 3), (231, 4)])
def test_length_bands_metric(mm, points):
    assert fourpoint.length_points(mm, "metric") == points


def test_holes_use_the_trade_rule_only_when_asked():
    assert fourpoint.defect_points(20, defect_type="hole") == 2
    assert fourpoint.defect_points(30, defect_type="hole") == 4
    assert fourpoint.defect_points(30, defect_type="hole", hole_rule="none") == 1
    assert fourpoint.defect_points(5, full_width=True) == 4


def test_points_per_100_square_yards_formula():
    # 3600 x 40 points / (60 in x 100 yd) = 24
    assert fourpoint.per_100(40, 60 * IN, 100 * YD) == pytest.approx(24.0)
    # 100 000 x 40 / (1500 mm x 100 m) = 26.67 per 100 m2
    assert fourpoint.per_100(40, 1500, 100_000, "metric") == pytest.approx(26.667, abs=1e-3)


# Roll geometry and grading.


def test_one_small_defect_is_one_point():
    req = _tiled(YD * 10, {0: [(_box_mm(100, 100, 140, 120), None)]})
    rep = grade_roll(req)
    assert rep.grade.points == (1, 1)
    assert rep.defects[0].length_mm[0] == pytest.approx(40 - 2, abs=0.01)
    assert rep.grade.verdict == "PASS"
    assert rep.grade.coverage == pytest.approx(1.0)


def test_no_more_than_four_points_in_one_linear_yard():
    big = [(_box_mm(x, 100, x + 300, 110), None) for x in (100, 500, 900)]  # three 4-pointers
    rep = grade_roll(_tiled(YD * 2, {0: big}))
    assert [d.points for d in rep.defects] == [(4, 4)] * 3
    assert rep.linear_units[0].points == (4, 4)
    assert rep.grade.points == (4, 4)


def test_regions_in_one_photo_stay_separate():
    two = [(_box_mm(100, 100, 120, 120), None), (_box_mm(125, 100, 145, 120), None)]
    rep = grade_roll(_tiled(YD, {0: two}))
    assert len(rep.defects) == 2


def test_same_fault_in_overlapping_photos_counts_once():
    a = _frame(0, 0.0, [((100 / W, 400 / 500, 150 / W, 440 / 500), None)])
    b = _frame(1, 300.0, [((101 / W, 100 / 500, 151 / W, 141 / 500), None)])  # 400-441 again
    req = RollRequest(roll_id="r", width_mm=W, length_mm=800, frames=[a, b])
    rep = grade_roll(req)
    assert len(rep.defects) == 1
    assert rep.defects[0].frames == ["F0", "F1"]
    assert rep.defects[0].continuous is False


def test_running_defect_is_joined_and_gets_four_points_per_yard():
    # A line at x = 700 from 200 mm to 2100 mm, cut by the photo edges into five regions.
    regions = {}
    for i in range(5):
        y0, y1 = max(200.0, i * 500.0), min(2100.0, (i + 1) * 500.0)
        if y1 > y0:
            regions[i] = [(_box_mm(698, y0, 702, y1, start=i * 500.0), None)]
    rep = grade_roll(_tiled(YD * 4, regions))
    assert len(rep.defects) == 1
    d = rep.defects[0]
    assert d.continuous and d.yards == [0, 1, 2]
    assert rep.grade.points == (12, 12)
    assert [f.kind for f in rep.findings] == ["lengthwise_line"]
    assert "warp end" in rep.findings[0].likely_cause


def test_full_width_defect_is_four_points():
    rep = grade_roll(_tiled(YD, {1: [(_box_mm(0, 600, W, 606, start=500), None)]}))
    assert rep.defects[0].full_width and rep.defects[0].points == (4, 4)
    assert rep.findings[0].kind == "widthwise_mark"
    assert "loom stop" in rep.findings[0].likely_cause


def test_box_that_cannot_tell_side_from_diagonal_is_borderline():
    # A 74 x 30 mm box: longest side 2.83 in after the edge error (1 point), diagonal 3.2 in
    # (2 points). On 100 yd of 59 in cloth that is 0.61 or 1.22 points per 100 sq yd.
    req = _tiled(YD * 100, {0: [(_box_mm(100, 100, 174, 130), None)]}, acceptance_points=1.0)
    rep = grade_roll(req)
    assert rep.defects[0].points == (1, 2)
    assert rep.borderline_defects == ["D1"]
    lo, hi = rep.grade.points_per_100
    assert lo <= 1.0 < hi
    assert rep.grade.verdict == "BORDERLINE"


def test_unusable_photos_are_gaps_not_clean_cloth():
    req = _tiled(5000.0, {0: [(_box_mm(100, 100, 140, 120), None)]})
    req.frames[3].capture_ok = False  # 1500-2000 mm
    req.frames[4].fault_checked = False  # 2000-2500 mm
    rep = grade_roll(req)
    assert rep.frames_not_inspected == ["F3", "F4"]
    assert [(g.start_mm, g.end_mm) for g in rep.gaps] == [(1500.0, 2500.0)]
    assert rep.grade.coverage == pytest.approx(0.8)
    assert rep.grade.inspected_length_mm == pytest.approx(4000.0)
    assert rep.grade.verdict == "INSUFFICIENT_COVERAGE"
    # Points per area are over the inspected 4 m, not the whole 5 m.
    assert rep.grade.points_per_100[0] == pytest.approx(fourpoint.per_100(1, W, 4000.0), rel=1e-3)


def test_photo_rotated_with_the_roll_along_x():
    frame = RollFrame(
        frame_id="F0",
        start_mm=1000.0,
        x_offset_mm=200.0,
        along_axis="x",
        scale=FrameScale(frame_mm=(600.0, 400.0)),
    )
    # Photo x (600 mm) runs along the roll, photo y (400 mm) across it.
    assert to_roll(frame, (0.5, 0.25, 1.0, 0.5)) == pytest.approx((300.0, 1300.0, 400.0, 1600.0))


def test_scale_from_pixels_matches_frame_size():
    a = FrameScale(mm_per_px=0.25, image_px=(4000, 3000))
    frame = RollFrame(frame_id="F", start_mm=0, scale=a)
    assert to_roll(frame, (0, 0, 1, 1)) == pytest.approx((0, 0, 1000, 750))


def test_scale_needs_a_size():
    with pytest.raises(ValueError):
        FrameScale(mm_per_px=0.2)


def test_self_relative_photos_are_named():
    req = _tiled(1000.0)
    req.frames[0].reference = "self_relative"
    rep = grade_roll(req)
    assert rep.frames_self_relative == ["F0"]
    assert any("own level" in n for n in rep.notes)


# Causes.


def test_roller_found_and_named_from_the_machine_list():
    sim = make_roll(1, roller_period=471.0)
    rep = grade_roll(sim.request)
    rep_f = [f for f in rep.findings if f.kind == "repeating"]
    assert len(rep_f) == 1
    f = rep_f[0]
    assert f.period_mm == pytest.approx(471.0, rel=0.01)
    assert f.roller_diameter_mm == pytest.approx(471.0 / np.pi, rel=0.01)
    assert f.machine == "calender roll 2"
    assert f.p_value < 0.01
    rollers = sum(t.cause == "roller" for t in sim.truth)
    assert len(f.defect_ids) >= 0.85 * rollers


def test_roller_without_a_machine_list_gives_a_diameter():
    sim = make_roll(2, roller_period=900.0, random_faults=15)
    sim.request.machines = []
    f = next(f for f in grade_roll(sim.request).findings if f.kind == "repeating")
    assert f.machine is None and "about 286 mm across" in f.message


def test_random_faults_rarely_get_a_machine_diagnosis():
    false = 0
    for seed in range(40):
        rep = grade_roll(make_roll(100 + seed, random_faults=25).request)
        false += any(f.kind in ("repeating", "selvedge", "cluster") for f in rep.findings)
    assert false <= 3  # about 1 % per test, three tests: expect ~1 in 40


@pytest.mark.parametrize(
    ("kw", "kind"),
    [
        ({"warp_line": True}, "lengthwise_line"),
        ({"stops": 2}, "widthwise_mark"),
        ({"selvedge": 7}, "selvedge"),
        ({"burst": 8}, "cluster"),
    ],
)
def test_each_simulated_cause_is_found(kw, kind):
    hits = sum(
        any(f.kind == kind for f in grade_roll(make_roll(seed, **kw).request).findings)
        for seed in range(10)
    )
    assert hits >= 9


def test_knit_causes_are_named_for_knits():
    sim = make_roll(4, warp_line=True, construction="knit")
    f = next(f for f in grade_roll(sim.request).findings if f.kind == "lengthwise_line")
    assert "needle" in f.likely_cause


def test_no_faults_no_findings():
    assert analyse([], width_mm=W, inspected=(0, 1000)) == []


def test_three_in_a_row_is_not_enough_for_a_roller():
    ds = [
        RollDefect(
            defect_id=f"D{i}",
            box_mm=(500, y, 510, y + 10),
            length_mm=(10, 14),
            points=(1, 1),
            continuous=False,
            full_width=False,
            score=1.0,
            frames=["F"],
            yards=[0],
        )
        for i, y in enumerate((1000.0, 1500.0, 2000.0))
    ]
    kinds = [f.kind for f in analyse(ds, width_mm=W, inspected=(0, 30_000), machines=[])]
    assert "repeating" not in kinds


# Simulated rolls end to end: points stay near the truth.


def test_measured_points_bracket_the_true_points_without_noise():
    rig = Rig(jitter_mm=0.0, miss=0.0, false_per_frame=0.0, rel_uncertainty=0.0)
    for seed in range(10):
        sim = make_roll(seed, random_faults=12, rig=rig)
        lo, hi = grade_roll(sim.request).grade.points
        assert lo - 1 <= true_points(sim) <= hi + 1


# Imperfect photo placement: misplaced, retaken, rescaled or missing photos.


def _overlapping_pair(shift_mm=0.0, unc_mm=0.0, second=None):
    """Photo F0 covers 0-500 mm, F1 covers 300-800 mm but was placed ``shift_mm`` off.
    One 40 mm spot at 400-440 mm sits in the shared strip."""
    a = _frame(0, 0.0, [((100 / W, 400 / 500, 140 / W, 440 / 500), None)])
    seen = second or [((100 / W, 100 / 500, 140 / W, 140 / 500), None)]
    b = _frame(
        1,
        300.0 + shift_mm,
        [(box, t) for box, t in seen],
        position_uncertainty_mm=unc_mm,
    )
    return RollRequest(roll_id="r", width_mm=W, length_mm=800, frames=[a, b])


def test_misplaced_photo_does_not_count_its_fault_twice():
    # Placed 60 mm late: the second view lands at 460-500 mm, 20 mm past the first (400-440).
    assert len(grade_roll(_overlapping_pair(60.0)).defects) == 2  # nothing said: two faults
    rep = grade_roll(_overlapping_pair(60.0, unc_mm=30.0))
    assert len(rep.defects) == 1
    d = rep.defects[0]
    # The joined box is 100 mm long (2 points), but the misplacement may account for 60 mm
    # of it: the low end allows that, so the 40 mm (1.6 in, 1 point) fault can grade 1.
    assert d.length_mm[0] <= 40.0 <= d.length_mm[1]
    assert d.points[0] == 1


def test_a_retaken_photo_sent_twice_counts_once():
    spot = [(_box_mm(300, 200, 340, 240), None), (_box_mm(900, 100, 1300, 105), None)]
    frames = [_frame(0, 0.0, spot), _frame(1, 0.0, spot), _frame(2, 500.0)]
    frames[1].frame_id = "F0-retake"
    rep = grade_roll(RollRequest(roll_id="r", width_mm=W, length_mm=1000, frames=frames))
    assert len(rep.defects) == 2
    assert all(d.frames == ["F0", "F0-retake"] for d in rep.defects)
    assert rep.grade.coverage == 1.0


def test_crossing_faults_in_different_photos_stay_two_defects():
    """A warp streak along the roll and a loom stop across it meet in the shared strip.
    They are two faults: joined, the stop's full width would swallow the streak's points."""
    streak_a = ((700 / W, 0.0, 704 / W, 1.0), None)  # runs through all of F0
    stop_b = ((0.0, 120 / 500, 1.0, 128 / 500), None)  # F1: 420-428 mm, full width
    streak_b_low = ((700 / W, 300 / 500, 704 / W, 1.0), None)  # F1: 600-800 mm
    a = _frame(0, 0.0, [streak_a])
    b = _frame(1, 300.0, [stop_b, streak_b_low])
    rep = grade_roll(RollRequest(roll_id="r", width_mm=W, length_mm=800, frames=[a, b]))
    kinds = sorted((d.full_width, round(d.box_mm[2] - d.box_mm[0])) for d in rep.defects)
    assert any(full for full, _ in kinds), "the stop is its own full-width defect"
    assert any(not full and w < 10 for full, w in kinds), "the streak is not swallowed"


def test_close_faults_are_not_chained_through_a_third_view():
    """Spots A and B sit 15 mm apart in the shared strip. F0 sees both; F1 sees both. The
    nearest-first one-to-one match pairs A with A and B with B, not all four into one."""
    two = [(_box_mm(100, 400, 130, 430), None), (_box_mm(145, 400, 175, 430), None)]
    again = [
        ((100 / W, 100 / 500, 130 / W, 130 / 500), None),
        ((145 / W, 100 / 500, 175 / W, 130 / 500), None),
    ]
    a = _frame(0, 0.0, two)
    b = _frame(1, 300.0, again)
    rep = grade_roll(RollRequest(roll_id="r", width_mm=W, length_mm=800, frames=[a, b]))
    assert len(rep.defects) == 2
    assert all(d.frames == ["F0", "F1"] for d in rep.defects)


def test_a_missing_photo_is_a_gap_and_can_stop_the_verdict():
    req = _tiled(5 * 500.0)
    req.frames = [f for f in req.frames if f.frame_id != "F2"]  # 1000-1500 mm never sent
    rep = grade_roll(req)
    assert [(g.start_mm, g.end_mm) for g in rep.gaps] == [(1000.0, 1500.0)]
    assert rep.grade.coverage == pytest.approx(0.8)
    assert rep.grade.verdict == "INSUFFICIENT_COVERAGE"
    assert rep.grade.inspected_length_mm == pytest.approx(2000.0)


@pytest.mark.parametrize(
    "knobs",
    [
        {"overlap": 0.5},
        {"overlap": 0.3, "position_mm": 15.0},
        {"overlap": 0.3, "scale_error": True, "rel_uncertainty": 0.02},
        {"duplicate": 0.2},
    ],
)
def test_placement_errors_keep_the_truth_inside_the_points_interval(knobs):
    rig = Rig(miss=0.0, false_per_frame=0.0, jitter_mm=1.0, **knobs)
    inside = 0
    for seed in range(12):
        sim = make_roll(seed, random_faults=12, warp_line=True, stops=2, rig=rig)
        lo, hi = grade_roll(sim.request).grade.points
        inside += lo <= true_points(sim) <= hi
    assert inside >= 11  # scripts/eval_roll.py: 92-100 % at 50 seeds


# API.


client = TestClient(app)


def test_grade_endpoint_round_trip():
    sim = make_roll(5, roller_period=600.0)
    r = client.post("/api/v1/roll/grade", json=json.loads(sim.request.model_dump_json()))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["grade"]["verdict"] in ("PASS", "FAIL", "BORDERLINE", "INSUFFICIENT_COVERAGE")
    assert any(f["kind"] == "repeating" for f in body["findings"])
    assert body["method_version"] == "roll-inspection-2"


@pytest.mark.parametrize(
    "bad",
    [
        {"roll_id": "r", "width_mm": 1500, "frames": []},
        {"roll_id": "r", "width_mm": -1, "frames": [{"frame_id": "a", "start_mm": 0}]},
        {
            "roll_id": "r",
            "width_mm": 1500,
            "frames": [{"frame_id": "a", "start_mm": 0, "scale": {"mm_per_px": 0.2}}],
        },
    ],
)
def test_grade_endpoint_rejects_bad_requests(bad):
    assert client.post("/api/v1/roll/grade", json=bad).status_code == 422


def _card_photo(side_px=200, size=(1600, 1200), stretch=1.0):
    import cv2

    from services.vision.marker import CARD_ID

    img = np.full((size[1], size[0]), 150, np.uint8)
    img += np.random.default_rng(0).integers(0, 20, img.shape, dtype=np.uint8)
    pad = side_px // 4
    card = np.full((side_px + 2 * pad, side_px + 2 * pad), 255, np.uint8)
    card[pad:-pad, pad:-pad] = cv2.aruco.generateImageMarker(
        cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50), CARD_ID, side_px
    )
    if stretch != 1.0:
        card = cv2.resize(card, (card.shape[1], int(card.shape[0] * stretch)))
    y, x = 300, 500
    img[y : y + card.shape[0], x : x + card.shape[1]] = card
    return np.stack([img] * 3, -1)


def test_calibration_from_the_card():
    out = calibrate(_card_photo(side_px=200))
    assert out["mm_per_px"] == pytest.approx(30.0 / 200, rel=0.01)
    assert out["frame_mm"][0] == pytest.approx(1600 * 30.0 / 200, rel=0.01)
    assert out["tilt_ratio"] < 1.02


def test_tilted_camera_is_refused():
    with pytest.raises(UnsupportedImage, match="not square"):
        calibrate(_card_photo(side_px=200, stretch=1.15))


def test_calibrate_endpoint():
    buf = io.BytesIO()
    Image.fromarray(_card_photo()).save(buf, "PNG")
    r = client.post("/api/v1/roll/calibrate", files={"image": ("c.png", buf.getvalue())})
    assert r.status_code == 200, r.text
    assert r.json()["mm_per_px"] == pytest.approx(0.15, rel=0.01)
    blank = io.BytesIO()
    Image.new("RGB", (800, 600), (128, 128, 128)).save(blank, "PNG")
    r = client.post("/api/v1/roll/calibrate", files={"image": ("b.png", blank.getvalue())})
    assert r.status_code == 422 and "card" in r.json()["detail"]


# From pixels to points: a drawn fault on synthetic cloth, found by the fault check (a stub
# network that scores darkness), placed on the roll and scored.


def test_pixels_to_points(tmp_path):
    from tests.fabric_sim import render
    from tests.test_scanner_fault import StubDetector, _model_dir

    cloth = render("2/1 twill", 60, 40, 200, size=1000, seed=1, warp_tone=150, weft_tone=210)
    photo = np.stack([np.asarray(cloth, np.uint8)[:800]] * 3, -1).copy()
    # A 5 in (127 mm) slub-like dark streak across the weft at 0.5 mm per pixel: 254 px.
    photo[400:410, 300:554] = 0

    def darkness(tile):
        g = tile.mean(axis=2).astype(np.float32)
        return np.clip((60.0 - g) / 60.0, 0, 1)

    det = StubDetector(_model_dir(tmp_path, {"default": 0.5}), score_fn=darkness)
    out = det.detect(photo, None)
    assert out.is_fault
    scale = FrameScale(frame_mm=(500.0, 400.0), rel_uncertainty=0.01, source="rig")
    frame = RollFrame(
        frame_id="F0",
        start_mm=0.0,
        scale=scale,
        regions=[FrameRegion(box=r.box, score=r.score) for r in out.regions],
    )
    rep = grade_roll(RollRequest(roll_id="px", width_mm=500.0, length_mm=400.0, frames=[frame]))
    assert len(rep.defects) == 1
    lo, hi = rep.defects[0].length_mm
    assert lo - 3 <= 127.0 <= hi + 3
    assert rep.defects[0].points == (2, 2)
