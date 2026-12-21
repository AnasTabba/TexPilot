"""Per-scan fault fabric: GET /api/v1/fabrics and ``fault_fabric`` on POST /api/v1/scan.

Fakes and a stub-network FaultDetector only; no torch, no model files."""

import io
import json
import threading

import pytest
from fastapi.testclient import TestClient

from services.api import main
from services.api.main import app
from services.vision.predictor import FaultOutput, StubPredictor, VisionOutput

client = TestClient(app)
JPEG = b"\xff\xd8\xff\xe0 stub never decodes this"


@pytest.fixture
def state():
    saved = dict(main._state)
    yield main._state
    main._state.clear()
    main._state.update(saved)


class Fault:
    def __init__(self, fabric=None):
        self.fabric = fabric


class FabricPredictor:
    """A predictor whose fault model knows some fabrics; records how each scan called it."""

    def __init__(self, names=("denim-3x1", "wfdd__grey"), default=None):
        self.names = list(names)
        self.fault = Fault(default)
        self.calls = []

    def fault_fabrics(self):
        return self.names

    def predict(self, image_bytes, **kwargs):
        self.calls.append(kwargs)
        return VisionOutput(None, None, None)


class OldPredictor:
    """The pre-change predictor signature: no keywords at all."""

    def __init__(self):
        self.calls = 0

    def predict(self, image_bytes):
        self.calls += 1
        return VisionOutput(None, None, None)


def _scan(image=JPEG, **data):
    files = {"surface_image": ("g.jpg", image, "image/jpeg")}
    return client.post("/api/v1/scan", files=files, data=data)


# --- GET /api/v1/fabrics ----------------------------------------------------------------------


def test_stub_scanner_lists_no_fabrics(state):
    state.update(predictor=StubPredictor(), model_version="stub-0")
    assert client.get("/api/v1/fabrics").json() == {"fabrics": [], "default": None}


def test_fabrics_and_default_come_from_the_loaded_fault_model(state):
    state["predictor"] = FabricPredictor(default="wfdd__grey")
    assert client.get("/api/v1/fabrics").json() == {
        "fabrics": ["denim-3x1", "wfdd__grey"],
        "default": "wfdd__grey",
    }


def test_a_default_the_list_does_not_have_is_not_reported(state):
    state["predictor"] = FabricPredictor(default="gone")
    assert client.get("/api/v1/fabrics").json()["default"] is None


def test_a_failing_listing_hides_the_choice(state):
    p = FabricPredictor()

    def boom():
        raise RuntimeError("broken folder")

    p.fault_fabrics = boom
    state["predictor"] = p
    assert client.get("/api/v1/fabrics").json() == {"fabrics": [], "default": None}


# --- fault_fabric on POST /api/v1/scan ----------------------------------------------------------


def test_absent_fault_fabric_calls_the_predictor_exactly_as_before(state):
    old = OldPredictor()
    state["predictor"] = old
    assert _scan().status_code == 200
    assert old.calls == 1
    p = FabricPredictor()
    state["predictor"] = p
    assert _scan().status_code == 200
    assert _scan(flat_fabric="true").status_code == 200
    assert p.calls == [{}, {"flat_fabric": True}]


@pytest.mark.parametrize("blank", ["", "   "])
def test_blank_fault_fabric_is_absent(state, blank):
    p = FabricPredictor()
    state["predictor"] = p
    assert _scan(fault_fabric=blank).status_code == 200
    assert p.calls == [{}]


def test_known_fabric_reaches_the_predictor_for_that_scan(state):
    p = FabricPredictor()
    state["predictor"] = p
    assert _scan(fault_fabric="denim-3x1", flat_fabric="true").status_code == 200
    assert _scan(fault_fabric=" wfdd__grey ").status_code == 200
    assert p.calls == [
        {"flat_fabric": True, "fault_fabric": "denim-3x1"},
        {"fault_fabric": "wfdd__grey"},
    ]


def test_unknown_fabric_is_a_422_that_names_the_known_ones(state):
    p = FabricPredictor()
    state["predictor"] = p
    r = _scan(fault_fabric="silk")
    assert r.status_code == 422
    detail = r.json()["detail"]
    assert "silk" in detail and "denim-3x1" in detail and "wfdd__grey" in detail
    assert p.calls == []


def test_a_scanner_without_fabrics_refuses_any_fabric(state):
    state.update(predictor=StubPredictor(), model_version="stub-0")
    r = _scan(fault_fabric="denim-3x1")
    assert r.status_code == 422
    assert "no fabric choices" in r.json()["detail"]


