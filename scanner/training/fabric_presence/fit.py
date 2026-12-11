"""Split the in-the-wild pool by group, fit the gate on train, pick the cutoff on val, score test once.

python training/fabric_presence/fit.py split     cluster each wild source, assign whole clusters to train/val/test
python training/fabric_presence/fit.py explore   grid on train, report val (writes nothing)
python training/fabric_presence/fit.py fit       grid on train, pick on val, write services/vision/fabric_presence.npz
python training/fabric_presence/fit.py test      score the frozen gate on test (do this once)
"""

import csv
import hashlib
import io
import json
import random
import sys
from collections import Counter
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import normalize

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import BACKBONE, GATE, ROOT
from embed import load

from services.vision.fabric_presence import backbone_fingerprint

SOURCES = ["seed", "coco-train", "textile", "wild-split"]
TARGET = 0.97  # per-source recall protected on validation when choosing the cutoff
MIN_VAL = 40  # positive sources with fewer validation photos cannot carry a 98% quantile; they are reported, not protected
NEAR_DUP = 0.90  # cosine on the DINOv2 vector: images this close share a group
SHARE = (0.6, 0.2)  # train, val; the rest is test
SEED = 5


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def feature(key):
    return np.load(ROOT / "features" / f"{key}.npy", allow_pickle=False)


def split_wild():
    rows = [r for r in load("wild") if (ROOT / "features" / f"{digest(r[0])}.npy").exists()]
    by = {}
    for r in rows:
        by.setdefault(r[2], []).append(r)
    rng = random.Random(SEED)
    out = []
    for src, items in sorted(by.items()):
        x = normalize(np.stack([feature(digest(r[0])) for r in items]))
        parent = list(range(len(items)))

        def find(i):
            while parent[i] != i:
                parent[i] = parent[parent[i]]
                i = parent[i]
            return i

        sim = x @ x.T
        for i, j in zip(*np.where(np.triu(sim >= NEAR_DUP, 1))):
            parent[find(i)] = find(j)
        if src == "factory-video":  # frames of one clip are one group
            first = {}
            for i, r in enumerate(items):
                clip = Path(r[0]).stem.rsplit("-", 1)[0]
                parent[find(i)] = find(first.setdefault(clip, i))
        clusters = {}
        for i in range(len(items)):
            clusters.setdefault(find(i), []).append(i)
        order = sorted(clusters.values(), key=lambda c: c[0])
        total = len(items)
        for _ in range(500):  # reshuffle until every split holds at least 12% of the source
            rng.shuffle(order)
            seen, parts = 0, Counter()
            for members in order:
                part = (
                    "train"
                    if seen < SHARE[0] * total
                    else "val"
                    if seen < (SHARE[0] + SHARE[1]) * total
                    else "test"
                )
                parts[part] += len(members)
                seen += len(members)
            if min(parts[k] for k in ("train", "val", "test")) >= 0.12 * total:
                break
        seen = 0
        for members in order:
            split = (
                "train"
                if seen < SHARE[0] * total
                else "val"
                if seen < (SHARE[0] + SHARE[1]) * total
                else "test"
            )
            seen += len(members)
            for i in members:
                path, _, source, _, label = items[i]
                out.append([path, f"{src}-{members[0]}", source, split, label])
        print(
            src,
            len(items),
            "images",
            len(clusters),
            "groups",
            Counter(r[3] for r in out if r[2] == src),
            flush=True,
        )
    (ROOT / "wild-split-selected.json").write_text(json.dumps(out))


def manifest(splits):
    seen_groups, seen_hashes, data = {}, {}, []
    for name in SOURCES:
        for path, group, source, split, label in json.loads(
            (ROOT / f"{name}-selected.json").read_text()
        ):
            key = digest(path)
            if group in seen_groups:
                assert seen_groups[group] == split, (group, split)
            seen_groups[group] = split
            if key in seen_hashes:
                if seen_hashes[key] != split:
                    print(
                        f"exact duplicate excluded {path}: {seen_hashes[key]} / {split}",
                        file=sys.stderr,
                    )
                continue
            seen_hashes[key] = split
            if split in splits and (ROOT / "features" / f"{key}.npy").exists():
                data.append(
                    dict(
                        path=path, group=group, source=source, split=split, label=label, sha256=key
                    )
                )
    return data


def x_y(rows):
    x = np.stack([feature(r["sha256"]) for r in rows])
    return normalize(x).astype(np.float64), np.array([r["label"] for r in rows])


def describe(rows, scores, cutoff):
    counts = {}
    for row, score in zip(rows, scores, strict=True):
        pred = score >= cutoff
        i = 0 if row["label"] and pred else 1 if row["label"] else 2 if pred else 3
        for tag in ("all", row["source"]):
            counts.setdefault(tag, [0] * 4)[i] += 1
    tp, fn, fp, tn = counts["all"]
    return {
        "threshold": float(cutoff),
        "macro_f1": 0.5 * (2 * tp / (2 * tp + fp + fn) + 2 * tn / (2 * tn + fp + fn)),
        "accuracy": (tp + tn) / (tp + fn + fp + tn),
        "recall": {s: c[0] / (c[0] + c[1]) for s, c in counts.items() if c[0] + c[1]},
        "rejection": tn / (tn + fp),
        "rejection_by_source": {
            s: c[3] / (c[2] + c[3]) for s, c in counts.items() if c[2] + c[3] and s != "all"
        },
        "counts_tp_fn_fp_tn": counts,
    }


