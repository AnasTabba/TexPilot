"""The Pakistani shop fabric-type collector: labels, crop windows and the head's bookkeeping."""

from __future__ import annotations

import numpy as np
import pytest

from training.pk_fabric import stores
from training.pk_fabric.crops import crop_photo, garment_mask, has_texture, windows
from training.pk_fabric.labels import fabrics_in, label, piece


def lab(title: str, body: str) -> dict | None:
    return label({"title": title, "body_html": body})


def test_shirt_fabric_wins_over_dupatta_and_trouser():
    body = "Shirt: Printed Lawn 3m<br>Dupatta: Chiffon 2.5m<br>Trouser: Dyed Cambric"
    got = lab("Lawn 3pc", body)
    assert got == {"fabric": "lawn", "uniform": False, "source": "shirt", "piece": "top"}


def test_one_line_listing_splits_at_each_piece():
    body = "Unstitched 3-Piece Suit Shirt: Digital Printed Lurex Khaddar 1.75M Dupatta: Digital "
    body += "Printed Lurex Khaddar 2.5M Trouser: Dyed"
    assert lab("Virelia - 3 Pc", body)["fabric"] == "khaddar"
    assert lab("Virelia - 3 Pc", body)["uniform"] is True


def test_title_then_single_description_fabric():
    assert lab("Printed Karandi Suit", "Embroidered neckline")["source"] == "title"
    got = lab("Embroidered Pants - PW25-174", "Straight pants. Fabric: Cambric. Colour: white")
    assert got["fabric"] == "cambric" and got["piece"] == "bottom"


def test_unclear_listings_are_dropped():
    assert lab("Pink Clover Slipper", "Faux leather slides with PU lining") is None
    assert lab("Kurta", "Cotton silk kurta") is None  # a blend name is not one class
    assert lab("2 Piece", "Shirt: Lawn. Kameez front: Linen") is None  # a tie between two


def test_longest_name_first():
    assert fabrics_in("Raw silk shirt with cotton satin trousers") == ["silk", "satin"]
    assert fabrics_in("wash-and-wear") == ["wash_and_wear"]
    assert fabrics_in("cabinet internet") == []  # "net" only as a word


def test_piece_from_title():
    assert piece("3 Piece - Embroidered Suit") == "top"
    assert piece("Embroidered Trousers") == "bottom"
    assert piece("Printed Chiffon Dupatta") == "wrap"


def test_windows_stay_on_the_mask_and_apart():
    mask = np.zeros((600, 400), bool)
    mask[100:500, 50:350] = True
    got = windows(mask, 224, k=3)
    assert got, "a 400x300 shirt holds a 224 window"
    for y, x, cover in got:
        assert cover >= 0.95
        assert mask[y : y + 224, x : x + 224].mean() >= 0.95
    for i, (y1, x1, _) in enumerate(got):
        for y2, x2, _ in got[i + 1 :]:
            overlap = max(0, 224 - abs(y1 - y2)) * max(0, 224 - abs(x1 - x2))
            assert overlap <= 224 * 224 / 4
    assert windows(np.zeros((100, 100), bool), 224) == []


def test_garment_mask_follows_person_and_piece():
    seg = np.zeros((50, 50), int)
    seg[:5, :5] = 11  # a face: a person wears it
    seg[10:30] = 4  # upper clothes
    seg[30:50] = 6  # pants
    assert garment_mask(seg, False).sum() == 20 * 50
    assert garment_mask(seg, False, "bottom").sum() == 20 * 50
    assert garment_mask(seg, False, "wrap") is None
    flat = np.where(seg == 11, 0, seg)  # nobody: only listings of one fabric may use it
    assert garment_mask(flat, False) is None
    assert garment_mask(flat, True).sum() == 40 * 50


def test_texture_check_and_crop_photo():
    rng = np.random.default_rng(0)
    assert not has_texture(np.full((224, 224, 3), 255, np.uint8))
    weave = rng.integers(60, 200, (224, 224, 3)).astype(np.uint8)
    assert has_texture(weave)
    img = rng.integers(60, 200, (500, 500, 3)).astype(np.uint8)
    seg = np.full((500, 500), 4)
    seg[:40, :40] = 11  # a face big enough to count as a person
    crops = crop_photo(img, seg, False, "top", 224, 3)
    assert len(crops) == 3 and all(p.shape == (224, 224, 3) for p, _ in crops)


def test_store_lists_are_disjoint():
    used, deferred, skipped = set(stores.USABLE), set(stores.DEFERRED), set(stores.SKIPPED)
    assert not used & skipped and not used & deferred and not deferred & skipped


def test_collector_refuses_unchecked_shops(tmp_path):
    from training.pk_fabric import scrape

    with pytest.raises(SystemExit, match="unchecked"):
        scrape.main(["--stores", "example.com", "--out", str(tmp_path)])


def test_split_and_scores():
    from training.pk_fabric.train import by_product, macro_f1, split_of, threshold_for

    assert split_of("a.pk", "1") == split_of("a.pk", "1")
    shares = [split_of("a.pk", str(i)) for i in range(2000)]
    assert 0.65 < shares.count("train") / 2000 < 0.75
    y = np.array([0, 0, 1, 1])
    f1, per = macro_f1(y, np.array([0, 1, 1, 1]), 3)
    assert per[2] == 0.0 and f1 == pytest.approx((2 / 3 + 0.8) / 2)
    probs = np.array([[0.9, 0.1], [0.7, 0.3], [0.2, 0.8]])
    avg, keys = by_product(probs, ["p", "p", "q"])
    assert keys == ["p", "q"] and avg[0] == pytest.approx([0.8, 0.2])
    t = threshold_for(np.tile([[0.95, 0.05]], (20, 1)), np.zeros(20, int))
    assert t == 0.0


def test_folded_head_matches_standardised_regression():
    pytest.importorskip("sklearn")
    from training.pk_fabric.train import fit_head, softmax

    rng = np.random.default_rng(1)
    X = np.concatenate([rng.normal(0, 1, (60, 8)), rng.normal(3, 1, (60, 8))]) * 5 + 7
    y = np.array([0] * 60 + [1] * 60)
    keys = [f"p{i // 3}" for i in range(120)]
    W, b, C, f1 = fit_head(X, y, X, y, keys, 3)
    p = softmax(X @ W.T + b)
    assert (p.argmax(1) == y).mean() > 0.95 and f1 > 0.9
    assert p[:, 2].max() < 1e-6  # a class without training rows is never answered
