"""Fabric fault check on the garment crop: tile, score, stitch, regions, heatmap.

``_load_model`` wraps the fault network named by config ``method``: ``dinomaly`` (trained, needs
``weights.pt``), ``selfref`` (zero-shot, needs only ``encoder_file``) or ``memory`` (one factory
fabric learned from good photos by ``training.fault.enroll``; needs ``encoder_file`` and
``memory_file``). Everything else is tested with a stub model.

A ``dinomaly`` folder may also carry per-fabric memory banks (``memory/<fabric>.npz`` with its
enrolment config beside it as ``memory/<fabric>.json``); a scan for that fabric is scored by its
bank and judged by the bank's own threshold and ``max_map_median``. The folder contract is in
``training/fault/EXPORT_FORMAT.md``; ``python -m training.fault.export --check DIR`` checks one.
"""

from __future__ import annotations

import base64
import json
import logging
import os
import threading
from dataclasses import replace
from pathlib import Path

import numpy as np

from services.vision.predictor import FaultOutput, FaultRegion

TILE = 392
MAX_TILES = 6
OVERLAP = 0.25
#: A garment box covering less of the photo than this is too small for a close-up fault check.
MIN_BOX_FRACTION = 0.15
SMALL_REASON = "garment too small for a close-up fault check"
#: The trained model learned "normal" from a few fabrics only. On a fabric unlike them its whole map
#: is raised, not one spot, so the fixed threshold flags everything. Config ``max_map_median`` marks
#: such a photo: on 17 Nov 2026 the median map value was 0.030-0.097 on all 444 WFDD test photos
#: (good and defect) and 0.108-0.332 on all 195 real garment scans, every one of which the plain
#: threshold flagged. Those photos are judged against their own level (``relative_z``) instead.
MAX_REGIONS = 5
HEATMAP_MAX = 512
#: Default for config ``relative_z``: 7.5 flags 4.4 % of WFDD good photos (chosen there).
RELATIVE_Z = 7.5
#: Short DINOv2 arch names a config may use for ``backbone`` (or ``arch``) -> the Dinomaly name.
BACKBONE_ALIASES = {
    "vits14": "dinov2reg_vit_small_14",
    "vitb14": "dinov2reg_vit_base_14",
    "vitl14": "dinov2reg_vit_large_14",
}
#: Per-fabric memory banks in a model folder: ``memory/<fabric>.npz`` + ``memory/<fabric>.json``.
MEMORY_DIR = "memory"
#: Names the fabric whose memory bank (or ``thresholds`` key) every scan uses, over config.
FABRIC_ENV = "TEXPILOT_FAULT_FABRIC"

log = logging.getLogger(__name__)


def normalize_backbone(name: str) -> str:
    """``vitb14`` -> ``dinov2reg_vit_base_14``; any other name is returned unchanged."""
    return BACKBONE_ALIASES.get(str(name).strip().lower(), str(name))


def _default_threshold(thresholds: dict) -> float:
    """Config ``thresholds``: the ``default`` key, else the largest (most cautious) value."""
    if not thresholds:
        raise ValueError("config 'thresholds' is empty")
    return float(thresholds["default"] if "default" in thresholds else max(thresholds.values()))


def find_memory_banks(model_dir: Path) -> dict[str, tuple[Path, Path]]:
    """fabric -> (bank .npz, enrolment .json) for every ``memory/<fabric>.npz`` in the folder."""
    folder = Path(model_dir) / MEMORY_DIR
    if not folder.is_dir():
        return {}
    return {p.stem: (p, p.with_suffix(".json")) for p in sorted(folder.glob("*.npz"))}


def _starts(n: int, size: int, stride: int) -> list[int]:
    if n <= size:
        return [0]
    return [*range(0, n - size, stride), n - size]


