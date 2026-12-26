"""Registry of raw fabric-defect sources: metadata, root finding, indexing and download.

Each Source knows how to find its root inside a RAW folder (RAW/<id>/ after --download, or any
folder below RAW, e.g. /kaggle/input/<slug>/...), and how to turn that root into RawItems. A
RawItem is one image (or one crop of a long strip) with its label, fabric and source class.
To add a source: write an indexer, add a Source(...) to REGISTRY at the bottom, add its label
names to labels.SOURCE_TABLES.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import tarfile
import time
import urllib.request
import zipfile
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path

from training.fault.dataset.labels import GOOD, OTHER, lookup

IMAGE_SUFFIXES = frozenset({".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".webp"})
MAX_FIND_DEPTH = 6
COMPLETE_MARKER = ".download_complete"
PARTIAL_MARKER = ".download_partial"
SOURCE_KINDS = ("defect", "hard_negative")


@dataclass(frozen=True)
class RawItem:
    path: str
    label: str  # "good" | "defect"
    fabric: str
    source_class: str
    mask_paths: tuple[str, ...] = ()
    crop_box: tuple[int, int, int, int] | None = None  # (x0, y0, x1, y1) in the full image
    # Defect outlines in normalised [0, 1] coordinates of the full image: x0, y0, x1, y1, ...
    polygons: tuple[tuple[float, ...], ...] = ()

    @property
    def orig(self) -> str:
        if self.crop_box is None:
            return self.path
        return f"{self.path}#crop={','.join(str(v) for v in self.crop_box)}"


@dataclass(frozen=True)
class Download:
    url: str
    filename: str
    sha256: str | None = None


@dataclass(frozen=True)
class Source:
    id: str
    name: str
    licence: str
    licence_url: str
    academic_ok: bool
    commercial_ok: bool
    citation: str
    homepage: str
    priority: int  # higher wins when the same image appears in two sources
    find_root: Callable[[Path], Path | None]
    index: Callable[[Path], list[RawItem]]
    kaggle_slug: str | None = None
    downloads: tuple[Download, ...] = ()
    mendeley: tuple[str, int] | None = None  # (dataset id, version) for the public API walk
    mendeley_folders: tuple[str, ...] = ()  # only these folder paths (empty = all)
    in_default: bool = True  # part of --sources default
    layout: str = ""  # expected raw layout, shown in errors and the card
    verified: str = ""  # what was checked about the layout, and where
    notes: str = ""
    # "defect": defect and good images; "hard_negative": clean fabric only (good-only categories
    # that teach the model unfamiliar and patterned fabric is not a defect).
    kind: str = "defect"
    # Caps applied by the builder after dedupe (None = keep all): goods / defects of this source,
    # picked round-robin over categories in a seeded sha1 order.
    good_cap: int | None = None
    defect_cap: int | None = None
    mendeley_skip: str | None = None  # regex on Mendeley folder paths to leave out
    size_note: str = ""  # download size, shown in the card

    def __post_init__(self) -> None:
        if self.kind not in SOURCE_KINDS:
            raise ValueError(f"{self.id}: kind must be one of {SOURCE_KINDS}, got {self.kind!r}")

    def meta(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "licence": self.licence,
            "licence_url": self.licence_url,
            "academic_ok": self.academic_ok,
            "commercial_ok": self.commercial_ok,
            "citation": self.citation,
            "homepage": self.homepage,
            "priority": self.priority,
            "kaggle_slug": self.kaggle_slug,
            "downloads": [d.url for d in self.downloads],
            "mendeley": list(self.mendeley) if self.mendeley else None,
            "in_default": self.in_default,
            "layout": self.layout,
            "verified": self.verified,
            "notes": self.notes,
            "kind": self.kind,
            "good_cap": self.good_cap,
            "defect_cap": self.defect_cap,
            "size_note": self.size_note,
        }


# ----------------------------------------------------------------------------- helpers


def slug(text: str) -> str:
    """Lowercase [a-z0-9_] with single underscores (so '__' stays a category separator)."""
    s = re.sub(r"[^a-z0-9]+", "_", str(text).lower()).strip("_")
    return s or "x"


def is_image(p: Path) -> bool:
    return p.is_file() and p.suffix.lower() in IMAGE_SUFFIXES and not p.name.startswith(".")


def _images(folder: Path) -> list[Path]:
    if not folder.is_dir():
        return []
    return sorted(p for p in folder.iterdir() if is_image(p))


def _child(parent: Path, name: str) -> Path | None:
    """Case-insensitive child lookup."""
    exact = parent / name
    if exact.exists():
        return exact
    if not parent.is_dir():
        return None
    low = name.lower()
    for c in sorted(parent.iterdir()):
        if c.name.lower() == low:
            return c
    return None


def walk_dirs(top: Path, max_depth: int = MAX_FIND_DEPTH) -> list[Path]:
    """All directories under top (top included), breadth-first, sorted, depth-limited."""
    out: list[Path] = []
    level = [top] if top.is_dir() else []
    for _ in range(max_depth + 1):
        nxt: list[Path] = []
        for d in level:
            out.append(d)
            try:
                kids = sorted(c for c in d.iterdir() if c.is_dir() and not c.name.startswith("."))
            except OSError:
                continue
            nxt += kids
        level = nxt
        if not level:
            break
    return out


def find_dir(raw: Path, source_id: str, test: Callable[[Path], bool]) -> Path | None:
    """First dir satisfying test: inside RAW/<source_id>/ first, then anywhere under RAW."""
    for top in (raw / source_id, raw):
        for d in walk_dirs(top):
            if test(d):
                return d
    return None


def image_size(path: str) -> tuple[int, int]:
    from PIL import Image

    with Image.open(path) as im:
        return im.size  # (w, h)


def _load_mask_union(paths: Iterable[str]):
    import numpy as np
    from PIL import Image

    out = None
    for p in paths:
        m = np.asarray(Image.open(p).convert("L")) > 127
        out = m if out is None else (out | m) if out.shape == m.shape else out
    return out


def strip_windows(w: int, h: int, min_ratio: float = 4.0) -> list[tuple[int, int, int, int]]:
    """Square windows (side = short side) along a long strip; [] if the image is not a strip.
    The remainder past the last whole window is dropped."""
    short, long_ = min(w, h), max(w, h)
    if short <= 0 or long_ / short < min_ratio:
        return []
    boxes = []
    for s in range(0, long_ - short + 1, short):
        boxes.append((s, 0, s + short, h) if w >= h else (0, s, w, s + short))
    return boxes


def tile_strip(
    path: str,
    label: str,
    fabric: str,
    source_class: str,
    mask_paths: tuple[str, ...],
    size: tuple[int, int] | None = None,
    min_mask_pixels: int = 16,
) -> tuple[list[RawItem], dict[str, int]]:
    """Cut a long strip into square crops. Good strips: every window. Defect strips: only windows
    holding >= min_mask_pixels mask pixels; windows with 0 < n < min are dropped as ambiguous and
    mask-free windows of a defect strip are dropped too (the mask may be incomplete)."""
    w, h = size or image_size(path)
    boxes = strip_windows(w, h)
    info = {"windows": len(boxes), "kept": 0, "ambiguous": 0, "unlabelled": 0}
    if label == GOOD:
        items = [RawItem(path, GOOD, fabric, source_class, (), b) for b in boxes]
        info["kept"] = len(items)
        return items, info
    mask = _load_mask_union(mask_paths) if mask_paths else None
    if mask is None or mask.shape != (h, w):
        info["unlabelled"] = len(boxes)
        return [], info
    items = []
    for b in boxes:
        x0, y0, x1, y1 = b
        n = int(mask[y0:y1, x0:x1].sum())
        if n >= min_mask_pixels:
            items.append(RawItem(path, "defect", fabric, source_class, mask_paths, b))
        elif n > 0:
            info["ambiguous"] += 1
    info["kept"] = len(items)
    return items, info


# ----------------------------------------------------------------------------- MVTec-like


def _mask_beside(gt_dir: Path, stem: str) -> tuple[str, ...]:
    for name in (f"{stem}_mask.png", f"{stem}.png"):
        p = gt_dir / name
        if p.is_file():
            return (str(p),)
    multi = sorted(gt_dir.glob(f"{stem}_mask[0-9]*.png")) if gt_dir.is_dir() else []
    return tuple(str(p) for p in multi)


def index_mvtec_like(root: Path, fabrics: Iterable[str] | None = None) -> list[RawItem]:
    """<root>/<fabric>/{train/good, test/good, test/<cls>, ground_truth/<cls>/<stem>_mask.png}.
    Train and test goods are pooled: the builder re-splits them."""
    if fabrics is None:
        fabrics = sorted(d.name for d in root.iterdir() if (d / "train" / "good").is_dir())
    items: list[RawItem] = []
    for fab in fabrics:
        cat = root / fab
        if not (cat / "train" / "good").is_dir():
            continue
        for p in _images(cat / "train" / "good") + _images(cat / "test" / "good"):
            items.append(RawItem(str(p), GOOD, fab, GOOD))
        test = cat / "test"
        if not test.is_dir():
            continue
        for d in sorted(x for x in test.iterdir() if x.is_dir() and x.name != "good"):
            gt = cat / "ground_truth" / d.name
            for p in _images(d):
                items.append(RawItem(str(p), "defect", fab, d.name, _mask_beside(gt, p.stem)))
    return items


WFDD_FABRICS = ("grey_cloth", "grid_cloth", "pink_flower", "yellow_cloth")
MVTEC_TEXTILE = ("carpet", "grid")


def _has_fabrics(d: Path, fabrics: Iterable[str]) -> bool:
    return any((d / f / "train" / "good").is_dir() for f in fabrics)


def find_wfdd(raw: Path) -> Path | None:
    return find_dir(raw, "wfdd", lambda d: _has_fabrics(d, WFDD_FABRICS))


def index_wfdd(root: Path) -> list[RawItem]:
    return index_mvtec_like(root, [f for f in WFDD_FABRICS if (root / f).is_dir()])


def find_mvtec(raw: Path) -> Path | None:
    return find_dir(raw, "mvtec", lambda d: _has_fabrics(d, MVTEC_TEXTILE))


def index_mvtec(root: Path) -> list[RawItem]:
    return index_mvtec_like(root, [f for f in MVTEC_TEXTILE if (root / f).is_dir()])


# ----------------------------------------------------------------------------- AITEX


def _aitex_parts(path: Path) -> tuple[str, str] | None:
    parts = path.stem.split("_")
    if len(parts) != 3 or not all(x.isdigit() for x in parts):
        return None
    return parts[1], parts[2]  # defect code, fabric code


def find_aitex(raw: Path) -> Path | None:
    def ok(d: Path) -> bool:
        return _child(d, "Defect_images") is not None and _child(d, "NODefect_images") is not None

    return find_dir(raw, "aitex", ok)


def index_aitex(root: Path) -> list[RawItem]:
    """NODefect_images/<sub>/nnnn_000_ff.png, Defect_images/nnnn_ddd_ff.png,
    Mask_images/nnnn_ddd_ff_mask.png (some images have _mask1/_mask2). 4096x256 strips are cut
    into 256x256 crops; fabric = ff."""
    items: list[RawItem] = []
    nodef = _child(root, "NODefect_images")
    good_files: list[Path] = []
    if nodef is not None:
        good_files += _images(nodef)
        for sub in sorted(d for d in nodef.iterdir() if d.is_dir()):
            good_files += _images(sub)
    for p in good_files:
        parts = _aitex_parts(p)
        if parts is None:
            continue
        crops, _ = tile_strip(str(p), GOOD, parts[1], GOOD, ())
        items += crops or [RawItem(str(p), GOOD, parts[1], GOOD)]
    defect_dir = _child(root, "Defect_images")
    mask_dir = _child(root, "Mask_images") or (root / "Mask_images")
    for p in _images(defect_dir) if defect_dir is not None else []:
        parts = _aitex_parts(p)
        if parts is None:
            continue
        masks = _mask_beside(mask_dir, p.stem)
        crops, _ = tile_strip(str(p), "defect", parts[1], parts[0], masks)
        items += crops
    return items


# ----------------------------------------------------------------------------- generic trees

_SKIP_DIRS = {
    "train",
    "valid",
    "val",
    "validation",
    "test",
    "images",
    "image",
    "img",
    "imgs",
    "data",
    "dataset",
    "original",
    "raw",
    "all",
    "jpg",
    "png",
}
_MASK_DIRS = {
    "mask",
    "masks",
    "mask_images",
    "ground_truth",
    "groundtruth",
    "gt",
    "label",
    "labels",
    "labels_seg",
    "annotation",
    "annotations",
    "segmentation",
    "segmentationclass",
}
_MASK_STEM = re.compile(r"^(?P<base>.+?)[_\-. ](mask|gt|label)\d*$", re.IGNORECASE)


def _mask_base(p: Path) -> str | None:
    m = _MASK_STEM.match(p.stem)
    return m.group("base").lower() if m else None


def _parse_yaml_names(path: Path) -> list[str]:
    """`names:` from a Roboflow/YOLO data.yaml: inline list, block list or index mapping."""
    if not path.is_file():
        return []
    lines = path.read_text(errors="replace").splitlines()
    for i, line in enumerate(lines):
        m = re.match(r"^names\s*:\s*(.*)$", line.strip())
        if not m:
            continue
        rest = m.group(1).strip()
        if rest.startswith("["):
            body = rest.strip("[]")
            return [x.strip().strip("'\"") for x in body.split(",") if x.strip()]
        names: dict[int, str] = {}
        seq: list[str] = []
        for nxt in lines[i + 1 :]:
            if nxt and not nxt[0].isspace() and not nxt.startswith("-"):
                break
            s = nxt.strip()
            if s.startswith("- "):
                seq.append(s[2:].strip().strip("'\""))
            elif ":" in s:
                k, v = s.split(":", 1)
                if k.strip().isdigit():
                    names[int(k.strip())] = v.strip().strip("'\"")
        return seq or [names[k] for k in sorted(names)]
    return []


def _top_class(classes: dict[str, int]) -> str:
    return sorted(classes.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]


def _yolo_items(images_dir: Path, labels_dir: Path, names: list[str], fabric: str, source: str):
    """Roboflow/Ultralytics YOLO: one <stem>.txt per image with `cls cx cy w h` boxes or
    `cls x1 y1 x2 y2 ...` polygons (normalised). An empty or missing label file = good."""
    items = []
    for p in sorted(x for x in images_dir.rglob("*") if is_image(x)):
        lab = labels_dir / p.relative_to(images_dir).with_suffix(".txt")
        polys: list[tuple[float, ...]] = []
        classes: dict[str, int] = {}
        if lab.is_file():
            for line in lab.read_text(errors="replace").splitlines():
                vals = line.split()
                if len(vals) < 5:
                    continue
                try:
                    k = int(float(vals[0]))
                    nums = [float(v) for v in vals[1:]]
                except ValueError:
                    continue
                name = names[k] if 0 <= k < len(names) else str(k)
                if lookup(source, name) == GOOD:
                    continue
                classes[name] = classes.get(name, 0) + 1
                if len(nums) == 4:
                    cx, cy, bw, bh = nums
                    x0, y0, x1, y1 = cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2
                    polys.append((x0, y0, x1, y0, x1, y1, x0, y1))
                elif len(nums) >= 6 and len(nums) % 2 == 0:
                    polys.append(tuple(nums))
        if classes:
            items.append(
                RawItem(str(p), "defect", fabric, _top_class(classes), (), None, tuple(polys))
            )
        else:
            items.append(RawItem(str(p), GOOD, fabric, GOOD))
    return items


def _coco_items(json_path: Path, fabric: str, source: str) -> list[RawItem]:
    """Roboflow COCO export: _annotations.coco.json beside the images. Polygons or boxes."""
    data = json.loads(json_path.read_text(errors="replace"))
    cats = {c["id"]: c.get("name", str(c["id"])) for c in data.get("categories", [])}
    anns: dict[int, list[dict]] = {}
    for a in data.get("annotations", []):
        anns.setdefault(a["image_id"], []).append(a)
    items = []
    for im in sorted(data.get("images", []), key=lambda x: x.get("file_name", "")):
        p = json_path.parent / im["file_name"]
        if not is_image(p):
            continue
        w, h = float(im.get("width") or 0), float(im.get("height") or 0)
        if not (w and h):
            w, h = (float(v) for v in image_size(str(p)))
        polys: list[tuple[float, ...]] = []
        classes: dict[str, int] = {}
        for a in anns.get(im["id"], []):
            name = cats.get(a.get("category_id"), "unknown")
            if lookup(source, name) == GOOD:
                continue
            classes[name] = classes.get(name, 0) + 1
            seg = a.get("segmentation")
            if isinstance(seg, list) and seg and isinstance(seg[0], list):
                for poly in seg:
                    if len(poly) >= 6:
                        polys.append(
                            tuple(v / (w if i % 2 == 0 else h) for i, v in enumerate(poly))
                        )
            elif a.get("bbox"):
                x, y, bw, bh = a["bbox"]
                x0, y0, x1, y1 = x / w, y / h, (x + bw) / w, (y + bh) / h
                polys.append((x0, y0, x1, y0, x1, y1, x0, y1))
        if classes:
            items.append(
                RawItem(str(p), "defect", fabric, _top_class(classes), (), None, tuple(polys))
            )
        else:
            items.append(RawItem(str(p), GOOD, fabric, GOOD))
    return items


def _class_from_ancestors(p: Path, root: Path, source: str) -> tuple[str, str] | None:
    """(label, source_class) from the nearest ancestor folder a label table knows.
    Unknown folder names: the immediate parent becomes an 'other' defect class (counted as a
    fallback by the builder); an image straight in a skipped folder is unlabelled (None)."""
    rel_parents = list(p.relative_to(root).parents)[:-1]  # nearest first, root excluded
    for d in rel_parents:
        name = d.name
        if name.lower() in _SKIP_DIRS:
            continue
        found = lookup(source, name)
        if found == GOOD:
            return GOOD, GOOD
        if found is not None:
            return "defect", name
    if rel_parents and rel_parents[0].name.lower() not in _SKIP_DIRS:
        return "defect", rel_parents[0].name
    return None


def _is_mvtec_dir(d: Path) -> bool:
    return (d / "train" / "good").is_dir() and (d / "test").is_dir()


def _excluded(rel: str, exclude: re.Pattern | None) -> bool:
    return exclude is not None and exclude.search(rel) is not None


def index_tree(
    root: Path,
    source: str,
    fabric_mode: str = "single",
    exclude: str | None = None,
    names: list[str] | None = None,
) -> list[RawItem]:
    """Index a folder tree whose exact layout is not fixed. Handled, in this order:
    - MVTec-like sub-folders (<x>/train/good + <x>/test/<cls> + ground_truth) -> fabric <x>;
    - Roboflow/Ultralytics YOLO (images/ beside labels_seg/ or labels/, names from a *.yaml);
    - Roboflow COCO (_annotations.coco.json beside the images);
    - class-named folders (Hole/, Defect-free/, ...) with optional masks (<stem>_mask.png, or a
      mask/masks/ground_truth folder holding <stem>.png).
    Long strips (aspect >= 4) are cut into square crops. Hidden folders and paths matching the
    `exclude` regex (relative posix path, case-insensitive) are skipped. fabric_mode: 'single'
    -> fabric 'all'; 'size' -> sub-dataset guessed from file name pattern and image size;
    'top' -> first folder under root. names: YOLO class names (overrides any *.yaml)."""
    rx = re.compile(exclude, re.IGNORECASE) if exclude else None
    handled: set[Path] = set()
    raw_items: list[RawItem] = []

    def visible(p: Path) -> bool:
        rel = p.relative_to(root)
        return not any(s.startswith(".") for s in rel.parts) and not _excluded(rel.as_posix(), rx)

    mvtec_dirs: list[Path] = []
    for d in walk_dirs(root, 8):
        if visible(d) and _is_mvtec_dir(d) and not any(m in d.parents for m in mvtec_dirs):
            mvtec_dirs.append(d)
    for d in mvtec_dirs:
        fab = "all" if d == root else slug(d.name)
        for it in index_mvtec_like(d.parent, [d.name]):
            raw_items.append(
                RawItem(it.path, it.label, fab, it.source_class, it.mask_paths, None, ())
            )
        handled |= {p for p in d.rglob("*") if p.is_file()}

    yaml_names: list[str] = list(names or [])
    for pattern in () if yaml_names else ("data.yaml", "*.yaml", "*.yml"):
        for y in sorted(root.rglob(pattern)):
            yaml_names = _parse_yaml_names(y) if visible(y) else []
            if yaml_names:
                break
        if yaml_names:
            break
    for images_dir in sorted(d for d in root.rglob("images") if d.is_dir() and visible(d)):
        if images_dir in handled or any(m in images_dir.parents for m in mvtec_dirs):
            continue
        labels_dir = next(
            (
                images_dir.parent / n
                for n in ("labels_seg", "labels")
                if (images_dir.parent / n).is_dir()
            ),
            None,
        )
        if labels_dir is None:
            continue
        fab = _fabric_top(images_dir, root, fabric_mode)
        found = [
            i
            for i in _yolo_items(images_dir, labels_dir, yaml_names, fab, source)
            if visible(Path(i.path))
        ]
        raw_items += found
        handled |= {Path(i.path) for i in found}
    for js in sorted(root.rglob("*.json")):
        if not visible(js) or (
            "coco" not in js.name.lower() and not js.name.startswith("_annotations")
        ):
            continue
        try:
            found = _coco_items(js, _fabric_top(js.parent, root, fabric_mode), source)
        except (OSError, ValueError, KeyError, TypeError):
            continue
        found = [i for i in found if Path(i.path) not in handled and visible(Path(i.path))]
        raw_items += found
        handled |= {Path(i.path) for i in found}

    files = sorted(p for p in root.rglob("*") if is_image(p) and p not in handled and visible(p))
    masks: dict[str, list[Path]] = {}
    plain: list[Path] = []
    for p in files:
        in_mask_dir = any(a.name.lower() in _MASK_DIRS for a in p.relative_to(root).parents)
        base = _mask_base(p)
        if base is not None or in_mask_dir:
            masks.setdefault(base or p.stem.lower(), []).append(p)
        else:
            plain.append(p)
    for p in plain:
        got = _class_from_ancestors(p, root, source)
        if got is None:
            continue
        label, cls = got
        mpaths: tuple[str, ...] = ()
        if label != GOOD:
            cands = masks.get(p.stem.lower(), [])
            same = [m for m in cands if m.parent.name.lower() == p.parent.name.lower()]
            beside = [m for m in cands if m.parent == p.parent]
            mpaths = tuple(str(m) for m in sorted(beside or same or cands))
        if label != GOOD and lookup(source, cls) in (None, OTHER) and mpaths:
            cls = _class_from_masks(mpaths, source) or cls
        raw_items.append(
            RawItem(str(p), label, _fabric_top(p.parent, root, fabric_mode), cls, mpaths)
        )
    return _finish_generic(raw_items, fabric_mode)


def _class_from_masks(mpaths: tuple[str, ...], source: str) -> str | None:
    """When an image's folder names no class but its masks sit in class-named folders, take the
    class of the mask with most defect pixels."""
    import numpy as np
    from PIL import Image

    best, best_n = None, 0
    for m in mpaths:
        name = Path(m).parent.name
        if lookup(source, name) in (None, GOOD, OTHER):
            continue
        n = int((np.asarray(Image.open(m).convert("L")) > 127).sum())
        if n > best_n:
            best, best_n = name, n
    return best


def _fabric_top(d: Path, root: Path, mode: str) -> str:
    if mode == "top":
        rel = d.relative_to(root).parts if d != root else ()
        return slug(rel[0]) if rel else "all"
    return "all"


# File-name patterns of the sub-datasets merged into compilations such as Mendeley 663j22s43c.
_SUBSOURCE_PATTERNS = (
    ("aitex", re.compile(r"^\d{4}_\d{3}_\d{2}$")),
    ("moratuwa", re.compile(r"^(\d{8}_\d{6}|line_\d{4}-\d{2}-\d{2})")),
    ("exp", re.compile(r"^exp\d+_num_\d+")),
)
MIN_GROUP = 8


def subsource(stem: str, w: int, h: int) -> str:
    for name, rx in _SUBSOURCE_PATTERNS:
        if rx.search(stem.lower()):
            return name
    return f"s{max(w, h)}x{min(w, h)}"


def _finish_generic(items: list[RawItem], fabric_mode: str) -> list[RawItem]:
    sizes: list[tuple[int, int]] = []
    for it in items:
        try:
            sizes.append((0, 0) if it.crop_box is not None else image_size(it.path))
        except OSError:
            sizes.append((0, 0))
    fabs = [it.fabric for it in items]
    if fabric_mode == "size":
        groups = [
            subsource(Path(it.path).stem, w, h) for it, (w, h) in zip(items, sizes, strict=True)
        ]
        counts: dict[str, int] = {}
        for g in groups:
            counts[g] = counts.get(g, 0) + 1
        fabs = ["misc" if counts[g] < MIN_GROUP else g for g in groups]
    out: list[RawItem] = []
    for it, (w, h), fab in zip(items, sizes, fabs, strict=True):
        if it.crop_box is None and w and strip_windows(w, h) and not it.polygons:
            crops, _ = tile_strip(it.path, it.label, fab, it.source_class, it.mask_paths, (w, h))
            out += crops
        else:
            out.append(
                RawItem(
                    it.path, it.label, fab, it.source_class, it.mask_paths, it.crop_box, it.polygons
                )
            )
    return out


def find_named(source_id: str, pattern: str, max_depth: int = 3) -> Callable[[Path], Path | None]:
    """RAW/<source_id>/ if it has content, else the first folder (depth <= max_depth) whose name
    matches pattern."""
    rx = re.compile(pattern, re.IGNORECASE)

    def find(raw: Path) -> Path | None:
        own = raw / source_id
        if own.is_dir() and any(p for p in own.iterdir() if not p.name.startswith(".")):
            return own
        for d in walk_dirs(raw, max_depth):
            if d != raw and rx.search(d.name):
                return d
        return None

    return find


def tree_indexer(source: str, fabric_mode: str = "single", exclude: str | None = None):
    def index(root: Path) -> list[RawItem]:
        return index_tree(root, source, fabric_mode, exclude)

    index.__name__ = f"index_{source}"
    return index


index_fabrid = tree_indexer("fabrid")
index_663j = tree_indexer("mendeley_663j", "size")


def index_raw_fabrid(root: Path) -> list[RawItem]:
    """RAW-FABRID: images/<name>.png (1792x1024 grey) with masks/<name>.png for defective ones.
    The MVTec/ folder holds 256 px patches cut from the same images and is ignored on purpose
    (using both would leak patches of test images into train)."""
    img_dir = next((d for d in walk_dirs(root, 3) if d.name.lower() == "images"), None)
    if img_dir is None:
        return []
    mask_dir = img_dir.parent / "masks"
    items: list[RawItem] = []
    for p in sorted(x for x in img_dir.rglob("*") if is_image(x)):
        m = mask_dir / p.relative_to(img_dir)
        if not m.is_file():
            m = m.with_suffix(".png")
        if m.is_file():
            items.append(RawItem(str(p), "defect", "all", "defect", (str(m),)))
        else:
            items.append(RawItem(str(p), GOOD, "all", GOOD))
    return items


def find_raw_fabrid(raw: Path) -> Path | None:
    def ok(d: Path) -> bool:
        return (
            (d / "images").is_dir()
            and (d / "masks").is_dir()
            and ((d / "MVTec").is_dir() or "raw" in d.name.lower() or d.parent.name == "raw_fabrid")
        )

    own = raw / "raw_fabrid"
    for top in (own, raw):
        for d in walk_dirs(top, 4):
            if ok(d):
                return d
    return None


def find_itd(raw: Path) -> Path | None:
    rx = re.compile(r"^type\d+cam\d+$", re.IGNORECASE)
    return find_dir(
        raw,
        "itd",
        lambda d: any(rx.match(c.name) and _is_mvtec_dir(c) for c in d.iterdir() if c.is_dir()),
    )


def index_itd(root: Path) -> list[RawItem]:
    rx = re.compile(r"^type\d+cam\d+$", re.IGNORECASE)
    return index_mvtec_like(root, [d.name for d in sorted(root.iterdir()) if rx.match(d.name)])


# ----------------------------------------------------------------------------- caps


def sha_key(*parts) -> str:
    return hashlib.sha1(":".join(str(p) for p in parts).encode("utf-8")).hexdigest()


def round_robin_pick(items: list, n: int, group: Callable, key: Callable) -> list:
    """Up to n items, taken round-robin over groups (sorted by name), each group in key order.
    Deterministic; keeps the input order of the chosen items."""
    if n is None or n < 0 or len(items) <= n:
        return list(items)
    groups: dict = {}
    for i, it in enumerate(items):
        groups.setdefault(group(it), []).append((key(it), i))
    for g in groups.values():
        g.sort()
    names = sorted(groups)
    chosen: list[int] = []
    depth = 0
    while len(chosen) < n:
        added = False
        for g in names:
            if depth < len(groups[g]) and len(chosen) < n:
                chosen.append(groups[g][depth][1])
                added = True
        if not added:
            break
        depth += 1
    return [items[i] for i in sorted(chosen)]


def cap_per_group(items: list[RawItem], cap: int, salt: str = "") -> list[RawItem]:
    """At most cap items per fabric, picked by sha1 of the original path (deterministic)."""
    by: dict[str, list[RawItem]] = {}
    for it in items:
        by.setdefault(it.fabric, []).append(it)
    keep: set[str] = set()
    for group in by.values():
        group = sorted(group, key=lambda it: sha_key(salt, it.orig))
        keep |= {it.orig for it in group[:cap]}
    return [it for it in items if it.orig in keep]


# ----------------------------------------------------------------------------- good-only trees

FIBRES = (
    r"abaca|hessian|jute|burlap|silk|linen|cotton|wool|hemp|bamboo|ramie|sisal|denim|"
    r"polyester|viscose|rayon|nylon|polyamide|acrylic|satin|chiffon|velvet|fleece"
)
_FOCAL = {"near", "mid", "middle", "medium", "far", "close", "closeup", "focal"}


def _classes_csv(folder: Path, cache: dict) -> dict[str, str]:
    """Roboflow classification export: <split>/_classes.csv with filename + one-hot columns."""
    if folder in cache:
        return cache[folder]
    out: dict[str, str] = {}
    f = folder / "_classes.csv"
    if f.is_file():
        import csv

        with f.open(newline="", errors="replace") as fh:
            rows = list(csv.reader(fh))
        if rows:
            head = [h.strip() for h in rows[0]]
            for r in rows[1:]:
                if not r:
                    continue
                for name, v in zip(head[1:], r[1:], strict=False):
                    if v.strip() in ("1", "1.0"):
                        out[r[0].strip()] = name
                        break
    cache[folder] = out
    return out


def _good_fabric(p: Path, root: Path, mode: str, kw: re.Pattern | None, cache: dict) -> str:
    rel = p.relative_to(root)
    ancestors = [a.name for a in rel.parents][:-1]  # nearest first, root excluded
    if mode == "first":
        return slug(rel.parts[0]) if len(rel.parts) > 1 else "all"
    if mode == "single":
        return "all"
    cls = _classes_csv(p.parent, cache).get(p.name)
    if cls:
        return slug(cls)
    if kw is not None:
        for name in [*ancestors, p.stem]:
            m = kw.search(name)
            if m:
                return slug(m.group(0))
    for name in ancestors:
        low = name.lower()
        if low in _SKIP_DIRS or low in _FOCAL or low.isdigit():
            continue
        return slug(name)
    return "all"


def index_good_tree(
    root: Path,
    fabric_mode: str = "nearest",
    exclude: str | None = None,
    keywords: str | None = None,
    cap_per_fabric: int | None = None,
) -> list[RawItem]:
    """Every image under root is a clean (good) fabric photo; mask-like files are skipped.
    fabric_mode: 'first' (first folder under root, e.g. a sample id), 'nearest' (Roboflow
    _classes.csv class, else the nearest folder - or file stem - matching `keywords`, else the
    nearest folder that is not a split/focal/number folder) or 'single'."""
    rx = re.compile(exclude, re.IGNORECASE) if exclude else None
    kw = re.compile(keywords, re.IGNORECASE) if keywords else None
    cache: dict = {}
    items: list[RawItem] = []
    for p in sorted(root.rglob("*")):
        if not is_image(p):
            continue
        rel = p.relative_to(root)
        if any(s.startswith(".") for s in rel.parts) or _excluded(rel.as_posix(), rx):
            continue
        if _mask_base(p) is not None or any(a.name.lower() in _MASK_DIRS for a in rel.parents):
            continue
        items.append(RawItem(str(p), GOOD, _good_fabric(p, root, fabric_mode, kw, cache), GOOD))
    if cap_per_fabric:
        items = cap_per_group(items, cap_per_fabric, "per_fabric")
    return items


ANNOTATED_PER_SAMPLE = 40


def _is_annotated_root(d: Path) -> bool:
    try:
        kids = [c for c in d.iterdir() if c.is_dir()]
    except OSError:
        return False
    return sum(1 for c in kids if (c / f"{c.name}.txt").is_file()) >= 2


def find_annotated_textile(raw: Path) -> Path | None:
    """FabricsCompositionDataset/FabricsCompositionDataset/<sample>/<sample>.txt + photos."""
    found = find_dir(raw, "annotated_textile_fabric", _is_annotated_root)
    if found is not None:
        return found

    def by_name(d: Path) -> bool:
        return d.name.lower() == "fabricscompositiondataset" and not any(
            c.name.lower() == "fabricscompositiondataset" for c in d.iterdir() if c.is_dir()
        )

    return find_dir(raw, "annotated_textile_fabric", by_name)


def index_annotated_textile(root: Path) -> list[RawItem]:
    """One category per fabric sample (<sample>/{1,2,...}/<timestamp>.jpg), at most
    ANNOTATED_PER_SAMPLE photos each, chosen by sha1 of the path."""
    return index_good_tree(root, "first", cap_per_fabric=ANNOTATED_PER_SAMPLE)


def index_cottonfabricimagebd(root: Path) -> list[RawItem]:
    """Original/<NNcotton>/*.jpg; the Augmented/ copies are skipped."""
    return index_good_tree(root, "nearest", exclude=r"(^|/)augment")


def index_textileclass7(root: Path) -> list[RawItem]:
    """Roboflow classification export: {train,valid,test}/<material>/*.jpg or _classes.csv."""
    return index_good_tree(root, "nearest", exclude=r"(^|/)augment")


def index_biodegradable(root: Path) -> list[RawItem]:
    """Layout unverified: the fabric is the nearest folder (or file stem) naming a fibre, else
    the nearest folder that is not a split or focal-distance folder."""
    return index_good_tree(root, "nearest", keywords=FIBRES)


# ----------------------------------------------------------------------------- extra defect sets


def find_msminhas(raw: Path) -> Path | None:
    def ok(d: Path) -> bool:
        imgs, masks = _child(d, "Images"), _child(d, "Masks")
        return (
            imgs is not None
            and masks is not None
            and any(p.stem.lower().startswith("fabric") for p in _images(imgs))
        )

    return find_dir(raw, "msminhas_fabricdefect", ok)


def index_msminhas(root: Path) -> list[RawItem]:
    """FabricDataset/Images/Fabric<N>.jpg (512x512) + Masks/Fabric<N>.png (RGBA, white box
    over the defect). Every image is a defect; masks are coarse boxes."""
    imgs = _child(root, "Images")
    masks = _child(root, "Masks")
    items: list[RawItem] = []
    for p in _images(imgs) if imgs is not None else []:
        m = (masks / f"{p.stem}.png") if masks is not None else None
        mp = (str(m),) if m is not None and m.is_file() else ()
        items.append(RawItem(str(p), "defect", "all", "defect", mp))
    return items


def find_mvtec_ad2_fabric(raw: Path) -> Path | None:
    def ok(d: Path) -> bool:
        return (
            d.name.lower() == "fabric"
            and (d / "train").is_dir()
            and (_child(d, "test_public") is not None or (d / "test").is_dir())
        )

    for d in walk_dirs(raw / "mvtec_ad2_fabric"):
        if ok(d):
            return d
    for d in walk_dirs(raw, 4):
        if ok(d) and re.search(r"mvtec.*2", d.parent.name, re.IGNORECASE):
            return d
    return None


def index_mvtec_ad2_fabric(root: Path) -> list[RawItem]:
    """MVTec AD 2: fabric/{train/good, validation/good, test_public/{good, bad,
    ground_truth/bad/<stem>_mask.png}}; test_private* hold no labels and are skipped. Falls back
    to the generic walk when that layout is not found."""
    items: list[RawItem] = []
    for sub in ("train", "validation", "test_public"):
        d = _child(root, sub)
        good = _child(d, "good") if d is not None else None
        items += [RawItem(str(p), GOOD, "fabric", GOOD) for p in _images(good)] if good else []
    pub = _child(root, "test_public")
    if pub is not None:
        gt = _child(pub, "ground_truth") or pub / "ground_truth"
        for d in sorted(x for x in pub.iterdir() if x.is_dir()):
            if d.name.lower() in ("good", "ground_truth"):
                continue
            g = _child(gt, d.name) or gt / d.name
            for p in _images(d):
                items.append(RawItem(str(p), "defect", "fabric", d.name, _mask_beside(g, p.stem)))
    if items:
        return items
    return index_tree(root, "mvtec_ad2_fabric", exclude=r"(^|/)test_private")


def index_vina(root: Path) -> list[RawItem]:
    """Vina-Embroidery (layout from the dataset page, not seen): YOLO polygons under
    yolo_annotations/, English class names in classes_en.txt; splits/ only lists files."""
    names: list[str] = []
    for f in sorted(root.rglob("classes_en.txt")):
        for line in f.read_text(errors="replace").splitlines():
            name = re.sub(r"^\s*\d+\s*[:,.\-)]?\s*", "", line).strip()
            if name:
                names.append(name)
        if names:
            break
    return index_tree(root, "vina_embroidery", exclude=r"(^|/)splits/", names=names or None)


UBU_PER_FABRIC = 600


def index_ubu(root: Path) -> list[RawItem]:
    """<Fabric>/patches/{cases,controls}/*.png (365x365 grey); originals/ carry no labels and
    are skipped. At most UBU_PER_FABRIC cases and controls per fabric (sha1 of the path)."""
    items: list[RawItem] = []
    for d in walk_dirs(root, 4):
        patches = _child(d, "patches")
        if patches is None or not patches.is_dir():
            continue
        fab = slug(d.name)
        for sub in sorted(x for x in patches.iterdir() if x.is_dir()):
            low = sub.name.lower()
            if low.startswith("case"):
                label, cls = "defect", "case"
            elif low.startswith("control"):
                label, cls = GOOD, GOOD
            else:
                continue
            group = [
                RawItem(str(p), label, fab, cls) for p in sorted(sub.rglob("*")) if is_image(p)
            ]
            items += cap_per_group(group, UBU_PER_FABRIC, f"ubu_{low}")
    if items:
        return items
    return index_tree(root, "ubu_batavia_sarga", "top", exclude=r"(^|/)originals?/")


# ----------------------------------------------------------------------------- factory folder


def find_factory(raw: Path) -> Path | None:
    d = raw / "factory"
    return d if d.is_dir() else None


def index_factory(root: Path) -> list[RawItem]:
    """RAW/factory/<fabric>/good/*.jpg and RAW/factory/<fabric>/<defect_class>/*.jpg, with an
    optional <stem>_mask.png beside a defect image."""
    items: list[RawItem] = []
    for fab in sorted(d for d in root.iterdir() if d.is_dir() and not d.name.startswith(".")):
        for cls_dir in sorted(d for d in fab.iterdir() if d.is_dir()):
            for p in _images(cls_dir):
                if p.stem.lower().endswith("_mask"):
                    continue
                if lookup("factory", cls_dir.name) == GOOD:
                    items.append(RawItem(str(p), GOOD, slug(fab.name), GOOD))
                    continue
                m = cls_dir / f"{p.stem}_mask.png"
                masks = (str(m),) if m.is_file() else ()
                items.append(RawItem(str(p), "defect", slug(fab.name), cls_dir.name, masks))
    return items


# ----------------------------------------------------------------------------- download


class DownloadError(RuntimeError):
    pass


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class TooLarge(DownloadError):
    """The file is bigger than the download size limit (smoke runs)."""


def _copy_limited(r, f, url: str, max_bytes: int | None) -> None:
    length = r.headers.get("Content-Length") if getattr(r, "headers", None) else None
    if max_bytes is not None and length and str(length).isdigit() and int(length) > max_bytes:
        raise TooLarge(
            f"{url}: {int(length) / 1e6:.0f} MB is over the {max_bytes / 1e6:.0f} MB limit"
        )
    done = 0
    while True:
        chunk = r.read(1 << 20)
        if not chunk:
            return
        done += len(chunk)
        if max_bytes is not None and done > max_bytes:
            raise TooLarge(f"{url}: more than the {max_bytes / 1e6:.0f} MB limit")
        f.write(chunk)


#: Set to 1 to keep a download whose sha256 no longer matches its pin when it is still a valid zip
#: (a repository re-packed the same dataset). The daily retrain sets it: on 20 Dec four Mendeley
#: files stopped matching and their 3,000+ photos dropped out of the run.
ACCEPT_CHANGED_ENV = "TEXPILOT_ACCEPT_CHANGED_DOWNLOADS"


EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
#: A payload this small that fails its hash is an error body, not the file: retried, and its
#: text goes into the error so the log shows what the server said.
SMALL_ERROR_BYTES = 4096
#: Share of a Mendeley listing that may fail to download before the whole source is skipped;
#: below it the failed files (and every file sharing their name stem) are left out.
MAX_FAILED_SHARE = 0.02


def error_body(path: Path, limit: int = 200) -> str:
    """The first ``limit`` printable characters of a short payload, on one line."""
    text = path.read_bytes()[: limit * 4].decode("utf-8", "replace")
    text = "".join(c if c.isprintable() else " " for c in text)
    return " ".join(text.split())[:limit]


def payload_kind(path: Path) -> str:
    """'zip', 'html' (an error or sign-in page served in place of the file) or 'other'."""
    with path.open("rb") as f:
        head = f.read(512).lstrip().lower()
    if head.startswith(b"<!doctype html") or head.startswith(b"<html") or b"<html" in head:
        return "html"
    if head.startswith(b"pk") and zipfile.is_zipfile(path):
        return "zip"
    return "other"


def fetch(
    url: str,
    dest: Path,
    sha256: str | None = None,
    timeout: float = 120.0,
    max_bytes: int | None = None,
    retry_wait: float = 30.0,
) -> Path:
    """Download url (http(s) or file://) to dest atomically; verify sha256 when given.
    An existing dest with the right hash (or any existing dest when no hash) is kept.
    max_bytes: refuse (TooLarge) a file bigger than this, from Content-Length or while reading.
    A page served in place of the file (HTML) is retried after a pause; a hash mismatch names
    the size and kind of what arrived, and a still-valid zip is kept when ACCEPT_CHANGED_ENV
    is 1."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.is_file() and (sha256 is None or sha256_file(dest) == sha256):
        return dest
    if sha256 == EMPTY_SHA256:  # an empty file (a YOLO label of a clean photo): nothing to fetch
        dest.write_bytes(b"")
        return dest
    tmp = dest.with_name(dest.name + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "dataset-builder/1.0"})
    last: Exception | None = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r, tmp.open("wb") as f:
                _copy_limited(r, f, url, max_bytes)
        except TooLarge:
            tmp.unlink(missing_ok=True)
            raise
        except OSError as e:  # URLError and timeouts are OSErrors
            last = e
            tmp.unlink(missing_ok=True)
            if url.startswith("file:"):
                break
            continue
        last = None
        if sha256 is None:
            break
        got = sha256_file(tmp)
        if got == sha256:
            break
        kind, size = payload_kind(tmp), tmp.stat().st_size
        if kind == "zip" and os.environ.get(ACCEPT_CHANGED_ENV) == "1":
            print(
                f"WARNING: {url} no longer matches its pinned sha256 ({sha256[:12]}...); kept "
                f"as a valid zip of {size} bytes, sha256 {got}",
                flush=True,
            )
            break
        body = error_body(tmp) if size <= SMALL_ERROR_BYTES else ""
        tmp.unlink(missing_ok=True)
        last = DownloadError(
            f"sha256 mismatch for {url}: expected {sha256}, got {got} ({size} bytes, {kind})"
            + (f": {body}" if body else "")
        )
        # a page or a short error body served in place of the file (a rate limit, an expired
        # link: 395 bytes for three Mendeley sources on 26 Dec): wait and retry
        transient = kind == "html" or size <= SMALL_ERROR_BYTES
        if not transient or url.startswith("file:") or attempt == 2:
            raise last
        time.sleep(retry_wait * (attempt + 1))
    if last is not None:
        if isinstance(last, DownloadError):
            raise last
        raise DownloadError(f"download failed: {url}: {last}") from last
    os.replace(tmp, dest)
    return dest


def _safe_target(base: Path, name: str) -> Path:
    target = (base / name).resolve()
    root = base.resolve()
    if target != root and not str(target).startswith(str(root) + os.sep):
        raise DownloadError(f"archive member escapes the target folder: {name}")
    return target


ARCHIVE_SUFFIXES = (".zip", ".rar", ".tar", ".tgz", ".tar.gz", ".tar.bz2", ".tar.xz", ".7z")


def is_archive(p: Path) -> bool:
    return p.is_file() and p.name.lower().endswith(ARCHIVE_SUFFIXES)


def _archive_stem(p: Path) -> str:
    name = p.name
    for suf in sorted(ARCHIVE_SUFFIXES, key=len, reverse=True):
        if name.lower().endswith(suf):
            return name[: -len(suf)]
    return p.stem


def extract(archive: Path, dest: Path) -> None:
    """Extract zip / tar(.gz/.bz2/.xz) / rar / 7z into dest; members may not escape dest."""
    dest.mkdir(parents=True, exist_ok=True)
    name = archive.name.lower()
    if zipfile.is_zipfile(archive):
        with zipfile.ZipFile(archive) as z:
            for m in z.infolist():
                _safe_target(dest, m.filename)
            z.extractall(dest)
        return
    if tarfile.is_tarfile(archive):
        with tarfile.open(archive) as t:
            members = []
            for m in t.getmembers():
                if m.issym() or m.islnk() or m.isdev():
                    continue
                _safe_target(dest, m.name)
                members.append(m)
            t.extractall(dest, members=members)  # noqa: S202 - members checked above
        return
    if name.endswith((".rar", ".7z")):
        for tool, args in (
            ("unrar", ["x", "-o+", "-idq", str(archive), str(dest) + os.sep]),
            ("unar", ["-q", "-f", "-o", str(dest), str(archive)]),
            ("7z", ["x", "-y", f"-o{dest}", str(archive)]),
            ("bsdtar", ["-xf", str(archive), "-C", str(dest)]),
        ):
            if shutil.which(tool):
                subprocess.run([tool, *args], check=True)
                _check_tree(dest)
                return
        raise DownloadError(
            f"{archive.name} needs an external extractor and none was found. Install one of "
            "unrar / unar / p7zip (7z) / libarchive (bsdtar), e.g. `apt-get install -y unar` "
            f"(Kaggle: `!apt-get install -y unar`), or extract it by hand into {dest}"
        )
    raise DownloadError(f"unknown archive type: {archive}")


def _check_tree(dest: Path) -> None:
    root = dest.resolve()
    for p in dest.rglob("*"):
        if p.is_symlink() and not str(p.resolve()).startswith(str(root) + os.sep):
            p.unlink()


def extract_all(dest: Path, keep_archives: bool = False, depth: int = 3) -> int:
    """Extract every archive under dest into a sibling folder named after it (repeat for
    archives inside archives). Returns how many were extracted."""
    done = 0
    for _ in range(depth):
        found = [p for p in sorted(dest.rglob("*")) if is_archive(p)]
        if not found:
            break
        for p in found:
            extract(p, p.parent / _archive_stem(p))
            done += 1
            if not keep_archives:
                p.unlink()
            else:
                p.rename(p.with_name(p.name + ".done"))
    return done


MENDELEY_API = "https://data.mendeley.com/public-api/datasets"


def _get_json(url: str, timeout: float = 60.0):
    req = urllib.request.Request(
        url, headers={"User-Agent": "dataset-builder/1.0", "Accept": "application/json"}
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except (OSError, ValueError) as e:
        raise DownloadError(f"Mendeley API request failed: {url}: {e}") from e


def mendeley_listing(
    dataset: str,
    version: int,
    folders: tuple[str, ...] = (),
    get_json=_get_json,
    skip: str | None = None,
) -> list[tuple[str, str, str | None]]:
    """(relative path, download url, sha256) of every file of a Mendeley Data version, walking
    /folders/<version> and /files?folder_id=<id>&version=<version> (root files too).
    folders: keep only files whose path starts with one of these folder paths; skip: regex on
    folder paths (case-insensitive) whose files are left out."""
    return [
        (e["path"], e["url"], e["sha256"])
        for e in mendeley_entries(dataset, version, folders, get_json, skip)
    ]


def mendeley_entries(
    dataset: str,
    version: int,
    folders: tuple[str, ...] = (),
    get_json=_get_json,
    skip: str | None = None,
) -> list[dict]:
    """mendeley_listing as dicts {path, url, sha256, size} (size None when not listed)."""
    rx = re.compile(skip, re.IGNORECASE) if skip else None
    base = f"{MENDELEY_API}/{dataset}"
    tree = get_json(f"{base}/folders/{version}") or []
    by_id = {f["id"]: f for f in tree}

    def path_of(fid: str) -> str:
        parts: list[str] = []
        seen: set[str] = set()
        while fid in by_id and fid not in seen:
            seen.add(fid)
            parts.append(str(by_id[fid].get("name", fid)).replace("/", "_"))
            fid = by_id[fid].get("parent_id") or ""
        return "/".join(reversed(parts))

    out: list[dict] = []
    for fid in ["root", *sorted(by_id)]:
        prefix = "" if fid == "root" else path_of(fid)
        if folders and not any(
            prefix == f or prefix.startswith(f + "/") or f.startswith(prefix + "/") for f in folders
        ):
            continue
        if rx is not None and prefix and rx.search(prefix):
            continue
        for e in get_json(f"{base}/files?folder_id={fid}&version={version}") or []:
            rel = f"{prefix}/{e['filename']}" if prefix else e["filename"]
            if folders and not any(rel.startswith(f + "/") for f in folders):
                continue
            cd = e.get("content_details") or {}
            url = cd.get("download_url")
            size = e.get("size", cd.get("size"))
            if url:
                out.append(
                    {
                        "path": rel,
                        "url": url,
                        "sha256": cd.get("sha256_hash"),
                        "size": int(size) if str(size).isdigit() else None,
                    }
                )
    return sorted(out, key=lambda e: e["path"])


def limit_files(entries: list[dict], max_images: int) -> list[dict]:
    """Smoke subset of a file listing: max_images images, round-robin over folders (path
    order inside each), plus the label .txt files of the kept images and every other
    non-image file (yaml, json, csv, archives are kept; the size limit decides on archives)."""
    imgs = [e for e in entries if Path(e["path"]).suffix.lower() in IMAGE_SUFFIXES]
    picked = round_robin_pick(
        imgs, max_images, group=lambda e: str(Path(e["path"]).parent), key=lambda e: e["path"]
    )
    stems = {Path(e["path"]).stem for e in picked}
    keep = {e["path"] for e in picked}
    for e in entries:
        suf = Path(e["path"]).suffix.lower()
        if suf in IMAGE_SUFFIXES:
            continue
        if suf == ".txt" and Path(e["path"]).stem not in stems and "/labels" in e["path"].lower():
            continue
        keep.add(e["path"])
    return [e for e in entries if e["path"] in keep]


def download_mendeley(
    dataset: str,
    version: int,
    dest: Path,
    folders: tuple[str, ...] = (),
    workers: int = 8,
    log: Callable[[str], None] = print,
    get_json=_get_json,
    skip: str | None = None,
    max_bytes: int | None = None,
    max_images: int | None = None,
    retry_wait: float = 5.0,
) -> int:
    """Fetch every listed file into dest. max_bytes skips (with a log line) files bigger than
    that; max_images keeps a smoke subset (limit_files). Returns how many files were fetched;
    raises when nothing could be fetched."""
    from concurrent.futures import ThreadPoolExecutor

    files = mendeley_entries(dataset, version, folders, get_json, skip)
    log(f"[download] mendeley {dataset} v{version}: {len(files)} files")
    if not files:
        raise DownloadError(f"Mendeley {dataset} v{version}: no files listed")
    if max_images is not None and max_images > 0:
        files = limit_files(files, max_images)
        log(f"[download] mendeley {dataset}: limited to {len(files)} files")
    if max_bytes is not None:
        big = [e for e in files if e["size"] is not None and e["size"] > max_bytes]
        for e in big:
            log(f"[download] skip {e['path']}: {e['size'] / 1e6:.0f} MB over the size limit")
        files = [e for e in files if not (e["size"] is not None and e["size"] > max_bytes)]
        if not files:
            raise TooLarge(f"Mendeley {dataset} v{version}: every file is over the size limit")

    failed: list[tuple[str, str]] = []
    allowed = int(MAX_FAILED_SHARE * len(files))

    def one(e: dict) -> bool:
        if len(failed) > allowed:  # the source is lost anyway: don't wait on the rest
            return False
        try:
            fetch(
                e["url"],
                _safe_target(dest, e["path"]),
                e["sha256"],
                max_bytes=max_bytes,
                retry_wait=retry_wait,
            )
        except TooLarge as exc:
            log(f"[download] skip: {exc}")
            return False
        except DownloadError as exc:  # one bad file of thousands must not cost the source
            failed.append((e["path"], str(exc)))
            return False
        return True

    done = 0
    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        for i, ok in enumerate(pool.map(one, files), 1):
            done += int(ok)
            if i % 500 == 0:
                log(f"  {i}/{len(files)}")
    if failed:
        log(f"[download] mendeley {dataset}: {len(failed)} of {len(files)} files failed; first:")
        for path, why in sorted(failed)[:3]:
            log(f"  {path}: {why}")
        if len(failed) > allowed:
            raise DownloadError(
                f"Mendeley {dataset} v{version}: {len(failed)} of {len(files)} files failed, "
                f"e.g. {sorted(failed)[0][1]}"
            )
        # a photo without its label (or the reverse) would be indexed wrongly: drop the pair
        stems = {Path(p).stem for p, _ in failed}
        dropped = [f for f in dest.rglob("*") if f.is_file() and f.stem in stems]
        for f in dropped:
            f.unlink()
        done -= len(dropped)
        log(f"[download] mendeley {dataset}: left out {len(dropped)} files sharing their names")
    if done <= 0:
        raise TooLarge(f"Mendeley {dataset} v{version}: every file is over the size limit")
    return done


def download_source(
    src: Source,
    raw: Path,
    log: Callable[[str], None] = print,
    max_bytes: int | None = None,
    max_images: int | None = None,
) -> Path:
    """Fill RAW/<id>/ for one source: Mendeley API walk, direct http(s) archives, or the Kaggle
    CLI. On a Kaggle notebook it is simpler to attach the Kaggle datasets (Add data) and pass
    --raw /kaggle/input; downloads then fill only what is not attached.
    Smoke runs pass max_bytes (skip any file or archive bigger than that: TooLarge when nothing
    is left) and max_images (Mendeley subset); such a partial download is marked
    .download_partial, not complete, so a later full run fetches the rest."""
    dest = raw / src.id
    if (dest / COMPLETE_MARKER).is_file():
        log(f"[download] {src.id}: already present in {dest}")
        return dest
    limited = max_bytes is not None or (max_images is not None and max_images > 0)
    dest.mkdir(parents=True, exist_ok=True)
    errors: list[str] = []
    too_large: list[str] = []
    ok = False
    if src.mendeley is not None:
        try:
            download_mendeley(
                src.mendeley[0],
                src.mendeley[1],
                dest,
                src.mendeley_folders,
                log=log,
                skip=src.mendeley_skip,
                max_bytes=max_bytes,
                max_images=max_images,
            )
            ok = True
        except TooLarge as e:
            too_large.append(str(e))
        except DownloadError as e:
            errors.append(str(e))
    if not ok and src.downloads:
        got = 0
        try:
            for d in src.downloads:
                log(f"[download] {src.id}: {d.url}")
                try:
                    fetch(d.url, dest / d.filename, d.sha256, max_bytes=max_bytes)
                    got += 1
                except TooLarge as e:
                    log(f"[download] {src.id}: skipped, {e}")
                    too_large.append(str(e))
            ok = got > 0
        except DownloadError as e:
            errors.append(str(e))
    if not ok and too_large and not errors:
        raise TooLarge(f"{src.id}: " + "; ".join(too_large))
    if not ok and src.kaggle_slug:
        cli = shutil.which("kaggle")
        if cli is None:
            errors.append(
                f"{src.id}: needs the Kaggle dataset {src.kaggle_slug}. Either attach it to the "
                "notebook (Add data -> search the slug) and run with --raw /kaggle/input, or "
                "`pip install kaggle`, put kaggle.json in ~/.kaggle/ and rerun with --download."
            )
        else:
            log(f"[download] {src.id}: kaggle datasets download {src.kaggle_slug}")
            r = subprocess.run(
                [cli, "datasets", "download", "-d", src.kaggle_slug, "-p", str(dest), "--unzip"]
            )
            ok = r.returncode == 0
            if not ok:
                errors.append(f"{src.id}: kaggle CLI failed with exit code {r.returncode}")
    if not ok:
        if not errors:
            errors.append(f"{src.id}: no download available; put files in {dest} ({src.layout})")
        raise DownloadError("; ".join(errors))
    n = extract_all(dest)
    if n:
        log(f"[download] {src.id}: extracted {n} archive(s)")
    if limited or too_large:
        (dest / PARTIAL_MARKER).write_text("smoke subset or size-limited download\n")
    else:
        (dest / COMPLETE_MARKER).write_text("ok\n")
        (dest / PARTIAL_MARKER).unlink(missing_ok=True)
    return dest


# ----------------------------------------------------------------------------- registry

_CC_BY = "https://creativecommons.org/licenses/by/4.0/"
MSMINHAS_COMMIT = "4407a2986c3669e7b68bff1c84daab0a637e1931"
_MENDELEY_FILE = "https://data.mendeley.com/public-files/datasets/{}/files/{}/file_downloaded"
_VERIFIED_MENDELEY = (
    "Mendeley public API (folders/<version> + files?folder_id=) listed by the research worker; "
    "file GETs not testable from the build container"
)

REGISTRY: dict[str, Source] = {}


def register(src: Source) -> Source:
    if src.id in REGISTRY:
        raise ValueError(f"duplicate source id {src.id}")
    if slug(src.id) != src.id or "__" in src.id:
        raise ValueError(f"source id must be [a-z0-9_] without '__': {src.id}")
    REGISTRY[src.id] = src
    return src


register(
    Source(
        id="factory",
        name="TexPilot factory phone photos",
        licence="TexPilot team (own photos)",
        licence_url="",
        academic_ok=True,
        commercial_ok=True,
        citation="TexPilot FYP team, own phone captures.",
        homepage="",
        priority=100,
        find_root=find_factory,
        index=index_factory,
        layout="RAW/factory/<fabric>/good/*.jpg, RAW/factory/<fabric>/<defect_class>/*.jpg "
        "(+ optional <stem>_mask.png beside a defect image)",
        verified="own format",
    )
)
register(
    Source(
        id="wfdd",
        name="WFDD (Woven Fabric Defect Detection)",
        licence="MIT",
        licence_url="https://github.com/cqylunlun/GLASS/blob/main/LICENSE",
        academic_ok=True,
        commercial_ok=True,
        citation="Chen Q., Luo H., Lv C., Zhang Z. A Unified Anomaly Synthesis Strategy with "
        "Gradient Ascent for Industrial Anomaly Detection and Localization. ECCV 2024.",
        homepage="https://github.com/cqylunlun/GLASS",
        priority=90,
        find_root=find_wfdd,
        index=index_wfdd,
        kaggle_slug="hodinhtrieu/the-woven-fabric-defect-detection-wfdd",
        layout="WFDD/<fabric>/{train/good,test/good,test/<cls>,ground_truth/<cls>/<stem>_mask.png}"
        " for fabric in grey_cloth, grid_cloth, pink_flower, yellow_cloth",
        verified="GLASS README + shell/run-wfdd.sh + datasets/mvtec.py (the MVTec reader is used "
        "for WFDD); grey_cloth test folders (contaminated, flecked, line, string) from the "
        "team's frozen WFDD split and the Kaggle file list",
        notes="pink_flower comes from the Tianchi Cloth Flaw Dataset.",
    )
)
register(
    Source(
        id="mvtec",
        name="MVTec AD (carpet, grid)",
        licence="CC BY-NC-SA 4.0",
        licence_url="https://creativecommons.org/licenses/by-nc-sa/4.0/",
        academic_ok=True,
        commercial_ok=False,
        citation="Bergmann P., Fauser M., Sattlegger D., Steger C. MVTec AD - A Comprehensive "
        "Real-World Dataset for Unsupervised Anomaly Detection. CVPR 2019.",
        homepage="https://www.mvtec.com/company/research/datasets/mvtec-ad",
        priority=80,
        find_root=find_mvtec,
        index=index_mvtec,
        kaggle_slug="ipythonx/mvtec-ad",
        layout="<root>/{carpet,grid}/{train/good,test/<cls>,ground_truth/<cls>/<stem>_mask.png}",
        verified="standard MVTec AD layout (as read by training/fault/data.py)",
        notes="Non-commercial: the built dataset inherits NC when this source is included. "
        "'grid' is a metal wire mesh, not fabric; kept as a texture category.",
    )
)
register(
    Source(
        id="aitex",
        name="AITEX Fabric Image Database (AFID)",
        licence="CC BY-NC-ND 4.0 per Kaggle mirror (CC0 per Dataset Ninja); academic use only",
        licence_url="https://riunet.upv.es/handle/10251/154810",
        academic_ok=True,
        commercial_ok=False,
        citation="Silvestre-Blanes J., Albero-Albero T., Miralles I., Perez-Llorens R., Moreno J. "
        "A Public Fabric Database for Defect Detection Methods and Results. AUTEX Research "
        "Journal 19(4), 2019. doi:10.2478/aut-2019-0035",
        homepage="https://www.aitex.es/afid/",
        priority=78,
        find_root=find_aitex,
        index=index_aitex,
        kaggle_slug="nexuswho/aitex-fabric-image-database",
        layout="NODefect_images/<sub>/nnnn_000_ff.png, Defect_images/nnnn_ddd_ff.png, "
        "Mask_images/nnnn_ddd_ff_mask.png (+_mask1/_mask2); 4096x256 strips cut into 256x256",
        good_cap=400,
        verified="defect codes from Table 1 of the AUTEX paper; Defect_images/ and Mask_images/ "
        "on the Kaggle file list; folders as already read by training/fault/data.py",
    )
)
register(
    Source(
        id="fabric_stain",
        name="Fabric Stain Dataset (Pathirana, Univ. Moratuwa)",
        licence="CC0 1.0",
        licence_url="https://creativecommons.org/publicdomain/zero/1.0/",
        academic_ok=True,
        commercial_ok=True,
        citation="Pathirana P. Fabric Stain Dataset. Kaggle, 2020 "
        "(priemshpathirana/fabric-stain-dataset).",
        homepage="https://www.kaggle.com/datasets/priemshpathirana/fabric-stain-dataset",
        priority=76,
        find_root=find_named("fabric_stain", r"fabric[_\- ]?stain"),
        index=tree_indexer("fabric_stain", "size", exclude=r"(^|/)annotations?/"),
        kaggle_slug="priemshpathirana/fabric-stain-dataset",
        layout="class folders defect_free/ and stain/ (1920x1080 photos); box txt files in "
        "annotations/ are ignored",
        verified="licence and annotations/{defect_free,stain}/ from the Kaggle API; image "
        "folder names not seen (generic tree indexer)",
        notes="Also inside mendeley_663j; this original copy wins dedupe.",
    )
)
register(
    Source(
        id="itd",
        name="Industrial Textile Dataset (ITD)",
        licence="MIT",
        licence_url="https://github.com/SimonThomine/IndustrialTextileDataset",
        academic_ok=True,
        commercial_ok=True,
        citation="Thomine S., Snoussi H. Industrial Textile Dataset (ITD). Hugging Face "
        "SimTho/IndustrialTextileDataset.",
        homepage="https://huggingface.co/datasets/SimTho/IndustrialTextileDataset",
        priority=74,
        find_root=find_itd,
        index=index_itd,
        downloads=(
            Download(
                "https://huggingface.co/datasets/SimTho/IndustrialTextileDataset/resolve/main/ITD.zip",
                "ITD.zip",
            ),
        ),
        layout="<typeXcamY>/{train/good,test/good,test/anomaly} for 10 fabrics; no masks",
        verified="HF API + README (categories and counts); top folder inside the zip not seen",
        notes="Defects are unlabelled anomalies (-> other) without masks. 5,028 goods are "
        "capped to 600 (60 per fabric) so ITD does not dominate the mix.",
        good_cap=600,
    )
)
register(
    Source(
        id="raw_fabrid",
        name="RAW-FABRID: RAW FABRic Image Dataset",
        licence="CC BY 4.0",
        licence_url=_CC_BY,
        academic_ok=True,
        commercial_ok=True,
        citation="RAW-FABRID: RAW FABRic Image Dataset for defect detection. Mendeley Data "
        "db6g85xsyg, v1.",
        homepage="https://data.mendeley.com/datasets/db6g85xsyg",
        priority=72,
        find_root=find_raw_fabrid,
        index=index_raw_fabrid,
        downloads=(
            Download(
                _MENDELEY_FILE.format("db6g85xsyg", "93e17d48-b5e6-45f7-9064-be84cc5fb91c"),
                "RAW_FABRID.zip",
            ),
        ),
        layout="images/*.png (1792x1024 grey) + masks/*.png for defective images; the MVTec/ "
        "patch folder is ignored (patches of the same images)",
        verified=_VERIFIED_MENDELEY,
        in_default=True,
        good_cap=300,
        size_note="4.13 GB zip",
    )
)
register(
    Source(
        id="fabrid",
        name="FabriD: Fabric Defect Detection Dataset",
        licence="CC BY 4.0",
        licence_url=_CC_BY,
        academic_ok=True,
        commercial_ok=True,
        citation="Rahman H., Ahmed S., Islam T., Sardar M.S., Mahzabin N., Arifin K.N., Hasan M. "
        "FabriD: Fabric Defect Detection Dataset, v5. Mendeley Data, 2026. "
        "doi:10.17632/vncdwps24r.5",
        homepage="https://data.mendeley.com/datasets/vncdwps24r",
        priority=60,
        find_root=find_named("fabrid", r"^fabri[_\- ]?d\b|febric defect detection"),
        index=index_fabrid,
        mendeley=("vncdwps24r", 5),
        layout="'Fabric Defect Detection & Segmentation (Original Data)'/{Defect Free, Hole "
        "Defect, Missing Yarn Defect, Needle Mark Defect, Stain Defect}/*.jpg and a Roboflow "
        "YOLO-seg export {train,valid,test}/{images,labels} + data.yaml",
        verified=_VERIFIED_MENDELEY + "; classes, counts and licence from the dataset page",
        notes="The same photos appear in both folders; dedupe keeps the annotated copy (mask). "
        "Defects capped to 1,200 (of about 2,364), spread over classes.",
        defect_cap=1200,
    )
)
register(
    Source(
        id="bdfd9",
        name="BDFD9: Bangladesh-centric fabric defect dataset (9 types)",
        licence="CC BY 4.0",
        licence_url=_CC_BY,
        academic_ok=True,
        commercial_ok=True,
        citation="BDFD9: An annotated image dataset of nine fabric defect types collected in "
        "Bangladeshi textile and garment factories. Mendeley Data z49cc7zvfc, v3.",
        homepage="https://data.mendeley.com/datasets/z49cc7zvfc",
        priority=58,
        find_root=find_named("bdfd9", r"bdfd9"),
        index=tree_indexer("bdfd9"),
        downloads=(
            Download(
                _MENDELEY_FILE.format("z49cc7zvfc", "ce1231c0-4ecc-4f60-a45e-41b1ec1e061e"),
                "BDFD9_v3.zip",
            ),
        ),
        layout="{train,valid,test}/{images,labels,labels_seg} YOLO (polygons preferred) + yaml",
        verified=_VERIFIED_MENDELEY + "; inner layout from the dataset description",
        notes="Phone photos on factory lines; defect images only (categories are eval-only).",
        size_note="771 MB zip",
    )
)
register(
    Source(
        id="fabricspot",
        name="FabricSpotDefect",
        licence="CC BY 4.0",
        licence_url=_CC_BY,
        academic_ok=True,
        commercial_ok=True,
        citation="FabricSpotDefect: An annotated dataset for identifying spot defects in "
        "different fabric types. Mendeley Data 6574nhzm8x, v1 (Data in Brief, 2024).",
        homepage="https://data.mendeley.com/datasets/6574nhzm8x/1",
        priority=56,
        find_root=find_named("fabricspot", r"fabric[_\- ]?spot"),
        index=tree_indexer("fabricspot", exclude=r"(^|/)augmented(/|$)"),
        mendeley=("6574nhzm8x", 1),
        mendeley_folders=("FabricSpotDefect/Orginal",),
        layout="FabricSpotDefect/Orginal/{train,valid,test}/ Roboflow COCO (416x416); the "
        "Augmented/ folder is skipped (augmented copies would leak)",
        verified=_VERIFIED_MENDELEY,
        notes="Spot/stain boxes only, no defect-free images (eval-only categories). Capped to "
        "500 defects: one class, 416 px Roboflow resizes.",
        defect_cap=500,
    )
)
register(
    Source(
        id="dme",
        name="Fabric defects (NED University, Mendeley 4fcvnr77sb)",
        licence="CC BY 4.0",
        licence_url=_CC_BY,
        academic_ok=True,
        commercial_ok=True,
        citation="20250129_Fabric_defects. Mendeley Data 4fcvnr77sb, v1.",
        homepage="https://data.mendeley.com/datasets/4fcvnr77sb/1",
        priority=54,
        find_root=find_named("dme", r"4fcvnr77sb"),
        index=tree_indexer("dme"),
        mendeley=("4fcvnr77sb", 1),
        layout="Dataset/{broken thread, damage, holes, non defective, Stain}/*.jpg (1920x1080)",
        verified=_VERIFIED_MENDELEY,
    )
)
register(
    Source(
        id="texture_ad_cloth",
        name="Texture-AD benchmark, Cloth subset",
        licence="Apache-2.0",
        licence_url="https://huggingface.co/datasets/texture-ad/Texture-AD-Benchmark",
        academic_ok=True,
        commercial_ok=True,
        citation="Texture-AD: An Anomaly Detection Dataset and Benchmark for Real Algorithm "
        "Development. Hugging Face texture-ad/Texture-AD-Benchmark (Cloth).",
        homepage="https://huggingface.co/datasets/texture-ad/Texture-AD-Benchmark",
        priority=68,
        find_root=find_named("texture_ad_cloth", r"^cloth$|texture[_\- ]?ad"),
        index=tree_indexer("texture_ad_cloth", "top"),
        downloads=(
            Download(
                "https://huggingface.co/datasets/texture-ad/Texture-AD-Benchmark/resolve/main/Cloth.zip",
                "Cloth.zip",
            ),
        ),
        layout="Cloth.zip (4.6 GB), expected MVTec-like per cloth type; walked generically",
        verified="HF API (licence, file name, size); inner layout not seen",
        notes="Large; not in the default set. Some defects were made by hand on purpose.",
        in_default=False,
        good_cap=1500,
        size_note="4.6 GB zip",
    )
)
register(
    Source(
        id="zd001",
        name="ZD001 fabric defects (IFD-GAN base set)",
        licence="CC BY 4.0",
        licence_url=_CC_BY,
        academic_ok=True,
        commercial_ok=True,
        citation="ZD001 fabric defect dataset. Mendeley Data 7bw2hngcvz, v1.",
        homepage="https://data.mendeley.com/datasets/7bw2hngcvz",
        priority=52,
        find_root=find_named("zd001", r"zd001"),
        index=tree_indexer("zd001", "top", exclude=r"_ig(/|$|\.)"),
        downloads=(
            Download(
                _MENDELEY_FILE.format("7bw2hngcvz", "fa507fc4-6683-485b-91cb-c6692c8b5482"),
                "ZD001_FD.rar",
            ),
            Download(
                _MENDELEY_FILE.format("7bw2hngcvz", "e706fa10-f2ab-4cab-9db6-326ed514630c"),
                "ZD001-Specialized Test Sets.zip",
            ),
        ),
        layout="ZD001_FD.rar + specialized test sets zip; inner layout unknown (walked "
        "generically); the GAN-augmented _IG archive is not downloaded",
        verified=_VERIFIED_MENDELEY + "; inner layout not stated anywhere",
        notes="RAR: needs unrar/unar/7z. Not in the default set until its layout is checked.",
        in_default=False,
        size_note="2.9 GB rar + test zip",
    )
)
register(
    Source(
        id="mendeley_663j",
        name="Fabric Defects Dataset (Saleem, Mendeley 663j22s43c)",
        licence="CC BY 4.0 (compilation; one component's licence is unknown)",
        licence_url=_CC_BY,
        academic_ok=True,
        commercial_ok=False,
        citation="Saleem S. Fabric Defects Dataset, v3. Mendeley Data, 2024. "
        "doi:10.17632/663j22s43c.3",
        homepage="https://data.mendeley.com/datasets/663j22s43c/3",
        priority=40,
        find_root=find_named("mendeley_663j", r"663j22s43c|fabric[_\- ]defects[_\- ]dataset"),
        index=index_663j,
        kaggle_slug="nexuswho/fabric-defects-dataset",
        mendeley=("663j22s43c", 3),
        layout="'Fabric Defect Dataset'/{defect free, hole, horizontal, lines, stain, Vertical}/; "
        "merges AITEX, two Univ. Moratuwa sets and Peng et al.: fabric is guessed per file "
        "from its name pattern and size",
        verified="Mendeley API folder list and the Kaggle mirror's file list (research worker)",
        notes="Re-packages AITEX and the Moratuwa sets (and byte-identical '(1)' copies); dedupe "
        "keeps the higher-priority original. Goods capped to 300 after dedupe.",
        good_cap=300,
    )
)

# ---- extra defect sources (opt-in unless small and clean)
register(
    Source(
        id="msminhas_fabricdefect",
        name="FabricDefect (AnoNet weakly annotated set)",
        licence="MIT",
        licence_url="https://github.com/msminhas93/FabricDefect/blob/master/LICENSE",
        academic_ok=True,
        commercial_ok=True,
        citation="Minhas M.S., Zelek J. AnoNet: Weakly Supervised Anomaly Detection in Textured "
        "Surfaces. arXiv:1911.10608, 2019 (github.com/msminhas93/FabricDefect).",
        homepage="https://github.com/msminhas93/FabricDefect",
        priority=50,
        find_root=find_msminhas,
        index=index_msminhas,
        downloads=(
            Download(
                f"https://codeload.github.com/msminhas93/FabricDefect/zip/{MSMINHAS_COMMIT}",
                "FabricDefect.zip",
            ),
        ),
        layout="FabricDataset/Images/Fabric<N>.jpg (24, 512x512 RGB) + "
        "FabricDataset/Masks/Fabric<N>.png (RGBA, white rectangle over the defect)",
        verified=f"git clone of commit {MSMINHAS_COMMIT[:12]} read in the build container "
        "(24 images, 24 masks, MIT LICENSE); the codeload zip URL was not fetchable there",
        notes="Defects only (eval-only category); masks are coarse boxes, so pixel metrics on it "
        "are pessimistic.",
        size_note="about 10 MB",
    )
)
register(
    Source(
        id="mvtec_ad2_fabric",
        name="MVTec AD 2, fabric category",
        licence="CC BY-NC-SA 4.0 (the Kaggle mirror labels it MIT; MVTec's licence applies)",
        licence_url="https://creativecommons.org/licenses/by-nc-sa/4.0/",
        academic_ok=True,
        commercial_ok=False,
        citation="Heckler-Kram L., Neudeck J.-H., Scheler U., Koenig R., Steger C. The MVTec AD 2 "
        "Dataset: Advanced Scenarios for Unsupervised Anomaly Detection. arXiv:2503.21622, 2025.",
        homepage="https://www.mvtec.com/company/research/datasets/mvtec-ad-2",
        priority=79,
        find_root=find_mvtec_ad2_fabric,
        index=index_mvtec_ad2_fabric,
        kaggle_slug="zaidenthiha/mvtec-ad-2-dataset",
        layout="mvtec_ad_2/fabric/{train/good, validation/good, test_public/{good, bad, "
        "ground_truth/bad/<stem>_mask.png}}; test_private* skipped (generic walk otherwise)",
        verified="Kaggle file list shows mvtec_ad_2/<category>/ (can); the fabric folder was "
        "not seen",
        notes="Opt-in: attach the 32.7 GB Kaggle mirror (mounted, not copied). Non-commercial.",
        in_default=False,
        size_note="32.7 GB Kaggle mount (fabric only is read)",
    )
)
register(
    Source(
        id="ahmet_fabric",
        name="Fabric Defect Detection (Sivrikaya, Kaggle)",
        licence="CC BY-NC-SA 4.0",
        licence_url="https://creativecommons.org/licenses/by-nc-sa/4.0/",
        academic_ok=True,
        commercial_ok=False,
        citation="Sivrikaya A.T. Fabric Defect Detection. Kaggle, 2026 "
        "(ahmettalhasivrikaya/fabric-defect-detection).",
        homepage="https://www.kaggle.com/datasets/ahmettalhasivrikaya/fabric-defect-detection",
        priority=38,
        find_root=find_named("ahmet_fabric", r"^512x512_veri$"),
        index=tree_indexer(
            "ahmet_fabric", "single", exclude=r"(^|/)aug_[1-9]\d*_|hatali/[^/]*hatasiz"
        ),
        kaggle_slug="ahmettalhasivrikaya/fabric-defect-detection",
        layout="512x512_Veri/{Hatali,Hatasiz}/aug_<k>_*.jpg; only aug_0 copies are kept and "
        "'hatasiz' files under Hatali (label noise) are dropped",
        verified="Kaggle file list (first page: Hatali/); Hatasiz folder assumed",
        notes="Opt-in: augmented crops with label noise; defects -> other. Non-commercial.",
        in_default=False,
        size_note="420 MB",
    )
)
register(
    Source(
        id="vina_embroidery",
        name="Vina-Embroidery (embroidered fabric defects)",
        licence="CC BY 4.0",
        licence_url=_CC_BY,
        academic_ok=True,
        commercial_ok=True,
        citation="Vina-Embroidery, v2. Mendeley Data sp99tbxchp, 2026. doi:10.17632/sp99tbxchp.2",
        homepage="https://data.mendeley.com/datasets/sp99tbxchp",
        priority=48,
        find_root=find_named("vina_embroidery", r"vina[_\- ]?embroidery|vai_theu"),
        index=index_vina,
        downloads=(
            Download(
                _MENDELEY_FILE.format("sp99tbxchp", "2c90b5d0-d20f-4da4-9266-baa686adebc1"),
                "Vina-Embroidery.rar",
            ),
        ),
        layout="Vina-Embroidery.rar: raw/vai_theu/, splits/ (lists only, skipped), "
        "yolo_annotations/merged_yolo/{images,labels} YOLO polygons + classes_en.txt",
        verified=_VERIFIED_MENDELEY + "; inner layout from the dataset page, not seen",
        notes="Opt-in: 5 GB rar (needs unrar/unar/7z). Embroidered, patterned fabric at three "
        "viewing angles.",
        in_default=False,
        size_note="5.05 GB rar",
    )
)
register(
    Source(
        id="ubu_batavia_sarga",
        name="Batavia and Sarga woven fabric images (Univ. Burgos)",
        licence="CC BY 4.0 (repository record; the Data in Brief article is CC BY-NC 4.0)",
        licence_url=_CC_BY,
        academic_ok=True,
        commercial_ok=True,
        citation="Gil Arroyo B. et al. Dataset for defect detection in textile manufacturing. "
        "Data in Brief 59 (2025) 111451. doi:10.1016/j.dib.2025.111451; data "
        "doi:10.36443/10259/9965",
        homepage="https://riubu.ubu.es/handle/10259/9965",
        priority=45,
        find_root=find_named("ubu_batavia_sarga", r"batavia|sarga"),
        index=index_ubu,
        downloads=(
            Download(
                "https://riubu.ubu.es/bitstream/handle/10259/9965/"
                "BATAVIA%20AND%20SARGA%20DATASET.zip?sequence=2&isAllowed=y",
                "BATAVIA_AND_SARGA_DATASET.zip",
            ),
        ),
        layout="<Fabric>/patches/{cases,controls}/*.png 365x365 grey (+ info_patches.csv); "
        "originals/ unlabelled and skipped; at most 600 cases and 600 controls per fabric",
        verified="repository page (zip name, 9.03 GB, licence); inner layout from the article",
        notes="Opt-in: 9 GB download. Patches overlap and come from shared originals, so "
        "train/test patches of one original can be near copies (dedupe catches only close "
        "ones): treat its scores as optimistic.",
        in_default=False,
        size_note="9.03 GB zip",
    )
)

# ---- hard negatives: clean fabric only (good-only categories, capped by --hard-negative-cap)
register(
    Source(
        id="annotated_textile_fabric",
        name="Annotated Textile Fabric Image Dataset (clean fabric samples)",
        licence="CC BY 4.0",
        licence_url=_CC_BY,
        academic_ok=True,
        commercial_ok=True,
        citation="Zalutska O. Annotated Textile Fabric Image Dataset. Kaggle, 2026 "
        "(olyarnncnn/annotated-textile-fabric-image-dataset).",
        homepage="https://www.kaggle.com/datasets/olyarnncnn/annotated-textile-fabric-image-dataset",
        priority=36,
        find_root=find_annotated_textile,
        index=index_annotated_textile,
        kaggle_slug="olyarnncnn/annotated-textile-fabric-image-dataset",
        kind="hard_negative",
        layout="FabricsCompositionDataset/FabricsCompositionDataset/<sample>/<sample>.txt + "
        "<sample>/{1,2,...}/<timestamp>.jpg; one category per sample, at most 40 photos each",
        verified="Kaggle API view (CC BY 4.0, 12,724 images, 44 samples) + first file-list page",
        notes="12 GB Kaggle mount; plain and patterned synthetic/cotton-blend fabrics.",
        size_note="12 GB Kaggle mount",
    )
)
register(
    Source(
        id="cottonfabricimagebd",
        name="CottonFabricImageBD (cotton-blend shop fabric photos)",
        licence="CC BY-NC 3.0",
        licence_url="https://creativecommons.org/licenses/by-nc/3.0/",
        academic_ok=True,
        commercial_ok=False,
        citation="Niloy N.T. et al. CottonFabricImageBD, v2. Mendeley Data 3vc56ddjhw, 2024. "
        "doi:10.17632/3vc56ddjhw.2 (Data in Brief, 2024)",
        homepage="https://data.mendeley.com/datasets/3vc56ddjhw/2",
        priority=34,
        find_root=find_named("cottonfabricimagebd", r"cottonfabricimagebd|3vc56ddjhw"),
        index=index_cottonfabricimagebd,
        mendeley=("3vc56ddjhw", 2),
        mendeley_skip=r"(^|/)augment",
        kind="hard_negative",
        layout="Original/<NNcotton>/*.jpg (13 blends x 100, 900x1200 Samsung phone photos); "
        "Augmented/ is neither downloaded nor indexed",
        verified=_VERIFIED_MENDELEY,
        notes="Non-commercial (CC BY-NC 3.0).",
    )
)
register(
    Source(
        id="textileclass7",
        name="TextileClass-7 (fabric material photos)",
        licence="CC BY 4.0",
        licence_url=_CC_BY,
        academic_ok=True,
        commercial_ok=True,
        citation="TextileClass-7: Dataset for Fabric Material Classification, v2. Mendeley Data "
        "m2h53zr39s, 2026. doi:10.17632/m2h53zr39s.2",
        homepage="https://data.mendeley.com/datasets/m2h53zr39s/2",
        priority=32,
        find_root=find_named("textileclass7", r"fabric[_\- ]?classification|textileclass"),
        index=index_textileclass7,
        downloads=(
            Download(
                _MENDELEY_FILE.format("m2h53zr39s", "54b04aca-afe9-4a9c-a41a-b8cf331b95fe"),
                "Fabric Classification.v2.zip",
            ),
        ),
        kind="hard_negative",
        layout="'Fabric Classification.v2.zip': Roboflow classification export, "
        "{train,valid,test}/<material>/ or _classes.csv; 7 materials",
        verified=_VERIFIED_MENDELEY + "; inner layout not seen",
        notes="Real-world photos with wrinkles and backgrounds; not checked for defects.",
        size_note="61 MB zip",
    )
)
register(
    Source(
        id="biodegradable_fabrics",
        name="Biodegradable Fabrics Dataset (abaca, hessian, silk, linen, cotton, wool)",
        licence="CC BY-NC-SA 4.0",
        licence_url="https://creativecommons.org/licenses/by-nc-sa/4.0/",
        academic_ok=True,
        commercial_ok=False,
        citation="Gutierrez J. Biodegradable Fabrics Dataset. Kaggle "
        "(jhamilgutierrez/biodegradable-fabrics-dataset).",
        homepage="https://www.kaggle.com/datasets/jhamilgutierrez/biodegradable-fabrics-dataset",
        priority=30,
        find_root=find_named("biodegradable_fabrics", r"biodegradable"),
        index=index_biodegradable,
        kaggle_slug="jhamilgutierrez/biodegradable-fabrics-dataset",
        kind="hard_negative",
        layout="layout not listed: fabric = nearest folder or file name naming a fibre; "
        "2560x1440 USB-camera photos at near/mid/far focus",
        verified="Kaggle API view only (licence, description)",
        notes="Non-commercial, share-alike (CC BY-NC-SA 4.0).",
    )
)


def resolve(spec: str) -> list[Source]:
    """'all', 'default' or 'a,b' -> Sources in priority order (highest first)."""
    key = spec.strip().lower()
    if key == "all":
        chosen = list(REGISTRY.values())
    elif key == "default":
        chosen = [s for s in REGISTRY.values() if s.in_default]
    else:
        ids = [s.strip() for s in spec.split(",") if s.strip()]
        unknown = [s for s in ids if s not in REGISTRY]
        if unknown:
            raise KeyError(f"unknown source(s) {unknown}; known: {sorted(REGISTRY)}")
        chosen = [REGISTRY[s] for s in ids]
    return sorted(chosen, key=lambda s: (-s.priority, s.id))


__all__ = [
    "Download",
    "DownloadError",
    "RawItem",
    "REGISTRY",
    "Source",
    "TooLarge",
    "download_source",
    "extract",
    "extract_all",
    "fetch",
    "index_tree",
    "mendeley_listing",
    "register",
    "round_robin_pick",
    "resolve",
    "slug",
]
