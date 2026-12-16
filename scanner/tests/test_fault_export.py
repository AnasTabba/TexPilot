"""Fault model export, calibration and folder check. Stub weights and encoders, no torch."""

import csv
import hashlib
import json
import pickle
import re
import zipfile
from pathlib import Path
from types import SimpleNamespace

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("cv2")
pytest.importorskip("sklearn")
Image = pytest.importorskip("PIL.Image")

from training.fault import export  # noqa: E402

SCANNER = Path(__file__).resolve().parents[1]
BASE = "dinov2reg_vit_base_14"


def _fake_save(payload, path):
    """What torch.save writes, as far as the checker reads it: a zip with data.pkl, >= 1 MB."""
    meta = {k: v for k, v in payload.items() if k != "state_dict"}
    meta["state_dict"] = {k: "tensor" for k in payload["state_dict"]}
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("archive/data.pkl", pickle.dumps(meta, protocol=2))
        z.writestr("archive/data/0", b"\0" * (export.MIN_WEIGHTS_BYTES + 10))


@pytest.fixture(autouse=True)
def no_torch(monkeypatch):
    monkeypatch.setattr(export, "_save_weights", _fake_save)


def _repo(tmp_path, backbone=BASE):
    """A Dinomaly checkout: code, .git, the backbone's encoder (sparse) and another encoder."""
    repo = tmp_path / "repos" / "Dinomaly"
    (repo / "models").mkdir(parents=True)
    (repo / "models" / "vit_encoder.py").write_text("# stub\n")
    (repo / ".git").mkdir()
    (repo / ".git" / "HEAD").write_text("ref\n")
    weights = repo / export.ENCODER_DIR
    weights.mkdir(parents=True)
    name, smallest = export.ENCODERS[backbone]
    with (weights / name).open("wb") as f:
        f.truncate(smallest + 1)
    (weights / "dinov2_vits14_reg4_pretrain.pth").write_bytes(b"other")
    return repo


def _manifest(tmp_path):
    path = tmp_path / "manifest.csv"
    cols = ["id", "path", "source", "category", "label", "split", "synthetic"]
    rows = [
        ["a", "x/a.png", "wfdd", "wfdd__grey", "good", "train", "0"],
        ["b", "x/b.png", "wfdd", "wfdd__grey", "good", "test", "0"],
        ["c", "x/c.png", "aitex", "aitex__plain", "good", "train", "0"],
        ["d", "x/d.png", "aitex", "aitex__plain", "hole", "test", "1"],
    ]
    with path.open("w", newline="") as f:
        csv.writer(f).writerows([cols, *rows])
    return path


def _export(tmp_path, obj=None, **kw):
    tmp_path.mkdir(parents=True, exist_ok=True)
    args = dict(
        threshold={"default": 0.12, "wfdd__grey": 0.1},
        max_map_median=0.1,
        metrics=[{"category": "wfdd__grey", "f1": 0.9}],
        backbone="vitb14",
    )
    args.update(kw)
    if "data_manifest" not in args:
        args["data_manifest"] = _manifest(tmp_path)
    if "repo_dir" not in args:
        args["repo_dir"] = _repo(tmp_path)
    out = tmp_path / "out"
    return out, export.export_dinomaly(obj or {"blocks.0.w": 1}, out, **args)


# ---- calibration ------------------------------------------------------------------------------


