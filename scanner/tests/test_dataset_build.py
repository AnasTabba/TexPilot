"""End-to-end dataset build on tiny generated raw trees of every supported source layout."""

import csv
import io
import json
import shutil
import sys
import tarfile
import types
import zipfile
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

import training.fault.dataset as dataset_pkg
from training.fault.data import index_mvtec_layout
from training.fault.dataset import build as B
from training.fault.dataset import dedupe as dd
from training.fault.dataset import sources as S

# ----------------------------------------------------------------------------- fixtures


def texture(seed: int, h: int = 96, w: int = 96) -> np.ndarray:
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    f1, f2 = rng.uniform(0.3, 0.9, 2)
    p1, p2 = rng.uniform(0, 2 * np.pi, 2)
    g = 20 * np.sin(f1 * x + p1) * np.sin(f2 * y + p2) + rng.normal(0, 10, (h, w))
    base = np.array([150, 140, 130], np.float32) + rng.normal(0, 8, 3)
    return np.clip(base + g[..., None], 0, 255).astype(np.uint8)


def save(img: np.ndarray, path: Path, **kw) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(img).save(path, **kw)
    return path


def save_mask(path: Path, h: int, w: int, box: tuple[int, int, int, int]) -> Path:
    m = np.zeros((h, w), np.uint8)
    x0, y0, x1, y1 = box
    m[y0:y1, x0:x1] = 255
    return save(m, path)


class Seeds:
    def __init__(self) -> None:
        self.n = 1000

    def __call__(self) -> int:
        self.n += 1
        return self.n


def make_raw(root: Path) -> dict:
    """RAW tree with all six sources plus deliberate exact and near duplicates."""
    s = Seeds()
    facts: dict = {}
    # WFDD as attached on Kaggle: <slug>/WFDD/WFDD/<fabric>/...
    wf = root / "the-woven-fabric-defect-detection-wfdd" / "WFDD" / "WFDD"
    grey = wf / "grey_cloth"
    for i in range(12):
        save(texture(s()), grey / "train" / "good" / f"{i:03d}.png")
    for i in range(4):
        save(texture(s()), grey / "test" / "good" / f"{i:03d}.png")
    shutil.copy(grey / "train/good/000.png", grey / "test/good/900.png")  # exact dup in-source
    for i in range(3):
        save(texture(s()), grey / "test" / "line" / f"{i:03d}.png")
        save_mask(grey / "ground_truth" / "line" / f"{i:03d}_mask.png", 96, 96, (10, 40, 90, 44))
    yellow = wf / "yellow_cloth"  # too few good images -> eval_only
    for i in range(3):
        save(texture(s()), yellow / "train" / "good" / f"{i:03d}.png")
    save(texture(s()), yellow / "test" / "good" / "000.png")
    save(texture(s()), yellow / "test" / "defect" / "000.png")
    save_mask(yellow / "ground_truth" / "defect" / "000_mask.png", 96, 96, (5, 5, 30, 30))

    # MVTec AD (carpet only; grid absent) under RAW/mvtec/
    carpet = root / "mvtec" / "mvtec_ad" / "carpet"
    for i in range(10):
        save(texture(s()), carpet / "train" / "good" / f"{i:03d}.png")
    for i in range(2):
        save(texture(s()), carpet / "test" / "good" / f"{i:03d}.png")
        save(texture(s()), carpet / "test" / "metal_contamination" / f"{i:03d}.png")
        save_mask(
            carpet / "ground_truth" / "metal_contamination" / f"{i:03d}_mask.png",
            96,
            96,
            (20, 20, 50, 50),
        )
    (root / "mvtec" / "mvtec_ad" / "bottle" / "train" / "good").mkdir(parents=True)

    # AITEX: 64x1024 strips -> 16 crops of 64x64 each
    ai = root / "aitex-fabric-image-database"
    for i in range(2):
        save(
            texture(s(), 64, 1024),
            ai / "NODefect_images" / "2311694-2040n7u" / f"000{i}_000_01.png",
        )
    save(texture(s(), 64, 1024), ai / "Defect_images" / "0005_002_01.png")
    save_mask(ai / "Mask_images" / "0005_002_01_mask.png", 64, 1024, (200, 10, 230, 50))
    save(texture(s(), 64, 1024), ai / "Defect_images" / "0006_027_01.png")
    save_mask(ai / "Mask_images" / "0006_027_01_mask1.png", 64, 1024, (650, 0, 700, 20))
    save_mask(ai / "Mask_images" / "0006_027_01_mask2.png", 64, 1024, (900, 0, 910, 64))
    facts["aitex_defect_crops"] = 3  # windows 3, 10, 14

    # FabriD v5 (Mendeley per-file): class folders + a Roboflow YOLO-seg export
    fab = root / "fabrid"
    orig = fab / "Fabric Defect Detection & Segmentation (Original Data)"
    for i in range(9):
        save(texture(s()), orig / "Defect Free" / f"F{i:03d}_clean_result.jpg", quality=95)
    for i in range(2):
        save(texture(s()), orig / "Hole Defect" / f"h{i}_result.jpg", quality=95)
    save(texture(s()), orig / "Needle Mark Defect" / "n0_result.jpg", quality=95)
    yolo = fab / "Febric Defect Detection and Segm.yolov11(annotation dataset)" / "train"
    save(texture(s()), yolo / "images" / "a.jpg", quality=95)
    save(texture(s()), yolo / "images" / "b.jpg", quality=95)
    (yolo / "labels").mkdir(parents=True)
    (yolo / "labels" / "a.txt").write_text("1 0.2 0.2 0.6 0.2 0.6 0.6 0.2 0.6\n")
    (yolo / "labels" / "b.txt").write_text("")
    (yolo.parent / "data.yaml").write_text(
        "train: ../train/images\nnc: 4\nnames: ['Hole', 'Needle Mark', 'Stains', 'Missing Yarn']\n"
    )

    # Mendeley 663j: class folders, two image sizes, one unknown folder, cross-source dups
    # (Kaggle mirror nexuswho/fabric-defects-dataset nests it once more)
    mj = root / "fabric-defects-dataset" / "Fabric Defects Dataset" / "Fabric Defect Dataset"
    for i in range(9):
        save(texture(s()), mj / "defect free" / f"g{i}.png")
    for i in range(3):
        save(texture(s(), 80, 120), mj / "defect free" / f"w{i}.png")
    for i in range(8):  # Moratuwa-style names group together whatever their size
        save(texture(s(), 72 + i, 96), mj / "defect free" / f"2020010{i}_120000.jpg", quality=95)
    for i in range(2):
        save(texture(s()), mj / "stain" / f"s{i}.png")
    save(texture(s()), mj / "Weird Thing" / "x.png")
    shutil.copy(grey / "train/good/005.png", mj / "defect free" / "copy_of_wfdd.png")
    carpet_img = np.asarray(Image.open(carpet / "train/good/003.png").convert("RGB"))
    save(carpet_img, mj / "defect free" / "near_carpet.jpg", quality=92)
    shutil.copy(  # an AITEX strip re-packaged by the compilation
        ai / "NODefect_images" / "2311694-2040n7u" / "0000_000_01.png", mj / "defect free"
    )

    # Factory phone photos
    fac = root / "factory" / "Cotton White"
    for i in range(10):
        save(texture(s()), fac / "good" / f"IMG_{i:04d}.jpg", quality=95)
    save(texture(s()), fac / "hole" / "IMG_0100.jpg", quality=95)
    save_mask(fac / "hole" / "IMG_0100_mask.png", 96, 96, (40, 40, 60, 60))
    save(texture(s()), fac / "Oil Stain" / "IMG_0101.jpg", quality=95)  # no mask
    return facts


# Stub synth / phone modules: deterministic and cheap, same API as the real ones.


class _SynthDefect:
    def __init__(self, image, mask, defect_class, params):
        self.image, self.mask, self.defect_class, self.params = image, mask, defect_class, params


