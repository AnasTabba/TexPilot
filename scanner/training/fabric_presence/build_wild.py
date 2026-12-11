"""Round 3: select in-the-wild positives and hard negatives (OI, COCO, Kaggle) into wild-candidates.json.

Usage (from scanner/):  python training/fabric_presence/build_wild.py select | sheets
Data lives in scanner/data/fabric_presence/ (gitignored).

Labelling rule, applied the same way to every source:
  positive  woven/knitted textile that fills a good part of the frame or is worn by a clearly visible person:
            fabric, garments, towels, bedding, curtains, rugs/carpets, bolts/rolls/shelves, looms with cloth, lace, doilies
  negative  wood, paper, cardboard, plastic, marble, animal fur, hair, grass, leaves
  excluded  (in no split): leather, yarn cones/spools, upholstered furniture, fur clothing, anything ambiguous
"""

import csv
import json
import random
import re
import subprocess
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parents[2] / "data" / "fabric_presence"
WILD = ROOT / "wild"
OI = WILD / "oi"
KG = WILD / "kaggle"
IMG = WILD / "img"
SEED = 7
OIURL = "https://s3.amazonaws.com/open-images-dataset"
COCO = "https://s3.amazonaws.com/images.cocodataset.org/train2017"


def oi_tables():
    names = {r[0]: r[1] for r in csv.reader((OI / "oidv7-class-descriptions.csv").open())}
    mid = {v: k for k, v in names.items()}
    labels = defaultdict(set)
    split = {}
    for part, f in (
        ("validation", "oidv7-val-annotations-human-imagelabels.csv"),
        ("test", "oidv7-test-annotations-human-imagelabels.csv"),
    ):
        for r in csv.DictReader((OI / f).open()):
            if r["Confidence"] == "1":
                labels[r["ImageID"]].add(names[r["LabelName"]])
                split[r["ImageID"]] = part
    head = ["ImageID", "Source", "LabelName", "Confidence"]
    train = (
        OI / "train-labels-textile.csv"
    )  # textile classes only, grep-filtered from the 2.7 GB train label file
    if train.exists():
        for r in csv.DictReader(train.open(), fieldnames=head):
            labels[r["ImageID"]].add(names[r["LabelName"]])
            split[r["ImageID"]] = "train"
    area = defaultdict(float)  # (image, class) -> largest box area
    for part, f in (
        ("validation", "validation-annotations-bbox.csv"),
        ("test", "test-annotations-bbox.csv"),
    ):
        for r in csv.DictReader((OI / f).open()):
            a = (float(r["XMax"]) - float(r["XMin"])) * (float(r["YMax"]) - float(r["YMin"]))
            k = (r["ImageID"], names[r["LabelName"]])
            area[k] = max(area[k], a)
    box_head = ["ImageID", "Source", "LabelName", "Confidence", "XMin", "XMax", "YMin", "YMax"]
    boxes = OI / "train-bbox-textile.csv"
    if boxes.exists():
        for r in csv.DictReader(boxes.open(), fieldnames=box_head + [None] * 5):
            if r["ImageID"] in split:
                area[(r["ImageID"], names[r["LabelName"]])] = max(
                    area[(r["ImageID"], names[r["LabelName"]])],
                    (float(r["XMax"]) - float(r["XMin"])) * (float(r["YMax"]) - float(r["YMin"])),
                )
    return labels, split, area


