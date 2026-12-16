"""Scale from the weave (services/inspection/weave_scale.py): the cloth as its own ruler."""

from __future__ import annotations

import io

import numpy as np
import pytest
from fabric_sim import degrade, render
from fastapi.testclient import TestClient
from PIL import Image

from services.api.main import app
from services.inspection.weave_scale import scale_from_weave
from services.vision.errors import UnsupportedImage

PPI = 254  # 0.1 mm per pixel
TRUE = 25.4 / PPI
ROUGH = {"approx_frame_width_mm": 1200 * TRUE * 1.15}  # a rough guess, 15 % wide


def _cloth(weave="2/1 twill", ends=50.0, picks=42.0, ppi=PPI, **kw):
    return np.asarray(render(weave, ends, picks, ppi, size=1200, **kw))


@pytest.mark.parametrize(
    ("weave", "ends", "picks"),
    [("plain", 40, 36), ("2/1 twill", 60, 50), ("3/1 twill", 30, 24), ("5-satin", 45, 38)],
)
def test_both_counts_give_the_scale(weave, ends, picks):
    r = scale_from_weave(
        _cloth(weave, ends, picks), ends_per_inch=ends, picks_per_inch=picks, **ROUGH
    )
    assert r["mm_per_px"] == pytest.approx(TRUE, rel=0.01)
    assert r["cross_checked"] is True and r["source"] == "weave"
    assert 0.03 <= r["rel_uncertainty"] < 0.05  # the declared counts' 3 % dominates
    assert r["frame_mm"] == pytest.approx((1200 * TRUE, 1200 * TRUE), rel=0.01)


def test_warp_along_the_photos_x_axis():
    img = _cloth(ends=50, picks=42)
    r = scale_from_weave(img.T, ends_per_inch=50, picks_per_inch=42, warp_axis="x", **ROUGH)
    assert r["mm_per_px"] == pytest.approx(TRUE, rel=0.01)


def test_a_degraded_tilted_photo_stays_within_its_uncertainty():
    img = np.asarray(degrade(render("2/2 twill", 40, 34, PPI, size=1200, angle=3.0), 0.8, 75, 0.2))
    r = scale_from_weave(img, ends_per_inch=40, picks_per_inch=34, **ROUGH)
    assert abs(r["mm_per_px"] / TRUE - 1) <= 2 * r["rel_uncertainty"]
    assert abs(r["skew_deg"]) == pytest.approx(3.0, abs=0.5)


def test_threads_too_fine_for_the_photo_are_refused_not_guessed():
    # 2 px per thread: the photo shows a beat pattern, not the threads.
    with pytest.raises(UnsupportedImage, match="finer than"):
        scale_from_weave(_cloth("plain", 127, 110), ends_per_inch=127, picks_per_inch=110, **ROUGH)


def test_a_wrong_count_is_caught_by_the_other_one():
    with pytest.raises(UnsupportedImage, match="apart"):
        scale_from_weave(_cloth(ends=50, picks=42), ends_per_inch=60, picks_per_inch=42, **ROUGH)


def test_one_count_is_unchecked_and_says_so():
    r = scale_from_weave(_cloth(ends=50, picks=42), ends_per_inch=50, **ROUGH)
    assert r["mm_per_px"] == pytest.approx(TRUE, rel=0.01)
    assert r["cross_checked"] is False and r["rel_uncertainty"] >= 0.05
    assert "One thread count only" in r["note"]
    assert set(r["thread_period_px"]) == {"ends"}


def test_checks_a_rig_that_has_moved():
    img = _cloth(ends=50, picks=42)
    same = scale_from_weave(img, ends_per_inch=50, picks_per_inch=42, expected_mm_per_px=TRUE)
    assert same["agrees_with_expected"] is True and same["note"] == ""
    moved = scale_from_weave(
        img, ends_per_inch=50, picks_per_inch=42, expected_mm_per_px=TRUE * 1.12
    )
    assert moved["agrees_with_expected"] is False and "moved" in moved["note"]


@pytest.mark.parametrize(
    "kw",
    [
        {**ROUGH},
        {"ends_per_inch": 2.0, **ROUGH},
        {"ends_per_inch": 50.0, "warp_axis": "z", **ROUGH},
        {"ends_per_inch": 50.0},  # no rough scale
        {"ends_per_inch": 50.0, "approx_frame_width_mm": -1.0},
        {"ends_per_inch": 50.0, "expected_mm_per_px": float("nan")},
    ],
)
def test_bad_arguments(kw):
    with pytest.raises(ValueError):
        scale_from_weave(_cloth(), **kw)


@pytest.mark.parametrize("off", [0.8, 1.25])
def test_a_rough_guess_25_percent_off_still_finds_the_threads(off):
    r = scale_from_weave(
        _cloth(ends=50, picks=42),
        ends_per_inch=50,
        picks_per_inch=42,
        approx_frame_width_mm=1200 * TRUE * off,
    )
    assert r["mm_per_px"] == pytest.approx(TRUE, rel=0.01)


def test_a_guess_far_off_does_not_return_that_guess():
    # Twice too wide: nothing near the predicted spacing, so it refuses or still finds the
    # truth, and never hands back a scale near the bad guess.
    try:
        r = scale_from_weave(
            _cloth(ends=50, picks=42),
            ends_per_inch=50,
            picks_per_inch=42,
            approx_frame_width_mm=1200 * TRUE * 2.0,
        )
    except UnsupportedImage:
        return
    assert r["mm_per_px"] == pytest.approx(TRUE, rel=0.05)


client = TestClient(app)


def _png(img):
    buf = io.BytesIO()
    Image.fromarray(img).save(buf, "PNG")
    return buf.getvalue()


def test_calibrate_weave_endpoint():
    r = client.post(
        "/api/v1/roll/calibrate-weave",
        files={"image": ("c.png", _png(_cloth(ends=50, picks=42)), "image/png")},
        data={"ends_per_inch": "50", "picks_per_inch": "42", "approx_frame_width_mm": "140"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["mm_per_px"] == pytest.approx(TRUE, rel=0.01)
    assert body["cross_checked"] is True and body["agrees_with_expected"] is None


@pytest.mark.parametrize(
    ("data", "detail"),
    [
        ({}, "give ends_per_inch"),
        ({"ends_per_inch": "50"}, "approx_frame_width_mm"),
        ({"ends_per_inch": "50", "approx_frame_width_mm": "0"}, "1 to 10000"),
        (
            {"ends_per_inch": "127", "picks_per_inch": "110", "approx_frame_width_mm": "140"},
            "finer than",
        ),
        (
            {"ends_per_inch": "50", "count_tolerance": "0.9", "approx_frame_width_mm": "140"},
            "count_tolerance",
        ),
    ],
)
def test_calibrate_weave_endpoint_refusals(data, detail):
    img = _cloth("plain", 127, 110) if "127" in data.values() else _cloth()
    r = client.post(
        "/api/v1/roll/calibrate-weave",
        files={"image": ("c.png", _png(img), "image/png")},
        data=data,
    )
    assert r.status_code == 422 and detail in r.json()["detail"]
