"""Synthetic fabric defects (training.fault.dataset.synth) on procedural fabric textures."""

import math
import time

import pytest

np = pytest.importorskip("numpy")
cv2 = pytest.importorskip("cv2")

from training.fault.dataset import synth  # noqa: E402
from training.fault.dataset.synth import (  # noqa: E402
    DEFECT_CLASSES,
    contact_sheet,
    estimate_weave,
    random_defect,
    synthesize,
)

# Defects whose pixels must change (almost) only near their mask.
LOCAL = set(DEFECT_CLASSES)


def _grid(h, w, angle=0.0):
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    t = math.radians(angle)
    return xx * math.cos(t) + yy * math.sin(t), -xx * math.sin(t) + yy * math.cos(t)


def plain_weave(h=256, w=256, period=6.0, angle=0.0, colour=(214, 196, 160), seed=0):
    u, v = _grid(h, w, angle)
    g = 0.5 * (np.sin(2 * np.pi * u / period) + np.sin(2 * np.pi * v / period))
    rng = np.random.default_rng(seed)
    g = g + rng.normal(0, 0.12, (h, w))
    return np.clip(np.asarray(colour)[None, None] * (0.82 + 0.16 * g[..., None]), 0, 255).astype(
        np.uint8
    )


def twill(h=256, w=256, period=9.0, colour=(120, 120, 128), seed=1):
    u, v = _grid(h, w, 0.0)
    g = np.sin(2 * np.pi * (u + v) / period) + 0.3 * np.sin(2 * np.pi * u / (period / 3))
    rng = np.random.default_rng(seed)
    g = g + rng.normal(0, 0.15, (h, w))
    return np.clip(np.asarray(colour)[None, None] * (0.85 + 0.12 * g[..., None]), 0, 255).astype(
        np.uint8
    )


