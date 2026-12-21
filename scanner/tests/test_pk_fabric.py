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
    W2, b2, C2, _ = fit_head(X, y, X[:10], y[:10], None, 3, C=C)  # the refit keeps C
    assert C2 == C and (softmax(X @ W2.T + b2).argmax(1) == y).mean() > 0.95


def test_rarest_fabric_goes_first():
    from collections import Counter

    from training.pk_fabric.scrape import by_rarity

    cands = [({"id": i}, {"fabric": f}) for i, f in enumerate("LLLLNNV")]
    have = Counter({"L": 100, "N": 5, "V": 0})
    order = []
    for _p, lab in by_rarity(cands, have):
        order.append(lab["fabric"])
        have[lab["fabric"]] += 5  # each product brings photos
    assert order[0] == "V" and order[1] == "N" and order.count("L") == 4
    assert order[-4:] == ["L"] * 4


def test_collector_builds_on_the_last_run(tmp_path, monkeypatch):
    import csv
    import io
    import json
    import tarfile

    PIL = pytest.importorskip("PIL.Image")
    from training.pk_fabric import scrape

    buf = io.BytesIO()
    PIL.new("RGB", (40, 30), "red").save(buf, "JPEG")
    jpg = buf.getvalue()

    def product(i, fabric):
        return {"id": i, "title": f"{fabric.title()} 3 piece suit", "handle": f"p{i}",
                "body_html": "", "product_type": "Unstitched",
                "images": [{"src": f"https://cdn.example/{i}.jpg"}]}  # fmt: skip

    catalogue = [product(1, "lawn"), product(2, "lawn"), product(3, "velvet")]

    class FakeHTTP:
        def __init__(self, gap):
            pass

        def get(self, url, key="", accept=""):
            if "products.json" in url:
                return json.dumps({"products": catalogue if "page=1" in url else []}).encode()
            return jpg

    monkeypatch.setattr(scrape, "Polite", FakeHTTP)
    store = next(iter(scrape.USABLE))
    prev = tmp_path / "prev"
    prev.mkdir()
    with open(prev / "manifest.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=scrape.FIELDS)
        w.writeheader()
        w.writerow({"path": f"{store}/img/1_0.jpg", "store": store, "product_id": 1,
                    "fabric": "lawn", "piece": "top", "uniform": 1})  # fmt: skip
    (prev / f"{store}.tar").write_bytes(b"")
    out = tmp_path / "out"
    scrape.main(["--stores", store, "--out", str(out), "--prev", str(prev), "--gap", "0", "--copy"])
    with open(out / "manifest.csv", newline="") as f:
        rows = list(csv.DictReader(f))
    assert [r["product_id"] for r in rows] == ["1", "3", "2"]  # kept, then velvet before lawn
    assert (out / f"{store}.tar").exists()  # carried over
    new_tar = [t for t in out.glob("*.tar") if "__" in t.name]
    assert len(new_tar) == 1
    with tarfile.open(new_tar[0]) as tar:
        assert len(tar.getnames()) >= 2
    totals = json.loads((out / "totals.json").read_text())
    assert totals["photos_new"] == 2 and totals["photos_carried_over"] == 1
    assert totals["self_contained"]
    out2 = tmp_path / "out2"  # the next run keeps no copy: it lists the photos, holds the new
    catalogue.append(product(4, "chiffon"))
    scrape.main(["--stores", store, "--out", str(out2), "--prev", str(prev), str(out)])
    with open(out2 / "manifest.csv", newline="") as f:
        assert [r["product_id"] for r in csv.DictReader(f)] == ["1", "3", "2", "4"]
    assert not (out2 / f"{store}.tar").exists()
    assert not json.loads((out2 / "totals.json").read_text())["self_contained"]


def test_each_collection_builds_on_the_chain_before_it(tmp_path):
    import json

    from training.pk_fabric.ci import SCRAPE_PAIR, SCRAPE_PREFIX, kernels_for

    a, b = SCRAPE_PAIR
    assert kernels_for("scrape", tmp_path) == (a, [])

    def run(name, **metrics):
        d = tmp_path / name
        d.mkdir()
        (d / "metrics.json").write_text(json.dumps(metrics))
        return d

    run("20261216-093320-scrape-full", photos=32109)  # older runs name no kernel
    run("20261220-175236-scrape-full", kernel=b, photos_total=86515, photos_carried_over=32109)
    assert kernels_for("scrape", tmp_path, "202612210000") == (f"{SCRAPE_PREFIX}-202612210000", [b])
    c = f"{SCRAPE_PREFIX}-202612210000"
    run("20261221-000000-scrape-full", kernel=c, photos_total=90000, self_contained=False)
    d2 = run("20261221-150000-scrape-full", kernel="k-d", photos_total=95000, self_contained=False)
    assert kernels_for("train", tmp_path) == ("anastabba/texpilot-pk-fabric-train", [b, c, "k-d"])
    (d2 / "ERROR.md").write_text("failed")  # a failed run is never built on
    assert kernels_for("train", tmp_path)[1] == [b, c]


def test_mixups_count_wrong_answers():
    from training.pk_fabric.train import confusion, top_mixups

    probs = np.eye(3)[[0, 1, 1, 2, 1]]
    m = confusion(probs, np.array([0, 0, 1, 2, 0]), 3)
    assert m.tolist() == [[1, 2, 0], [0, 1, 0], [0, 0, 1]]
    top = top_mixups(m, ["lawn", "cambric", "silk"])
    assert top == [{"true": "lawn", "predicted": "cambric", "count": 2, "share_of_true": 0.667}]


def test_cotton_is_the_fibre_and_old_rows_get_todays_labels():
    from training.pk_fabric.scrape import relabel

    p = {"title": "2 Piece Suit", "body_html": "Shirt: Cotton Cambric. Trouser: Cotton"}
    assert label(p)["fabric"] == "cambric"
    assert label({"title": "Pure Cotton Khaddar Suit", "body_html": ""})["fabric"] == "khaddar"
    assert label({"title": "Printed Cotton Shirt", "body_html": ""})["fabric"] == "cotton"
    rows = [
        {"product_id": "1", "fabric": "cotton"},
        {"product_id": "2", "fabric": "lawn"},
        {"product_id": "3", "fabric": "silk"},
    ]
    today = {"1": {"fabric": "cambric", "uniform": False, "source": "shirt", "piece": "top"},
             "2": None}  # fmt: skip
    kept, changes = relabel(rows, today)
    assert [(r["product_id"], r["fabric"]) for r in kept] == [("1", "cambric"), ("3", "silk")]
    assert changes == {"cotton -> cambric": 1, "lawn -> dropped": 1}


def test_cap_keeps_whole_products_and_rare_classes():
    from training.pk_fabric.train import cap_per_class

    rows = [{"fabric": "lawn", "store": "s", "product_id": str(i)} for i in range(50) for _ in "ab"]
    rows += [{"fabric": "net", "store": "s", "product_id": "n1"}]
    kept = cap_per_class(rows, 10)
    lawn = [r for r in kept if r["fabric"] == "lawn"]
    assert len(lawn) == 10 and len({r["product_id"] for r in lawn}) == 5
    assert any(r["fabric"] == "net" for r in kept)


def test_training_unpacks_only_the_kept_photos(tmp_path):
    import csv
    import io
    import json
    import tarfile

    from training.pk_fabric.scrape import FIELDS
    from training.pk_fabric.train import load_photos

    old, new = tmp_path / "a" / "pk_shops", tmp_path / "b" / "pk_shops"
    for d, ids in ((old, [1, 2]), (new, [3])):
        d.mkdir(parents=True)
        with tarfile.open(d / "s.tar", "w") as tar:
            for i in ids:
                info = tarfile.TarInfo(f"s/img/{i}_0.jpg")
                info.size = 3
                tar.addfile(info, io.BytesIO(b"jpg"))
    (new / "totals.json").write_text(json.dumps({"run_tag": "20261221-0000"}))
    for d, ids in ((old, [1, 2]), (new, [1, 2, 3])):
        with open(d / "manifest.csv", "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=FIELDS)
            w.writeheader()
            for i in ids:
                fab = "lawn" if i < 3 else "net"
                path = f"s/img/{i}_0.jpg"
                w.writerow({"path": path, "store": "s", "product_id": i, "fabric": fab})
    rows = load_photos([old, new], tmp_path / "work", 0, cap=1)
    assert sorted(r["fabric"] for r in rows) == ["lawn", "net"]
    assert len(list((tmp_path / "work" / "s" / "img").iterdir())) == 2


def test_finetune_weights_and_trainable_blocks():
    from types import SimpleNamespace

    from training.pk_fabric.finetune import class_weights, trainable_names

    w = class_weights(np.array([0] * 100 + [1] * 25), 3)
    assert w[2] == 0 and w[1] == pytest.approx(2 * w[0]) and w.sum() == pytest.approx(2)
    names = ["patch_embed.proj.weight"] + [f"blocks.{i}.attn.qkv.weight" for i in range(4)]
    names += ["norm.weight", "attn_pool.q", "head.weight"]
    model = SimpleNamespace(blocks=[0] * 4, named_parameters=lambda: [(n, None) for n in names])
    assert trainable_names(model, 2) == [
        "blocks.2.attn.qkv.weight", "blocks.3.attn.qkv.weight", "norm.weight", "attn_pool.q"
    ]  # fmt: skip
