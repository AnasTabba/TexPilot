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


def test_memory_mode_only_scores_the_few_shot_memory(monkeypatch):
    """MODE=memory: real photos of three sources, 1,500 per source, k = 1, 4, 16, one GPU, and
    run_all goes from the build straight to evaluate_memory with no training or export."""
    run = load("retrain_v2_memory", HERE / "run.py")
    cfg = run.load_config(env={}, baked={"mode": "memory"})
    assert cfg.sources == "fabrid,aitex,fabricspot"
    assert (cfg.synth_per_category, cfg.phone_copies, cfg.limit_per_source) == (0, 0, 1500)
    assert (cfg.memory_shots, cfg.gpus, cfg.baseline) == ([1, 4, 16], 1, "off")
    assert "fabrid" in cfg.holdout_sources
    assert run.load_config(env={"SOURCES": "wfdd"}, baked={"mode": "memory"}).sources == "wfdd"

    calls = []
    pipe = run.Pipeline(cfg)
    for name in ("setup", "build", "train", "evaluate", "export", "export_memory",
                 "evaluate_served_reference", "evaluate_memory", "evaluate_baseline", "report",
                 "cleanup"):  # fmt: skip
        monkeypatch.setattr(pipe, name, lambda n=name: calls.append(n))
    monkeypatch.setattr(run, "torch_available", lambda: True)
    pipe.run_all()
    assert calls == ["setup", "build", "evaluate_memory", "report", "cleanup"]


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
                  "evaluate_served_reference", "evaluate_memory", "evaluate_baseline", "report",
                  "cleanup"):  # fmt: skip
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
    # the build reads RAW and the stage then drops it (inputs were only linked there)
    assert not (kaggle_tree / "raw").exists()
    assert (kaggle_tree / "input").is_dir()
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


class StubModel:
    """Stands in for a fitted Dinomaly: one map per tile, its level set by the tile's mean grey
    (so fabrics differ), +0.5 on dark pixels (the 'defects') and +0.3 on very bright pixels (a
    fabric unlike the trained ones: the whole map is raised, as the served v1 did)."""

    name = "stub"

    def score_tiles(self, tiles):
        out = []
        for t in tiles:
            g = np.asarray(t, np.float32).mean(axis=2)
            level = 0.02 + round(float(g.mean()) / 10) / 255  # steps of 10 grey levels
            m = level + 0.5 * (g < 40) + 0.3 * (g > 200)
            out.append(m.astype(np.float32))
        return out


def stub_samples(root: Path):
    """Five fabrics: a trained WFDD one with real and synthetic defects, a trained hard-negative
    one with two unfamiliar-looking (very bright) clean photos, a held-out factory fabric, and an
    eval-only fabric (bdfd9: test photos only, no train or calib)."""
    from training.fault.data import Sample

    rng = np.random.default_rng(3)
    out = []

    def add(cat, split, name, grey, label=0, kind="good"):
        sub = "train/good" if split in ("train", "calib") else f"test/{kind}"
        path = root / cat / sub / f"{name}.png"
        path.parent.mkdir(parents=True, exist_ok=True)
        img = np.clip(grey + rng.normal(0, 3, (300, 300, 3)), 0, 255).astype(np.uint8)
        if label:
            img[120:160, 120:160] = 10
        Image.fromarray(img).save(path)
        out.append(Sample(str(path), label, None, cat, cat.split("__")[0], split))

    for cat, grey in (("wfdd__grey_cloth", 120), ("annotated_textile_fabric__plaid", 150)):
        for i in range(3):
            add(cat, "train", f"t{i}", grey)
            add(cat, "calib", f"c{i}", grey)
    for i in range(4):
        add("wfdd__grey_cloth", "test", f"g{i}", 140 if i == 0 else 120)  # g0: over own thr.
        add("annotated_textile_fabric__plaid", "test", f"g{i}", 235 if i < 2 else 150)
    for i in range(2):
        add("wfdd__grey_cloth", "test", f"d{i}", 120, 1, "stain")
        add("wfdd__grey_cloth", "test", f"s{i}", 120, 1, "synth_hole")
    for i in range(2):
        add("factory__denim", "train", f"t{i}", 130)
        add("factory__denim", "calib", f"c{i}", 130)
        add("factory__denim", "test", f"g{i}", 130)
    for i in range(3):
        add("bdfd9__knit", "test", f"g{i}", 120)
        add("bdfd9__knit", "test", f"d{i}", 120, 1, "hole")
    return out


