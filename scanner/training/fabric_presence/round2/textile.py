import csv
import hashlib
import io
import json
import random
import struct
import urllib.request
import zipfile
import zlib
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parents[3] / "data" / "fabric_presence"
MAIN = Path(__import__("os").environ.get("FYP_SCANNER", "."))
BASE = "https://www.kaggle.com/api/v1/datasets/download/mohammadmahanhamedin/vto-textilenet-fabric"

CENTRAL_START = 12997553120
CENTRAL = (ROOT / "kg.central").read_bytes()
ARCHIVE_URL = next(
    x.split(": ", 1)[1]
    for x in (ROOT / "kg.headers").read_text().splitlines()
    if x.lower().startswith("location: ")
)


class ZipDirectory(io.BytesIO):
    def seek(self, offset, whence=0):
        if whence == 0:
            super().seek(offset - CENTRAL_START, whence)
        else:
            super().seek(offset, whence)
        return self.tell()

    def tell(self):
        return super().tell() + CENTRAL_START


def fetch(info):
    offset = info.header_offset
    # Allow room for the short local-file header/name and ZIP64 extra fields.
    request = urllib.request.Request(
        ARCHIVE_URL, headers={"Range": f"bytes={offset}-{offset + info.compress_size + 1024}"}
    )
    for _ in range(3):
        try:
            with urllib.request.urlopen(request, timeout=15) as response:
                if response.status != 206:
                    return None
                part = response.read()
            if part[:4] != b"PK\x03\x04":
                return None
            name_len, extra_len = struct.unpack_from("<HH", part, 26)
            start = 30 + name_len + extra_len
            contents = part[start : start + info.compress_size]
            if info.compress_type == zipfile.ZIP_DEFLATED:
                contents = zlib.decompress(contents, -15)
            elif info.compress_type != zipfile.ZIP_STORED:
                return None
            return contents
        except (OSError, zlib.error):
            continue
    return None


def prep():
    archive = zipfile.ZipFile(ZipDirectory(CENTRAL))
    items = {info.filename: info for info in archive.infolist()}

    rng = random.Random(372)
    groups = defaultdict(list)
    with (MAIN / "data/splits/fabric.csv").open() as f:
        for r in csv.DictReader(f):
            if r["split"] == "test" and r["source"] == "archive":
                groups[r["label"]].append(r)
    labels = sorted(groups)
    rng.shuffle(labels)
    picked = []
    for i, label in enumerate(labels):
        rows = groups[label]
        split = "train" if i < 11 else "val" if i < 19 else "test"
        picked += [(row, split) for row in rng.sample(rows, min(28, len(rows)))]

    def get(pair):
        row, split = pair
        path = row["path"]
        dest = ROOT / "textile" / path
        if not dest.exists():
            dest.parent.mkdir(parents=True, exist_ok=True)
            info = items.get(path)
            data = fetch(info) if info is not None else None
            if data is None:
                return None
            dest.write_bytes(data)
        data = dest.read_bytes()
        if hashlib.sha1(data).hexdigest() != row["sha1"]:
            return None
        try:
            with Image.open(io.BytesIO(data)) as im:
                if min(im.size) < 224:
                    return None
        except OSError:
            return None
        return [str(dest), f"textilenet-{row['label']}", "textilenet", split, 1]

    with ThreadPoolExecutor(max_workers=40) as pool:
        rows = [r for r in pool.map(get, picked) if r]
    (ROOT / "textile-candidates.json").write_text(json.dumps(rows))
    for start in range(0, len(rows), 80):
        canvas = Image.new(
            "RGB", (1080, 105 * ((len(rows[start : start + 80]) + 11) // 12)), "white"
        )
        draw = ImageDraw.Draw(canvas)
        for i, (p, *_) in enumerate(rows[start : start + 80]):
            with Image.open(p) as im:
                im = ImageOps.contain(ImageOps.exif_transpose(im).convert("RGB"), (88, 87))
                x, y = i % 12 * 90, i // 12 * 105
                canvas.paste(im, (x, y))
                draw.text((x, y + 88), str(start + i), fill="black")
        canvas.save(ROOT / f"textile-sheet-{start // 80:02}.jpg", quality=82)
    print("download and SHA1-verified", len(rows), "of", len(picked), flush=True)


if __name__ == "__main__":
    prep()