def denim(h=256, w=256, seed=2):
    u, v = _grid(h, w, 0.0)
    rng = np.random.default_rng(seed)
    diag = np.sin(2 * np.pi * (u - v) / 7.0)
    slub = cv2.resize(rng.normal(0, 1, (h // 8 + 1, 2)).astype(np.float32), (w, h))
    g = 0.6 * diag + 0.25 * slub + rng.normal(0, 0.25, (h, w))
    base = np.array([38, 52, 92], np.float32)
    white = np.array([150, 160, 185], np.float32)
    t = np.clip(0.25 + 0.2 * g, 0, 1)[..., None]
    return np.clip(base * (1 - t) + white * t, 0, 255).astype(np.uint8)


def printed(h=256, w=256, seed=3):
    rng = np.random.default_rng(seed)
    img = plain_weave(h, w, 5.0, 0.0, (235, 232, 225), seed)
    for _ in range(12):
        c = tuple(int(x) for x in rng.integers(30, 220, 3))
        cx, cy = int(rng.integers(0, w)), int(rng.integers(0, h))
        r = int(rng.integers(6, max(8, min(h, w) // 6)))
        layer = img.copy()
        cv2.circle(layer, (cx, cy), r, c, -1, cv2.LINE_AA)
        img = np.where(layer != img, (0.35 * img + 0.65 * layer).astype(np.uint8), img)
    return img


def gray_weave(h=256, w=256):
    return cv2.cvtColor(plain_weave(h, w, 7.0, 12.0, (170, 170, 170), 4), cv2.COLOR_RGB2GRAY)


TEXTURES = {
    "plain": lambda: plain_weave(),
    "twill": lambda: twill(),
    "denim": lambda: denim(),
    "printed": lambda: printed(),
    "odd_97x130": lambda: plain_weave(97, 130, 4.0, 20.0, (90, 140, 90)),
    "gray2d": lambda: gray_weave(),
}


@pytest.fixture(scope="module")
def textures():
    return {k: f() for k, f in TEXTURES.items()}


@pytest.mark.parametrize("cls", DEFECT_CLASSES)
@pytest.mark.parametrize("tex", list(TEXTURES))
def test_every_class_on_every_texture(textures, cls, tex):
    img = textures[tex]
    d = synthesize(img, cls, np.random.default_rng(11))
    assert d.defect_class == cls
    assert d.image.dtype == np.uint8 and d.image.shape == img.shape
    assert d.mask.dtype == np.uint8 and d.mask.shape == img.shape[:2]
    assert set(np.unique(d.mask)) <= {0, 255}
    assert (d.mask > 0).any(), "mask must not be empty"
    assert (d.mask > 0).mean() < 0.6
    diff = np.abs(d.image.astype(int) - img.astype(int))
    if diff.ndim == 3:
        diff = diff.max(2)
    m = d.mask > 0
    assert diff[m].mean() > 3, "defect must be visible inside its mask"
    if cls in LOCAL:
        pad = max(4, int(0.012 * max(img.shape[:2])))
        k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * pad + 1, 2 * pad + 1))
        near = cv2.dilate(d.mask, k) > 0
        changed = diff > 12
        if changed.sum() > 20:
            assert changed[near].sum() / changed.sum() > 0.9, "changes must stay near the mask"
    assert d.params["class"] == cls


def test_deterministic_for_same_seed(textures):
    img = textures["twill"]
    for cls in DEFECT_CLASSES:
        a = synthesize(img, cls, np.random.default_rng(5))
        b = synthesize(img, cls, np.random.default_rng(5))
        assert np.array_equal(a.image, b.image) and np.array_equal(a.mask, b.mask)
        assert a.params == b.params
        c = synthesize(img, cls, np.random.default_rng(6))
        assert not np.array_equal(a.mask, c.mask)


def test_int_seed_and_random_defect(textures):
    img = textures["plain"]
    a = random_defect(img, 3)
    b = random_defect(img, np.random.default_rng(3))
    assert a.defect_class == b.defect_class and np.array_equal(a.image, b.image)
    seen = {random_defect(img, s).defect_class for s in range(40)}
    assert len(seen) >= 6
    only = random_defect(img, 1, classes=["hole"])
    assert only.defect_class == "hole"


def test_input_not_modified_and_params_json(textures):
    import json

    img = textures["printed"]
    before = img.copy()
    d = synthesize(img, "stain", np.random.default_rng(0))
    assert np.array_equal(img, before)
    json.dumps(d.params)


@pytest.mark.parametrize("scale", [0.003, 0.08])
def test_scale_controls_size(textures, scale):
    img = textures["plain"]
    fr = [
        (synthesize(img, c, np.random.default_rng(i), scale=scale).mask > 0).mean()
        for i, c in enumerate(["hole", "stain", "other"])
    ]
    if scale < 0.01:
        assert max(fr) < 0.03
    else:
        assert min(fr) > 0.02


def test_bad_inputs(textures):
    with pytest.raises(ValueError):
        synthesize(textures["plain"], "rip", np.random.default_rng(0))
    with pytest.raises(ValueError):
        synthesize(np.zeros((40, 200, 3), np.uint8), "hole", np.random.default_rng(0))
    with pytest.raises(TypeError):
        synthesize(np.zeros((100, 100, 3), np.float32), "hole", np.random.default_rng(0))


def test_large_image_and_hwc1():
    img = plain_weave(768, 1024, 8.0, 5.0)
    d = synthesize(img, "broken_yarn", np.random.default_rng(1))
    assert d.image.shape == (768, 1024, 3)
    g = gray_weave(130, 97)[..., None]
    d = synthesize(g, "hole", np.random.default_rng(2))
    assert d.image.shape == (130, 97, 1)


@pytest.mark.parametrize("angle", [0.0, 17.0, 33.0, 140.0])
def test_estimate_weave_axes(angle):
    img = plain_weave(256, 256, 6.0, angle)
    w = estimate_weave(img)
    assert w.confident
    err = min(abs((w.angle - angle + 90) % 90 - 90), (w.angle - angle) % 90)
    assert err < 3.0
    assert 5.0 < w.period < 7.0


def test_estimate_weave_twill_and_flat():
    w = estimate_weave(twill(period=9.0))
    # a pure diagonal grating: its lines run at 135 degrees (y down), pitch 9/sqrt(2)
    assert min(abs(w.angle - 135), abs(w.angle - 45)) < 4
    flat = np.full((128, 128, 3), 128, np.uint8)
    w = estimate_weave(flat)
    assert not w.confident and w.period >= 2


def test_broken_yarn_runs_along_weave():
    img = plain_weave(256, 256, 7.0, 25.0)
    for seed in range(4):
        d = synthesize(img, "broken_yarn", np.random.default_rng(seed))
        ys, xs = np.nonzero(d.mask)
        pts = np.stack([xs, ys], 1).astype(np.float32)
        if len(pts) < 50:
            continue
        cov = np.cov((pts - pts.mean(0)).T)
        evals, evecs = np.linalg.eigh(cov)
        main = math.degrees(math.atan2(evecs[1, -1], evecs[0, -1])) % 180
        dev = min(abs(main - 25) % 90, 90 - abs(main - 25) % 90)
        if evals[-1] > 6 * evals[0]:  # elongated mask (not dominated by the loose curl)
            assert dev < 8


def test_speed_512(textures):
    img = plain_weave(512, 512, 7.0)
    weave = estimate_weave(img)
    rng = np.random.default_rng(0)
    worst = 0.0
    for cls in DEFECT_CLASSES:
        t = time.perf_counter()
        synthesize(img, cls, rng, weave=weave)
        worst = max(worst, time.perf_counter() - t)
    assert worst < 1.0


def test_contact_sheet(textures):
    ims = [textures["plain"], textures["gray2d"], textures["odd_97x130"]]
    sheet = contact_sheet(ims, cols=2, labels=["a", "b", "c"], cell=64)
    assert sheet.dtype == np.uint8 and sheet.ndim == 3
    assert sheet.shape[1] == 2 * 64 + 3 * 4
    ov = synth.overlay_mask(textures["gray2d"], np.zeros((256, 256), np.uint8))
    assert ov.shape == (256, 256, 3)


def test_broken_yarn_on_light_fabric_does_not_lighten():
    # lightening an already light cloth left an invisible "gap" (seen on real photos)
    img = plain_weave(256, 256, 6.0, 0.0, (235, 232, 225))
    for seed in range(12):
        d = synthesize(img, "broken_yarn", np.random.default_rng(seed))
        assert d.params["variant"] in ("dark", "shift")


def test_broken_yarn_mask_covers_visible_change(textures):
    # the mask keeps the stretches of the line that changed, not the whole drawn line
    fracs = []
    for i, tex in enumerate(["plain", "twill", "denim", "printed"]):
        img = textures[tex]
        for seed in range(3):
            d = synthesize(img, "broken_yarn", np.random.default_rng(100 * i + seed))
            diff = np.abs(d.image.astype(np.float32) - img.astype(np.float32)).max(2)
            fracs.append(float((cv2.blur(diff, (5, 5))[d.mask > 0] >= 8).mean()))
    assert np.mean(fracs) > 0.8 and min(fracs) > 0.4


def test_colour_stain_is_not_paint():
    img = plain_weave(256, 256, 6.0, 0.0, (200, 205, 215))
    for seed in range(30):
        d = synthesize(img, "stain", np.random.default_rng(seed))
        if d.params["variant"] == "colour":
            assert math.hypot(d.params["da"], d.params["db"]) <= 26.0
            assert d.params["dL"] >= 2.0  # dye darkens a light cloth a little
