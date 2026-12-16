"""TexPilot scanner API.

    make api           # stub: every scan abstains; the app can build against it anywhere
    make api-scanner   # the real models, on the M3 (TEXPILOT_VISION=scanner)

Configuration is by environment (services/api/config.py). With the scanner, models load
at startup; if any fails, the server does not start. With the scanner, every answered scan
is also kept (services/api/store.py).
"""

from __future__ import annotations

import logging
import re
from contextlib import asynccontextmanager

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from services.api.config import Settings, browser_origins, build_ocr, build_predictor, build_store
from services.api.pipeline import run_scan
from services.api.qc import QCErrorBoundary, get_qc_predictor, qc_app
from services.api.roll import router as roll_router
from services.api.schemas import FlagModel, ScanResult, SpecResult
from services.api.spec import run_spec
from services.api.uploads import check_upload
from services.vision.errors import UnsupportedImage
from services.vision.imageio import decode_image
from services.vision.predictor import Predictor, StubPredictor

log = logging.getLogger(__name__)
_state: dict = {"predictor": StubPredictor(), "ocr": None, "model_version": "stub-0", "store": None}


def load_models(settings: Settings | None = None) -> None:
    """Load the predictor and warm QC. Idempotent: a host that loaded them earlier (the Modal
    memory snapshot, deployment/modal_scanner.py) is not loaded twice."""
    if _state.get("loaded"):
        return
    settings = settings or Settings.from_env()
    predictor, version = build_predictor(settings)
    _state.update(predictor=predictor, model_version=version, loaded=True)
    get_qc_predictor()  # warm: the fault model must not load inside the first QC request's deadline


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = Settings.from_env()
    load_models(settings)
    # Process-bound resources (OCR subprocess, store) may be supplied by the host; else build here.
    if _state["ocr"] is None:
        _state["ocr"] = build_ocr(settings)
    if _state["store"] is None:
        _state["store"] = build_store(settings)
    yield


app = FastAPI(title="TexPilot Scanner", version="0.2.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(browser_origins()),
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)
app.include_router(roll_router)
app.mount("/api/v2/qc", qc_app)
app.add_middleware(QCErrorBoundary, prefix="/api/v2/qc")


def get_predictor() -> Predictor:
    return _state["predictor"]


#: How a fault fabric may be spelled (memory bank names are ``[a-z0-9_.-]``; ``thresholds``
#: categories such as ``wfdd__grey``). Checked before the list, so a path, a dot-dot or a long
#: string is refused without reaching the model; the name itself never builds a file path.
FABRIC_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}")


def fault_fabrics() -> list[str]:
    """The fabrics the loaded fault model can score a scan for; [] without one (or the stub)."""
    names = getattr(get_predictor(), "fault_fabrics", None)
    if not callable(names):
        return []
    try:
        return [str(n) for n in names()]
    except Exception:  # noqa: BLE001 -- a broken listing hides the choice; scans still run
        log.exception("fault fabric list failed")
        return []


def check_fault_fabric(value: str | None) -> str | None:
    """The request's ``fault_fabric`` if the loaded model has it; None when absent or blank.

    Anything else is a 422 naming what this scanner has, so the app never scans with a
    fabric it did not mean (the detector would quietly fall back to its default)."""
    if value is None or not value.strip():
        return None
    name = value.strip()
    if not FABRIC_NAME.fullmatch(name):
        raise HTTPException(
            status_code=422,
            detail="fault_fabric must be one of the names GET /api/v1/fabrics lists",
        )
    known = fault_fabrics()
    if name in known:
        return name
    if not known:
        detail = f"unknown fault_fabric {name!r}: this scanner has no fabric choices"
    else:
        detail = f"unknown fault_fabric {name!r}; this scanner knows: {', '.join(known)}"
    raise HTTPException(status_code=422, detail=detail)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/v1/model")
def model_info() -> dict[str, str | bool]:
    """A healthy stub is not a loaded model. Let browser clients tell them apart."""
    version = _state["model_version"]
    ready = not isinstance(get_predictor(), StubPredictor) and "stub" not in version.lower()
    return {"ready": ready, "mode": "scanner" if ready else "stub", "model_version": version}


@app.get("/api/v1/fabrics")
def fabrics() -> dict[str, list[str] | str | None]:
    """Fabrics the fault model can be told a scan is of (``fault_fabric`` on POST /api/v1/scan),
    and the one a scan uses when it names none. Empty without a fault model or fabric choices."""
    names = fault_fabrics()
    fault = getattr(get_predictor(), "fault", None)
    default = getattr(fault, "fabric", None)
    return {"fabrics": names, "default": default if default in names else None}


@app.post("/api/v1/scan", response_model=ScanResult)
def scan(
    surface_image: UploadFile = File(...),
    label_image: UploadFile | None = File(default=None),
    label_text: str | None = Form(default=None),
    flat_fabric: bool = Form(default=False),
    fault_fabric: str | None = Form(default=None),
) -> ScanResult:
    """Scan a garment (or a fabric close-up), cross-checked against its care label.

    Set flat_fabric for a measured rectangle of cloth. It uses the entire photo for faults.
    ``label_image`` is read by server-side OCR; ``label_text``, if given, overrides it.
    ``fault_fabric`` picks one of GET /api/v1/fabrics for this scan's fault check; an unknown
    name is a 422. Undecodable images (e.g. HEIC) are a 422.
    """
    fabric = check_fault_fabric(fault_fabric)
    data = surface_image.file.read()
    label = label_image.file.read() if label_image is not None else None
    try:
        check_upload(data, "surface_image")
        try:
            decode_image(data, min_side=224)
        except UnsupportedImage as e:
            if "too small to read" in str(e):
                raise
        if label is not None:
            check_upload(label, "label_image")
        result = run_scan(
            get_predictor(),
            data,
            label_text,
            flat_fabric=flat_fabric,
            label_image=label,
            ocr=_state["ocr"],
            model_version=_state["model_version"],
            fault_fabric=fabric,
        )
    except UnsupportedImage as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    if _state["store"] is not None:
        try:
            _state["store"].save(result, data, label, label_text)
        except Exception as e:  # noqa: BLE001 -- a lost record must not cost the verdict
            log.exception("scan %s was not saved", result.scan_id)
            result.flags.append(
                FlagModel(
                    code="NOT_SAVED",
                    message=f"This scan was not recorded ({type(e).__name__}); see the server log.",
                    severity="info",
                )
            )
    return result


@app.post("/api/v1/spec", response_model=SpecResult)
def spec(
    scan_image: UploadFile = File(...),
    dpi: float | None = Form(default=None),
    construction: str = Form(default="woven"),
    gsm: float | None = Form(default=None),
    oz: float | None = Form(default=None),
    label_image: UploadFile | None = File(default=None),
    label_text: str | None = Form(default=None),
    card_mm: float | None = Form(default=None),
) -> SpecResult:
    """Yarn to order for a fabric scanned flat at a known dpi, or photographed with the printed
    card on it (services/api/spec.py).

    Sync on purpose: the measurement takes a second or two of CPU, so it runs in the
    threadpool instead of blocking scans. Unusable input (no scale, absurd weight) is a 422.
    """
    data = scan_image.file.read()
    label = label_image.file.read() if label_image is not None else None
    try:
        check_upload(data, "scan_image")
        if label is not None:
            check_upload(label, "label_image")
        return run_spec(
            data,
            dpi=dpi,
            construction=construction,
            gsm=gsm,
            oz=oz,
            label_text=label_text,
            label_image=label,
            ocr=_state["ocr"],
            card_mm=card_mm,
        )
    except UnsupportedImage as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