HOME_BOX = {"Towel", "Curtain", "Pillow"}
HOME_IMG = {
    "Bed sheet",
    "Blanket",
    "Cushion",
    "Carpet",
    "Tablecloth",
    "Doily",
    "Lace",
    "Tapestry",
    "Napkin",
}  # image-level only: too noisy to use as positives, kept out of negatives
FACTORY = {"Textile", "Loom", "Wool", "Weaving"}
HANDWORK = {
    "Loom",
    "Weaving",
    "Lace",
    "Doily",
    "Tapestry",
}  # image-level labels only: kept by eye, see curated/
WORN = {"Clothing", "Dress", "Uniform", "Scarf", "Shawl", "Sari"}
# Anything that would make a "non-fabric" photo ambiguous.
AMBIG = (
    WORN
    | HOME_BOX
    | HOME_IMG
    | FACTORY
    | {
        "Person",
        "Man",
        "Woman",
        "Girl",
        "Boy",
        "Human face",
        "Leather",
        "Fur clothing",
        "Sofa bed",
        "Couch",
        "Mattress",
        "Bed",
        "Furniture",
        "Chair",
        "Table",
        "Mat",
        "Flag",
        "Tent",
        "Umbrella",
        "Bag",
        "Backpack",
        "Suitcase",
        "Handbag",
        "Hat",
        "Footwear",
        "Shoe",
        "Tie",
        "Jeans",
        "Shorts",
        "Coat",
        "Jacket",
        "Skirt",
        "Trousers",
    }
)
NEG_OI = {
    "oi-wood": {"Wood", "Plank", "Wood flooring", "Wood veneer"},
    "oi-paper": {"Paper", "Paperboard", "Paper product"},
    "oi-cardboard": {"Cardboard", "Cardboard box"},
    "oi-leaf": {"Leaf"},
    "oi-grass": {"Grass", "Lawn"},
    "oi-fur": {"Fur"},
}


def pick_oi(rng):
    labels, split, area = oi_tables()
    out = defaultdict(list)
    for img, ls in sorted(labels.items()):
        if "Fur clothing" in ls or "Leather" in ls:
            continue
        boxed = next(
            (
                c
                for c in ("Towel", "Curtain", "Pillow")
                if c in ls and area[(img, c)] >= (0.4 if c == "Curtain" else 0.3)
            ),
            None,
        )
        worn = [c for c in ls & WORN if area[(img, c)] >= 0.45]
        crowd = "Crowd" in ls and ls & WORN
        if boxed:
            out["oi-" + boxed.lower()].append(img)
        elif ls & HANDWORK:
            out["oi-loomlace"].append(img)
        elif worn or crowd:
            out["oi-worn"].append(img)
        elif not ls & AMBIG:
            for src, classes in NEG_OI.items():
                if ls & classes:
                    out[src].append(img)
                    break
    caps = {
        "oi-towel": 250,
        "oi-curtain": 250,
        "oi-pillow": 150,
        "oi-loomlace": 300,
        "oi-worn": 400,
        "oi-wood": 900,
        "oi-paper": 800,
        "oi-cardboard": 200,
        "oi-leaf": 600,
        "oi-grass": 100,
        "oi-fur": 100,
    }
    rows = []
    for src, ids in out.items():
        rng.shuffle(ids)
        for i in ids[: caps[src]]:
            rows.append((src, i, split[i]))
    print({k: (len(v), caps[k]) for k, v in out.items()}, flush=True)
    return rows


def fetch(url, dest):
    if dest.exists() and dest.stat().st_size:
        return True
    dest.parent.mkdir(parents=True, exist_ok=True)
    ret = subprocess.run(
        ["curl", "-fsSL", "--max-time", "40", "--retry", "2", url, "-o", str(dest)],
        capture_output=True,
    )
    if ret.returncode:
        dest.unlink(missing_ok=True)
    return ret.returncode == 0


CLOTHES = re.compile(
    r"\b(wearing|shirt|dress|jacket|coat|suit|uniform|scarf|hijab|robe|costume|sweater|hoodie|skirt|jeans)\b",
    re.I,
)


