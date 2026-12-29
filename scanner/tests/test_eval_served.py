"""The served-head check that calibrates answer sets (training/pk_fabric/eval_served.py)."""

import numpy as np

from training.pk_fabric.eval_served import pick_test_photos, report, view_metrics
from training.pk_fabric.train import split_of

CLASSES = ["cambric", "chiffon", "georgette", "lawn"]


def test_only_test_products_of_known_types_capped_per_product():
    rows = [{"store": "s", "product_id": str(i), "fabric": f, "path": f"{i}_{j}.jpg"}
            for i in range(300) for j in range(5) for f in ["lawn"]]  # fmt: skip
    rows += [{"store": "s", "product_id": "x", "fabric": "wool", "path": "w.jpg"}]
    got = pick_test_photos(rows, set(CLASSES), 1000, 3)
    assert got and all(split_of("s", r["product_id"]) == "test" for r in got)
    assert max(sum(r["key"] == k for r in got) for k in {r["key"] for r in got}) == 3
    assert len(pick_test_photos(rows, set(CLASSES), 10, 3)) == 10


def test_view_metrics_scores_families_and_checks_coverage_on_unseen_products():
    rng = np.random.default_rng(0)
    n = 3000
    y = rng.integers(0, 4, n)
    logits = rng.normal(size=(n, 4))
    logits[np.arange(n), y] += 1.5
    p = np.exp(logits) / np.exp(logits).sum(1, keepdims=True)
    keys = [f"s:{i // 2}" for i in range(n)]
    m = view_metrics(p, y, keys, CLASSES)
    assert m["photos"] == n and m["products"] == n // 2
    assert m["family_top1_photo"] >= m["type_top1_photo"]  # chiffon/georgette, lawn/cambric
    c = m["conformal"]
    assert c["calib_photos"] + c["eval_photos"] == n
    assert c["coverage"] >= 0.87 and c["mean_set_size"] >= 1
    assert set(c["per_type"]) == set(CLASSES)
    lv = m["levels"]
    assert set(lv) == {"0.9", "0.8", "0.7", "0.5"}
    assert lv["0.5"]["type"]["mean_set_size"] <= lv["0.9"]["type"]["mean_set_size"]
    assert lv["0.9"]["family"]["coverage"] >= 0.85
    head = {"name": "h", "digest": "d", "classes": CLASSES}
    cal = {"d": {"crops4": c["cut_off"]}}
    md = report({"run_id": "r", "head": head, "views": {"crops4": m}, "calibration": cal})
    assert "crops4" in md and "fabric_sets.CALIBRATION" in md