def tile_boxes(h: int, w: int, size: int = TILE, overlap: float = OVERLAP):
    """(x0, y0, x1, y1) tiles covering an h x w image; a side shorter than ``size`` is one tile."""
    stride = int(size * (1 - overlap))
    return [
        (x, y, min(x + size, w), min(y + size, h))
        for y in _starts(h, size, stride)
        for x in _starts(w, size, stride)
    ]


def _fit_scale(h: int, w: int) -> float:
    """Largest scale (stepping down by 10 %) at which the crop needs at most MAX_TILES tiles."""
    s = 1.0
    while len(tile_boxes(max(1, round(h * s)), max(1, round(w * s)))) > MAX_TILES:
        s *= 0.9
    return s


def _stitch(maps, boxes, h: int, w: int) -> np.ndarray:
    """Per-pixel max over the tile maps; a map of the wrong size is resized to its box."""
    import cv2

    out = np.full((h, w), -np.inf, np.float32)  # every pixel is under a tile; zeros hid negatives
    for m, (x0, y0, x1, y1) in zip(maps, boxes, strict=True):
        m = np.asarray(m, np.float32)
        if m.shape != (y1 - y0, x1 - x0):
            m = cv2.resize(m, (x1 - x0, y1 - y0), interpolation=cv2.INTER_LINEAR)
        out[y0:y1, x0:x1] = np.maximum(out[y0:y1, x0:x1], m)
    return out


def _heatmap_b64(image: np.ndarray, crop: tuple[int, int, int, int], amap, thr: float) -> str:
    """JET overlay on the whole photo, the map placed where the crop was; <= HEATMAP_MAX px."""
    import cv2

    cx0, cy0, cx1, cy1 = crop
    h, w = image.shape[:2]
    full = np.zeros((h, w), np.float32)
    full[cy0:cy1, cx0:cx1] = cv2.resize(amap, (cx1 - cx0, cy1 - cy0))
    alpha = np.zeros((h, w, 1), np.float32)
    alpha[cy0:cy1, cx0:cx1] = 0.5
    # Scale so the threshold sits mid-colour: 0 = blue, threshold = green, 2x threshold = red.
    u8 = (np.clip(full / max(2 * thr, 1e-6), 0, 1) * 255).astype(np.uint8)
    jet = cv2.cvtColor(cv2.applyColorMap(u8, cv2.COLORMAP_JET), cv2.COLOR_BGR2RGB)
    over = (image * (1 - alpha) + jet * alpha).astype(np.uint8)
    s = min(1.0, HEATMAP_MAX / max(h, w))
    over = cv2.resize(over, (max(1, round(w * s)), max(1, round(h * s))), cv2.INTER_AREA)
    ok, png = cv2.imencode(".png", cv2.cvtColor(over, cv2.COLOR_RGB2BGR))
    if not ok:
        raise ValueError("heatmap PNG encode failed")
    return base64.b64encode(png.tobytes()).decode("ascii")


def _per_tile(score_tiles):
    """Per-tile callable from a batch scorer. A tile not TILE x TILE is resized to TILE x TILE for
    the network, and its map is resized back to the tile's own (w, h)."""
    import cv2

    def score(tile: np.ndarray) -> np.ndarray:
        h, w = tile.shape[:2]
        if (h, w) != (TILE, TILE):  # a crop side shorter than one tile
            tile = cv2.resize(tile, (TILE, TILE), interpolation=cv2.INTER_LINEAR)
        amap = score_tiles([np.ascontiguousarray(tile)])[0]
        return amap if (h, w) == (TILE, TILE) else cv2.resize(amap, (w, h))

    return score


