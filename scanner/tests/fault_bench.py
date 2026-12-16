"""Synthetic phone photos of garments and fabric pieces, clean or with one fault, for tuning
and measuring the self-reference fault check without real fabric datasets. Not a test module.

    make_photo(kind, seed, defect, size=(1024, 768)) -> (RGB uint8 H x W x 3, boxes)
    make_photo_meta(kind, seed, defect, size=(1024, 768)) -> dict (what was drawn)

size is (width, height). Boxes are normalised (x0, y0, x1, y1), empty for a clean photo.
Everything is deterministic in (kind, seed, defect, size). The clean base photo depends on
(kind, seed) only, so a seed's defect photos are its clean photo plus one defect (paired).
A defect that makes no sense for the kind (a ladder on a woven, a slub on denim) is swapped
for a valid one chosen by seed; make_photo_meta()["defect"] names what was actually drawn,
and defects_for(kind) lists the valid ones.

Rendering works in fabric coordinates (u, v) = (wale or end, course or pick) obtained from
the image grid through a homography (tilt + rotation + scale) plus a smooth drape field, so
yarn structure, defects that follow yarns (ladders, missing ends, needle lines) and seams
stay consistent under perspective. Lighting, wrinkles, sensor noise, blur and JPEG follow.
"""

from __future__ import annotations

import functools
import math
import zlib

import cv2
import numpy as np

try:
    from tests.fabric_sim import WEAVES
except ImportError:  # run from inside tests/
    from fabric_sim import WEAVES

F32 = np.float32

KNITS = ("jersey_tshirt", "rib_knit", "interlock_knit", "fleece_brushed")
WOVENS = (
    "plain_woven_shirting",
    "twill_chino",
    "denim",
    "printed_lawn",
    "check_gingham",
    "solid_poly_smooth",
)
KINDS = KNITS + WOVENS
DEFECTS = (
    "hole",
    "stain",
    "broken_yarn",
    "dropped_stitch_ladder",
    "snag_pull",
    "slub_thick_place",
    "needle_line",
    "color_spot",
)
CLEAN_STRUCTURES = ("seam", "hem", "rib_band", "background_edge", "fold_shadow", "care_label")

_ANY = ("hole", "stain", "snag_pull", "color_spot")
_KNIT_D = _ANY + ("dropped_stitch_ladder", "slub_thick_place", "needle_line")
_WOVEN_D = _ANY + ("broken_yarn", "slub_thick_place")
VALID_DEFECTS: dict[str, tuple[str, ...]] = {
    "jersey_tshirt": _KNIT_D,
    "rib_knit": _KNIT_D,
    "interlock_knit": _KNIT_D,
    "fleece_brushed": _ANY,  # brushed pile hides ladders, needle lines and slubs
    "plain_woven_shirting": _WOVEN_D,
    "twill_chino": _WOVEN_D,
    "denim": _ANY + ("broken_yarn",),  # slubs are normal in denim
    "printed_lawn": _WOVEN_D,
    "check_gingham": _WOVEN_D,
    "solid_poly_smooth": _WOVEN_D,
}

# Rough real size of one wale / thread, for sizing seams, hems and labels in millimetres.
_MM_PER_UNIT = {
    "jersey_tshirt": 0.75,
    "rib_knit": 0.8,
    "interlock_knit": 0.55,
    "fleece_brushed": 0.8,
    "plain_woven_shirting": 0.3,
    "twill_chino": 0.32,
    "denim": 0.45,
    "printed_lawn": 0.22,
    "check_gingham": 0.3,
    "solid_poly_smooth": 0.15,
}
_SCALE = {  # px per loop / thread
    "jersey_tshirt": (4.0, 12.0),
    "rib_knit": (4.0, 11.0),
    "interlock_knit": (3.0, 8.0),
    "fleece_brushed": (4.0, 12.0),
    "plain_woven_shirting": (3.0, 8.0),
    "twill_chino": (3.0, 8.0),
    "denim": (4.0, 12.0),
    "printed_lawn": (3.0, 6.0),
    "check_gingham": (3.0, 9.0),
    "solid_poly_smooth": (3.0, 5.0),
}

_C = {
    "white": (0.90, 0.90, 0.88),
    "heather_grey": (0.80, 0.80, 0.79),
    "black": (0.075, 0.075, 0.085),
    "charcoal": (0.22, 0.22, 0.24),
    "navy": (0.10, 0.13, 0.28),
    "red": (0.74, 0.11, 0.13),
    "burgundy": (0.42, 0.08, 0.13),
    "bottle_green": (0.09, 0.31, 0.19),
    "pastel_pink": (0.95, 0.75, 0.79),
    "pastel_mint": (0.73, 0.90, 0.80),
    "pastel_lavender": (0.80, 0.76, 0.92),
    "pastel_sky": (0.71, 0.82, 0.94),
    "pastel_butter": (0.96, 0.91, 0.66),
    "light_blue": (0.70, 0.80, 0.93),
    "mid_blue": (0.30, 0.45, 0.72),
    "khaki": (0.70, 0.60, 0.44),
    "stone": (0.80, 0.77, 0.69),
    "olive": (0.37, 0.39, 0.24),
    "ecru": (0.86, 0.83, 0.74),
    "indigo_raw": (0.07, 0.10, 0.25),
    "indigo_mid": (0.14, 0.21, 0.40),
    "indigo_light": (0.38, 0.48, 0.64),
}
_PASTELS = ("pastel_pink", "pastel_mint", "pastel_lavender", "pastel_sky", "pastel_butter")
_STAIN_KINDS = ("oil", "water", "dirt", "bleach")
_SPOT_COLOURS = (
    (0.12, 0.25, 0.75),
    (0.80, 0.10, 0.10),
    (0.95, 0.80, 0.10),
    (0.10, 0.55, 0.25),
    (0.08, 0.08, 0.10),
    (0.95, 0.95, 0.93),
    (0.85, 0.35, 0.65),
)

TEX = 256  # tileable noise texture size


# --------------------------------------------------------------------------- small helpers


def _rng(*parts) -> np.random.Generator:
    return np.random.default_rng(zlib.crc32("|".join(map(str, parts)).encode()))


@functools.lru_cache(maxsize=4)
def _grid(w: int, h: int) -> tuple[np.ndarray, np.ndarray]:
    y, x = np.mgrid[0:h, 0:w].astype(F32)
    x.setflags(write=False)
    y.setflags(write=False)
    return x, y


@functools.lru_cache(maxsize=2)
def _tex_pool(sigma: float) -> tuple[np.ndarray, ...]:
    rng = np.random.default_rng(int(sigma * 1000) + 7)
    return tuple(_make_tex(rng, sigma) for _ in range(12))


def _tex(rng: np.random.Generator, sigma: float) -> np.ndarray:
    """A tileable noise texture from a fixed pool, randomly rolled and flipped."""
    t = _tex_pool(sigma)[int(rng.integers(12))]
    t = np.roll(t, (int(rng.integers(TEX)), int(rng.integers(TEX))), axis=(0, 1))
    if rng.random() < 0.5:
        t = t.T
    return np.ascontiguousarray(t[:: int(rng.choice([-1, 1]))])


