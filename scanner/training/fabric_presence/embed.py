"""Embed photos with scanner-v8's DINOv2 (the same vector the scanner computes) into data/fabric_presence/features/<sha256>.npy.

python training/fabric_presence/embed.py seed|coco-train|textile|wild [split ...]   (default splits: train val; wild: all)
"""

import hashlib
import json
import os
import sys
import time
from pathlib import Path

import numpy as np
import timm
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import BACKBONE, ROOT, WILD

from services.vision.backbone import pool_features, preprocess
from services.vision.errors import UnsupportedImage
from services.vision.imageio import decode_image

BATCH = 8


def load(name):
    if name == "wild":
        return [
            [p, src, src, "pool", label]
            for p, src, label in json.loads((WILD / "wild-candidates.json").read_text())
        ]
    return json.loads((ROOT / f"{name}-selected.json").read_text())


def run(name, splits):
    torch.set_num_threads(int(os.environ.get("GATE_THREADS", "6")))
    model = timm.create_model(
        BACKBONE["timm_name"], pretrained=True, num_classes=0, img_size=BACKBONE["img_size"]
    ).eval()
    rows = [r for r in load(name) if name == "wild" or r[3] in splits]
    dest = ROOT / "features"
    dest.mkdir(exist_ok=True)
    start = time.perf_counter()
    batch, pending = [], []

    def finish():
        if batch:
            with torch.inference_mode():
                feature = pool_features(model, torch.from_numpy(np.stack(batch))).float().numpy()
            for key, vector in zip(pending, feature, strict=True):
                np.save(dest / f"{key}.npy", vector)
            batch.clear()
            pending.clear()

    for i, (path, *_) in enumerate(rows):
        raw = Path(path).read_bytes()
        key = hashlib.sha256(raw).hexdigest()
        if not (dest / f"{key}.npy").exists() and key not in pending:
            try:
                image = decode_image(raw, min_side=224)
            except UnsupportedImage:
                continue
            batch.append(
                preprocess(
                    image,
                    BACKBONE["mean"],
                    BACKBONE["std"],
                    BACKBONE["img_size"],
                    BACKBONE["crop_pct"],
                )
            )
            pending.append(key)
            if len(batch) == BATCH:
                finish()
        if i and i % 200 == 0:
            print(name, i, len(rows), round(time.perf_counter() - start, 1), flush=True)
    finish()
    print(name, "done", len(rows), round(time.perf_counter() - start, 1), flush=True)


if __name__ == "__main__":
    run(sys.argv[1], set(sys.argv[2:]) or {"train", "val"})