@pytest.mark.parametrize(
    "name",
    [
        "../../etc/passwd",
        "../memory/denim-3x1",
        "memory/denim-3x1",
        "denim-3x1/../../x",
        "..",
        ".hidden",
        "/abs",
        "C:\\x",
        "denim 3x1",
        "denim-3x1\x00",
        "x" * 65,
        "%2e%2e%2f",
    ],
)
def test_names_that_are_not_plain_fabric_names_never_reach_the_model(state, name):
    p = FabricPredictor(names=["denim-3x1", "..", "memory/denim-3x1", "x" * 65])
    state["predictor"] = p
    r = _scan(fault_fabric=name)
    assert r.status_code == 422
    assert isinstance(r.json()["detail"], str)
    assert p.calls == []


def test_the_fabric_is_checked_before_the_upload_is_read(state):
    p = FabricPredictor()
    state["predictor"] = p
    r = _scan(image=b"not an image at all", fault_fabric="silk")
    assert r.status_code == 422 and "silk" in r.json()["detail"]


# --- the real wiring: ScannerPredictor -> FaultDetector.detect(fabric=) -------------------------

np = pytest.importorskip("numpy")
pytest.importorskip("cv2")
pytest.importorskip("scipy")
Image = pytest.importorskip("PIL.Image")

from services.vision.fault import FABRIC_ENV, FaultDetector  # noqa: E402
from services.vision.scanner import ScannerPredictor  # noqa: E402


@pytest.fixture(autouse=True)
def no_fabric_env(monkeypatch):
    monkeypatch.delenv(FABRIC_ENV, raising=False)


class StubDetector(FaultDetector):
    """Trained model: red / 255. Memory banks: flat 0.3, the bright square 0.9. The bank scorer
    waits on a barrier so two scans are inside ``detect`` at the same time."""

    barrier = None

    def _load_model(self):
        return None

    def _score_tiles(self, tiles):
        return [t[:, :, 0].astype(np.float32) / 255.0 for t in tiles]

    def _load_bank(self, fabric):
        owner = self

        class Net:
            def score_tiles(self, tiles):
                if owner.barrier is not None:
                    owner.barrier.wait(timeout=10)
                return [np.where(t[:, :, 0] > 200, 0.9, 0.3).astype(np.float32) for t in tiles]

        return Net()


def _folder(tmp_path, banks=("denim-3x1", "twill"), default_fabric=None):
    d = tmp_path / "fault"
    (d / "memory").mkdir(parents=True)
    (d / "encoders").mkdir()
    (d / "encoders" / "dinov2.pt").write_bytes(b"enc")
    cfg = {
        "method": "dinomaly",
        "backbone": "vitb14",
        "image_size": 448,
        "thresholds": {"default": 0.5, "wfdd__grey": 0.4},
        "version": "fault-test",
        "memory": {"encoder_file": "encoders/dinov2.pt", "fabrics": list(banks)},
    }
    if default_fabric:
        cfg["memory"]["default_fabric"] = default_fabric
    (d / "config.json").write_text(json.dumps(cfg))
    (d / "weights.pt").write_bytes(b"x")
    for i, name in enumerate(banks):
        np.savez(d / "memory" / f"{name}.npz", bank=np.zeros((1, 4, 3), np.float16))
        side = {"thresholds": {"default": 0.6 + i / 10}, "params": {"layers": [1], "k": 1}}
        (d / "memory" / f"{name}.json").write_text(json.dumps(side))
    return d


class Det:
    """Never asked: every scan here is a flat fabric (whole photo)."""

    default_min_score = 0.3

    def detect(self, image):
        raise AssertionError("flat fabric scans skip the garment detector")


class Heads:
    def predict(self, views, **_):
        return VisionOutput(None, None, None)


def _jpeg(w=400, h=300):
    img = np.full((h, w, 3), 30, np.uint8)
    img[100:160, 200:260] = 255
    buf = io.BytesIO()
    Image.fromarray(img).save(buf, format="PNG")  # lossless: the square stays at 255
    return buf.getvalue()


def _scanner(detector):
    return ScannerPredictor(Det(), None, None, Heads(), fault=detector)


def test_fabric_names_are_the_banks_and_threshold_categories(tmp_path):
    det = StubDetector(_folder(tmp_path), "cpu")
    assert det.fabric_names() == ["denim-3x1", "twill", "wfdd__grey"]
    assert _scanner(det).fault_fabrics() == ["denim-3x1", "twill", "wfdd__grey"]
    assert ScannerPredictor(Det(), None, None, Heads()).fault_fabrics() == []


