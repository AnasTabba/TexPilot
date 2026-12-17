"""Few-shot fabric memory and enrolment, with the DINOv2 encoder replaced by a fake that turns each
14 x 14 patch into its mean colour. CPU only, no model weights, no timm."""

import json

import numpy as np
import pytest

torch = pytest.importorskip("torch")

from training.fault import enroll as enroll_mod  # noqa: E402
from training.fault.methods.memory import (  # noqa: E402
    MEMORY_FILE,
    FabricMemory,
    nearest_distance,
)
from training.fault.methods.selfref import GRID, TILE  # noqa: E402

PATCH = TILE // GRID


def _fake_tokens(self, x):
    """(B, 3, TILE, TILE) normalised -> (B, L, P, 3): mean colour per patch, same for each layer."""
    pooled = torch.nn.functional.avg_pool2d(x, PATCH)  # (B, 3, GRID, GRID)
    tok = pooled.flatten(2).transpose(1, 2)  # (B, P, 3)
    tok = tok + torch.tensor([3.0, 0.0, 0.0])  # keep vectors away from the origin
    return tok[:, None].expand(-1, len(self.layers), -1, -1).contiguous()


@pytest.fixture
def memory(monkeypatch):
    monkeypatch.setattr("training.fault.methods.selfref.SelfReference._tokens", _fake_tokens)
    return FabricMemory(device="cpu", layers=(5, 8, 11), max_bank=5000)


def _cloth(seed: int, size=TILE) -> np.ndarray:
    rng = np.random.default_rng(seed)
    base = np.full((size, size, 3), 128, np.uint8)
    return np.clip(base + rng.integers(-6, 7, base.shape), 0, 255).astype(np.uint8)


def _with_stain(img: np.ndarray, y=200, x=100, s=40) -> np.ndarray:
    out = img.copy()
    out[y : y + s, x : x + s] = (200, 30, 30)
    return out


def test_nearest_distance_finds_the_closest_and_chunks_agree():
    bank = torch.nn.functional.normalize(torch.randn(50, 8), dim=-1)
    q = bank[[3, 7]].clone()
    d = nearest_distance(q, bank, k=1)
    assert torch.allclose(d, torch.zeros(2), atol=1e-5)
    far = torch.nn.functional.normalize(torch.randn(4, 8), dim=-1)
    assert torch.allclose(
        nearest_distance(far, bank, k=3, chunk=7), nearest_distance(far, bank, k=3), atol=1e-6
    )
    with pytest.raises(ValueError):
        nearest_distance(far, bank[:2], k=3)


def test_stain_on_learned_cloth_is_the_hottest_spot(memory):
    memory.fit([_cloth(i) for i in range(3)])
    (good,) = memory.score_tiles([_cloth(9)])
    (bad,) = memory.score_tiles([_with_stain(_cloth(9))])
    assert good.shape == bad.shape == (TILE, TILE)
    y, x = np.unravel_index(np.argmax(bad), bad.shape)
    assert 200 <= y < 240 and 100 <= x < 140
    assert bad.max() > 5 * good.max()


def test_memory_is_capped_and_needs_fit(memory):
    with pytest.raises(RuntimeError):
        memory.score_tiles([_cloth(1)])
    memory.max_bank = 100
    memory.fit([_cloth(i) for i in range(2)])
    assert memory.bank.shape == (3, 100, 3)
    with pytest.raises(ValueError):
        memory.fit([])
    with pytest.raises(ValueError):
        memory.score_tiles([np.zeros((10, 10, 3), np.uint8)])


def test_rotations_add_copies(memory):
    memory.fit([_cloth(1)])
    plain = memory.bank.shape[1]
    memory.rotations = True
    memory.fit([_cloth(1)])
    assert memory.bank.shape[1] == 4 * plain


def test_save_and_load_round_trip(memory, tmp_path, monkeypatch):
    memory.fit([_cloth(i) for i in range(2)])
    path = memory.save(tmp_path)
    assert path.name == MEMORY_FILE
    other = FabricMemory(device="cpu", layers=(5, 8, 11))
    other.load(path)
    assert torch.allclose(other.bank, memory.bank, atol=1e-2)
    wrong = FabricMemory(device="cpu", layers=(11,))
    with pytest.raises(ValueError):
        wrong.load(path)


def test_split_photos_keeps_both_sides():
    assert enroll_mod.split_photos(4, 4) == ([0, 1, 2], [3])
    assert enroll_mod.split_photos(8, 4) == ([0, 1, 2, 4, 5, 6], [3, 7])
    assert enroll_mod.split_photos(3, 4) == ([0, 1], [2])
    with pytest.raises(ValueError):
        enroll_mod.split_photos(2, 4)


