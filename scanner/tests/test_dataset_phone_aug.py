"""Phone-capture degradations (training.fault.dataset.phone_aug)."""

import json
import math
import time

import pytest

np = pytest.importorskip("numpy")
cv2 = pytest.importorskip("cv2")

from training.fault.dataset.phone_aug import (  # noqa: E402
    ALL_OPS,
    GEOMETRIC_OPS,
    PHOTOMETRIC_OPS,
    apply_to_mask,
    phone_capture,
    warp_mask,
)


def fabric(h=256, w=256, seed=0, colour=(200, 180, 150)):
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    g = 0.5 * (np.sin(2 * np.pi * xx / 6) + np.sin(2 * np.pi * yy / 6))
    g = g + np.random.default_rng(seed).normal(0, 0.1, (h, w))
    img = np.asarray(colour, np.float32)[None, None] * (0.8 + 0.15 * g[..., None])
    return np.clip(img, 0, 255).astype(np.uint8)


def square_scene(h=200, w=260):
    img = fabric(h, w, colour=(60, 60, 70))
    mask = np.zeros((h, w), np.uint8)
    cv2.rectangle(mask, (90, 60), (170, 140), 255, -1)
    img[mask > 0] = (250, 250, 250)
    return img, mask


def iou(a, b):
    a, b = a > 0, b > 0
    return (a & b).sum() / max(1, (a | b).sum())


@pytest.mark.parametrize(
    "img",
    [
        fabric(),
        fabric(97, 130),
        cv2.cvtColor(fabric(128, 200), cv2.COLOR_RGB2GRAY),
        cv2.cvtColor(fabric(128, 200), cv2.COLOR_RGB2GRAY)[..., None],
    ],
    ids=["rgb", "odd", "gray", "gray1"],
)
def test_shape_dtype_and_json(img):
    for seed in range(5):
        out, params = phone_capture(img, np.random.default_rng(seed))
        assert out.shape == img.shape and out.dtype == np.uint8
        assert params["ops"]
        assert params["blur_px"] >= 0
        json.dumps(params)


def test_deterministic():
    img = fabric()
    a, pa = phone_capture(img, np.random.default_rng(3), strength=1.3)
    b, pb = phone_capture(img, np.random.default_rng(3), strength=1.3)
    assert np.array_equal(a, b) and pa == pb
    c, _ = phone_capture(img, np.random.default_rng(4), strength=1.3)
    assert not np.array_equal(a, c)
    d, _ = phone_capture(img, 3, strength=1.3)
    assert np.array_equal(a, d)


@pytest.mark.parametrize("op", ALL_OPS)
def test_each_op_changes_image(op):
    img = fabric()
    out, params = phone_capture(img, np.random.default_rng(1), strength=1.5, ops=[op])
    assert params["ops"] == [op]
    assert np.abs(out.astype(int) - img.astype(int)).mean() > 0.3
    if op in PHOTOMETRIC_OPS:
        assert params["homography"] is None
    else:
        assert params["homography"] is not None


def test_geometry_mirrored_on_mask():
    img, mask = square_scene()
    for seed in range(6):
        out, params = phone_capture(
            img, np.random.default_rng(seed), strength=1.5, ops=list(GEOMETRIC_OPS)
        )
        hm = np.asarray(params["homography"])
        assert not np.allclose(hm, np.eye(3))
        warped = apply_to_mask(mask, params)
        assert warped.dtype == np.uint8 and set(np.unique(warped)) <= {0, 255}
        bright = (out.min(axis=2) > 160).astype(np.uint8) * 255
        assert iou(bright, warped) > 0.9
        assert np.array_equal(warped, warp_mask(mask, params["homography"]))


def test_full_pipeline_mask_follows_geometry():
    img, mask = square_scene()
    out, params = phone_capture(img, np.random.default_rng(7), strength=1.0, ops=list(ALL_OPS))
    _, geo = phone_capture(img, np.random.default_rng(7), strength=1.0, ops=list(GEOMETRIC_OPS))
    assert np.allclose(params["homography"], geo["homography"])  # geometry is drawn first
    warped = apply_to_mask(mask, params)
    assert (warped > 0).sum() > 0.5 * (mask > 0).sum()