def test_scan_api_lists_and_uses_the_detectors_fabrics(tmp_path, state):
    det = StubDetector(_folder(tmp_path, default_fabric="twill"), "cpu")
    state["predictor"] = _scanner(det)
    assert client.get("/api/v1/fabrics").json() == {
        "fabrics": ["denim-3x1", "twill", "wfdd__grey"],
        "default": "twill",
    }
    plain = _scan(image=_jpeg(), flat_fabric="true").json()["fault"]
    assert plain["model_version"] == "fault-test+fabric=twill"
    chosen = _scan(image=_jpeg(), flat_fabric="true", fault_fabric="denim-3x1").json()["fault"]
    assert chosen["model_version"] == "fault-test+fabric=denim-3x1"
    assert chosen["threshold"] == pytest.approx(0.6)
    category = _scan(image=_jpeg(), flat_fabric="true", fault_fabric="wfdd__grey").json()
    assert category["fault"]["model_version"] == "fault-test+fabric=wfdd__grey"
    assert det.fabric == "twill"  # a scan's choice never becomes the folder's default


def test_two_scans_with_different_fabrics_at_once_keep_their_own(tmp_path):
    det = StubDetector(_folder(tmp_path), "cpu")
    det.barrier = threading.Barrier(2)
    scanner = _scanner(det)
    out = {}

    def run(name):
        out[name] = scanner.predict(_jpeg(), flat_fabric=True, fault_fabric=name).fault

    threads = [threading.Thread(target=run, args=(n,)) for n in ("denim-3x1", "twill")]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=20)
    assert {n: f.model_version for n, f in out.items()} == {
        "denim-3x1": "fault-test+fabric=denim-3x1",
        "twill": "fault-test+fabric=twill",
    }
    assert out["denim-3x1"].threshold == pytest.approx(0.6)
    assert out["twill"].threshold == pytest.approx(0.7)
    assert det.fabric is None
    # And the scan with no fabric is still the trained model, untouched by the two above.
    assert scanner.predict(_jpeg(), flat_fabric=True).fault.model_version == "fault-test"


def test_a_fault_stage_without_the_keyword_still_works_when_none_is_named():
    class OldFault:
        def __init__(self):
            self.calls = 0

        def detect(self, image, box):
            self.calls += 1
            return FaultOutput(0.1, False, 0.5, (), None, "old")

    fault = OldFault()
    out = ScannerPredictor(Det(), None, None, Heads(), fault=fault).predict(
        _jpeg(), flat_fabric=True
    )
    assert out.fault.model_version == "old" and fault.calls == 1


# --- Per-scan fabric and the plain verdict together (the depth merge) ---------------------------


class _NoGarments:
    default_min_score = 0.3

    def detect(self, image):
        return []


class _Heads:
    def predict(self, views, **_):
        return VisionOutput(None, None, None)


class _SelfRelativeFault:
    """Stands in for the fault model on a fabric unlike its training cloth: no spots of its own."""

    def __init__(self):
        self.fabrics = []

    def fabric_names(self):
        return ["denim-3x1"]

    def detect(self, image, box, fabric=None):
        self.fabrics.append(fabric)
        version = f"fault-1+fabric={fabric}"
        return FaultOutput(0.3, False, 0.5, (), None, version, None, "self_relative")


def test_a_named_fabric_scan_still_gets_the_pattern_check_and_a_plain_verdict(state):
    from PIL import Image

    from services.vision.scanner import ScannerPredictor
    from tests.fault_bench import make_photo

    fault = _SelfRelativeFault()
    state["predictor"] = ScannerPredictor(_NoGarments(), None, None, _Heads(), fault=fault)
    buf = io.BytesIO()
    Image.fromarray(make_photo("jersey_tshirt", 1000, None, size=(1200, 900))[0]).save(buf, "JPEG")
    body = _scan(buf.getvalue(), fault_fabric="denim-3x1").json()
    assert fault.fabrics == ["denim-3x1"]
    f = body["fault"]
    assert f["model_version"] == "fault-1+fabric=denim-3x1"
    assert (f["verdict"], f["confidence"], f["is_fault"]) == ("no_fault", "medium", False)
    assert f["pattern_score"] is not None and f["pattern_threshold"] is not None
    assert "eye" not in json.dumps(body).lower()