def test_crossfold_scores_every_photo_once_by_a_memory_that_never_saw_it():
    folds = enroll_mod.crossfold(10, 4)
    assert len(folds) == 4
    held = sorted(i for _, h in folds for i in h)
    assert held == list(range(10))
    for fit, h in folds:
        assert not set(fit) & set(h) and sorted(fit + h) == list(range(10))
    assert len(enroll_mod.crossfold(3, 4)) == 3
    assert len(enroll_mod.crossfold(5, 1)) == 2  # never a fold that holds every photo
    with pytest.raises(ValueError):
        enroll_mod.crossfold(2, 4)


def test_holdout_calibration_is_still_available(memory, tmp_path):
    enc = tmp_path / "encoder.pt"
    enc.write_bytes(b"x")
    photos = [_cloth(i, size=600) for i in range(8)]
    cfg = enroll_mod.enroll(
        photos, tmp_path / "h", "h", str(enc), method=memory, audit=False, calibration="holdout"
    )
    info = cfg["enrolment"]
    assert info["calibration"] == "holdout"
    assert (info["memory_photos"], info["calibration_photos"]) == (6, 2)
    with pytest.raises(ValueError, match="calibration"):
        enroll_mod.enroll(photos, tmp_path / "x", "x", str(enc), method=memory, calibration="no")


def test_photo_tiles_match_the_scanner_tiling():
    tiles = enroll_mod.photo_tiles(_cloth(1, size=900))
    assert tiles and all(t.shape == (TILE, TILE, 3) for t in tiles)
    assert len(tiles) <= 6


def test_enroll_writes_a_folder_the_scanner_can_load(memory, tmp_path):
    from services.vision.fault import FaultDetector

    enc = tmp_path / "encoder.pt"
    enc.write_bytes(b"x")
    out = tmp_path / "fabric"
    photos = [_cloth(i, size=600) for i in range(8)]
    cfg = enroll_mod.enroll(photos, out, "grey-test", str(enc), method=memory)
    info = cfg["enrolment"]
    assert cfg["method"] == "memory" and info["calibration"] == "crossfold"
    assert info["calibration_photos"] == info["memory_photos"] == 8  # every photo, both ways
    assert info["false_alarm_floor"] == pytest.approx(1 / 9, abs=1e-4)
    saved = json.loads((out / "config.json").read_text())
    assert saved == cfg and (out / MEMORY_FILE).is_file()

    det = FaultDetector(out, "cpu")
    assert det.method == "memory" and det.version == "fabric-grey-test"
    clean = det.detect(_cloth(42, size=600), None)
    stained = det.detect(_with_stain(_cloth(42, size=600), y=300, x=300, s=60), None)
    assert clean.reference == stained.reference == "trained"
    assert not clean.is_fault
    assert stained.is_fault and stained.regions
    x0, y0, x1, y1 = stained.regions[0].box
    assert x0 < 0.6 and x1 > 0.5 and y0 < 0.6 and y1 > 0.5


def test_enroll_audit_holds_back_a_stained_photo(memory, tmp_path):
    """A photo of faulty cloth among the enrolment photos is held back, so the stain stays a
    fault; without the audit the same stain is learned as normal cloth."""
    enc = tmp_path / "encoder.pt"
    enc.write_bytes(b"x")
    photos = [_cloth(i, size=600) for i in range(8)]
    photos[1] = _with_stain(photos[1], y=300, x=300, s=60)  # lands in the memory
    cfg = enroll_mod.enroll(photos, tmp_path / "a", "audited", str(enc), method=memory)
    info = cfg["enrolment"]
    assert info["audit"]["held_back"] == [1]
    assert info["photos"] == 8 and info["photos_used"] == 7

    from services.vision.fault import FaultDetector

    stained = _with_stain(_cloth(42, size=600), y=300, x=300, s=60)
    audited = FaultDetector(tmp_path / "a", "cpu").detect(stained, None)
    assert audited.is_fault
    cfg = enroll_mod.enroll(photos, tmp_path / "b", "open", str(enc), method=memory, audit=False)
    assert cfg["enrolment"]["audit"] is None
    learned = FaultDetector(tmp_path / "b", "cpu").detect(stained, None)
    assert learned.score < audited.score / 10  # the stain was learned as cloth


def test_memory_config_needs_its_files(tmp_path):
    from services.vision.fault import FaultDetector

    d = tmp_path / "m"
    d.mkdir()
    cfg = {"method": "memory", "version": "v", "image_size": 392, "thresholds": {"default": 0.5}}
    (d / "config.json").write_text(json.dumps(cfg))
    with pytest.raises(ValueError, match="encoder_file"):
        FaultDetector(d, "cpu")
    (d / "config.json").write_text(
        json.dumps({**cfg, "encoder_file": "enc.pt", "memory_file": MEMORY_FILE})
    )
    with pytest.raises(FileNotFoundError):
        FaultDetector(d, "cpu")
