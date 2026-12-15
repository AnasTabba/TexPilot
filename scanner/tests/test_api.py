import inspect
import io

import pytest
from fastapi.testclient import TestClient

from services.api import main
from services.api.main import app
from services.ocr.engines.base import TextLine
from services.vision.errors import UnsupportedImage
from services.vision.predictor import GarmentOutput, Note, StubPredictor, VisionOutput

client = TestClient(app)
JPEG = b"\xff\xd8\xff\xe0 stub never decodes this"


def test_health():
    assert client.get("/health").json() == {"status": "ok"}


def test_scan_handler_runs_in_fastapis_sync_threadpool():
    assert not inspect.iscoroutinefunction(main.scan)


def test_scan_rejects_a_too_small_photo_with_a_retake_message():
    Image = pytest.importorskip("PIL.Image")
    buf = io.BytesIO()
    Image.new("RGB", (10, 10), "white").save(buf, format="PNG")
    r = client.post(
        "/api/v1/scan", files={"surface_image": ("tiny.png", buf.getvalue(), "image/png")}
    )
    assert r.status_code == 422
    assert r.json()["detail"] == "The photo is too small to read. Take it again closer and sharper."


def test_scan_abstains_with_the_stub_predictor():
    r = client.post(
        "/api/v1/scan",
        files={"surface_image": ("a.jpg", JPEG, "image/jpeg")},
        data={"label_text": "60% COTTON 40% POLYESTER"},
    )
    assert r.status_code == 200
    body = r.json()
    # No model yet -> the service must abstain, never guess.
    assert body["verdict"] == "INSUFFICIENT_EVIDENCE"
    assert body["structure"] is None


def test_scan_still_parses_the_label_without_a_model():
    r = client.post(
        "/api/v1/scan",
        files={"surface_image": ("a.jpg", JPEG, "image/jpeg")},
        data={"label_text": "60% COTTON 40% POLYESTER"},
    )
    comp = r.json()["stated_composition"]
    assert comp["source"] == "care_label"
    assert {f["name"] for f in comp["fibers"]} == {"cotton", "polyester"}


def test_flat_fabric_request_reaches_predictor_and_preserves_label(state):
    from unittest.mock import Mock

    predictor = state["predictor"] = Mock(wraps=StubPredictor())
    files = {"surface_image": ("a.jpg", JPEG, "image/jpeg")}
    r = client.post(
        "/api/v1/scan", files=files, data={"flat_fabric": "true", "label_text": "100% COTTON"}
    )
    assert r.status_code == 200
    predictor.predict.assert_called_once_with(JPEG, flat_fabric=True)
    assert r.json()["flat_fabric"] is True
    assert r.json()["stated_composition"]["source"] == "care_label"
    assert r.json()["verdict"] == "INSUFFICIENT_EVIDENCE"
    assert client.post("/api/v1/scan", files=files, data={"flat_fabric": "x"}).status_code == 422


@pytest.fixture
def state():
    saved = dict(main._state)
    yield main._state
    main._state.clear()
    main._state.update(saved)


def _png():
    Image = pytest.importorskip("PIL.Image")
    buf = io.BytesIO()
    Image.new("RGB", (40, 20), "white").save(buf, format="PNG")
    return buf.getvalue()


class FakeOcr:
    name = "fake"

    def __init__(self, lines=(), error=None):
        self.lines, self.error, self.calls = list(lines), error, 0

    def read(self, image):
        self.calls += 1
        if self.error:
            raise self.error
        return self.lines


class FakePredictor:
    def __init__(self, out=None, error=None):
        self.out, self.error = out, error

    def predict(self, image_bytes):
        if self.error:
            raise self.error
        return self.out


def test_label_photo_is_read_by_ocr(state):
    state["ocr"] = FakeOcr([TextLine("SHELL: 80% PA 20% EA", 0.95, (0, 0, 100, 10))])
    r = client.post(
        "/api/v1/scan",
        files={
            "surface_image": ("g.jpg", JPEG, "image/jpeg"),
            "label_image": ("l.png", _png(), "image/png"),
        },
    )
    comp = r.json()["stated_composition"]
    assert r.status_code == 200
    assert comp["source"] == "care_label" and comp["section"] == "shell"
    assert {f["name"] for f in comp["fibers"]} == {"nylon", "elastane_spandex"}
    assert comp["ocr_confidence"] == pytest.approx(0.95)