def test_calibrate_pools_categories_and_sets_the_gate_from_medians():
    rng = np.random.default_rng(0)
    scores = {
        "tile_max": {"a": list(rng.uniform(0, 1, 400)), "b": list(rng.uniform(1, 2, 400))},
        "photo_max": {"a": [0.9], "b": [1.9]},
        "median": {"a": [0.02, 0.05], "b": [0.08]},
    }
    cal = export.calibrate(scores)
    pooled = np.concatenate([scores["tile_max"]["a"], scores["tile_max"]["b"]])
    assert cal["thresholds"]["default"] == pytest.approx(np.quantile(pooled, 0.995), abs=1e-6)
    assert cal["thresholds"]["a"] == pytest.approx(np.quantile(scores["tile_max"]["a"], 0.995))
    assert cal["thresholds"]["a"] < cal["thresholds"]["default"] <= cal["thresholds"]["b"]
    assert cal["max_map_median"] == pytest.approx(1.1 * 0.08)
    assert cal["calibration"]["photos"] == 3 and cal["calibration"]["far"] == 0.005
    photo = export.calibrate(scores, level="photo", margin=1.2, median_gate=2.0)
    assert photo["thresholds"]["a"] == pytest.approx(0.9 * 1.2)
    assert photo["max_map_median"] == pytest.approx(0.16)
    with pytest.raises(ValueError):
        export.calibrate(scores, level="pixel")
    with pytest.raises(ValueError):
        export.calibrate(scores, far=0)


def _red(tiles):
    return [t[:, :, 0].astype(np.float32) / 255.0 for t in tiles]


def test_calibration_scores_match_what_the_scanner_scores(tmp_path):
    from services.vision.fault import FaultDetector

    big = np.full((900, 1300, 3), 40, np.uint8)
    big[300:340, 500:540, 0] = 200
    small = np.full((200, 300, 3), 60, np.uint8)
    path = tmp_path / "small.png"
    Image.fromarray(small).save(path)
    seen = []

    def score(tiles):
        seen.append([t.shape for t in tiles])
        return _red(tiles)

    s = export.calibration_scores(score, [("a", big), ("b", path)])
    assert all(shape == (392, 392, 3) for batch in seen for shape in batch)
    assert len(s["tile_max"]["a"]) == len(seen[0]) <= 6
    assert s["photo_max"]["a"] == [pytest.approx(200 / 255, abs=0.01)]
    assert s["median"]["b"] == [pytest.approx(60 / 255, abs=1e-3)]

    d = tmp_path / "det"
    d.mkdir()
    cfg = {"backbone": BASE, "image_size": 392, "thresholds": {"default": 9.0}, "version": "t"}
    (d / "config.json").write_text(json.dumps(cfg))
    (d / "weights.pt").write_bytes(b"x")

    class Stub(FaultDetector):
        def _load_model(self):
            return None

        def _score_tiles(self, tiles):
            return [m for t in tiles for m in _red([_resize392(t)])]

    out = Stub(d, "cpu").detect(big, None)
    assert out.score == pytest.approx(s["photo_max"]["a"][0], abs=0.01)


def _resize392(t):
    import cv2

    if t.shape[:2] == (392, 392):
        return t
    return cv2.resize(t, (392, 392))


# ---- export -----------------------------------------------------------------------------------


def test_export_writes_a_folder_that_passes_the_check(tmp_path):
    out, cfg = _export(tmp_path)
    assert export.validate_model_dir(out, deep=True) == []
    on_disk = json.loads((out / "config.json").read_text())
    assert on_disk == cfg
    assert cfg["format"] == 2 and cfg["method"] == "dinomaly"
    assert cfg["backbone"] == BASE and cfg["arch"] == "vitb14" and cfg["tile"] == 392
    assert cfg["thresholds"] == {"default": 0.12, "wfdd__grey": 0.1}
    assert cfg["max_map_median"] == 0.1 and cfg["relative_z"] == 7.5
    digest = hashlib.sha256((tmp_path / "manifest.csv").read_bytes()).hexdigest()
    assert cfg["trained_on"]["manifest_sha256"] == digest
    assert cfg["trained_on"]["rows"] == 4 and cfg["trained_on"]["train_good"] == 2
    assert cfg["categories"] == ["aitex__plain", "wfdd__grey"]
    assert cfg["version"] == f"fault-dinomaly-vitb14-d{digest[:8]}"
    assert (out / "data_manifest.csv").read_bytes() == (tmp_path / "manifest.csv").read_bytes()
    enc = out / "Dinomaly" / export.ENCODER_DIR
    assert [p.name for p in enc.iterdir()] == ["dinov2_vitb14_reg4_pretrain.pth"]
    assert not (out / "Dinomaly" / ".git").exists()
    assert set(cfg["files"]) == {
        "weights.pt",
        "data_manifest.csv",
        "Dinomaly/backbones/weights/dinov2_vitb14_reg4_pretrain.pth",
    }


