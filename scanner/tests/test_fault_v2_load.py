"""FaultDetector on format-2 folders: backbone aliases, model info, config-driven fallback gate and
per-fabric memory banks. Stub networks only, no torch."""

import json
import sys
import types

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("cv2")
pytest.importorskip("scipy")

from services.vision import fault as fault_mod  # noqa: E402
from services.vision.fault import FABRIC_ENV, FaultDetector, normalize_backbone  # noqa: E402

DIGEST = "ab" * 32


@pytest.fixture(autouse=True)
def no_fabric_env(monkeypatch):
    monkeypatch.delenv(FABRIC_ENV, raising=False)


def _v1_cfg():
    return {
        "backbone": "dinov2reg_vit_base_14",
        "image_size": 448,
        "thresholds": {"default": 0.5, "wfdd__grey": 0.4},
        "max_map_median": 0.2,
        "relative_z": 7.5,
        "version": "fault-wfdd-v1",
    }


def _v2_cfg(**extra):
    cfg = _v1_cfg() | {
        "format": 2,
        "method": "dinomaly",
        "version": "fault-dinomaly-vitb14-dabababab",
        "backbone": "vitb14",
        "tile": 392,
        "categories": ["wfdd__grey", "aitex__plain"],
        "trained_on": {"manifest_sha256": DIGEST, "rows": 4},
    }
    return cfg | extra


def _folder(tmp_path, cfg, banks=()):
    d = tmp_path / "fault"
    d.mkdir(parents=True)
    (d / "config.json").write_text(json.dumps(cfg))
    (d / "weights.pt").write_bytes(b"x")
    if banks:
        (d / "memory").mkdir()
        (d / "encoders").mkdir()
        (d / "encoders" / "dinov2.pt").write_bytes(b"enc")
    for name, thr, gate, layers in banks:
        np.savez(
            d / "memory" / f"{name}.npz",
            bank=np.zeros((len(layers), 4, 3), np.float16),
            meta=np.array(json.dumps({"layers": list(layers), "k": 1})),
        )
        side = {"thresholds": {"default": thr}, "params": {"layers": list(layers), "k": 1}}
        if gate is not None:
            side["max_map_median"] = gate
        (d / "memory" / f"{name}.json").write_text(json.dumps(side))
    return d


@pytest.fixture
def fake_dinomaly(monkeypatch):
    seen = {}

    class Dinomaly:
        def __init__(self, repo, backbone, device):
            seen.update(repo=repo, backbone=backbone, device=device)

        def load(self, path):
            seen["weights"] = path

        def score_tiles(self, tiles):
            return [np.zeros(t.shape[:2], np.float32) for t in tiles]

    mod = types.ModuleType("training.fault.methods.dinomaly")
    mod.Dinomaly = Dinomaly
    monkeypatch.setitem(sys.modules, "training.fault.methods.dinomaly", mod)
    return seen


class Stub(FaultDetector):
    """Base model: anomaly = red / 255. Memory banks: a flat 0.3 with the red square at 0.9."""

    def __init__(self, model_dir, fabric=None):
        self.bank_calls = []
        super().__init__(model_dir, "cpu", fabric=fabric)

    def _load_model(self):
        return None

    def _score_tiles(self, tiles):
        return [t[:, :, 0].astype(np.float32) / 255.0 for t in tiles]

    def _load_bank(self, fabric):
        stub = self

        class Net:
            def score_tiles(self, tiles):
                stub.bank_calls.append(fabric)
                return [np.where(t[:, :, 0] > 200, 0.9, 0.3).astype(np.float32) for t in tiles]

        return Net()


def _image():
    img = np.full((300, 400, 3), 30, np.uint8)
    img[100:160, 200:260] = 255
    return img


# ---- loading ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "arch, canonical",
    [
        ("vits14", "dinov2reg_vit_small_14"),
        ("vitb14", "dinov2reg_vit_base_14"),
        ("vitl14", "dinov2reg_vit_large_14"),
        ("dinov2reg_vit_large_14", "dinov2reg_vit_large_14"),
    ],
)
def test_v2_folder_loads_any_backbone_size(tmp_path, fake_dinomaly, arch, canonical):
    d = _folder(tmp_path, _v2_cfg(backbone=arch))
    det = FaultDetector(d, "cpu")
    assert fake_dinomaly == {
        "repo": str(d / "Dinomaly"),
        "backbone": canonical,
        "device": "cpu",
        "weights": d / "weights.pt",
    }
    assert det.backbone == canonical
    assert det.info["format"] == 2 and det.info["trained_on"] == DIGEST
    assert det.info["categories"] == ["wfdd__grey", "aitex__plain"]
    assert det.info["fabrics"] == [] and det.info["fabric"] is None


