"""The scanner hands the fabric-type head weave close-ups only when switched on, k of them."""

import io

import numpy as np
import pytest
from PIL import Image

from services.vision.predictor import VisionOutput
from services.vision.scanner import ScannerPredictor


class NoGarment:
    default_min_score = 0.3

    def detect(self, image):
        return []  # a close-up that fills the frame: no garment box


class Heads:
    fabric_type = "local_fabric_pk"

    def __init__(self):
        self.calls = []

    def predict(self, views, **kw):
        self.calls.append(kw)
        return VisionOutput(None, None, None)


def _photo():
    rng = np.random.default_rng(1)
    buf = io.BytesIO()
    Image.fromarray(rng.integers(30, 225, (900, 700, 3), dtype=np.uint8)).save(buf, "PNG")
    return buf.getvalue()


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.delenv("TEXPILOT_FABRIC_CROPS", raising=False)
    monkeypatch.delenv("TEXPILOT_FABRIC_CROPS_K", raising=False)


def _scan(**kw):
    heads = Heads()
    out = ScannerPredictor(NoGarment(), None, None, heads, **kw).predict(_photo())
    return heads.calls[0], out


def test_off_by_default_the_head_gets_no_close_ups():
    kw, _ = _scan()
    assert "fabric_views" not in kw


def test_switched_on_it_gets_four_224_px_close_ups(monkeypatch):
    monkeypatch.setenv("TEXPILOT_FABRIC_CROPS", "1")
    kw, out = _scan()
    assert len(kw["fabric_views"]) == 4
    assert all(v.shape == (224, 224, 3) for v in kw["fabric_views"])
    assert "weave_crops" in out.timings_ms


@pytest.mark.parametrize(("k", "want"), [("2", 2), ("1", 1), ("9", 4), ("x", 4)])
def test_the_number_of_close_ups_follows_the_setting(monkeypatch, k, want):
    monkeypatch.setenv("TEXPILOT_FABRIC_CROPS", "1")
    monkeypatch.setenv("TEXPILOT_FABRIC_CROPS_K", k)
    kw, _ = _scan()
    assert len(kw["fabric_views"]) == want


def test_a_scanner_without_a_fabric_type_head_cuts_none(monkeypatch):
    monkeypatch.setenv("TEXPILOT_FABRIC_CROPS", "1")
    heads = Heads()
    heads.fabric_type = None
    ScannerPredictor(NoGarment(), None, None, heads).predict(_photo())
    assert "fabric_views" not in heads.calls[0]
