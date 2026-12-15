"""Unified defect scheme and per-source label mapping.

Every source names its defects differently ("Broken end", "needle_mark", AITEX code "002"). The
builder maps each raw name to one of UNIFIED_CLASSES (used as the test/<class> folder name) or to
GOOD. Matching is case-, space-, dash- and plural-insensitive. A name no table knows maps to "other"
and is counted, so the dataset card can show what fell through.
"""

from __future__ import annotations

import re
from collections import Counter

GOOD = "good"
OTHER = "other"
UNIFIED_CLASSES: tuple[str, ...] = (
    "hole",
    "stain",
    "broken_yarn",
    "slub_knot",
    "misweave",
    "fold_crease",
    "contamination",
    OTHER,
)
CLASS_DESCRIPTIONS: dict[str, str] = {
    "hole": "holes, cuts and needle marks through the fabric",
    "stain": "oil, dirt, colour spots and other stains",
    "broken_yarn": "broken end/pick, thread cut, missing yarn, cut selvage",
    "slub_knot": "thick place, slub, knot, nep, warp ball",
    "misweave": "float, wrong pattern, double pick, weft/warp defect, mispick, bar, bent grid",
    "fold_crease": "crease, wrinkle, fold, line",
    "contamination": "foreign fibre, fly, fuzz ball, metal or other contamination",
    OTHER: "defect whose source name maps to no unified class",
}


def norm(name: str) -> str:
    """Lowercase; runs of non-alphanumerics -> '_'; trailing plural 's' dropped from each word."""
    words = [w for w in re.split(r"[^a-z0-9]+", str(name).lower()) if w]
    out = []
    for w in words:
        if len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
            w = w[:-1]
        out.append(w)
    return "_".join(out)


_GOOD_NAMES = [
    "good",
    "ok",
    "normal",
    "clean",
    "defect free",
    "defectfree",
    "defect-free",
    "free",
    "no defect",
    "nodefect",
    "nodefect images",
    "non defective",
    "non defect",
    "nondefect",
    "non-defective",
    "without defect",
    "perfect",
]

# Generic synonyms shared by every source; per-source tables below win over these.
_GENERIC: dict[str, str] = {
    # hole
    "hole": "hole",
    "cut": "hole",
    "tear": "hole",
    "needle mark": "hole",
    "needle": "hole",
    "pinhole": "hole",
    "burn": "hole",
    # stain
    "stain": "stain",
    "oil": "stain",
    "oil stain": "stain",
    "oil spot": "stain",
    "spot": "stain",
    "color": "stain",
    "colour": "stain",
    "color spot": "stain",
    "colour spot": "stain",
    "dirt": "stain",
    "dirty": "stain",
    "dye": "stain",
    "dye mark": "stain",
    "rust": "stain",
    "flecked": "stain",
    "fleck": "stain",
    "glue": "stain",
    # broken yarn
    "broken yarn": "broken_yarn",
    "broken end": "broken_yarn",
    "broken pick": "broken_yarn",
    "broken thread": "broken_yarn",
    "broken": "broken_yarn",
    "thread cut": "broken_yarn",
    "missing yarn": "broken_yarn",
    "missing end": "broken_yarn",
    "missing pick": "broken_yarn",
    "missing thread": "broken_yarn",
    "cut selvage": "broken_yarn",
    "end out": "broken_yarn",
    "pick out": "broken_yarn",
    # slub / knot
    "slub": "slub_knot",
    "knot": "slub_knot",
    "nep": "slub_knot",
    "thick place": "slub_knot",
    "thin place": "slub_knot",
    "thick bar": "slub_knot",
    "warp ball": "slub_knot",
    # misweave
    "float": "misweave",
    "misweave": "misweave",
    "mispick": "misweave",
    "double pick": "misweave",
    "wrong pattern": "misweave",
    "weft": "misweave",
    "warp": "misweave",
    "weft defect": "misweave",
    "warp defect": "misweave",
    "weft curling": "misweave",
    "weft crack": "misweave",
    "bar": "misweave",
    "starting mark": "misweave",
    "reed mark": "misweave",
    "horizontal": "misweave",
    "vertical": "misweave",
    "bent": "misweave",
    "snag": "misweave",
    # fold / crease
    "crease": "fold_crease",
    "wrinkle": "fold_crease",
    "fold": "fold_crease",
    "line": "fold_crease",
    "crease mark": "fold_crease",
    # contamination
    "contamination": "contamination",
    "contaminated": "contamination",
    "foreign fibre": "contamination",
    "foreign fiber": "contamination",
    "foreign yarn": "contamination",
    "foreign matter": "contamination",
    "fly": "contamination",
    "lint": "contamination",
    "fuzzball": "contamination",
    "fuzzy ball": "contamination",
    "fuzz ball": "contamination",
    "fuzzyball": "contamination",
    "metal contamination": "contamination",
    "thread": "contamination",
    "string": "contamination",
    "loose thread": "contamination",
    # explicitly generic defect folders
    "defect": OTHER,
    "defective": OTHER,
    "defected": OTHER,
    "defect image": OTHER,
    "other": OTHER,
    "unknown": OTHER,
}

