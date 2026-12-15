"""Local checks of the retrain kernel wiring: no Kaggle, no GPU, no network.

    cd scanner && pytest training/fault/kaggle/retrain_v2/test_local.py

A fake /kaggle tree (KAGGLE_INPUT / KAGGLE_WORKING overrides, as memory_fewshot uses) with a tiny
WFDD-like set and a tiny team "texpilot-factory" upload runs the setup and dataset-build stages
for real. Train, evaluate and export need torch and a GPU kernel; they are skipped here with a
message when torch is missing. Also checks ci.py (bake, status parsing, error text, collect) and
that the notebook is valid and calls stages that exist.
"""

from __future__ import annotations

import dataclasses
import importlib.util
import json
import shutil
import stat
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

HERE = Path(__file__).resolve().parent
SCANNER = HERE.parents[3]
NOTEBOOK = SCANNER.parent / "notebooks" / "retrain_kaggle.ipynb"
WORKFLOW = SCANNER.parent / ".github" / "workflows" / "kaggle-retrain.yml"


def load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module  # dataclasses look their module up while the class is built
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def kaggle_tree(tmp_path, monkeypatch):
    """Fake /kaggle/input with WFDD (two fabrics) and a team upload; env points run.py at it."""
    rng = np.random.default_rng(0)

    def img(path: Path, size=(300, 300), defect=False):
        path.parent.mkdir(parents=True, exist_ok=True)
        base = rng.integers(90, 160, (*size, 3), dtype=np.uint8)
        if defect:
            base[100:140, 100:140] = 10
        Image.fromarray(base).save(path)

    wfdd = tmp_path / "input" / "the-woven-fabric-defect-detection-wfdd" / "WFDD"
    for fabric in ("grey_cloth", "grid_cloth"):
        for i in range(14):
            img(wfdd / fabric / "train" / "good" / f"{i:03d}.png")
        for i in range(4):
            img(wfdd / fabric / "test" / "good" / f"{i:03d}.png")
        for i in range(3):
            img(wfdd / fabric / "test" / "flecked" / f"{i:03d}.png", defect=True)
            mask = np.zeros((300, 300), np.uint8)
            mask[100:140, 100:140] = 255
            gt = wfdd / fabric / "ground_truth" / "flecked" / f"{i:03d}_mask.png"
            gt.parent.mkdir(parents=True, exist_ok=True)
            Image.fromarray(mask).save(gt)
    # the guide's layout, zipped with its top folder: texpilot-factory/factory/<fabric>/<class>
    factory = tmp_path / "input" / "texpilot-factory" / "factory" / "denim_blue"
    for i in range(10):
        img(factory / "good" / f"denim_blue_good_{i:03d}.jpg")
    for i in range(3):
        img(factory / "hole" / f"denim_blue_hole_{i:03d}.jpg", defect=True)

    monkeypatch.setenv("KAGGLE_INPUT", str(tmp_path / "input"))
    monkeypatch.setenv("KAGGLE_WORKING", str(tmp_path / "working"))
    monkeypatch.setenv("TEXPILOT_RAW", str(tmp_path / "raw"))
    monkeypatch.setenv("TEXPILOT_LOCAL_CODE", str(SCANNER))
    monkeypatch.setenv("MODE", "smoke")
    monkeypatch.setenv("SOURCES", "all")  # the rest are missing: skipped, not fatal
    monkeypatch.setenv("DOWNLOAD", "0")
    monkeypatch.setenv("SYNTH_PER_CATEGORY", "2")
    monkeypatch.setenv("PHONE_COPIES", "1")
    monkeypatch.setenv("LIMIT_PER_SOURCE", "0")
    return tmp_path


def test_config_env_beats_baked_beats_defaults(monkeypatch):
    run = load("retrain_v2_cfg", HERE / "run.py")
    cfg = run.load_config(env={}, baked={})
    assert (cfg.mode, cfg.iters, cfg.memory_shots) == ("smoke", 200, [1])
    cfg = run.load_config(env={}, baked={"mode": "full", "iters": 500})
    assert (cfg.mode, cfg.iters, cfg.memory_shots, cfg.baseline) == (
        "full",
        500,
        [1, 4, 16],
        "auto",
    )
    cfg = run.load_config(env={"ITERS": "7", "HOLDOUT_SOURCES": "factory"}, baked={"iters": 500})
    assert (cfg.iters, cfg.holdout_sources) == (7, ["factory"])
    with pytest.raises(ValueError):
        run.load_config(env={"MODE": "huge"}, baked={})


