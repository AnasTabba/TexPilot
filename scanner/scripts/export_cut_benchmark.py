"""Export the frozen fault detector's full WFDD test predictions and masks for cut replay.

From scanner/: ../.venv/bin/python scripts/export_cut_benchmark.py
Rerun the same command after interruption. All inputs stay local. This is a laboratory
benchmark, with no phone images, physical dimensions, training or threshold selection.
"""

from __future__ import annotations

import argparse
import base64
import fcntl
import hashlib
import json
import math
import shlex
import sys
import time
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from services.vision.runtime import pick_device  # noqa: E402


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def mask_runs(mask, shape):
    """Use the same mask cutoff as training/fault/bench.py, preserving original pixels."""
    import numpy as np

    if mask is None or mask.shape != shape or mask.dtype != np.uint8:
        raise ValueError("Expected an 8-bit grayscale mask matching the image")
    foreground = mask > 127
    if not foreground.any() or foreground.all():
        raise ValueError("Invalid defect mask without both foreground and background")
    ys, xs = np.nonzero(np.diff(foreground, axis=1, prepend=False, append=False))
    return np.column_stack((ys[::2], xs[::2], xs[1::2])).tolist()


def read_sample(archive, name):
    import cv2
    import numpy as np

    def read(member, mode):
        data = np.frombuffer(archive.read(member), dtype=np.uint8)
        pixels = cv2.imdecode(data, mode)
        if pixels is None:
            raise ValueError(f"Invalid image: {member}")
        return pixels

    image = cv2.cvtColor(read(name, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)
    _, fabric, _, label, filename = name.split("/")
    h, w = image.shape[:2]
    runs = []
    if label != "good":
        member = f"WFDD/{fabric}/ground_truth/{label}/{Path(filename).stem}_mask.png"
        runs = mask_runs(read(member, cv2.IMREAD_UNCHANGED), (h, w))
    return image, dict(id=name.removeprefix("WFDD/"), fabric=fabric, width=w, height=h, mask=runs)


def resume(output, names):
    """Accept only an ordered prefix. Discard the last write if it was interrupted."""
    if not output.exists():
        return 0
    count = 0
    with output.open("rb+") as f:
        while line := f.readline():
            if not line.endswith(b"\n"):
                f.truncate(f.tell() - len(line))
                break
            if count >= len(names) or json.loads(line)["id"] != names[count].removeprefix("WFDD/"):
                raise ValueError("Unexpected prediction order or duplicate row")
            count += 1
    return count


def save_provenance(path, data):
    # A stop during finalization must leave a readable manifest for the next invocation.
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2) + "\n")
    tmp.replace(path)


def save_previews(archive, names, path, predictions_hash):
    """Optional local display copies. Neither the detector nor the planner sees these."""
    import cv2
    import numpy as np

    previews = {}
    for name in names:
        data = np.frombuffer(archive.read(name), dtype=np.uint8)
        image = cv2.imdecode(data, cv2.IMREAD_COLOR)
        ok, jpeg = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 80])
        if not ok:
            raise ValueError(f"Could not make a preview of {name}")
        previews[name.removeprefix("WFDD/")] = base64.b64encode(jpeg).decode("ascii")
    save_provenance(path, dict(predictions_sha256=predictions_hash, images=previews))


def main():
    import cv2
    import torch

    from services.vision.fault import FaultDetector

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=ROOT / "data/no_fabric_gate/wfdd.zip")
    parser.add_argument("--out", type=Path, default=ROOT / "runs/cut_benchmark")
    parser.add_argument("--device", default="auto", choices=["auto", "mps", "cpu", "cuda"])
    parser.add_argument("--previews", action="store_true", help="Include local WFDD replay photos")
    args = parser.parse_args()
    torch.set_num_threads(4)
    cv2.setNumThreads(1)
    device = pick_device(args.device)
    model = ROOT / "models/fault-wfdd-v1"
    artifacts = [
        "config.json",
        "weights.pt",
        "Dinomaly/backbones/weights/dinov2_vitb14_reg4_pretrain.pth",
    ]
    inputs = {
        "source": "WFDD laboratory test images, original resolution, mask > 127",
        "archive_sha256": sha256(args.archive),
        "version": json.loads((model / "config.json").read_text())["version"],
        "model_sha256": {p: sha256(model / p) for p in artifacts},
        "detector_sha256": sha256(ROOT / "services/vision/fault.py"),
        "device": str(device),
        "torch": torch.__version__,
        "opencv": cv2.__version__,
    }
    args.out.mkdir(parents=True, exist_ok=True)
    output = args.out / "predictions.jsonl"
    provenance = args.out / "provenance.json"
    with ZipFile(args.archive) as archive, (args.out / ".export.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        names = sorted(n for n in archive.namelist() if "/test/" in n and n.endswith(".png"))
        good = sum("/good/" in n for n in names)
        if len(names) != 444 or len(set(names)) != 444 or good != 203:
            raise ValueError("Expected the full WFDD test set of 203 good and 241 defect images")
        meta = dict(
            inputs=inputs,
            command=shlex.join([sys.executable, *sys.orig_argv[1:]]),
            counts=dict(total=len(names), good=good, defect=len(names) - good),
        )
        if output.exists():
            old = json.loads(provenance.read_text())
            if old["inputs"] != inputs:
                raise ValueError("Inputs changed. Use a separate output directory")
            if "predictions_sha256" in old:
                if old["predictions_sha256"] != sha256(output):
                    raise ValueError("Completed predictions have changed")
                if args.previews:
                    save_previews(
                        archive, names, args.out / "previews.json", old["predictions_sha256"]
                    )
                print("Already complete")
                return
        start = resume(output, names)
        save_provenance(provenance, meta)
        detector = FaultDetector(model, device)
        t0 = time.monotonic()
        with output.open("a") as dest, torch.inference_mode():
            for i, name in enumerate(names[start:], start + 1):
                image, row = read_sample(archive, name)
                result = detector.detect(image, None)
                if (
                    result.skipped_reason
                    or result.reference not in ("trained", "self_relative")
                    or not math.isfinite(result.score)
                    or not math.isfinite(result.threshold)
                    or result.is_fault != bool(result.regions)
                ):
                    raise ValueError(f"Unscored test image: {name}")
                row.update(reference=result.reference, boxes=[r.box for r in result.regions])
                print(
                    json.dumps(row, allow_nan=False, separators=(",", ":")), file=dest, flush=True
                )
                if i % 20 == 0 or i == start + 1 or i == len(names):
                    elapsed = time.monotonic() - t0
                    print(f"{i}/{len(names)} on {device}, {elapsed:.1f}s since resume", flush=True)
        meta["predictions_sha256"] = sha256(output)
        save_provenance(provenance, meta)
        if args.previews:
            save_previews(archive, names, args.out / "previews.json", meta["predictions_sha256"])


if __name__ == "__main__":
    main()