def test_typed_label_text_overrides_the_photo(state):
    ocr = FakeOcr([TextLine("100% POLYESTER", 0.9, (0, 0, 1, 1))])
    state["ocr"] = ocr
    r = client.post(
        "/api/v1/scan",
        files={
            "surface_image": ("g.jpg", JPEG, "image/jpeg"),
            "label_image": ("l.png", _png(), "image/png"),
        },
        data={"label_text": "100% COTTON"},
    )
    assert [f["name"] for f in r.json()["stated_composition"]["fibers"]] == ["cotton"]
    assert ocr.calls == 0


def test_invalid_typed_text_falls_back_to_label_photo_and_explains_text(state):
    ocr = FakeOcr([TextLine("100% POLYESTER", 0.9, (0, 0, 100, 10))])
    state["ocr"] = ocr
    r = client.post(
        "/api/v1/scan",
        files={
            "surface_image": ("g.jpg", JPEG, "image/jpeg"),
            "label_image": ("l.png", _png(), "image/png"),
        },
        data={"label_text": "60% cotton 30% polyester"},
    )
    body = r.json()
    assert r.status_code == 200
    assert [f["name"] for f in body["stated_composition"]["fibers"]] == ["polyester"]
    assert "LABEL_TEXT_UNREADABLE" in [f["code"] for f in body["flags"]]


def test_typed_label_uses_shell_and_ignores_lining(state):
    r = client.post(
        "/api/v1/scan",
        files={"surface_image": ("g.jpg", JPEG, "image/jpeg")},
        data={"label_text": "Shell: 100% cotton. Lining: 100% polyester"},
    )
    assert r.status_code == 200
    assert [f["name"] for f in r.json()["stated_composition"]["fibers"]] == ["cotton"]


def test_undecodable_label_photo_abstains_without_rejecting_scan(state):
    state["ocr"] = FakeOcr()
    r = client.post(
        "/api/v1/scan",
        files={
            "surface_image": ("g.jpg", JPEG, "image/jpeg"),
            "label_image": ("l.png", b"\x89PNG\r\n\x1a\ntruncated", "image/png"),
        },
    )
    assert r.status_code == 200
    assert "LABEL_UNREADABLE" in [f["code"] for f in r.json()["flags"]]


def test_unreadable_label_explains_itself(state):
    state["ocr"] = FakeOcr([TextLine("MADE IN PAKISTAN", 0.9, (0, 0, 1, 1))])
    r = client.post(
        "/api/v1/scan",
        files={
            "surface_image": ("g.jpg", JPEG, "image/jpeg"),
            "label_image": ("l.png", _png(), "image/png"),
        },
    )
    body = r.json()
    assert body["verdict"] == "INSUFFICIENT_EVIDENCE"
    assert {"code": "NO_LABEL_TEXT", "severity": "info"}.items() <= body["flags"][0].items()


def test_failing_ocr_is_an_info_flag_not_a_500(state):
    state["ocr"] = FakeOcr(error=RuntimeError("engine died"))
    r = client.post(
        "/api/v1/scan",
        files={
            "surface_image": ("g.jpg", JPEG, "image/jpeg"),
            "label_image": ("l.png", _png(), "image/png"),
        },
    )
    assert r.status_code == 200
    assert [f["code"] for f in r.json()["flags"]] == ["COMPONENT_FAILED"]


def test_garment_and_notes_reach_the_response(state):
    state["predictor"] = FakePredictor(
        VisionOutput(
            None,
            None,
            None,
            garment=GarmentOutput("pants", 0.8, (0.1, 0.2, 0.9, 0.95)),
            notes=(Note("COMPONENT_FAILED", "segmenter failed: RuntimeError"),),
        )
    )
    body = client.post(
        "/api/v1/scan", files={"surface_image": ("g.jpg", JPEG, "image/jpeg")}
    ).json()
    assert body["garment"] == {"label": "pants", "confidence": 0.8, "box": [0.1, 0.2, 0.9, 0.95]}
    assert body["flags"][0]["severity"] == "info"


