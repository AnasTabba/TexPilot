"""The memory_fewshot Kaggle kernel reads the team's texpilot-factory dataset in both layouts:
MVTec (train/good, test/<cls>) and the capture guide's ([factory/]<fabric>/<cls>/*.jpg).

The kernel is loaded by path; importing it must start no process and needs no torch.
"""

import importlib.util
import subprocess
from pathlib import Path
from unittest import mock

import numpy as np
import pytest
from PIL import Image

RUN = Path(__file__).resolve().parents[1] / "training/fault/kaggle/memory_fewshot/run.py"


@pytest.fixture(scope="module")
def run():
    spec = importlib.util.spec_from_file_location("kaggle_memory_fewshot_run", RUN)
    module = importlib.util.module_from_spec(spec)
    refuse = mock.Mock(side_effect=AssertionError("import must not start a process"))
    with mock.patch.object(subprocess, "run", refuse):
        spec.loader.exec_module(module)
    return module


def _jpg(path: Path, seed: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(seed)
    Image.fromarray(rng.integers(0, 255, (16, 16, 3), dtype=np.uint8)).save(path)


def _mask(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    m = np.zeros((16, 16), np.uint8)
    m[4:8, 4:8] = 255
    Image.fromarray(m).save(path)


def guide_tree(base: Path, n_good: int = 20) -> Path:
    root = base / "texpilot-factory" / "factory"
    for i in range(n_good):
        _jpg(root / "denim_blue" / "good" / f"denim_blue_good_{i:03d}.jpg", i)
    _jpg(root / "denim_blue" / "hole" / "denim_blue_hole_001.jpg", 100)
    _mask(root / "denim_blue" / "hole" / "denim_blue_hole_001_mask.png")
    _jpg(root / "denim_blue" / "stain" / "denim_blue_stain_001.jpg", 101)
    _jpg(root / "jersey_white" / "good" / "jersey_white_good_001.jpg", 200)
    _jpg(root / "jersey_white" / "good" / "jersey_white_good_002.jpg", 201)
    _jpg(root / "only_faults" / "hole" / "only_faults_hole_001.jpg", 300)
    (root / "notes.txt").write_text("fabric notes")
    return base / "texpilot-factory"


def by_split(samples, category):
    out = {}
    for s in samples:
        if s.category == category:
            out.setdefault(s.split, []).append(s)
    return out


def test_guide_layout_is_indexed_and_split(run, tmp_path):
    samples = run.index_factory_dataset(guide_tree(tmp_path))
    assert {s.dataset for s in samples} == {"factory"}
    assert {s.category for s in samples} == {"denim_blue", "jersey_white"}  # no-good fabric dropped
    denim = by_split(samples, "denim_blue")
    goods = [s for s in samples if s.category == "denim_blue" and s.label == 0]
    assert len(goods) == 20 and len({s.path for s in goods}) == 20  # each good in one split
    assert denim["train"] and denim["calib"]
    n_test_good = sum(1 for s in denim["test"] if s.label == 0)
    assert 1 <= n_test_good <= 12  # about 30 % of 20 by hash
    defects = [s for s in samples if s.label == 1]
    assert len(defects) == 2 and all(s.split == "test" for s in defects)
    hole = next(s for s in defects if "hole" in s.path)
    assert hole.mask and hole.mask.endswith("denim_blue_hole_001_mask.png")
    assert next(s for s in defects if "stain" in s.path).mask is None
    assert not any(s.path.endswith("_mask.png") for s in samples)
    jersey = by_split(samples, "jersey_white")  # 2 goods: both stay in train pool
    assert len(jersey["train"]) == 1 and len(jersey["calib"]) == 1 and "test" not in jersey


def test_guide_split_is_deterministic_and_stable(run, tmp_path):
    base = guide_tree(tmp_path)
    first = {s.path: s.split for s in run.index_factory_dataset(base) if s.label == 0}
    assert first == {s.path: s.split for s in run.index_factory_dataset(base) if s.label == 0}
    _jpg(base / "factory" / "denim_blue" / "good" / "denim_blue_good_099.jpg", 999)
    later = {s.path: s.split for s in run.index_factory_dataset(base) if s.label == 0}
    # a good photo never moves between train-side (train/calib) and test when photos are added
    for path, split in first.items():
        assert (split == "test") == (later[path] == "test")


def test_split_follows_file_bytes_not_name(run, tmp_path):
    a, b = tmp_path / "a.jpg", tmp_path / "zzz.jpg"
    _jpg(a, 7)
    b.write_bytes(a.read_bytes())
    assert run._hash_fraction(a) == run._hash_fraction(b)


def test_guide_layout_without_factory_folder(run, tmp_path):
    base = tmp_path / "texpilot-factory"
    for i in range(5):
        _jpg(base / "twill_grey" / "good" / f"g{i}.jpg", i)
    _jpg(base / "twill_grey" / "misweave" / "m1.jpg", 50)
    samples = run.index_factory_dataset(base)
    assert {s.category for s in samples} == {"twill_grey"}
    assert sum(s.label for s in samples) == 1


def test_mvtec_layout_still_used(run, tmp_path):
    base = tmp_path / "texpilot-factory"
    cat = base / "denim"
    for i in range(6):
        _jpg(cat / "train" / "good" / f"{i}.png", i)
    _jpg(cat / "test" / "good" / "t0.png", 10)
    _jpg(cat / "test" / "hole" / "h0.png", 11)
    _mask(cat / "ground_truth" / "hole" / "h0_mask.png")
    samples = run.index_factory_dataset(base)
    assert {s.category for s in samples} == {"denim"}
    splits = by_split(samples, "denim")
    assert len(splits["train"]) + len(splits["calib"]) == 6
    hole = next(s for s in samples if s.label == 1)
    assert hole.mask.endswith("h0_mask.png")


def test_empty_dataset_gives_nothing(run, tmp_path):
    base = tmp_path / "texpilot-factory"
    base.mkdir()
    (base / "readme.txt").write_text("x")
    assert run.index_factory_dataset(base) == []


def test_datasets_finds_factory_under_kaggle_input(run, tmp_path, monkeypatch):
    guide_tree(tmp_path / "input")
    monkeypatch.setattr(run, "INPUT", tmp_path / "input")
    found = run.datasets()
    assert set(found) == {"factory"}
    assert {s.category for s in found["factory"]} == {"denim_blue", "jersey_white"}
