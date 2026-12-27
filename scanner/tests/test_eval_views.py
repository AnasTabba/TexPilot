"""The scan-view check of the fabric-type run (training/pk_fabric/eval_views.py), with fakes."""

import numpy as np
from PIL import Image

import training.pk_fabric.train as train
from training.pk_fabric.eval_views import eval_views


def test_scan_views_scores_whole_photos_and_crops(tmp_path, monkeypatch):
    rng = np.random.default_rng(0)
    rows = []
    for i in range(6):
        p = f"p{i}.jpg"
        Image.fromarray(rng.integers(40, 220, (900, 700, 3), dtype=np.uint8)).save(tmp_path / p)
        rows.append({"path": p, "split": "test", "fabric": "lawn" if i % 2 else "khaddar",
                     "store": "s", "product_id": str(i // 2)})  # fmt: skip
    rows.append({"path": "x.jpg", "split": "train", "fabric": "lawn", "store": "s",
                 "product_id": "9"})  # fmt: skip
    monkeypatch.setattr(
        train, "features", lambda m, meta, paths, b: rng.normal(size=(len(paths), 4))
    )
    W, b = rng.normal(size=(2, 4)), np.zeros(2)
    out = eval_views(rows, tmp_path, ["khaddar", "lawn"], None, {}, W, b, 8, temp=tmp_path / "t")
    assert out["photos"] == 6 and out["scan_crops_total"] > 0
    assert out["whole"]["photo"]["n"] == 6 and out["whole"]["product"]["n"] == 3
    assert out["scan_crops"]["photo"]["n"] == 6
    assert 0.0 <= out["scan_crops"]["product"]["top1"] <= 1.0
    assert set(out["variants"]) == {"crops_2_product", "whole_and_crops_product"}
    assert set(out["per_class"]["crops"]) <= {"khaddar", "lawn"}
    assert isinstance(out["mixups"], list)
    assert "cpu_latency" not in out  # no model: nothing to time