def test_served_views_with_stub_model(tmp_path, monkeypatch):
    """evaluate() with a stub model: bench views, the clean-fabric false-alarm / 'check by eye'
    view through the scanner's tiling, eval-only fabrics at the default threshold, the
    real+synthetic view, and the headline table in report.md and metrics.json."""
    monkeypatch.setenv("KAGGLE_WORKING", str(tmp_path / "working"))
    run = load("retrain_v2_served", HERE / "run.py")
    from training.fault import export as exporter

    pipe = run.Pipeline(run.load_config(env={}, baked={}))
    pipe.samples = run.tag_sources(stub_samples(tmp_path / "data"))
    pipe.model = StubModel()
    pipe.evaluate()

    m = pipe.metrics
    trained = ["annotated_textile_fabric__plaid", "wfdd__grey_cloth"]
    assert sorted({s.category for s in pipe.training_samples()}) == trained
    calib = [
        (s.category, s.path) for s in pipe.samples if s.split == "calib" and s.category in trained
    ]
    cal = exporter.calibrate(exporter.calibration_scores(pipe.model.score_tiles, calib))
    block = m["clean_false_alarms"]["dinomaly_v2"]
    # the same threshold and gate the export writes (same scoring path, same calib photos)
    assert block["default_threshold"] == cal["thresholds"]["default"]
    assert block["max_map_median"] == cal["max_map_median"]
    g = block["groups"]
    assert list(g)[0] == "all"
    assert g["all"]["photos"] == 4 + 4 + 2 + 3  # every test/good photo, eval-only included
    hard = g["kind:hard_negative"]
    assert (hard["photos"], hard["check_by_eye"], hard["check_by_eye_rate"]) == (4, 2, 0.5)
    assert hard["false_alarm_rate_default"] == 0.5 and hard["served_false_alarm_rate"] == 0.0
    wfdd = g["source:wfdd"]
    assert wfdd["false_alarm_rate_default"] == 0.0 and wfdd["check_by_eye"] == 0
    assert wfdd["false_alarm_rate_own_threshold"] == 0.25  # g0 is over WFDD's own threshold
    assert g["held_out"]["photos"] == 2 and g["held_out"]["photos_with_own_threshold"] == 2
    assert g["unseen_fabric"]["photos"] == 2 + 3
    assert g["source:bdfd9"]["photos_with_own_threshold"] == 0
    assert g["all"]["check_by_eye"] == 2

    eo = m["results"]["dinomaly_v2__eval_only"]
    assert eo["threshold"] == cal["thresholds"]["default"]
    s = eo["groups"]["all"]
    assert (s["categories"], s["n_good"], s["n_defect"], s["defect_f1"]) == (1, 3, 3, 1.0)
    (row,) = pipe.rows["dinomaly_v2__eval_only"]
    assert row["category"] == "bdfd9__knit" and row["auroc"] == 1.0
    assert row["served_recall"] == 1.0 and row["check_by_eye_rate"] == 0.0
    # bench itself drops the eval-only fabric (no train / calib): only the served view has it
    assert all(r["category"] != "bdfd9__knit" for r in pipe.rows["dinomaly_v2__held_out_real"])

    both = m["results"]["dinomaly_v2__real_plus_synthetic"]["groups"]["all"]
    real = m["results"]["dinomaly_v2__real"]["groups"]["all"]
    assert both["n_defect"] == real["n_defect"] + 2 and both["auroc"] is None
    assert {"all", "not_phone", "source:wfdd"} <= set(m["results"]["dinomaly_v2__real"]["groups"])
    records = json.loads(
        (tmp_path / "working" / "results" / "dinomaly_v2__served_photos.json").read_text()
    )
    assert len(records) == 13 + 3

    pipe.report()
    report = (tmp_path / "working" / "report.md").read_text()
    saved = json.loads((tmp_path / "working" / "metrics.json").read_text())
    top = saved["headline"]
    assert top[0]["model"] == "v2" and top[0]["check_by_eye_rate"] == round(2 / 13, 4)
    assert top[-1]["check_by_eye_rate"] == round(121 / 125, 4)
    for text in ("## Headline", "## Clean fabric false alarms", "dinomaly_v2__eval_only",
                 "dinomaly_v2__real_plus_synthetic", "| kind:hard_negative | 4 | 50.0 % |",
                 "**50.0 %** (2)", "121 of 125"):  # fmt: skip
        assert text in report, text


