"""Procedural synthetic fabric defects on clean fabric images.

Every defect class of the unified scheme (see SPEC: hole, stain, broken_yarn, slub_knot, misweave,
fold_crease, contamination, other) has a seeded, deterministic generator. Uses:

* give test defects to clean-fabric categories that have none,
* stress-test the one-class fault model on varied fabrics,
* later, train a supervised head (DRAEM / GLASS style) on (image, mask) pairs.

API::

    rng = np.random.default_rng(2026)
    d = synthesize(image, "hole", rng)           # SynthDefect(image, mask, defect_class, params)
    d = random_defect(image, rng)                 # picks a class
    w = estimate_weave(image)                     # WeaveInfo(angle, angle2, period, confident)

``image`` is RGB uint8 (H x W x 3) or grayscale uint8 (H x W); the result keeps shape and dtype.
``mask`` is uint8 0/255, same H x W, and covers the visible defect (not the whole blend region).
``scale`` is the approximate defect size as a fraction of the image area (0.003 .. 0.08 by
default, log-uniform); line-like defects (broken yarn, crease, fibre) turn it into a length.
``params`` is JSON-serialisable (for the dataset manifest); ``params["visibility"]`` is the mean
absolute pixel change inside the mask. Draws below 5 are retried (up to 5 times); on texture-free
images (pure black / white) some classes can still come out invisible, so builders should skip
results with visibility < 5.

Only numpy is imported at module level; OpenCV is imported lazily (it is the ``qc`` extra).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np

DEFECT_CLASSES = (
    "hole",
    "stain",
    "broken_yarn",
    "slub_knot",
    "misweave",
    "fold_crease",
    "contamination",
    "other",
)
SCALE_RANGE = (0.003, 0.08)
MIN_SIDE = 64
# Sampling weights for random_defect (roughly how often each kind shows up on factory floors).
DEFAULT_WEIGHTS = {
    "hole": 1.0,
    "stain": 1.3,
    "broken_yarn": 1.3,
    "slub_knot": 1.0,
    "misweave": 1.0,
    "fold_crease": 0.8,
    "contamination": 1.0,
    "other": 0.6,
}
_MIN_VISIBLE = 5.0  # mean abs change (0..255) inside the mask below which a draw is retried


@dataclass
class SynthDefect:
    image: np.ndarray
    mask: np.ndarray
    defect_class: str
    params: dict = field(default_factory=dict)


@dataclass(frozen=True)
class WeaveInfo:
    angle: float  # degrees in [0, 180): primary yarn direction (0 = along +x, y points down)
    angle2: float  # the crossing yarn direction
    period: float  # yarn pitch in pixels
    confident: bool  # False when the image has no clear periodic structure


# --------------------------------------------------------------------------- basics


def _cv2():
    import cv2

    return cv2


def _check_image(image: np.ndarray) -> tuple[np.ndarray, str]:
    """Return a float32 H x W x 3 copy (0..255) and the input layout tag."""
    if not isinstance(image, np.ndarray) or image.dtype != np.uint8:
        raise TypeError("image must be a uint8 numpy array")
    if image.ndim == 2:
        layout = "gray"
        rgb = np.repeat(image[:, :, None], 3, axis=2)
    elif image.ndim == 3 and image.shape[2] == 1:
        layout = "gray1"
        rgb = np.repeat(image, 3, axis=2)
    elif image.ndim == 3 and image.shape[2] == 3:
        layout = "rgb"
        rgb = image
    else:
        raise ValueError(f"expected H x W or H x W x 3 image, got shape {image.shape}")
    if min(rgb.shape[:2]) < MIN_SIDE:
        raise ValueError(f"image sides must be >= {MIN_SIDE} px, got {rgb.shape[:2]}")
    return rgb.astype(np.float32), layout


def _restore(img_f: np.ndarray, layout: str) -> np.ndarray:
    out = np.clip(np.rint(img_f), 0, 255).astype(np.uint8)
    if layout == "rgb":
        return out
    gray = _cv2().cvtColor(out, _cv2().COLOR_RGB2GRAY)
    return gray if layout == "gray" else gray[:, :, None]


def _rng(rng) -> np.random.Generator:
    if isinstance(rng, np.random.Generator):
        return rng
    return np.random.default_rng(rng)


def _clean(value):
    """Make params JSON-serialisable."""
    if isinstance(value, dict):
        return {str(k): _clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_clean(v) for v in value]
    if isinstance(value, np.generic):
        value = value.item()
    if isinstance(value, float):
        return round(value, 4)
    return value


def _gray(img_f: np.ndarray) -> np.ndarray:
    return (0.299 * img_f[..., 0] + 0.587 * img_f[..., 1] + 0.114 * img_f[..., 2]).astype(
        np.float32
    )


def _to_lab(img_f: np.ndarray) -> np.ndarray:
    cv2 = _cv2()
    return cv2.cvtColor(np.clip(img_f / 255.0, 0, 1).astype(np.float32), cv2.COLOR_RGB2Lab)


def _from_lab(lab: np.ndarray) -> np.ndarray:
    cv2 = _cv2()
    lab = lab.astype(np.float32).copy()
    lab[..., 0] = np.clip(lab[..., 0], 0, 100)
    return np.clip(cv2.cvtColor(lab, cv2.COLOR_Lab2RGB), 0, 1) * 255.0


def _grid(h: int, w: int) -> tuple[np.ndarray, np.ndarray]:
    yy, xx = np.mgrid[0:h, 0:w]
    return yy.astype(np.float32), xx.astype(np.float32)


def _rot(h: int, w: int, cx: float, cy: float, theta_deg: float):
    """Coordinates along (u) and across (v) a direction through (cx, cy)."""
    yy, xx = _grid(h, w)
    t = math.radians(theta_deg)
    c, s = math.cos(t), math.sin(t)
    dx, dy = xx - cx, yy - cy
    return dx * c + dy * s, -dx * s + dy * c


def _smoothstep(x: np.ndarray) -> np.ndarray:
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3.0 - 2.0 * x)


def _smooth_noise(shape, cell: float, rng: np.random.Generator, octaves: int = 3) -> np.ndarray:
    """Zero-mean, unit-std fractal value noise; ``cell`` is the coarsest feature size in px."""
    cv2 = _cv2()
    h, w = shape
    out = np.zeros((h, w), np.float32)
    amp = 1.0
    for o in range(octaves):
        c = max(1.0, cell / (2**o))
        gh, gw = int(h / c) + 3, int(w / c) + 3
        g = rng.standard_normal((gh, gw)).astype(np.float32)
        up = cv2.resize(g, (int(math.ceil(gw * c)), int(math.ceil(gh * c))), cv2.INTER_CUBIC)
        out += amp * up[:h, :w]
        amp *= 0.5
    sd = float(out.std())
    return (out - float(out.mean())) / (sd if sd > 1e-6 else 1.0)


def _local_stats(img_f: np.ndarray, cx: float, cy: float, r: float) -> dict:
    h, w = img_f.shape[:2]
    r = max(8.0, r)
    x0, x1 = int(max(0, cx - r)), int(min(w, cx + r + 1))
    y0, y1 = int(max(0, cy - r)), int(min(h, cy + r + 1))
    patch = img_f[y0:y1, x0:x1].reshape(-1, 3)
    if patch.shape[0] < 4:
        patch = img_f.reshape(-1, 3)
    lum = patch @ np.array([0.299, 0.587, 0.114], np.float32)
    lo, hi = np.percentile(lum, [15, 85])
    light = patch[lum >= hi].mean(0) if (lum >= hi).any() else patch.mean(0)
    dark = patch[lum <= lo].mean(0) if (lum <= lo).any() else patch.mean(0)
    mean = patch.mean(0)
    return {
        "mean": mean,
        "light": light,
        "dark": dark,
        "lum": float(lum.mean()),
        "contrast": float(hi - lo),
    }


def _place(h: int, w: int, extent: float, rng: np.random.Generator) -> tuple[float, float]:
    """Random centre keeping a defect of half-size ``extent`` mostly inside the image."""
    mx = min(extent * 0.8, w * 0.45)
    my = min(extent * 0.8, h * 0.45)
    return float(rng.uniform(mx, w - mx)), float(rng.uniform(my, h - my))


def _sample_scale(rng: np.random.Generator) -> float:
    lo, hi = SCALE_RANGE
    return float(math.exp(rng.uniform(math.log(lo), math.log(hi))))


def _blob_field(h, w, cx, cy, radius, rng, rough=0.2, noise_amp=0.2, elong=1.0, angle=0.0):
    """Normalised distance field of an irregular blob: < 1 inside."""
    u, v = _rot(h, w, cx, cy, angle)
    v = v * elong
    r = np.sqrt(u * u + v * v) / max(radius, 1.0)
    th = np.arctan2(v, u)
    rad = np.ones_like(r)
    for k in range(2, 7):
        rad += rough * float(rng.normal(0, 1)) / k * np.cos(k * th + float(rng.uniform(0, 6.283)))
    rad = np.clip(rad, 0.45, 1.8)
    noise = _smooth_noise((h, w), max(2.0, radius / 2.5), rng)
    return r / rad + noise_amp * noise * np.sqrt(np.clip(r, 0, 4))


def _largest_component(m: np.ndarray) -> np.ndarray:
    cv2 = _cv2()
    n, lab, stats, _ = cv2.connectedComponentsWithStats(m.astype(np.uint8), connectivity=8)
    if n <= 2:
        return m
    keep = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    return lab == keep


def _drop_specks(m: np.ndarray, rel: float = 0.03, min_px: int = 12) -> np.ndarray:
    """Remove connected components smaller than ``rel`` of the largest (and < min_px)."""
    cv2 = _cv2()
    n, lab, stats, _ = cv2.connectedComponentsWithStats(m.astype(np.uint8), connectivity=8)
    if n <= 2:
        return m
    areas = stats[1:, cv2.CC_STAT_AREA]
    thr = max(min_px, rel * float(areas.max()))
    keep = np.zeros(n, bool)
    keep[1:] = areas >= thr
    return keep[lab]


def _binary(x: np.ndarray) -> np.ndarray:
    return np.where(x, 255, 0).astype(np.uint8)


def _dilate(mask_u8: np.ndarray, px: int) -> np.ndarray:
    if px <= 0:
        return mask_u8
    cv2 = _cv2()
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * px + 1, 2 * px + 1))
    return cv2.dilate(mask_u8, k)


def _yarn_colour(stats: dict, rng: np.random.Generator) -> np.ndarray:
    return stats["light"] if rng.random() < 0.6 else stats["mean"]


def _contrast_colour(stats: dict, rng: np.random.Generator, min_dl: float = 45.0) -> np.ndarray:
    """A plausible foreign-fibre colour that stands out from the local fabric."""
    lum = stats["lum"]
    for _ in range(8):
        kind = rng.choice(["dark", "light", "colour"], p=[0.45, 0.25, 0.30])
        if kind == "dark":
            base = rng.uniform(10, 60)
            col = np.array([base * 1.1, base, base * 0.85]) * rng.uniform(0.8, 1.1, 3)
        elif kind == "light":
            col = rng.uniform(200, 250) * rng.uniform(0.92, 1.0, 3)
        else:
            hue = rng.uniform(0, 180)
            hsv = np.uint8([[[hue, rng.uniform(150, 255), rng.uniform(90, 240)]]])
            col = _cv2().cvtColor(hsv, _cv2().COLOR_HSV2RGB)[0, 0].astype(np.float32)
        col_lum = float(col @ np.array([0.299, 0.587, 0.114]))
        if abs(col_lum - lum) >= min_dl or kind == "colour":
            return np.asarray(col, np.float32)
    return np.full(3, 15.0 if lum > 128 else 235.0, np.float32)


# --------------------------------------------------------------------------- weave estimate


def _adiff(a: float, b: float) -> float:
    d = abs(a - b) % 180.0
    return min(d, 180.0 - d)


def estimate_weave(image: np.ndarray) -> WeaveInfo:
    """Dominant yarn directions and pitch.

    Candidates come from peaks of the windowed FFT (orthogonal pairs with equal period are yarn
    grids); among them the one whose axes carry most gradient-edge energy wins, which rejects the
    diagonal float lattice of plain weave and the twill line.
    """
    cv2 = _cv2()
    img_f, _ = _check_image(image)
    g = _gray(img_f)
    h, w = g.shape
    s = min(256, h, w)
    y0, x0 = (h - s) // 2, (w - s) // 2
    crop = g[y0 : y0 + s, x0 : x0 + s].astype(np.float32)
    crop = crop - float(crop.mean())
    win = np.outer(np.hanning(s), np.hanning(s)).astype(np.float32)
    spec = np.abs(np.fft.fftshift(np.fft.fft2(crop * win))).astype(np.float32)
    k = s // 2
    ky, kx = np.mgrid[-k : s - k, -k : s - k]
    r = np.hypot(kx, ky)
    valid = (r >= max(2.5, s / 48.0)) & (r <= s / 2.1) & ((ky > 0) | ((ky == 0) & (kx > 0)))
    spec = spec * np.sqrt(r)  # whiten the 1/f fall-off so fine yarn peaks beat print motifs
    fm = np.where(valid, spec, 0).astype(np.float32)
    top = float(fm.max())
    med = float(np.median(spec[valid])) if valid.any() else 0.0
    fallback_p = float(np.clip(min(h, w) / 80.0, 3.0, 12.0))
    if top <= 1e-6 or top < 8.0 * max(med, 1e-6):
        return WeaveInfo(0.0, 90.0, fallback_p, False)
    peaks = (fm == cv2.dilate(fm, np.ones((3, 3), np.uint8))) & (fm > 0.06 * top)
    ys, xs = np.nonzero(peaks)
    order = np.argsort(-fm[ys, xs])[:30]
    pk = []
    for i in order:
        ang = math.degrees(math.atan2(ky[ys[i], xs[i]], kx[ys[i], xs[i]])) % 180.0
        pk.append((ang, s / float(r[ys[i], xs[i]]), float(fm[ys[i], xs[i]] / top)))
    # candidates (strength, period, freq angle a, freq angle b)
    cands = [(m, p, a, (a + 90.0) % 180.0) for a, p, m in pk[:3]]
    pairs = []
    for i, (a, p, m) in enumerate(pk):
        for b, q, n in pk[i + 1 :]:
            tol = max(3.0, math.degrees(1.5 / (s / p)))
            if abs(_adiff(a, b) - 90.0) < tol and abs(p - q) / max(p, q) < 0.12:
                pairs.append((m + n, (p + q) / 2.0, a, b))
    if pairs:
        best = max(x[0] for x in pairs)
        cands += [x for x in pairs if x[0] >= 0.1 * best]
    gb = cv2.GaussianBlur(crop, (0, 0), 0.8)
    gx = cv2.Scharr(gb, cv2.CV_32F, 1, 0)
    gy = cv2.Scharr(gb, cv2.CV_32F, 0, 1)
    wgt = (gx * gx + gy * gy).ravel()
    ori = np.degrees(np.arctan2(gy, gx)).ravel() % 180.0
    hist = np.bincount(np.rint(ori).astype(int) % 180, weights=wgt, minlength=180)
    hist = hist / max(float(hist.sum()), 1e-9)
    hist3 = np.concatenate([hist, hist, hist])

    def edge_score(t: float) -> float:
        tot = 0.0
        for tt in (t, t + 90.0):
            i = int(round(tt)) % 180
            tot += float(hist3[180 + i - 6 : 180 + i + 7].sum())
        return tot

    _, (_, period, fa, fb) = max(
        ((edge_score(c[2]) * (1.0 + 0.15 * c[0]), c) for c in cands), key=lambda z: z[0]
    )
    # yarns run perpendicular to their frequency vector
    a1, a2 = (fa + 90.0) % 180.0, (fb + 90.0) % 180.0
    period = float(np.clip(period, 2.0, max(4.0, min(h, w) / 4.0)))
    return WeaveInfo(round(a1, 2), round(a2, 2), period, True)


# --------------------------------------------------------------------------- stroke rendering


def _draw_strokes(shape, strokes, ss: int = 4):
    """Render antialiased polylines.

    strokes: list of (points Nx2 float (x, y), thickness px, rgb colour). Returns (alpha HxW in
    0..1, colour HxWx3) with later strokes on top.
    """
    cv2 = _cv2()
    h, w = shape
    alpha = np.zeros((h, w), np.float32)
    colour = np.zeros((h, w, 3), np.float32)
    if not strokes:
        return alpha, colour
    allp = np.concatenate([np.asarray(p, np.float32) for p, _, _ in strokes])
    pad = int(math.ceil(max(t for _, t, _ in strokes))) + 3
    x0 = int(max(0, math.floor(allp[:, 0].min()) - pad))
    y0 = int(max(0, math.floor(allp[:, 1].min()) - pad))
    x1 = int(min(w, math.ceil(allp[:, 0].max()) + pad + 1))
    y1 = int(min(h, math.ceil(allp[:, 1].max()) + pad + 1))
    if x1 <= x0 or y1 <= y0:
        return alpha, colour
    bw, bh = x1 - x0, y1 - y0
    a_ss = np.zeros((bh * ss, bw * ss), np.uint8)
    c_ss = np.zeros((bh * ss, bw * ss, 3), np.uint8)
    shift = 2
    for pts, thick, col in strokes:
        p = (np.asarray(pts, np.float32) - [x0 - 0.5, y0 - 0.5]) * ss - 0.5
        p = np.rint(p * (1 << shift)).astype(np.int32).reshape(-1, 1, 2)
        t = max(1, int(round(thick * ss)))
        c = tuple(int(v) for v in np.clip(col, 0, 255))
        cv2.polylines(c_ss, [p], False, c, t + 2 * ss, cv2.LINE_8, shift)
        cv2.polylines(a_ss, [p], False, 255, t, cv2.LINE_AA, shift)
    a = cv2.resize(a_ss, (bw, bh), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
    c = cv2.resize(c_ss, (bw, bh), interpolation=cv2.INTER_AREA).astype(np.float32)
    alpha[y0:y1, x0:x1] = a
    colour[y0:y1, x0:x1] = c
    return alpha, colour


def _curly_path(x, y, heading, length, rng, curl=0.25, step=1.0):
    """Smooth random-walk curve (a loose yarn or fibre). Returns Nx2 (x, y)."""
    n = max(3, int(length / step))
    pts = np.empty((n, 2), np.float32)
    kappa = rng.normal(0, curl * 0.3)
    for i in range(n):
        pts[i] = (x, y)
        kappa = 0.85 * kappa + rng.normal(0, curl * 0.15)
        heading += kappa * step
        x += math.cos(heading) * step
        y += math.sin(heading) * step
    return pts


def _composite(img_f, colour, alpha):
    a = alpha[..., None]
    return img_f * (1.0 - a) + colour * a


# --------------------------------------------------------------------------- defects


def _hole(img, rng, scale, weave):
    cv2 = _cv2()
    h, w = img.shape[:2]
    p = float(np.clip(weave.period, 2.5, 30.0))
    radius = math.sqrt(scale * h * w / math.pi)
    elong = float(rng.uniform(1.0, 2.0))
    ang = (weave.angle if rng.random() < 0.5 else weave.angle2) + float(rng.normal(0, 8))
    cx, cy = _place(h, w, radius * elong, rng)
    field_ = _blob_field(h, w, cx, cy, radius * math.sqrt(elong), rng, 0.22, 0.10, elong, ang)
    field_ = field_ + _smooth_noise((h, w), max(1.5, p * 0.8), rng, 2) * min(0.18, 0.5 * p / radius)
    inside = field_ < 1.0
    if inside.sum() < 6:
        inside = field_ < max(1.0, float(np.partition(field_.ravel(), 30)[30]))
    inside = _largest_component(inside)
    in_u8 = _binary(inside)
    st = _local_stats(img, cx, cy, radius * 2)

    kind = str(rng.choice(["dark", "backlit", "surface", "underlayer"], p=[0.4, 0.2, 0.2, 0.2]))
    noise = _smooth_noise((h, w), max(3.0, radius / 3), rng)[..., None]
    if kind == "dark":
        base = rng.uniform(4, 40) * rng.uniform(0.85, 1.1, 3)
        back = base + 4.0 * noise
    elif kind == "backlit":
        back = rng.uniform(205, 250) * rng.uniform(0.95, 1.0, 3) + 3.0 * noise
    elif kind == "surface":
        for _ in range(6):  # table / floor / skin-ish: mostly desaturated
            grey = rng.uniform(20, 235)
            base = grey * rng.uniform(0.85, 1.12, 3)
            if abs(float(base @ [0.299, 0.587, 0.114]) - st["lum"]) > 50:
                break
        back = base + 5.0 * noise
    else:
        sh = rng.uniform(-12, 12, 2) * p
        m = np.float32([[1, 0, sh[0]], [0, 1, sh[1]]])
        under = cv2.warpAffine(img, m, (w, h), borderMode=cv2.BORDER_REFLECT_101)
        under = cv2.GaussianBlur(under, (0, 0), max(1.0, p * 0.6))
        back = under * rng.uniform(0.15, 0.35)
    back = np.broadcast_to(back, img.shape).astype(np.float32)
    # inner edge shadow: the cut edge has thickness, the backdrop is darker near it
    d_in = cv2.distanceTransform(in_u8, cv2.DIST_L2, 3)
    if kind != "backlit":
        back = back * (1.0 - 0.45 * np.exp(-d_in / max(1.0, p * 0.7)))[..., None]
    # outer shadow / compression ring
    d_out = cv2.distanceTransform(255 - in_u8, cv2.DIST_L2, 3)
    k_sh = float(rng.uniform(0.12, 0.32))
    sw = float(np.clip(p * 0.45, 1.0, 3.0))
    shade = k_sh * np.exp(-d_out / sw) * (~inside)
    out = img * (1.0 - shade)[..., None]
    soft = cv2.GaussianBlur(inside.astype(np.float32), (0, 0), 0.6)
    out = _composite(out, back, soft)

    # frayed yarn ends sticking into the hole along the weave directions
    cnts, _ = cv2.findContours(in_u8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    strokes = []
    if cnts:
        pts = np.concatenate([c.reshape(-1, 2) for c in cnts]).astype(np.float32)
        n = int(len(pts) / max(p, 2.0) * rng.uniform(0.25, 0.6))
        dirs = [math.radians(weave.angle), math.radians(weave.angle2)]
        gy, gx = np.gradient(cv2.GaussianBlur(inside.astype(np.float32), (0, 0), 2.0))
        for i in rng.choice(len(pts), size=min(n, 400), replace=True):
            px, py = float(pts[i, 0]), float(pts[i, 1])
            nx, ny = float(gx[int(py), int(px)]), float(gy[int(py), int(px)])  # points inward
            nn = math.hypot(nx, ny)
            if nn < 1e-6:
                continue
            nx, ny = nx / nn, ny / nn
            best = max(dirs, key=lambda t: abs(math.cos(t) * nx + math.sin(t) * ny))
            dx, dy = math.cos(best), math.sin(best)
            dot = dx * nx + dy * ny
            if abs(dot) < 0.35:
                continue
            if dot < 0:
                dx, dy = -dx, -dy
            length = p * float(rng.uniform(0.4, 1.6))
            sx, sy = px - dx * p * 0.3, py - dy * p * 0.3
            path = [(sx, sy)]
            for t in (0.5, 1.0):
                lat = float(rng.normal(0, 0.07)) * length * t
                path.append((sx + dx * length * t - dy * lat, sy + dy * length * t + dx * lat))
            sxi = int(np.clip(px - dx * p, 0, w - 1))
            syi = int(np.clip(py - dy * p, 0, h - 1))
            col = img[syi, sxi] * float(rng.uniform(0.9, 1.15))
            if kind == "backlit":
                col = col * 0.35
            thick = float(np.clip(p * rng.uniform(0.18, 0.32), 0.7, 3.0))
            strokes.append((np.array(path), thick, col))
    fa, fc = _draw_strokes((h, w), strokes)
    out = _composite(out, fc, fa * float(rng.uniform(0.8, 1.0)))
    vis = inside | (fa > 0.35) | (shade > 0.05)
    mask = _dilate(_binary(vis), 1)
    return out, mask, {"variant": kind, "center": [cx, cy], "radius": radius, "elong": elong}


def _stain(img, rng, scale, weave):
    cv2 = _cv2()
    h, w = img.shape[:2]
    radius = math.sqrt(scale * h * w / math.pi)
    elong = float(rng.uniform(1.0, 1.7))
    cx, cy = _place(h, w, radius * elong, rng)
    field_ = _blob_field(
        h, w, cx, cy, radius * math.sqrt(elong), rng, 0.3, 0.22, elong, float(rng.uniform(0, 180))
    )
    edge = float(rng.uniform(0.08, 0.4))
    core = _smoothstep((1.0 - field_) / edge)
    conc = np.clip(0.8 + 0.22 * _smooth_noise((h, w), max(3.0, radius / 2), rng), 0.45, 1.15)
    alpha = np.clip(core * conc, 0, 1).astype(np.float32)
    support = _drop_specks(alpha > 0.02, 0.03)
    alpha = alpha * cv2.GaussianBlur(support.astype(np.float32), (0, 0), 1.0)
    lab = _to_lab(img)
    st = _local_stats(img, cx, cy, radius * 1.5)
    lmean = float(lab[..., 0][field_ < 1.0].mean()) if (field_ < 1.0).any() else 50.0
    if lmean < 30:
        variant = str(rng.choice(["bleach", "oil", "colour"], p=[0.45, 0.3, 0.25]))
    else:
        variant = str(rng.choice(["water", "oil", "dirt", "colour"], p=[0.35, 0.25, 0.2, 0.2]))
    d_l, d_a, d_b, chroma, ring_amp, gloss, speckle, lmul = 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0
    if variant == "water":
        d_l, d_a, d_b = rng.uniform(6, 20), rng.uniform(0, 5), rng.uniform(6, 22)
        ring_amp = rng.uniform(0.5, 1.2) * d_l
    elif variant == "oil":
        lmul, chroma, gloss = rng.uniform(0.55, 0.82), rng.uniform(1.05, 1.35), rng.uniform(2, 6)
    elif variant == "dirt":
        d_l, chroma = rng.uniform(10, 32), rng.uniform(0.4, 0.8)
        d_a, d_b, speckle = rng.uniform(0, 4), rng.uniform(2, 10), rng.uniform(2, 7)
        ring_amp = rng.uniform(0, 0.4) * d_l
    elif variant == "colour":
        hue = rng.uniform(0, 2 * math.pi)
        mag = rng.uniform(10, 26)
        d_a, d_b = mag * math.cos(hue), mag * math.sin(hue)
        d_l = rng.uniform(2, 16) if lmean >= 30 else rng.uniform(-14, 0)
        ring_amp = rng.uniform(0, 0.5) * abs(d_l)
    else:  # bleach / dust on dark fabric: lighter, greyer
        d_l, chroma, d_b = -rng.uniform(8, 24), rng.uniform(0.3, 0.7), rng.uniform(-3, 5)
        ring_amp = -rng.uniform(0, 0.3) * abs(d_l)
    rw = float(rng.uniform(0.03, 0.08))
    ring = np.exp(-(((field_ - (1.0 - 0.25 * edge)) / rw) ** 2)) * (field_ < 1.1)
    out_lab = lab.copy()
    lch = lab[..., 0]
    if variant == "oil":
        out_lab[..., 0] = lch * (1.0 - (1.0 - lmul) * alpha)
        mean_l = cv2.GaussianBlur(lch, (0, 0), max(1.0, weave.period))
        out_lab[..., 0] -= 0.25 * alpha * (lch - mean_l)  # translucent: less texture contrast
        sheen = np.clip(_smooth_noise((h, w), max(3.0, radius / 2), rng), 0, None)
        out_lab[..., 0] += gloss * alpha * sheen
    else:
        out_lab[..., 0] = lch - d_l * alpha - ring_amp * ring
    if speckle:
        fine = np.clip(_smooth_noise((h, w), max(1.5, weave.period * 0.7), rng, 2), 0, None)
        out_lab[..., 0] -= speckle * alpha * fine
    out_lab[..., 1] = lab[..., 1] * (1.0 + (chroma - 1.0) * alpha) + d_a * alpha
    out_lab[..., 2] = (
        lab[..., 2] * (1.0 + (chroma - 1.0) * alpha)
        + d_b * alpha
        + 0.3 * abs(ring_amp) * ring * (1 if variant == "water" else 0)
    )
    out = _from_lab(out_lab)
    mean_chroma = float(np.hypot(lab[..., 1], lab[..., 2]).mean())
    eff_l = (lmean * (1 - lmul) if variant == "oil" else abs(d_l)) * alpha + abs(ring_amp) * ring
    eff_c = (math.hypot(d_a, d_b) + mean_chroma * abs(chroma - 1.0)) * alpha
    eff = np.sqrt(eff_l**2 + 0.5 * eff_c**2)
    mask = _binary(eff > 3.0)
    params = {
        "variant": variant,
        "center": [cx, cy],
        "radius": radius,
        "dL": float(d_l),
        "da": float(d_a),
        "db": float(d_b),
        "chroma": float(chroma),
        "L_mul": float(lmul),
        "ring": float(ring_amp),
        "fabric_lum": st["lum"],
    }
    return out, mask, params


def _broken_yarn(img, rng, scale, weave):
    cv2 = _cv2()
    h, w = img.shape[:2]
    p = float(np.clip(weave.period, 2.5, 30.0))
    theta = weave.angle if rng.random() < 0.5 else weave.angle2
    diag = math.hypot(h, w)
    full = rng.random() < 0.3
    length = (
        2 * diag
        if full
        else float(np.clip(math.sqrt(scale * h * w) * rng.uniform(1.5, 4.5), 8 * p, 2 * diag))
    )
    n_lines = int(rng.choice([1, 1, 1, 2, 3]))
    cx, cy = _place(h, w, min(length / 2, diag / 3), rng)
    u, v = _rot(h, w, cx, cy, theta)
    width = float(np.clip(p * rng.uniform(0.45, 0.9), 1.2, 12.0))
    st = _local_stats(img, cx, cy, max(4 * p, 24))
    if st["lum"] < 60:
        appearance = str(rng.choice(["light", "shift"], p=[0.6, 0.4]))
    elif st["lum"] > 120:  # lightening an already light fabric leaves no visible gap
        appearance = str(rng.choice(["dark", "shift"], p=[0.6, 0.4]))
    else:
        appearance = str(rng.choice(["dark", "light", "shift"], p=[0.4, 0.2, 0.4]))
    alpha = np.zeros((h, w), np.float32)
    core = np.zeros((h, w), bool)
    for k in range(n_lines):
        off = (k - (n_lines - 1) / 2.0) * p * float(rng.uniform(0.9, 1.15))
        a_v = np.clip((width / 2 - np.abs(v - off)) / 0.8 + 0.5, 0, 1)
        a_u = np.clip((length / 2 - np.abs(u)) / max(p * 0.6, 1.0) + 0.5, 0, 1)
        a = a_v * a_u
        alpha = np.maximum(alpha, a)
        core |= a > 0.45
    if appearance == "dark":
        factor = float(rng.uniform(0.4, 0.75))
        target = img * factor
        along = cv2.GaussianBlur(img, (0, 0), max(0.8, p * 0.5))
        target = 0.5 * target + 0.5 * along * factor
    elif appearance == "light":
        f = float(rng.uniform(0.25, 0.55))
        target = img + (np.maximum(st["light"], 140.0) * 1.15 - img) * f
    else:  # crossing yarns seen through the gap: content shifted by half a pitch across
        t = math.radians(theta)
        sh = p * 0.5
        m = np.float32([[1, 0, -math.sin(t) * sh], [0, 1, math.cos(t) * sh]])
        target = cv2.warpAffine(img, m, (w, h), borderMode=cv2.BORDER_REFLECT_101)
        target = target * float(rng.uniform(0.7, 0.9))
    out = _composite(img, target.astype(np.float32), alpha)
    # loose curling yarn end at a break point
    strokes = []
    if rng.random() < 0.75:
        t = math.radians(theta)
        ends = [length / 2, -length / 2] if not full else [float(rng.uniform(-diag / 4, diag / 4))]
        ub = float(rng.choice(ends))
        bx, by = cx + math.cos(t) * ub, cy + math.sin(t) * ub
        if 0 <= bx < w and 0 <= by < h:
            heading = t + (0 if ub < 0 else math.pi) + float(rng.normal(0, 0.6))
            path = _curly_path(
                bx,
                by,
                heading,
                p * float(rng.uniform(3, 10)),
                rng,
                curl=float(rng.uniform(0.06, 0.2)),
            )
            col = np.maximum(st["light"], st["mean"]) * float(rng.uniform(0.95, 1.15))
            thick = max(0.8, width * float(rng.uniform(0.45, 0.8)))
            shadow = path + np.float32([1.0, 1.0])
            strokes.append((shadow, thick, col * 0.45))
            strokes.append((path, thick, col))
    fa, fc = _draw_strokes((h, w), strokes)
    out = _composite(out, fc, fa)
    # a gap can vanish where the shifted texture matches the original: the mask keeps only the
    # stretches of the line that visibly changed (smoothed along a pitch), not the whole line
    diff = np.abs(out - img).max(axis=2)
    k = max(3, int(round(p)) | 1)
    seen = (cv2.blur(diff, (k, k)) >= 8.0).astype(np.uint8)
    close = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * k + 1, 2 * k + 1))
    seen = cv2.morphologyEx(seen, cv2.MORPH_CLOSE, close) > 0  # bridge short gaps in a line
    trimmed = _drop_specks(core & seen, 0.05)
    if trimmed.any():
        core = trimmed
    mask = _dilate(_binary(core | (fa > 0.3)), 1)
    params = {
        "variant": appearance,
        "theta": theta,
        "lines": n_lines,
        "length": min(length, diag),
        "width": width,
        "full_width": bool(full),
        "loose_end": bool(strokes),
    }
    return out, mask, params


def _slub_knot(img, rng, scale, weave):
    cv2 = _cv2()
    h, w = img.shape[:2]
    p = float(np.clip(weave.period, 2.5, 30.0))
    theta = (weave.angle if rng.random() < 0.6 else weave.angle2) + float(rng.normal(0, 2))
    thick = float(np.clip(p * rng.uniform(1.2, 2.2), 3.0, 0.12 * min(h, w)))
    knot = rng.random() < 0.35
    if knot:
        length = thick * float(rng.uniform(1.0, 1.6))
    else:
        area = scale * h * w * float(rng.uniform(0.25, 0.8))
        length = float(np.clip(area / thick, 4 * p, 16 * p))
    length = min(length, 0.6 * min(h, w))
    cx, cy = _place(h, w, length / 2 + thick, rng)
    u, v = _rot(h, w, cx, cy, theta)
    v = v - float(rng.normal(0, 0.12)) * thick * np.sin(np.pi * u / length)
    s = np.clip(2 * np.abs(u) / length, 0, 1)
    hw = thick / 2 * (1 - s**2) ** (0.35 if knot else 0.6)
    a = np.clip((hw - np.abs(v)) / 1.1 + 0.5, 0, 1) * (np.abs(u) < length / 2)
    interlaced = (not knot) and rng.random() < 0.6
    if interlaced:  # the thick yarn dives under crossing yarns every pitch
        wave = np.sin(np.pi * u / p + float(rng.uniform(0, 6.28)))
        a = a * (0.4 + 0.6 * (0.5 + 0.5 * np.tanh(3.0 * wave)))
    a = a * float(rng.uniform(0.75, 1.0))
    st = _local_stats(img, cx, cy, max(length, 4 * p))
    base = st["light"] + (st["light"] - st["mean"]) * float(rng.uniform(0.0, 0.4))
    base = base + float(rng.uniform(4, 22))
    if st["lum"] > 200:
        base = st["mean"] * float(rng.uniform(0.92, 1.0))  # thick place on white: rely on shade
    rel = np.clip(np.abs(v) / np.maximum(hw, 0.5), 0, 1)
    light_dir = float(rng.uniform(-0.6, 0.6))
    shade = 0.7 + 0.3 * np.sqrt(1 - rel**2) + light_dir * 0.2 * (v / np.maximum(hw, 0.5))
    tw = math.radians(float(rng.uniform(20, 40)))
    stri = 1 + 0.05 * np.sin(2 * np.pi * (u * math.cos(tw) + v * math.sin(tw)) / max(p * 0.6, 2))
    fine = 1 + 0.06 * _smooth_noise((h, w), 1.5, rng, 2)
    col = base[None, None, :] * (shade * stri * fine)[..., None]
    # shadow cast beside the thick yarn
    t = math.radians(theta)
    off = float(rng.uniform(1.0, 2.0)) * (1 if light_dir < 0 else -1)
    m = np.float32([[1, 0, -math.sin(t) * off], [0, 1, math.cos(t) * off]])
    sh = cv2.warpAffine(a.astype(np.float32), m, (w, h))
    sh = cv2.GaussianBlur(sh, (0, 0), 1.0) * (1 - a) * float(rng.uniform(0.2, 0.4))
    out = img * (1 - sh)[..., None]
    out = _composite(out, col.astype(np.float32), a.astype(np.float32))
    strokes = []
    if knot:
        for sgn in (-1, 1):
            tl = p * float(rng.uniform(1.0, 3.0))
            x0 = cx + sgn * math.cos(t) * length * 0.4
            y0 = cy + sgn * math.sin(t) * length * 0.4
            path = _curly_path(x0, y0, t if sgn > 0 else t + math.pi, tl, rng, curl=0.15)
            strokes.append((path, max(0.8, thick * 0.25), base))
    for _ in range(int(rng.integers(2, 8))):  # hairiness: stray fibres off the thick place
        uu = float(rng.uniform(-0.4, 0.4)) * length
        side = float(rng.choice([-1, 1]))
        x0 = cx + math.cos(t) * uu - math.sin(t) * side * thick * 0.4
        y0 = cy + math.sin(t) * uu + math.cos(t) * side * thick * 0.4
        head = t + side * float(rng.uniform(0.3, 1.2)) + (0 if rng.random() < 0.5 else math.pi)
        path = _curly_path(x0, y0, head, p * float(rng.uniform(0.6, 1.8)), rng, curl=0.2)
        strokes.append((path, 0.6, base * 0.95))
    fa, fc = _draw_strokes((h, w), strokes)
    out = _composite(out, fc, fa)
    vis = (a > 0.3) | (sh > 0.06) | (fa > 0.3)
    params = {
        "variant": "knot" if knot else "slub",
        "interlaced": bool(interlaced),
        "theta": theta,
        "length": length,
        "thickness": thick,
        "center": [cx, cy],
    }
    return out, _dilate(_binary(vis), 1), params


def _line_kernel(length: float, angle_deg: float) -> np.ndarray:
    cv2 = _cv2()
    size = int(math.ceil(length)) | 1
    size = max(size, 3)
    ker = np.zeros((size * 4, size * 4), np.uint8)
    c = size * 2
    t = math.radians(angle_deg)
    dx, dy = math.cos(t) * length * 2, math.sin(t) * length * 2
    cv2.line(ker, (int(c - dx), int(c - dy)), (int(c + dx), int(c + dy)), 255, 4, cv2.LINE_AA)
    ker = cv2.resize(ker, (size, size), interpolation=cv2.INTER_AREA).astype(np.float32)
    return ker / max(float(ker.sum()), 1e-6)


def _misweave(img, rng, scale, weave):
    cv2 = _cv2()
    h, w = img.shape[:2]
    p = float(np.clip(weave.period, 2.5, 30.0))
    theta = weave.angle if rng.random() < 0.5 else weave.angle2
    diag = math.hypot(h, w)
    variant = str(rng.choice(["band", "patch", "float", "bar"], p=[0.3, 0.25, 0.25, 0.2]))
    area = scale * h * w
    if variant in ("band", "bar"):
        span = diag * 2 if rng.random() < 0.6 else float(rng.uniform(0.4, 0.9)) * diag
        visible_span = min(span, max(h, w))
        bw = float(np.clip(area / visible_span, 2 * p, 0.3 * min(h, w)))
    else:
        lu = float(np.clip(math.sqrt(area) * rng.uniform(1.0, 3.0), 4 * p, 0.8 * max(h, w)))
        span, bw = lu, float(np.clip(area / lu, 2 * p, 0.4 * min(h, w)))
    cx, cy = _place(h, w, min(span / 2, bw * 2), rng)
    u, v = _rot(h, w, cx, cy, theta)
    feather = 0.8 if variant != "bar" else max(0.8, p * 0.5)
    a_v = np.clip((bw / 2 - np.abs(v)) / feather + 0.5, 0, 1)
    a_u = np.clip((span / 2 - np.abs(u)) / feather + 0.5, 0, 1)
    region = (a_v * a_u).astype(np.float32)
    params = {"variant": variant, "theta": theta, "width": bw, "length": min(span, diag)}
    if variant in ("band", "patch"):
        rot = float(rng.choice([-1, 1]) * rng.uniform(3, 14))
        if variant == "patch" and rng.random() < 0.3:
            rot = 90.0 + float(rng.normal(0, 3))
        sc = float(rng.choice([rng.uniform(0.78, 0.92), rng.uniform(1.08, 1.3)]))
        m = cv2.getRotationMatrix2D((cx, cy), rot, sc)
        t = math.radians(theta)
        shift = p * float(rng.uniform(0.3, 0.7))
        m[0, 2] += -math.sin(t) * shift
        m[1, 2] += math.cos(t) * shift
        src = cv2.warpAffine(
            img, m, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT_101
        )
        src = src * float(rng.uniform(0.9, 1.1))
        out = None
        mask_u8 = _binary(region > 0.5)
        ys, xs = np.nonzero(mask_u8)
        if (
            variant == "patch"
            and len(xs)
            and xs.min() > 2
            and ys.min() > 2
            and xs.max() < w - 3
            and ys.max() < h - 3
            and rng.random() < 0.6
        ):
            try:
                out = _seamless(src, img, mask_u8)
                params["blend"] = "poisson"
            except Exception:  # OpenCV raises cv2.error on odd ROIs
                out = None
        if out is None:
            out = _composite(img, src.astype(np.float32), region)
            params["blend"] = "alpha"
        params.update({"rotation": rot, "rescale": sc, "shift": shift})
        vis = region > 0.5
    elif variant == "float":
        n = int(rng.integers(1, 5))
        alpha = np.zeros((h, w), np.float32)
        cyl = np.ones((h, w), np.float32)
        for k in range(n):
            off = (k - (n - 1) / 2.0) * p * 2
            fw = p * float(rng.uniform(0.8, 1.6))
            la = float(span * rng.uniform(0.5, 1.0))
            a = np.clip((fw / 2 - np.abs(v - off)) / 0.7 + 0.5, 0, 1)
            a = a * np.clip((la / 2 - np.abs(u - rng.uniform(-0.2, 0.2) * span)) / 1.0 + 0.5, 0, 1)
            rel = np.clip(np.abs(v - off) / (fw / 2), 0, 1)
            cyl = np.where(a > alpha, 0.8 + 0.2 * np.sqrt(1 - rel**2), cyl)
            alpha = np.maximum(alpha, a)
        ker = _line_kernel(p * float(rng.uniform(3, 8)), theta)
        smear = cv2.filter2D(img, -1, ker, borderType=cv2.BORDER_REFLECT_101)
        st = _local_stats(img, cx, cy, span / 2)
        lift = float(rng.uniform(0.15, 0.45))
        # fibres along the floating yarn: noise stretched along theta, a few % of brightness
        streak = cv2.filter2D(
            rng.standard_normal((h, w)).astype(np.float32),
            -1,
            _line_kernel(p * 6.0, theta),
            borderType=cv2.BORDER_REFLECT_101,
        )
        streak = streak / max(float(streak.std()), 1e-6)
        sheen = 1.0 + float(rng.uniform(0.05, 0.1)) * np.clip(streak, -2.5, 2.5)
        target = (smear + (np.asarray(st["light"]) * 1.05 - smear) * lift) * cyl[..., None]
        target = target * sheen[..., None]
        out = _composite(img, target.astype(np.float32), alpha)
        params.update({"floats": n})
        vis = alpha > 0.45
    else:  # weft/warp bar: density / shade change across a band
        d_l = float(rng.choice([-1, 1]) * rng.uniform(5, 12))
        sc = float(rng.uniform(0.85, 1.15))
        t = math.radians(theta)
        m = np.float32([[1, 0, 0], [0, 1, 0]])
        # squeeze across the band (thick/thin place)
        nx, ny = -math.sin(t), math.cos(t)
        a_mat = np.eye(2, dtype=np.float32) + (sc - 1) * np.float32(
            [[nx * nx, nx * ny], [nx * ny, ny * ny]]
        )
        m[:, :2] = a_mat
        m[:, 2] = np.float32([cx, cy]) - a_mat @ np.float32([cx, cy])
        dense = cv2.warpAffine(img, m, (w, h), borderMode=cv2.BORDER_REFLECT_101)
        dl = _to_lab(dense)
        dl[..., 0] = dl[..., 0] - d_l
        target = _from_lab(dl)
        out = _composite(img, target, region)
        params.update({"dL": d_l, "density": sc})
        vis = region > 0.5
    return out, _binary(vis), params


def _seamless(src: np.ndarray, dst: np.ndarray, mask_u8: np.ndarray) -> np.ndarray:
    """Poisson-blend ``src`` (aligned with ``dst``) into ``dst`` inside ``mask_u8``."""
    cv2 = _cv2()
    x, y, bw, bh = cv2.boundingRect(mask_u8)
    s8 = np.clip(src, 0, 255).astype(np.uint8)
    d8 = np.clip(dst, 0, 255).astype(np.uint8)
    patch = s8[y : y + bh, x : x + bw]
    pm = mask_u8[y : y + bh, x : x + bw]
    center = (x + bw // 2, y + bh // 2)
    res = cv2.seamlessClone(patch, d8, pm, center, cv2.NORMAL_CLONE).astype(np.float32)
    # OpenCV only changes pixels under the mask; keep exact float values elsewhere
    m = (mask_u8 > 0)[..., None]
    return np.where(m, res, dst)


def _fold_crease(img, rng, scale, weave):
    cv2 = _cv2()
    h, w = img.shape[:2]
    diag = math.hypot(h, w)
    theta = float(rng.uniform(0, 180))
    variant = str(rng.choice(["crease", "wrinkle", "fold_mark"], p=[0.45, 0.3, 0.25]))
    full = rng.random() < 0.55
    length = (
        2 * diag
        if full
        else float(np.clip(math.sqrt(scale * h * w) * rng.uniform(3, 6), 0.25 * diag, 1.2 * diag))
    )
    sigma = float(np.clip(math.sqrt(scale * h * w) * rng.uniform(0.05, 0.2), 2.0, 0.08 * diag))
    if variant == "fold_mark":
        sigma = float(np.clip(sigma * 0.4, 1.2, 8.0))
    cx, cy = _place(h, w, min(length / 2, diag / 4), rng)
    u, v = _rot(h, w, cx, cy, theta)
    amp = float(rng.uniform(0.01, 0.04)) * diag if variant == "wrinkle" else 0.0
    lam = float(rng.uniform(0.4, 1.2)) * diag
    s = v - amp * np.sin(2 * np.pi * u / lam + float(rng.uniform(0, 6.28)))
    tl = max(length * 0.15, 4 * sigma)
    taper = _smoothstep((length / 2 - np.abs(u)) / tl)
    z = s / sigma
    g = np.exp(-0.5 * z * z)
    params = {"variant": variant, "theta": theta, "sigma": sigma, "length": min(length, diag)}
    if variant == "fold_mark":
        d_l = float(rng.choice([-1, 1]) * rng.uniform(8, 22))
        lab = _to_lab(img)
        lab[..., 0] = lab[..., 0] - d_l * g * taper
        out = _from_lab(lab)
        eff = np.abs(d_l) * g * taper
        params["dL"] = d_l
        return out, _binary(eff > 3.0), params
    k = float(rng.uniform(0.3, 0.8))
    disp = k * sigma * z * g * taper  # pulls the texture towards the crease line
    t = math.radians(theta)
    nx, ny = -math.sin(t), math.cos(t)
    yy, xx = _grid(h, w)
    map_x = (xx + nx * disp).astype(np.float32)
    map_y = (yy + ny * disp).astype(np.float32)
    warped = cv2.remap(img, map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT_101)
    a_sh = float(rng.uniform(0.08, 0.3)) * float(rng.choice([-1, 1]))
    ridge = float(rng.uniform(0.05, 0.25)) * float(rng.choice([-1, 1]))
    zr = s / max(sigma * 0.22, 0.7)
    factor = 1.0 + (a_sh * 1.65 * z * g + ridge * np.exp(-0.5 * zr * zr)) * taper
    out = warped * factor[..., None]
    eff = (np.abs(factor - 1.0) > 0.035) | (np.abs(disp) > 0.75)
    params.update({"shade": a_sh, "ridge": ridge, "warp": k, "bend": amp})
    eff_u8 = _binary(eff)
    eff_u8 = cv2.morphologyEx(eff_u8, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    return out, eff_u8, params


def _contamination(img, rng, scale, weave):
    cv2 = _cv2()
    h, w = img.shape[:2]
    variant = str(rng.choice(["fibre", "fuzz"], p=[0.6, 0.4]))
    size = math.sqrt(scale * h * w)
    cx, cy = _place(h, w, size, rng)
    st = _local_stats(img, cx, cy, size)
    res = max(1.0, min(h, w) / 600)
    strokes = []
    out = img
    core_a = np.zeros((h, w), np.float32)
    if variant == "fibre":
        n = int(rng.choice([1, 1, 1, 2, 3]))
        col = _contrast_colour(st, rng)
        for _ in range(n):
            length = size * float(rng.uniform(1.2, 3.0))
            thick = float(rng.uniform(0.5, 1.3)) * res
            x0 = cx + float(rng.normal(0, size * 0.2))
            y0 = cy + float(rng.normal(0, size * 0.2))
            head = float(rng.uniform(0, 6.28))
            path = _curly_path(x0, y0, head, length, rng, curl=float(rng.uniform(0.02, 0.15)))
            path = path - path.mean(0) + [x0, y0]
            c = col * float(rng.uniform(0.9, 1.1))
            strokes.append((path + 0.8 * res, thick * 1.4, st["mean"] * 0.7))  # soft shadow
            strokes.append((path, thick, c))
    else:
        r = max(3.0, size * float(rng.uniform(0.25, 0.5)))
        if rng.random() < 0.6:
            tint = st["light"] * float(rng.uniform(0.95, 1.15)) + 10
        else:
            tint = _contrast_colour(st, rng, 30)
        # dense felted core
        fld = _blob_field(h, w, cx, cy, r * 0.5, rng, 0.25, 0.25)
        core_a = (_smoothstep((1.0 - fld) / 0.5) * float(rng.uniform(0.6, 0.95))).astype(np.float32)
        tex = 1 + 0.12 * _smooth_noise((h, w), 1.5, rng, 2)
        core_col = tint[None, None, :] * tex[..., None]
        sh = cv2.GaussianBlur(core_a, (0, 0), max(1.0, r * 0.15))
        m = np.float32([[1, 0, 1.5 * res], [0, 1, 1.5 * res]])
        sh = cv2.warpAffine(sh, m, (w, h)) * 0.35 * (1 - core_a)
        out = img * (1 - sh)[..., None]
        out = _composite(out, core_col.astype(np.float32), core_a)
        core_a = np.maximum(core_a, sh * 2)
        n = int(np.clip(r * rng.uniform(3, 6), 20, 260))
        for _ in range(n):
            ang = float(rng.uniform(0, 6.28))
            rr = r * float(np.sqrt(rng.uniform(0, 1))) * 0.5
            x0, y0 = cx + math.cos(ang) * rr, cy + math.sin(ang) * rr
            path = _curly_path(
                x0,
                y0,
                ang + float(rng.normal(0, 0.8)),
                r * float(rng.uniform(0.3, 1.0)),
                rng,
                curl=float(rng.uniform(0.1, 0.5)),
            )
            c = tint * float(rng.uniform(0.8, 1.1))
            strokes.append((path, float(rng.uniform(0.35, 0.8)) * res, c))
    fa, fc = _draw_strokes((h, w), strokes)
    fa = fa * np.clip(0.75 + 0.25 * _smooth_noise((h, w), max(3.0, size / 4), rng, 2), 0.4, 1.0)
    out = _composite(out, fc, fa)
    mask = _dilate(_binary((fa > 0.25) | (core_a > 0.15)), 1)
    params = {"variant": variant, "center": [cx, cy], "size": size, "strokes": len(strokes)}
    return out, mask, params


def _other(img, rng, scale, weave):
    cv2 = _cv2()
    h, w = img.shape[:2]
    radius = math.sqrt(scale * h * w / math.pi)
    elong = float(rng.uniform(1.0, 1.8))
    cx, cy = _place(h, w, radius * elong, rng)
    field_ = _blob_field(
        h, w, cx, cy, radius * math.sqrt(elong), rng, 0.35, 0.3, elong, float(rng.uniform(0, 180))
    )
    inside = _drop_specks(field_ < 1.0, 0.05, 20)
    variant = str(rng.choice(["self_patch", "noise_texture", "smudge"], p=[0.5, 0.3, 0.2]))
    params = {"variant": variant, "center": [cx, cy], "radius": radius}
    if variant == "self_patch":
        sx, sy = float(rng.uniform(0, w)), float(rng.uniform(0, h))
        m = cv2.getRotationMatrix2D(
            (sx, sy), float(rng.uniform(20, 160)), float(rng.uniform(0.6, 1.6))
        )
        m[0, 2] += cx - sx
        m[1, 2] += cy - sy
        src = cv2.warpAffine(img, m, (w, h), borderMode=cv2.BORDER_REFLECT_101)
        gain = rng.uniform(0.7, 1.3, 3).astype(np.float32)
        src = (src - src.mean()) * float(rng.uniform(0.8, 1.6)) + src.mean() * gain
    elif variant == "noise_texture":
        cell = float(rng.uniform(2, max(3.0, radius / 2)))
        nz = _smooth_noise((h, w), cell, rng)
        st = _local_stats(img, cx, cy, radius)
        c1, c2 = st["mean"], _contrast_colour(st, rng, 30)
        t = _smoothstep(nz * 0.5 + 0.5)[..., None]
        src = c1 * (1 - t) + c2 * t
    else:  # smudge: texture rubbed out (blur + contrast loss + shade)
        src = cv2.GaussianBlur(img, (0, 0), max(1.5, weave.period * float(rng.uniform(0.8, 2.0))))
        src = src * float(rng.choice([rng.uniform(0.6, 0.85), rng.uniform(1.1, 1.3)]))
    src = np.clip(src, 0, 255).astype(np.float32)
    mask_u8 = _binary(inside)
    ys, xs = np.nonzero(mask_u8)
    out = None
    if (
        variant == "self_patch"
        and len(xs)
        and xs.min() > 2
        and ys.min() > 2
        and xs.max() < w - 3
        and ys.max() < h - 3
        and rng.random() < 0.5
    ):
        try:
            out = _seamless(src, img, mask_u8)
            params["blend"] = "poisson"
        except Exception:  # OpenCV raises cv2.error on odd ROIs
            out = None
    if out is None:
        beta = float(rng.uniform(0.6, 1.0))
        soft = cv2.GaussianBlur(inside.astype(np.float32), (0, 0), 0.8) * beta
        out = _composite(img, src, soft)
        params["blend"] = "alpha"
        params["opacity"] = beta
    return out, mask_u8, params


_GENERATORS = {
    "hole": _hole,
    "stain": _stain,
    "broken_yarn": _broken_yarn,
    "slub_knot": _slub_knot,
    "misweave": _misweave,
    "fold_crease": _fold_crease,
    "contamination": _contamination,
    "other": _other,
}


# --------------------------------------------------------------------------- public API


def synthesize(
    image: np.ndarray,
    defect_class: str,
    rng: np.random.Generator | int,
    scale: float | None = None,
    weave: WeaveInfo | None = None,
) -> SynthDefect:
    """Paint one synthetic ``defect_class`` defect on ``image``.

    Deterministic for a given image, class and rng state. ``weave`` may be passed to skip the
    FFT estimate when synthesising many defects on the same image.
    """
    if defect_class not in _GENERATORS:
        raise ValueError(f"unknown defect class {defect_class!r}; expected one of {DEFECT_CLASSES}")
    rng = _rng(rng)
    img_f, layout = _check_image(image)
    if weave is None:
        weave = estimate_weave(image)
    if scale is not None and not (0 < scale < 1):
        raise ValueError("scale is a fraction of the image area in (0, 1)")
    best = None
    for attempt in range(5):
        sc = float(scale) if scale is not None else _sample_scale(rng)
        out_f, mask, params = _GENERATORS[defect_class](img_f, rng, sc, weave)
        out = _restore(out_f, layout)
        m = mask > 0
        if m.any():
            diff = np.abs(out.astype(np.int16) - image.astype(np.int16))
            if diff.ndim == 3:
                diff = diff.max(axis=2)
            vis = float(diff[m].mean())
            if best is None or vis > best[0]:
                best = (vis, out, mask, params, sc, attempt)
            if vis >= _MIN_VISIBLE:
                break
    if best is None:  # extremely unlikely: every draw produced an empty mask
        raise RuntimeError(f"could not synthesise a visible {defect_class} defect")
    vis, out, mask, params, sc, attempt = best
    params = dict(params)
    params.update(
        {
            "class": defect_class,
            "scale": sc,
            "mask_frac": float((mask > 0).mean()),
            "visibility": vis,
            "attempts": attempt + 1,
            "weave_angle": weave.angle,
            "weave_period": weave.period,
        }
    )
    return SynthDefect(out, mask, defect_class, _clean(params))


def random_defect(
    image: np.ndarray,
    rng: np.random.Generator | int,
    classes: tuple[str, ...] | list[str] | None = None,
    weights: dict[str, float] | None = None,
    scale: float | None = None,
    weave: WeaveInfo | None = None,
) -> SynthDefect:
    """Synthesise a defect of a randomly chosen class (weighted, see DEFAULT_WEIGHTS)."""
    rng = _rng(rng)
    pool = list(classes) if classes else list(DEFECT_CLASSES)
    wts = weights or DEFAULT_WEIGHTS
    pr = np.array([float(wts.get(c, 1.0)) for c in pool], np.float64)
    cls = str(rng.choice(pool, p=pr / pr.sum()))
    return synthesize(image, cls, rng, scale=scale, weave=weave)


def overlay_mask(image: np.ndarray, mask: np.ndarray, colour=(255, 0, 0)) -> np.ndarray:
    """RGB copy of ``image`` with the mask outline drawn (for previews)."""
    cv2 = _cv2()
    rgb = (
        image
        if image.ndim == 3 and image.shape[2] == 3
        else cv2.cvtColor(image.reshape(image.shape[:2]), cv2.COLOR_GRAY2RGB)
    )
    rgb = rgb.copy()
    cnts, _ = cv2.findContours(
        (mask > 0).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE
    )
    cv2.drawContours(rgb, cnts, -1, colour, 1)
    return rgb


def contact_sheet(
    images: list[np.ndarray],
    cols: int = 4,
    labels: list[str] | None = None,
    pad: int = 4,
    cell: int | None = None,
) -> np.ndarray:
    """Tile images (resized to a common square ``cell``) into one RGB uint8 sheet."""
    cv2 = _cv2()
    if not images:
        raise ValueError("no images")
    cell = cell or max(max(im.shape[:2]) for im in images)
    cols = max(1, min(cols, len(images)))
    rows = int(math.ceil(len(images) / cols))
    sheet = np.full((rows * (cell + pad) + pad, cols * (cell + pad) + pad, 3), 255, np.uint8)
    for i, im in enumerate(images):
        rgb = (
            im
            if im.ndim == 3 and im.shape[2] == 3
            else cv2.cvtColor(im.reshape(im.shape[:2]), cv2.COLOR_GRAY2RGB)
        )
        s = cell / max(rgb.shape[:2])
        nh, nw = max(1, int(round(rgb.shape[0] * s))), max(1, int(round(rgb.shape[1] * s)))
        interp = cv2.INTER_AREA if s < 1 else cv2.INTER_NEAREST
        rgb = cv2.resize(rgb, (nw, nh), interpolation=interp)
        r, c = divmod(i, cols)
        y, x = pad + r * (cell + pad), pad + c * (cell + pad)
        sheet[y : y + nh, x : x + nw] = rgb
        if labels and i < len(labels) and labels[i]:
            cv2.putText(
                sheet,
                labels[i],
                (x + 3, y + 14),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.45,
                (0, 0, 0),
                3,
                cv2.LINE_AA,
            )
            cv2.putText(
                sheet,
                labels[i],
                (x + 3, y + 14),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.45,
                (255, 255, 0),
                1,
                cv2.LINE_AA,
            )
    return sheet
