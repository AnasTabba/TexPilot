"""Private, scale-to-zero CPU deployment of the existing TexPilot scanner.

Read deployment/README.md for the budget and deployment steps.
Run from scanner/: modal deploy deployment/modal_scanner.py
Only serving source and the selected model bundles are uploaded, never the ledger.
"""

import os
from pathlib import Path

import modal

ROOT = Path(__file__).resolve().parents[1]
# TEXPILOT_MODAL_APP=texpilot-scanner-preview deploys a separate app (own URL, own scan volume),
# so a branch can be tried without replacing the live scanner.
APP_NAME = os.environ.get("TEXPILOT_MODAL_APP", "texpilot-scanner")
app = modal.App(APP_NAME)
scan_store = modal.Volume.from_name(f"{APP_NAME}-scans", create_if_missing=True)
# The retrained fabric-type head (`make pk-fabric` fetches models/pk-fabric-v1). Served when the
# folder is there; without it, or with TEXPILOT_PK_FABRIC=off, the image is built as before and
# the installed local_fabric head in models/custom answers the fabric type.
PK_FABRIC = (ROOT / "models/pk-fabric-v1").is_dir() and os.environ.get(
    "TEXPILOT_PK_FABRIC", "on"
).lower() not in ("off", "0", "no")
# The fabric-type head reads weave close-ups at scan time, as it was taught
# (services/vision/weave.py). The 27 Dec fabric run measured it on unseen shop products:
# 32% -> 46% right per product, 31% -> 37% per photo
# (docs/pk-fabric/20261227-103709-train-full). TEXPILOT_FABRIC_CROPS=off deploys without.
# Each close-up costs about one more whole-photo encoder pass (3.5 s on the 27 Dec live scan), so
# TEXPILOT_FABRIC_CROPS_K=2 deploys with two close-ups instead of four, for a faster scan.
# One container kept running between scans while TEXPILOT_KEEP_WARM=1 at deploy, e.g. for a
# presentation: no restore wait on a scan after a pause. It costs Modal compute for every hour it
# stays on, so deploy again without it afterwards. Off by default: containers stop 30 s after
# a scan.
KEEP_WARM = os.environ.get("TEXPILOT_KEEP_WARM", "off").strip().lower() in ("1", "on", "yes")
FABRIC_CROPS_K = os.environ.get("TEXPILOT_FABRIC_CROPS_K", "4").strip()
assert FABRIC_CROPS_K in ("1", "2", "3", "4"), "TEXPILOT_FABRIC_CROPS_K must be 1 to 4"
FABRIC_CROPS = PK_FABRIC and os.environ.get("TEXPILOT_FABRIC_CROPS", "on").lower() not in (
    "off",
    "0",
    "no",
)


def warm_models():
    """Cache public weights and Paddle assets in the image, before serving traffic."""
    from services.api.config import Settings, build_ocr, build_predictor

    settings = Settings.from_env()
    predictor, version = build_predictor(settings)
    ocr = build_ocr(settings)
    assert predictor.heads.version == 8 and "stub" not in version
    # Misconfiguration must be loud: a build without the fault model fails here.
    assert getattr(predictor, "fault", None) is not None and "+fault=" in version
    # A shipped fabric-type folder must load (taught on the served Head A encoder), not be skipped.
    if os.environ.get("TEXPILOT_FABRIC_TYPE_HEAD"):
        assert predictor.heads.fabric_type_source is not None, "fabric-type head did not load"
    if hasattr(ocr, "close"):
        ocr.close()