def test_clean_view_and_combined_rows_helpers():
    run = load("retrain_v2_clean", HERE / "run.py")
    recs = [
        {"category": "a__x", "label": 0, "score": 0.2, "median": 0.01, "self_relative_fault": 0},
        {"category": "a__x", "label": 0, "score": 0.05, "median": 0.01, "self_relative_fault": 0},
        {"category": "b__y__phone", "label": 0, "score": 0.9, "median": 0.5,
         "self_relative_fault": True},
        {"category": "b__y__phone", "label": 1, "score": 0.9, "median": 0.5,
         "self_relative_fault": True},
    ]  # fmt: skip
    g = run.clean_view(
        recs, {"default": 0.1, "a__x": 0.3}, 0.1, ["b"], {"a__x"}, {"b": "hard_negative"}
    )
    assert g["all"]["photos"] == 3 and g["all"]["false_alarms_default"] == 2
    assert g["source:a"]["false_alarm_rate_own_threshold"] == 0.0
    assert g["phone"]["check_by_eye_rate"] == 1.0 and g["phone"]["served_false_alarm_rate"] == 1.0
    assert g["kind:unknown"]["photos"] == 2 and g["held_out"]["photos"] == 1
    assert run.served_fault(recs[2], 0.95, None) is False  # no gate: the threshold decides

    real = [{"category": "c", "n_good": 10, "n_defect": 4, "recall": 0.5,
             "false_alarms_per_1000": 100.0, "f1": 0.5, "auroc": 0.8}]  # fmt: skip
    synth = [{**real[0], "n_defect": 6, "recall": 1.0}]
    (row,) = run.combine_views(real, synth)
    # tp 2 + 6, fp 1, fn 2: F1 16 / 19
    assert (row["n_defect"], row["recall"], row["auroc"]) == (10, 0.8, None)
    assert row["f1"] == 16 / 19
    assert run.cap_per_category([], 3, "x") == []


if __name__ == "__main__":
    sys.exit(pytest.main([__file__, "-q", *sys.argv[1:]]))


def test_ci_kernel_suffix_picks_a_sibling_notebook(tmp_path, monkeypatch):
    ci = load("retrain_v2_ci_kernel", HERE / "ci.py")
    run_cfg = tmp_path / "run.json"
    run_cfg.write_text(json.dumps({"mode": "full", "kernel": "texpilot-retrain-v2-full"}))
    ci.select_kernel(run_cfg)
    assert ci.KERNEL == "anastabba/texpilot-retrain-v2-full"
    out = ci.bake(HERE, tmp_path / "k", {"mode": "full", "kernel": ci.KERNEL}, [])
    meta = json.loads((out / "kernel-metadata.json").read_text())
    assert meta["id"] == ci.KERNEL and meta["title"] == "texpilot-retrain-v2-full"
    assert load("retrain_v2_baked_kernel", out / "run.py").KERNEL_ID == ci.KERNEL
    for bad in ("other-kernel", "texpilot-retrain-v2-../x", "texpilot-retrain-v2-"):
        ci.KERNEL = "anastabba/texpilot-retrain-v2"
        run_cfg.write_text(json.dumps({"kernel": bad}))
        with pytest.raises(SystemExit):
            ci.select_kernel(run_cfg)


def test_photo_calibrated_rows_take_the_photo_operating_point():
    run = load("retrain_run_photo", HERE / "run.py")
    row = {
        "category": "aitex__a", "f1": 0.2, "recall": 0.9, "false_alarms_per_1000": 80.0,
        "threshold": 0.3, "n_good": 50, "n_defect": 10,
        "operating_points": {"photo": {"threshold": 0.4, "f1": 0.5, "recall": 0.7,
                                       "false_alarms_per_1000": 20.0}},
    }  # fmt: skip
    (out,) = run.photo_calibrated([row])
    assert (out["threshold"], out["recall"], out["false_alarms_per_1000"]) == (0.4, 0.7, 20.0)
    assert out["n_good"] == 50
    assert run.photo_calibrated([{**row, "operating_points": {}}]) == []
    assert run.photo_calibrated([{k: v for k, v in row.items() if k != "operating_points"}]) == []


def test_photo_calibrated_can_read_the_top1pct_point():
    run = load("retrain_run_top", HERE / "run.py")
    top = {"threshold": 1.0, "auroc": 0.9, "f1": 0.8}
    row = {"category": "c", "f1": 0.1, "auroc": 0.6, "operating_points": {"photo_top": top}}
    (out,) = run.photo_calibrated([row], "photo_top")
    assert (out["auroc"], out["f1"]) == (0.9, 0.8)
    assert run.photo_calibrated([row]) == []  # no "photo" point recorded


