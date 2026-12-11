import json
import random
from collections import defaultdict
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parents[3] / "data" / "fabric_presence"
rng = random.Random(391)
groups = defaultdict(list)
rows = json.loads((ROOT / "textile-candidates.json").read_text())
for row in rows:
    groups[row[1]].append(row)
crops = []
for group, entries in groups.items():
    for row in rng.sample(entries, min(17, len(entries))):
        path, group, source, split, label = row
        with Image.open(path) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            w, h = im.size
            d = max(90, round(min(w, h) * 0.40))
            x = (w - d) // 2
            y = int(h * 0.49 - d / 2)
            tile = im.crop((x, y, x + d, y + d))
            if min(tile.size) < 280:
                tile = tile.resize((280, 280), Image.Resampling.BICUBIC)
            relative = Path(path).relative_to(ROOT / "textile")
            dest = (ROOT / "textile-crops" / relative).with_suffix(".png")
            dest.parent.mkdir(parents=True, exist_ok=True)
            tile.save(dest)
        crops.append([str(dest), group, source, split, label])
(ROOT / "crop-candidates.json").write_text(json.dumps(crops))
for start in range(0, len(crops), 88):
    canvas = Image.new("RGB", (1100, 113 * ((len(crops[start : start + 88]) + 10) // 11)), "white")
    draw = ImageDraw.Draw(canvas)
    for i, (p, *_) in enumerate(crops[start : start + 88]):
        with Image.open(p) as im:
            im.thumbnail((95, 95))
            x, y = i % 11 * 100, i // 11 * 113
            canvas.paste(im, (x, y))
            draw.text((x, y + 97), str(start + i), fill="black")
    canvas.save(ROOT / f"crop-sheet-{start // 88:02}.jpg", quality=87)
print(len(crops))
