"""Phone-capture degradations for fabric images.

The fault model is trained on lab scans; factory users shoot with phones. ``phone_capture`` makes a
clean image look like a handheld phone photo so that (a) "good" training copies teach the model
to ignore capture artefacts and (b) phone-style test copies measure robustness.

    out, params = phone_capture(image, rng, strength=1.0)
    out_mask = apply_to_mask(mask, params)     # mirrors the geometric part only

Ops (a random subset is applied, in this pipeline order):

* geometric: ``perspective`` (small homography / tilt), ``rotation`` (a few degrees); combined into
  one homography, borders filled by reflection. ``params["homography"]`` holds the 3x3 matrix
  (or None) and ``warp_mask`` / ``apply_to_mask`` warp masks identically (reflection included,
  so a defect mirrored into the border stays labelled).
* optics: ``defocus`` (disk blur), ``motion_blur`` (line kernel).
* light: ``uneven_light`` (vignette + gradient), ``glare`` (broad sheen, matte-cloth strength),
  ``low_light`` (under-exposure, heavy noise, auto-gain).
* sensor / ISP: ``white_balance`` (R/B gains), ``noise`` (Poisson-Gaussian; like a phone ISP,
  colour noise is then smoothed so only luma grain stays),
  ``sharpen`` (phone unsharp mask), ``resample`` (downscale-upscale), ``jpeg`` (quality 40-90).

``params["blur_px"]`` is a rough total blur in pixels; heavy blur can erase fine defects, so a
builder making *defect* test copies may want to skip copies whose blur exceeds the defect width.

Photometric ops never touch masks. ``params`` is JSON-serialisable.
"""

from __future__ import annotations

import math

import numpy as np

GEOMETRIC_OPS = ("perspective", "rotation")
PHOTOMETRIC_OPS = (
    "defocus",
    "motion_blur",
    "uneven_light",
    "glare",
    "low_light",
    "white_balance",
    "noise",
    "sharpen",
    "resample",
    "jpeg",
)
ALL_OPS = GEOMETRIC_OPS + PHOTOMETRIC_OPS
# Probability of each op in a random draw (at strength 1).
DEFAULT_PROBS = {
    "perspective": 0.55,
    "rotation": 0.45,
    "defocus": 0.35,
    "motion_blur": 0.2,
    "uneven_light": 0.55,
    "glare": 0.2,
    "low_light": 0.2,
    "white_balance": 0.5,
    "noise": 0.6,
    "sharpen": 0.3,
    "resample": 0.35,
    "jpeg": 0.75,
}


def _cv2():
    import cv2

    return cv2


def _r(x: float) -> float:
    return round(float(x), 5)


def _bc(field: np.ndarray, x: np.ndarray) -> np.ndarray:
    """Broadcast an H x W field against an H x W or H x W x C image."""
    return field if x.ndim == 2 else field[..., None]


def _homography(h: int, w: int, rng: np.random.Generator, strength: float, ops: list[str]):
    cv2 = _cv2()
    hmat = np.eye(3, dtype=np.float64)
    info = {}
    if "rotation" in ops:
        ang = float(rng.uniform(-4.0, 4.0) * strength)
        r = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), ang, 1.0)
        hmat = np.vstack([r, [0, 0, 1]]) @ hmat
        info["rotation_deg"] = _r(ang)
    if "perspective" in ops:
        frac = float(rng.uniform(0.015, 0.06) * strength)
        src = np.float32([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]])
        jit = rng.uniform(-1, 1, (4, 2)) * frac * np.float32([w, h])
        # a tilt: one side shrinks more than the other
        side = int(rng.integers(0, 4))
        tilt = float(rng.uniform(0, 1)) * frac
        pairs = [(0, 1), (1, 2), (2, 3), (3, 0)]
        a, b = pairs[side]
        centre = np.float32([w / 2.0, h / 2.0])
        for k in (a, b):
            jit[k] += (centre - src[k]) * tilt
        dst = (src + jit).astype(np.float32)
        p = cv2.getPerspectiveTransform(src, dst).astype(np.float64)
        hmat = p @ hmat
        info["perspective_frac"] = _r(frac)
    # zoom in slightly so less reflected border shows
    zoom = 1.0 + 0.5 * (abs(info.get("rotation_deg", 0.0)) / 45.0 + info.get("perspective_frac", 0))
    z = np.array([[zoom, 0, (1 - zoom) * w / 2.0], [0, zoom, (1 - zoom) * h / 2.0], [0, 0, 1]])
    hmat = z @ hmat
    info["zoom"] = _r(zoom)
    return hmat / hmat[2, 2], info