def test_daily_gate_reads_the_quota_and_shares_it_out():
    from datetime import datetime, timezone

    ci = load("retrain_v2_ci_daily", HERE / "ci.py")
    # as logged on 20 Dec: used, remaining, limit
    text = "GPU       6.05h  23.95h     30.00h  2026-12-26T00:00:00+00:00\n"
    used, limit, left, reset = ci.parse_quota(text)
    assert (used, limit, left) == (6.05, 30.0, 23.95)
    assert reset == datetime(2026, 12, 26, tzinfo=timezone.utc)
    assert ci.parse_quota("no quota here") is None
    # 20 Dec 18:00 UTC: 6 days before the reset share 29 h (1 h kept back), less the fabric
    # retrain's share each day
    now = datetime(2026, 12, 20, 18, tzinfo=timezone.utc)
    assert ci.daily_budget(30.0, reset, now) == pytest.approx(
        29 / 6 - ci.OTHER_DAILY_HOURS, abs=0.01
    )
    # the last day may take what is left, but never more than one Kaggle session
    last = datetime(2026, 12, 25, 20, tzinfo=timezone.utc)
    assert ci.daily_budget(30.0, reset, last) == ci.MAX_SESSION_HOURS
    assert ci.daily_budget(1.2, reset, now) < ci.MIN_DAILY_HOURS
    # an agreed weekly split (kaggle-daily.json budget_hours) wins while the week affords it
    assert ci.daily_budget(30.0, reset, now, agreed=1.5) == 1.5
    assert ci.daily_budget(4.0, reset, now, agreed=1.5) == pytest.approx(3 / 6, abs=0.01)


def test_daily_cron_is_the_only_schedule_that_trains(monkeypatch, tmp_path):
    ci = load("retrain_v2_ci_mode", HERE / "ci.py")
    cfg = tmp_path / "run.json"
    cfg.write_text('{"mode": "collect"}')
    out = tmp_path / "out.txt"
    monkeypatch.setenv("GITHUB_OUTPUT", str(out))
    monkeypatch.setenv("EVENT_NAME", "schedule")
    for cron, mode in ((ci.DAILY_CRON, "daily"), ("17 */2 * * *", "collect")):
        monkeypatch.setenv("SCHEDULE", cron)
        out.write_text("")
        ci.main(["mode", "--config", str(cfg)])
        assert out.read_text().strip() == f"mode={mode}"
    flow = WORKFLOW.read_text()
    assert f'cron: "{ci.DAILY_CRON}"' in flow
    # its own concurrency group, so a queued collect never cancels the day's retrain
    assert f"github.event.schedule == '{ci.DAILY_CRON}' && 'daily'" in flow


def test_daily_gate_writes_a_full_run_sized_to_the_week(monkeypatch, tmp_path):
    ci = load("retrain_v2_ci_gate", HERE / "ci.py")
    base = tmp_path / "daily.json"
    base.write_text('{"note": "daily", "gpus": 2}')
    out, gh = tmp_path / "cfg.json", tmp_path / "gh.txt"
    monkeypatch.setenv("GITHUB_OUTPUT", str(gh))
    monkeypatch.setattr(ci, "status", lambda strict=True: ("complete", ""))
    from datetime import datetime, timedelta, timezone

    reset = (datetime.now(timezone.utc) + timedelta(days=2)).strftime("%Y-%m-%dT%H:%M:%S+00:00")
    quota = f"GPU       6.00h  24.00h     30.00h  {reset}\n"
    monkeypatch.setattr(
        ci.subprocess, "run",
        lambda *a, **k: ci.subprocess.CompletedProcess(a, 0, stdout=quota, stderr=""),
    )  # fmt: skip
    ci.main(["daily", "--base", str(base), "--out", str(out)])
    cfg = json.loads(out.read_text())
    assert cfg["mode"] == "full" and cfg["gpus"] == 2
    assert 0 < cfg["budget_hours"] <= ci.MAX_SESSION_HOURS
    assert "go=true" in gh.read_text()

    monkeypatch.setattr(ci, "status", lambda strict=True: ("running", ""))
    gh.write_text("")
    ci.main(["daily", "--base", str(base), "--out", str(tmp_path / "x.json")])
    assert "go=false" in gh.read_text() and not (tmp_path / "x.json").exists()


def test_source_caps_setting_reaches_the_builder():
    run = load("retrain_v2_caps", HERE / "run.py")
    assert run.load_config(env={}, baked={"mode": "full"}).source_caps is True
    cfg = run.load_config(env={}, baked={"mode": "full", "source_caps": False})
    assert cfg.source_caps is False
    ci = load("retrain_v2_ci_caps", HERE / "ci.py")
    assert "source_caps" in ci.SETTINGS
    daily = json.loads((SCANNER.parent / ".github" / "kaggle-daily.json").read_text())
    assert daily["source_caps"] is False  # the daily run keeps every photo (Anas, 20 Dec)