def test_photometric_only_leaves_mask():
    img, mask = square_scene()
    _, params = phone_capture(img, np.random.default_rng(2), ops=list(PHOTOMETRIC_OPS))
    assert params["homography"] is None
    assert np.array_equal(apply_to_mask(mask, params), mask)


def test_mask_size_mismatch_raises():
    img, mask = square_scene()
    _, params = phone_capture(img, np.random.default_rng(2), ops=["rotation"])
    with pytest.raises(ValueError):
        apply_to_mask(mask[:-1], params)


def test_strength_zero_and_unknown_op():
    img = fabric()
    out, params = phone_capture(img, np.random.default_rng(0), strength=0.0)
    assert np.array_equal(out, img) and params["ops"] == []
    with pytest.raises(ValueError):
        phone_capture(img, np.random.default_rng(0), ops=["fisheye"])
    with pytest.raises(TypeError):
        phone_capture(img.astype(np.float32), np.random.default_rng(0))


def test_jpeg_quality_range_and_strength_effect():
    img = fabric()
    qs = [
        phone_capture(img, np.random.default_rng(s), ops=["jpeg"])[1]["op_params"]["jpeg"][
            "quality"
        ]
        for s in range(20)
    ]
    assert min(qs) >= 40 and max(qs) <= 90
    weak = [
        np.abs(phone_capture(img, s, strength=0.3, ops=["noise"])[0].astype(int) - img).mean()
        for s in range(5)
    ]
    hard = [
        np.abs(phone_capture(img, s, strength=2.0, ops=["noise"])[0].astype(int) - img).mean()
        for s in range(5)
    ]
    assert np.mean(hard) > np.mean(weak)


def test_random_draw_covers_ops():
    img = fabric(96, 96)
    seen = set()
    for s in range(60):
        seen.update(phone_capture(img, np.random.default_rng(s))[1]["ops"])
    assert seen == set(ALL_OPS)


def test_with_synthetic_defect():
    from training.fault.dataset.synth import synthesize

    img = fabric(240, 320)
    d = synthesize(img, "hole", np.random.default_rng(0), scale=0.02)
    out, params = phone_capture(d.image, np.random.default_rng(0), ops=["perspective", "jpeg"])
    m = apply_to_mask(d.mask, params)
    assert out.shape == img.shape and (m > 0).any()
    assert math.isclose((m > 0).mean(), (d.mask > 0).mean(), rel_tol=0.5)


def test_speed_512():
    img = fabric(512, 512)
    t = time.perf_counter()
    for s in range(3):
        phone_capture(img, np.random.default_rng(s), strength=1.5, ops=list(ALL_OPS))
    assert (time.perf_counter() - t) / 3 < 1.0


def _hf_chroma(rgb):
    ycc = cv2.cvtColor(rgb, cv2.COLOR_RGB2YCrCb).astype(np.float32)
    return float(
        np.mean([np.std(ycc[..., c] - cv2.GaussianBlur(ycc[..., c], (0, 0), 3)) for c in (1, 2)])
    )


@pytest.mark.parametrize("ops", [["noise"], ["low_light"], ["noise", "sharpen"]])
def test_noise_is_luma_grain_not_colour_speckle(ops):
    # phone ISPs smooth colour noise; on real photos the old output tripled colour speckle
    img = fabric()
    base = _hf_chroma(img)
    for seed in range(4):
        out, params = phone_capture(img, seed, strength=1.0, ops=ops)
        assert _hf_chroma(out) < base + 2.0
        assert all(
            params["op_params"][o].get("chroma_denoise", 1) > 0 for o in ops if o != "sharpen"
        )


def test_glare_is_a_sheen_not_a_burnt_spot():
    img = fabric(colour=(90, 80, 70))
    for seed in range(10):
        out, params = phone_capture(img, seed, strength=2.0, ops=["glare"])
        assert params["op_params"]["glare"]["amp"] <= 0.6
        assert (out.min(axis=2) >= 250).mean() < 0.02  # (almost) no clipped white area