def test_source_defaults_downloads_and_kaggle_inputs(tmp_path, monkeypatch):
    """Full and smoke both download; smoke passes the size limit and the per-source image limit;
    Mendeley-only sources are fetched too; every Kaggle slug of a default source is attached and
    maps back to its source id."""
    monkeypatch.setenv("TEXPILOT_RAW", str(tmp_path / "raw"))
    monkeypatch.setenv("KAGGLE_WORKING", str(tmp_path / "working"))
    run = load("retrain_v2_sources", HERE / "run.py")
    from training.fault.dataset import sources as registry

    smoke = run.load_config(env={}, baked={})
    full = run.load_config(env={}, baked={"mode": "full"})
    assert smoke.sources == full.sources == "default"
    assert smoke.download and full.download
    assert (smoke.download_max_mb, full.download_max_mb) == (500, 0)
    assert (smoke.hard_negative_cap, full.hard_negative_cap) == (200, 750)

    meta = json.loads((HERE / "kernel-metadata.json").read_text())
    slugs = run.registry_slugs(registry)
    assert len(slugs) == sum(1 for s in registry.REGISTRY.values() if s.kaggle_slug)  # no clash
    for src in registry.resolve("default"):
        if src.kaggle_slug and not (src.downloads or src.mendeley):
            assert src.kaggle_slug in meta["dataset_sources"], src.id
    for slug in meta["dataset_sources"]:
        assert slugs.get(slug.split("/")[1]) in registry.REGISTRY, slug
    assert slugs["annotated-textile-fabric-image-dataset"] == "annotated_textile_fabric"
    assert slugs["biodegradable-fabrics-dataset"] == "biodegradable_fabrics"

    calls = []

    def fake_download(src, raw, log=print, max_bytes=None, max_images=None):
        calls.append((src.id, max_bytes, max_images))
        if src.id == "raw_fabrid":
            raise registry.TooLarge("RAW_FABRID.zip: 4130 MB is over the 500 MB limit")
        dest = raw / src.id / "x" / "Hole"
        dest.mkdir(parents=True)
        (dest / "a.jpg").write_bytes(b"x")
        return raw / src.id

    monkeypatch.setattr(registry, "download_source", fake_download)
    cfg = dataclasses.replace(smoke, sources="wfdd,fabrid,raw_fabrid")
    pipe = run.Pipeline(cfg)
    assert pipe.plan_sources() == ["fabrid"]
    assert calls == [
        ("raw_fabrid", 500 * 1024**2, 200),
        ("fabrid", 500 * 1024**2, 200),
    ]
    why = {s["what"]: s["why"] for s in pipe.metrics["skipped"]}
    assert "not downloaded in smoke mode" in why["source raw_fabrid"]
    assert "hodinhtrieu/the-woven-fabric-defect-detection-wfdd" in why["source wfdd"]
    calls.clear()
    shutil.rmtree(tmp_path / "raw" / "fabrid")
    pipe = run.Pipeline(dataclasses.replace(full, sources="fabrid"))
    assert pipe.plan_sources() == ["fabrid"] and calls == [("fabrid", None, None)]