def pick_coco(rng):
    data = json.loads((ROOT / "coco-train.json").read_text())
    caps = defaultdict(list)
    for a in json.loads((ROOT / "coco-captions.json").read_text())["annotations"]:
        caps[a["image_id"]].append(a["caption"])
    images = {x["id"]: x for x in data["images"] if min(x["width"], x["height"]) >= 224}
    names = {x["id"]: x["name"] for x in data["categories"]}
    persons, npersons, crowd_area = defaultdict(float), Counter(), defaultdict(float)
    for a in data["annotations"]:
        i = a["image_id"]
        if i in images and names[a["category_id"]] == "person":
            persons[i] = max(persons[i], a["area"] / (images[i]["width"] * images[i]["height"]))
            npersons[i] += 1
            crowd_area[i] += a["area"] / (images[i]["width"] * images[i]["height"])
    used = {r[1] for r in json.loads((ROOT / "coco-train-selected.json").read_text())}
    person, crowd = [], []
    for i in sorted(images):
        text = " ".join(caps[i])
        if f"coco-train-{i}" in used:
            continue
        if persons[i] >= 0.3 and CLOTHES.search(text):
            person.append(i)
        elif (
            npersons[i] >= 4
            and crowd_area[i] >= 0.5
            and re.search(r"\b(crowd|people|group)\b", text, re.I)
        ):
            crowd.append(i)
    print("coco", len(person), len(crowd), flush=True)
    rows = []
    for src, ids, n in (("coco-person", person, 400), ("coco-crowd", crowd, 250)):
        rng.shuffle(ids)
        rows += [(src, i, images[i]["file_name"]) for i in ids[:n]]
    return rows


def kaggle(rng):
    ext = {".jpg", ".jpeg", ".png"}

    def files(*parts):
        return sorted(p for p in KG.joinpath(*parts).rglob("*") if p.suffix.lower() in ext)

    spec = [
        ("pak-clothes", 1, files("pakistani-cultural-clothes"), 500),
        ("bangla-dress", 1, files("bangladressnet"), 500),
        ("indo-saree", 1, files("indofashion"), 400),
        ("saree-pattern", 1, files("indian-saree-patterns"), 300),
        ("dresscode", 1, files("men-women-dresscode-dataset", "train", "images"), 400),
        ("handloom", 1, files("rani-phee") + files("wangkhei-phee"), 400),
        ("thobe", 1, files("palestinian-traditional-thobe-image-dataset"), 200),
        ("kilim", 1, files("motifin-dili-anatolian-kilims"), 300),
        ("carpet", 1, files("carpetdataset", "CarpetDatasetSplit"), 300),
        ("bridal", 1, files("bridal-dress"), 300),
        ("factory-video", 1, files("factory-frames"), 400),
        ("kg-marble", 0, files("marble-dataset"), 500),
        ("kg-hair", 0, files("hair-type-dataset"), 900),
        (
            "kg-paper",
            0,
            files(
                "garbage-classification",
                "Garbage classification",
                "Garbage classification",
                "paper",
            ),
            450,
        ),
        (
            "kg-cardboard",
            0,
            files(
                "garbage-classification",
                "Garbage classification",
                "Garbage classification",
                "cardboard",
            ),
            450,
        ),
        (
            "kg-plastic",
            0,
            files(
                "garbage-classification",
                "Garbage classification",
                "Garbage classification",
                "plastic",
            ),
            450,
        ),
    ]
    rows = []
    for src, label, paths, n in spec:
        paths = [p for p in paths if min(Image.open(p).size) >= 224]
        rng.shuffle(paths)
        if (
            src == "kg-hair"
        ):  # portraits show clothing, so keep only the hair: top 40% of the frame, centre 70%
            tiles = []
            for p in paths[:n]:
                with Image.open(p) as im:
                    im = ImageOps.exif_transpose(im).convert("RGB")
                    w, h = im.size
                    dest = IMG / "kg-hair" / f"{p.parent.name}-{p.stem}.png"
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    im.crop((int(0.15 * w), 0, int(0.85 * w), int(0.4 * h))).save(dest)
                tiles.append(dest)
            paths = tiles
        rows += [[str(p), src, label] for p in paths[:n]]
        print(src, len(paths), min(n, len(paths)), flush=True)
    return rows