def test_served_reference_runs_after_export_and_pins_the_makefile_model(monkeypatch):
    run = load("retrain_v2_served", HERE / "run.py")
    make = (SCANNER / "Makefile").read_text()
    assert f"FAULT_V2_URL ?= {run.SERVED_URL}" in make
    assert f"FAULT_V2_SHA256 ?= {run.SERVED_SHA256}" in make

    calls = []
    pipe = run.Pipeline(run.load_config(env={}, baked={"mode": "full"}))
    for name in ("setup", "build", "train", "evaluate", "export", "export_memory",
                 "evaluate_served_reference", "evaluate_memory", "evaluate_baseline", "report",
                 "cleanup"):  # fmt: skip
        monkeypatch.setattr(pipe, name, lambda n=name: calls.append(n))
    monkeypatch.setattr(run, "torch_available", lambda: True)
    pipe.run_all()
    assert (
        calls.index("export")
        < calls.index("evaluate_served_reference")
        < calls.index("evaluate_memory")
    )


def test_served_model_wraps_a_detector_for_bench():
    run = load("retrain_v2_served_model", HERE / "run.py")

    class Det:
        def _score_tiles(self, tiles):
            return [np.full((4, 4), float(t.mean()), np.float32) for t in tiles]

    m = run.ServedModel(Det(), "served_v2")
    m.fit([np.zeros((4, 4, 3))])  # nothing to fit
    (out,) = m.score_tiles([np.ones((4, 4, 3), np.uint8)])
    assert m.name == "served_v2" and out.shape == (4, 4) and out[0, 0] == 1.0


def test_report_headline_shows_the_served_model_beside_the_new_one():
    run = load("retrain_v2_served_report", HERE / "run.py")
    row = {"categories": 2, "n_good": 10, "n_defect": 5, "defect_f1": 0.6, "auroc": 0.9,
           "false_alarms_per_1000": 0.0, "macro_f1_two_class_pooled": 0.7}  # fmt: skip
    m = {"results": {"served_v2__real": {"groups": {"all": row}},
                     "dinomaly_v2__real": {"groups": {"all": row}}}}  # fmt: skip
    text = run.render_report(m)
    assert "served v2 (same photos)" in text


def test_compare_mode_scores_two_exported_models_without_training(monkeypatch):
    run = load("retrain_v2_compare", HERE / "run.py")
    sha = "7f77fbb2eb5cdb81cb6ebbef6e70278461039a1ce4a1c2ac7a5ddcaf6ce430de"
    url = "https://example.org/candidate.tar.gz"
    cfg = run.load_config(
        env={}, baked={"mode": "compare", "candidate_url": url, "candidate_sha256": sha}
    )
    assert (cfg.iters, cfg.synth_per_category, cfg.limit_per_source) == (0, 0, 0)
    assert cfg.candidate_sha256 == sha

    calls = []
    pipe = run.Pipeline(cfg)
    for name in ("setup", "build", "train", "evaluate", "export", "report", "cleanup"):
        monkeypatch.setattr(pipe, name, lambda n=name: calls.append(n))
    monkeypatch.setattr(run, "torch_available", lambda: True)
    monkeypatch.setattr(pipe, "reference_views", lambda models=1: (["s"], ["u"]))
    scored = []
    monkeypatch.setattr(
        pipe, "score_exported", lambda name, u, h, seen, unseen: scored.append((name, u, h))
    )
    pipe.run_all()
    assert calls == ["setup", "build", "report", "cleanup"]
    assert scored == [
        (run.SERVED_NAME, run.SERVED_URL, run.SERVED_SHA256),
        (run.CANDIDATE_NAME, url, sha),
    ]
    assert set(pipe.metrics["results"]["served_vs_new"]) == {"real", "held_out"}

    bad = run.Pipeline(run.load_config(env={}, baked={"mode": "compare"}))
    monkeypatch.setattr(bad, "reference_views", lambda models=1: ([], []))
    with pytest.raises(ValueError, match="candidate"):
        bad.compare_models()
    ci = load("retrain_v2_ci_compare", HERE / "ci.py")
    assert {"candidate_url", "candidate_sha256"} <= set(ci.SETTINGS)