def warp_mask(mask: np.ndarray, homography) -> np.ndarray:
    """Warp a 0/255 mask with the same homography and border rule as ``phone_capture``."""
    cv2 = _cv2()
    if homography is None:
        return mask.copy()
    hmat = np.asarray(homography, np.float64)
    h, w = mask.shape[:2]
    m = (mask.reshape(h, w) > 0).astype(np.float32)
    out = cv2.warpPerspective(
        m, hmat, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT_101
    )
    res = np.where(out >= 0.5, 255, 0).astype(np.uint8)
    return res.reshape(mask.shape)


def apply_to_mask(mask: np.ndarray, params: dict) -> np.ndarray:
    """Mirror the geometric part of a ``phone_capture`` call on a mask (photometric ops skipped)."""
    size = params.get("size")
    if size is not None and tuple(mask.shape[:2]) != tuple(size):
        raise ValueError(f"mask shape {mask.shape[:2]} != image size {tuple(size)}")
    return warp_mask(mask, params.get("homography"))


def _disk_kernel(radius: float) -> np.ndarray:
    n = int(math.ceil(radius))
    yy, xx = np.mgrid[-n : n + 1, -n : n + 1].astype(np.float32)
    k = np.clip(radius + 0.5 - np.sqrt(xx * xx + yy * yy), 0, 1)
    return k / k.sum()


def _line_kernel(length: float, angle_deg: float) -> np.ndarray:
    cv2 = _cv2()
    size = max(3, int(math.ceil(length)) | 1)
    ss = 4
    ker = np.zeros((size * ss, size * ss), np.uint8)
    c = size * ss / 2.0
    t = math.radians(angle_deg)
    dx, dy = math.cos(t) * length * ss / 2, math.sin(t) * length * ss / 2
    p1 = (int(round((c - dx) * 4)), int(round((c - dy) * 4)))
    p2 = (int(round((c + dx) * 4)), int(round((c + dy) * 4)))
    cv2.line(ker, p1, p2, 255, ss, cv2.LINE_AA, 2)
    ker = cv2.resize(ker, (size, size), interpolation=cv2.INTER_AREA).astype(np.float32)
    return ker / max(float(ker.sum()), 1e-6)


def _pg_noise(x: np.ndarray, rng: np.random.Generator, a: float, b: float) -> np.ndarray:
    """Poisson-Gaussian sensor noise with some luma/chroma correlation (x in 0..1)."""
    sigma = np.sqrt(np.clip(a * x + b, 0, None))
    n = rng.standard_normal(x.shape).astype(np.float32)
    if x.ndim == 3:
        luma = rng.standard_normal(x.shape[:2]).astype(np.float32)[..., None]
        n = 0.75 * luma + 0.66 * n
    return x + sigma * n


def _chroma_denoise(x: np.ndarray, sigma: float) -> np.ndarray:
    """Phone ISPs smooth colour noise hard and luma noise lightly; without this step, noisy and
    low-light copies come out full of purple/green speckle that no phone photo shows."""
    if x.ndim != 3 or sigma <= 0:
        return x
    cv2 = _cv2()
    ycc = cv2.cvtColor(np.clip(x, 0, 1).astype(np.float32), cv2.COLOR_RGB2YCrCb)
    for c in (1, 2):
        ycc[..., c] = cv2.GaussianBlur(ycc[..., c], (0, 0), sigma)
    return cv2.cvtColor(ycc, cv2.COLOR_YCrCb2RGB)