def test_export_takes_a_trained_dinomaly_object(tmp_path):
    repo = _repo(tmp_path)
    model = SimpleNamespace(
        _trainable=SimpleNamespace(state_dict=lambda: {"w": 1}),
        backbone=BASE,
        repo_dir=str(repo),
        _repo_commit=lambda: "abc123",
        training_provenance={"optimizer_steps": 10},
    )
    out, cfg = _export(tmp_path, obj=model, backbone=None, repo_dir=None, version="fault-x-v2")
    assert cfg["version"] == "fault-x-v2" and cfg["repo_commit"] == "abc123"
    assert cfg["training"] == {"optimizer_steps": 10}
    assert (out / "Dinomaly/models/vit_encoder.py").is_file()


def test_export_refuses_bad_input(tmp_path):
    with pytest.raises(ValueError, match="default"):
        _export(tmp_path / "a", threshold={"x": 0.1})
    with pytest.raises(ValueError, match="max_map_median"):
        _export(tmp_path / "b", max_map_median=0)
    with pytest.raises(ValueError, match="backbone"):
        _export(tmp_path / "c", backbone="resnet50")
    with pytest.raises(ValueError, match="not vit"):
        _export(tmp_path / "d", obj={"state_dict": {}, "backbone": "vits14"})
    out, _ = _export(tmp_path / "e")
    with pytest.raises(FileExistsError):
        export.export_dinomaly(
            {"w": 1},
            out,
            threshold=0.1,
            max_map_median=0.1,
            metrics={},
            data_manifest=_manifest(tmp_path / "e"),
            backbone="vitb14",
        )


def test_export_without_a_checkout_fails_the_check_but_can_skip_it(tmp_path):
    with pytest.raises(ValueError, match="Dinomaly/ checkout missing"):
        _export(tmp_path / "a", repo_dir=None)
    out, cfg = _export(tmp_path / "b", repo_dir=None, check=False)
    assert "weights.pt" in cfg["files"]


def test_export_accepts_a_trained_on_dict(tmp_path):
    trained_on = {"manifest_sha256": "a" * 64, "categories": ["x__y"]}
    out, cfg = _export(tmp_path, data_manifest=trained_on)
    assert cfg["categories"] == ["x__y"] and not (out / "data_manifest.csv").exists()
    with pytest.raises(ValueError, match="manifest_sha256"):
        _export(tmp_path / "bad", data_manifest={"categories": []})


def test_large_backbone_alias_exports_and_checks(tmp_path):
    repo = _repo(tmp_path, "dinov2reg_vit_large_14")
    out, cfg = _export(tmp_path, backbone="vitl14", repo_dir=repo)
    assert cfg["backbone"] == "dinov2reg_vit_large_14" and cfg["arch"] == "vitl14"
    assert export.validate_model_dir(out) == []


# ---- validate_model_dir -----------------------------------------------------------------------


def test_v1_style_folder_passes(tmp_path):
    out, _ = _export(tmp_path)
    cfg = {
        "backbone": BASE,
        "image_size": 448,
        "thresholds": {"default": 0.118},
        "max_map_median": 0.1,
        "relative_z": 7.5,
        "version": "fault-wfdd-v1",
    }
    (out / "config.json").write_text(json.dumps(cfg))
    (out / "data_manifest.csv").unlink()
    assert export.validate_model_dir(out) == []
    cfg.pop("max_map_median")
    (out / "config.json").write_text(json.dumps(cfg))
    assert export.validate_model_dir(out) == []  # the gate is optional in format 1


def _problems(out, change):
    cfg = json.loads((out / "config.json").read_text())
    change(cfg)
    (out / "config.json").write_text(json.dumps(cfg))
    return export.validate_model_dir(out)