def test_push_waits_for_a_free_gpu_session(monkeypatch, tmp_path):
    ci = load("retrain_v2_ci_slots", HERE / "ci.py")
    monkeypatch.setattr(ci, "status", lambda strict=True: ("complete", ""))
    answers = [
        "Kernel push error: Maximum batch GPU session count of 2 reached.",
        "Kernel version 3 successfully pushed. https://www.kaggle.com/code/a/b",
    ]
    monkeypatch.setattr(
        ci, "kaggle",
        lambda *a, **k: ci.subprocess.CompletedProcess(a, 0, stdout=answers.pop(0), stderr=""),
    )  # fmt: skip
    slept = []
    monkeypatch.setattr(ci.time, "sleep", slept.append)
    monkeypatch.setenv("GITHUB_OUTPUT", str(tmp_path / "out.txt"))
    ci.main(["push", "--dir", str(tmp_path), "--slot-minutes", "90"])
    assert slept == [300] and "pushed=true" in (tmp_path / "out.txt").read_text()


def test_outputs_stay_on_one_line(tmp_path, monkeypatch):
    ci = load("retrain_v2_ci_output", HERE / "ci.py")
    out = tmp_path / "out.txt"
    monkeypatch.setenv("GITHUB_OUTPUT", str(out))
    ci.output(message="The resource was not found.\nCheck the spelling.", state="missing")
    assert out.read_text().splitlines() == [
        "message=The resource was not found. Check the spelling.",
        "state=missing",
    ]


def test_daily_gate_can_be_paused(monkeypatch, tmp_path):
    ci = load("retrain_v2_ci_pause", HERE / "ci.py")
    base = tmp_path / "daily.json"
    base.write_text('{"paused_until": "2999-01-01T00:00:00+00:00"}')
    gh = tmp_path / "gh.txt"
    monkeypatch.setenv("GITHUB_OUTPUT", str(gh))
    monkeypatch.setattr(ci, "status", lambda strict=True: pytest.fail("no Kaggle call when paused"))
    ci.main(["daily", "--base", str(base), "--out", str(tmp_path / "x.json")])
    assert "go=false" in gh.read_text() and not (tmp_path / "x.json").exists()


def test_training_length_and_tiles_per_photo_fit_the_budget():
    run = load("retrain_v2_budget", HERE / "run.py")
    # 1.5 h daily on two T4s, 35 min left after the build: a short fit, not the full 10,000
    assert run.plan_iters(10 * 60, 2, 10000) == run.MIN_FIT_ITERS
    assert run.plan_iters(60 * 60, 2, 10000) == 5500
    assert run.plan_iters(10 * 3600, 2, 10000) == 10000
    assert run.plan_iters(0, 1, 200) == 200  # smoke runs keep their own small count
    picks = run.tile_pick(8, 3, "/d/a.jpg")
    assert len(picks) == 3 and picks == sorted(set(picks)) and max(picks) < 8
    assert picks == run.tile_pick(8, 3, "/d/a.jpg")  # seeded: the same tiles every run
    assert run.tile_pick(2, 3, "/d/a.jpg") == [0, 1] and run.tile_pick(5, 0, "x") == list(range(5))
    cfg = run.load_config(env={}, baked={"mode": "full"})
    assert cfg.max_tiles_per_photo == 3
    assert run.load_config(env={}, baked={"mode": "smoke"}).max_tiles_per_photo == 0
    ci = load("retrain_v2_ci_tiles", HERE / "ci.py")
    assert "max_tiles_per_photo" in ci.SETTINGS


def _view(n_good_test, n_good_calib, cats=("wfdd__a", "wfdd__b")):
    from training.fault.data import Sample

    out = []
    for c in cats:
        out.append(Sample(f"/d/{c}/train/good/t.png", 0, None, c, "x", "train"))
        out += [Sample(f"/d/{c}/c{i}.png", 0, None, c, "x", "calib") for i in range(n_good_calib)]
        out += [Sample(f"/d/{c}/g{i}.png", 0, None, c, "x", "test") for i in range(n_good_test)]
        out += [Sample(f"/d/{c}/d{i}.png", 1, "m", c, "x", "test") for i in range(5)]
    return out


def test_trim_view_cuts_clean_photos_first_and_keeps_every_defect():
    run = load("retrain_v2_trim", HERE / "run.py")
    view = _view(400, 60)
    counts = {s.path: 2 for s in view}
    total = run.view_tiles(view, counts)
    assert run.trim_view(view, total, counts, "t") == (view, None)
    kept, cap = run.trim_view(view, 500, counts, "t")
    assert cap == (50, None) and run.view_tiles(kept, counts) <= 500
    assert sum(s.label == 1 for s in kept) == 10  # defects all stay
    assert sum(s.split == "calib" for s in kept) == 120
    assert sum(s.split == "train" for s in kept) == 2
    assert [s.path for s in kept] == [s.path for s in view if s in kept]  # order kept
    kept, cap = run.trim_view(view, 150, counts, "t")
    assert cap == (10, 20)
    assert run.trim_view(view, 30, counts, "t") == (None, None)