def test_arch_alone_names_the_backbone_and_neither_is_an_error(tmp_path, fake_dinomaly):
    cfg = _v2_cfg()
    cfg.pop("backbone")
    cfg["arch"] = "vitl14"
    assert FaultDetector(_folder(tmp_path / "a", cfg), "cpu").backbone == "dinov2reg_vit_large_14"
    cfg.pop("arch")
    with pytest.raises(ValueError, match="'backbone'"):
        FaultDetector(_folder(tmp_path / "b", cfg), "cpu")


def test_v1_config_loads_as_before(tmp_path, fake_dinomaly):
    det = FaultDetector(_folder(tmp_path, _v1_cfg()), "cpu")
    assert fake_dinomaly["backbone"] == "dinov2reg_vit_base_14"
    assert det.version == "fault-wfdd-v1" and det.threshold == 0.5
    assert det.info["format"] == 1 and det.info["trained_on"] is None
    assert normalize_backbone("vit_s") == "vit_s"  # unknown names pass through unchanged


def test_v2_scan_reports_the_version_with_the_data_hash(tmp_path):
    out = Stub(_folder(tmp_path, _v2_cfg())).detect(_image(), None)
    assert out.model_version == "fault-dinomaly-vitb14-dabababab"
    assert out.is_fault and out.reference == "trained" and out.threshold == 0.5


# ---- self_relative gate comes from config -----------------------------------------------------


@pytest.mark.parametrize("gate, reference", [(0.05, "self_relative"), (0.5, "trained")])
def test_fallback_gate_is_the_configs_max_map_median(tmp_path, gate, reference):
    img = np.full((300, 400, 3), 30, np.uint8)  # map median 30/255 = 0.118
    img[100:160, 200:260, 0] = 255
    out = Stub(_folder(tmp_path, _v2_cfg(max_map_median=gate))).detect(img, None)
    assert out.reference == reference and out.is_fault


def test_relative_z_comes_from_config(tmp_path):
    rng = np.random.default_rng(0)
    img = np.full((300, 400, 3), 120, np.uint8)
    img[:, :, 0] = rng.integers(110, 131, (300, 400))
    img[100:160, 200:260, 0] = 160
    loose = Stub(_folder(tmp_path / "a", _v2_cfg(relative_z=3.0))).detect(img, None)
    strict = Stub(_folder(tmp_path / "b", _v2_cfg(relative_z=50.0))).detect(img, None)
    assert loose.reference == strict.reference == "self_relative"
    assert loose.is_fault and not strict.is_fault
    assert strict.threshold > loose.threshold


# ---- per-fabric memory banks ------------------------------------------------------------------


BANKS = (("denim", 0.5, 0.35, (5, 8, 11)), ("silk", 0.95, None, (5, 8, 11)))


def test_banks_are_found_and_unused_without_a_fabric(tmp_path):
    det = Stub(_folder(tmp_path, _v2_cfg(), BANKS))
    assert det.info["fabrics"] == ["denim", "silk"]
    out = det.detect(_image(), None)
    assert det.bank_calls == [] and out.model_version == det.version and out.threshold == 0.5


def test_named_fabric_uses_its_bank_threshold_and_gate(tmp_path):
    det = Stub(_folder(tmp_path, _v2_cfg(max_map_median=0.01), BANKS))
    out = det.detect(_image(), None, fabric="denim")
    assert det.bank_calls and set(det.bank_calls) == {"denim"}
    # the bank's own gate (0.35) keeps the 0.3 floor on the trained branch, not the folder's 0.01
    assert out.reference == "trained" and out.threshold == 0.5 and out.is_fault
    assert out.score == pytest.approx(0.9)
    assert out.model_version == "fault-dinomaly-vitb14-dabababab+fabric=denim"
    silk = det.detect(_image(), None, fabric="silk")
    assert not silk.is_fault and silk.threshold == 0.95  # no gate in silk.json: never relative


def test_unknown_fabric_per_scan_falls_back_to_the_trained_model(tmp_path):
    det = Stub(_folder(tmp_path, _v2_cfg(), BANKS))
    out = det.detect(_image(), None, fabric="wool")
    assert det.bank_calls == [] and out.model_version == det.version


def test_thresholds_key_is_a_fabric_without_a_bank(tmp_path):
    det = Stub(_folder(tmp_path, _v2_cfg()))
    out = det.detect(_image(), None, fabric="wfdd__grey")
    assert out.threshold == 0.4 and out.model_version.endswith("+fabric=wfdd__grey")
    assert det.detect(_image(), None, fabric="default").threshold == 0.5  # not a fabric