@pytest.mark.parametrize(
    "change, expect",
    [
        (lambda c: c.pop("trained_on"), "trained_on missing"),
        (lambda c: c.pop("max_map_median"), "max_map_median missing"),
        (lambda c: c.update(tile=448), "tile 448"),
        (lambda c: c.update(method="padim"), "method 'padim'"),
        (lambda c: c.update(thresholds={"default": -1}), "positive"),
        (lambda c: c.update(thresholds={"x": 0.1}), "needs 'default'"),
        (lambda c: c.pop("version"), "version missing"),
        (lambda c: c.update(backbone="vit_huge"), "backbone 'vit_huge' unknown"),
        (lambda c: c.update(backbone="vits14"), "encoder weights missing"),
        (lambda c: c["files"].update({"weights.pt": 5}), "config says 5"),
        (lambda c: c["trained_on"].update(manifest_sha256="xyz"), "64 lowercase hex"),
        (lambda c: c.update(memory={"default_fabric": "denim"}), "no .npz bank"),
    ],
)
def test_check_names_each_problem(tmp_path, change, expect):
    out, _ = _export(tmp_path)
    problems = _problems(out, change)
    assert any(expect in p for p in problems), problems


def test_check_reads_files_without_torch(tmp_path):
    out, _ = _export(tmp_path)
    assert export.validate_model_dir(tmp_path / "nope") == [f"not a folder: {tmp_path / 'nope'}"]
    (out / "config.json").write_text("{")
    assert export.validate_model_dir(out)[0].startswith("config.json is not JSON")
    out, cfg = _export(tmp_path / "b")
    _fake_save({"state_dict": {}, "backbone": "dinov2reg_vit_small_14"}, out / "weights.pt")
    cfg["files"].pop("weights.pt")
    (out / "config.json").write_text(json.dumps(cfg))
    assert any("not saved for backbone" in p for p in export.validate_model_dir(out))
    (out / "weights.pt").write_bytes(b"x" * (export.MIN_WEIGHTS_BYTES + 1))
    assert any("not a torch zip" in p for p in export.validate_model_dir(out))
    (out / "weights.pt").write_bytes(b"x")
    assert any("truncated" in p for p in export.validate_model_dir(out))
    enc = out / "Dinomaly" / export.ENCODER_DIR / "dinov2_vitb14_reg4_pretrain.pth"
    enc.write_bytes(b"short")
    cfg["files"].pop(str(enc.relative_to(out)))
    (out / "config.json").write_text(json.dumps(cfg))
    assert any(
        "dinov2_vitb14_reg4_pretrain.pth is 5 bytes" in p for p in export.validate_model_dir(out)
    )


def test_deep_check_hashes_the_manifest(tmp_path):
    out, cfg = _export(tmp_path)
    with (out / "data_manifest.csv").open("a") as f:
        f.write("e,x/e.png,wfdd,wfdd__grey,good,train,0\n")
    cfg["files"].pop("data_manifest.csv")
    (out / "config.json").write_text(json.dumps(cfg))
    assert export.validate_model_dir(out) == []
    assert any("does not match" in p for p in export.validate_model_dir(out, deep=True))


def test_selfref_and_memory_folders_are_checked_by_their_files(tmp_path):
    d = tmp_path / "sr"
    d.mkdir()
    cfg = {
        "method": "memory",
        "version": "fabric-denim",
        "image_size": 392,
        "thresholds": {"default": 0.3},
        "encoder_file": "enc.pt",
        "memory_file": "memory.npz",
    }
    (d / "config.json").write_text(json.dumps(cfg))
    assert export.validate_model_dir(d) == [
        "encoder_file missing: enc.pt",
        "memory_file missing: memory.npz",
    ]
    (d / "enc.pt").write_bytes(b"x")
    (d / "memory.npz").write_bytes(b"x")
    assert export.validate_model_dir(d) == []


# ---- memory banks -----------------------------------------------------------------------------