def test_evaluation_is_trimmed_to_the_time_left_and_reused_for_the_served_model(monkeypatch):
    run = load("retrain_v2_evaltime", HERE / "run.py")
    pipe = run.Pipeline(run.load_config(env={}, baked={"mode": "full", "budget_hours": 1.0}))
    seen = _view(400, 60)
    unseen = _view(100, 20, cats=("factory__x",))
    pipe.samples = seen + unseen
    monkeypatch.setattr(run, "tile_count", lambda path: 2)
    monkeypatch.setattr(run, "Frozen", lambda model: model)
    monkeypatch.setattr(pipe, "training_samples", lambda: [s for s in seen if s.split == "train"])
    calib = sum(s.split == "calib" for s in pipe.samples) * run.MAX_SERVED_TILES  # 1 s a tile
    # 10 min to spend after the export reserve and the export's own pass over calib photos
    monkeypatch.setattr(pipe, "remaining", lambda: run.EXPORT_RESERVE + calib + 600)
    pipe.eval_rate = 1.0  # one second a tile: 270 s for the new model's views
    benched = []
    monkeypatch.setattr(
        pipe, "bench", lambda method, view, tag, mode: benched.append((tag, len(view)))
    )
    pipe.evaluate_dinomaly(object(), pipe.samples, "dinomaly_v2")
    tags = [t for t, _ in benched]
    assert tags[0] == "dinomaly_v2__real"  # real first; synthetic has no defects here
    assert all(run.view_tiles(pipe.eval_views[v], {s.path: 2 for s in pipe.samples}) <= 162
               for v in pipe.eval_views)  # fmt: skip
    assert any("(part)" in s["what"] for s in pipe.metrics["skipped"])
    assert "dinomaly_v2__real" in pipe.trimmed
    # the served model is scored on exactly those photos
    assert pipe.reference_views() == (
        pipe.eval_views["real"],
        pipe.eval_views.get("held_out_real", []),
    )


def test_a_packed_set_with_the_same_build_key_is_reused(monkeypatch, tmp_path):
    import tarfile

    run = load("retrain_v2_reuse", HERE / "run.py")
    code = tmp_path / "code"
    (code / "training" / "fault" / "dataset").mkdir(parents=True)
    builder = code / "training" / "fault" / "dataset" / "build.py"
    builder.write_text("SEED = 1\n")
    args = ["--raw", run.RAW, "--out", run.BUILD / run.DATASET_DIR, "--seed", 2026]
    key = run.build_key(args, code, True)
    assert key == run.build_key(list(args), code, True)
    assert key != run.build_key(args, code, False)
    assert key != run.build_key([*args, "--no-source-caps"], code, True)
    builder.write_text("SEED = 2\n")
    assert key != run.build_key(args, code, True)  # the builder changed: build again

    # an earlier run's output, attached as a notebook source: the tar and its key beside it
    built = tmp_path / "old" / run.DATASET_DIR
    built.mkdir(parents=True)
    (built / "stats.json").write_text("{}")
    (built / run.BUILD_KEY_FILE).write_text(key + "\n")
    inputs = tmp_path / "input" / "texpilot-retrain-v2"
    inputs.mkdir(parents=True)
    with tarfile.open(inputs / f"{run.DATASET_DIR}.tar", "w") as tar:
        tar.add(built, arcname=run.DATASET_DIR)
    (inputs / f"{run.DATASET_DIR}.key").write_text(key + "\n")
    assert run.find_prebuilt(tmp_path / "input", key) == inputs / f"{run.DATASET_DIR}.tar"
    assert run.find_prebuilt(tmp_path / "input", "0" * 64) is None

    monkeypatch.setattr(run, "INPUT", tmp_path / "input")
    pipe = run.Pipeline(run.load_config(env={}, baked={"mode": "full"}))
    pipe.out = tmp_path / "build" / run.DATASET_DIR
    assert pipe.reuse_build(key) == str(inputs / f"{run.DATASET_DIR}.tar")
    assert (pipe.out / "stats.json").is_file()
    assert pipe.reuse_build("f" * 64) is None  # no tar with that key: build
    off = run.Pipeline(run.load_config(env={}, baked={"mode": "full", "reuse_build": "0"}))
    assert off.reuse_build(key) is None

    ci = load("retrain_v2_ci_kernels", HERE / "ci.py")
    dst = ci.bake(HERE, tmp_path / "baked", {}, [], ["anastabba/texpilot-retrain-v2-compare"])
    meta = json.loads((dst / "kernel-metadata.json").read_text())
    assert meta["kernel_sources"] == ["anastabba/texpilot-retrain-v2-compare"]
    with pytest.raises(ValueError, match="notebook slug"):
        ci.bake(HERE, tmp_path / "bad", {}, [], ["../etc"])
    assert "reuse_build" in ci.SETTINGS