image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("libglib2.0-0", "libgomp1")
    .pip_install(
        "torch==2.14.0", "torchvision==0.29.0", index_url="https://download.pytorch.org/whl/cpu"
    )
    .pip_install_from_requirements(str(ROOT / "deployment/requirements-serving.txt"))
    .workdir("/app")
    .run_commands(
        "python -m venv /app/.venv-paddle",
        "/app/.venv-paddle/bin/pip install paddlepaddle==3.3.1 paddleocr==3.7.0",
    )
    .env(
        {
            "PYTHONPATH": "/app",
            "TEXPILOT_VISION": "scanner",
            "TEXPILOT_MODEL_BUNDLE": "/app/models/scanner-v8",
            "TEXPILOT_CUSTOM_HEADS": "/app/models/custom",
            "TEXPILOT_FAULT_MODEL": "/app/models/fault-texpilot-v2",
            "TEXPILOT_GARMENT_DETECTOR": "owlv2",
            "TEXPILOT_OCR_BACKEND": "paddle",
            "TEXPILOT_DEVICE": "cpu",
            "TEXPILOT_SCAN_STORE": "/app/data/scans",
            "TEXPILOT_CORS_ORIGINS": "",  # Requests arrive through the authenticated Worker.
            "OMP_NUM_THREADS": "4",
            "MKL_NUM_THREADS": "4",
            "HF_HOME": "/opt/hf-cache",
        }
    )
    .add_local_dir(ROOT / "services", "/app/services", copy=True, ignore=["**/__pycache__/**"])
    .add_local_dir(ROOT / "models/scanner-v8", "/app/models/scanner-v8", copy=True)
    .add_local_dir(ROOT / "models/custom", "/app/models/custom", copy=True)
    # Whole folder: weights.pt plus Dinomaly/backbones/weights/*.pth (the encoder).
    .add_local_dir(
        ROOT / "models/fault-texpilot-v2",
        "/app/models/fault-texpilot-v2",
        copy=True,
        ignore=["**/__pycache__/**"],
    )
    # Code that services/vision/fault.py imports; training/fault/kaggle is not needed.
    .add_local_file(ROOT / "training/__init__.py", "/app/training/__init__.py", copy=True)
    .add_local_file(
        ROOT / "training/fault/__init__.py", "/app/training/fault/__init__.py", copy=True
    )
    .add_local_dir(
        ROOT / "training/fault/methods",
        "/app/training/fault/methods",
        copy=True,
        ignore=["**/__pycache__/**"],
    )
)
if PK_FABRIC:
    image = image.add_local_dir(
        ROOT / "models/pk-fabric-v1", "/app/models/pk-fabric-v1", copy=True
    ).env({"TEXPILOT_FABRIC_TYPE_HEAD": "/app/models/pk-fabric-v1"})
if FABRIC_CROPS:
    # services/vision/weave.py cuts the close-ups with training/pk_fabric/crops.py (numpy only).
    image = (
        image.add_local_file(
            ROOT / "training/pk_fabric/__init__.py",
            "/app/training/pk_fabric/__init__.py",
            copy=True,
        )
        .add_local_file(
            ROOT / "training/pk_fabric/crops.py", "/app/training/pk_fabric/crops.py", copy=True
        )
        .env({"TEXPILOT_FABRIC_CROPS": "1"})
    )
    # Literal values, so tests/test_deployment_parity.py can read them.
    if FABRIC_CROPS_K == "1":
        image = image.env({"TEXPILOT_FABRIC_CROPS_K": "1"})
    elif FABRIC_CROPS_K == "2":
        image = image.env({"TEXPILOT_FABRIC_CROPS_K": "2"})
    elif FABRIC_CROPS_K == "3":
        image = image.env({"TEXPILOT_FABRIC_CROPS_K": "3"})
image = (
    image
    # PaddleOCR's OpenCV wheel imports libGL even for headless inference.
    .apt_install("libgl1")
    .run_function(warm_models, cpu=2, memory=12288, timeout=1200)
    # PP-OCR's Linux oneDNN executor rejects some PIR attributes during inference.
    .env({"PADDLE_PDX_ENABLE_MKLDNN_BYDEFAULT": "False"})
)


class _LazyOcr:
    """PaddleOCR starts in a background thread after restore (a subprocess cannot be
    snapshotted); the first label read waits for it, so /api/v1/model never does."""

    def __init__(self):
        from concurrent.futures import ThreadPoolExecutor

        from services.api.config import Settings, build_ocr

        self._pool = ThreadPoolExecutor(max_workers=1)
        self._engine = self._pool.submit(build_ocr, Settings.from_env())

    def read(self, image):
        return self._engine.result().read(image)


@app.cls(
    image=image,
    cpu=4,
    memory=8192,
    enable_memory_snapshot=True,
    min_containers=1 if KEEP_WARM else 0,
    max_containers=1,
    scaledown_window=30,
    timeout=180,
    startup_timeout=240,
    volumes={"/app/data/scans": scan_store},
)
@modal.concurrent(max_inputs=1)
class Scanner:
    @modal.enter(snap=True)
    def load(self):
        import io

        import numpy as np
        from PIL import Image

        from services.api.main import _state, load_models
        from services.api.pipeline import run_scan

        load_models()
        # One throwaway scan so first-inference setup (kernels, allocator, lazy init) is in the
        # snapshot too. Textured noise stands in for a photo; its verdict is discarded.
        rng = np.random.default_rng(0)
        buf = io.BytesIO()
        Image.fromarray(rng.integers(0, 255, (512, 512, 3), dtype=np.uint8)).save(buf, "PNG")
        run_scan(_state["predictor"], buf.getvalue(), "100% COTTON")

    @modal.enter(snap=False)
    def start_ocr(self):
        from services.api.main import _state

        _state["ocr"] = _LazyOcr()

    # The label keeps the URL the Yarnflow Worker already uses.
    @modal.asgi_app(label=f"{APP_NAME}-scanner", requires_proxy_auth=True)
    def serve(self):
        from services.api.main import app as api

        return api