def _enrolled(tmp_path, name="denim-3x1", layers=(5, 8, 11)):
    """What training.fault.enroll writes: config.json + memory.npz."""
    d = tmp_path / f"enrol-{name}"
    d.mkdir(parents=True)
    bank = np.zeros((len(layers), 20, 8), np.float16)
    np.savez_compressed(
        d / "memory.npz", bank=bank, meta=np.array(json.dumps({"layers": list(layers), "k": 1}))
    )
    cfg = {
        "method": "memory",
        "version": f"fabric-{name}",
        "fabric": name,
        "encoder_file": "/somewhere/dinov2.pt",
        "memory_file": "memory.npz",
        "params": {"layers": list(layers), "k": 1},
        "image_size": 392,
        "thresholds": {"default": 0.31},
        "max_map_median": 0.2,
    }
    (d / "config.json").write_text(json.dumps(cfg))
    return d


def test_add_memory_bank_copies_enrolment_and_passes_the_check(tmp_path):
    out, _ = _export(tmp_path)
    encoder = tmp_path / "dinov2.pt"
    encoder.write_bytes(b"enc")
    with pytest.raises(ValueError, match="encoder_file"):
        export.add_memory_bank(out, _enrolled(tmp_path / "x"))
    cfg = export.add_memory_bank(out, _enrolled(tmp_path), encoder_file=encoder, default=True)
    assert cfg["memory"] == {
        "encoder_file": "encoders/dinov2.pt",
        "fabrics": ["denim-3x1"],
        "default_fabric": "denim-3x1",
    }
    side = json.loads((out / "memory" / "denim-3x1.json").read_text())
    assert side["encoder_file"] == "encoders/dinov2.pt" and side["thresholds"]["default"] == 0.31
    export.add_memory_bank(out, _enrolled(tmp_path, "silk"), fabric="Silk")
    assert json.loads((out / "config.json").read_text())["memory"]["fabrics"] == [
        "denim-3x1",
        "silk",
    ]
    assert export.validate_model_dir(out) == []
    with pytest.raises(ValueError, match="fabric name"):
        export.add_memory_bank(out, _enrolled(tmp_path, "bad"), fabric="default")


def test_check_catches_broken_banks(tmp_path):
    out, _ = _export(tmp_path)
    encoder = tmp_path / "dinov2.pt"
    encoder.write_bytes(b"enc")
    export.add_memory_bank(out, _enrolled(tmp_path), encoder_file=encoder)
    (out / "memory" / "denim-3x1.json").unlink()
    (out / "memory" / "stray.npz").write_bytes(b"not a zip")
    problems = export.validate_model_dir(out)
    assert any("denim-3x1.json missing" in p for p in problems)
    assert any("stray.npz unreadable" in p for p in problems)
    assert any("memory.fabrics" in p for p in problems)
    (out / "encoders" / "dinov2.pt").unlink()
    assert any("memory encoder missing" in p for p in export.validate_model_dir(out))


# ---- CLI and Makefile -------------------------------------------------------------------------


def test_cli_exit_codes(tmp_path, capsys):
    out, _ = _export(tmp_path)
    assert export.main(["--check", str(out), "--deep"]) == 0
    assert "OK (dinomaly" in capsys.readouterr().out
    (out / "weights.pt").unlink()
    assert export.main(["--check", str(out)]) == 1
    assert "- weights.pt missing" in capsys.readouterr().out


def test_makefile_serves_a_fault_model_one_variable_away():
    text = (SCANNER / "Makefile").read_text()
    (default,) = re.findall(r"^FAULT_MODEL \?= (\S+)$", text, re.M)
    recipe = text.split("api-scanner:", 1)[1].split("\n\n", 1)[0]
    assert "TEXPILOT_FAULT_MODEL=$(FAULT_MODEL)" in recipe
    assert "TEXPILOT_FAULT_FABRIC=$(FAULT_FABRIC)" in recipe
    # test_deployment_parity reads the served default from this recipe line: keep them equal.
    assert f"TEXPILOT_FAULT_MODEL={default} " in recipe
    check = text.split("check-model:", 1)[1].split("\n\n", 1)[0]
    assert "-m training.fault.export --check $(FAULT_MODEL)" in check