def _stub_synthesize(image, defect_class, rng, scale=None):
    if defect_class == "fold_crease":
        raise ValueError("unsupported in stub")
    h, w = image.shape[:2]
    out = image.copy()
    y, x = int(rng.integers(0, h // 2)), int(rng.integers(0, w // 2))
    out[y : y + h // 4, x : x + w // 4] = 20
    mask = np.zeros((h, w), np.uint8)
    mask[y : y + h // 4, x : x + w // 4] = 255
    return _SynthDefect(out, mask, defect_class, {"y": y, "x": x, "arr": np.zeros(3)})


def _stub_random_defect(image, rng):
    return _stub_synthesize(image, "stain", rng)


def _stub_phone_capture(image, rng, strength=1.0):
    gain = float(rng.uniform(0.7, 0.9))
    noise = rng.normal(0, 4, image.shape)
    out = np.clip(image.astype(np.float32) * gain + noise, 0, 255).astype(np.uint8)
    return out[:, ::-1].copy(), {"gain": gain, "flip": True}


def _stub_apply_to_mask(mask, params):
    return np.asarray(mask)[:, ::-1].copy()


def install_stubs(mp: pytest.MonkeyPatch) -> None:
    synth = types.ModuleType("training.fault.dataset.synth")
    synth.synthesize = _stub_synthesize
    synth.random_defect = _stub_random_defect
    synth.SynthDefect = _SynthDefect
    phone = types.ModuleType("training.fault.dataset.phone_aug")
    phone.phone_capture = _stub_phone_capture
    phone.apply_to_mask = _stub_apply_to_mask
    for name, mod in (("synth", synth), ("phone_aug", phone)):
        mp.setitem(sys.modules, f"training.fault.dataset.{name}", mod)
        mp.setattr(dataset_pkg, name, mod, raising=False)


def cfg_for(raw: Path, out: Path, **kw) -> B.Config:
    base = dict(
        raw=raw,
        out=out,
        synthetic_per_category=6,
        phone_copies=1,
        workers=2,
        quiet=True,
    )
    base.update(kw)
    return B.Config(**base)


def read_manifest(out: Path) -> list[dict]:
    with (out / "manifest.csv").open(newline="") as f:
        return list(csv.DictReader(f))


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("ds")
    raw = tmp / "raw"
    facts = make_raw(raw)
    with pytest.MonkeyPatch.context() as mp:
        install_stubs(mp)
        stats = B.build(cfg_for(raw, tmp / "out", workers=2))
        B.build(cfg_for(raw, tmp / "out_again", workers=1))
    return {"raw": raw, "out": tmp / "out", "again": tmp / "out_again", "stats": stats, **facts}


# ----------------------------------------------------------------------------- end to end


def test_layout_is_readable_by_index_mvtec_layout(built) -> None:
    out = built["out"]
    rows = read_manifest(out)
    samples = index_mvtec_layout(out, "built")
    written = [r for r in rows if r["path"]]
    assert len(samples) == len(written)
    by_path = {str(out / r["path"]): r for r in written}
    for smp in samples:
        r = by_path[smp.path]
        assert smp.category == r["category"]
        assert smp.label == int(r["label"])
        assert (smp.mask is not None) == bool(r["mask"])
        assert smp.split in ("train", "calib") if r["split"] == "train" else smp.split == "test"
    cats = {r["category"] for r in written}
    assert {
        "wfdd__grey_cloth",
        "wfdd__yellow_cloth",
        "mvtec__carpet",
        "aitex__01",
        "fabrid__all",
        "mendeley_663j__s96x96",
        "mendeley_663j__moratuwa",
        "mendeley_663j__misc",
        "factory__cotton_white",
        "wfdd__grey_cloth__phone",
    } <= cats
    assert not any("bottle" in c for c in cats)  # MVTec non-textile categories are ignored


def test_each_image_in_one_split_and_ids_unique(built) -> None:
    rows = read_manifest(built["out"])
    paths = [r["path"] for r in rows if r["path"]]
    assert len(paths) == len(set(paths))
    assert len({r["id"] for r in rows}) == len(rows)
    by_sha_split: dict[str, set[str]] = {}
    for r in rows:
        if not int(r["phone_aug"]):
            by_sha_split.setdefault(r["sha1"], set()).add(r["split"])
    assert all(len(v) == 1 for v in by_sha_split.values())
    for r in rows:
        if r["path"]:
            top = r["path"].split("/")[1]
            assert top == ("train" if r["split"] == "train" else "test")
        if int(r["label"]) == 1:
            assert r["split"] == "test"


def _fp(path: Path) -> dd.Fingerprint:
    return dd.fingerprint(np.asarray(Image.open(path).convert("RGB")))


def test_no_near_duplicate_across_train_and_test(built) -> None:
    out = built["out"]
    rows = [r for r in read_manifest(out) if r["path"]]
    for cat in sorted({r["category"] for r in rows}):
        cat_rows = [r for r in rows if r["category"] == cat]
        fps = [_fp(out / r["path"]) for r in cat_rows]
        if len(fps) < 2:
            continue
        pairs = dd.near_pairs(fps)
        for i, j, *_ in pairs:
            assert cat_rows[i]["split"] == cat_rows[j]["split"], (cat_rows[i], cat_rows[j])
        shas = [f.sha1 for f in fps]
        assert len(shas) == len(set(shas))


def test_masks_are_binary_and_match_their_image(built) -> None:
    out = built["out"]
    rows = read_manifest(out)
    with_mask = [r for r in rows if r["mask"]]
    assert len(with_mask) >= 10
    for r in with_mask:
        img = Image.open(out / r["path"])
        m = np.asarray(Image.open(out / r["mask"]))
        assert m.ndim == 2 and m.shape == (img.height, img.width)
        assert set(np.unique(m)) <= {0, 255} and m.max() == 255
        assert Path(r["mask"]).name == f"{Path(r['path']).stem}_mask.png"
    # every defect with a raw mask keeps one; mask-less raw defects (class folders) have none
    no_mask = {
        (r["source"], r["source_class"]) for r in rows if r["label"] == "1" and not r["mask"]
    }
    assert no_mask == {
        ("factory", "Oil Stain"),
        ("fabrid", "Hole Defect"),
        ("fabrid", "Needle Mark Defect"),
        ("mendeley_663j", "stain"),
        ("mendeley_663j", "Weird Thing"),
    }


def test_manifest_stats_and_card_match_the_files(built) -> None:
    out, stats = built["out"], built["stats"]
    rows = read_manifest(out)
    assert list(rows[0].keys()) == B.MANIFEST_FIELDS
    files = {
        p.relative_to(out).as_posix()
        for p in out.rglob("*.png")
        if not p.name.endswith("_mask.png")
    }
    masks = {p.relative_to(out).as_posix() for p in out.rglob("*_mask.png")}
    assert files == {r["path"] for r in rows if r["path"]}
    assert masks == {r["mask"] for r in rows if r["mask"]}
    assert not (out / B.STAGE_DIR).exists()
    for r in rows[:: max(1, len(rows) // 25)]:
        if r["path"]:
            img = np.asarray(Image.open(out / r["path"]).convert("RGB"))
            assert dd.pixel_sha1(img) == r["sha1"]
            assert (int(r["width"]), int(r["height"])) == (img.shape[1], img.shape[0])
    on_disk = json.loads((out / "stats.json").read_text())
    assert on_disk == json.loads(json.dumps(stats, sort_keys=True))
    t = on_disk["totals"]
    assert t["images"] == len(files)
    assert t["masks"] == len(masks)
    assert t["train"] + t["test"] == len(files)
    assert t["synth_base"] == sum(1 for r in rows if r["split"] == "synth_base")
    assert t["synthetic"] == sum(1 for r in rows if r["synthetic"] == "1" and r["phone_aug"] == "0")
    assert t["phone"] == sum(1 for r in rows if r["phone_aug"] == "1")
    for cat, c in on_disk["categories"].items():
        for key, n in c["classes"].items():
            split, cls = key.split("/")
            assert len(list((out / cat / split / cls).glob("*.png"))) == n
    card = (out / "DATASET_CARD.md").read_text()
    summary = f"| {t['images']} | {t['real_good']} | {t['real_defect']} | {t['synthetic']} |"
    assert summary in card
    for sid in on_disk["sources"]:
        assert f"| {sid} |" in card
    assert "CC BY-NC-SA 4.0" in card and "Non-commercial only" in card
    dup = (out / "duplicates.csv").read_text().splitlines()
    assert len(dup) == 1 + on_disk["duplicates"]["removed"]


def test_duplicates_labels_and_eval_only(built) -> None:
    stats = built["stats"]
    d = stats["duplicates"]
    assert d["by_source_pair"].get("mendeley_663j->wfdd") == 1  # exact copy
    assert d["by_source_pair"].get("mendeley_663j->mvtec") == 1  # JPEG copy
    assert d["by_source_pair"].get("wfdd->wfdd") == 1  # in-source exact copy
    assert d["by_source_pair"].get("mendeley_663j->aitex") == 16  # all crops of the strip
    assert d["exact"] >= 2 and d["near"] >= 1
    assert stats["label_fallbacks"] == {"mendeley_663j": {"Weird Thing": 1}}
    m = stats["label_mapping"]
    assert m["aitex"] == {"002": "broken_yarn", "027": "slub_knot"}
    assert m["fabrid"]["Needle Mark Defect"] == "hole"
    assert m["fabrid"]["Needle Mark"] == "hole"  # YOLO class name
    assert m["factory"]["Oil Stain"] == "stain"
    assert "wfdd__yellow_cloth" in stats["eval_only"]
    assert "mendeley_663j__misc" in stats["eval_only"]
    assert "mendeley_663j__moratuwa" not in stats["eval_only"]
    assert "wfdd__grey_cloth" not in stats["eval_only"]
    out = built["out"]
    assert list((out / "wfdd__yellow_cloth" / "train" / "good").iterdir()) == []
    assert stats["categories"]["wfdd__yellow_cloth"]["eval_only"] is True
    assert stats["categories"]["wfdd__yellow_cloth__phone"]["eval_only"] is True
    rows = read_manifest(out)
    ai = [
        r
        for r in rows
        if r["category"] == "aitex__01" and r["label"] == "1" and r["synthetic"] == "0"
    ]
    assert len(ai) == built["aitex_defect_crops"]
    assert all("#crop=" in r["orig_path"] for r in ai)
    assert all((r["width"], r["height"]) == ("64", "64") for r in ai)


def test_synthetic_and_phone_rules(built) -> None:
    out, stats = built["out"], built["stats"]
    rows = read_manifest(out)
    bases = {r["id"] for r in rows if r["split"] == "synth_base"}
    assert bases and all(not r["path"] for r in rows if r["split"] == "synth_base")
    synth = [r for r in rows if r["synthetic"] == "1" and r["phone_aug"] == "0"]
    assert synth and all(r["path"].split("/")[2].startswith("synth_") for r in synth)
    assert all(r["mask"] for r in synth)
    # synthetic images come only from held-out bases, never from a train or test good image
    used = {r["id"].rsplit("_", 1)[0][len("synth_") :] for r in synth}
    assert used <= bases
    per_cat = {}
    for r in synth:
        per_cat[r["category"]] = per_cat.get(r["category"], 0) + 1
    assert set(per_cat.values()) == {6}
    assert "wfdd__yellow_cloth" in stats["synthetic"]["categories_without_bases"]
    # stub refuses fold_crease, so the builder fell back to random_defect (stain)
    assert "fold_crease" not in stats["synthetic"]["per_class"]
    train_good = [r for r in rows if r["split"] == "train" and r["phone_aug"] == "0"]
    ph = [r for r in rows if r["path"].endswith("_ph1.png")]
    assert len(ph) == len(train_good) == stats["phone"]["train_copies"]
    assert all(r["category"] == r["category"].removesuffix("__phone") for r in ph)
    phone_cat = [r for r in rows if r["category"].endswith("__phone")]
    clean = [r for r in rows if r["path"] and r["phone_aug"] == "0"]
    assert len(phone_cat) == len(clean)
    # warped masks: the stub flips the image, so the mask is flipped too
    r = next(x for x in phone_cat if x["mask"] and x["synthetic"] == "0")
    src = next(x for x in clean if x["id"] == r["id"].removesuffix("_phone"))
    a = np.asarray(Image.open(out / r["mask"]))
    b = np.asarray(Image.open(out / src["mask"]))
    assert np.array_equal(a, b[:, ::-1])


def test_build_is_deterministic_across_runs_and_worker_counts(built) -> None:
    a = (built["out"] / "manifest.csv").read_text()
    b = (built["again"] / "manifest.csv").read_text()
    assert a == b
    sa = json.loads((built["out"] / "stats.json").read_text())
    sb = json.loads((built["again"] / "stats.json").read_text())
    assert sa == sb
    assert (built["out"] / "DATASET_CARD.md").read_text() == (
        built["again"] / "DATASET_CARD.md"
    ).read_text()


# ----------------------------------------------------------------------------- smaller checks


def test_limit_per_source_and_selected_sources(tmp_path, monkeypatch) -> None:
    raw = tmp_path / "raw"
    make_raw(raw)
    install_stubs(monkeypatch)
    stats = B.build(
        cfg_for(
            raw,
            tmp_path / "out",
            sources="wfdd,aitex",
            limit_per_source=5,
            synthetic_per_category=0,
            phone_copies=0,
            workers=1,
        )
    )
    assert set(stats["sources"]) == {"wfdd", "aitex"}
    for sid in ("wfdd", "aitex"):
        assert stats["sources"][sid]["limited_to"] == 5
        assert stats["sources"][sid]["loaded"] <= 5
    # stratified: both labels of AITEX survive the limit
    rows = read_manifest(tmp_path / "out")
    assert {r["label"] for r in rows if r["source"] == "aitex"} == {"0", "1"}
    assert stats["synthetic"]["skipped_reason"] == "disabled"
    assert not any(r["category"].endswith("__phone") for r in rows)


def test_missing_explicit_source_fails_and_out_is_protected(tmp_path) -> None:
    (tmp_path / "raw").mkdir()
    code = B.main(
        [
            "--raw",
            str(tmp_path / "raw"),
            "--out",
            str(tmp_path / "o"),
            "--sources",
            "mvtec",
            "--quiet",
        ]
    )
    assert code == 2
    keep = tmp_path / "mine"
    keep.mkdir()
    (keep / "precious.txt").write_text("x")
    code = B.main(["--raw", str(tmp_path / "raw"), "--out", str(keep), "--overwrite", "--quiet"])
    assert code == 2 and (keep / "precious.txt").exists()


def test_all_sources_skips_missing_ones(tmp_path, monkeypatch) -> None:
    raw = tmp_path / "raw"
    fac = raw / "factory" / "denim"
    for i in range(9):
        save(texture(500 + i), fac / "good" / f"{i}.jpg", quality=95)
    install_stubs(monkeypatch)
    stats = B.build(cfg_for(raw, tmp_path / "out", workers=1, synthetic_per_category=2))
    assert stats["sources"]["factory"]["status"] == "indexed"
    assert stats["sources"]["wfdd"]["status"] == "missing"
    # 9 good: 3 test, 6 train... minus no synth base (6 - 1 < min_good) -> no synthetic
    assert stats["totals"]["synthetic"] == 0
    assert stats["synthetic"]["categories_without_bases"] == ["factory__denim"]
    # rerun into the same folder needs --overwrite and then replaces it
    with pytest.raises(FileExistsError):
        B.build(cfg_for(raw, tmp_path / "out", workers=1))
    B.build(cfg_for(raw, tmp_path / "out", workers=1, overwrite=True))


def test_find_roots_on_kaggle_style_nesting(tmp_path) -> None:
    make_raw(tmp_path)
    assert S.find_wfdd(tmp_path).as_posix().endswith("WFDD/WFDD")
    assert S.find_aitex(tmp_path).name == "aitex-fabric-image-database"
    assert S.find_mvtec(tmp_path).name == "mvtec_ad"
    assert S.REGISTRY["fabrid"].find_root(tmp_path) == tmp_path / "fabrid"
    assert S.REGISTRY["mendeley_663j"].find_root(tmp_path) == tmp_path / "fabric-defects-dataset"
    assert S.find_factory(tmp_path) == tmp_path / "factory"
    assert S.resolve("all")[0].id == "factory"
    with pytest.raises(KeyError):
        S.resolve("wfdd,nope")


def test_index_tree_handles_coco_and_mask_folders(tmp_path) -> None:
    root = tmp_path / "set"
    save(texture(1), root / "export" / "img1.jpg", quality=95)
    save(texture(2), root / "export" / "img2.jpg", quality=95)
    coco = {
        "images": [
            {"id": 1, "file_name": "img1.jpg", "width": 96, "height": 96},
            {"id": 2, "file_name": "img2.jpg", "width": 96, "height": 96},
        ],
        "annotations": [
            {"id": 1, "image_id": 1, "category_id": 3, "segmentation": [[10, 10, 40, 10, 40, 40]]}
        ],
        "categories": [{"id": 0, "name": "defects"}, {"id": 3, "name": "Stains"}],
    }
    (root / "export" / "_annotations.coco.json").write_text(json.dumps(coco))
    # class folder images with masks in a separate masks/ folder
    save(texture(3), root / "Hole" / "q1.png")
    save_mask(root / "masks" / "q1_mask.png", 96, 96, (1, 1, 9, 9))
    items = {Path(i.path).name: i for i in S.index_tree(root, "fabrid")}
    assert items["img1.jpg"].label == "defect" and items["img1.jpg"].source_class == "Stains"
    assert len(items["img1.jpg"].polygons) == 1
    assert max(items["img1.jpg"].polygons[0]) <= 1.0
    assert items["img2.jpg"].label == "good"
    assert items["q1.png"].mask_paths == (str(root / "masks" / "q1_mask.png"),)
    assert "q1_mask.png" not in items


def test_parse_yaml_names_variants(tmp_path) -> None:
    p = tmp_path / "data.yaml"
    p.write_text("names:\n  - Hole\n  - 'Needle Mark'\nnc: 2\n")
    assert S._parse_yaml_names(p) == ["Hole", "Needle Mark"]
    p.write_text("names:\n  0: Hole\n  1: Stains\n")
    assert S._parse_yaml_names(p) == ["Hole", "Stains"]


# ----------------------------------------------------------------------------- downloads


def _zip_with(path: Path, members: dict[str, bytes]) -> Path:
    with zipfile.ZipFile(path, "w") as z:
        for name, data in members.items():
            z.writestr(name, data)
    return path


def _png_bytes(seed: int) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(texture(seed)).save(buf, format="PNG")
    return buf.getvalue()


def test_http_download_via_file_url_extracts_nested_archives(tmp_path) -> None:
    inner = _zip_with(tmp_path / "inner.zip", {"Stain/s0.png": _png_bytes(2)})
    outer = _zip_with(
        tmp_path / "outer.zip",
        {"pkg/Defect-free/a.png": _png_bytes(1), "pkg/inner.zip": inner.read_bytes()},
    )
    sha = S.sha256_file(outer)
    src = S.Source(
        id="demo",
        name="demo",
        licence="CC BY 4.0",
        licence_url="",
        academic_ok=True,
        commercial_ok=True,
        citation="",
        homepage="",
        priority=1,
        find_root=lambda raw: raw / "demo" if (raw / "demo").is_dir() else None,
        index=lambda root: S.index_tree(root, "demo"),
        downloads=(S.Download(outer.as_uri(), "outer.zip", sha),),
    )
    raw = tmp_path / "raw"
    dest = S.download_source(src, raw, log=lambda m: None)
    assert (dest / "outer" / "pkg" / "Defect-free" / "a.png").is_file()
    assert (dest / "outer" / "pkg" / "inner" / "Stain" / "s0.png").is_file()
    assert not list(dest.rglob("*.zip"))  # archives are removed once extracted
    assert (dest / S.COMPLETE_MARKER).is_file()
    labels = sorted((Path(i.path).name, i.label) for i in src.index(dest))
    assert labels == [("a.png", "good"), ("s0.png", "defect")]
    # second call is a no-op
    outer.unlink()
    assert S.download_source(src, raw, log=lambda m: None) == dest
    bad = S.Source(
        **{
            **src.__dict__,
            "id": "bad",
            "downloads": (S.Download(inner.as_uri(), "x.zip", "0" * 64),),
        }
    )
    with pytest.raises(S.DownloadError, match="sha256 mismatch"):
        S.download_source(bad, raw, log=lambda m: None)
    missing = S.Source(
        **{
            **src.__dict__,
            "id": "gone",
            "downloads": (S.Download((tmp_path / "nope.zip").as_uri(), "n.zip"),),
        }
    )
    with pytest.raises(S.DownloadError, match="download failed"):
        S.download_source(missing, raw, log=lambda m: None)


def test_mendeley_walker_downloads_folder_tree(tmp_path) -> None:
    files = tmp_path / "remote"
    files.mkdir()
    blobs = {"a.png": _png_bytes(1), "b.png": _png_bytes(2), "r.txt": b"readme", "x.png": b"x"}
    for name, data in blobs.items():
        (files / name).write_bytes(data)

    def entry(name: str) -> dict:
        p = files / name
        return {
            "filename": name,
            "content_details": {"download_url": p.as_uri(), "sha256_hash": S.sha256_file(p)},
        }

    api = {
        "folders/2": [
            {"id": "f1", "name": "Orig", "parent_id": None},
            {"id": "f2", "name": "Hole Defect", "parent_id": "f1"},
            {"id": "f3", "name": "Augmented", "parent_id": None},
        ],
        "files?folder_id=root&version=2": [entry("r.txt")],
        "files?folder_id=f1&version=2": [entry("a.png")],
        "files?folder_id=f2&version=2": [entry("b.png")],
        "files?folder_id=f3&version=2": [entry("x.png")],
    }
    seen: list[str] = []

    def fake(url: str):
        key = url.split("/ds1/", 1)[1]
        seen.append(key)
        return api[key]

    listing = S.mendeley_listing("ds1", 2, get_json=fake)
    assert [r for r, _, _ in listing] == [
        "Augmented/x.png",
        "Orig/Hole Defect/b.png",
        "Orig/a.png",
        "r.txt",
    ]
    seen.clear()
    only = S.mendeley_listing("ds1", 2, ("Orig",), get_json=fake)
    assert [r for r, _, _ in only] == ["Orig/Hole Defect/b.png", "Orig/a.png"]
    assert "files?folder_id=f3&version=2" not in seen  # skipped folders are not listed
    n = S.download_mendeley("ds1", 2, tmp_path / "dl", ("Orig",), log=lambda m: None, get_json=fake)
    assert n == 2
    assert (tmp_path / "dl" / "Orig" / "Hole Defect" / "b.png").read_bytes() == blobs["b.png"]
    assert not (tmp_path / "dl" / "Augmented").exists()


def test_resolve_and_registry_metadata() -> None:
    allids = [s.id for s in S.resolve("all")]
    default = [s.id for s in S.resolve("default")]
    assert set(default) < set(allids)
    assert "texture_ad_cloth" in allids and "texture_ad_cloth" not in default
    pr = [S.REGISTRY[i].priority for i in allids]
    assert pr == sorted(pr, reverse=True)
    assert [s.id for s in S.resolve("wfdd,aitex")] == ["wfdd", "aitex"]
    with pytest.raises(KeyError):
        S.resolve("wfdd,nope")
    for src in S.REGISTRY.values():
        m = src.meta()
        assert m["licence"]
        assert src.id == "factory" or m["homepage"].startswith("http")


def test_more_layouts_raw_fabrid_itd_mvtec_subdir_and_yolo_seg(tmp_path) -> None:
    # RAW-FABRID: images/ + masks/ (+ MVTec/ patches that must be ignored)
    rf = tmp_path / "RAW-FABRID"
    save(texture(1), rf / "images" / "a.png")
    save(texture(2), rf / "images" / "b.png")
    save_mask(rf / "masks" / "b.png", 96, 96, (10, 10, 30, 30))
    save(texture(3), rf / "MVTec" / "fabric" / "train" / "good" / "p0.png")
    assert S.find_raw_fabrid(tmp_path) == rf
    items = S.index_raw_fabrid(rf)
    assert sorted((Path(i.path).name, i.label, len(i.mask_paths)) for i in items) == [
        ("a.png", "good", 0),
        ("b.png", "defect", 1),
    ]
    # ITD: typeXcamY MVTec-style sub-folders
    itd = tmp_path / "itd" / "ITD"
    for t in ("type1cam1", "type2cam1"):
        save(texture(4), itd / t / "train" / "good" / "000.png")
        save(texture(5), itd / t / "test" / "good" / "000.png")
        save(texture(6), itd / t / "test" / "hole" / "000.png")
        save_mask(itd / t / "ground_truth" / "hole" / "000_mask.png", 96, 96, (5, 5, 20, 20))
    assert S.find_itd(tmp_path) == itd
    items = S.index_itd(itd)
    assert len(items) == 6
    assert sum(1 for i in items if i.mask_paths) == 2
    # index_tree takes MVTec-like sub-folders as fabrics
    tree = S.index_tree(itd, "demo")
    assert sorted({i.fabric for i in tree}) == ["type1cam1", "type2cam1"]
    assert len(tree) == 6
    # YOLO export with both labels/ (boxes) and labels_seg/ (polygons): polygons win
    y = tmp_path / "yolo"
    save(texture(7), y / "train" / "images" / "im0.jpg", quality=95)
    (y / "train" / "labels").mkdir(parents=True)
    (y / "train" / "labels" / "im0.txt").write_text("0 0.5 0.5 0.2 0.2\n")
    (y / "train" / "labels_seg").mkdir(parents=True)
    (y / "train" / "labels_seg" / "im0.txt").write_text("0 0.1 0.1 0.4 0.1 0.4 0.4 0.1 0.4\n")
    (y / "data.yaml").write_text("names: ['stain']\n")
    (it,) = S.index_tree(y, "demo")
    assert it.label == "defect" and it.source_class == "stain"
    assert it.polygons == ((0.1, 0.1, 0.4, 0.1, 0.4, 0.4, 0.1, 0.4),)  # flat x,y pairs


def test_extract_refuses_path_traversal(tmp_path) -> None:
    z = _zip_with(tmp_path / "evil.zip", {"../evil.txt": b"x"})
    with pytest.raises(S.DownloadError, match="escapes"):
        S.extract(z, tmp_path / "dest")
    t = tmp_path / "evil.tar"
    with tarfile.open(t, "w") as tf:
        info = tarfile.TarInfo("../../evil.txt")
        info.size = 1
        tf.addfile(info, io.BytesIO(b"x"))
    with pytest.raises(S.DownloadError, match="escapes"):
        S.extract(t, tmp_path / "dest2")
    assert not (tmp_path / "evil.txt").exists()


def test_rar_without_extractor_and_kaggle_without_cli_explain_what_to_do(
    tmp_path, monkeypatch
) -> None:
    monkeypatch.setattr(S.shutil, "which", lambda name: None)
    rar = tmp_path / "data.rar"
    rar.write_bytes(b"Rar!\x1a\x07\x00 not really")
    with pytest.raises(S.DownloadError, match="unar"):
        S.extract(rar, tmp_path / "x")
    with pytest.raises(S.DownloadError, match="hodinhtrieu/the-woven-fabric-defect-detection-wfdd"):
        S.download_source(S.REGISTRY["wfdd"], tmp_path / "raw", log=lambda m: None)


# ----------------------------------------------------------------------------- real modules


def test_integration_with_real_synth_and_phone_modules(tmp_path) -> None:
    for name in ("synth", "phone_aug"):
        try:
            __import__(f"training.fault.dataset.{name}")
        except ImportError:
            pytest.skip(f"training.fault.dataset.{name} not available yet")
    pytest.importorskip("cv2")
    raw = tmp_path / "raw"
    make_raw(raw)
    stats = B.build(
        cfg_for(raw, tmp_path / "out", sources="wfdd", synthetic_per_category=3, workers=2)
    )
    rows = read_manifest(tmp_path / "out")
    synth = [r for r in rows if r["synthetic"] == "1" and r["phone_aug"] == "0"]
    assert len(synth) == 3 == stats["totals"]["synthetic"]
    for r in synth + [r for r in rows if r["phone_aug"] == "1" and r["mask"]]:
        img = Image.open(tmp_path / "out" / r["path"])
        m = np.asarray(Image.open(tmp_path / "out" / r["mask"]))
        assert m.shape == (img.height, img.width) and set(np.unique(m)) <= {0, 255}
    assert stats["phone"]["train_copies"] > 0
    assert len(index_mvtec_layout(tmp_path / "out", "built")) == sum(1 for r in rows if r["path"])


# ----------------------------------------------------------------------------- hard negatives


def _small(seed: int) -> np.ndarray:
    return texture(seed, 40, 40)


def make_hard_negatives(raw: Path) -> None:
    """The four clean-fabric layouts, as attached or downloaded."""
    # Kaggle mount of olyarnncnn/annotated-textile-fabric-image-dataset, linked as RAW/<id>
    ann = (
        raw / "annotated_textile_fabric" / "FabricsCompositionDataset" / "FabricsCompositionDataset"
    )
    for k, sample in enumerate(("S01", "S02", "S03")):
        (ann / sample).mkdir(parents=True)
        (ann / sample / f"{sample}.txt").write_text("composition: 100% cotton\n")
        n = 50 if sample == "S01" else 12
        for i in range(n):
            sub = ann / sample / str(1 + i % 2)
            save(_small(3000 + 100 * k + i), sub / f"2026010{i:03d}.jpg", quality=95)
    # Mendeley CottonFabricImageBD: Original/<NNcotton>/ (+ Augmented copies to skip)
    cot = raw / "cottonfabricimagebd" / "CottonFabricImageBD"
    for i in range(14):
        save(_small(4000 + i), cot / "Original" / "30cotton" / f"c{i}.jpg", quality=95)
        save(_small(4100 + i), cot / "Original" / "60cotton" / f"c{i}.jpg", quality=95)
        save(_small(4200 + i), cot / "Augmented" / "30cotton" / f"aug{i}.jpg", quality=95)
    # TextileClass-7 Roboflow export: class folders in train/, _classes.csv in valid/
    tc = raw / "textileclass7" / "Fabric Classification.v2"
    for i in range(9):
        save(_small(5000 + i), tc / "train" / "Denim" / f"d{i}.jpg", quality=95)
    save(_small(5100), tc / "valid" / "v0.jpg", quality=95)
    (tc / "valid" / "_classes.csv").write_text("filename, Cotton, Silk\nv0.jpg,0,1\n")
    # Biodegradable fabrics: unverified layout, fibre folders with focal sub-folders
    bio = raw / "biodegradable_fabrics" / "Biodegradable Fabrics"
    for i in range(9):
        save(_small(6000 + i), bio / "Abaca" / "Near" / f"a{i}.jpg", quality=95)
    save(_small(6100), bio / "far" / "hessian_far_001.jpg", quality=95)


def test_hard_negative_indexers_and_roots(tmp_path) -> None:
    raw = tmp_path / "raw"
    make_hard_negatives(raw)
    ids = ("annotated_textile_fabric", "cottonfabricimagebd", "textileclass7")
    roots = {i: S.REGISTRY[i].find_root(raw) for i in (*ids, "biodegradable_fabrics")}
    assert roots["annotated_textile_fabric"].name == "FabricsCompositionDataset"
    assert roots["annotated_textile_fabric"].parent.name == "FabricsCompositionDataset"
    for sid, root in roots.items():
        assert S.REGISTRY[sid].kind == "hard_negative"
        items = S.REGISTRY[sid].index(root)
        assert items and all(i.label == "good" and i.source_class == "good" for i in items)
    ann = S.REGISTRY["annotated_textile_fabric"].index(roots["annotated_textile_fabric"])
    per = {f: sum(1 for i in ann if i.fabric == f) for f in {i.fabric for i in ann}}
    assert per == {"s01": S.ANNOTATED_PER_SAMPLE, "s02": 12, "s03": 12}
    assert ann == S.REGISTRY["annotated_textile_fabric"].index(roots["annotated_textile_fabric"])
    cot = S.REGISTRY["cottonfabricimagebd"].index(roots["cottonfabricimagebd"])
    assert {i.fabric for i in cot} == {"30cotton", "60cotton"} and len(cot) == 28
    assert not any("Augmented" in i.path for i in cot)
    tc = S.REGISTRY["textileclass7"].index(roots["textileclass7"])
    assert sorted({i.fabric for i in tc}) == ["denim", "silk"]
    bio = S.REGISTRY["biodegradable_fabrics"].index(roots["biodegradable_fabrics"])
    assert sorted({i.fabric for i in bio}) == ["abaca", "hessian"]
    # the annotated root is also found under the Kaggle mount name, without the link
    other = tmp_path / "raw2" / "annotated-textile-fabric-image-dataset"
    shutil.copytree(raw / "annotated_textile_fabric", other)
    assert S.find_annotated_textile(tmp_path / "raw2").parent.name == "FabricsCompositionDataset"


def test_round_robin_pick_is_balanced_and_deterministic() -> None:
    items = [("a", i) for i in range(10)] + [("b", i) for i in range(3)]
    got = S.round_robin_pick(items, 6, group=lambda t: t[0], key=lambda t: S.sha_key(t[1]))
    assert len(got) == 6 and sum(1 for g in got if g[0] == "b") == 3
    assert got == S.round_robin_pick(items, 6, group=lambda t: t[0], key=lambda t: S.sha_key(t[1]))
    assert S.round_robin_pick(items, 99, group=lambda t: t[0], key=lambda t: t) == items


def test_build_with_hard_negatives_caps_splits_and_card(tmp_path, monkeypatch) -> None:
    raw = tmp_path / "raw"
    make_raw(raw)
    make_hard_negatives(raw)
    install_stubs(monkeypatch)
    out = tmp_path / "out"
    stats = B.build(
        cfg_for(
            raw,
            out,
            sources="wfdd,annotated_textile_fabric,cottonfabricimagebd",
            hard_negative_cap=40,
            synthetic_per_category=4,
            phone_copies=0,
            phone_category=False,
            workers=1,
        )
    )
    ann = stats["sources"]["annotated_textile_fabric"]
    assert ann["kind"] == "hard_negative" and ann["hard_negative_capped_to"] == 40
    assert ann["loaded"] == 40  # 40 + 12 + 12 indexed, round-robin capped: 16 + 12 + 12
    assert stats["sources"]["cottonfabricimagebd"]["loaded"] == 28  # under the cap
    rows = read_manifest(out)
    hn = [r for r in rows if r["source"] in ("annotated_textile_fabric", "cottonfabricimagebd")]
    assert all(r["label"] == "0" for r in hn if r["synthetic"] == "0")
    cats = stats["categories"]
    for cat in ("annotated_textile_fabric__s01", "cottonfabricimagebd__30cotton"):
        c = cats[cat]
        assert not c["eval_only"] and c["classes"]["train/good"] > 0
        assert c["classes"]["test/good"] > 0
        assert sum(n for k, n in c["classes"].items() if k.startswith("test/synth_")) == 4
        assert not any(
            k.startswith("test/") and k[5:] not in ("good",) and not k[5:].startswith("synth_")
            for k in c["classes"]
        )
    # good-only categories are readable by the trainer's indexer: train/good + test only
    samples = [s for s in index_mvtec_layout(out, "x") if s.category.startswith("cottonfabric")]
    assert {s.split for s in samples} >= {"train", "test"}
    assert all(s.label == 0 for s in samples if s.split != "test")
    card = (out / "DATASET_CARD.md").read_text()
    assert "Hard negatives" in card and "NON-COMMERCIAL (CC BY-NC 3.0)" in card
    assert "Non-commercial only" in card and "capped from 64 to 40" in card
    # 0 = no cap; a tiny cap leaves eval-only categories without synthetic bases
    stats = B.build(
        cfg_for(
            raw,
            tmp_path / "out0",
            sources="cottonfabricimagebd",
            hard_negative_cap=6,
            synthetic_per_category=2,
            phone_copies=0,
            workers=1,
        )
    )
    assert stats["sources"]["cottonfabricimagebd"]["loaded"] == 6
    assert set(stats["eval_only"]) == {
        "cottonfabricimagebd__30cotton",
        "cottonfabricimagebd__60cotton",
    }
    assert stats["totals"]["synthetic"] == 0


def test_hard_negative_drops_defects_and_cli_flags(tmp_path, monkeypatch) -> None:
    cfg = B.parse_args(["--raw", "r", "--out", "o", "--hard-negative-cap", "0", "--no-source-caps"])
    assert cfg.hard_negative_cap == 0 and cfg.source_caps is False
    assert B.parse_args(["--raw", "r", "--out", "o"]).hard_negative_cap == 1500
    src = S.REGISTRY["textileclass7"]
    items = [S.RawItem(f"/x/{i}.png", "good", "f", "good") for i in range(5)]
    items.append(S.RawItem("/x/d.png", "defect", "f", "hole"))
    info: dict = {}
    kept = B.cap_hard_negative(cfg_for(Path("r"), Path("o"), hard_negative_cap=0), src, items, info)
    assert len(kept) == 5 and info == {"dropped_not_good": 1}
    with pytest.raises(ValueError, match="kind"):
        S.Source(**{**src.__dict__, "id": "zz", "kind": "nope"})


def test_source_caps_apply_after_dedupe(tmp_path, monkeypatch) -> None:
    raw = tmp_path / "raw"
    make_raw(raw)
    install_stubs(monkeypatch)
    import dataclasses

    capped = dataclasses.replace(S.REGISTRY["wfdd"], good_cap=5, defect_cap=2)
    monkeypatch.setitem(S.REGISTRY, "wfdd", capped)
    kw = dict(sources="wfdd", synthetic_per_category=0, phone_copies=0, workers=1)
    stats = B.build(cfg_for(raw, tmp_path / "out", **kw))
    info = stats["sources"]["wfdd"]
    assert info["after_dedupe"] - info["kept"] == info["capped_good"] + info["capped_defect"]
    rows = read_manifest(tmp_path / "out")
    assert sum(1 for r in rows if r["label"] == "0") == 5
    assert sum(1 for r in rows if r["label"] == "1") == 2
    # both fabrics keep goods (round-robin over categories)
    assert {r["category"] for r in rows if r["label"] == "0"} == {
        "wfdd__grey_cloth",
        "wfdd__yellow_cloth",
    }
    assert "Per-source caps" in (tmp_path / "out" / "DATASET_CARD.md").read_text()
    assert not list((tmp_path / "out").rglob(".staging"))
    again = B.build(cfg_for(raw, tmp_path / "out2", **kw))
    assert read_manifest(tmp_path / "out2") == rows and again["totals"] == stats["totals"]
    off = B.build(cfg_for(raw, tmp_path / "out3", source_caps=False, **kw))
    assert off["sources"]["wfdd"]["kept"] == info["after_dedupe"]


# ----------------------------------------------------------------------------- extra defect sets


def test_msminhas_layout_and_build(tmp_path, monkeypatch) -> None:
    root = tmp_path / "raw" / "msminhas_fabricdefect" / "FabricDefect-4407a29" / "FabricDataset"
    for i in (1, 2, 10):
        save(texture(7000 + i, 64, 64), root / "Images" / f"Fabric{i}.jpg", quality=95)
        m = np.zeros((64, 64, 4), np.uint8)
        m[..., 3] = 255
        m[10:30, 20:40, :3] = 255  # white box on black, RGBA like the real masks
        save(m, root / "Masks" / f"Fabric{i}.png")
    assert S.REGISTRY["msminhas_fabricdefect"].find_root(tmp_path / "raw") == root
    items = S.index_msminhas(root)
    assert len(items) == 3 and all(i.label == "defect" and len(i.mask_paths) == 1 for i in items)
    install_stubs(monkeypatch)
    stats = B.build(
        cfg_for(
            tmp_path / "raw",
            tmp_path / "out",
            sources="msminhas_fabricdefect",
            synthetic_per_category=0,
            phone_copies=0,
            workers=1,
        )
    )
    assert stats["eval_only"] == ["msminhas_fabricdefect__all"]
    rows = read_manifest(tmp_path / "out")
    assert len(rows) == 3 and all(r["mask"] and r["unified_class"] == "other" for r in rows)
    m = np.asarray(Image.open(tmp_path / "out" / rows[0]["mask"]))
    assert set(np.unique(m)) == {0, 255} and 0.05 < (m > 0).mean() < 0.2


FABRICDEFECT_CLONE = Path(
    __import__("os").environ.get("TEXPILOT_FABRICDEFECT_CLONE", "/home/claude/work/clones")
)


def test_msminhas_real_clone() -> None:
    """Runs only where github.com/msminhas93/FabricDefect is cloned (TEXPILOT_FABRICDEFECT_CLONE,
    the folder holding the clone)."""
    root = S.find_msminhas(FABRICDEFECT_CLONE) if FABRICDEFECT_CLONE.is_dir() else None
    if root is None:
        pytest.skip("FabricDefect clone not present")
    items = S.index_msminhas(root)
    assert len(items) == 24
    for it in items:
        assert it.label == "defect" and len(it.mask_paths) == 1
        img = Image.open(it.path)
        m = np.asarray(Image.open(it.mask_paths[0]).convert("L")) > 127
        assert img.size == (512, 512) and m.shape == (512, 512) and 0 < m.mean() < 0.5


def test_mvtec_ad2_ahmet_vina_and_ubu_layouts(tmp_path) -> None:
    raw = tmp_path / "raw"
    fab = raw / "mvtec_ad2_fabric" / "mvtec_ad_2" / "fabric"
    save(texture(1), fab / "train" / "good" / "000_regular.png")
    save(texture(2), fab / "validation" / "good" / "000_regular.png")
    save(texture(3), fab / "test_public" / "good" / "001_regular.png")
    save(texture(4), fab / "test_public" / "bad" / "002_regular.png")
    save_mask(
        fab / "test_public" / "ground_truth" / "bad" / "002_regular_mask.png", 96, 96, (1, 1, 9, 9)
    )
    save(texture(5), fab / "test_private" / "003_regular.png")
    save(texture(6), raw / "mvtec_ad2_fabric" / "mvtec_ad_2" / "can" / "train" / "good" / "x.png")
    assert S.REGISTRY["mvtec_ad2_fabric"].find_root(raw) == fab
    items = S.index_mvtec_ad2_fabric(fab)
    assert sorted((Path(i.path).parent.parent.name, i.label, len(i.mask_paths)) for i in items) == [
        ("test_public", "defect", 1),
        ("test_public", "good", 0),
        ("train", "good", 0),
        ("validation", "good", 0),
    ]
    # Sivrikaya: only aug_0 copies; 'hatasiz' files under Hatali are dropped as label noise
    ah = raw / "fabric-defect-detection" / "512x512_Veri"
    save(texture(7), ah / "Hatali" / "aug_0_smart_crop_IMG_1.JPG", quality=95)
    save(texture(8), ah / "Hatali" / "aug_1_smart_crop_IMG_1.JPG", quality=95)
    save(texture(9), ah / "Hatali" / "aug_0_hatasiz_IMG_2.JPG_0_0.jpg", quality=95)
    save(texture(10), ah / "Hatasiz" / "aug_0_hatasiz_IMG_3.jpg", quality=95)
    root = S.REGISTRY["ahmet_fabric"].find_root(raw)
    assert root == ah
    got = sorted((Path(i.path).name, i.label) for i in S.REGISTRY["ahmet_fabric"].index(root))
    assert got == [("aug_0_hatasiz_IMG_3.jpg", "good"), ("aug_0_smart_crop_IMG_1.JPG", "defect")]
    from training.fault.dataset.labels import lookup

    assert (
        lookup("ahmet_fabric", "Hatali") == "other" and lookup("ahmet_fabric", "Hatasiz") == "good"
    )
    # Vina-Embroidery: YOLO polygons, English names from classes_en.txt (yaml may be Vietnamese)
    vy = raw / "vina_embroidery" / "Vina-Embroidery" / "yolo_annotations" / "merged_yolo"
    save(texture(11), vy / "images" / "e0.jpg", quality=95)
    save(texture(12), vy / "images" / "e1.jpg", quality=95)
    (vy / "labels").mkdir(parents=True)
    (vy / "labels" / "e0.txt").write_text("3 0.1 0.1 0.5 0.1 0.5 0.5\n")
    (vy / "labels" / "e1.txt").write_text("")
    (vy / "lab_mendeley.yaml").write_text("names: ['soi dut', 'du chi', 'loi theu', 'chi thua']\n")
    (vy / "classes_en.txt").write_text(
        "0 surface gloss defect\n1 excess thread\n2 embroidery defect\n3 broken thread\n"
    )
    (vy.parent.parent / "splits" / "vai_theu").mkdir(parents=True)
    root = S.REGISTRY["vina_embroidery"].find_root(raw)
    v = {Path(i.path).name: i for i in S.REGISTRY["vina_embroidery"].index(root)}
    assert v["e0.jpg"].source_class == "broken thread" and v["e0.jpg"].polygons
    assert lookup("vina_embroidery", "broken thread") == "broken_yarn"
    assert v["e1.jpg"].label == "good"
    # Univ. Burgos patches: cases / controls per fabric, originals ignored, per-fabric cap
    ub = raw / "ubu_batavia_sarga" / "BATAVIA AND SARGA DATASET"
    for i in range(3):
        save(texture(20 + i), ub / "Batavia" / "patches" / "cases" / f"b{i}.png")
        save(texture(30 + i), ub / "Batavia" / "patches" / "controls" / f"b{i}.png")
    save(texture(40), ub / "Sarga" / "patches" / "controls" / "s0.png")
    save(texture(41), ub / "Sarga" / "originals" / "s.png")
    root = S.REGISTRY["ubu_batavia_sarga"].find_root(raw)
    u = S.REGISTRY["ubu_batavia_sarga"].index(root)
    assert sorted((i.fabric, i.label) for i in u) == [("batavia", "defect")] * 3 + [
        ("batavia", "good")
    ] * 3 + [("sarga", "good")]
    assert lookup("ubu_batavia_sarga", "cases") == "other"


# ----------------------------------------------------------------------------- download limits


def test_download_size_limit_and_smoke_subset(tmp_path) -> None:
    big = tmp_path / "big.zip"
    _zip_with(big, {f"x/{i}.bin": np.random.default_rng(i).bytes(40_000) for i in range(30)})
    with pytest.raises(S.TooLarge):
        S.fetch(big.as_uri(), tmp_path / "dl" / "big.zip", max_bytes=100_000)
    assert not list((tmp_path / "dl").glob("*"))
    assert S.fetch(big.as_uri(), tmp_path / "dl" / "big.zip", max_bytes=10**7).is_file()
    src = S.Source(
        id="bigdemo",
        name="demo",
        licence="x",
        licence_url="",
        academic_ok=True,
        commercial_ok=True,
        citation="",
        homepage="",
        priority=1,
        find_root=lambda raw: None,
        index=lambda root: [],
        downloads=(S.Download(big.as_uri(), "big.zip"),),
    )
    with pytest.raises(S.TooLarge, match="bigdemo"):
        S.download_source(src, tmp_path / "raw", log=lambda m: None, max_bytes=100_000)
    # Mendeley: files over the limit are skipped, max_images keeps a round-robin subset plus
    # the label files of the kept images and the yaml; the result is marked partial
    remote = tmp_path / "remote"
    remote.mkdir()
    names = [f"img{i}.jpg" for i in range(6)]
    for n in names:
        (remote / n).write_bytes(_png_bytes(len(n)))
    (remote / "huge.zip").write_bytes(b"0" * 200_000)
    for n in names:
        (remote / (Path(n).stem + ".txt")).write_text("0 0.5 0.5 0.1 0.1\n")
    (remote / "data.yaml").write_text("names: ['hole']\n")

    def entry(name: str, size: int | None = None) -> dict:
        p = remote / name
        return {
            "filename": name,
            "size": size if size is not None else p.stat().st_size,
            "content_details": {"download_url": p.as_uri(), "sha256_hash": S.sha256_file(p)},
        }

    api = {
        "folders/1": [
            {"id": "a", "name": "train", "parent_id": None},
            {"id": "ai", "name": "images", "parent_id": "a"},
            {"id": "al", "name": "labels", "parent_id": "a"},
            {"id": "b", "name": "other", "parent_id": None},
        ],
        "files?folder_id=root&version=1": [entry("data.yaml"), entry("huge.zip")],
        "files?folder_id=ai&version=1": [entry(n) for n in names[:4]],
        "files?folder_id=al&version=1": [entry(Path(n).stem + ".txt") for n in names],
        "files?folder_id=a&version=1": [],
        "files?folder_id=b&version=1": [entry(n) for n in names[4:]],
    }

    def fake(url: str):
        return api[url.split("/ds9/", 1)[1]]

    dest = tmp_path / "m"
    n = S.download_mendeley(
        "ds9", 1, dest, log=lambda m: None, get_json=fake, max_bytes=100_000, max_images=3
    )
    got = sorted(p.relative_to(dest).as_posix() for p in dest.rglob("*") if p.is_file())
    imgs = [g for g in got if g.endswith(".jpg")]
    assert len(imgs) == 3 and any(g.startswith("other/") for g in imgs)  # round-robin
    labels = {Path(g).stem for g in got if g.startswith("train/labels/")}
    assert labels == {Path(g).stem for g in imgs}  # labels of kept images only
    assert "data.yaml" in got and "huge.zip" not in got and n == len(got)
    listing = S.mendeley_listing("ds9", 1, get_json=fake, skip=r"(^|/)other$")
    assert not any(r.startswith("other/") for r, _, _ in listing)


def test_jpg_format_writes_jpegs_and_png_masks(tmp_path, monkeypatch) -> None:
    raw = tmp_path / "raw"
    make_raw(raw)
    install_stubs(monkeypatch)
    out = tmp_path / "out"
    B.build(cfg_for(raw, out, workers=1, image_format="jpg", synthetic_per_category=2))
    rows = [r for r in read_manifest(out) if r["path"]]  # synth bases have no file
    assert rows and all(r["path"].endswith(".jpg") for r in rows)
    assert all(r["mask"].endswith("_mask.png") for r in rows if r["mask"])
    assert all((out / r["path"]).is_file() for r in rows)
    assert any(r["category"].endswith("__phone") for r in rows)
    assert not list(out.rglob("*.png.tmp")) and not list(out.rglob("*.jpg.tmp"))
    assert B.IMAGE_EXT == ".jpg"
    B.build(cfg_for(raw, tmp_path / "png", workers=1, synthetic_per_category=0))
    assert B.IMAGE_EXT == ".png"


def test_phone_copies_are_cut_to_fit_the_disk(tmp_path, monkeypatch) -> None:
    raw = tmp_path / "raw"
    make_raw(raw)
    install_stubs(monkeypatch)
    real = B.shutil.disk_usage
    # every image "weighs" 1000 bytes; the disk has room for 3.5 more above the 1 GiB reserve
    monkeypatch.setattr(B, "_avg_image_bytes", lambda cfg, recs, sample=200: 1000.0)
    monkeypatch.setattr(
        B.shutil, "disk_usage", lambda p: real(p)._replace(free=(1 << 30) + int(1150 * 3.5))
    )
    out = tmp_path / "out"
    stats = B.build(cfg_for(raw, out, workers=1, phone_copies=2, min_free_gb=1.0))
    ph = stats["phone"]
    assert "disk_cut" in ph and "phone category dropped" in ph["disk_cut"]
    assert ph["train_copies"] == 3
    rows = read_manifest(out)
    assert sum("_ph" in Path(r["path"]).stem for r in rows) == 3
    assert not any(r["category"].endswith("__phone") for r in rows)


def test_changed_zip_is_kept_only_when_allowed_and_html_is_retried(tmp_path, monkeypatch):
    import zipfile

    z = tmp_path / "data.zip"
    with zipfile.ZipFile(z, "w") as f:
        f.writestr("good/a.png", b"x")
    pin = "0" * 64
    monkeypatch.delenv(S.ACCEPT_CHANGED_ENV, raising=False)
    with pytest.raises(S.DownloadError, match=r"sha256 mismatch .*\(\d+ bytes, zip\)"):
        S.fetch(z.as_uri(), tmp_path / "dl" / "a.zip", pin)
    assert not (tmp_path / "dl" / "a.zip").exists()

    monkeypatch.setenv(S.ACCEPT_CHANGED_ENV, "1")
    assert S.fetch(z.as_uri(), tmp_path / "dl" / "a.zip", pin).is_file()

    page = tmp_path / "page.zip"  # a sign-in page served under the file's name
    page.write_bytes(b"<!DOCTYPE html><html><body>Sign in</body></html>")
    assert S.payload_kind(page) == "html"
    with pytest.raises(S.DownloadError, match="html"):
        S.fetch(page.as_uri(), tmp_path / "dl" / "p.zip", pin, retry_wait=0)
    assert not (tmp_path / "dl" / "p.zip").exists()


def test_html_in_place_of_a_file_is_retried_over_http(tmp_path, monkeypatch):
    calls = []

    class Resp:
        headers: dict = {}

        def __init__(self, body):
            self.body = [body, b""]

        def read(self, n):
            return self.body.pop(0)

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    import hashlib

    good = b"PK-not-really-but-pinned"
    pin = hashlib.sha256(good).hexdigest()

    def fake_open(req, timeout):
        calls.append(1)
        return Resp(b"<html>busy</html>" if len(calls) == 1 else good)

    monkeypatch.setattr(S.urllib.request, "urlopen", fake_open)
    monkeypatch.setattr(S.time, "sleep", lambda s: None)
    out = S.fetch("https://example.org/f.zip", tmp_path / "f.zip", pin)
    assert out.read_bytes() == good and len(calls) == 2


def test_mendeley_download_survives_a_few_bad_files_and_skips_empty_ones(tmp_path) -> None:
    files = tmp_path / "remote"
    files.mkdir()
    names = [f"img{i}.png" for i in range(60)]
    for i, name in enumerate(names):
        (files / name).write_bytes(_png_bytes(i % 7 + 1))
    (files / "img0.txt").write_bytes(b"0 0.5 0.5 0.1 0.1\n")
    (files / "err.png").write_bytes(b'{"error":"expired"}')  # what arrives for a bad file

    def entry(name: str, served: str | None = None, sha: str | None = None) -> dict:
        p = files / (served or name)
        return {
            "filename": name,
            "content_details": {
                "download_url": p.as_uri(),
                "sha256_hash": sha or S.sha256_file(files / name if not served else p),
            },
        }

    listed = [entry(n) for n in names[1:]] + [entry("img0.txt")]
    # img0.png: the server sends a short error body instead of the photo
    listed.append(entry("img0.png", served="err.png", sha=S.sha256_file(files / "img0.png")))
    listed.append(entry("empty.txt", served="missing.txt", sha=S.EMPTY_SHA256))
    api = {"folders/1": [], "files?folder_id=root&version=1": listed}
    logs: list[str] = []
    n = S.download_mendeley(
        "ds", 1, tmp_path / "dl", log=logs.append, get_json=lambda u: api[u.split("/ds/", 1)[1]]
    )
    dl = tmp_path / "dl"
    assert (dl / "empty.txt").read_bytes() == b""  # empty files are written, not fetched
    assert not (dl / "img0.png").exists() and not (dl / "img0.txt").exists()  # pair dropped
    assert (dl / "img1.png").is_file() and n == 60  # 59 photos + empty.txt, img0.txt dropped
    assert any("expired" in line for line in logs)  # the server's words reach the log

    # most files bad: the source is skipped with what the server said
    bad = [entry(n, served="err.png", sha=S.sha256_file(files / n)) for n in names]
    api["files?folder_id=root&version=1"] = bad
    with pytest.raises(S.DownloadError, match="files failed"):
        S.download_mendeley(
            "ds", 1, tmp_path / "dl2", log=logs.append,
            get_json=lambda u: api[u.split("/ds/", 1)[1]],
        )  # fmt: skip
