"""Edge cases of the scan path: odd uploads, odd photo sizes, odd fault maps, the wire contract,
concurrency and what the fault score does and does not mean.

No real model runs here (no torch, no weights). The scanner is built from fakes and the fault
network is a stub: anomaly = red channel / 255, unless a test passes its own map. Every fixture
is made in code. Tests that need the real models live in the ``slow`` files and are skipped
without torch.
"""

from __future__ import annotations

import base64
import io
import json
import struct
import threading
import time
import zlib
from concurrent.futures import ThreadPoolExecutor

import pytest

np = pytest.importorskip("numpy")
Image = pytest.importorskip("PIL.Image")
pytest.importorskip("cv2")
pytest.importorskip("scipy")

from fastapi.testclient import TestClient  # noqa: E402

from services.api import main  # noqa: E402
from services.api.schemas import ScanResult, SpecResult  # noqa: E402
from services.api.spec import run_spec  # noqa: E402
from services.api.store import ScanStore  # noqa: E402
from services.vision.errors import UnsupportedImage  # noqa: E402
from services.vision.fabric_presence import FabricPresence  # noqa: E402
from services.vision.fault import MAX_REGIONS, MAX_TILES, TILE, FaultDetector  # noqa: E402
from services.vision.garment import Detection  # noqa: E402
from services.vision.imageio import decode_image  # noqa: E402
from services.vision.predictor import HeadOutput, StubPredictor, VisionOutput  # noqa: E402
from services.vision.quality import capture_quality  # noqa: E402
from services.vision.scanner import ScannerPredictor  # noqa: E402

client = TestClient(main.app, raise_server_exceptions=False)
STUB_JPEG = b"\xff\xd8\xff\xe0 stub never decodes this"


# ---------------------------------------------------------------- fixtures made in code


def enc(im, fmt: str, **kw) -> bytes:
    buf = io.BytesIO()
    im.save(buf, format=fmt, **kw)
    return buf.getvalue()