@functools.lru_cache(maxsize=2)
def _noise_pool(w: int, h: int) -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(12345)
    lum = rng.standard_normal((h + 64, w + 64), dtype=F32)
    chroma = rng.standard_normal((h // 4 + 33, w // 4 + 33, 3), dtype=F32)
    lum.setflags(write=False)
    chroma.setflags(write=False)
    return lum, chroma


def _make_tex(rng: np.random.Generator, sigma: float) -> np.ndarray:
    """Tileable smooth noise, std 1 (FFT filtering keeps it periodic)."""
    n = rng.standard_normal((TEX, TEX))
    f = np.fft.fftfreq(TEX)
    g = np.exp(-2 * (math.pi * sigma) ** 2 * (f[:, None] ** 2 + f[None, :] ** 2))
    t = np.real(np.fft.ifft2(np.fft.fft2(n) * g))
    return ((t - t.mean()) / (t.std() + 1e-9)).astype(F32)


def _samp(t: np.ndarray, a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Sample texture t at (a, b) texel coordinates with wrap-around."""
    if a.size and max(abs(float(a.flat[0])), abs(float(a.flat[-1]))) > 20000:
        a = np.mod(a, TEX, dtype=F32)
        b = np.mod(b, TEX, dtype=F32)
    a = np.ascontiguousarray(a, dtype=F32)
    b = np.ascontiguousarray(b, dtype=F32)
    return cv2.remap(t, a, b, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)


def _hash(a: np.ndarray, b: np.ndarray | int) -> np.ndarray:
    return ((a * 73856093) ^ (b * 19349663)) & 4095


_LF, _LM = 4, 2  # low-res grid factor and margin (in low-res cells) for smooth fields


def _lowgrid(w: int, h: int) -> tuple[np.ndarray, np.ndarray]:
    """Image positions of a coarse grid whose 4x linear upsampling lands on pixel centres."""
    wl, hl = -(-w // _LF) + 2 * _LM, -(-h // _LF) + 2 * _LM
    yl, xl = np.mgrid[0:hl, 0:wl].astype(F32)
    return (xl - _LM + 0.5) * _LF - 0.5, (yl - _LM + 0.5) * _LF - 0.5


def _upsample(a: np.ndarray, w: int, h: int) -> np.ndarray:
    """Upsample a _lowgrid field to the full image (exact for fields linear in x, y)."""
    hl, wl = a.shape
    big = cv2.resize(a.astype(F32), (wl * _LF, hl * _LF), interpolation=cv2.INTER_LINEAR)
    o = _LM * _LF
    return np.ascontiguousarray(big[o : o + h, o : o + w])


def _smoothstep(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def _lowres(rng, h, w, out_w, out_h, sigma=1.0):
    a = rng.standard_normal((h, w)).astype(F32)
    if sigma:
        a = cv2.GaussianBlur(a, (0, 0), sigma)
    a /= a.std() + 1e-6
    return cv2.resize(a, (out_w, out_h), interpolation=cv2.INTER_CUBIC)


def _choice(rng, items, p=None):
    return items[int(rng.choice(len(items), p=None if p is None else np.asarray(p) / sum(p)))]


def _jit(rng, c, amt=0.03):
    return tuple(float(np.clip(x * (1 + rng.uniform(-amt, amt)), 0, 1)) for x in c)


def _lum(c) -> float:
    c = np.asarray(c, F32)
    return float(0.299 * c[..., 0].mean() + 0.587 * c[..., 1].mean() + 0.114 * c[..., 2].mean())


def defects_for(kind: str) -> tuple[str, ...]:
    return VALID_DEFECTS[kind]


# --------------------------------------------------------------------------- the plan


def _plan_colour(kind, rng):
    """Fabric colours. Returns (name, fc-updates)."""
    upd: dict = {}
    if kind in ("jersey_tshirt", "rib_knit", "interlock_knit", "fleece_brushed"):
        opts = ["white", "heather_grey", "black", "navy", "red", "pastel", "stripe", "charcoal"]
        w = [24, 24, 12, 10, 8, 10, 12, 0]
        if kind == "fleece_brushed":
            w = [8, 30, 14, 14, 10, 10, 0, 14]
        if kind == "rib_knit":
            w[6] = 4
        name = _choice(rng, opts, w)
        if name == "pastel":
            name = _choice(rng, _PASTELS)
        if name == "stripe":
            a, b = _choice(
                rng,
                [("navy", "white"), ("black", "white"), ("red", "white"), ("navy", "red"),
                 ("heather_grey", "white"), ("bottle_green", "ecru")],
            )  # fmt: skip
            upd["stripe"] = (int(rng.integers(3, 14)), int(rng.integers(3, 14)))
            upd["cA"], upd["cB"] = _jit(rng, _C[a]), _jit(rng, _C[b])
            return f"stripe:{a}/{b}", upd
        upd["cA"] = upd["cB"] = _jit(rng, _C[name])
        upd["heather"] = name == "heather_grey" or (name == "charcoal" and rng.random() < 0.6)
        return name, upd
    if kind == "plain_woven_shirting":
        name = _choice(
            rng,
            ["white", "light_blue", "pastel", "end_on_end", "stripe", "chambray", "navy"],
            [28, 18, 12, 12, 14, 10, 6],
        )
        white = _jit(rng, _C["white"], 0.02)
        if name == "pastel":
            name = _choice(rng, _PASTELS)
        if name == "end_on_end":
            blue = _jit(rng, _C[_choice(rng, ["mid_blue", "light_blue", "pastel_pink"])])
            upd.update(cw0=white, cw1=blue, cf0=white, cf1=white, wflag=("mod", 1, 1))
        elif name == "stripe":
            col = _jit(rng, _C[_choice(rng, ["mid_blue", "navy", "red", "pastel_pink"])])
            a, b = int(rng.integers(3, 10)), int(rng.integers(8, 30))
            upd.update(cw0=white, cw1=col, cf0=white, cf1=white, wflag=("mod", a, b))
        elif name == "chambray":
            col = _jit(rng, _C[_choice(rng, ["mid_blue", "indigo_light"])])
            upd.update(cw0=col, cw1=col, cf0=white, cf1=white)
        else:
            c = _jit(rng, _C[name])
            upd.update(cw0=c, cw1=c, cf0=_jit(rng, c, 0.02), cf1=c)
        return name, upd
    if kind == "twill_chino":
        name = _choice(
            rng, ["khaki", "stone", "navy", "olive", "black", "burgundy"], [3, 2, 2, 2, 1, 1]
        )
        c = _jit(rng, _C[name])
        upd.update(cw0=c, cw1=c, cf0=tuple(min(1.0, x * 1.12 + 0.02) for x in c), cf1=c)
        return name, upd
    if kind == "denim":
        name = _choice(rng, ["indigo_raw", "indigo_mid", "indigo_light"], [4, 4, 2])
        c = _jit(rng, _C[name])
        upd.update(cw0=c, cw1=c, cf0=_jit(rng, _C["ecru"]), cf1=_jit(rng, _C["ecru"]))
        return name, upd
    if kind == "printed_lawn":
        g = _choice(rng, ["white", "pastel", "navy", "black"], [40, 30, 15, 15])
        if g == "pastel":
            g = _choice(rng, _PASTELS)
        gc = _jit(rng, _C[g], 0.02)
        dark = _lum(gc) < 0.3
        p1 = _choice(rng, [(0.85, 0.25, 0.35), (0.20, 0.35, 0.70), (0.95, 0.75, 0.20),
                           (0.30, 0.55, 0.35), (0.92, 0.92, 0.90), (0.60, 0.30, 0.60)])  # fmt: skip
        if not dark and _lum(p1) > 0.8:
            p1 = (0.20, 0.35, 0.70)
        p2 = _choice(rng, [(0.95, 0.80, 0.20), (0.95, 0.95, 0.92), (0.15, 0.15, 0.18)])
        upd.update(cw0=gc, cw1=gc, cf0=gc, cf1=gc, print1=_jit(rng, p1), print2=_jit(rng, p2))
        upd["motif"] = _choice(rng, ["dots", "flowers", "flowers"])
        return f"print:{g}", upd
    if kind == "check_gingham":
        cn = _choice(rng, ["red", "navy", "black", "bottle_green", "mid_blue", "pastel_pink"])
        c = _jit(rng, _C[cn])
        white = _jit(rng, _C["white"], 0.02)
        b = int(rng.integers(8, 26))
        upd.update(cw0=white, cw1=c, cf0=white, cf1=c, wflag=("mod", b, b), fflag=("mod", b, b))
        return f"gingham:{cn}/white", upd
    # solid_poly_smooth
    name = _choice(
        rng,
        ["white", "black", "navy", "red", "pastel", "bottle_green", "burgundy", "charcoal"],
        [3, 2, 2, 1, 2, 1, 1, 1],
    )
    if name == "pastel":
        name = _choice(rng, _PASTELS)
    c = _jit(rng, _C[name])
    upd.update(cw0=c, cw1=c, cf0=c, cf1=c)
    return name, upd


def _plan(kind: str, seed: int, defect: str | None, size: tuple[int, int]) -> dict:
    if kind not in KINDS:
        raise ValueError(f"unknown kind {kind!r}; expected one of {KINDS}")
    if defect is not None and defect not in DEFECTS:
        raise ValueError(f"unknown defect {defect!r}; expected one of {DEFECTS} or None")
    W, H = int(size[0]), int(size[1])
    rng = _rng("base", kind, seed)
    p: dict = {"kind": kind, "seed": seed, "W": W, "H": H, "render_seed": int(rng.integers(2**31))}
    lo, hi = _SCALE[kind]
    p["scale"] = float(np.exp(rng.uniform(math.log(lo), math.log(hi))))
    p["aspect"] = float(rng.uniform(0.68, 0.85) if kind in KNITS else rng.uniform(0.85, 1.12))
    p["angle"] = float(rng.uniform(0, 8) * rng.choice([-1, 1]))
    if kind in ("rib_knit",) or (kind in KNITS and rng.random() < 0.15):
        p["angle"] += float(rng.choice([0, 0, 90]))  # some photos held sideways
    p["persp"] = float(rng.uniform(0.0, 0.09) if rng.random() < 0.75 else 0.0)
    p["corner_jit"] = rng.uniform(-1, 1, (4, 2)).tolist()
    p["drape"] = float(rng.uniform(0.0, 1.0) ** 2)
    p["colour"], fc = _plan_colour(kind, rng)
    p["fc"] = fc
    # knit / weave parameters
    if kind == "jersey_tshirt":
        fc.update(v_open=rng.uniform(0.27, 0.32), v_close=rng.uniform(0.07, 0.12),
                  hw=rng.uniform(0.12, 0.15), floor=rng.uniform(0.32, 0.55))  # fmt: skip
    elif kind == "interlock_knit":
        fc.update(v_open=rng.uniform(0.21, 0.25), v_close=rng.uniform(0.12, 0.16),
                  hw=rng.uniform(0.16, 0.19), floor=rng.uniform(0.55, 0.72))  # fmt: skip
    elif kind == "rib_knit":
        fc.update(v_open=0.28, v_close=0.10, hw=0.14, floor=rng.uniform(0.35, 0.5),
                  rib=int(rng.choice([1, 1, 2])), rib_ff=rng.uniform(0.62, 0.75))  # fmt: skip
    elif kind == "fleece_brushed":
        fc.update(v_open=0.28, v_close=0.10, hw=0.14, floor=0.4, knit_vis=rng.uniform(0.0, 0.12))
    else:
        fc["weave"] = {
            "plain_woven_shirting": _choice(rng, ["plain", "plain", "basket 2x2"]),
            "twill_chino": _choice(rng, ["2/1 twill", "3/1 twill", "2/2 twill"]),
            "denim": "3/1 twill",
            "printed_lawn": "plain",
            "check_gingham": "plain",
            "solid_poly_smooth": _choice(rng, ["plain", "2/2 twill", "5-satin"]),
        }[kind]
        fc["floor"] = {
            "denim": rng.uniform(0.35, 0.5),
            "solid_poly_smooth": rng.uniform(0.82, 0.92),
            "printed_lawn": rng.uniform(0.55, 0.7),
        }.get(kind, rng.uniform(0.42, 0.6))
        if kind == "printed_lawn":
            fc["motif_px"] = float(rng.uniform(70, 190))
    fc["weft_dim"] = {"denim": 0.55, "twill_chino": 0.72}.get(kind, 1.0)
    fc["tone_var"] = float(rng.uniform(0.02, 0.06))
    fc["fib_var"] = float(rng.uniform(0.03, 0.08))
    # wrinkles, light, camera
    n_wr = int(rng.choice([0, 1, 2, 3, 4], p=[0.25, 0.25, 0.25, 0.15, 0.10]))
    base_th = rng.uniform(0, math.pi)
    p["wrinkles"] = [
        (float(rng.uniform(0, W)), float(rng.uniform(0, H)),
         float(base_th + rng.normal(0, 0.35)), float(rng.uniform(0.25, 0.9) * W),
         float(rng.uniform(20, 90)), float(rng.uniform(4, 22) * rng.choice([-1, 1])))
        for _ in range(n_wr)
    ]  # fmt: skip
    p["light_dir"] = float(rng.uniform(0, 2 * math.pi))
    p["light_grad"] = float(rng.uniform(0, 0.3) if rng.random() < 0.8 else 0.0)
    p["light_blob"] = float(rng.uniform(0, 0.12))
    p["vignette"] = float(rng.uniform(0, 0.4) if rng.random() < 0.7 else 0.0)
    p["exposure"] = float(rng.uniform(0.85, 1.15))
    p["wb"] = rng.uniform(-0.04, 0.04, 3).tolist()
    p["iso"] = float(rng.uniform(0.4, 2.2))
    p["blur"] = float(rng.uniform(0.3, 1.3) if rng.random() < 0.8 else 0.0)
    p["sharpen"] = float(rng.uniform(0.2, 0.9) if rng.random() < 0.6 else 0.0)
    p["jpeg"] = int(rng.integers(70, 93))
    p["structures"] = _plan_structures(kind, rng, p)
    p["defect"] = _plan_defect(kind, seed, defect, p)
    return p


def _plan_structures(kind, rng, p) -> list[dict]:
    W, H = p["W"], p["H"]
    ppm = float(np.clip(p["scale"] / _MM_PER_UNIT[kind], 6, 22))  # px per mm
    p["ppm"] = ppm
    n = int(rng.choice([0, 1, 2, 3], p=[0.25, 0.35, 0.28, 0.12]))
    cands = ["seam", "hem", "background_edge", "fold_shadow"]
    wts = [3.0, 2.0, 2.5, 2.0]
    if kind in ("jersey_tshirt", "interlock_knit"):
        cands.append("rib_band")
        wts.append(2.0)
    names = []
    for _ in range(n):
        i = _choice(rng, list(range(len(cands))), wts)
        names.append(cands.pop(i))
        wts.pop(i)
    if rng.random() < 0.08:  # rare care label, sewn into a seam
        if "seam" not in names:
            if len(names) == 3:
                names.pop()
            names.insert(0, "seam")
        names.append("care_label")
    borders = ["top", "bottom", "left", "right"]
    rng.shuffle(borders)
    out = []
    for name in names:
        s: dict = {"name": name}
        if name == "seam":
            horiz = rng.random() < 0.5
            s["theta"] = float((0 if horiz else math.pi / 2) + rng.normal(0, 0.3))
            s["p0"] = (float(rng.uniform(0.25, 0.75) * W), float(rng.uniform(0.25, 0.75) * H))
            s["curv"] = float(rng.normal(0, 3e-5))
            s["partial"] = bool(rng.random() < 0.3)
            s["t_end"] = float(rng.uniform(-0.2, 0.3) * W)
            s["ridge_side"] = int(rng.choice([-1, 1]))
            s["allow"] = float(rng.uniform(6, 12) * ppm)
            s["rows"] = int(rng.choice([1, 2, 2]))
            s["row_gap"] = float(rng.uniform(4, 6.5) * ppm)
            s["stitch"] = float(rng.uniform(2.2, 3.5) * ppm)
            s["shift"] = (float(rng.uniform(0, 50)), float(rng.uniform(0, 50)))
            s["rot"] = float(rng.normal(0, 0.06))
        elif name == "hem":
            s["border"] = borders.pop()
            knit = kind in KNITS
            s["width"] = float(np.clip(rng.uniform(15, 25) if knit else rng.uniform(7, 15), 0, 99))
            s["width"] = float(min(s["width"] * ppm, 0.3 * min(W, H)))
            s["strip"] = float(rng.uniform(8, 45) if rng.random() < 0.6 else -30)
            s["ang"] = float(rng.normal(0, 0.03))
            s["rows"] = 2 if knit else 1
            s["row_gap"] = float(rng.uniform(4, 6.5) * ppm)
            s["stitch"] = float(rng.uniform(2.2, 3.5) * ppm)
        elif name == "rib_band":
            s["border"] = borders.pop()
            s["width"] = float(min(rng.uniform(12, 22) * ppm, 0.25 * min(W, H)))
            s["ang"] = float(rng.normal(0, 0.03))
            s["strip"] = float(rng.uniform(8, 40) if rng.random() < 0.3 else -30)
            s["rib_scale"] = float(rng.uniform(0.75, 1.0))
            s["contrast"] = bool(rng.random() < 0.2)
            s["stitch"] = float(rng.uniform(2.2, 3.5) * ppm)
            s["rot"] = float(rng.normal(0, 0.05))
        elif name == "background_edge":
            corner = rng.random() < 0.35 and len(borders) >= 2
            s["borders"] = [borders.pop()] + ([borders.pop()] if corner else [])
            s["depth"] = [float(rng.uniform(0.04, 0.2)) for _ in s["borders"]]
            s["ang"] = [float(rng.normal(0, 0.12)) for _ in s["borders"]]
            s["bg"] = _choice(rng, ["wood", "wall", "bed", "wood"])
            s["bg_col"] = {
                "wood": _jit(rng, _choice(rng, [(0.52, 0.36, 0.22), (0.40, 0.26, 0.16),
                                                (0.66, 0.52, 0.36)]), 0.1),
                "wall": _jit(rng, _choice(rng, [(0.86, 0.85, 0.82), (0.80, 0.78, 0.72),
                                                (0.70, 0.72, 0.74)]), 0.05),
                "bed": _jit(rng, _choice(rng, [(0.88, 0.88, 0.87), (0.62, 0.66, 0.72),
                                               (0.75, 0.72, 0.68)]), 0.05),
            }[s["bg"]]  # fmt: skip
            s["shadow"] = float(rng.uniform(0.15, 0.5))
            s["shadow_w"] = float(rng.uniform(5, 25))
        elif name == "fold_shadow":
            s["theta"] = float(rng.uniform(0, math.pi))
            s["p0"] = (float(rng.uniform(0.2, 0.8) * W), float(rng.uniform(0.2, 0.8) * H))
            s["curv"] = float(rng.normal(0, 5e-5))
            s["len"] = float(rng.uniform(0.35, 1.2) * W)
            s["shadow"] = float(rng.uniform(0.2, 0.45))
            s["shadow_w"] = float(rng.uniform(10, 40))
            s["hi"] = float(rng.uniform(0.04, 0.14))
        elif name == "care_label":
            s["t0"] = float(rng.uniform(-0.25, 0.25) * W)
            s["len"] = float(rng.uniform(0.08, 0.15) * W)
            s["hgt"] = float(rng.uniform(0.45, 0.75))
            s["rot"] = float(rng.normal(0, 0.05))
        out.append(s)
    return out


def _plan_defect(kind, seed, defect, p):
    if defect is None:
        return None
    rng = _rng("defect", kind, seed, defect)
    valid = VALID_DEFECTS[kind]
    if defect not in valid:
        defect = valid[int(rng.integers(len(valid)))]
    subtle = bool(rng.random() < 0.45)
    W = p["W"]
    d = {
        "name": defect,
        "difficulty": "subtle" if subtle else "clear",
        "seed": int(rng.integers(2**31)),
    }
    k = rng.uniform(0.3, 0.5) if subtle else rng.uniform(0.7, 1.0)
    d["strength"] = float(k)
    frac = {
        "hole": (0.012, 0.03) if subtle else (0.025, 0.08),
        "stain": (0.025, 0.05) if subtle else (0.04, 0.08),
        "color_spot": (0.01, 0.02) if subtle else (0.015, 0.035),
        "snag_pull": (0.012, 0.025) if subtle else (0.02, 0.045),
        "slub_thick_place": (0.02, 0.04) if subtle else (0.035, 0.08),
    }.get(defect, (0.0, 0.0))
    d["size"] = float(rng.uniform(*frac) * W)
    lfrac = (0.08, 0.25) if subtle else (0.2, 0.8)
    if defect == "needle_line":
        lfrac = (0.4, 0.9) if subtle else (0.7, 1.2)
    d["length"] = float(rng.uniform(*lfrac))  # line defects: fraction of the photo height
    return d


# --------------------------------------------------------------------------- fabric patterns


def _fabric_ctx(p, rng):
    fc = dict(p["fc"])
    fc["kind"] = p["kind"]
    fc["T1"] = _tex(rng, 1.0)
    fc["T2"] = _tex(rng, 3.0)
    fc["lut"] = rng.random(4096).astype(F32)
    fc["lut2"] = rng.random(4096).astype(F32)
    for k in ("cA", "cB", "cw0", "cw1", "cf0", "cf1", "print1", "print2"):
        if k in fc:
            fc[k] = np.asarray(fc[k], F32)
    if p["kind"] == "printed_lawn":
        fc["M"] = fc["motif_px"] / p["scale"]
    return fc


def _knit_face(fc, fx, fy, legw=None):
    """V-shaped jersey loop shading in a cell: fx in [-0.5, 0.5), fy in [0, 1)."""
    c = fc["v_close"] + (fc["v_open"] - fc["v_close"]) * (1 - fy)
    lx = np.abs(np.abs(fx) - c)
    hw = fc["hw"] if legw is None else fc["hw"] * legw
    a = np.clip(1 - (lx / hw) ** 2, 0, 1)
    al = np.clip(1 - ((fy - 0.5) / 0.62) ** 2, 0, 1)
    return np.sqrt(a) * (0.55 + 0.45 * al)


def _knit_colour(fc, u, v, jj):
    """Albedo (const or per-pixel) and the fibre/loop tone multiplier for knits."""
    if "stripe" in fc:
        a, b = fc["stripe"]
        flag = (np.mod(jj, a + b) >= a).astype(F32)
        alb = fc["cA"] + flag[..., None] * (fc["cB"] - fc["cA"])
    else:
        alb = fc["cA"]
    fib = _samp(fc["T1"], u * 7.0, v * 3.5)
    if fc.get("heather"):  # dark and light fibres mixed: fine dark flecks on a light ground
        fib2 = _samp(fc["T1"], u * 2.1 + 97, v * 1.7 + 41)
        dark = np.clip((fib - 0.8) * 1.4, 0, 1)
        tone = 1 - 0.42 * dark + 0.06 * fib2
    else:
        tone = 1 + fc["fib_var"] * fib
    return alb, tone


def _jersey(fc, u, v, legw=None):
    i = np.floor(u)
    j = np.floor(v)
    s = _knit_face(fc, u - i - 0.5, v - j, legw)
    ii, jj = i.astype(np.int32), j.astype(np.int32)
    alb, tone = _knit_colour(fc, u, v, jj)
    tone *= 1 + fc["tone_var"] * (fc["lut"][_hash(ii, jj)] - 0.5)
    fl = fc["floor"]
    return alb, (fl + (1 - fl) * s) * tone


def _rib(fc, u, v, legw=None):
    r = fc.get("rib", 1)
    per = 2 * r
    ff = fc.get("rib_ff", 0.7)
    t = np.mod(u, per) / per  # position in one rib repeat
    face = t < ff
    uf = t / ff * r  # face wale coordinate within the repeat
    i = np.floor(uf)
    j = np.floor(v)
    fy = v - j
    s = _knit_face(fc, uf - i - 0.5, fy, legw)
    ridge = np.sqrt(np.clip(1 - (2 * t / ff - 1) ** 2, 0, 1))
    s = s * (0.6 + 0.4 * ridge)
    # recessed reverse wales: dark groove with faint purl bumps
    tg = (t - ff) / (1 - ff)
    bump = np.exp(-(((fy - 0.5) / 0.3) ** 2)) * np.clip(1 - (2 * tg - 1) ** 2, 0, 1)
    s = np.where(face, s, 0.12 + 0.25 * bump)
    ii = (np.floor(u / per) * r + i).astype(np.int32)
    jj = j.astype(np.int32)
    alb, tone = _knit_colour(fc, u, v, jj)
    tone *= 1 + fc["tone_var"] * (fc["lut"][_hash(ii, jj)] - 0.5)
    fl = fc["floor"] * 0.8
    return alb, (fl + (1 - fl) * s) * tone


def _fleece(fc, u, v, legw=None):
    a = _samp(fc["T2"], u * 1.3, v * 1.3)
    b = _samp(fc["T1"], u * 4.0 + 50, v * 4.0 + 20)
    c = _samp(fc["T1"], u * 13.0 + 10, v * 11.0 + 90)
    s = 0.88 + 0.03 * a + 0.04 * b + 0.04 * c
    kv = fc["knit_vis"]
    if kv > 0.01:
        i = np.floor(u)
        k = _knit_face(fc, u - i - 0.5, v - np.floor(v), legw)
        s = s * (1 - kv + kv * (0.5 + 0.5 * k))
    if legw is not None:  # local thick/compressed pile
        s = s * (0.9 + 0.1 * legw)
    alb, tone = _knit_colour(fc, u, v, np.floor(v).astype(np.int32))
    return alb, s * (1 + 0.5 * (tone - 1))


def _woven(fc, u, v, legw=None, force=None):
    weave = WEAVES[fc["weave"]]
    i = np.floor(u)
    j = np.floor(v)
    fu = u - i - 0.5
    fv = v - j - 0.5
    ii, jj = i.astype(np.int32), j.astype(np.int32)
    up = weave(ii, jj)
    if force == "weft":
        up = np.zeros_like(up)
    elif force == "warp":
        up = np.ones_like(up)
    # one yarn profile: across / along coordinates of whichever yarn is on top
    ac = np.where(up, fu, fv)
    al = np.where(up, fv, fu)
    hw = 0.47 if legw is None else 0.47 * legw
    if force is None and fc["weave"] != "plain":
        # float ends dip only where the neighbour along the yarn goes the other way
        st = (al > 0).astype(np.int32) * 2 - 1
        dn = np.where(up, ~weave(ii, jj + st), weave(ii + st, jj)).astype(F32)
        dip = 1 - 1.8 * dn * al * al
    else:
        dip = 1 - 1.8 * al * al
    s = np.sqrt(np.clip(1 - (ac / hw) ** 2, 0, 1)) * dip
    wd = fc.get("weft_dim", 1.0)
    if wd != 1.0:
        s *= np.where(up, 1.0, wd)
    W = up.astype(F32)
    # yarn tone: per end / per pick, plus fibre noise
    te = 1 + 2 * fc["tone_var"] * (fc["lut"][(ii * 7 + 3) & 4095] - 0.5)
    tp = 1 + 2 * fc["tone_var"] * (fc["lut2"][(jj * 5 + 1) & 4095] - 0.5)
    if fc["kind"] == "denim":  # ring-dyed warp: streaky ends and normal slubs
        te = 0.84 + 0.32 * fc["lut"][(ii * 13 + 5) & 4095]
        seg = np.floor(v / 14.0 + fc["lut2"][ii & 4095] * 3).astype(np.int32)
        slub = np.clip((fc["lut"][_hash(ii, seg)] - 0.94) * 16, 0, 1)
        te = te * (1 + 0.22 * slub)
    fib = _samp(fc["T1"], u * 2.3, v * 2.3)
    tone = np.where(up, te, tp) * (1 + fc["fib_var"] * fib)
    # colour
    cw0, cw1, cf0, cf1 = fc["cw0"], fc["cw1"], fc["cf0"], fc["cf1"]
    fields = [W]
    P = [cf0, cw0 - cf0]
    if "wflag" in fc or "fflag" in fc:
        fw = _flag(fc.get("wflag"), ii)
        ff = _flag(fc.get("fflag"), jj)
        F = np.where(up, fw, ff)
        fields += [F, W * F]
        P += [cf1 - cf0, (cw1 - cw0) - (cf1 - cf0)]
    if fc["kind"] == "printed_lawn":
        pm, pc = _print_masks(fc, u, v)
        # print sits on the yarn tops; slightly weaker in the interstices
        pm = pm * (0.75 + 0.25 * s)
        pc = pc * (0.75 + 0.25 * s)
        fields += [pm, pc]
        P += [fc["print1"] - cw0, fc["print2"] - fc["print1"]]
    alb = cw0 if len(fields) == 1 and float(np.abs(cw0 - cf0).max()) < 1e-06 else _mix(fields, P)
    fl = fc["floor"]
    return alb, (fl + (1 - fl) * s) * tone


def _flag(spec, idx):
    if spec is None:
        return np.zeros(idx.shape, F32)
    _, a, b = spec
    return (np.mod(idx, a + b) >= a).astype(F32)


def _mix(fields, P):
    X = np.stack(fields, axis=-1)
    M = np.stack([np.asarray(q, F32) for q in P[1:]], axis=0)
    out = X.reshape(-1, len(fields)) @ M
    out += np.asarray(P[0], F32)
    return out.reshape(*fields[0].shape, 3)


def _print_masks(fc, u, v):
    M = fc["M"]
    a = u / M
    b = v * (1.0 / M)
    bi = np.floor(b)
    a2 = a + 0.5 * np.mod(bi, 2)
    ai = np.floor(a2)
    fa = a2 - ai - 0.5
    fb = b - bi - 0.5
    r = np.sqrt(fa * fa + fb * fb)
    edge = 0.7 / M
    lut = fc["lut"]
    h = _hash(ai.astype(np.int32), bi.astype(np.int32))
    if fc["motif"] == "dots":
        R = 0.14 + 0.03 * lut[h]
        pm = np.clip((R - r) / edge, 0, 1)
        # small secondary dots between the main ones
        fa2 = np.mod(a2, 1) - 0.0
        fa2 = np.minimum(fa2, 1 - fa2)
        fb2 = np.abs(fb) - 0.5
        r2 = np.sqrt(fa2 * fa2 + fb2 * fb2)
        pm = np.maximum(pm, np.clip((0.05 - r2) / edge, 0, 1))
        pc = np.zeros_like(pm)
        return pm, pc
    th = np.arctan2(fb, fa) + lut[h] * 6.283
    R = 0.2 + 0.05 * fc["lut2"][h]
    pr = R * (0.35 + 0.65 * np.abs(np.cos(2.5 * th)))
    pm = np.clip((pr - r) / edge, 0, 1)
    pc = np.clip((0.3 * R - r) / edge, 0, 1)
    return pm, pc


def _pattern(fc, u, v, legw=None, force=None):
    k = fc["kind"]
    if k in ("jersey_tshirt", "interlock_knit"):
        return _jersey(fc, u, v, legw)
    if k == "rib_knit":
        return _rib(fc, u, v, legw)
    if k == "fleece_brushed":
        return _fleece(fc, u, v, legw)
    return _woven(fc, u, v, legw, force)


# --------------------------------------------------------------------------- scene


class _Scene:
    def __init__(self, p):
        self.p = p
        self.W, self.H = p["W"], p["H"]
        self.rng = np.random.default_rng(p["render_seed"])
        self.fc = _fabric_ctx(p, self.rng)
        self.x, self.y = _grid(self.W, self.H)
        self.occ = np.zeros((self.H, self.W), bool)  # structures: keep defects away
        self.piece = None  # seam side, so line defects stop at the seam
        self.L = np.ones((self.H, self.W), F32)  # lighting / relief multiplier
        self.fab = None  # fabric (not background) mask, float

    def full_alb(self):
        if self.alb.ndim == 1:
            self.alb = np.broadcast_to(self.alb, (self.H, self.W, 3)).copy()
        return self.alb


def _coords(sc):
    p, W, H = sc.p, sc.W, sc.H
    rng = sc.rng
    src = np.float32([[0, 0], [W, 0], [W, H], [0, H]])
    dst = src + np.float32(p["corner_jit"]) * np.float32([W, H]) * p["persp"]
    Hm = cv2.getPerspectiveTransform(src, dst).astype(np.float64)
    a = math.radians(p["angle"])
    R = np.array([[math.cos(a), math.sin(a), 0], [-math.sin(a), math.cos(a), 0], [0, 0, 1]])
    T = np.array([[1, 0, -W / 2], [0, 1, -H / 2], [0, 0, 1]])
    s = p["scale"]
    S = np.array([[1 / s, 0, rng.uniform(0, 64)], [0, 1 / (s * p["aspect"]), rng.uniform(0, 64)],
                  [0, 0, 1]])  # fmt: skip
    M = (S @ R @ T @ Hm).astype(F32)
    # u, v are smooth: evaluate on a coarse grid and upsample (bilinear is exact for affine)
    x, y = _lowgrid(W, H)
    hl, wl = x.shape
    if p["drape"] > 0.01:  # gentle stretch / drape; knits also get wavy wales
        amp = p["drape"] * 10
        dx = _lowres(rng, 5, 6, wl, hl, 0.8) * amp
        dy = _lowres(rng, 5, 6, wl, hl, 0.8) * amp
        if p["kind"] in KNITS:
            dx += _lowres(rng, 14, 18, wl, hl, 1.0) * (0.25 * s * p["drape"])
        x = x + dx
        y = y + dy
    M = M.astype(np.float64)
    x, y = x.astype(np.float64), y.astype(np.float64)
    inv = 1.0 / (M[2, 0] * x + M[2, 1] * y + M[2, 2])
    sc.u = _upsample((M[0, 0] * x + M[0, 1] * y + M[0, 2]) * inv, W, H)
    sc.v = _upsample((M[1, 0] * x + M[1, 1] * y + M[1, 2]) * inv, W, H)


def _line(sc, p0, theta, curv=0.0):
    """Along (t) and signed across (d) coordinates of a gently curved line, in px."""
    c, s = math.cos(theta), math.sin(theta)
    dx = sc.x - p0[0]
    dy = sc.y - p0[1]
    t = dx * c + dy * s
    d = dy * c - dx * s
    if curv:
        d = d - curv * t * t
    return t, d


def _border_line(sc, border, depth, ang):
    """Signed distance from a line `depth` px inside `border` (positive toward the centre)."""
    W, H = sc.W, sc.H
    n = {"top": (0.0, 1.0), "bottom": (0.0, -1.0), "left": (1.0, 0.0), "right": (-1.0, 0.0)}[border]
    c, s = math.cos(ang), math.sin(ang)
    nx, ny = n[0] * c - n[1] * s, n[0] * s + n[1] * c
    mid = {"top": (W / 2, 0), "bottom": (W / 2, H), "left": (0, H / 2), "right": (W, H / 2)}[border]
    px, py = mid[0] + n[0] * depth, mid[1] + n[1] * depth
    d = (sc.x - px) * nx + (sc.y - py) * ny
    t = (sc.x - px) * (-ny) + (sc.y - py) * nx
    return t, d


# --------------------------------------------------------------------------- structures


def _stitch_rows(sc, idx, t, d, rows, stitch, colour, tw, opacity=0.9):
    """Straight-stitch rows along a line: dashes of thread over small dimples."""
    alb = sc.full_alb().reshape(-1, 3)
    sh = sc.shade.reshape(-1)
    L = sc.L.reshape(-1)
    for r0 in rows:
        near = np.flatnonzero(np.abs(d - r0) < 3.5 * tw + 2)
        ix, e, tr = idx[near], d[near] - r0, t[near]
        ga = opacity[near] if isinstance(opacity, np.ndarray) else opacity
        across = np.exp(-((e / tw) ** 2))
        fs = np.mod(tr / stitch, 1.0)
        duty = 0.78
        dash = np.clip(1 - np.abs((fs / duty - 0.5) * 2) ** 4, 0, 1) * (fs < duty)
        a = across * dash * ga
        ai = alb[ix]
        tc = colour if colour is not None else ai * 1.04
        alb[ix] = ai + a[:, None] * (tc - ai)
        sh[ix] = sh[ix] * (1 - a) + a * (0.8 + 0.35 * across)
        dimple = np.exp(-((e / (2.2 * tw)) ** 2)) * (1 - dash)
        # dimples at the needle holes; the thread casts a tiny shadow on one side
        sdw = np.exp(-(((e - 1.6 * tw) / tw) ** 2)) * dash
        L[ix] *= (1 - 0.28 * dimple) * (1 - 0.18 * sdw)


def _thread_colour(sc, rng):
    fc = sc.fc
    if fc["kind"] == "denim":
        return np.float32([0.85, 0.62, 0.22]) if rng.random() < 0.7 else None
    if rng.random() < 0.12:
        return np.float32(_C[_choice(rng, ["white", "black", "navy", "red"])])
    return None


def _seam_geom(sc, s):
    t, d = _line(sc, s["p0"], s["theta"], s["curv"])
    along = 1 - _smoothstep((t - s["t_end"]) / 30.0) if s["partial"] else None
    return t, d, along


def _apply_seam_pre(sc, s):
    """Texture changes across a seam: the other piece is cut at another phase and angle."""
    t, d, along = _seam_geom(sc, s)
    band = np.abs(d) < s["allow"] + 12
    if along is not None:  # topstitching that ends inside the piece: no second piece
        sc.occ |= band & (along > 0.01)
        s["_geom"] = (t, d, along)
        return
    side = d > 0
    sc.piece = side
    yi = int(np.clip(s["p0"][1], 0, sc.H - 1))
    xi = int(np.clip(s["p0"][0], 0, sc.W - 1))
    u0, v0 = sc.u[yi, xi], sc.v[yi, xi]
    c, sn = math.cos(s["rot"]), math.sin(s["rot"])
    du, dv = sc.u - u0, sc.v - v0
    ub = u0 + c * du - sn * dv + s["shift"][0]
    vb = v0 + sn * du + c * dv + s["shift"][1]
    sc.u = np.where(side, ub, sc.u)
    sc.v = np.where(side, vb, sc.v)
    sc.occ |= band
    s["_geom"] = (t, d, along)


def _apply_seam_post(sc, s, rng):
    t, d, along = s["_geom"]
    W_allow = s["allow"]
    rs = s["ridge_side"]
    sel = np.abs(d) < W_allow + 10
    if along is not None:
        sel &= along > 0.01
    idx = np.flatnonzero(sel)
    td, dd = t.reshape(-1)[idx], d.reshape(-1)[idx]
    ga = along.reshape(-1)[idx] if along is not None else 1.0
    ppm = sc.p["ppm"]
    L = sc.L.reshape(-1)
    # groove at the join, ridge over the pressed allowance, shadow off its far edge
    e = dd * rs
    groove = np.exp(-((dd / (0.35 * ppm + 1.2)) ** 2))
    ridge = np.where(e > 0, np.exp(-(((e - 0.35 * W_allow) / (0.4 * W_allow)) ** 2)), 0)
    off = np.exp(-(((e - W_allow) / (0.12 * W_allow + 2)) ** 2))
    L[idx] *= 1 + ga * (-0.45 * groove + 0.10 * ridge - 0.12 * off)
    rows = [rs * 0.25 * W_allow]
    if s["rows"] == 2:
        rows.append(rs * (0.25 * W_allow + s["row_gap"]))
    tw = 0.09 * ppm + 0.5
    op = 0.9 * ga if isinstance(ga, np.ndarray) else 0.9
    _stitch_rows(sc, idx, td, dd, rows, s["stitch"], _thread_colour(sc, rng), tw, op)


def _apply_hem(sc, s, rng):
    t, d = _border_line(sc, s["border"], s["width"] + max(s["strip"], 0), s["ang"])
    e = -d  # distance from the inner edge of the hem toward the border
    Hw = s["width"]
    ppm = sc.p["ppm"]
    sel = e > -15
    idx = np.flatnonzero(sel)
    ed, td = e.reshape(-1)[idx], t.reshape(-1)[idx]
    L = sc.L.reshape(-1)
    # double layer: slightly brighter; step shadow at the inner edge; rounded fold edge
    step = np.exp(-(((ed + 2) / 3.0) ** 2))
    lift = np.exp(-(((ed - 4) / 5.0) ** 2))
    fold = np.clip((ed - (Hw - 0.25 * Hw)) / (0.25 * Hw), 0, 1) ** 2
    L[idx] *= (1 + 0.03 * (ed > 0)) * (1 - 0.22 * step + 0.06 * lift) * (1 - 0.45 * fold)
    rows = [-(0.12 * Hw), -(0.12 * Hw + s["row_gap"])] if s["rows"] == 2 else [-(0.75 * Hw)]
    tw = 0.09 * ppm + 0.5
    _stitch_rows(sc, idx, td, -ed, rows, s["stitch"], _thread_colour(sc, rng), tw)
    sc.occ |= e > -20
    if s["strip"] > 0:
        _background(sc, -(e - Hw), {"bg": "wall", "bg_col": (0.3, 0.3, 0.32), "shadow": 0.5,
                                    "shadow_w": 8.0}, rng)  # fmt: skip


def _apply_rib_band(sc, s, rng):
    t, d = _border_line(sc, s["border"], s["width"] + max(s["strip"], 0), s["ang"])
    e = -d
    sel = e > -3
    rows_any = np.any(sel, axis=1)
    cols_any = np.any(sel, axis=0)
    y0, y1 = np.flatnonzero(rows_any)[[0, -1]]
    x0, x1 = np.flatnonzero(cols_any)[[0, -1]]
    sl = (slice(y0, y1 + 1), slice(x0, x1 + 1))
    fc = dict(sc.fc)
    fc.update(rib=1, rib_ff=0.7, v_open=0.28, v_close=0.1, hw=0.14, floor=0.4)
    fc["kind"] = "rib_knit"
    fc.pop("stripe", None)
    if s["contrast"]:
        c = np.float32(_C[_choice(rng, ["white", "navy", "black", "red"])])
        fc["cA"] = fc["cB"] = c
        fc["heather"] = False
    # rib wales run across the band
    horiz = s["border"] in ("top", "bottom")
    u, v = sc.u[sl], sc.v[sl]
    k = 1.0 / s["rib_scale"]
    if horiz:
        ur, vr = u * k, v * k * 0.8
    else:
        ur, vr = v * k * sc.p["aspect"], u * k * 0.8
    c, sn = math.cos(s["rot"]), math.sin(s["rot"])
    ur, vr = c * ur - sn * vr + 17.3, sn * ur + c * vr + 5.1
    alb_r, sh_r = _rib(fc, ur, vr)
    m = np.clip(e[sl] + 0.5, 0, 1)
    # band edge seam: groove + raised band + rounded fold at the outer edge
    Bw = s["width"]
    ee = e[sl]
    fold = np.clip((ee - 0.75 * Bw) / (0.25 * Bw), 0, 1) ** 2
    sh_r = sh_r * (1.06 - 0.4 * fold)
    A = sc.full_alb()
    A[sl] = A[sl] + m[..., None] * (alb_r - A[sl])
    sc.shade[sl] = sc.shade[sl] + m * (sh_r - sc.shade[sl])
    g = np.exp(-((ee / 3.5) ** 2))
    sc.L[sl] *= 1 - 0.4 * g
    idx = np.flatnonzero((e > -25) & (e < 10))
    ppm = sc.p["ppm"]
    _stitch_rows(sc, idx, t.reshape(-1)[idx], d.reshape(-1)[idx], [3.0 * ppm, 8.5 * ppm],
                 s["stitch"], _thread_colour(sc, rng), 0.09 * ppm + 0.5)  # fmt: skip
    sc.occ |= e > -(8.5 * ppm + 10)
    if s["strip"] > 0:
        _background(sc, -(e - Bw), {"bg": "wall", "bg_col": (0.28, 0.28, 0.3), "shadow": 0.5,
                                    "shadow_w": 8.0}, rng)  # fmt: skip


def _background(sc, dist, s, rng):
    """Composite a background where dist < 0 (dist = signed px distance, + inside fabric)."""
    sel = dist < 40
    if not sel.any():
        return
    rows_any = np.flatnonzero(np.any(sel, axis=1))
    cols_any = np.flatnonzero(np.any(sel, axis=0))
    sl = (slice(rows_any[0], rows_any[-1] + 1), slice(cols_any[0], cols_any[-1] + 1))
    dd = dist[sl]
    x, y = sc.x[sl], sc.y[sl]
    col = np.float32(s["bg_col"])
    kind = s["bg"]
    if kind == "wood":
        th = rng.uniform(0, math.pi)
        c, sn = math.cos(th), math.sin(th)
        along = x * c + y * sn
        across = -x * sn + y * c
        warp = _samp(sc.fc["T2"], along * 0.05, across * 0.3) * 6
        g = np.sin(2 * math.pi * (across + warp) / rng.uniform(9, 22))
        fine = _samp(sc.fc["T1"], along * 0.08 + 31, across * 1.5)
        tone = 1 + 0.1 * g + 0.06 * fine
    elif kind == "bed":
        tone = (
            1
            + 0.1 * _samp(sc.fc["T2"], x * 0.02, y * 0.05)
            + 0.02 * _samp(sc.fc["T1"], x * 0.9, y * 0.9)
        )
    else:
        tone = 1 + 0.015 * _samp(sc.fc["T1"], x * 0.6, y * 0.6)
    shadow = 1 - s["shadow"] * np.exp(np.minimum(dd, 0) / s["shadow_w"])
    bg_sh = tone * shadow
    # fabric side: rolled edge darkens, a few fibres fuzz the boundary
    fuzz = _samp(sc.fc["T1"], x * 1.7, y * 1.7) * 0.8
    m = np.clip(dd + fuzz + 0.5, 0, 1)
    roll = 1 - 0.3 * np.exp(-np.maximum(dd, 0) / 4.0)
    A = sc.full_alb()
    A[sl] = col + m[..., None] * (A[sl] - col)
    bg_rel = bg_sh / np.maximum(sc.L[sl], 1e-3)  # background ignores fabric relief
    sc.shade[sl] = bg_rel + m * (sc.shade[sl] * roll - bg_rel)
    sc.fab[sl] = np.minimum(sc.fab[sl], m)
    sc.occ[sl] |= dd < 30


def _apply_background_edge(sc, s, rng):
    dist = None
    for b, dep, ang in zip(s["borders"], s["depth"], s["ang"], strict=True):
        depth = dep * (sc.H if b in ("top", "bottom") else sc.W)
        _, d = _border_line(sc, b, depth, ang)
        wav = _lowres(rng, 1, 6, sc.W, sc.H, 0) * 3.0
        d = d + wav
        dist = d if dist is None else np.minimum(dist, d)
    _background(sc, dist, s, rng)


def _apply_fold(sc, s):
    t, d = _line(sc, s["p0"], s["theta"], s["curv"])
    half = s["len"] / 2
    sel = np.abs(d) < 5 * s["shadow_w"] + 20
    idx = np.flatnonzero(sel)
    td, dd = t.reshape(-1)[idx], d.reshape(-1)[idx]
    tap = 1 - _smoothstep((np.abs(td) - half * 0.7) / (half * 0.3 + 1))
    crease = np.exp(-((dd / 3.5) ** 2))
    dp = np.maximum(dd, 0)
    shadow = np.exp(-dp / s["shadow_w"]) * (1 - np.exp(-dp / 2.0))
    hi = np.where(dd < 0, np.exp(dd / (0.6 * s["shadow_w"])) * (1 - crease), 0)
    L = sc.L.reshape(-1)
    L[idx] *= 1 + tap * (-0.22 * crease - s["shadow"] * shadow + s["hi"] * hi)
    o = sc.occ.reshape(-1)
    o[idx] |= (np.abs(dd) < 25) & (tap > 0.2)


def _apply_label(sc, s, seam, rng):
    t, d, _ = seam["_geom"]
    rs = seam["ridge_side"]
    Lw = s["len"]
    Lh = Lw * s["hgt"]
    # label emerges from the seam on the side away from the allowance
    e = -d * rs
    ta = t - s["t0"]
    c, sn = math.cos(s["rot"]), math.sin(s["rot"])
    tl = c * ta - sn * e
    el = sn * ta + c * e
    inside = np.clip(np.minimum.reduce([tl + 0.5, Lw - tl + 0.5, el + 4.5, Lh - el + 0.5]), 0, 1)
    sel = (tl > -20) & (tl < Lw + 20) & (el > -20) & (el < Lh + 20)
    idx = np.flatnonzero(sel)
    m = inside.reshape(-1)[idx]
    tli, eli = tl.reshape(-1)[idx], el.reshape(-1)[idx]
    A = sc.full_alb().reshape(-1, 3)
    sh = sc.shade.reshape(-1)
    L = sc.L.reshape(-1)
    # satin weave sheen and printed text lines
    sat = 0.95 + 0.04 * np.sin(eli * 2.4)
    row_h = Lh / 7
    rr = np.mod(eli - 0.12 * Lh, row_h) / row_h
    in_rows = (eli > 0.12 * Lh) & (eli < 0.88 * Lh) & (rr < 0.45)
    cw = 0.012 * Lw + 2
    ci = np.floor(tli / cw).astype(np.int32)
    ri = np.floor((eli - 0.12 * Lh) / row_h).astype(np.int32)
    ink = in_rows & (sc.fc["lut"][_hash(ci, ri)] < 0.72) & (np.mod(tli, cw) < 0.75 * cw)
    ink &= (tli > 0.08 * Lw) & (tli < (0.6 + 0.3 * sc.fc["lut2"][(ri & 4095)]) * Lw)
    lab = np.float32([0.93, 0.93, 0.91])
    colr = np.where(ink[:, None], np.float32([0.25, 0.25, 0.28]), lab)
    A[idx] = A[idx] + m[:, None] * (colr - A[idx])
    sh[idx] = sh[idx] + m * (sat - sh[idx])
    # soft shadow around the label edge
    out = 1 - m
    near = np.exp(-np.maximum(-np.minimum.reduce([tli, Lw - tli, Lh - eli]), 0) / 4.0)
    L[idx] *= 1 - 0.25 * out * near * (eli > 0)
    o = sc.occ.reshape(-1)
    o[idx] = True


# --------------------------------------------------------------------------- defects


def _place(sc, d, rng, radius):
    """A defect centre on plain fabric, away from structures and the frame."""
    W, H = sc.W, sc.H
    f = 8
    occ = sc.occ[::f, ::f] | (sc.fab[::f, ::f] < 0.99)
    r = int(math.ceil((radius + 6) / f))
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    bad = cv2.dilate(occ.astype(np.uint8), k) > 0
    yy, xx = np.mgrid[0 : bad.shape[0], 0 : bad.shape[1]] * f
    mx, my = max(radius + 8, 0.06 * W), max(radius + 8, 0.06 * H)
    ok = ~bad & (xx > mx) & (xx < W - mx) & (yy > my) & (yy < H - my)
    cand = np.flatnonzero(ok)
    if cand.size == 0:
        ok = (xx > mx) & (xx < W - mx) & (yy > my) & (yy < H - my) & (sc.fab[::f, ::f] > 0.5)
        cand = np.flatnonzero(ok)
    if cand.size == 0:
        return W / 2, H / 2
    i = int(cand[rng.integers(cand.size)])
    return float(xx.flat[i] + rng.uniform(0, f)), float(yy.flat[i] + rng.uniform(0, f))


def _roi(sc, cx, cy, r):
    x0, x1 = int(max(0, cx - r)), int(min(sc.W, cx + r + 1))
    y0, y1 = int(max(0, cy - r)), int(min(sc.H, cy + r + 1))
    return (slice(y0, y1), slice(x0, x1))


def _local_frame(sc, cx, cy):
    """Image-space unit directions of increasing u and v at a point (yarn directions)."""
    xi, yi = int(np.clip(cx, 1, sc.W - 2)), int(np.clip(cy, 1, sc.H - 2))
    J = (
        np.array(
            [
                [sc.u[yi, xi + 1] - sc.u[yi, xi - 1], sc.u[yi + 1, xi] - sc.u[yi - 1, xi]],
                [sc.v[yi, xi + 1] - sc.v[yi, xi - 1], sc.v[yi + 1, xi] - sc.v[yi - 1, xi]],
            ],
            float,
        )
        / 2
    )  # d(u,v)/d(x,y)
    Ji = np.linalg.inv(J)  # columns: image displacement per unit u, per unit v
    eu, ev = Ji[:, 0], Ji[:, 1]
    return eu / np.linalg.norm(eu), ev / np.linalg.norm(ev), np.linalg.norm(eu), np.linalg.norm(ev)


def _remap_uv(sc, sl, dx, dy):
    """Fabric coordinates of a ROI sampled at displaced image positions."""
    mx = (sc.x[sl] - dx).astype(F32)
    my = (sc.y[sl] - dy).astype(F32)
    u = cv2.remap(sc.u, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    v = cv2.remap(sc.v, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    return u, v


def _write(sc, sl, alb, sh, m=None):
    A = sc.full_alb()
    if m is None:
        A[sl] = alb
        sc.shade[sl] = sh
    else:
        A[sl] = A[sl] + m[..., None] * (alb - A[sl])
        sc.shade[sl] = sc.shade[sl] + m * (sh - sc.shade[sl])


def _box(sc, sl, mask):
    ys, xs = np.nonzero(mask)
    if ys.size == 0:
        return None
    y0, x0 = sl[0].start, sl[1].start
    return (
        (x0 + xs.min()) / sc.W,
        (y0 + ys.min()) / sc.H,
        (x0 + xs.max() + 1) / sc.W,
        (y0 + ys.max() + 1) / sc.H,
    )


def _angular(rng, th, ks, amp):
    out = np.zeros_like(th)
    for k in ks:
        out += rng.uniform(0.3, 1.0) * np.cos(k * th + rng.uniform(0, 6.283))
    return out * (amp / max(1, len(ks)) * 1.5)


def _d_hole(sc, d, rng):
    R = d["size"] / 2
    k = d["strength"]
    cx, cy = _place(sc, d, rng, R * 1.6)
    sl = _roi(sc, cx, cy, R * 1.9 + 6)
    x, y = sc.x[sl] - cx, sc.y[sl] - cy
    asp = rng.uniform(0.55, 1.0)
    phi = rng.uniform(0, math.pi)
    c, s = math.cos(phi), math.sin(phi)
    xr, yr = x * c + y * s, (-x * s + y * c) / asp
    r = np.sqrt(xr * xr + yr * yr) + 1e-3
    th = np.arctan2(yr, xr)
    Rb = R * (1 + _angular(rng, th, (2, 3, 5), 0.15))
    fray = np.abs(np.sin(th * rng.integers(18, 40) + rng.uniform(0, 6)))
    Rf = Rb * (1 - 0.07 * fray * np.abs(np.sin(th * 7.3 + 1.0)))
    # fabric retracts from the hole: texture pulled outward near the rim
    rel = (r - Rb) / (0.6 * R + 2)
    pull = 0.25 * R * np.exp(-(rel**2)) * (r > Rb * 0.8)
    dx, dy = x / r * pull, y / r * pull
    u, v = _remap_uv(sc, sl, dx, dy)
    alb, sh = _pattern(sc.fc, u, v)
    alb = np.broadcast_to(alb, (*u.shape, 3)).copy() if alb.ndim == 1 else alb
    # broken loops / yarn ends at the rim: darker, irregular
    rim = np.exp(-(((r - Rf) / (0.12 * R + 1.5)) ** 2)) * (r > Rf)
    sh = sh * (1 - 0.35 * k * rim * (0.5 + 0.5 * fray))
    inside = np.clip((Rf - r) + 0.5, 0, 1)
    # what shows through: the garment's back layer in shadow, or a dark surface
    through = rng.random() < 0.6
    if through:
        ab, sb = _pattern(sc.fc, u * 0.97 + 11.3, v * 1.02 + 7.7)
        dim = (0.55 - 0.3 * k) * (0.6 + 0.4 * np.clip((Rf - r) / (0.5 * R), 0, 1))
        alb_in = np.broadcast_to(ab, alb.shape)
        sh_in = sb * dim
    else:
        surf = _choice(rng, [(0.08, 0.08, 0.09), (0.85, 0.66, 0.55), (0.35, 0.25, 0.18)])
        alb_in = np.broadcast_to(np.float32(surf), alb.shape)
        sh_in = (0.6 + 0.4 * np.clip((Rf - r) / (0.4 * R), 0, 1)) * (0.5 + 0.3 * (1 - k))
        sh_in = sh_in / np.maximum(sc.L[sl], 0.3)
    # a couple of loose yarn tails across the opening
    tails = np.zeros_like(r)
    for _ in range(int(rng.integers(1, 4))):
        a0 = rng.uniform(0, 6.283)
        a1 = a0 + rng.uniform(0.6, 1.6)
        p0 = np.array([math.cos(a0), math.sin(a0)]) * R
        p1 = np.array([math.cos(a1), math.sin(a1)]) * R * rng.uniform(0.3, 0.9)
        seg = p1 - p0
        tt = np.clip(((x - p0[0]) * seg[0] + (y - p0[1]) * seg[1]) / (seg @ seg), 0, 1)
        dist = np.hypot(x - p0[0] - tt * seg[0], y - p0[1] - tt * seg[1])
        tails = np.maximum(tails, np.exp(-((dist / (0.12 * sc.p["scale"] + 0.6)) ** 2)))
    tails *= inside
    A_out = alb + inside[..., None] * (alb_in - alb)
    S_out = sh + inside * (sh_in - sh)
    S_out = S_out + tails * (float(sh.mean()) * 0.95 - S_out)
    A_out = A_out + tails[..., None] * (alb - A_out)
    _write(sc, sl, A_out, S_out)
    return _box(sc, sl, (r < Rf + 0.1 * R + 1.5) | (inside > 0.3))


def _d_stain(sc, d, rng):
    R = d["size"] / 2
    k = d["strength"]
    cx, cy = _place(sc, d, rng, R * 1.3)
    sl = _roi(sc, cx, cy, R * 1.6 + 4)
    x, y = sc.x[sl] - cx, sc.y[sl] - cy
    f = np.zeros_like(x)
    for _ in range(int(rng.integers(3, 7))):
        ox, oy = rng.normal(0, 0.35 * R, 2)
        sx = R * rng.uniform(0.35, 0.7)
        sy = sx * rng.uniform(0.6, 1.4)
        f = np.maximum(f, np.exp(-(((x - ox) / sx) ** 2 + ((y - oy) / sy) ** 2)))
    noise = _samp(sc.fc["T2"], x * 0.35 + rng.uniform(0, 255), y * 0.35)
    f = f * (1 + 0.15 * noise)
    base = sc.full_alb()[sl]
    lum = _lum(base)
    # on dark cloth a darkening mark barely shows; bleach / lighter marks are the common case
    typ = _choice(rng, _STAIN_KINDS, [4, 3, 2, 1.5] if lum > 0.3 else [2, 2, 1, 4])
    if typ == "water":
        a = np.clip((f - 0.35) / 0.15, 0, 1)
        ring = np.exp(-(((f - 0.38) / 0.06) ** 2))
        amt = k * (0.09 + 0.3 * ring) * a * (1.0 if lum > 0.3 else 1.8)
        alb = base * (1 - amt[..., None])
    elif typ == "bleach":
        a = _smoothstep((f - 0.3) / 0.4)
        amt = k * 0.45 * a
        tint = np.float32([0.85, 0.82, 0.75]) if lum > 0.3 else base.mean((0, 1)) * 2.2 + 0.1
        alb = base + amt[..., None] * (tint - base)
    else:
        a = _smoothstep((f - 0.25) / 0.45)
        amt = k * (0.42 if typ == "oil" else 0.3) * a
        tint = np.float32([0.55, 0.45, 0.30]) if typ == "oil" else np.float32([0.45, 0.42, 0.38])
        alb = base * (1 - amt[..., None]) + amt[..., None] * base * tint
    _write(sc, sl, alb, sc.shade[sl].copy())
    vis = amt > 0.3 * amt.max() if amt.max() > 0 else amt > 1
    d["stain_type"] = typ
    return _box(sc, sl, vis)


def _d_spot(sc, d, rng):
    R = d["size"] / 2
    k = d["strength"]
    cx, cy = _place(sc, d, rng, R * 1.3)
    sl = _roi(sc, cx, cy, R * 1.8 + 4)
    x, y = sc.x[sl] - cx, sc.y[sl] - cy
    eu, ev, _, _ = _local_frame(sc, cx, cy)
    bleed = rng.uniform(1.0, 1.8)  # dye wicks along one yarn direction
    pu = (x * eu[0] + y * eu[1]) / bleed
    pv = x * ev[0] + y * ev[1]
    f = np.zeros_like(x)
    for _ in range(int(rng.integers(1, 4))):
        ox, oy = rng.normal(0, 0.3 * R, 2)
        s = R * rng.uniform(0.5, 0.9)
        f = np.maximum(f, np.exp(-(((pu - ox) ** 2 + (pv - oy) ** 2) / s**2)))
    base = sc.full_alb()[sl]
    bl = _lum(base)
    cols = [c for c in _SPOT_COLOURS if abs(_lum(c) - bl) > 0.15] or list(_SPOT_COLOURS)
    col = np.float32(_choice(rng, cols))
    paint = rng.random() < 0.4
    edge = 0.08 if paint else 0.2
    a = np.clip((f - 0.45) / edge, 0, 1) * (0.85 if paint else 0.7) * (0.45 + 0.55 * k)
    if not paint:  # dye soaks the yarn tops more than the gaps
        a = a * (0.6 + 0.4 * np.clip(sc.shade[sl] / max(sc.shade[sl].mean(), 1e-3), 0, 1.3))
    alb = base + a[..., None] * (col - base)
    sh = sc.shade[sl]
    if paint:
        sh = sh + 0.5 * a * (sh.mean() * 1.05 - sh)
    _write(sc, sl, alb, sh)
    return _box(sc, sl, a > 0.3 * a.max())


def _line_mask_bbox(mask):
    rows = np.flatnonzero(np.any(mask, axis=1))
    cols = np.flatnonzero(np.any(mask, axis=0))
    if rows.size == 0:
        return None
    return (slice(rows[0], rows[-1] + 1), slice(cols[0], cols[-1] + 1))


def _same_piece(sc, cx, cy):
    if sc.piece is None:
        return None
    return sc.piece == sc.piece[int(cy), int(cx)]


def _yarn_span(sc, d, rng, along_v):
    """Centre, fixed coordinate and range for a defect along one yarn (u or v const)."""
    cx, cy = _place(sc, d, rng, 12)
    xi, yi = int(cx), int(cy)
    uc, vc = float(sc.u[yi, xi]), float(sc.v[yi, xi])
    _, _, su, sv = _local_frame(sc, cx, cy)
    Lpx = d["length"] * sc.H
    if along_v:
        return cx, cy, math.floor(uc) + 0.5, vc, Lpx / sv
    return cx, cy, math.floor(vc) + 0.5, uc, Lpx / su


def _restrict(sc, mask, cx, cy):
    keep = (sc.fab > 0.99) & ~_occ_dilated(sc)
    sp = _same_piece(sc, cx, cy)
    if sp is not None:
        keep &= sp
    return mask & keep


def _occ_dilated(sc):
    return cv2.dilate(sc.occ.astype(np.uint8), np.ones((9, 9), np.uint8)) > 0


def _d_broken_yarn(sc, d, rng):
    k = d["strength"]
    warp = rng.random() < 0.6  # missing end (runs along v) or missing pick (along u)
    cx, cy, c0, mid, half = _yarn_span(sc, d, rng, warp)
    half = half / 2
    a, b = (sc.u, sc.v) if warp else (sc.v, sc.u)
    band = (np.abs(a - c0) < 0.75) & (np.abs(b - mid) < half)
    band = _restrict(sc, band, cx, cy)
    sl = _line_mask_bbox(band)
    if sl is None:
        return None
    u, v = sc.u[sl], sc.v[sl]
    aa, bb = (u, v) if warp else (v, u)
    e = np.abs(aa - c0)
    ends = 1 - _smoothstep((np.abs(bb - mid) - (half - 3)) / 3)
    # the crossing yarns float over the gap; neighbours spread into it a little
    alb_f, sh_f = _pattern(sc.fc, u, v, force="weft" if warp else "warp")
    gap = np.clip(1 - (e / 0.62) ** 2, 0, 1)
    dip = 1 - (0.12 + 0.35 * k) * np.exp(-(((e - 0.5) / 0.14) ** 2))
    m = gap * ends * band[sl] * (0.5 + 0.5 * k)
    A = sc.full_alb()[sl]
    alb_f = np.broadcast_to(alb_f, A.shape)
    sh_new = sh_f * (0.78 + 0.1 * (1 - k))
    _write(sc, sl, alb_f, sh_new, m)
    sc.shade[sl] *= np.where(band[sl], 1 + ends * (dip - 1), 1)
    vis = band[sl] & (ends > 0.3) & (e < 0.62)
    return _box(sc, sl, vis)


def _d_ladder(sc, d, rng):
    k = d["strength"]
    cx, cy, c0, mid, half = _yarn_span(sc, d, rng, True)
    half = half / 2
    gw = 0.5 + (0.35 + 0.5 * k)  # half-width of the opened gap in wales
    region = (np.abs(sc.u - c0) < gw + 2.2) & (np.abs(sc.v - mid) < half + 1)
    region = _restrict(sc, region, cx, cy)
    sl = _line_mask_bbox(region)
    if sl is None:
        return None
    u, v = sc.u[sl], sc.v[sl]
    tv = np.abs(v - mid) / half
    taper = 1 - _smoothstep((tv - 0.85) / 0.15)
    g = 0.5 + (gw - 0.5) * taper
    du = u - c0
    a = np.abs(du)
    m = 2.0
    a_src = np.where(a < g, a, 0.5 + (a - g) * (1 + (g - 0.5) / m))
    a_src = np.where(a > g + m, a, a_src)
    u2 = c0 + np.sign(du) * a_src
    alb, sh = _pattern(sc.fc, u2, v)
    # the run: see-through gap crossed by the horizontal floats of each course
    inrun = (a < g) & (tv < 1)
    fy = np.mod(v, 1.0)
    bar = np.exp(-(((fy - 0.5) / 0.11) ** 2)) * (0.75 + 0.25 * np.clip(1 - (du / g) ** 2, 0, 1))
    depth = 0.25 + 0.4 * (1 - k)
    sh_run = (depth + (0.95 - depth) * bar) * (sh.mean() / 0.7)
    sh = np.where(inrun, sh_run, sh)
    keep = region[sl]
    A = sc.full_alb()[sl]
    alb = np.broadcast_to(alb, A.shape)
    _write(sc, sl, alb, sh, keep.astype(F32))
    return _box(sc, sl, inrun & keep)


def _d_needle_line(sc, d, rng):
    k = d["strength"]
    cx, cy, c0, mid, half = _yarn_span(sc, d, rng, True)
    half = half / 2
    ewid = 0.06 + 0.22 * k  # wale grows by this fraction
    region = (np.abs(sc.u - c0) < 3.0) & (np.abs(sc.v - mid) < half)
    region = _restrict(sc, region, cx, cy)
    sl = _line_mask_bbox(region)
    if sl is None:
        return None
    u, v = sc.u[sl], sc.v[sl]
    du = u - c0
    tv = np.abs(v - mid) / half
    taper = 1 - _smoothstep((tv - 0.9) / 0.1)
    e = ewid * taper
    # widen the wale at c0 and squeeze its neighbours, so the pattern stays continuous
    a = np.abs(du)
    w = 0.5 * (1 + e)
    a_src = np.where(a < w, a / (1 + e), 0.5 + (a - w) * (2.5 - 0.5) / (2.5 - w + 1e-6))
    a_src = np.where(a > 2.5, a, a_src)
    u2 = c0 + np.sign(du) * a_src
    legw = np.where(a < w, 1 + 0.6 * e, 1.0).astype(F32)
    alb, sh = _pattern(sc.fc, u2, v, legw=legw)
    sign = rng.choice([-1, 1])
    sh = sh * np.where(a < w, 1 + sign * (0.04 + 0.16 * k) * taper, 1)
    keep = region[sl]
    A = sc.full_alb()[sl]
    _write(sc, sl, np.broadcast_to(alb, A.shape), sh, keep.astype(F32))
    return _box(sc, sl, keep & (a < w) & (taper > 0.2))


def _d_slub(sc, d, rng):
    k = d["strength"]
    knit = sc.fc["kind"] in KNITS
    along_v = (not knit) and rng.random() < 0.5
    cx, cy = _place(sc, d, rng, d["size"] / 2 + 6)
    xi, yi = int(cx), int(cy)
    eu, ev, su, sv = _local_frame(sc, cx, cy)
    Lpx = d["size"]
    if along_v:
        c0, mid, half = math.floor(sc.u[yi, xi]) + 0.5, float(sc.v[yi, xi]), Lpx / sv / 2
    else:
        c0, mid, half = math.floor(sc.v[yi, xi]) + 0.5, float(sc.u[yi, xi]), Lpx / su / 2
    sl = _roi(sc, cx, cy, Lpx * 0.75 + 4 * sc.p["scale"])
    u, v = sc.u[sl], sc.v[sl]
    aa, bb = (u, v) if along_v else (v, u)
    tt = np.clip((bb - mid) / half, -1.5, 1.5)
    bump = np.clip(np.cos(tt * math.pi / 2), 0, 1) ** 1.5  # spindle-shaped thick place
    thick = 1 + (0.4 + 1.2 * k) * bump
    e = np.abs(aa - c0)
    hw = 0.5 * thick
    if knit:  # loops of one course grow fatter along the thick place
        legw = (1 + (0.5 + 0.9 * k) * bump * (e < 0.5 * thick)).astype(F32)
        alb, sh = _pattern(sc.fc, u, v, legw=legw)
        sh = sh * (1 + (0.06 + 0.18 * k) * bump * np.exp(-((e / (0.6 * thick)) ** 2)))
        vis = (bump > 0.25) & (e < 0.6 * thick)
        A = sc.full_alb()[sl]
        _write(sc, sl, np.broadcast_to(alb, A.shape), sh)
        return _box(sc, sl, vis)
    # woven: a thick yarn lying over its neighbours, lighter (less twist, less dye)
    prof = np.sqrt(np.clip(1 - (e / hw) ** 2, 0, 1))
    cov = np.clip((hw - e) / 0.15, 0, 1) * (bump > 0.05)
    base_alb, base_sh = _pattern(sc.fc, u, v, force="warp" if along_v else "weft")
    A = sc.full_alb()[sl]
    alb = np.broadcast_to(base_alb, A.shape) * (1 + 0.04 * k)
    fl = sc.fc["floor"]
    inter = 1 - 0.25 * np.exp(-(((np.mod(bb, 1) - 0.5) / 0.15) ** 2)) * (1 - bump)
    sh = (fl + (1 - fl) * (0.45 + 0.55 * prof)) * inter * (0.86 + 0.06 * k)
    _write(sc, sl, alb, sh, cov.astype(F32))
    return _box(sc, sl, (cov > 0.5) & (bump > 0.2))


def _d_snag(sc, d, rng):
    k = d["strength"]
    Ls = d["size"]  # length of the pulled loop
    P = Ls * rng.uniform(1.8, 3.2)  # pucker reach along the yarn row
    cx, cy = _place(sc, d, rng, P)
    eu, ev, _, _ = _local_frame(sc, cx, cy)
    knit = sc.fc["kind"] in KNITS
    row = eu if (knit or rng.random() < 0.5) else ev  # direction of the pulled yarn
    nrm = np.array([-row[1], row[0]])
    sl = _roi(sc, cx, cy, P * 1.2 + 6)
    x, y = sc.x[sl] - cx, sc.y[sl] - cy
    t = x * row[0] + y * row[1]
    n = x * nrm[0] + y * nrm[1]
    Q = Ls * rng.uniform(0.4, 0.8)
    g = np.exp(-((t / P) ** 2) - (n / Q) ** 2)
    # fabric drawn toward the pulled yarn: displacement toward the row and the snag
    amp = (0.3 + 0.7 * k) * 0.35 * sc.p["scale"]
    disp_n = -amp * np.tanh(n / (0.3 * Q + 1)) * g
    disp_t = (
        -amp
        * 0.6
        * np.tanh(t / (0.3 * P + 1))
        * np.exp(-((n / (0.5 * Q + 1)) ** 2))
        * np.exp(-((t / P) ** 2))
    )
    dx = disp_n * nrm[0] + disp_t * row[0]
    dy = disp_n * nrm[1] + disp_t * row[1]
    u, v = _remap_uv(sc, sl, dx, dy)
    alb, sh = _pattern(sc.fc, u, v)
    lam = 2.5 * sc.p["scale"]
    ripple = np.sin(2 * math.pi * n / lam) * g
    tight = np.exp(-((n / (0.6 * sc.p["scale"] + 0.5)) ** 2)) * np.exp(-((t / P) ** 2))
    sh = sh * (1 + (0.05 + 0.12 * k) * ripple - (0.08 + 0.2 * k) * tight)
    # the pulled loop itself: a raised yarn arc lying on the surface
    bow = Ls * rng.uniform(0.08, 0.25) * rng.choice([-1, 1])
    tl = t / (Ls / 2)
    centre_n = bow * (1 - np.clip(tl, -1, 1) ** 2)
    yw = 0.45 * sc.p["scale"] + 1.0
    dn = n - centre_n
    on = (np.abs(tl) < 1) * np.sqrt(np.clip(1 - (dn / yw) ** 2, 0, 1))
    bright = rng.random() < 0.6
    loop_sh = float(sh.mean()) * (1.2 if bright else 0.55) * (0.7 + 0.3 * on)
    shadow = np.exp(-(((dn - 1.4 * yw) / yw) ** 2)) * (np.abs(tl) < 1)
    sh = sh * (1 - (0.2 + 0.35 * k) * shadow)
    sh = sh + (on > 0.05) * (loop_sh - sh) * np.clip(on * 3, 0, 1) * (0.5 + 0.5 * k)
    A = sc.full_alb()[sl]
    _write(sc, sl, np.broadcast_to(alb, A.shape), sh)
    vis = (g > 0.75 - 0.35 * k) | ((on > 0.05) & (np.abs(tl) < 1))
    return _box(sc, sl, vis)


_DEFECT_FN = {
    "hole": _d_hole,
    "stain": _d_stain,
    "color_spot": _d_spot,
    "broken_yarn": _d_broken_yarn,
    "dropped_stitch_ladder": _d_ladder,
    "needle_line": _d_needle_line,
    "slub_thick_place": _d_slub,
    "snag_pull": _d_snag,
}


# --------------------------------------------------------------------------- render


def _lighting(sc):
    p, W, H = sc.p, sc.W, sc.H
    rng = sc.rng
    L = sc.L
    if p["wrinkles"]:
        f = 8
        h, w = H // f + 1, W // f + 1
        ys, xs = np.mgrid[0:h, 0:w].astype(F32) * f
        hf = np.zeros((h, w), F32)
        for cx, cy, th, ln, wd, amp in p["wrinkles"]:
            c, s = math.cos(th), math.sin(th)
            t = (xs - cx) * c + (ys - cy) * s
            dd = (ys - cy) * c - (xs - cx) * s
            hf += amp * np.exp(-((dd / wd) ** 2) - (t / ln) ** 2)
        gy, gx = np.gradient(hf, f)
        lx, ly = math.cos(p["light_dir"]), math.sin(p["light_dir"])
        shd = 1 + 0.9 * (gx * lx + gy * ly) - 0.006 * np.maximum(-hf, 0)
        wr = cv2.resize(np.clip(shd, 0.45, 1.5).astype(F32), (W, H), interpolation=cv2.INTER_CUBIC)
        L *= 1 + (wr - 1) * sc.fab
    xl, yl = _lowgrid(W, H)
    xn = xl * (2.0 / W) - 1
    yn = yl * (2.0 / H) - 1
    G = np.ones_like(xn)
    if p["light_grad"]:
        lx, ly = math.cos(p["light_dir"]), math.sin(p["light_dir"])
        G *= 1 + p["light_grad"] * 0.5 * (xn * lx + yn * ly)
    if p["light_blob"] > 0.01:
        G *= 1 + p["light_blob"] * _lowres(rng, 3, 4, xl.shape[1], xl.shape[0], 0.6)
    if p["vignette"]:
        G *= 1 - p["vignette"] * 0.5 * (xn * xn + yn * yn)
    L *= _upsample(G, W, H)


def _camera(sc, img):
    """Sensor noise, optics/denoise blur, sharpening and JPEG, on a float RGB image."""
    p = sc.p
    rng = sc.rng
    H, W = img.shape[:2]
    lum, chroma = _noise_pool(W, H)
    oy, ox = int(rng.integers(64)), int(rng.integers(64))
    n = lum[oy : oy + H, ox : ox + W] * (p["iso"] * rng.choice([-1.0, 1.0]))
    n = n * (0.006 + 0.02 * np.sqrt(np.clip(img[..., 1], 0, 1)))
    img += n[..., None]
    cy, cx = int(rng.integers(32)), int(rng.integers(32))
    cn = chroma[cy : cy + H // 4 + 1, cx : cx + W // 4 + 1] * (0.008 * p["iso"])
    img += cv2.resize(cn, (W, H), interpolation=cv2.INTER_LINEAR)
    out = cv2.convertScaleAbs(img, alpha=255.0)  # values are >= 0 up to noise
    if p["blur"]:
        out = cv2.GaussianBlur(out, (0, 0), p["blur"])
    if p["sharpen"]:
        bl = cv2.GaussianBlur(out, (0, 0), 1.2)
        out = cv2.addWeighted(out, 1 + p["sharpen"], bl, -p["sharpen"], 0)
    bgr = cv2.cvtColor(out, cv2.COLOR_RGB2BGR)
    ok, buf = cv2.imencode(".jpg", bgr, [cv2.IMWRITE_JPEG_QUALITY, p["jpeg"]])
    return cv2.cvtColor(cv2.imdecode(buf, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)


def _render(kind, seed, defect, size):
    p = _plan(kind, seed, defect, size)
    sc = _Scene(p)
    srng = np.random.default_rng(p["render_seed"] + 1)  # structure details
    _coords(sc)
    sc.fab = np.ones((sc.H, sc.W), F32)
    structs = p["structures"]
    seam = next((s for s in structs if s["name"] == "seam"), None)
    if seam is not None:
        _apply_seam_pre(sc, seam)
    sc.alb, sc.shade = _pattern(sc.fc, sc.u, sc.v)
    for s in structs:
        nm = s["name"]
        if nm == "seam":
            _apply_seam_post(sc, s, srng)
        elif nm == "hem":
            _apply_hem(sc, s, srng)
        elif nm == "rib_band":
            _apply_rib_band(sc, s, srng)
        elif nm == "fold_shadow":
            _apply_fold(sc, s)
        elif nm == "care_label":
            _apply_label(sc, s, seam, srng)
    for s in structs:
        if s["name"] == "background_edge":
            _apply_background_edge(sc, s, srng)
    boxes = []
    dp = p["defect"]
    if dp is not None:
        drng = np.random.default_rng(dp["seed"])
        b = _DEFECT_FN[dp["name"]](sc, dp, drng)
        if b is not None:
            boxes.append(tuple(float(np.clip(q, 0, 1)) for q in b))
    _lighting(sc)
    S = sc.shade * sc.L
    # phone auto-exposure: dark cloth is lifted toward mid grey, white is held below clipping
    A = sc.alb
    fab = sc.fab[::8, ::8]
    a_sub = A[::8, ::8] if A.ndim == 3 else A
    lum_a = 0.299 * a_sub[..., 0] + 0.587 * a_sub[..., 1] + 0.114 * a_sub[..., 2]
    lum_a = np.broadcast_to(lum_a, fab.shape)
    # metering: the whole frame, as a phone does; the cloth's own lightness still shows
    scene_lum = float(lum_a.mean())
    sub = float((lum_a * S[::8, ::8]).mean())
    target = (0.12 + 0.62 * scene_lum**0.85) * p["exposure"]
    gain = float(np.clip(target / max(sub, 1e-4), 0.6, 3.0))
    S *= gain
    wb = 1 + np.float32(p["wb"])
    img = (A * wb) * S[..., None] if A.ndim == 3 else S[..., None] * (A * wb)
    img = img.astype(F32, copy=False)
    out = _camera(sc, img)
    return out, boxes, p


def make_photo(
    kind: str, seed: int, defect: str | None, size: tuple[int, int] = (1024, 768)
) -> tuple[np.ndarray, list[tuple[float, float, float, float]]]:
    """A synthetic phone photo (RGB uint8, H x W x 3) and its defect boxes (normalised)."""
    img, boxes, _ = _render(kind, int(seed), defect, size)
    return img, boxes


def make_photo_meta(
    kind: str, seed: int, defect: str | None, size: tuple[int, int] = (1024, 768)
) -> dict:
    """What make_photo draws for these arguments, without rendering it."""
    p = _plan(kind, int(seed), defect, size)
    dp = p["defect"]
    return {
        "kind": kind,
        "defect": None if dp is None else dp["name"],
        "difficulty": None if dp is None else dp["difficulty"],
        "structures": [s["name"] for s in p["structures"]],
        "colour": p["colour"],
        "scale_px": round(p["scale"], 2),
    }
