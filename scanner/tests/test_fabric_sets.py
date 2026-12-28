"""Fabric family first and conformal answer sets (services/vision/fabric_sets.py)."""

import numpy as np
import pytest

import services.vision.fabric_sets as fs
from services.api.schemas import FabricTypeAnswer
from services.vision.predictor import HeadOutput, VisionOutput, fabric_type_answer

CLASSES = ("cambric", "chiffon", "cotton", "denim", "georgette", "jersey", "lawn", "net")


def _probs(**p):
    v = np.array([p.get(c, 0.0) for c in CLASSES])
    rest = 1.0 - v.sum()
    return v + rest / len(CLASSES)


def _scan(probs, answered=True, view="crops4", digest="abcd1234", garment=None):
    i = int(np.argmax(probs))
    order = np.argsort(-probs)
    h = HeadOutput(CLASSES[i], float(probs[i]), [(CLASSES[j], float(probs[j])) for j in order[:5]])
    custom = {"local_fabric_pk": h if answered else None}
    if garment:
        custom["garment_type"] = HeadOutput(garment[0], garment[1], [garment])
    cands = (
        {} if answered else {"local_fabric_pk": [(CLASSES[j], float(probs[j])) for j in order[:3]]}
    )
    ft = {"probs": probs, "classes": CLASSES, "digest": digest, "view": view}
    return VisionOutput(None, None, None, candidates=cands, custom=custom,
                        fabric_type_head="local_fabric_pk", fabric_type_probs=ft)  # fmt: skip


@pytest.fixture
def calibrated(monkeypatch):
    monkeypatch.setattr(fs, "CALIBRATION", {"abcd1234": {"crops4": 0.8}})


def test_families_cover_look_alikes_and_singles_stand_alone():
    assert fs.family_of("georgette") == "sheer" and fs.family_of("lawn") == "light cotton"
    assert fs.family_of("denim") == "denim"


def test_family_sums_its_types_so_an_unsure_type_can_be_a_sure_family():
    p = _probs(chiffon=0.35, georgette=0.3, net=0.2)
    ans = fabric_type_answer(_scan(p, answered=False))
    assert not ans["answered"]
    assert ans["family"]["label"] == "sheer" and ans["family"]["confidence"] > 0.85
    assert set(ans["family"]["types"]) == {"chiffon", "georgette", "net"}
    FabricTypeAnswer(**ans)  # the API accepts it


def test_no_calibration_no_set(monkeypatch):
    monkeypatch.setattr(fs, "CALIBRATION", {})
    ans = fabric_type_answer(_scan(_probs(lawn=0.5, cambric=0.3)))
    assert "answer_set" not in ans and "set_coverage" not in ans
    assert FabricTypeAnswer(**ans).answer_set == []


def test_calibrated_set_keeps_types_over_the_cut_off(calibrated):
    ans = fabric_type_answer(_scan(_probs(lawn=0.5, cambric=0.3)))
    assert ans["answer_set"] == ["lawn", "cambric"] and ans["set_coverage"] == 0.9


def test_a_set_is_only_for_the_head_and_view_it_was_calibrated_on(calibrated):
    assert "answer_set" not in fabric_type_answer(_scan(_probs(lawn=0.6), view="crops2"))
    assert "answer_set" not in fabric_type_answer(_scan(_probs(lawn=0.6), digest="other"))


def test_a_set_is_never_empty():
    assert fs.answer_set(np.array([0.4, 0.35, 0.25]), ["a", "b", "c"], 0.1) == ["a"]


def test_cut_off_is_the_conformal_quantile():
    s = np.linspace(0, 1, 101)[1:]  # 100 scores 0.01 .. 1.0
    assert fs.calibration_q(s, 0.9) == pytest.approx(0.91)  # ceil(101 * 0.9) = 91st
    assert fs.calibration_q(np.array([0.2]), 0.9) == 1.0  # too few to promise anything


def test_conformal_sets_reach_their_coverage_on_new_draws():
    rng = np.random.default_rng(0)
    n, k = 4000, 6
    logits = rng.normal(size=(n, k)) * 2
    p = np.exp(logits) / np.exp(logits).sum(1, keepdims=True)
    y = np.array([rng.choice(k, p=row) for row in p])  # labels drawn from the probabilities
    cal, test = slice(0, 2000), slice(2000, None)
    q = fs.calibration_q(1 - p[cal][np.arange(2000), y[cal]])
    cover = [y[test][i] in [j for j in range(k) if p[test][i, j] >= 1 - q] or
             p[test][i].argmax() == y[test][i] for i in range(2000)]  # fmt: skip
    assert np.mean(cover) >= 0.88


def test_a_confident_t_shirt_sets_the_family_and_drops_the_set(calibrated):
    p = _probs(denim=0.7, jersey=0.1)
    ans = fabric_type_answer(_scan(p, garment=("t_shirt", 0.93)))
    assert ans["label"] == "jersey" and ans["family"]["label"] == "knit"
    assert "answer_set" not in ans
