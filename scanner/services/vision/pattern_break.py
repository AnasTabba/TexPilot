"""Pattern-break check: a fault is a place where the cloth stops looking like the rest of itself.

Needs no trained reference, so it works on a fabric no model has seen, knits included. CPU
only (numpy, OpenCV, SciPy). Every score is relative to the photo itself, then calibrated.

How it looks, on a working copy of at most 1024 px a side:

1. Cloth mask. A large region touching the photo's edge whose colour and fine contrast differ
   from the cloth (the table, a wall) is masked with a margin, unless the same look also fills
   the middle of the photo (then it is the cloth's own stripe or check). One or two bright,
   neutral, filled rectangles (a sewn-in care label) are masked too.
2. Spot channels. The cloth's repeat is averaged away by Gaussian scale space; a blob is where
   both principal curvatures agree in sign (the smaller one counts), so long ridges (seams,
   hems, folds, wrinkles) score near zero. Channels: log lightness, Lab a, Lab b, and fine
   texture energy (log). Scales from 3 to 25 px. Catches holes, colour spots, dark or light
   marks and the texture change round a snag.
3. Colour novelty. How many cloth pixels share this pixel's (smoothed) colour; a compact
   patch of a colour found nowhere else is a spot, whatever the print.
4. Texture residual. The weave or knit lattice is found from the autocorrelation; each pixel
   is predicted by the median of the photo shifted by its lattice vectors, and blobs of the
   residual's energy mark where the repeat itself breaks (ladders, pulled loops).

Each channel's map is divided by its own fifth-strongest separate region in the photo, so a
print motif, a stitch row or a fleck that repeats is normal however strong it is, and only
something with no peers stands out. Each channel's photo maximum is then mapped to a tail
probability fitted on clean photos (an exponential tail above the 80th percentile), and a
break's score is the strongest channel's -log10 of that probability: 2.0 means about one clean
photo in a hundred reaches it in that channel.

Tuning and measurement, honestly: everything was set on the synthetic photos of
scanner/tests/fault_bench.py (ten fabric kinds, knits and wovens; clean photos carry seams,
hems, folds, rib bands, a table edge and rare care labels), seeds 0-29 only (300 clean, 300
with one fault). ``TAIL`` was fitted and ``THRESHOLD`` chosen there for at most 5 % false
alarms (34 % caught there). Measured once afterwards on held-out seeds 1000-1039 (400 clean,
400 faulty): 8.0 % false alarms, 34 % caught (holes 62/71, colour spots 52/66, snags 13/66,
ladders 5/15, stains 4/71, slubs 1/50, broken yarns 0/43, needle lines 0/18), about 0.5 s
per 1024 x 768 photo on one CPU core. So the threshold sits on the edge of the clean
distribution and lets through more than 5 % on new photos; soft stains and yarn-line faults
are, on these photos, no stronger than the cloth's own variation and mostly go unseen. Real
phone photos have not measured it yet.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

WORK_SIDE = 1024  # long side of the working image, px
THRESHOLD = 1.9  # -log10 clean tail probability of the strongest channel (<= 5 % FA, tuning)
MIN_CLOTH = 0.15  # less of the photo than this is cloth: too little to compare
SCALES = (1.5, 2.2, 3.2, 4.5, 6.5, 9.0, 12.5)  # spot scales, half-resolution px
NREF = 4  # the photo's own n-th strongest region is the yardstick
REL_LEVEL = 0.6  # regions are traced at this share of the floor
FLOOR = 4.0  # spot z below which nothing is a region (abs. robust z)
RES_FLOOR = 3.0
RES_SCALES = (1.5, 2.5, 4.0, 6.5)
N_SHIFT = 4  # lattice vectors used to predict the repeat
LAT_R = 40  # px, longest lattice vector searched
BG_Z = 5.0
BG_AREA = 0.01
BG_MARGIN = 8  # cells of 8 px
BG_CENTRE = 0.03
NOV_LB, NOV_AB, NOV_SIG, NOV_MIN, NOV_OPEN = 6.0, 3.0, 2.0, 2.0, 2
CAND_FLOOR = 0.8
#: Per channel (80th percentile of the photo maximum on clean photos, mean excess above it).
TAIL = {
    "L": (1.059, 0.229),
    "a": (1.035, 0.148),
    "b": (1.069, 0.163),
    "E": (1.021, 0.253),
    "N": (3.069, 0.511),
    "R": (0.944, 0.169),
}
CHANNELS = ("L", "a", "b", "E", "N", "R")


@dataclass(frozen=True)
class Break:
    box: tuple[float, float, float, float]  # normalised (x0, y0, x1, y1) of the input image
    score: float  # -log10 of the clean tail probability of its strongest channel


@dataclass(frozen=True)
class PatternBreak:
    score: float  # the photo's highest break score (0 when none)
    is_fault: bool
    threshold: float
    breaks: tuple[Break, ...]
    zmap: np.ndarray  # per-location score, half the working resolution
    usable: bool  # False: too little cloth to compare
    reason: str = ""
    #: Diagnostics for measuring rules on real photos: per channel, the tail scores of its
    #: strongest and second-strongest region (0 when absent). Not used by the verdict.
    channels: dict = field(default_factory=dict)


def _blob(img: np.ndarray, s: float) -> np.ndarray:
    """Scale-normalised blob strength: the smaller principal curvature when both agree."""
    import cv2

    g = cv2.GaussianBlur(img, (0, 0), s)
    gxx = cv2.Sobel(g, cv2.CV_32F, 2, 0, ksize=3)
    gyy = cv2.Sobel(g, cv2.CV_32F, 0, 2, ksize=3)
    gxy = cv2.Sobel(g, cv2.CV_32F, 1, 1, ksize=3)
    half = 0.5 * (gxx + gyy)
    disc = np.sqrt(0.25 * (gxx - gyy) ** 2 + gxy**2)
    l1, l2 = half - disc, half + disc
    return (np.maximum(l1, 0) + np.maximum(-l2, 0)) * (s * s), (gxx + gyy) * (s * s)


def _cloth(lab: np.ndarray) -> np.ndarray:
    """Cells (8 px) of cloth: drops a foreign region at the photo's edge (table, wall)."""
    import cv2
    from scipy import ndimage

    L = lab[..., 0]
    hp = L - cv2.GaussianBlur(L, (0, 0), 2.0)
    con = cv2.GaussianBlur(hp * hp, (0, 0), 4.0)
    mean = cv2.GaussianBlur(L, (0, 0), 4.0) + 5.0
    h, w = L.shape
    gw, gh = max(w // 8, 1), max(h // 8, 1)
    feats = [cv2.resize(np.log(np.sqrt(con) / mean + 1e-3), (gw, gh), interpolation=cv2.INTER_AREA)]
    feats += [cv2.resize(lab[..., c], (gw, gh), interpolation=cv2.INTER_AREA) for c in (1, 2)]
    fs = []
    for x, fl in zip(feats, (0.15, 2.0, 2.0), strict=True):
        x = cv2.GaussianBlur(x, (0, 0), 1.5)
        med = np.median(x)
        fs.append((x - med) / max(np.median(np.abs(x - med)) * 1.4826, fl))
    fs = np.stack(fs, -1)
    foreign = np.linalg.norm(fs, axis=-1) > BG_Z
    centre = fs[gh // 4 : gh - gh // 4, gw // 4 : gw - gw // 4].reshape(-1, 3)
    lab_, n = ndimage.label(foreign)
    bg = np.zeros_like(foreign)
    if n:
        sizes = ndimage.sum(foreign, lab_, range(1, n + 1))
        border = set(np.unique(np.r_[lab_[0], lab_[-1], lab_[:, 0], lab_[:, -1]])) - {0}
        for i in border:
            if sizes[i - 1] < BG_AREA * gw * gh:
                continue
            mem = lab_ == i
            mu = np.median(fs[mem], 0)
            # the cloth's own stripe or check also fills the middle of the photo: not a table
            if (
                centre.size
                and np.mean(np.linalg.norm(centre - mu, axis=1) < 0.5 * BG_Z) > BG_CENTRE
            ):
                continue
            bg |= mem
    return ~ndimage.binary_dilation(bg, iterations=BG_MARGIN)


def _labels(lab: np.ndarray, cloth: np.ndarray) -> np.ndarray:
    """Sewn-in care labels: one or two bright, neutral, filled rectangles. Many such
    rectangles are the cloth's own checks or stripes, so then none is a label."""
    import cv2

    lum, a, b = (cv2.GaussianBlur(lab[..., i], (0, 0), 1.0) for i in range(3))
    med = float(np.median(lum[cloth])) if cloth.any() else 50.0
    m = ((lum > min(med + 8, 97)) | (lum > 85)) & (np.hypot(a, b) < 10) & cloth
    m = cv2.morphologyEx(m.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    n, lab_, st, _ = cv2.connectedComponentsWithStats(m)
    hits = []
    for i in range(1, n):
        if st[i, 4] < 500 or st[i, 4] > 0.06 * m.size:
            continue
        pts = np.column_stack(np.nonzero(lab_ == i))[:, ::-1].astype(np.float32)
        _, (w, h), _ = cv2.minAreaRect(pts)
        if st[i, 4] / max(w * h, 1) >= 0.85 and max(w, h) >= 30 and min(w, h) >= 0.25 * max(w, h):
            hits.append(i)
    out = np.zeros(m.shape, bool)
    if 0 < len(hits) <= 2:
        out = np.isin(lab_, hits)
        out = cv2.dilate(out.astype(np.uint8), np.ones((25, 25), np.uint8)) > 0
    return out


def _rel(z: np.ndarray, floor: float) -> np.ndarray:
    """z over the photo's own NREF-th strongest separate region (or the floor)."""
    from scipy import ndimage

    lab, n = ndimage.label(z > floor * REL_LEVEL)
    if n <= NREF:
        return z / floor
    pk = np.sort(np.asarray(ndimage.maximum(z, lab, range(1, n + 1))))[::-1]
    return z / max(pk[NREF], floor)


def _scale_space(chan: np.ndarray, scales, cloth: np.ndarray, floor: float):
    zc = np.zeros(chan.shape, np.float32)
    sc = np.zeros(chan.shape, np.float32)
    for s in scales:
        bm, lap = _blob(chan, s)
        m = 3 * int(s) + 2
        inner = lap[m:-m, m:-m]
        if inner.size == 0:
            continue
        spread = float(np.median(np.abs(inner - np.median(inner)))) * 1.4826 + 1e-6
        z = bm / spread
        z[~cloth] = 0
        z[:m], z[-m:], z[:, :m], z[:, -m:] = 0, 0, 0, 0
        upd = z > zc
        zc[upd] = z[upd]
        sc[upd] = s
    return _rel(zc, floor), sc


def _novelty(lab: np.ndarray, cloth: np.ndarray) -> np.ndarray:
    """log10(cloth px / px of the same smoothed colour), kept where a compact patch is rare."""
    import cv2
    from scipy import ndimage

    lab = cv2.GaussianBlur(lab, (0, 0), NOV_SIG)
    nl, na = int(100 / NOV_LB) + 1, int(255 / NOV_AB) + 1
    q0 = np.clip((lab[..., 0] / NOV_LB).astype(np.int32), 0, nl - 1)
    q1 = np.clip(((lab[..., 1] + 128) / NOV_AB).astype(np.int32), 0, na - 1)
    q2 = np.clip(((lab[..., 2] + 128) / NOV_AB).astype(np.int32), 0, na - 1)
    idx = (q0 * na + q1) * na + q2
    hist = np.bincount(idx[cloth], minlength=nl * na * na).reshape(nl, na, na).astype(np.float32)
    hist = ndimage.gaussian_filter(hist, 1.0) * (2 * np.pi) ** 1.5
    nov = np.log10(max(int(cloth.sum()), 1) / np.maximum(hist.reshape(-1)[idx], 1.0))
    nov = nov.astype(np.float32)
    nov[~cloth] = 0
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * NOV_OPEN + 1, 2 * NOV_OPEN + 1))
    keep = cv2.morphologyEx((nov > NOV_MIN).astype(np.uint8), cv2.MORPH_OPEN, k)
    return np.where(keep > 0, nov, 0).astype(np.float32)


def _lattice(Lh: np.ndarray) -> list[tuple[float, float]]:
    """The strongest repeat vectors (dy, dx) of the cloth, from the autocorrelation."""
    from scipy import ndimage

    h, w = Lh.shape
    m = min(h, w, 512)
    c = Lh[(h - m) // 2 : (h + m) // 2, (w - m) // 2 : (w + m) // 2]
    ac = np.fft.fftshift(
        np.fft.ifft2(np.abs(np.fft.fft2(c * np.outer(np.hanning(m), np.hanning(m)))) ** 2).real
    )
    ac /= ac[m // 2, m // 2] + 1e-12
    R = min(LAT_R, m // 2 - 1)
    win = ac[m // 2 - R : m // 2 + R + 1, m // 2 - R : m // 2 + R + 1].copy()
    yy, xx = np.mgrid[-R : R + 1, -R : R + 1]
    rr = np.hypot(yy, xx)
    win[(rr < 2.5) | (rr > R) | (yy < 0) | ((yy == 0) & (xx < 0))] = -1
    pk = np.argwhere((win == ndimage.maximum_filter(win, size=3)) & (win > 0.1))
    order = np.argsort(-win[pk[:, 0], pk[:, 1]])[:N_SHIFT]
    return [(float(yy[tuple(pk[i])]), float(xx[tuple(pk[i])])) for i in order]


def _residual(Lh: np.ndarray, shifts) -> np.ndarray:
    """Lh minus its prediction: the median of Lh moved by ± each repeat vector."""
    import cv2

    if not shifts:
        return np.zeros_like(Lh)
    cop = []
    for dy, dx in shifts:
        for sg in (1.0, -1.0):
            M = np.float32([[1, 0, -sg * dx], [0, 1, -sg * dy]])
            cop.append(
                cv2.warpAffine(
                    Lh, M, Lh.shape[::-1], flags=cv2.INTER_NEAREST, borderMode=cv2.BORDER_REFLECT
                )
            )
    st = np.stack(cop)
    k = len(cop) // 2
    part = np.partition(st, [k - 1, k], axis=0)
    return Lh - 0.5 * (part[k - 1] + part[k])


def _tail(ch: str, x):
    t, beta = TAIL[ch]
    x = np.asarray(x, np.float32)
    return np.where(
        x > t, np.log10(5.0) + (x - t) / beta / np.log(10.0), np.log10(5.0) * np.clip(x / t, 0, 1)
    )


def _maps(work: np.ndarray):
    """Per-channel relative maps at half resolution, their scale maps and the cloth mask."""
    import cv2

    f32 = work.astype(np.float32) / 255.0
    labf = cv2.cvtColor(f32, cv2.COLOR_RGB2LAB)
    Lf = labf[..., 0]
    sm = cv2.pyrDown(f32)
    h, w = sm.shape[:2]
    lab = cv2.cvtColor(sm, cv2.COLOR_RGB2LAB)
    cloth = cv2.resize(_cloth(labf).astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST) > 0
    cloth &= ~_labels(lab, cloth)
    out = {}
    if cloth.mean() < MIN_CLOTH:
        return out, cloth
    hp = Lf - cv2.GaussianBlur(Lf, (0, 0), 2.0)
    E = np.log(cv2.pyrDown(cv2.GaussianBlur(hp * hp, (0, 0), 2.0)) + 1.0) * 20.0
    L = np.log(np.maximum(lab[..., 0], 1.0)) * 50.0
    for name, c in (("L", L), ("a", lab[..., 1]), ("b", lab[..., 2]), ("E", E)):
        out[name] = _scale_space(np.ascontiguousarray(c), SCALES, cloth, FLOOR)
    out["N"] = (_novelty(lab, cloth), None)
    Ll = np.log(Lf + 4.0)
    Lh = Ll - cv2.GaussianBlur(Ll, (0, 0), 8.0)
    r = _residual(Lh, _lattice(Lh))
    er = np.log(cv2.pyrDown(cv2.GaussianBlur(r * r, (0, 0), 1.5)) + 1e-4)
    out["R"] = _scale_space(er, RES_SCALES, cloth, RES_FLOOR)
    return out, cloth


def _regions(z: np.ndarray, sc, floor: float, top: int = 6):
    """(box in map-normalised coords, peak) of the strongest regions of z above floor."""
    from scipy import ndimage

    h, w = z.shape
    labels, n = ndimage.label(z > floor)
    if n == 0:
        return []
    peaks = np.asarray(ndimage.maximum(z, labels, range(1, n + 1)))
    sls = ndimage.find_objects(labels)
    out = []
    for i in np.argsort(-peaks)[:top]:
        sl = sls[i]
        pad = float(sc[sl][labels[sl] == i + 1].max()) if sc is not None else 1.0
        out.append(
            (
                (
                    max(0.0, (sl[1].start - pad) / w),
                    max(0.0, (sl[0].start - pad) / h),
                    min(1.0, (sl[1].stop + pad) / w),
                    min(1.0, (sl[0].stop + pad) / h),
                ),
                float(peaks[i]),
            )
        )
    return out


def _overlap(a, b) -> bool:
    return a[0] < b[2] and a[2] > b[0] and a[1] < b[3] and a[3] > b[1]


def channel_breaks(image: np.ndarray):
    """Uncalibrated per-channel regions [(channel, box in work coords, relative score)],
    the zmap and the cloth share; used by calibration and by pattern_break."""
    import cv2

    work = image
    if max(image.shape[:2]) > WORK_SIDE:
        s = WORK_SIDE / max(image.shape[:2])
        size = (max(1, round(image.shape[1] * s)), max(1, round(image.shape[0] * s)))
        work = cv2.resize(image, size, interpolation=cv2.INTER_AREA)
    maps, cloth = _maps(work)
    cands = []
    zmap = np.zeros(cloth.shape, np.float32)
    for ch, (z, sc) in maps.items():
        floor = 0.1 if ch == "N" else CAND_FLOOR
        cands += [(ch, b, s) for b, s in _regions(z, sc, floor)]
        zmap = np.maximum(zmap, _tail(ch, z))
    return cands, zmap, float(cloth.mean())


def _to_uint8(image: np.ndarray) -> np.ndarray:
    """8-bit from 16-bit (top byte), from floats in 0..1 or 0..255, NaN as black. A plain
    clip read 16-bit photos as white and 0..1 floats as near-black, both judged wrongly."""
    if image.dtype == np.uint16:
        return (image >> 8).astype(np.uint8)
    a = np.nan_to_num(image.astype(np.float32), nan=0.0, posinf=255.0, neginf=0.0)
    if np.issubdtype(image.dtype, np.floating) and a.size and a.max() <= 1.0:
        a = a * 255.0
    return np.clip(np.rint(a), 0, 255).astype(np.uint8)


def pattern_break(
    image: np.ndarray,
    box: tuple[float, float, float, float] | None = None,
    threshold: float = THRESHOLD,
) -> PatternBreak:
    """image: RGB uint8 (or grey); box: the cloth's normalised (x0, y0, x1, y1), or None."""
    if image.ndim == 2:
        image = np.repeat(image[..., None], 3, -1)
    image = np.ascontiguousarray(image[..., :3])
    if image.dtype != np.uint8:
        image = _to_uint8(image)
    H, W = image.shape[:2]
    x0, y0, x1, y1 = box if box is not None else (0.0, 0.0, 1.0, 1.0)
    cx0, cy0 = int(round(x0 * W)), int(round(y0 * H))
    cx1, cy1 = max(int(round(x1 * W)), cx0 + 1), max(int(round(y1 * H)), cy0 + 1)
    crop = np.ascontiguousarray(image[cy0:cy1, cx0:cx1])
    ch_, cw_ = crop.shape[:2]
    if min(ch_, cw_) < 96:
        z = np.zeros((1, 1), np.float32)
        return PatternBreak(0.0, False, threshold, (), z, False, "too little cloth in the photo")
    cands, zmap, share = channel_breaks(crop)
    if share < MIN_CLOTH:
        return PatternBreak(0.0, False, threshold, (), zmap, False, "too little cloth in the photo")
    scored = sorted(((float(_tail(c, s)), b) for c, b, s in cands if c in CHANNELS), reverse=True)
    merged: list[tuple[float, tuple]] = []
    for s, b in scored:  # one break per place: the strongest channel names it
        if not any(_overlap(b, mb) for _, mb in merged):
            merged.append((s, b))
    breaks = tuple(
        Break(
            (
                (cx0 + b[0] * cw_) / W,
                (cy0 + b[1] * ch_) / H,
                (cx0 + b[2] * cw_) / W,
                (cy0 + b[3] * ch_) / H,
            ),
            s,
        )
        for s, b in merged[:5]
    )
    score = breaks[0].score if breaks else 0.0
    per: dict[str, list[float]] = {c: [] for c in CHANNELS}
    for c, _, s in cands:
        if c in per:
            per[c].append(round(float(_tail(c, s)), 3))
    channels = {c: (sorted(v, reverse=True) + [0.0, 0.0])[:2] for c, v in per.items()}
    return PatternBreak(score, score > threshold, threshold, breaks, zmap, True, "", channels)