def video_frames():
    """One frame every 4 s from the Kaggle textile-factory egocentric sample (hands, looms, bolts, fabric on tables)."""
    out = KG / "factory-frames"
    out.mkdir(exist_ok=True)
    for v in sorted((KG / "textile-manufacturing-egocentric-videos-sample").rglob("*.mp4")):
        subprocess.run(
            [
                "ffmpeg",
                "-loglevel",
                "error",
                "-i",
                str(v),
                "-vf",
                "fps=1/4,scale=-2:448",
                "-q:v",
                "3",
                str(out / f"{v.stem}-%04d.jpg"),
            ],
            check=True,
        )


KEEP = Path(__file__).parent / "curated"


def kept(row):
    """oi-loomlace is reviewed by eye from numbered sheets; its curated/oi-loomlace.txt lists the image ids that stay."""
    f = KEEP / f"{row[1]}.txt"
    return not f.exists() or Path(row[0]).stem in set(f.read_text().split())


def select():
    rng = random.Random(SEED)
    jobs, rows = [], []
    for src, img, part in pick_oi(rng):
        jobs.append((f"{OIURL}/{part}/{img}.jpg", IMG / src / f"{img}.jpg", src))
    for src, i, name in pick_coco(rng):
        jobs.append((f"{COCO}/{name}", IMG / src / name, src))
    with ThreadPoolExecutor(32) as pool:
        ok = list(pool.map(lambda j: fetch(j[0], j[1]), jobs))
    for (_, dest, src), good in zip(jobs, ok, strict=True):
        if good:
            rows.append(
                [
                    str(dest),
                    src,
                    int(
                        not src.startswith(
                            ("oi-wood", "oi-paper", "oi-cardboard", "oi-leaf", "oi-grass", "oi-fur")
                        )
                    ),
                ]
            )
    rows = [r for r in rows if kept(r)]
    rows += kaggle(rng)
    (WILD / "wild-candidates.json").write_text(json.dumps(rows))
    print(Counter((r[1], r[2]) for r in rows))


def sheets():
    rows = json.loads((WILD / "wild-candidates.json").read_text())
    by = defaultdict(list)
    for r in rows:
        by[r[1]].append(r[0])
    rng = random.Random(SEED)
    (WILD / "sheets").mkdir(exist_ok=True)
    for src, paths in by.items():
        if src == "oi-loomlace":  # every candidate, numbered, 30 per sheet, in sorted-path order
            for n in range(0, len(paths), 30):
                sheet = Image.new("RGB", (6 * 200, 5 * 200), "white")
                for k, p in enumerate(sorted(paths)[n : n + 30]):
                    sheet.paste(
                        ImageOps.fit(
                            ImageOps.exif_transpose(Image.open(p)).convert("RGB"), (200, 200)
                        ),
                        (k % 6 * 200, k // 6 * 200),
                    )
                    ImageDraw.Draw(sheet).text(
                        (k % 6 * 200 + 4, k // 6 * 200 + 2),
                        str(k),
                        fill="yellow",
                        stroke_width=2,
                        stroke_fill="black",
                    )
                sheet.save(WILD / "sheets" / f"{src}-{n // 30:02d}.jpg", quality=80)
            continue
        pick = rng.sample(paths, min(48, len(paths)))
        sheet = Image.new("RGB", (8 * 160, 6 * 160), "white")
        for k, p in enumerate(pick):
            sheet.paste(
                ImageOps.fit(ImageOps.exif_transpose(Image.open(p)).convert("RGB"), (160, 160)),
                (k % 8 * 160, k // 8 * 160),
            )
        sheet.save(WILD / "sheets" / f"{src}.jpg", quality=80)


if __name__ == "__main__":
    {"select": select, "sheets": sheets, "frames": video_frames}[sys.argv[1]]()