class FaultDetector:
    def __init__(self, model_dir: Path, device, fabric: str | None = None):
        model_dir = Path(model_dir)
        if not model_dir.is_dir():
            raise FileNotFoundError(f"fault model folder not found: {model_dir}")
        if not (model_dir / "config.json").is_file():
            raise FileNotFoundError(f"fault model file missing: {model_dir / 'config.json'}")
        cfg = json.loads((model_dir / "config.json").read_text())
        self.method = str(cfg.get("method", "dinomaly"))
        if self.method not in ("dinomaly", "selfref", "memory"):
            raise ValueError(f"unknown fault method: {self.method!r}")
        if self.method == "dinomaly" and not (model_dir / "weights.pt").is_file():
            raise FileNotFoundError(f"fault model file missing: {model_dir / 'weights.pt'}")
        self.model_dir = model_dir
        self.device = device
        self.version = str(cfg["version"])
        backbone = cfg.get("backbone", cfg.get("arch"))
        if backbone is None and self.method == "dinomaly":
            raise ValueError(f"dinomaly config needs 'backbone' (or 'arch'): {model_dir}")
        self.backbone = normalize_backbone(backbone or "dinov2reg_vit_base_14")
        self.image_size = int(cfg["image_size"])
        self.thresholds = {str(k): float(v) for k, v in cfg["thresholds"].items()}
        self.threshold = _default_threshold(self.thresholds)
        gate = cfg.get("max_map_median")
        self.max_map_median = None if gate is None else float(gate)
        self.relative_z = float(cfg.get("relative_z", RELATIVE_Z))
        self._cfg = cfg
        self.banks = find_memory_banks(model_dir) if self.method == "dinomaly" else {}
        self._bank_nets: dict[str, object] = {}
        self._bank_cfgs: dict[str, dict] = {}
        # Scans run in a thread pool; load each bank (and read its config) once. Re-entrant
        # because _load_bank reads bank_config while _score_bank_tiles holds the lock.
        self._bank_lock = threading.RLock()
        chosen = (
            fabric or os.environ.get(FABRIC_ENV) or (cfg.get("memory") or {}).get("default_fabric")
        )
        # Fabric choice is a dinomaly-folder feature; an enrolled ``memory`` folder is one fabric.
        self.fabric = self._check_fabric(chosen) if chosen and self.method == "dinomaly" else None
        trained_on = cfg.get("trained_on") or {}
        #: What this folder is, for logs and the scan's model id (``version``, ``+fabric=``).
        self.info = {
            "version": self.version,
            "format": int(cfg.get("format", 1)),
            "method": self.method,
            "backbone": self.backbone,
            "trained_on": trained_on.get("manifest_sha256"),
            "categories": list(cfg.get("categories", [])),
            "fabrics": sorted(self.banks),
            "fabric": self.fabric,
        }
        self.model = self._load_model()
        log.info("fault model %s", json.dumps(self.info))

    def _known_fabric(self, name: str) -> bool:
        return name in self.banks or (name in self.thresholds and name != "default")

    def fabric_names(self) -> list[str]:
        """Every fabric a scan may name: memory banks and ``thresholds`` categories, sorted.
        An enrolled ``memory`` or ``selfref`` folder has none (it is one fabric already)."""
        if self.method != "dinomaly":
            return []
        return sorted(set(self.banks) | {k for k in self.thresholds if k != "default"})

    def _check_fabric(self, name: str) -> str:
        """A fabric must name a memory bank or a ``thresholds`` key of this folder."""
        name = str(name)
        if self._known_fabric(name):
            return name
        known = sorted(self.banks) + sorted(k for k in self.thresholds if k != "default")
        raise ValueError(f"fault fabric {name!r} not in {self.model_dir} (known: {known})")

    def bank_config(self, fabric: str) -> dict:
        """The enrolment config of one memory bank (threshold, gate, params), read once."""
        with self._bank_lock:
            return self._bank_config(fabric)

    def _bank_config(self, fabric: str) -> dict:
        if fabric not in self._bank_cfgs:
            _, sidecar = self.banks[fabric]
            if not sidecar.is_file():
                raise FileNotFoundError(f"fault model file missing: {sidecar}")
            bank = json.loads(sidecar.read_text())
            if "thresholds" not in bank:
                raise ValueError(f"memory bank config needs 'thresholds': {sidecar}")
            self._bank_cfgs[fabric] = bank
        return self._bank_cfgs[fabric]

    def _load_bank(self, fabric: str):
        """The ``FabricMemory`` of one fabric's bank (anything with ``score_tiles``). Banks with
        the same layers share one encoder (``memory.encoder_file``: timm DINOv2 ViT-B/14 reg4)."""
        from training.fault.methods.memory import FabricMemory

        bank = self.bank_config(fabric)
        mem_cfg = self._cfg.get("memory") or {}
        rel = mem_cfg.get("encoder_file") or bank.get("encoder_file")
        if not rel:
            raise ValueError(f"memory banks need 'memory.encoder_file' in {self.model_dir}")
        encoder = self.model_dir / rel
        if not encoder.is_file():
            raise FileNotFoundError(f"fault model file missing: {encoder}")
        params = dict(bank.get("params", {}))
        if "layers" in params:
            params["layers"] = tuple(params["layers"])
        net = FabricMemory(encoder_file=str(encoder), device=str(self.device), **params)
        for other in self._bank_nets.values():
            if getattr(other, "layers", None) == net.layers and hasattr(other, "_ref"):
                net._ref = other._ref  # one encoder in memory, not one per fabric
                break
        net.load(self.banks[fabric][0])
        return net

    def _load_model(self):
        """Return a callable: HxWx3 uint8 RGB tile -> HxW float anomaly map (same H, W).

        ``dinomaly``: the folder holds the trained bottleneck and decoder (``weights.pt``) and a
        ``Dinomaly`` checkout at the training pin with the DINOv2 encoder in ``backbones/weights``.
        ``selfref``: no trained weights; ``encoder_file`` is the frozen encoder, ``params`` go to
        ``SelfReference``.
        """
        if self.method == "memory":
            from training.fault.methods.memory import FabricMemory

            for key in ("encoder_file", "memory_file"):
                if key not in self._cfg:
                    raise ValueError(f"memory config needs {key!r}: {self.model_dir}")
                if not (self.model_dir / self._cfg[key]).is_file():
                    raise FileNotFoundError(
                        f"fault model file missing: {self.model_dir / self._cfg[key]}"
                    )
            params = dict(self._cfg.get("params", {}))
            if "layers" in params:
                params["layers"] = tuple(params["layers"])
            net = FabricMemory(
                encoder_file=str(self.model_dir / self._cfg["encoder_file"]),
                device=str(self.device),
                **params,
            )
            net.load(self.model_dir / self._cfg["memory_file"])
            return _per_tile(net.score_tiles)

        if self.method == "selfref":
            from training.fault.methods.selfref import SelfReference

            if "encoder_file" not in self._cfg:
                raise ValueError(f"selfref config needs 'encoder_file': {self.model_dir}")
            encoder = self.model_dir / self._cfg["encoder_file"]
            if not encoder.is_file():
                raise FileNotFoundError(f"fault model file missing: {encoder}")
            params = dict(self._cfg.get("params", {}))
            if "layers" in params:
                params["layers"] = tuple(params["layers"])
            net = SelfReference(encoder_file=str(encoder), device=str(self.device), **params)
            return _per_tile(net.score_tiles)

        from training.fault.methods.dinomaly import Dinomaly

        repo = str(self.model_dir / "Dinomaly")
        net = Dinomaly(repo, backbone=self.backbone, device=str(self.device))
        net.load(self.model_dir / "weights.pt")
        return _per_tile(net.score_tiles)

    def _score_tiles(self, tiles: list[np.ndarray]) -> list[np.ndarray]:
        """One HxW anomaly map per tile, same HxW as the tile (the model resizes internally)."""
        return [np.asarray(self.model(t), np.float32) for t in tiles]

    def _score_bank_tiles(self, fabric: str, tiles: list[np.ndarray]) -> list[np.ndarray]:
        """``_score_tiles`` with one fabric's memory bank in place of the trained model."""
        with self._bank_lock:
            if fabric not in self._bank_nets:
                self._bank_nets[fabric] = self._load_bank(fabric)
        score = _per_tile(self._bank_nets[fabric].score_tiles)
        return [np.asarray(score(t), np.float32) for t in tiles]

    def _rule(self, fabric: str | None):
        """(threshold, max_map_median, relative_z, model id) for a scan of ``fabric``."""
        if fabric is None:
            return self.threshold, self.max_map_median, self.relative_z, self.version
        if fabric in self.banks:
            bank = self.bank_config(fabric)
            gate = bank.get("max_map_median")
            return (
                _default_threshold(bank["thresholds"]),
                None if gate is None else float(gate),
                float(bank.get("relative_z", self.relative_z)),
                f"{self.version}+fabric={fabric}",
            )
        thr = self.thresholds[fabric]
        return thr, self.max_map_median, self.relative_z, f"{self.version}+fabric={fabric}"

    def detect(
        self,
        image: np.ndarray,
        box: tuple[float, float, float, float] | None,
        fabric: str | None = None,
    ) -> FaultOutput:
        """Fault check of the box (whole photo when None). ``fabric`` (else the folder's default
        fabric) picks a memory bank or a per-category threshold; an unknown name falls back to
        the trained model, so a stale fabric choice never stops a scan."""
        fabric = fabric or self.fabric
        if fabric is not None and not self._known_fabric(fabric):
            log.warning("fault fabric %r not in %s; trained model used", fabric, self.model_dir)
            fabric = None
        thr, gate, relative_z, version = self._rule(fabric)
        if box is None:
            box, frac = (0.0, 0.0, 1.0, 1.0), 1.0
        else:
            x0, y0, x1, y1 = (min(1.0, max(0.0, v)) for v in box)
            frac = (x1 - x0) * (y1 - y0)
            box = (x0, y0, x1, y1)
        if frac < MIN_BOX_FRACTION:
            return FaultOutput(0.0, False, thr, (), None, version, SMALL_REASON)

        h, w = image.shape[:2]
        bx0, by0, bx1, by1 = box
        cx0 = min(int(round(bx0 * w)), w - 1)
        cy0 = min(int(round(by0 * h)), h - 1)
        cx1 = min(max(int(round(bx1 * w)), cx0 + 1), w)
        cy1 = min(max(int(round(by1 * h)), cy0 + 1), h)
        crop = image[cy0:cy1, cx0:cx1]
        ch, cw = crop.shape[:2]

        s = _fit_scale(ch, cw)
        if s < 1:
            import cv2

            size = (max(1, round(cw * s)), max(1, round(ch * s)))
            crop = cv2.resize(crop, size, interpolation=cv2.INTER_AREA)
        wh, ww = crop.shape[:2]
        boxes = tile_boxes(wh, ww)
        tiles = [crop[y0:y1, x0:x1] for x0, y0, x1, y1 in boxes]
        if fabric in self.banks:
            maps = self._score_bank_tiles(fabric, tiles)
        else:
            maps = self._score_tiles(tiles)
        amap = _stitch(maps, boxes, wh, ww)
        if not np.isfinite(amap).all():
            # NaN/inf reached the API as "score": null (the contract says a number) or a fault
            # "score inf". A broken map is the model failing: the scanner abstains on this stage.
            raise ValueError("fault map has NaN or infinite values")
        score = float(amap.max())
        med = float(np.median(amap))
        reference = "trained"
        if gate is not None and med > gate:
            reference = "self_relative"
            # A fabric unlike the trained ones: the whole map is raised, so judge each spot against
            # this photo's own level instead. A fault is a spot ``relative_z`` robust deviations
            # above the photo's median. Gate and z come from the folder's config (or the bank's).
            mad = float(np.median(np.abs(amap - med)))
            thr = med + relative_z * 1.4826 * mad

        # Working-crop pixels -> normalised full-photo coordinates.
        fx, fy = cw / ww, ch / wh

        def to_photo(x0, y0, x1, y1):
            # min(1, .): float rounding put a box edge at 1.0000000000000002 on some photo sizes
            return (
                (cx0 + x0 * fx) / w,
                (cy0 + y0 * fy) / h,
                min(1.0, (cx0 + x1 * fx) / w),
                min(1.0, (cy0 + y1 * fy) / h),
            )

        from scipy import ndimage

        labels, n = ndimage.label(amap > thr)
        regions = []
        for i, sl in enumerate(ndimage.find_objects(labels, max_label=n), start=1):
            region_score = float(amap[sl][labels[sl] == i].max())
            regions.append(
                FaultRegion(
                    to_photo(sl[1].start, sl[0].start, sl[1].stop, sl[0].stop), region_score
                )
            )
        regions.sort(key=lambda r: r.score, reverse=True)

        return FaultOutput(
            score=score,
            is_fault=score > thr,
            threshold=thr,
            regions=tuple(regions[:MAX_REGIONS]),
            heatmap_png_b64=_heatmap_b64(image, (cx0, cy0, cx1, cy1), amap, thr),
            model_version=version,
            reference=reference,
        )


