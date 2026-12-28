"""The fabric-type answer (services/vision/fabric_type.py): the retrained head loads from its own
folder (TEXPILOT_FABRIC_TYPE_HEAD), falls back to local_fabric when absent, and a declined
answer reaches the API as not sure (answered false, label null), never as a forced guess."""

import json

import numpy as np
import pytest

from services.vision import fabric_type
from services.vision.custom import CustomHead
from services.vision.predictor import HeadOutput, VisionOutput

ENC = "vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1"
PK = ("cambric", "khaddar", "lawn")


def _head(name, classes, encoder=ENC, threshold=0.6, d=8):
    rng = np.random.default_rng(len(name))
    w = rng.normal(size=(len(classes), d)).astype(np.float32)
    return CustomHead(name, tuple(classes), w, np.zeros(len(classes), np.float32), threshold,
                      encoder)  # fmt: skip


def _release(tmp_path, encoder=ENC):
    """The layout `make pk-fabric` unpacks: models/pk-fabric-v1/local_fabric_pk/head.*"""
    folder = tmp_path / "pk-fabric-v1"
    _head("local_fabric_pk", PK, encoder).save(folder)
    (folder / "report.md").write_text("# report\n")
    return folder


def test_the_release_layout_and_the_artifact_layout_both_load(tmp_path):
    (h,) = fabric_type.load(_release(tmp_path), ENC)
    assert h.name == "local_fabric_pk" and h.classes == PK
    art = tmp_path / "artifact"
    _head("local_fabric_pk", PK).save(art / "model")
    assert [h.name for h in fabric_type.load(art, ENC)] == ["local_fabric_pk"]
    assert [h.name for h in fabric_type.load(art / "model" / "local_fabric_pk", ENC)] == [
        "local_fabric_pk"
    ]


def test_a_head_taught_on_another_encoder_does_not_load(tmp_path):
    assert fabric_type.load(_release(tmp_path, encoder="vit_base_patch16_siglip_384"), ENC) == []
    assert fabric_type.load(tmp_path / "missing", ENC) == []


def test_check_reads_the_folder_without_torch(tmp_path, capsys):
    folder = _release(tmp_path)
    assert fabric_type.check(folder) == []
    assert "3 classes" in capsys.readouterr().out
    bundle = tmp_path / "scanner-v8"
    (bundle / "head_a").mkdir(parents=True)
    (bundle / "bundle.json").write_text(json.dumps({"structure_model": {"dir": "head_a"}}))
    (bundle / "head_a/head.json").write_text(json.dumps({"timm_name": "x", "encoder_id": ENC}))
    assert fabric_type.check(folder, bundle) == []
    (bundle / "head_a/head.json").write_text(json.dumps({"timm_name": "other"}))
    assert "would not load" in fabric_type.check(folder, bundle)[0]
    assert fabric_type.main(["--check", str(tmp_path / "empty")]) == 1


class _Heads:
    """LinearHeads with only what _load_fabric_type touches."""

    def __init__(self, custom):
        from services.vision.heads import LinearHeads

        self.lh = LinearHeads.__new__(LinearHeads)
        self.lh.custom = list(custom)


def test_the_folder_is_chosen_by_the_variable_and_old_head_is_the_fallback(tmp_path, monkeypatch):
    old = _head("local_fabric", [f"c{i}" for i in range(17)])
    h = _Heads([old])
    monkeypatch.delenv(fabric_type.ENV, raising=False)
    h.lh._load_fabric_type(ENC)
    assert h.lh.fabric_type == "local_fabric" and h.lh.fabric_type_source is None

    monkeypatch.setenv(fabric_type.ENV, str(tmp_path / "pk-fabric-v1"))  # not fetched yet
    h = _Heads([old])
    h.lh._load_fabric_type(ENC)
    assert h.lh.fabric_type == "local_fabric"

    folder = _release(tmp_path)
    h = _Heads([old])
    h.lh._load_fabric_type(ENC)
    assert h.lh.fabric_type == "local_fabric_pk" and h.lh.fabric_type_source == folder
    assert [x.name for x in h.lh.custom] == ["local_fabric", "local_fabric_pk"]

    h = _Heads([old])
    h.lh._load_fabric_type("some-other-encoder")  # the folder's head can't read these features
    assert h.lh.fabric_type == "local_fabric"


def test_no_fabric_type_head_at_all(monkeypatch):
    monkeypatch.delenv(fabric_type.ENV, raising=False)
    h = _Heads([_head("wash", ["rinse", "stone"])])
    h.lh._load_fabric_type(ENC)
    assert h.lh.fabric_type is None


def _scan(vision):
    from services.api.pipeline import run_scan

    class Predictor:
        def predict(self, _):
            return vision

    return run_scan(Predictor(), b"x")


def test_a_declined_fabric_type_is_reported_as_not_sure():
    near = [("lawn", 0.41), ("cambric", 0.33), ("khaddar", 0.26)]
    vision = VisionOutput(
        None,
        None,
        None,
        custom={"local_fabric_pk": None},
        candidates={"local_fabric_pk": near},
        fabric_type_head="local_fabric_pk",
    )
    r = _scan(vision)
    assert r.fabric_type.model_dump() == {
        "head": "local_fabric_pk", "answered": False, "label": None, "confidence": None,
        "candidates": near, "note": None, "family": None, "answer_set": [], "set_coverage": None,
    }  # fmt: skip
    assert r.custom == {"local_fabric_pk": None}  # the taught-head view is unchanged


def test_an_answered_fabric_type_gives_its_label():
    out = HeadOutput("khaddar", 0.93, [("khaddar", 0.93), ("karandi", 0.05)])
    vision = VisionOutput(None, None, None, custom={"local_fabric_pk": out},
                          fabric_type_head="local_fabric_pk")  # fmt: skip
    ft = _scan(vision).fabric_type
    assert (ft.answered, ft.label, ft.confidence) == (True, "khaddar", 0.93)


@pytest.mark.parametrize("head", [None, "local_fabric_pk"])
def test_no_field_without_a_fabric_type_head_that_ran(head):
    vision = VisionOutput(None, None, None, custom={"wash": None}, fabric_type_head=head)
    assert _scan(vision).fabric_type is None


def test_the_scan_api_sends_the_not_sure_answer():
    from fastapi.testclient import TestClient

    from services.api import main

    vision = VisionOutput(None, None, None, custom={"local_fabric_pk": None},
                          fabric_type_head="local_fabric_pk")  # fmt: skip

    class Predictor:
        def predict(self, image_bytes):
            return vision

    saved = dict(main._state)
    try:
        main._state["predictor"] = Predictor()
        jpeg = b"\xff\xd8\xff\xe0 stub never decodes this"
        r = TestClient(main.app).post(
            "/api/v1/scan", files={"surface_image": ("g.jpg", jpeg, "image/jpeg")}
        )
    finally:
        main._state.clear()
        main._state.update(saved)
    assert r.status_code == 200
    assert r.json()["fabric_type"] == {
        "head": "local_fabric_pk", "answered": False, "label": None, "confidence": None,
        "candidates": [], "note": None, "family": None, "answer_set": [], "set_coverage": None,
    }  # fmt: skip
