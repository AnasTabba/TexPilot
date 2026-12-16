"""The fabric-type answer (khaddar, lawn, karandi ...): which taught head gives it, and loading
the retrained head from its own model folder.

The retrained head (training/pk_fabric/train.py, Kaggle run 20261216-171343-train-full, report
in docs/pk-fabric/20261216-171343-train-full/) is a taught head in the services/vision/custom.py
format, named ``local_fabric_pk``: 15 classes, a linear layer on the pooled features of the
served scanner-v8 Head A encoder (``vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1``), the
same features the installed 17-class ``local_fabric`` head reads. It costs no extra encoder pass
and needs no other weights. It declines below its threshold (set on validation products for 90%
right when answering), and a declined answer is reported as not sure, never as a guess.

``TEXPILOT_FABRIC_TYPE_HEAD`` names its folder (``make pk-fabric`` fetches models/pk-fabric-v1).
When the variable is unset, the folder is missing or its head was taught on another encoder, the
scanner keeps answering with ``local_fabric`` from models/custom, as before.

Stdlib only at import time. Check a folder without torch:
    python -m services.vision.fabric_type --check models/pk-fabric-v1 [--bundle models/scanner-v8]
"""

from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path

ENV = "TEXPILOT_FABRIC_TYPE_HEAD"
#: The installed fabric-type head in models/custom, used when no retrained folder is served.
FALLBACK = "local_fabric"


def head_dirs(folder: Path) -> list[Path]:
    """Folders holding a head.json: the folder itself, its children (the release layout
    pk-fabric-v1/local_fabric_pk/), or model/<name>/ (the workflow artifact's layout)."""
    folder = Path(folder)
    if (folder / "head.json").is_file():
        return [folder]
    found = sorted(p.parent for p in folder.glob("*/head.json"))
    return found or sorted(p.parent for p in folder.glob("model/*/head.json"))


def load(folder: Path, encoder: str):
    """The fabric-type heads in ``folder`` taught on ``encoder`` (others would read meaningless
    features, so they are left out, as in models/custom)."""
    from services.vision.custom import load_custom_heads

    heads = []
    for d in head_dirs(folder):
        heads += [h for h in load_custom_heads(d.parent, encoder) if h.name == d.name]
    return heads


def _safetensors_shapes(path: Path) -> dict[str, list[int]]:
    """Tensor shapes from a .safetensors header (8-byte length, then JSON), without numpy."""
    with open(path, "rb") as f:
        (n,) = struct.unpack("<Q", f.read(8))
        header = json.loads(f.read(n))
    return {k: v["shape"] for k, v in header.items() if k != "__metadata__"}


def served_encoder(bundle: Path) -> str | None:
    """The encoder id of a scanner bundle's Head A (FineTunedHead.encoder_id), when it has one."""
    meta = json.loads((Path(bundle) / "bundle.json").read_text())
    ref = meta.get("structure_model")
    if not ref:
        return None
    head = json.loads((Path(bundle) / ref["dir"] / "head.json").read_text())
    return head.get("encoder_id", head.get("timm_name"))


def check(folder: Path, bundle: Path | None = None) -> list[str]:
    """Problems with a fabric-type folder, [] when it will load; prints what it holds."""
    dirs = head_dirs(Path(folder))
    if not dirs:
        return [f"no head.json under {folder}"]
    problems = []
    for d in dirs:
        meta = json.loads((d / "head.json").read_text())
        classes, thr, enc = meta.get("classes", []), meta.get("threshold"), meta.get("encoder")
        if not (d / "head.safetensors").is_file():
            problems.append(f"{d}: head.safetensors is missing")
            continue
        shapes = _safetensors_shapes(d / "head.safetensors")
        w, b = shapes.get("weight"), shapes.get("bias")
        if not (w and b and len(w) == 2 and w[0] == len(classes) and b == [len(classes)]):
            problems.append(f"{d}: weight {w} / bias {b} do not fit {len(classes)} classes")
        if not isinstance(thr, (int, float)) or not 0.0 <= thr <= 1.0:
            problems.append(f"{d}: threshold {thr!r} is not between 0 and 1")
        print(f"{d.name}: {len(classes)} classes, threshold {thr}, encoder {enc}")
        print("  " + ", ".join(classes))
        if bundle is not None and (Path(bundle) / "bundle.json").is_file():
            want = served_encoder(Path(bundle))
            if want != enc:
                problems.append(
                    f"{d}: taught on {enc}, but {bundle} serves {want}; it would not load"
                )
            else:
                print(f"  runs on the served Head A encoder of {bundle}")
    return problems


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Check a fabric-type head folder.")
    ap.add_argument("--check", required=True, type=Path, help="e.g. models/pk-fabric-v1")
    ap.add_argument("--bundle", type=Path, default=None, help="e.g. models/scanner-v8")
    a = ap.parse_args(argv)
    problems = check(a.check, a.bundle)
    for p in problems:
        print("PROBLEM:", p, file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
