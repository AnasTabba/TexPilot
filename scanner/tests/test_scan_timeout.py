"""A hung model or label reader gives a "not sure" answer with a TIMEOUT flag, never a hang."""

from __future__ import annotations

import threading
import time

import pytest
from fastapi.testclient import TestClient

from services.api import main, pipeline
from services.api.main import app
from services.vision.predictor import GarmentOutput, HeadOutput, VisionOutput

client = TestClient(app)
JPEG = b"\xff\xd8\xff\xe0 stub never decodes this"


class HungPredictor:
    """Blocks until released, like a model stuck on a GPU."""

    def __init__(self):
        self.release = threading.Event()
        self.calls = 0

    def predict(self, image_bytes, flat_fabric=False):
        self.calls += 1
        self.release.wait(10)
        return VisionOutput(HeadOutput("woven", 0.99, []), None, None)


class FastPredictor:
    def predict(self, image_bytes, flat_fabric=False):
        return VisionOutput(
            None, None, None, garment=GarmentOutput("shirt", 0.9, (0.1, 0.1, 0.9, 0.9))
        )


@pytest.fixture
def state(monkeypatch):
    saved = dict(main._state)
    monkeypatch.setenv("TEXPILOT_SCAN_TIMEOUT_S", "0.2")
    yield main._state
    main._state.clear()
    main._state.update(saved)


def _wait_unstranded(limit=5.0):
    end = time.monotonic() + limit
    while pipeline.stranded_calls() and time.monotonic() < end:
        time.sleep(0.01)
    assert pipeline.stranded_calls() == 0


def test_hung_model_returns_not_sure_with_a_timeout_flag(state):
    hung = HungPredictor()
    state["predictor"] = hung
    t = time.monotonic()
    r = client.post("/api/v1/scan", files={"surface_image": ("g.jpg", JPEG, "image/jpeg")})
    took = time.monotonic() - t
    assert r.status_code == 200
    body = r.json()
    assert body["verdict"] == "INSUFFICIENT_EVIDENCE"
    flag = next(f for f in body["flags"] if f["code"] == "TIMEOUT")
    assert flag["severity"] == "info" and "0.2 s" in flag["message"]
    assert body["structure"] is None  # the late answer is thrown away, not half-used
    assert took < 3
    assert pipeline.stranded_calls() == 1
    hung.release.set()
    _wait_unstranded()


def test_stranded_calls_are_capped_and_later_scans_answer_at_once(state):
    hung = HungPredictor()
    state["predictor"] = hung
    for _ in range(pipeline.MAX_STRANDED):
        client.post("/api/v1/scan", files={"surface_image": ("g.jpg", JPEG, "image/jpeg")})
    assert pipeline.stranded_calls() == pipeline.MAX_STRANDED
    calls = hung.calls
    t = time.monotonic()
    body = client.post(
        "/api/v1/scan", files={"surface_image": ("g.jpg", JPEG, "image/jpeg")}
    ).json()
    assert time.monotonic() - t < 0.15  # no new wait behind the stuck model
    assert hung.calls == calls  # the stuck model is not handed another photo
    assert body["verdict"] == "INSUFFICIENT_EVIDENCE"
    assert [f["code"] for f in body["flags"]] == ["TIMEOUT"]
    assert "busy" in body["flags"][0]["message"]
    hung.release.set()
    _wait_unstranded()
    # Once the model frees up, scans are served normally again.
    state["predictor"] = FastPredictor()
    body = client.post(
        "/api/v1/scan", files={"surface_image": ("g.jpg", JPEG, "image/jpeg")}
    ).json()
    assert body["garment"]["label"] == "shirt"
    assert all(f["code"] != "TIMEOUT" for f in body["flags"])


def test_hung_label_reader_times_out_without_losing_the_vision_answer(state, monkeypatch):
    state["predictor"] = FastPredictor()
    release = threading.Event()

    def hung_label(*args, **kwargs):
        release.wait(10)
        raise AssertionError("late label result must be ignored")

    monkeypatch.setattr(pipeline, "stated_composition", hung_label)
    out = pipeline.run_scan(FastPredictor(), JPEG, label_image=b"x", ocr=object())
    assert out.verdict.value == "INSUFFICIENT_EVIDENCE"
    assert out.garment is not None and out.garment.label == "shirt"
    assert [f.code for f in out.flags if f.code == "TIMEOUT"] == ["TIMEOUT"]
    assert "label reader" in next(f.message for f in out.flags if f.code == "TIMEOUT")
    release.set()
    _wait_unstranded()


def test_a_fast_scan_is_untouched_and_errors_still_abstain(state):
    out = pipeline.run_scan(FastPredictor(), JPEG)
    assert all(f.code != "TIMEOUT" for f in out.flags)
    assert out.garment.label == "shirt"

    class Broken:
        def predict(self, image_bytes):
            raise RuntimeError("boom")

    out = pipeline.run_scan(Broken(), JPEG)
    assert [f.code for f in out.flags] == ["COMPONENT_FAILED"]
    assert pipeline.stranded_calls() == 0


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (None, pipeline.DEFAULT_SCAN_TIMEOUT_S),
        ("", pipeline.DEFAULT_SCAN_TIMEOUT_S),
        ("12.5", 12.5),
        ("0", None),
        ("-1", None),
        ("abc", pipeline.DEFAULT_SCAN_TIMEOUT_S),
        ("nan", pipeline.DEFAULT_SCAN_TIMEOUT_S),
        ("inf", pipeline.DEFAULT_SCAN_TIMEOUT_S),
    ],
)
def test_timeout_setting(monkeypatch, raw, expected):
    if raw is None:
        monkeypatch.delenv("TEXPILOT_SCAN_TIMEOUT_S", raising=False)
    else:
        monkeypatch.setenv("TEXPILOT_SCAN_TIMEOUT_S", raw)
    assert pipeline.scan_timeout_s() == expected


def test_default_deadline_answers_before_the_app_gives_up():
    # yarnflow/src/scanner/scanner-client.ts aborts a scan request after 120 s.
    assert pipeline.DEFAULT_SCAN_TIMEOUT_S < 120


def test_disabled_timeout_waits_for_a_slow_model(monkeypatch):
    monkeypatch.setenv("TEXPILOT_SCAN_TIMEOUT_S", "0")

    class Slow:
        def predict(self, image_bytes):
            time.sleep(0.3)
            return FastPredictor().predict(image_bytes)

    out = pipeline.run_scan(Slow(), JPEG)
    assert out.garment.label == "shirt"