#: A pattern break becomes a hint only above this score. The check's own threshold (1.9) marked
#: 22 % of clean real photos (docs/pattern-break-real/2026-12-16); on those 11,262 photos 4.7
#: holds false alarms to 5.6 % on each source left out of the choice (leave-one-source-out),
#: while 29 % of defect photos still get a hint. See docs/pattern-hint-threshold-2026-12-17.md.
HINT_THRESHOLD = 4.7


def add_pattern_check(
    out: FaultOutput, image: np.ndarray, box: tuple[float, float, float, float] | None
) -> FaultOutput:
    """On fabric unlike the trained ones, add the training-free pattern-break check as hints.

    On real photos it flagged 22% of clean cloth (docs/pattern-break-real/2026-12-16), so it
    never makes a fault on its own: a break above its threshold that no model spot covers is
    returned in ``hints`` (``found_by="pattern"``), a place worth a quick look. ``is_fault`` and
    ``regions`` stay the fault model's own. Unchanged when the check was skipped or is trained."""
    from services.vision.pattern_break import pattern_break

    if out.skipped_reason is not None or out.reference != "self_relative":
        return out
    pb = pattern_break(image, box)
    if not pb.usable:
        return replace(out, pattern_threshold=HINT_THRESHOLD)
    model = tuple(replace(r, found_by=r.found_by or "model") for r in out.regions)
    hints = tuple(
        FaultRegion(b.box, b.score, found_by="pattern")
        for b in pb.breaks
        if b.score > HINT_THRESHOLD and not any(_touch(b.box, r.box) for r in model)
    )
    return replace(
        out,
        regions=model,
        hints=hints[:MAX_REGIONS],
        pattern_score=pb.score,
        pattern_threshold=HINT_THRESHOLD,
    )


def _touch(a, b) -> bool:
    return a[0] <= b[2] and b[0] <= a[2] and a[1] <= b[3] and b[1] <= a[3]


class StopLatch:
    """True once K of the last N updates were faults; stays True until reset()."""

    def __init__(self, k: int = 3, n: int = 5):
        if not 1 <= k <= n:
            raise ValueError(f"need 1 <= k <= n, got k={k} n={n}")
        self.k, self.n = k, n
        self._hist: list[bool] = []
        self._latched = False

    def update(self, is_fault: bool) -> bool:
        self._hist.append(bool(is_fault))
        del self._hist[: -self.n]
        if sum(self._hist) >= self.k:
            self._latched = True
        return self._latched

    def reset(self) -> None:
        self._hist.clear()
        self._latched = False
