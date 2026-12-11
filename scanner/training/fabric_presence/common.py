"""Paths shared by the fabric-presence scripts. Run all of them from scanner/ with the repo's ML venv."""

import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / "data" / "fabric_presence"  # gitignored
WILD = ROOT / "wild"
# scanner-v8 bundle, deepfashion2 and the phone/WFDD manifests live in the main checkout, not in a worktree.
MAIN = Path(os.environ.get("FYP_SCANNER", Path(__file__).resolve().parents[2]))
BACKBONE = json.loads((MAIN / "models/scanner-v8/bundle.json").read_text())["backbone"]
GATE = Path(__file__).resolve().parents[2] / "services/vision/fabric_presence.npz"