def cutoff(rows, scores):
    upper = min(
        sorted(s for r, s in zip(rows, scores, strict=True) if r["source"] == src and r["label"])[
            int(n * (1 - TARGET) + 1e-9)
        ]
        for src, n in Counter(r["source"] for r in rows if r["label"]).items()
        if n >= MIN_VAL
    )
    below = [s for r, s in zip(rows, scores, strict=True) if not r["label"] and s < upper]
    if not below:
        return float(np.nextafter(upper, -np.inf)), 0.0
    return float((max(below) + upper) / 2), float(upper - max(below))


def curve(rows, scores, chosen):
    return [describe(rows, scores, t) for t in sorted(set(scores) | {chosen})]


def grid(train, val):
    x, y = x_y(train)
    vx, _ = x_y(val)
    pos_n = Counter(r["source"] for r in train if r["label"])
    neg_n = Counter(r["source"] for r in train if not r["label"])
    results = []
    for c in (0.1, 1.0, 10.0, 100.0):
        for exponent in (0.5, 1.0):
            # Every positive source and every negative source gets equal total weight to the power of `exponent`.
            sw = np.array(
                [(pos_n if r["label"] else neg_n)[r["source"]] ** -exponent for r in train]
            )
            for side in (0, 1):
                sw[y == side] /= sw[y == side].sum()
            sw *= len(y) / 2
            model = LogisticRegression(C=c, max_iter=800, tol=1e-6).fit(x, y, sample_weight=sw)
            weights, bias = model.coef_[0].astype(np.float32), model.intercept_[0]
            scores = vx @ weights + bias
            threshold, gap = cutoff(val, scores)
            card = describe(val, scores, threshold)
            pick = (
                card["rejection"],
                min(card["rejection_by_source"].values()),
                gap / np.linalg.norm(weights),
            )
            results.append((pick, c, exponent, weights, bias, scores, card))
            print(c, exponent, [round(float(v), 4) for v in pick], round(threshold, 3), flush=True)
    return max(results, key=lambda r: r[0])


def train(write):
    train_rows, val_rows = manifest({"train"}), manifest({"val"})
    print(
        "train",
        Counter(r["source"] for r in train_rows),
        "\nval",
        Counter(r["source"] for r in val_rows),
        flush=True,
    )
    pick, c, exponent, weights, bias, scores, card = grid(train_rows, val_rows)
    print("selected C", c, "exponent", exponent, json.dumps(card), flush=True)
    if not write:
        return
    stream = io.StringIO(newline="")
    out = csv.DictWriter(
        stream, fieldnames=["sha256", "group", "source", "label"], extrasaction="ignore"
    )
    out.writeheader()
    out.writerows(sorted(train_rows, key=lambda r: r["sha256"]))
    data = stream.getvalue().encode()
    (ROOT / "training-manifest.csv").write_bytes(data)
    np.savez_compressed(
        GATE,
        weights=weights,
        bias=bias,
        threshold=card["threshold"],
        backbone_sha256=backbone_fingerprint(BACKBONE),
        training_manifest_sha256=hashlib.sha256(data).hexdigest(),
    )
    (ROOT / "validation-summary.json").write_text(json.dumps(card, indent=2))
    (ROOT / "validation-curve.json").write_text(
        json.dumps(curve(val_rows, scores, card["threshold"]))
    )
    store(val_rows, scores, card["threshold"], "validation")


def store(rows, scores, threshold, name):
    scored = [
        {**r, "logit": float(s), "kept": bool(s >= threshold)}
        for r, s in zip(rows, scores, strict=True)
    ]
    (ROOT / f"{name}-scores.json").write_text(json.dumps(scored, indent=2))
    (ROOT / f"{name}-misses.json").write_text(
        json.dumps([r for r in scored if r["label"] != r["kept"]], indent=2)
    )


def test():
    rows = manifest({"test"})
    print("test", Counter(r["source"] for r in rows), flush=True)
    x, _ = x_y(rows)
    with np.load(GATE, allow_pickle=False) as saved:
        scores = x @ saved["weights"] + saved["bias"].item()
        threshold = saved["threshold"].item()
    card = describe(rows, scores, threshold)
    print(json.dumps(card, indent=2), flush=True)
    (ROOT / "test-summary.json").write_text(json.dumps(card, indent=2))
    (ROOT / "test-curve.json").write_text(json.dumps(curve(rows, scores, threshold)))
    store(rows, scores, threshold, "test")


if __name__ == "__main__":
    {
        "split": split_wild,
        "explore": lambda: train(False),
        "fit": lambda: train(True),
        "test": test,
    }[sys.argv[1]]()