def fabric(h: int = 300, w: int = 400, seed: int = 0) -> np.ndarray:
    """Plain-weave-like texture: a fine sinusoidal grid plus noise, mid grey, red kept low so the
    stub fault map (red / 255) stays near 0.12 on good cloth."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:h, 0:w]
    grid = 12 * np.sin(x * 2 * np.pi / 6) * np.sin(y * 2 * np.pi / 6)
    base = 110 + grid + rng.normal(0, 4, (h, w))
    img = np.dstack([base * 0.28, base, base]).clip(0, 255).astype(np.uint8)
    return img


def with_defect(img: np.ndarray, x0: int, y0: int, x1: int, y1: int, red: int = 255):
    out = img.copy()
    out[y0:y1, x0:x1, 0] = red
    return out


def png_header(w: int, h: int) -> bytes:
    """A PNG whose header claims w x h; the pixel data is not there (decoding it would fail)."""

    def chunk(kind, data):
        return (
            struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
        )

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(b"\x00" * 64))
        + chunk(b"IEND", b"")
    )


def exif_jpeg(stored: np.ndarray, orientation: int, fmt: str = "JPEG") -> bytes:
    exif = Image.Exif()
    exif[0x0112] = orientation
    kw = {"quality": 95} if fmt == "JPEG" else {}
    return enc(Image.fromarray(stored), fmt, exif=exif.tobytes(), **kw)


# ------------------------------------------------------------------- stub models


def model_dir(tmp_path, **extra):
    d = tmp_path / "fault"
    d.mkdir(parents=True, exist_ok=True)
    cfg = {
        "backbone": "vit_s",
        "image_size": 392,
        "thresholds": {"default": 0.5},
        "version": "edge-1",
    } | extra
    (d / "config.json").write_text(json.dumps(cfg))
    (d / "weights.pt").write_bytes(b"x")
    return d


class StubFault(FaultDetector):
    """FaultDetector with the network replaced by ``score_fn(tile) -> HxW map``."""

    def __init__(self, d, score_fn=None):
        super().__init__(d, "cpu")
        self.tiles: list[tuple[int, int]] = []
        self.score_fn = score_fn or (lambda t: t[:, :, 0].astype(np.float32) / 255.0)
        self._lock = threading.Lock()

    def _load_model(self):
        return None

    def _score_tiles(self, tiles):
        with self._lock:
            self.tiles += [t.shape[:2] for t in tiles]
        return [np.asarray(self.score_fn(t), np.float32) for t in tiles]


class Det:
    name, default_min_score = "fake", 0.3

    def __init__(self, boxes=None):
        self.boxes = boxes or []

    def detect(self, image):
        return [Detection("pants", 0.9, b) for b in self.boxes]


class Crop:
    def views(self, image, mask):
        return [image]


class Heads:
    def __init__(self, features=None):
        self._features = features

    def predict(self, views, **_):
        return VisionOutput(HeadOutput("denim", 0.9, [("denim", 0.9)]), None, None)

    def features(self, images):
        return self._features


def scanner(fault=None, boxes=None, presence=None, features=None):
    return ScannerPredictor(
        Det(boxes),
        None,
        Crop(),
        Heads(features),
        whole_photo=True,
        fault=fault,
        fabric_presence=presence,
    )


@pytest.fixture
def state():
    saved = dict(main._state)
    yield main._state
    main._state.clear()
    main._state.update(saved)


def scan(data: bytes, name="a.jpg", ctype="image/jpeg", **form):
    files = {"surface_image": (name, data, ctype)}
    return client.post("/api/v1/scan", files=files, data={k: str(v) for k, v in form.items()})


def valid(r) -> ScanResult:
    assert r.status_code == 200, r.text
    return ScanResult.model_validate(r.json())


def box_ok(box) -> bool:
    x0, y0, x1, y1 = box
    return 0.0 <= x0 < x1 <= 1.0 and 0.0 <= y0 < y1 <= 1.0


# ===================================================== 1. uploads: formats and decoding

RNG_IMG = Image.fromarray(np.random.default_rng(0).integers(0, 255, (300, 400, 3), np.uint8))


def _animated_gif():
    return enc(RNG_IMG, "GIF", save_all=True, append_images=[RNG_IMG.rotate(90)], duration=50)


FORMATS = {
    "cmyk_jpeg": lambda: enc(RNG_IMG.convert("CMYK"), "JPEG"),
    "progressive_jpeg": lambda: enc(RNG_IMG, "JPEG", progressive=True),
    "grayscale_png": lambda: enc(RNG_IMG.convert("L"), "PNG"),
    "palette_png_transparency": lambda: enc(RNG_IMG.convert("P"), "PNG", transparency=0),
    "rgba_png": lambda: enc(RNG_IMG.convert("RGBA"), "PNG"),
    "la_png": lambda: enc(RNG_IMG.convert("LA"), "PNG"),
    "one_bit_png": lambda: enc(RNG_IMG.convert("1"), "PNG"),
    "animated_gif": _animated_gif,
    "webp": lambda: enc(RNG_IMG, "WEBP"),
    "tiff": lambda: enc(RNG_IMG, "TIFF"),
    "bmp": lambda: enc(RNG_IMG, "BMP"),
}


@pytest.mark.parametrize("kind", sorted(FORMATS))
def test_every_supported_format_decodes_to_upright_rgb(kind):
    out = decode_image(FORMATS[kind]())
    assert out.shape == (300, 400, 3) and out.dtype == np.uint8
    assert 100 < out.mean() < 155  # the random image's mean, not black or white


@pytest.mark.parametrize("kind", sorted(FORMATS))
def test_every_supported_format_scans_through_the_api(state, kind):
    state["predictor"] = scanner()
    body = valid(scan(FORMATS[kind](), name=f"x.{kind}"))
    assert body.structure.label == "denim"


def test_transparent_pixels_become_white_not_black():
    rgba = np.zeros((300, 300, 4), np.uint8)  # fully transparent black
    out = decode_image(enc(Image.fromarray(rgba, "RGBA"), "PNG"))
    assert (out == 255).all()


def test_animated_gif_uses_the_first_frame():
    first = np.asarray(Image.open(io.BytesIO(_animated_gif())).convert("RGB"))
    assert np.array_equal(decode_image(_animated_gif()), first)


@pytest.mark.parametrize("fmt", ["PNG", "TIFF"])
def test_16_bit_greyscale_is_scaled_not_clipped_to_white(fmt):
    # Regression: Pillow's convert clips 16-bit greyscale at 255, so this decoded as all white.
    a16 = np.full((300, 400), 30000, np.uint16)
    data = enc(Image.fromarray(a16), fmt)
    assert Image.open(io.BytesIO(data)).mode.startswith("I;16")
    out = decode_image(data)
    assert out.shape == (300, 400, 3)
    assert out.mean() == pytest.approx(30000 / 257, abs=1)


def test_16_bit_rgb_png_was_already_right():
    import cv2

    ok, png = cv2.imencode(".png", np.full((300, 400, 3), 30000, np.uint16))
    assert decode_image(png.tobytes()).mean() == pytest.approx(117, abs=1)


def test_float_tiff_is_a_known_limit():
    # Mode "F" (32-bit float) is not rescaled: 0..1 floats decode black. No phone or scanner
    # the project targets writes these; kept here so a change is deliberate.
    data = enc(Image.fromarray(np.full((300, 400), 0.5, np.float32)), "TIFF")
    assert decode_image(data).max() == 0


@pytest.mark.parametrize(
    "data, message",
    [
        (b"", "is empty"),
        (b"hello, this is a text file renamed to .jpg", "is not a JPEG, PNG"),
        (b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj", "is not a JPEG, PNG"),
        (b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic", "HEIC/HEIF"),
        (b"\x00\x00\x00\x1cftypavif\x00\x00\x00\x00avifmif1", "HEIC/HEIF"),
        (b"\x00\x00\x00\x18ftypmif1\x00\x00\x00\x00mif1heic", "HEIC/HEIF"),
    ],
    ids=["zero-byte", "text-as-jpg", "pdf", "heic", "avif", "heif-mif1"],
)
def test_non_images_are_a_clear_422_in_every_mode(state, data, message):
    for predictor in (StubPredictor(), scanner()):
        state["predictor"] = predictor
        r = scan(data)
        assert r.status_code == 422 and message in r.json()["detail"]
        assert "Traceback" not in r.text


def test_heic_message_tells_the_user_how_to_fix_it():
    r = scan(b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic", name="a.heic")
    assert "Most Compatible" in r.json()["detail"]


def test_truncated_jpeg_is_422_with_the_scanner(state):
    data = enc(RNG_IMG, "JPEG")[:2000]
    with pytest.raises(UnsupportedImage, match="truncated"):
        decode_image(data)
    state["predictor"] = scanner()
    r = scan(data)
    assert r.status_code == 422 and "cannot decode image" in r.json()["detail"]


def test_truncated_jpeg_with_the_stub_abstains_known_limit(state):
    # The API only rejects "too small" before the predictor; the stub never decodes, so a corrupt
    # JPEG with a valid signature abstains (200) in stub mode and is a 422 with the scanner.
    state["predictor"] = StubPredictor()
    body = valid(scan(enc(RNG_IMG, "JPEG")[:2000]))
    assert body.verdict.value == "INSUFFICIENT_EVIDENCE"


@pytest.mark.parametrize("w, h, ok", [(1, 1, False), (223, 500, False), (224, 224, True)])
def test_minimum_side_is_224(state, w, h, ok):
    state["predictor"] = scanner()
    r = scan(enc(Image.new("RGB", (w, h), "gray"), "PNG"), name="a.png", ctype="image/png")
    if ok:
        valid(r)
    else:
        assert r.status_code == 422 and "too small" in r.json()["detail"]


def test_decompression_bomb_header_is_rejected_without_decoding(state):
    state["predictor"] = scanner()
    t = time.perf_counter()
    r = scan(png_header(60000, 60000), name="bomb.png", ctype="image/png")
    assert r.status_code == 422 and "too large" in r.json()["detail"]
    assert time.perf_counter() - t < 2


def test_png_between_pillows_warning_and_error_limits_is_rejected():
    # Regression: Pillow only warns from 89 MP to 179 MP; a real 108 MP PNG decoded at 1.2 GB.
    with pytest.raises(UnsupportedImage, match="too large to decode safely: 10000x10000"):
        decode_image(png_header(10000, 10000))


def test_large_jpeg_is_decoded_at_reduced_scale(monkeypatch):
    # Regression for memory: a 12000x9000 JPEG took ~820 MB and 1 s per decode (the API decodes
    # twice). JPEG DCT scaling now decodes it at 1/4; 12 MP phone photos are unchanged.
    from PIL import JpegImagePlugin

    sizes = []
    real = JpegImagePlugin.JpegImageFile.draft

    def spy(self, mode, size):
        out = real(self, mode, size)
        sizes.append(self.size)
        return out

    monkeypatch.setattr(JpegImagePlugin.JpegImageFile, "draft", spy)
    big = enc(Image.new("RGB", (6400, 4800), (120, 60, 30)), "JPEG", quality=80)
    out = decode_image(big, min_side=224)
    assert out.shape == (1200, 1600, 3)
    assert sizes[-1] == (3200, 2400)  # decoded at half scale, not 30 MP
    phone = enc(Image.new("RGB", (4032, 3024), "gray"), "JPEG")
    decode_image(phone)
    assert sizes[-1] == (4032, 3024)  # a 12 MP phone photo is decoded in full, as before


def test_draft_does_not_break_the_minimum_side_check():
    tall = enc(Image.new("RGB", (5000, 230), "gray"), "JPEG")
    assert decode_image(tall, min_side=224).shape == (74, 1600, 3)


def test_extreme_aspect_ratio_scans_and_boxes_stay_in_range(state, tmp_path):
    # 5000x230 passes the 224 check on the original but the model sees 1600x74: a design limit.
    img = fabric(230, 5000)
    img = with_defect(img, 2400, 80, 2600, 150)
    state["predictor"] = scanner(StubFault(model_dir(tmp_path)))
    body = valid(scan(enc(Image.fromarray(img), "PNG"), name="a.png"))
    assert body.fault is not None and body.fault.is_fault
    assert all(box_ok(r.box) for r in body.fault.regions)
    x0, _, x1, _ = body.fault.regions[0].box
    assert x0 == pytest.approx(2400 / 5000, abs=0.01) and x1 == pytest.approx(2600 / 5000, abs=0.01)


# ------------------------------------------------------- EXIF orientation (upright coords)

STORED = with_defect(fabric(300, 400), 200, 100, 260, 160)  # defect x 200-260, y 100-160 stored


@pytest.mark.parametrize("fmt", ["JPEG", "PNG"])
@pytest.mark.parametrize("orientation, k", [(6, -1), (8, 1), (3, 2)])
def test_exif_orientation_is_decoded_upright(fmt, orientation, k):
    out = decode_image(exif_jpeg(STORED, orientation, fmt))
    expected = np.rot90(STORED, k)  # 6: rotate 90 cw to display, 8: 90 ccw, 3: 180
    assert out.shape == expected.shape
    assert np.abs(out.astype(int) - expected.astype(int)).mean() < 3  # JPEG noise only


@pytest.mark.parametrize(
    "orientation, box",
    [
        # stored 400x300 -> upright 300x400. 90 cw: upright x = 299 - stored y, y = stored x.
        (6, (140 / 300, 200 / 400, 200 / 300, 260 / 400)),
        # 90 ccw: upright x = stored y, y = 399 - stored x.
        (8, (100 / 300, 140 / 400, 160 / 300, 200 / 400)),
    ],
)
def test_fault_regions_are_in_upright_photo_coordinates(state, tmp_path, orientation, box):
    state["predictor"] = scanner(StubFault(model_dir(tmp_path)))
    body = valid(scan(exif_jpeg(STORED, orientation), flat_fabric="true"))
    [region] = body.fault.regions
    assert region.box == pytest.approx(box, abs=0.01)
    heat = Image.open(io.BytesIO(base64.b64decode(body.fault.heatmap_png_b64)))
    assert heat.size == (300, 400)  # the overlay is upright too


# ===================================================== capture quality


def test_blurry_photo_measures_less_sharp_than_a_sharp_one():
    import cv2

    sharp = fabric(600, 800)
    blurry = cv2.GaussianBlur(sharp, (0, 0), 4)
    assert capture_quality(blurry, None)["blur"] < capture_quality(sharp, None)["blur"] / 5


@pytest.mark.parametrize(
    "level, exposure", [(15, "under"), (240, "over"), (128, "ok")], ids=["dark", "bright", "ok"]
)
def test_exposure(level, exposure):
    img = np.full((300, 400, 3), level, np.uint8)
    assert capture_quality(img, None)["exposure"] == exposure


def test_glare_spot_over_5_percent_is_over_and_under_is_ok_known_limit():
    img = fabric()
    big = img.copy()
    big[:90, :90] = 255  # 6.75 % blown out
    assert capture_quality(big, None)["exposure"] == "over"
    small = img.copy()
    small[:40, :40] = 255  # 1.3 %: a glare spot that can hide a fault is not reported (by rule)
    assert capture_quality(small, None)["exposure"] == "ok"


def test_garment_box_past_the_frame_is_clamped():
    # Regression: detectors return boxes a few pixels outside the photo. A negative edge wrapped
    # around in the slice, so blur and exposure were measured on a 2-pixel strip.
    img = fabric(300, 400)
    img[:, 396:] = 255  # a white strip at the right edge only
    out = capture_quality(img, (-0.005, 0.0, 1.0, 1.0))
    assert out == capture_quality(img, (0.0, 0.0, 1.0, 1.0))
    assert out["exposure"] == "ok"


def test_one_pixel_high_photo_does_not_crash_quality():
    # Regression: the 512-wide sharpness copy of a 1600x1 photo had height 0 (cv2 error).
    out = capture_quality(np.full((1, 1600, 3), 128, np.uint8), None)
    assert out["exposure"] == "ok"


# ===================================================== fault map plumbing


@pytest.mark.parametrize(
    "h, w",
    [(1, 1), (2, 3), (230, 5000), (391, 393), (393, 785), (785, 393), (1201, 1599), (74, 1600)],
)
def test_odd_sizes_tile_stitch_and_encode(tmp_path, h, w):
    img = fabric(h, w)
    img = with_defect(img, w // 2, h // 2, w // 2 + 1, h // 2 + 1)
    det = StubFault(model_dir(tmp_path))
    out = det.detect(img, None)
    assert 1 <= len(det.tiles) <= MAX_TILES
    assert all(th <= TILE and tw <= TILE for th, tw in det.tiles)
    assert np.isfinite(out.score) and np.isfinite(out.threshold)
    assert all(box_ok(r.box) for r in out.regions)
    heat = Image.open(io.BytesIO(base64.b64decode(out.heatmap_png_b64)))
    assert heat.format == "PNG" and max(heat.size) <= 512 and min(heat.size) >= 1
    if max(h, w) > 1:
        assert heat.size[0] / heat.size[1] == pytest.approx(w / h, rel=0.1, abs=1 / min(h, w))


def test_region_boxes_never_leave_0_1_on_any_photo_size(tmp_path):
    # Regression: float rounding put a box edge at 1.0000000000000002 on e.g. 1918x951.
    det = StubFault(model_dir(tmp_path), lambda t: np.ones(t.shape[:2], np.float32))
    rng = np.random.default_rng(1)
    sizes = [(1918, 951), (2279, 967), (2018, 1890)] + [
        tuple(rng.integers(1, 2500, 2)) for _ in range(60)
    ]
    for h, w in sizes:
        out = det.detect(np.zeros((h, w, 3), np.uint8), None)
        assert out.regions and all(box_ok(r.box) for r in out.regions), (h, w)
        x0, y0 = rng.random(2) * 0.5
        out = det.detect(np.zeros((h, w, 3), np.uint8), (x0, y0, x0 + 0.5, y0 + 0.5))
        assert all(box_ok(r.box) for r in out.regions), (h, w)


@pytest.mark.parametrize("bad", [np.nan, np.inf, -np.inf])
@pytest.mark.parametrize("gate", [None, 0.2])
def test_non_finite_map_is_a_model_failure_not_a_score(tmp_path, bad, gate):
    # Regression: NaN reached the API as "score": null (the contract says a number), inf as a
    # FAULT_DETECTED flag with "score inf".
    def fn(t):
        m = t[:, :, 0].astype(np.float32) / 255.0
        m[0, 0] = bad
        return m

    extra = {} if gate is None else {"max_map_median": gate}
    with pytest.raises(ValueError, match="NaN or infinite"):
        StubFault(model_dir(tmp_path, **extra), fn).detect(fabric(), None)


def test_non_finite_map_abstains_on_the_fault_stage_through_the_api(state, tmp_path):
    fault = StubFault(model_dir(tmp_path), lambda t: np.full(t.shape[:2], np.nan, np.float32))
    state["predictor"] = scanner(fault)
    r = scan(enc(Image.fromarray(fabric()), "PNG"), name="a.png")
    body = valid(r)
    assert body.fault is None and body.structure.label == "denim"
    assert {"code": "COMPONENT_FAILED", "message": "fault detector failed: ValueError",
            "severity": "info"} in [f.model_dump() for f in body.flags]  # fmt: skip
    assert "NaN" not in r.text and "null," not in r.text.split('"fault"')[0][-5:]


def test_all_zero_map_is_no_fault(tmp_path):
    out = StubFault(model_dir(tmp_path), lambda t: np.zeros(t.shape[:2])).detect(fabric(), None)
    assert (out.score, out.is_fault, out.regions, out.reference) == (0.0, False, (), "trained")


def test_constant_map_on_the_trained_rule_flags_the_whole_crop(tmp_path):
    out = StubFault(model_dir(tmp_path), lambda t: np.full(t.shape[:2], 0.7)).detect(fabric(), None)
    assert out.is_fault and len(out.regions) == 1
    assert out.regions[0].box == pytest.approx((0, 0, 1, 1))


def test_constant_map_on_the_self_relative_rule_flags_nothing(tmp_path):
    # MAD = 0, so the threshold equals the median; the test is strict (>), so nothing is flagged.
    d = model_dir(tmp_path, max_map_median=0.2)
    out = StubFault(d, lambda t: np.full(t.shape[:2], 0.7)).detect(fabric(), None)
    assert out.reference == "self_relative"
    assert out.threshold == pytest.approx(0.7) and not out.is_fault and out.regions == ()


def test_mad_zero_plus_any_bump_is_flagged_known_limit(tmp_path):
    # Known limit: when over half the map is exactly the median (MAD = 0), any pixel above it is
    # "infinitely" unusual, however small the bump. Real float maps do not tie like this; a model
    # that quantises its map (fp16, uint8) could. Not changed: the fix needs a floor on the
    # spread that has to be measured on real maps first.
    def fn(t):
        m = np.full(t.shape[:2], 0.47, np.float32)
        m[50, 50] = 0.4701
        return m

    out = StubFault(model_dir(tmp_path, max_map_median=0.2), fn).detect(fabric(), None)
    assert out.reference == "self_relative" and out.is_fault
    assert out.score - out.threshold < 1e-3


def test_negative_maps_keep_their_true_maximum(tmp_path):
    # Regression: the stitch started from zeros, so an all-negative map scored 0.0.
    out = StubFault(model_dir(tmp_path), lambda t: np.full(t.shape[:2], -1.0)).detect(
        fabric(), None
    )
    assert out.score == -1.0 and not out.is_fault


def test_many_defects_give_at_most_five_regions_strongest_first(tmp_path):
    img = fabric(600, 800)
    for i, red in enumerate((200, 210, 220, 230, 240, 250, 255)):
        x = 40 + i * 105
        img = with_defect(img, x, 250, x + 30, 280, red)
    out = StubFault(model_dir(tmp_path)).detect(img, None)
    assert len(out.regions) == MAX_REGIONS
    scores = [r.score for r in out.regions]
    assert scores == sorted(scores, reverse=True) and scores[0] == pytest.approx(1.0)
    assert all(box_ok(r.box) for r in out.regions)


@pytest.mark.parametrize("where", ["left", "right", "top", "bottom", "corner"])
def test_defect_touching_the_photo_edge_stays_in_range(tmp_path, where):
    h, w = 300, 400
    spans = {
        "left": (0, 100, 30, 160),
        "right": (370, 100, 400, 160),
        "top": (180, 0, 240, 25),
        "bottom": (180, 275, 240, 300),
        "corner": (370, 275, 400, 300),
    }
    x0, y0, x1, y1 = spans[where]
    out = StubFault(model_dir(tmp_path)).detect(with_defect(fabric(h, w), x0, y0, x1, y1), None)
    [region] = out.regions
    assert box_ok(region.box)
    assert region.box == pytest.approx((x0 / w, y0 / h, x1 / w, y1 / h), abs=0.01)


def test_partial_cloth_scores_only_the_garment_box(tmp_path):
    # Half the frame is background (a bright table: would be a fault for the stub map).
    img = fabric(300, 400)
    img[:, :200] = (250, 250, 250)
    img = with_defect(img, 300, 100, 340, 140)
    det = StubFault(model_dir(tmp_path))
    out = det.detect(img, (0.5, 0.0, 1.0, 1.0))
    [region] = out.regions
    assert region.box == pytest.approx((300 / 400, 100 / 300, 340 / 400, 140 / 300), abs=0.01)
    whole = StubFault(model_dir(tmp_path / "w")).detect(img, None)
    assert any(r.box[0] == 0.0 for r in whole.regions)  # without the box the table is flagged


def test_box_past_the_frame_is_clamped_for_the_fault_check(tmp_path):
    img = with_defect(fabric(), 200, 100, 260, 160)
    out = StubFault(model_dir(tmp_path)).detect(img, (-0.2, -0.1, 1.3, 1.2))
    [region] = out.regions
    assert region.box == pytest.approx((0.5, 1 / 3, 0.65, 160 / 300), abs=0.01)


@pytest.mark.parametrize(
    "pattern",
    ["stripes", "checks", "print", "uniform"],
)
def test_patterned_and_uniform_fabric_give_valid_output(tmp_path, pattern):
    h, w = 480, 640
    y, x = np.mgrid[0:h, 0:w]
    if pattern == "stripes":
        g = np.where((x // 12) % 2 == 0, 60, 120)
    elif pattern == "checks":
        g = np.where(((x // 40) + (y // 40)) % 2 == 0, 40, 110)
    elif pattern == "print":
        g = 80 + 30 * np.sin(x / 9.0) * np.cos(y / 13.0) + 20 * np.sin((x + y) / 23.0)
    else:
        g = np.full((h, w), 90.0)
    img = np.dstack([g * 0.3, g, g]).clip(0, 255).astype(np.uint8)
    out = StubFault(model_dir(tmp_path)).detect(img, None)
    assert np.isfinite(out.score) and not out.is_fault and out.regions == ()
    spotted = with_defect(img, 300, 200, 330, 230)
    out = StubFault(model_dir(tmp_path / "s")).detect(spotted, None)
    assert out.is_fault and len(out.regions) == 1


# ------------------------------------------------------ FaultDetector misconfiguration


@pytest.mark.parametrize(
    "breakage, error",
    [
        ("no-folder", FileNotFoundError),
        ("no-config", FileNotFoundError),
        ("bad-json", ValueError),
        ("no-version", KeyError),
        ("no-thresholds", KeyError),
        ("empty-thresholds", ValueError),
        ("no-weights", FileNotFoundError),
    ],
)
def test_misconfigured_fault_folder_fails_loudly_at_startup(tmp_path, breakage, error):
    d = model_dir(tmp_path)
    cfg = json.loads((d / "config.json").read_text())
    if breakage == "no-folder":
        d = tmp_path / "missing"
    elif breakage == "no-config":
        (d / "config.json").unlink()
    elif breakage == "bad-json":
        (d / "config.json").write_text("{not json")
    elif breakage == "no-weights":
        (d / "weights.pt").unlink()
    else:
        key = {"no-version": "version", "no-thresholds": "thresholds"}.get(breakage)
        if key:
            del cfg[key]
        else:
            cfg["thresholds"] = {}
        (d / "config.json").write_text(json.dumps(cfg))
    with pytest.raises(error):
        StubFault(d)


def test_misconfigured_fault_model_serves_the_scanner_without_it(monkeypatch, tmp_path):
    import services.api.config as config
    import services.vision.runtime as runtime
    import services.vision.scanner as scanner_module

    calls = []

    class P:
        heads = type("H", (), {"version": 8, "custom": ()})()
        fault = None

    def build(bundle, detector, device, fault_dir=None):
        calls.append(fault_dir)
        if fault_dir is not None:
            StubFault(fault_dir)  # raises: the folder is missing
        return P()

    monkeypatch.setattr(runtime, "pick_device", lambda d: "cpu")
    monkeypatch.setattr(scanner_module, "build_scanner", build)
    settings = config.Settings(vision="scanner", fault_model=tmp_path / "missing")
    predictor, version = config.build_predictor(settings)
    assert calls == [tmp_path / "missing", None] and "fault=" not in version


# ===================================================== non-fabric photos


def street_scene() -> np.ndarray:
    img = np.zeros((480, 640, 3), np.uint8)
    img[:240] = (135, 190, 235)  # sky
    img[240:] = (70, 70, 70)  # road
    img[150:300, 100:250] = (180, 40, 40)  # a red "bus"
    img[320:340, ::40] = 255  # lane marks
    return img


def face_like() -> np.ndarray:
    img = np.full((480, 480, 3), 230, np.uint8)
    y, x = np.mgrid[0:480, 0:480]
    img[((x - 240) ** 2) / 150**2 + ((y - 240) ** 2) / 200**2 < 1] = (224, 172, 140)
    for cx in (190, 290):
        img[(x - cx) ** 2 + (y - 200) ** 2 < 15**2] = (40, 30, 30)
    img[320:330, 200:280] = (150, 60, 60)
    return img


@pytest.mark.parametrize("make", [street_scene, face_like, lambda: np.full((400, 400, 3), 200)])
def test_non_fabric_with_the_stub_abstains(state, make):
    state["predictor"] = StubPredictor()
    body = valid(scan(enc(Image.fromarray(np.uint8(make())), "PNG"), name="a.png"))
    assert body.verdict.value == "INSUFFICIENT_EVIDENCE" and body.structure is None


def test_fabric_presence_rejection_returns_only_no_fabric_found(state, tmp_path):
    fault = StubFault(model_dir(tmp_path))
    presence = FabricPresence(np.array([1.0, 0.0, 0.0]), 0.0, 0.5)
    state["predictor"] = scanner(fault, presence=presence, features=np.array([[0.0, 1.0, 0.0]]))
    body = valid(scan(enc(Image.fromarray(street_scene()), "PNG"), name="a.png",
                      label_text="100% COTTON"))  # fmt: skip
    assert body.verdict.value == "INSUFFICIENT_EVIDENCE"
    assert [f.code for f in body.flags] == ["NO_FABRIC_FOUND"]
    assert body.fault is None and fault.tiles == []  # the fault model never ran


def test_fabric_presence_failure_abstains_with_a_reason(state):
    presence = FabricPresence(np.array([1.0, 0.0, 0.0]), 0.0, 0.5)
    state["predictor"] = scanner(presence=presence, features=np.zeros((1, 3)))  # zero norm
    body = valid(scan(enc(Image.fromarray(face_like()), "PNG"), name="a.png"))
    assert body.verdict.value == "INSUFFICIENT_EVIDENCE" and body.structure is None
    assert [f.message for f in body.flags] == ["fabric presence failed: ValueError"]


# ===================================================== 2. API contract


def test_missing_surface_image_is_fastapis_422_shape():
    r = client.post("/api/v1/scan", data={"label_text": "100% COTTON"})
    assert r.status_code == 422
    [err] = r.json()["detail"]
    assert err["type"] == "missing" and err["loc"] == ["body", "surface_image"]


@pytest.mark.parametrize(
    "kwargs",
    [
        {"files": {"image": ("a.jpg", STUB_JPEG, "image/jpeg")}},
        {"json": {"surface_image": "abc"}},
        {"data": {"surface_image": "abc"}},
    ],
    ids=["wrong-field-name", "json-body", "text-not-file"],
)
def test_wrong_request_shapes_are_422(kwargs):
    r = client.post("/api/v1/scan", **kwargs)
    assert r.status_code == 422 and isinstance(r.json()["detail"], list)


@pytest.mark.parametrize("path", ["/api/v1/scan", "/api/v1/spec"])
def test_get_on_post_routes_is_405(path):
    assert client.get(path).status_code == 405


def test_model_endpoint_says_not_ready_in_stub_mode(state):
    state.update(predictor=StubPredictor(), model_version="stub-0")
    assert client.get("/api/v1/model").json() == {
        "ready": False,
        "mode": "stub",
        "model_version": "stub-0",
    }


def test_label_text_just_under_1_mib_parses_and_over_it_is_400(state):
    state["predictor"] = StubPredictor()
    head = "60% COTTON 40% POLYESTER "
    t = time.perf_counter()
    body = valid(scan(STUB_JPEG, label_text=head + "x" * (1024 * 1024 - 100)))
    assert time.perf_counter() - t < 10  # ~1.5 s here; bounded by the part limit below
    assert {f.name for f in body.stated_composition.fibers} == {"cotton", "polyester"}
    # Starlette's default 1 MiB limit on a form field: a 400, not a 500 or a hang.
    r = scan(STUB_JPEG, label_text=head + "x" * (1024 * 1024 + 10))
    assert r.status_code == 400 and "maximum size" in r.json()["detail"]


@pytest.mark.parametrize(
    "text, fibres",
    [
        ("60% COTTON 🧵 40% POLYESTER", {"cotton", "polyester"}),
        ("‮60% COTTON 40% POLYESTER", {"cotton", "polyester"}),  # RTL override
        ("60% ALGODÓN 40% POLIÉSTER", {"cotton", "polyester"}),
        ("60% قطن 40% POLYESTER", set()),  # Arabic fibre name: not read, so it abstains
        ("60％ COTTON 40％ POLYESTER", set()),  # full-width percent: not read
        ("\x00\x00", set()),
    ],
)
def test_unicode_label_text(state, text, fibres):
    state["predictor"] = StubPredictor()
    body = valid(scan(STUB_JPEG, label_text=text))
    assert {f.name for f in body.stated_composition.fibers} == fibres
    if not fibres:
        assert "LABEL_TEXT_UNREADABLE" in {f.code for f in body.flags}


@pytest.mark.parametrize(
    "value, expected",
    [("yes", True), ("1", True), ("true", True), ("on", True), ("no", False), ("0", False),
     ("false", False), ("", False)],
)  # fmt: skip
def test_flat_fabric_form_values(state, value, expected):
    state["predictor"] = StubPredictor()
    assert valid(scan(STUB_JPEG, flat_fabric=value)).flat_fabric is expected


def test_flat_fabric_nonsense_is_422():
    r = scan(STUB_JPEG, flat_fabric="maybe")
    assert r.status_code == 422 and r.json()["detail"][0]["loc"] == ["body", "flat_fabric"]


def test_corrupt_label_image_rejects_the_whole_scan_known_limit(state):
    # A label upload that is not an image at all is a 422 for the whole scan, though the surface
    # photo is fine; a label that is an image but cannot be read only adds LABEL_UNREADABLE.
    state["predictor"] = StubPredictor()
    files = {
        "surface_image": ("a.jpg", STUB_JPEG, "image/jpeg"),
        "label_image": ("l.jpg", b"not an image", "image/jpeg"),
    }
    r = client.post("/api/v1/scan", files=files)
    assert r.status_code == 422 and r.json()["detail"].startswith("label_image")


def test_truncated_label_image_only_flags_label_unreadable(state):
    state.update(predictor=scanner(), ocr=object())
    files = {
        "surface_image": ("a.png", enc(Image.fromarray(fabric()), "PNG"), "image/png"),
        "label_image": ("l.jpg", enc(RNG_IMG, "JPEG")[:1500], "image/jpeg"),
    }
    body = valid(client.post("/api/v1/scan", files=files))
    assert "LABEL_UNREADABLE" in {f.code for f in body.flags}
    assert body.structure.label == "denim"


class Recorder:
    def __init__(self):
        self.seen = []

    def predict(self, image_bytes, *, flat_fabric=False):
        self.seen.append(image_bytes)
        return VisionOutput(None, None, None)


def test_two_surface_images_the_last_one_is_used_known_limit(state):
    rec = Recorder()
    state["predictor"] = rec
    files = [
        ("surface_image", ("a.jpg", STUB_JPEG + b"first", "image/jpeg")),
        ("surface_image", ("b.jpg", STUB_JPEG + b"second", "image/jpeg")),
    ]
    valid(client.post("/api/v1/scan", files=files))
    assert rec.seen == [STUB_JPEG + b"second"]  # silently; the app sends one


def test_content_type_is_ignored_the_bytes_decide(state):
    state["predictor"] = Recorder()
    valid(scan(STUB_JPEG, name="a.txt", ctype="text/plain"))
    r = scan(b"plain text", name="a.jpg", ctype="image/jpeg")
    assert r.status_code == 422


@pytest.mark.parametrize(
    "error",
    [RuntimeError("model not loaded: /models/x"), MemoryError(), ValueError("bad tensor")],
    ids=["runtime", "memory", "value"],
)
def test_a_crashing_predictor_abstains_instead_of_500(state, error):
    # Regression: an exception from the predictor was a bare 500 (the app's queue retries a 500).
    class Boom:
        def predict(self, image_bytes, *, flat_fabric=False):
            raise error

    state["predictor"] = Boom()
    r = scan(STUB_JPEG, label_text="100% COTTON")
    body = valid(r)
    assert body.verdict.value == "INSUFFICIENT_EVIDENCE"
    assert {"code": "COMPONENT_FAILED", "severity": "info",
            "message": f"vision predictor failed: {type(error).__name__}"} in [
        f.model_dump() for f in body.flags]  # fmt: skip
    assert body.stated_composition.fibers[0].name == "cotton"  # the label still reads
    assert "/models/x" not in r.text and "Traceback" not in r.text


def test_unsupported_image_from_the_predictor_is_still_422(state):
    class Refuses:
        def predict(self, image_bytes, *, flat_fabric=False):
            raise UnsupportedImage("cannot decode image: x")

    state["predictor"] = Refuses()
    assert scan(STUB_JPEG).status_code == 422


def test_qc_v2_unauthenticated_gets_the_envelope_without_a_traceback(monkeypatch):
    monkeypatch.setenv("TEXPILOT_QC_SERVICE_KEY", "edge-case-key")
    for r in (
        client.post("/api/v2/qc/analyze"),
        client.post("/api/v2/qc/analyze", headers={"x-qc-assertion": "v1.a.b"}),
        client.get("/api/v2/qc/readiness"),
    ):
        assert r.status_code == 403, r.text
        body = r.json()
        assert set(body) == {"schema_version", "error"}
        assert body["error"]["code"] == "FORBIDDEN"
        assert "traceback" not in r.text.lower()
    monkeypatch.delenv("TEXPILOT_QC_SERVICE_KEY")
    r = client.post("/api/v2/qc/analyze")
    assert r.status_code == 503 and r.json()["error"]["code"] == "SERVICE_UNAVAILABLE"


# ------------------------------------------------------------------- /api/v1/spec


def _twill_png(dtype=np.uint8):
    from tests.fabric_sim import render

    img = render("3/1 twill", 64, 42, 600, size=1600)
    if dtype == np.uint16:
        img = np.asarray(Image.fromarray(img).convert("L")).astype(np.uint16) * 257
    return enc(Image.fromarray(img), "PNG", dpi=(600, 600))


@pytest.mark.parametrize("dpi", ["nan", "inf", "-inf", "1e308", "1000000"])
def test_spec_absurd_dpi_is_422_not_500(dpi):
    # Regression: nan/inf/huge dpi passed the "< 300" check and crashed the thread counter (500).
    r = client.post(
        "/api/v1/spec",
        files={"scan_image": ("s.png", _twill_png(), "image/png")},
        data={"dpi": dpi, "gsm": "200"},
    )
    assert r.status_code == 422, r.text
    assert len(r.json()["detail"]) < 200


def test_spec_16_bit_grey_scan_reads_the_same_as_8_bit():
    # Regression: a 16-bit greyscale scan was clipped to white and gave 63 x 152 for a 64 x 42.
    a, b = run_spec(_twill_png(), gsm=200), run_spec(_twill_png(np.uint16), gsm=200)
    assert (b.density.ends_per_inch, b.density.picks_per_inch) == (64.0, 42.0)
    assert b.density == a.density
    SpecResult.model_validate(b.model_dump())


# ===================================================== 3. concurrency


def test_concurrent_scans_do_not_mix_results(state, tmp_path):
    """24 scans at once, each with its own defect position and label: every response must carry
    its own region and its own composition (no shared-state corruption), with unique ids."""
    state["predictor"] = scanner(StubFault(model_dir(tmp_path)))
    store = ScanStore(tmp_path / "store")
    state["store"] = store
    n = 24
    jobs = []
    for i in range(n):
        x = 20 + i * 15
        img = with_defect(fabric(300, 400, seed=i), x, 120, x + 20, 140)
        cotton = 50 + i
        jobs.append(
            (i, x, enc(Image.fromarray(img), "PNG"), f"{cotton}% COTTON {100 - cotton}% POLYESTER")
        )

    def one(job):
        i, x, data, label = job
        r = scan(data, name="a.png", ctype="image/png", label_text=label, flat_fabric="1")
        return i, x, r

    with ThreadPoolExecutor(max_workers=16) as pool:
        results = list(pool.map(one, jobs))
    ids = set()
    for i, x, r in results:
        body = valid(r)
        ids.add(body.scan_id)
        [region] = body.fault.regions
        assert region.box[0] == pytest.approx(x / 400, abs=0.01), i
        pct = {f.name: f.pct for f in body.stated_composition.fibers}
        assert pct["cotton"] == pytest.approx(50 + i), i
        assert not any(f.code == "NOT_SAVED" for f in body.flags)
    assert len(ids) == n
    import sqlite3

    con = sqlite3.connect(tmp_path / "store" / "scans.sqlite3")
    try:
        assert con.execute("select count(*) from scans").fetchone()[0] == n
    finally:
        con.close()
    assert len(list((tmp_path / "store" / "photos").iterdir())) == n


def test_a_slow_scan_does_not_block_the_others(state):
    # There is no per-request timeout on /api/v1/scan (known limit: a hung model hangs its own
    # request until the host's timeout). Scans run in FastAPI's threadpool, so others proceed.
    class Slow:
        def predict(self, image_bytes, *, flat_fabric=False):
            time.sleep(1.5 if b"slow" in image_bytes else 0.05)
            return VisionOutput(None, None, None)

    state["predictor"] = Slow()
    with ThreadPoolExecutor(max_workers=9) as pool:
        slow = pool.submit(scan, STUB_JPEG + b"slow")
        time.sleep(0.1)
        t = time.perf_counter()
        fast = list(pool.map(lambda _: scan(STUB_JPEG), range(8)))
        fast_s = time.perf_counter() - t
        assert all(r.status_code == 200 for r in fast)
        assert fast_s < 1.4 and not slow.done()
        valid(slow.result())


# ===================================================== 4. what the fault score means


def test_score_is_monotonic_in_anomaly_strength_on_the_trained_rule(tmp_path):
    det = StubFault(model_dir(tmp_path))
    scores, flags = [], []
    for red in (40, 80, 120, 127, 128, 160, 200, 255):
        out = det.detect(with_defect(fabric(), 200, 100, 240, 140, red), None)
        scores.append(out.score)
        flags.append(out.is_fault)
        assert out.threshold == 0.5  # the config's "default", fixed
        assert out.is_fault == (out.score > out.threshold)
    assert scores == sorted(scores)
    assert flags == [False] * 4 + [True] * 4  # crosses exactly at red / 255 > 0.5


def test_score_is_monotonic_and_threshold_photo_relative_on_the_self_relative_rule(tmp_path):
    d = model_dir(tmp_path, max_map_median=0.2, relative_z=7.5)
    raised = fabric()
    raised[:, :, 0] = np.random.default_rng(0).integers(115, 126, raised.shape[:2])
    scores, thresholds = [], []
    for red in (126, 140, 160, 200, 255):
        out = StubFault(d).detect(with_defect(raised, 200, 100, 240, 140, red), None)
        assert out.reference == "self_relative"
        assert out.is_fault == (out.score > out.threshold)
        scores.append(out.score)
        thresholds.append(out.threshold)
    assert scores == sorted(scores)
    assert max(thresholds) - min(thresholds) < 1e-6  # a small spot does not move median or MAD
    assert thresholds[0] > 0.5 > 0.2  # the photo's own level, not the trained threshold


def test_the_score_is_a_raw_anomaly_value_not_a_probability(state, tmp_path):
    # FaultModel.score has no [0, 1] bound in the contract: it is the map's maximum (Dinomaly's is
    # 1 - cosine similarity, 0..2). Only HeadPrediction confidences are probabilities, and the
    # schema enforces [0, 1] on them.
    fault = StubFault(model_dir(tmp_path), lambda t: np.full(t.shape[:2], 1.7, np.float32))
    state["predictor"] = scanner(fault)
    body = valid(scan(enc(Image.fromarray(fabric()), "PNG"), name="a.png"))
    assert body.fault.score == pytest.approx(1.7) and body.fault.is_fault
    assert body.structure.confidence <= 1.0
    for field in ("confidence",):
        from pydantic import ValidationError

        from services.api.schemas import HeadPrediction

        with pytest.raises(ValidationError):
            HeadPrediction(label="x", **{field: 1.0001})


def test_rotated_cloth_with_filled_corners_still_locates_the_defect(tmp_path):
    import cv2

    img = with_defect(fabric(600, 800), 380, 280, 420, 320)
    turn = cv2.getRotationMatrix2D((400, 300), 33, 1.0)
    rotated = cv2.warpAffine(img, turn, (800, 600), borderValue=(0, 0, 0))  # black corners
    out = StubFault(model_dir(tmp_path)).detect(rotated, None)
    [region] = out.regions  # the defect sits on the centre of rotation, so it stays put
    cx, cy = (region.box[0] + region.box[2]) / 2, (region.box[1] + region.box[3]) / 2
    assert (cx, cy) == pytest.approx((0.5, 0.5), abs=0.02)


@pytest.mark.parametrize(
    "data, message",
    [
        (b"", "scan_image is empty"),
        (b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic", "HEIC/HEIF"),
        (b"%PDF-1.4\n", "is not a JPEG, PNG"),
        (enc(RNG_IMG, "JPEG")[:1500], "could not be decoded"),
        (png_header(60000, 60000), "could not be decoded"),
    ],
    ids=["empty", "heic", "pdf", "truncated", "bomb"],
)
def test_spec_bad_uploads_are_422(data, message):
    r = client.post("/api/v1/spec", files={"scan_image": ("s.png", data, "image/png")})
    assert r.status_code == 422 and message in r.json()["detail"], r.text