# Per-source tables. Keys are raw names as the source spells them (normalised on lookup).
SOURCE_TABLES: dict[str, dict[str, str]] = {
    # AITEX codes, Table 1 of Silvestre-Blanes et al. 2019 (AUTEX Res. J. 19(4)), the 12 codes
    # present in the database. File names are nnnn_ddd_ff with ddd the code.
    "aitex": {
        "000": GOOD,
        "002": "broken_yarn",  # broken end
        "006": "broken_yarn",  # broken yarn
        "010": "broken_yarn",  # broken pick
        "016": "misweave",  # weft curling
        "019": "contamination",  # fuzzy ball
        "022": "broken_yarn",  # cut selvage
        "023": "fold_crease",  # crease
        "025": "slub_knot",  # warp ball
        "027": "slub_knot",  # knots
        "029": "contamination",  # contamination
        "030": "slub_knot",  # nep
        "036": "misweave",  # weft crack
    },
    # MVTec AD textile-like categories: carpet and grid.
    "mvtec": {
        "color": "stain",
        "cut": "hole",
        "hole": "hole",
        "metal_contamination": "contamination",
        "thread": "contamination",
        "bent": "misweave",
        "broken": "broken_yarn",
        "glue": "stain",
    },
    # WFDD test folders: grey_cloth/{contaminated,flecked,line,string}, other fabrics/{defect}.
    "wfdd": {
        "contaminated": "contamination",
        "flecked": "stain",
        "line": "fold_crease",
        "string": "contamination",
        "defect": OTHER,
    },
    # FabriD (Mendeley vncdwps24r): Needle Mark, Hole, Stains, Missing Yarn, Defect-free.
    "fabrid": {
        "needle mark": "hole",
        "hole": "hole",
        "stains": "stain",
        "missing yarn": "broken_yarn",
        "defect-free": GOOD,
        "defect free": GOOD,
    },
    # BDFD9 (Mendeley z49cc7zvfc): knit and woven factory photos.
    "bdfd9": {
        "DropStitch": "broken_yarn",
        "Hole": "hole",
        "Horizontal LineMark": "misweave",
        "Vertical LineMark": "misweave",
        "Knot": "slub_knot",
        "Oil Spot": "stain",
        "Setup": "misweave",
        "Slub": "slub_knot",
        "Yarn Dust": "contamination",
    },
    "fabricspot": {"spot": "stain", "spots": "stain", "fabric spot": "stain"},
    "fabric_stain": {"defect_free": GOOD, "stain": "stain"},
    "dme": {
        "broken thread": "broken_yarn",
        "damage": "hole",
        "holes": "hole",
        "non defective": GOOD,
        "stain": "stain",
    },
    "itd": {"anomaly": OTHER},
    "raw_fabrid": {"defect": OTHER},
    "texture_ad_cloth": {
        "pencil mark": "stain",
        "pencil": "stain",
        "marker stain": "stain",
        "marker": "stain",
        "water stain": "stain",
        "dot": "contamination",
        "black dot": "contamination",
        "white dot": "contamination",
        "thread": "contamination",
        "inconsistent sewing distance": "misweave",
        "sewing": "misweave",
        "dyeing colour difference": "stain",
        "dyeing color difference": "stain",
        "color difference": "stain",
        "cut": "hole",
    },
    "zd001": {
        "broken end": "broken_yarn",
        "misdraw": "misweave",
        "reediness": "misweave",
        "thin place": "slub_knot",
        "thick place": "slub_knot",
        "hole": "hole",
        "cotton ball": "contamination",
        "kinky filling": "misweave",
    },
    # Mendeley 663j22s43c: Defect-free, Stain, Hole, Lines, Horizontal, Vertical.
    "mendeley_663j": {
        "defect-free": GOOD,
        "stain": "stain",
        "hole": "hole",
        "lines": "fold_crease",
        "horizontal": "misweave",
        "vertical": "misweave",
        "captured": OTHER,
    },
    # GitHub msminhas93/FabricDefect: every image is an (unlabelled) defect.
    "msminhas_fabricdefect": {"defect": OTHER},
    # MVTec AD 2 fabric: test_public/{good,bad}.
    "mvtec_ad2_fabric": {"bad": OTHER, "good": GOOD},
    # Sivrikaya (Kaggle): Turkish Hatali = defective, Hatasiz = defect-free.
    "ahmet_fabric": {"Hatali": OTHER, "Hatasiz": GOOD},
    # Vina-Embroidery classes_en.txt.
    "vina_embroidery": {
        "broken thread": "broken_yarn",
        "excess thread": "contamination",
        "embroidery defect": "misweave",
        "surface gloss defect": OTHER,
        "surface gloss": OTHER,
    },
    # Univ. Burgos Batavia/Sarga patches: cases (defect) / controls (no defect).
    "ubu_batavia_sarga": {"case": OTHER, "cases": OTHER, "control": GOOD, "controls": GOOD},
}