def test_undecodable_photo_is_a_422(state):
    # Review Focus 3: an iPhone HEIC upload must be a clear client error.
    state["predictor"] = FakePredictor(error=UnsupportedImage("cannot decode image: heic"))
    r = client.post("/api/v1/scan", files={"surface_image": ("g.jpg", JPEG, "image/jpeg")})
    assert r.status_code == 422 and "decode" in r.json()["detail"]


def test_stub_is_still_the_default(state):
    assert isinstance(main._state["predictor"], StubPredictor)


HEIC = b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic" + b"\x00" * 32


def test_heic_is_a_422_even_against_the_stub():
    # Final review, Important #3: the app team builds against the stub, so it must reject
    # what production rejects, or the 422 first appears in the demo.
    r = client.post("/api/v1/scan", files={"surface_image": ("g.heic", HEIC, "image/heic")})
    assert r.status_code == 422 and "HEIC" in r.json()["detail"]


def test_a_junk_label_photo_is_a_422_even_against_the_stub():
    r = client.post(
        "/api/v1/scan",
        files={
            "surface_image": ("g.jpg", JPEG, "image/jpeg"),
            "label_image": ("l.png", b"not an image", "image/png"),
        },
    )
    assert r.status_code == 422 and "label_image" in r.json()["detail"]


def test_an_empty_upload_is_a_422():
    r = client.post("/api/v1/scan", files={"surface_image": ("g.jpg", b"", "image/jpeg")})
    assert r.status_code == 422


def _saved(root):
    import sqlite3

    con = sqlite3.connect(root / "scans.sqlite3")
    try:
        return [r[0] for r in con.execute("select scan_id from scans")]
    finally:
        con.close()


def test_an_answered_scan_is_kept_with_its_photo(state, tmp_path):
    from services.api.store import ScanStore

    state["store"] = ScanStore(tmp_path)
    r = client.post("/api/v1/scan", files={"surface_image": ("a.jpg", JPEG, "image/jpeg")},
                    data={"label_text": "100% COTTON"})  # fmt: skip
    body = r.json()
    assert _saved(tmp_path) == [body["scan_id"]]
    assert (tmp_path / "photos" / f"{body['scan_id']}_garment.jpg").read_bytes() == JPEG
    assert "NOT_SAVED" not in {f["code"] for f in body["flags"]}


def test_a_scan_that_cannot_be_saved_still_gets_its_verdict_and_says_so(state):
    class DiskFull:
        def save(self, *args):
            raise OSError(28, "No space left on device")

    state["store"] = DiskFull()
    r = client.post("/api/v1/scan", files={"surface_image": ("a.jpg", JPEG, "image/jpeg")})
    assert r.status_code == 200 and r.json()["verdict"] == "INSUFFICIENT_EVIDENCE"
    [flag] = [f for f in r.json()["flags"] if f["code"] == "NOT_SAVED"]
    assert flag["severity"] == "info" and "OSError" in flag["message"]


def test_a_rejected_upload_is_not_kept(state, tmp_path):
    from services.api.store import ScanStore

    state["store"] = ScanStore(tmp_path)
    heic = b"\x00\x00\x00\x18ftypheic" + b"\x00" * 16
    r = client.post("/api/v1/scan", files={"surface_image": ("a.heic", heic, "image/heic")})
    assert r.status_code == 422 and _saved(tmp_path) == []


def test_capture_quality_reaches_the_response(state):
    quality = {"blur": 812.5, "exposure": "ok", "framing": "cut_off"}
    state["predictor"] = FakePredictor(VisionOutput(None, None, None, quality=quality))
    r = client.post("/api/v1/scan", files={"surface_image": ("a.jpg", JPEG, "image/jpeg")})
    assert r.json()["capture_quality"] == quality


def test_abstaining_heads_report_closest_matches_but_no_verdict(state):
    state["predictor"] = FakePredictor(
        VisionOutput(None, None, None, candidates={"structure": [("knit", 0.32), ("crepe", 0.2)]})
    )
    body = client.post(
        "/api/v1/scan", files={"surface_image": ("g.jpg", JPEG, "image/jpeg")}
    ).json()
    assert body["structure"] is None and body["verdict"] == "INSUFFICIENT_EVIDENCE"
    assert body["candidates"] == {"structure": [["knit", 0.32], ["crepe", 0.2]]}