def test_default_fabric_from_env_then_config(tmp_path, monkeypatch):
    cfg = _v2_cfg(memory={"encoder_file": "encoders/dinov2.pt", "default_fabric": "silk"})
    d = _folder(tmp_path, cfg, BANKS)
    assert Stub(d).fabric == "silk"
    monkeypatch.setenv(FABRIC_ENV, "denim")
    det = Stub(d)
    assert det.fabric == "denim" and det.info["fabric"] == "denim"
    assert det.detect(_image(), None).model_version.endswith("+fabric=denim")
    assert det.detect(_image(), None, fabric="silk").threshold == 0.95  # the request wins
    assert Stub(d, fabric="silk").fabric == "silk"  # constructor over env
    monkeypatch.setenv(FABRIC_ENV, "wool")
    with pytest.raises(ValueError, match="'wool' not in"):
        Stub(d)
    monkeypatch.setenv(FABRIC_ENV, "")
    assert Stub(d).fabric == "silk"


def test_enrolled_memory_folder_ignores_the_fabric_env(tmp_path, monkeypatch):
    d = tmp_path / "fabric"
    d.mkdir()
    cfg = {
        "method": "memory",
        "version": "fabric-denim",
        "fabric": "denim",
        "encoder_file": "enc.pt",
        "memory_file": "memory.npz",
        "image_size": 392,
        "thresholds": {"default": 0.3},
    }
    (d / "config.json").write_text(json.dumps(cfg))
    monkeypatch.setenv(FABRIC_ENV, "denim")
    det = Stub(d)
    assert det.fabric is None and det.banks == {}


def test_missing_bank_config_is_a_clear_error_on_use(tmp_path):
    d = _folder(tmp_path, _v2_cfg(), BANKS)
    (d / "memory" / "silk.json").unlink()
    det = Stub(d)
    with pytest.raises(FileNotFoundError, match="silk.json"):
        det.detect(_image(), None, fabric="silk")


@pytest.fixture
def fake_memory(monkeypatch):
    made = []

    class FabricMemory:
        def __init__(self, encoder_file, device, layers=(5, 8, 11), k=1, **kw):
            self.encoder_file, self.device = encoder_file, device
            self.layers, self.k = tuple(layers), k
            self._ref = object()  # stands for the encoder
            self.loaded = None
            made.append(self)

        def load(self, path):
            self.loaded = path

        def score_tiles(self, tiles):
            return [np.zeros((392, 392), np.float32) for _ in tiles]

    mod = types.ModuleType("training.fault.methods.memory")
    mod.FabricMemory = FabricMemory
    monkeypatch.setitem(sys.modules, "training.fault.methods.memory", mod)
    return made


class StubBase(FaultDetector):
    """Real bank loading (with a fake FabricMemory), stub base model."""

    def _load_model(self):
        return None


def test_banks_load_with_the_folder_encoder_and_share_it(tmp_path, fake_memory):
    banks = (*BANKS, ("linen", 0.5, None, (2, 5)))
    cfg = _v2_cfg(memory={"encoder_file": "encoders/dinov2.pt"})
    d = _folder(tmp_path, cfg, banks)
    det = StubBase(d, "cpu")
    for name in ("denim", "silk", "linen"):
        assert not det.detect(_image(), None, fabric=name).is_fault
    denim, silk, linen = fake_memory
    assert denim.encoder_file == str(d / "encoders" / "dinov2.pt") and denim.device == "cpu"
    assert denim.loaded == d / "memory" / "denim.npz" and denim.layers == (5, 8, 11)
    assert silk._ref is denim._ref  # same layers: one encoder
    assert linen._ref is not denim._ref and linen.layers == (2, 5)
    det.detect(_image(), None, fabric="denim")
    assert len(fake_memory) == 3  # loaded once, cached


def test_bank_without_an_encoder_names_the_key(tmp_path, fake_memory):
    det = StubBase(_folder(tmp_path / "a", _v2_cfg(), BANKS), "cpu")
    with pytest.raises(ValueError, match="memory.encoder_file"):
        det.detect(_image(), None, fabric="denim")
    cfg = _v2_cfg(memory={"encoder_file": "encoders/missing.pt"})
    det = StubBase(_folder(tmp_path / "b", cfg, BANKS), "cpu")
    with pytest.raises(FileNotFoundError, match="missing.pt"):
        det.detect(_image(), None, fabric="denim")


def test_exported_folder_loads(tmp_path, monkeypatch, fake_dinomaly):
    """The exporter's output is what the loader reads (end to end, fakes for torch)."""
    from tests.test_fault_export import _export, _fake_save
    from training.fault import export

    monkeypatch.setattr(export, "_save_weights", _fake_save)
    out, cfg = _export(tmp_path)
    det = FaultDetector(out, "cpu")
    assert det.version == cfg["version"] and det.threshold == 0.12
    assert (
        det.max_map_median == 0.1 and det.info["trained_on"] == cfg["trained_on"]["manifest_sha256"]
    )
    assert fake_dinomaly["backbone"] == "dinov2reg_vit_base_14"
    assert fault_mod.find_memory_banks(out) == {}
