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
import urllib.request
import zipfile
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path

from training.fault.dataset.labels import GOOD, OTHER, lookup

IMAGE_SUFFIXES = frozenset({".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".webp"})
MAX_FIND_DEPTH = 6
COMPLETE_MARKER = ".download_complete"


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
    root: Path, source: str, fabric_mode: str = "single", exclude: str | None = None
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
    'top' -> first folder under root."""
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

    yaml_names: list[str] = []
    for pattern in ("data.yaml", "*.yaml", "*.yml"):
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


def fetch(url: str, dest: Path, sha256: str | None = None, timeout: float = 120.0) -> Path:
    """Download url (http(s) or file://) to dest atomically; verify sha256 when given.
    An existing dest with the right hash (or any existing dest when no hash) is kept."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.is_file() and (sha256 is None or sha256_file(dest) == sha256):
        return dest
    tmp = dest.with_name(dest.name + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "dataset-builder/1.0"})
    last: Exception | None = None
    for _attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r, tmp.open("wb") as f:
                shutil.copyfileobj(r, f, 1 << 20)
            last = None
            break
        except OSError as e:  # URLError and timeouts are OSErrors
            last = e
            tmp.unlink(missing_ok=True)
            if url.startswith("file:"):
                break
    if last is not None:
        raise DownloadError(f"download failed: {url}: {last}") from last
    if sha256 is not None:
        got = sha256_file(tmp)
        if got != sha256:
            tmp.unlink(missing_ok=True)
            raise DownloadError(f"sha256 mismatch for {url}: expected {sha256}, got {got}")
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
    dataset: str, version: int, folders: tuple[str, ...] = (), get_json=_get_json
) -> list[tuple[str, str, str | None]]:
    """(relative path, download url, sha256) of every file of a Mendeley Data version, walking
    /folders/<version> and /files?folder_id=<id>&version=<version> (root files too).
    folders: keep only files whose path starts with one of these folder paths."""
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

    out: list[tuple[str, str, str | None]] = []
    for fid in ["root", *sorted(by_id)]:
        prefix = "" if fid == "root" else path_of(fid)
        if folders and not any(
            prefix == f or prefix.startswith(f + "/") or f.startswith(prefix + "/") for f in folders
        ):
            continue
        for e in get_json(f"{base}/files?folder_id={fid}&version={version}") or []:
            rel = f"{prefix}/{e['filename']}" if prefix else e["filename"]
            if folders and not any(rel.startswith(f + "/") for f in folders):
                continue
            cd = e.get("content_details") or {}
            url = cd.get("download_url")
            if url:
                out.append((rel, url, cd.get("sha256_hash")))
    return sorted(out)


def download_mendeley(
    dataset: str,
    version: int,
    dest: Path,
    folders: tuple[str, ...] = (),
    workers: int = 8,
    log: Callable[[str], None] = print,
    get_json=_get_json,
) -> int:
    from concurrent.futures import ThreadPoolExecutor

    files = mendeley_listing(dataset, version, folders, get_json)
    log(f"[download] mendeley {dataset} v{version}: {len(files)} files")
    if not files:
        raise DownloadError(f"Mendeley {dataset} v{version}: no files listed")

    def one(entry: tuple[str, str, str | None]) -> None:
        rel, url, sha = entry
        fetch(url, _safe_target(dest, rel), sha)

    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        for i, _ in enumerate(pool.map(one, files), 1):
            if i % 500 == 0:
                log(f"  {i}/{len(files)}")
    return len(files)


def download_source(src: Source, raw: Path, log: Callable[[str], None] = print) -> Path:
    """Fill RAW/<id>/ for one source: Mendeley API walk, direct http(s) archives, or the Kaggle
    CLI. On a Kaggle notebook it is simpler to attach the Kaggle datasets (Add data) and pass
    --raw /kaggle/input; downloads then fill only what is not attached."""
    dest = raw / src.id
    if (dest / COMPLETE_MARKER).is_file():
        log(f"[download] {src.id}: already present in {dest}")
        return dest
    dest.mkdir(parents=True, exist_ok=True)
    errors: list[str] = []
    ok = False
    if src.mendeley is not None:
        try:
            download_mendeley(src.mendeley[0], src.mendeley[1], dest, src.mendeley_folders, log=log)
            ok = True
        except DownloadError as e:
            errors.append(str(e))
    if not ok and src.downloads:
        try:
            for d in src.downloads:
                log(f"[download] {src.id}: {d.url}")
                fetch(d.url, dest / d.filename, d.sha256)
            ok = True
        except DownloadError as e:
            errors.append(str(e))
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
    (dest / COMPLETE_MARKER).write_text("ok\n")
    return dest


# ----------------------------------------------------------------------------- registry

_CC_BY = "https://creativecommons.org/licenses/by/4.0/"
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
        notes="Defects are unlabelled anomalies (-> other) without masks.",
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
        notes="The same photos appear in both folders; dedupe keeps the annotated copy (mask).",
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
        notes="Spot/stain boxes only, no defect-free images (eval-only categories).",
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
        "keeps the higher-priority original.",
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
    "download_source",
    "extract",
    "extract_all",
    "fetch",
    "index_tree",
    "mendeley_listing",
    "register",
    "resolve",
    "slug",
]