_GOOD_SET = {norm(n) for n in _GOOD_NAMES}
_GENERIC_N = {norm(k): v for k, v in _GENERIC.items()}
_TABLES_N = {src: {norm(k): v for k, v in t.items()} for src, t in SOURCE_TABLES.items()}
_UNIFIED_N = {norm(c): c for c in UNIFIED_CLASSES}


def lookup(source: str, raw: str) -> str | None:
    """GOOD, a unified class, or None when no table knows the name."""
    key = norm(raw)
    if not key:
        return None
    table = _TABLES_N.get(source, {})
    if key in table:
        return table[key]
    if key in _GOOD_SET:
        return GOOD
    if key in _UNIFIED_N:
        return _UNIFIED_N[key]
    if key in _GENERIC_N:
        return _GENERIC_N[key]
    if key.replace("_", "") in _GENERIC_N:
        return _GENERIC_N[key.replace("_", "")]
    # "Hole Defect", "Stain Defect", "defects_hole": drop the generic word and retry
    words = [w for w in key.split("_") if w not in ("defect", "defected", "fault", "class")]
    if words and len(words) < len(key.split("_")):
        return lookup(source, "_".join(words))
    # leading index such as "1. Hole" or "07_knot"
    if key.split("_")[0].isdigit() and len(key.split("_")) > 1:
        return lookup(source, "_".join(key.split("_")[1:]))
    return None


def is_known(source: str, raw: str) -> bool:
    return lookup(source, raw) is not None


class LabelMapper:
    """Maps (source, raw name) to GOOD or a unified class and records every fallback to OTHER."""

    def __init__(self) -> None:
        self.fallbacks: Counter[tuple[str, str]] = Counter()
        self.used: Counter[tuple[str, str, str]] = Counter()

    def map(self, source: str, raw: str) -> str:
        found = lookup(source, raw)
        if found is None:
            self.fallbacks[(source, str(raw))] += 1
            found = OTHER
        self.used[(source, str(raw), found)] += 1
        return found

    def fallback_report(self) -> dict[str, dict[str, int]]:
        out: dict[str, dict[str, int]] = {}
        for (src, raw), n in sorted(self.fallbacks.items()):
            out.setdefault(src, {})[raw] = n
        return out

    def mapping_report(self) -> dict[str, dict[str, str]]:
        out: dict[str, dict[str, str]] = {}
        for src, raw, unified in sorted(self.used):
            out.setdefault(src, {})[raw] = unified
        return out
