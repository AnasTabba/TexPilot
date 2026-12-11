import csv
import hashlib
import json
import random
import re
import subprocess
import sys
import zipfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3] / "data" / "fabric_presence"
BASE = ROOT.parent / "no_fabric_gate"
MAIN = Path(__import__("os").environ.get("FYP_SCANNER", "."))
COCO = "https://s3.amazonaws.com/images.cocodataset.org"
RNG_SEED = 341


def coco_train():
    data = json.loads((ROOT / "coco-train.json").read_text())
    captions = json.loads((ROOT / "coco-captions.json").read_text())
    textile = re.compile(
        r"\b(?:people|person|woman|man|women|men|boy|girl|child|kid|cloth(?:es|ing)?|fabric|shirt|jacket|curtain|carpet|rug|blanket|towel|bedding|pillow|cushion|napkin|tablecloth|upholster\w*|sofa|couch|scarf|shoes|garment|dress|pants|skirt|backpack|handbag|purse|luggage|stuffed|teddy|apron)\b",
        re.I,
    )
    forbidden = {c["image_id"] for c in captions["annotations"] if textile.search(c["caption"])}
    images = {x["id"]: x for x in data["images"] if min(x["width"], x["height"]) >= 224}
    names = {x["id"]: x["name"] for x in data["categories"]}
    cats = defaultdict(set)
    for x in data["annotations"]:
        if x["image_id"] in images:
            cats[x["image_id"]].add(names[x["category_id"]])
    exclude = {
        "person",
        "tie",
        "backpack",
        "handbag",
        "suitcase",
        "umbrella",
        "couch",
        "bed",
        "teddy bear",
    }
    buckets = {
        "cup_plate": (350, {"cup", "wine glass", "bowl", "fork", "knife", "spoon"}),
        "food": (
            240,
            {
                "bottle",
                "banana",
                "apple",
                "sandwich",
                "orange",
                "broccoli",
                "carrot",
                "hot dog",
                "pizza",
                "donut",
                "cake",
            },
        ),
        "screen": (
            230,
            {"tv", "laptop", "keyboard", "cell phone", "microwave", "oven", "refrigerator"},
        ),
        "furniture": (220, {"dining table", "chair", "bench", "toilet", "sink"}),
        "books": (190, {"book", "scissors", "clock", "vase", "toothbrush"}),
        "animals": (
            200,
            {"bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra", "giraffe"},
        ),
        "transport": (200, {"car", "motorcycle", "airplane", "bus", "train", "truck", "boat"}),
        "outdoors": (200, {"potted plant", "traffic light", "stop sign", "fire hydrant"}),
    }
    rng = random.Random(RNG_SEED)
    chosen = {}
    for src, (n, accepted) in buckets.items():
        candidates = sorted(
            i
            for i, c in cats.items()
            if i not in forbidden and i not in chosen and c & accepted and not c & exclude
        )
        for i in rng.sample(candidates, n):
            chosen[i] = src
    target = ROOT / "coco-train"
    target.mkdir(exist_ok=True)

    def get(i):
        p = target / images[i]["file_name"]
        if not p.exists():
            ret = subprocess.run(
                [
                    "curl",
                    "-fsSL",
                    "--max-time",
                    "30",
                    "--retry",
                    "2",
                    f"{COCO}/train2017/{p.name}",
                    "-o",
                    str(p),
                ],
                capture_output=True,
            )
            if ret.returncode:
                print(f"failed {i}", flush=True)
                return None
        return [str(p), f"coco-train-{i}", "coco-" + chosen[i], "train", 0]

    with ThreadPoolExecutor(max_workers=32) as pool:
        rows = [row for row in pool.map(get, chosen) if row is not None]
    (ROOT / "coco-train-selected.json").write_text(json.dumps(rows))


def seed_rows():
    rng = random.Random(RNG_SEED)
    original = list(csv.DictReader((BASE / "manifest.csv").open()))
    val_phone_groups = sorted(
        {row["group"] for row in original if row["source"] == "phone" and row["split"] == "val"}
    )
    rng.shuffle(val_phone_groups)
    phone_train = set(val_phone_groups[:8])
    with zipfile.ZipFile(BASE / "wfdd.zip") as archive:
        wfdd_hashes = {
            hashlib.sha256(archive.read(name)).hexdigest()
            for name in archive.namelist()
            if "/test/" in name and name.lower().endswith(".png")
        }
    for row in original:
        src = row["source"]
        if src == "phone":
            key = hashlib.sha256(Path(row["path"]).read_bytes()).hexdigest()
            if key in wfdd_hashes:
                print("duplicate WFDD upload excluded", row["group"], flush=True)
                continue
        if src == "phone" or src.startswith("coco"):
            split = "train" if row["group"] in phone_train else row["split"]
            yield [row["path"], row["group"], src, split, int(src == "phone")]

    # Hold out whole WFDD fabric types, including the previously missed yellow cloth.
    partitions = {
        "grey_cloth": "train",
        "pink_flower": "train",
        "grid_cloth": "val",
        "yellow_cloth": "test",
    }
    with zipfile.ZipFile(BASE / "wfdd.zip") as wfdd:
        for category, split in partitions.items():
            photos = sorted(
                n
                for n in wfdd.namelist()
                if n.startswith(f"WFDD/{category}/test/") and n.lower().endswith(".png")
            )
            n = 65
            for name in rng.sample(photos, min(n, len(photos))):
                p = BASE / name
                if not p.exists():
                    wfdd.extract(name, BASE)
                yield [str(p), "wfdd-" + category, "wfdd", split, 1]

    base = MAIN / "data/external/deepfashion2/validation"
    groups = defaultdict(list)
    candidates = sorted((base / "annos").glob("*.json"))
    rng.shuffle(candidates)
    for annotation in candidates[:10000]:
        row = json.loads(annotation.read_bytes())
        p = base / "image" / (annotation.stem + ".jpg")
        if (
            p.exists()
            and sum(key.startswith("item") for key in row)
            and row["source"] in ("shop", "user")
        ):
            groups[row["pair_id"]].append((p, row["source"]))
    pairs = sorted(groups)
    rng.shuffle(pairs)
    for i, pair in enumerate(pairs[:860]):
        split = "train" if i < 580 else "val" if i < 720 else "test"
        p, subtype = rng.choice(groups[pair])
        yield [str(p), f"deepfashion2-{pair}", "garment", split, 1]


def spreadsheet(rows, dest):
    dest.write_text(json.dumps(list(rows)))


if __name__ == "__main__":
    if sys.argv[1] == "coco":
        coco_train()
    if sys.argv[1] == "seed":
        spreadsheet(seed_rows(), ROOT / "seed-selected.json")