def test_views_splits_and_summaries():
    from training.fault.data import Sample

    run = load("retrain_v2_helpers", HERE / "run.py")
    cat = "wfdd__grey_cloth"
    s = [
        Sample("/d/wfdd__grey_cloth/train/good/a.png", 0, None, cat, "x", "train"),
        Sample("/d/wfdd__grey_cloth/train/good/a_ph1.png", 0, None, cat, "x", "calib"),
        Sample("/d/wfdd__grey_cloth/train/good/b.png", 0, None, cat, "x", "train"),
        Sample("/d/wfdd__grey_cloth/train/good/c.png", 0, None, cat, "x", "calib"),
        Sample("/d/wfdd__grey_cloth/test/good/d.png", 0, None, cat, "x", "test"),
        Sample("/d/wfdd__grey_cloth/test/stain/e.png", 1, "m", cat, "x", "test"),
        Sample("/d/wfdd__grey_cloth/test/synth_hole/f.png", 1, "m", cat, "x", "test"),
    ]
    assert run.phone_base(s[1].path) == "a" and run.phone_base("x_photo.png") == "x_photo"
    fixed, moved = run.fix_phone_leak(s)
    assert moved == 1 and fixed[1].split == "train"
    tagged = run.tag_sources(fixed)
    assert {t.dataset for t in tagged} == {"wfdd"}
    real = run.eval_view(fixed, run.is_real)
    assert [x.path.rsplit("/", 1)[1] for x in real] == ["a.png", "c.png", "d.png", "e.png"]
    synth = run.eval_view(fixed, run.is_synthetic)
    assert [x.path.rsplit("/", 1)[1] for x in synth] == ["a.png", "c.png", "d.png", "f.png"]
    shot = run.few_shot(fixed, 1)
    assert sum(x.split == "train" for x in shot) == 1
    assert not any(x.path.endswith("_ph1.png") and x.split == "train" for x in shot)
    counts = {x.path: 4 for x in fixed}
    assert len(run.cap_train([x for x in fixed if x.split == "train"], 8, counts)) == 2

    row = {
        "category": "factory__denim__phone", "n_good": 100, "n_defect": 10, "recall": 0.8,
        "false_alarms_per_1000": 50.0, "f1": 0.7, "auroc": 0.9, "pixel_auroc": None,
    }  # fmt: skip
    summary = run.summarize([row])
    # tp 8, fn 2, fp 5, tn 95: defect F1 16/23, good F1 190/197
    assert summary["macro_f1_two_class_pooled"] == round((16 / 23 + 190 / 197) / 2, 4)
    groups = run.group_rows([row], ["factory"])
    assert set(groups) == {"all", "source:factory", "phone", "held_out"}
    text = run.render_report({"run_id": "r", "results": {"t": {"groups": {"all": summary}}}})
    assert "| t | all | 1 | 100 | 10 |" in text


def test_ci_bake_status_errors_and_collect(tmp_path, monkeypatch):
    ci = load("retrain_v2_ci", HERE / "ci.py")
    settings = {"mode": "full", "note": 'it\'s "quoted"\nnewline', "iters": 300}
    out = ci.bake(HERE, tmp_path / "k", settings, ["anastabba/texpilot-factory"])
    baked = load("retrain_v2_baked", out / "run.py")
    assert settings == baked.BAKED
    cfg = baked.load_config(env={})
    assert (cfg.mode, cfg.iters) == ("full", 300)
    meta = json.loads((out / "kernel-metadata.json").read_text())
    assert meta["id"] == "anastabba/texpilot-retrain-v2" and meta["enable_gpu"] is True
    assert "anastabba/texpilot-factory" in meta["dataset_sources"]
    with pytest.raises(ValueError):
        ci.bake(HERE, tmp_path / "bad", settings, ["../../etc"])

    assert ci.parse_status('a/b has status "KernelWorkerStatus.COMPLETE"') == ("complete", "")
    st = ci.parse_status('a/b has status "ERROR"\nFailure message: "boom"')
    assert st == ("error", "boom")
    assert ci.explain("401 Client Error: Unauthorized") == ci.HELP["401"]
    assert ci.explain("Phone verification is required to use GPU") == ci.HELP["phone"]
    assert ci.explain("403 Client Error: Forbidden") == ci.HELP["403"]
    assert ci.explain("You have exceeded your GPU quota") == ci.HELP["quota"]
    assert ci.explain("everything fine") is None

    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    monkeypatch.setenv("KAGGLE_USERNAME", "someone")
    monkeypatch.setenv("KAGGLE_KEY", "abc123")
    monkeypatch.delenv("GITHUB_OUTPUT", raising=False)
    ci.main(["credentials"])
    cred = tmp_path / "home" / ".kaggle" / "kaggle.json"
    assert json.loads(cred.read_text())["username"] == "someone"
    assert stat.S_IMODE(cred.stat().st_mode) == 0o600
    monkeypatch.setenv("KAGGLE_KEY", "")
    with pytest.raises(SystemExit):
        ci.main(["credentials"])

    kout = tmp_path / "out"
    (kout / "model" / "fault-texpilot-v2").mkdir(parents=True)
    (kout / "model" / "fault-texpilot-v2" / "config.json").write_text("{}")
    metrics = {"run_id": "20261216-010203-smoke", "config": {"mode": "smoke"}}
    (kout / "metrics.json").write_text(json.dumps(metrics))
    (kout / "report.md").write_text("# report\n")
    (kout / "log.txt").write_text("RUN_ID 20261216-010203-smoke\n" + "line\n" * 400)
    monkeypatch.setattr(ci, "remote_tags", lambda: {"retrain-v2-2026-12-16-smoke"})
    docs = tmp_path / "docs"
    info = ci.collect(kout, docs, "complete", "", tmp_path / "artifact")
    folder = Path(info["docs_dir"])
    assert folder.name == "2026-12-16-smoke"
    assert {p.name for p in folder.iterdir()} == {
        "report.md", "metrics.json", "log-tail.txt", "run_id.txt"
    }  # fmt: skip
    assert len((folder / "log-tail.txt").read_text().splitlines()) == 300
    assert info["release"] == "true" and info["tag"] == "retrain-v2-2026-12-16-smoke-2"
    assert Path(info["model_tar"]).is_file()
    again = ci.collect(kout, docs, "complete", "", tmp_path / "artifact")
    assert again["docs_dir"] == "" and again["already"] == str(folder)
    (kout / "metrics.json").unlink()
    (kout / "log.txt").write_text("RUN_ID 20261217-000000-full\nTraceback (most recent call)\n")
    err = ci.collect(kout, docs, "error", "Kernel failed", tmp_path / "artifact2")
    assert (Path(err["docs_dir"]) / "ERROR.md").is_file() and err["release"] == "false"