def test_the_prepared_comparison_config_is_ready_to_run():
    cfg_file = HERE.parents[4] / ".github" / "kaggle-compare.json"
    cfg = json.loads(cfg_file.read_text())
    run = load("retrain_v2_compare_cfg", HERE / "run.py")
    ci = load("retrain_v2_ci_compare_cfg", HERE / "ci.py")
    settings = {k: cfg[k] for k in ci.SETTINGS if k in cfg}
    loaded = run.load_config(env={}, baked={**settings, "mode": cfg["mode"]})
    assert loaded.mode == "compare" and loaded.iters == 0
    assert loaded.candidate_url.startswith("https://github.com/AnasTabba/TexPilot/releases/")
    candidates = run.compare_candidates(loaded.candidate_url, loaded.candidate_sha256)
    assert [n for n, _, _ in candidates][:2] == ["candidate", "candidate_2"]
    assert all(u != run.SERVED_URL for _, u, _ in candidates)
    assert cfg["kernel"] != "texpilot-retrain-v2"  # the daily run keeps its own kernel


def test_daily_gate_can_run_every_other_day(monkeypatch, tmp_path):
    from datetime import datetime, timedelta, timezone

    ci = load("retrain_v2_ci_every", HERE / "ci.py")
    docs = tmp_path / "docs"
    (docs / "2026-12-28-full").mkdir(parents=True)
    (docs / "2026-12-28-full" / "run_id.txt").write_text("20261228-001647-full\n")
    (docs / "2026-12-27-compare").mkdir()
    (docs / "2026-12-27-compare" / "run_id.txt").write_text("20261227-123002-compare\n")
    last = ci.last_full_run(docs)
    assert last == datetime(
        2026, 12, 28, 0, 16, 47, tzinfo=timezone.utc
    )  # compare runs don't count
    assert ci.too_soon(last, last + timedelta(hours=20), 2)  # the next evening's cron: skip
    assert not ci.too_soon(last, last + timedelta(hours=44), 2)  # two evenings on: run
    assert not ci.too_soon(last, last + timedelta(hours=20), 1)  # daily: always run
    assert not ci.too_soon(None, last, 2)
    reset = datetime(2027, 1, 2, tzinfo=timezone.utc)
    now = datetime(2026, 12, 29, 20, 40, tzinfo=timezone.utc)  # 4 days left: 2 runs every 2 days
    assert ci.daily_budget(11.0, reset, now, 3.0, 2) == 3.0
    assert ci.daily_budget(11.0, reset, now, 3.0, 1) == 2.5

    recent = datetime.now(timezone.utc) - timedelta(hours=2)  # a run that started 2 h ago
    (docs / "2099-01-01-full").mkdir()
    (docs / "2099-01-01-full" / "run_id.txt").write_text(f"{recent:%Y%m%d-%H%M%S}-full\n")
    base = tmp_path / "daily.json"
    base.write_text('{"every_days": 2, "budget_hours": 3.0}')
    gh = tmp_path / "gh.txt"
    monkeypatch.setenv("GITHUB_OUTPUT", str(gh))
    monkeypatch.setattr(
        ci, "status", lambda strict=True: pytest.fail("no Kaggle call when skipped")
    )
    ci.main(["daily", "--base", str(base), "--out", str(tmp_path / "x.json"), "--docs", str(docs)])
    assert "go=false" in gh.read_text() and "every 2 days" in gh.read_text()


def test_compare_candidates_pairs_urls_and_hashes_in_order():
    run = load("retrain_v2_candidates", HERE / "run.py")
    a, b = "a" * 64, "B" * 64
    assert run.compare_candidates("u1, u2", f"{a},{b}") == [
        ("candidate", "u1", a),
        ("candidate_2", "u2", b.lower()),
    ]
    for urls, shas in (("u1,u2", a), ("", ""), ("u1", "xyz")):
        with pytest.raises(ValueError, match="candidate"):
            run.compare_candidates(urls, shas)
