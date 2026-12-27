"""A confident t-shirt is knitted: the fabric answers follow (services/vision/predictor.py).

From the first scan after the 27 Dec deploy: garment type t_shirt 0.93, yet the fabric-type head
said denim 0.82 and the structure head lawn 0.89.
"""

from services.vision.predictor import (
    HeadOutput,
    VisionOutput,
    fabric_type_answer,
    structure_answer,
)


def _h(label, conf, topk):
    return HeadOutput(label, conf, topk)


def _scan(garment=("t_shirt", 0.93), fabric=None, structure=None):
    custom = {"local_fabric_pk": fabric}
    if garment:
        custom["garment_type"] = _h(garment[0], garment[1], [garment])
    return VisionOutput(structure, None, None, custom=custom, fabric_type_head="local_fabric_pk")


DENIM = _h("denim", 0.82, [("denim", 0.82), ("jersey", 0.06), ("dobby", 0.05)])
LAWN = _h("lawn", 0.89, [("lawn", 0.89), ("serge", 0.04), ("knit", 0.01)])


def test_the_deploy_scan_now_reads_jersey_and_knit():
    s = _scan(fabric=DENIM, structure=LAWN)
    ft, st = fabric_type_answer(s), structure_answer(s)
    assert ft["answered"] and ft["label"] == "jersey" and "denim" in ft["note"]
    assert st["label"] == "knit" and not st["unknown"] and "lawn" in st["note"]


def test_no_knit_candidate_means_not_sure():
    s = _scan(fabric=_h("denim", 0.9, [("denim", 0.9), ("dobby", 0.05)]))
    ft = fabric_type_answer(s)
    assert not ft["answered"] and ft["label"] is None and "not sure" in ft["note"]


def test_an_unsure_garment_changes_nothing():
    s = _scan(garment=("t_shirt", 0.6), fabric=DENIM, structure=LAWN)
    assert fabric_type_answer(s)["label"] == "denim" and "note" not in fabric_type_answer(s)
    assert structure_answer(s)["label"] == "lawn"


def test_other_garments_and_knit_answers_are_left_alone():
    assert fabric_type_answer(_scan(garment=("trousers", 0.95), fabric=DENIM))["label"] == "denim"
    assert fabric_type_answer(_scan(garment=("shirt", 0.95), fabric=DENIM))["label"] == "denim"
    jersey = _h("jersey", 0.7, [("jersey", 0.7)])
    assert fabric_type_answer(_scan(fabric=jersey))["label"] == "jersey"
    knit = _h("knit", 0.8, [("knit", 0.8)])
    assert "note" not in structure_answer(_scan(structure=knit))


def test_jeans_are_denim_and_a_hoodie_is_fleece():
    lawn = _h("lawn", 0.6, [("lawn", 0.6), ("denim", 0.2), ("fleece", 0.1)])
    ft = fabric_type_answer(_scan(garment=("jeans", 0.9), fabric=lawn))
    assert ft["label"] == "denim" and "made of denim" in ft["note"]
    assert structure_answer(_scan(garment=("jeans", 0.9), structure=LAWN))["label"] == "lawn"
    ft = fabric_type_answer(_scan(garment=("hoodie", 0.9), fabric=lawn))
    assert ft["label"] == "fleece" and "knitted" in ft["note"]
    assert structure_answer(_scan(garment=("hoodie", 0.9), structure=LAWN))["label"] == "knit"