def test_notebook_and_workflow_are_valid():
    run = load("retrain_v2_nb", HERE / "run.py")
    nb = json.loads(NOTEBOOK.read_text())
    try:
        import nbformat

        nbformat.validate(nbformat.reads(NOTEBOOK.read_text(), as_version=4))
    except ImportError:
        assert nb["nbformat"] == 4
    code = "\n".join("".join(c["source"]) for c in nb["cells"] if c["cell_type"] == "code")
    for stage in ("setup", "build", "train", "evaluate", "export", "export_memory",
                  "evaluate_memory", "evaluate_baseline", "report", "cleanup"):  # fmt: skip
        assert f"pipe.{stage}" in code and callable(getattr(run.Pipeline, stage))
    yaml = pytest.importorskip("yaml")
    flow = yaml.safe_load(WORKFLOW.read_text())
    job = flow["jobs"]["kaggle"]
    assert job["timeout-minutes"] <= 350 and flow["permissions"]["contents"] == "write"


def test_build_stage_on_fake_kaggle(kaggle_tree):
    if importlib.util.find_spec("training.fault.dataset.build") is None:
        pytest.skip("training.fault.dataset.build is not written yet")
    run = load("retrain_v2_build", HERE / "run.py")
    assert kaggle_tree / "input" == run.INPUT and kaggle_tree / "working" == run.WORK
    pipe = run.Pipeline(run.load_config())
    pipe.setup()
    pipe.build()
    out = kaggle_tree / "working" / run.DATASET_DIR
    for name in ("manifest.csv", "stats.json", "DATASET_CARD.md"):
        assert (out / name).is_file(), name
    saved = json.loads((kaggle_tree / "working" / "metrics.json").read_text())
    assert set(saved["inputs"]) >= {"wfdd", "factory"}
    assert sorted(saved["sources_used"]) == ["factory", "wfdd"]
    assert {"source mvtec", "source aitex"} <= {s["what"] for s in saved["skipped"]}
    assert (kaggle_tree / "raw" / "factory" / "denim_blue" / "good").is_dir()
    idx = pipe.metrics["dataset"]["indexed"]
    assert idx["categories"] >= 3 and {"wfdd", "factory"} <= set(idx["sources"])
    assert idx["test_real_defects"] > 0 and idx["train"] > 0
    assert all(s.dataset == run.source_of(s.category) for s in pipe.samples)
    assert not pipe.training_samples() or all(
        run.source_of(s.category) not in pipe.cfg.holdout_sources for s in pipe.training_samples()
    )
    pipe.report()
    report = (kaggle_tree / "working" / "report.md").read_text()
    assert "## Dataset" in report and (kaggle_tree / "working" / "stats.json").is_file()
    if not run.torch_available():
        pytest.skip(
            "torch is not installed: train/evaluate/export run only in the Kaggle GPU kernel; "
            "setup, build and report wiring passed"
        )


if __name__ == "__main__":
    sys.exit(pytest.main([__file__, "-q", *sys.argv[1:]]))