def phone_capture(
    image: np.ndarray,
    rng: np.random.Generator | int,
    strength: float = 1.0,
    ops: list[str] | tuple[str, ...] | None = None,
) -> tuple[np.ndarray, dict]:
    """Degrade ``image`` (uint8 RGB or grayscale) like a handheld phone photo.

    ``strength`` scales magnitudes (0 = untouched, 1 = typical, 2 = harsh). ``ops`` forces the
    set of ops (applied in pipeline order); by default a random subset is drawn, never empty.
    Returns ``(image, params)``; same shape and dtype as the input.
    """
    cv2 = _cv2()
    if not isinstance(rng, np.random.Generator):
        rng = np.random.default_rng(rng)
    if not isinstance(image, np.ndarray) or image.dtype != np.uint8:
        raise TypeError("image must be a uint8 numpy array")
    if image.ndim not in (2, 3) or (image.ndim == 3 and image.shape[2] not in (1, 3)):
        raise ValueError(f"expected H x W or H x W x 3 image, got {image.shape}")
    shape = image.shape
    h, w = shape[:2]
    strength = float(max(0.0, strength))
    params: dict = {"strength": _r(strength), "size": [h, w], "ops": [], "homography": None}
    if strength == 0.0 and ops is None:
        return image.copy(), params
    if ops is None:
        scale_p = min(1.0, 0.5 + 0.5 * strength)
        chosen = [o for o in ALL_OPS if rng.random() < DEFAULT_PROBS[o] * scale_p]
        if not chosen:
            chosen = [str(rng.choice(list(ALL_OPS)))]
    else:
        unknown = [o for o in ops if o not in ALL_OPS]
        if unknown:
            raise ValueError(f"unknown ops {unknown}; expected some of {ALL_OPS}")
        chosen = [o for o in ALL_OPS if o in ops]
    gray = image.ndim == 2 or image.shape[2] == 1
    x = image.reshape(h, w).astype(np.float32) / 255.0 if gray else image.astype(np.float32) / 255
    res = max(1.0, min(h, w) / 512.0)
    op_params: dict = {}

    geo = [o for o in chosen if o in GEOMETRIC_OPS]
    if geo:
        hmat, info = _homography(h, w, rng, strength, geo)
        x = cv2.warpPerspective(
            x, hmat, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT_101
        )
        params["homography"] = [[float(v) for v in row] for row in hmat]
        op_params["geometry"] = info
    for op in chosen:
        if op in GEOMETRIC_OPS:
            continue
        if op == "defocus":
            r = float(rng.uniform(0.6, 2.2) * strength * res)
            if r >= 0.5:
                x = cv2.filter2D(x, -1, _disk_kernel(r), borderType=cv2.BORDER_REFLECT_101)
            op_params[op] = {"radius": _r(r)}
        elif op == "motion_blur":
            length = float(rng.uniform(2.0, 8.0) * strength * res)
            ang = float(rng.uniform(0, 180))
            if length >= 1.5:
                ker = _line_kernel(length, ang)
                x = cv2.filter2D(x, -1, ker, borderType=cv2.BORDER_REFLECT_101)
            op_params[op] = {"length": _r(length), "angle": _r(ang)}
        elif op == "uneven_light":
            yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
            cx, cy = float(rng.uniform(0.3, 0.7) * w), float(rng.uniform(0.3, 0.7) * h)
            rr = ((xx - cx) ** 2 + (yy - cy) ** 2) / (0.25 * (w * w + h * h))
            vig = float(rng.uniform(0.1, 0.45) * strength)
            g = float(rng.uniform(0.05, 0.35) * strength)
            t = float(rng.uniform(0, 2 * math.pi))
            grad = ((xx - w / 2) * math.cos(t) + (yy - h / 2) * math.sin(t)) / max(w, h)
            field = np.clip((1.0 - vig * rr) * (1.0 + 2 * g * grad), 0.2, 1.6)
            x = x * _bc(field.astype(np.float32), x)
            op_params[op] = {"vignette": _r(vig), "gradient": _r(g), "angle": _r(t)}
        elif op == "glare":
            yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
            cx, cy = float(rng.uniform(0, w)), float(rng.uniform(0, h))
            rx = float(rng.uniform(0.06, 0.3) * min(h, w))
            ry = rx * float(rng.uniform(0.4, 1.0))
            t = float(rng.uniform(0, math.pi))
            u = (xx - cx) * math.cos(t) + (yy - cy) * math.sin(t)
            v = -(xx - cx) * math.sin(t) + (yy - cy) * math.cos(t)
            d2 = (u / rx) ** 2 + (v / ry) ** 2
            amp = float(rng.uniform(0.2, 0.6) * min(1.0, strength))
            gl = amp * (np.exp(-0.5 * d2) + 0.25 * np.exp(-4.0 * d2))
            gl = np.clip(gl, 0, 1).astype(np.float32)
            if x.ndim == 3:  # glare washes colour out
                mean = x.mean(axis=2, keepdims=True)
                x = x + (mean - x) * gl[..., None] * 0.6
            x = x + (1.0 - x) * _bc(gl, x)
            op_params[op] = {"center": [_r(cx), _r(cy)], "radius": _r(rx), "amp": _r(amp)}
        elif op == "low_light":
            expo = float(np.clip(1.0 - rng.uniform(0.4, 0.75) * min(1.0, strength), 0.15, 1.0))
            x = x * expo
            a = float(rng.uniform(0.002, 0.01) * strength)
            b = float(rng.uniform(1e-4, 8e-4) * strength**2)
            x = _pg_noise(x, rng, a, b)
            gain = float(rng.uniform(0.6, 1.0)) / expo  # auto exposure lifts it back, noise too
            gamma = float(rng.uniform(1.0, 1.25))
            x = np.clip(x * gain, 0, 1) ** gamma
            cs = float(rng.uniform(1.0, 2.0) * res)
            x = _chroma_denoise(x, cs)
            op_params[op] = {
                "exposure": _r(expo),
                "gain": _r(gain),
                "gamma": _r(gamma),
                "chroma_denoise": _r(cs if x.ndim == 3 else 0.0),
            }
        elif op == "white_balance":
            if x.ndim == 3:
                sd = 0.08 * strength
                gr = float(np.clip(math.exp(rng.normal(0, sd)), 0.8, 1.22))
                gb = float(np.clip(math.exp(rng.normal(0, sd)), 0.8, 1.22))
                x = x * np.float32([gr, 1.0, gb])
                op_params[op] = {"gain_r": _r(gr), "gain_b": _r(gb)}
            else:
                op_params[op] = {"skipped": "grayscale"}
        elif op == "noise":
            a = float(rng.uniform(0.0005, 0.006) * strength)
            b = float(rng.uniform(2e-5, 4e-4) * strength**2)
            x = _pg_noise(np.clip(x, 0, 1), rng, a, b)
            cs = float(rng.uniform(0.8, 1.6) * res)
            x = _chroma_denoise(x, cs)
            op_params[op] = {
                "shot": _r(a),
                "read": _r(b),
                "chroma_denoise": _r(cs if x.ndim == 3 else 0.0),
            }
        elif op == "sharpen":
            amt = float(rng.uniform(0.3, 1.0) * strength)
            sig = float(rng.uniform(0.8, 1.6) * res)
            blur = cv2.GaussianBlur(x, (0, 0), sig)
            x = x + amt * (x - blur)
            op_params[op] = {"amount": _r(amt), "sigma": _r(sig)}
        elif op == "resample":
            f = float(np.clip(rng.uniform(0.35, 0.8) / max(strength, 0.5) ** 0.5, 0.2, 0.95))
            sw, sh = max(8, int(round(w * f))), max(8, int(round(h * f)))
            small = cv2.resize(x, (sw, sh), interpolation=cv2.INTER_AREA)
            interp = cv2.INTER_LINEAR if rng.random() < 0.5 else cv2.INTER_CUBIC
            x = cv2.resize(small, (w, h), interpolation=interp)
            op_params[op] = {"factor": _r(f)}
        elif op == "jpeg":
            q = int(np.clip(round(rng.uniform(40, 90) - 10 * (strength - 1)), 40, 90))
            u8 = np.clip(np.rint(x * 255), 0, 255).astype(np.uint8)
            if u8.ndim == 3:
                u8 = cv2.cvtColor(u8, cv2.COLOR_RGB2BGR)
            ok, buf = cv2.imencode(".jpg", u8, [cv2.IMWRITE_JPEG_QUALITY, q])
            if ok:
                dec = cv2.imdecode(buf, cv2.IMREAD_UNCHANGED if u8.ndim == 2 else cv2.IMREAD_COLOR)
                if dec.ndim == 3:
                    dec = cv2.cvtColor(dec, cv2.COLOR_BGR2RGB)
                x = dec.astype(np.float32) / 255.0
            op_params[op] = {"quality": q}
        x = np.clip(x, 0.0, 1.0).astype(np.float32)
        params["ops"].append(op)
    if geo:
        params["ops"] = geo + params["ops"]
    params["op_params"] = op_params
    # rough total blur in px: lets a dataset builder drop copies whose fine defects are wiped out
    blur = op_params.get("defocus", {}).get("radius", 0.0) ** 2
    blur += (op_params.get("motion_blur", {}).get("length", 0.0) / 2) ** 2
    f = op_params.get("resample", {}).get("factor")
    blur += (1.0 / f - 1.0) ** 2 if f else 0.0
    params["blur_px"] = _r(math.sqrt(blur))
    out = np.clip(np.rint(x * 255.0), 0, 255).astype(np.uint8).reshape(shape)
    return out, params
