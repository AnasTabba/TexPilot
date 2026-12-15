"""Few-shot fabric memory: learn one factory fabric from a handful of good photos.

The served fault model (Dinomaly on WFDD) learned "normal" from four laboratory fabrics only, so on
any other cloth it falls back to the per-photo ``self_relative`` rule and the app says "check by
eye".
This method closes that gap without training: photograph good cloth, keep the frozen DINOv2 patch
tokens of those photos as a memory bank, and score each patch of a new photo by its cosine distance
to the nearest remembered patch. A defect is a patch unlike anything in the good cloth.

This is the patch nearest-neighbour approach of AnomalyDINO (Damm et al., WACV 2025,
arXiv:2405.14529) on the same encoder the zero-shot ``selfref`` method already uses. Nothing is
fitted except the memory itself, so enrolling a fabric takes seconds on a laptop.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

from training.fault.methods.selfref import GRID, IMAGENET_MEAN, IMAGENET_STD, TILE, SelfReference

#: Patches kept per layer. 20k x 768 x fp16 is ~30 MB per layer and keeps a tile under ~1 s on CPU.
MAX_BANK = 20_000
MEMORY_FILE = "memory.npz"


def nearest_distance(query: torch.Tensor, bank: torch.Tensor, k: int = 1, chunk: int = 8192):
    """query (P, D), bank (N, D), L2-normalised -> (P,) mean cosine distance to the k nearest."""
    if bank.shape[0] < k:
        raise ValueError(f"memory has {bank.shape[0]} patches, fewer than k={k}")
    best = None
    for start in range(0, bank.shape[0], chunk):
        sim = query @ bank[start : start + chunk].T
        top = sim.topk(min(k, sim.shape[1]), dim=1).values
        best = top if best is None else torch.cat([best, top], dim=1).topk(k, dim=1).values
    return 1.0 - best.mean(1)


class FabricMemory:
    """Method protocol of ``training.fault.bench``: ``fit(good_tiles)`` then ``score_tiles``."""

    name = "memory_vitb"

    def __init__(
        self,
        encoder_file=None,
        device=None,
        layers=(5, 8, 11),
        k=1,
        max_bank=MAX_BANK,
        rotations=False,
        batch_size=16,
        seed=2026,
    ):
        self._ref = SelfReference(
            encoder_file=encoder_file, device=device, layers=layers, batch_size=batch_size
        )
        self.device = self._ref.device
        self.layers = tuple(layers)
        self.k = int(k)
        self.max_bank = int(max_bank)
        self.rotations = bool(rotations)
        self.batch_size = int(batch_size)
        self.seed = int(seed)
        self.bank: torch.Tensor | None = None  # (L, N, D), L2-normalised, float32

    # -- encoding -----------------------------------------------------------------------------
    def _tokens(self, tiles: list[np.ndarray]) -> torch.Tensor:
        """(B, L, P, D) patch tokens for TILE x TILE x 3 uint8 tiles."""
        for t in tiles:
            if t.shape != (TILE, TILE, 3):
                raise ValueError(f"FabricMemory expects {TILE}x{TILE}x3 tiles, got {t.shape}")
        mean = torch.tensor(IMAGENET_MEAN, device=self.device).view(1, 3, 1, 1)
        std = torch.tensor(IMAGENET_STD, device=self.device).view(1, 3, 1, 1)
        out = []
        for start in range(0, len(tiles), self.batch_size):
            x = torch.from_numpy(np.stack(tiles[start : start + self.batch_size])).to(self.device)
            x = (x.permute(0, 3, 1, 2).float().div_(255.0) - mean) / std
            out.append(self._ref._tokens(x).float())
        return torch.cat(out, dim=0)

    # -- memory -------------------------------------------------------------------------------
    def fit(self, train: list[np.ndarray]) -> None:
        """Build the memory from good tiles. ``rotations`` adds 90/180/270 degree copies, which
        helps with one or two photos but also forgives faults that are only wrong in direction."""
        if not train:
            raise ValueError("FabricMemory.fit needs at least one good tile")
        tiles = list(train)
        if self.rotations:
            tiles += [np.ascontiguousarray(np.rot90(t, r)) for t in train for r in (1, 2, 3)]
        tok = self._tokens(tiles)  # (B, L, P, D)
        B, L, P, D = tok.shape
        flat = tok.permute(1, 0, 2, 3).reshape(L, B * P, D)
        if flat.shape[1] > self.max_bank:
            g = torch.Generator().manual_seed(self.seed)
            keep = torch.randperm(flat.shape[1], generator=g)[: self.max_bank].to(flat.device)
            flat = flat[:, keep]
        self.bank = F.normalize(flat, dim=-1)

    def score_tiles(self, tiles: list[np.ndarray]) -> list[np.ndarray]:
        if self.bank is None:
            raise RuntimeError("FabricMemory has no memory: call fit() or load() first")
        if not tiles:
            return []
        tok = self._tokens(tiles)
        out = []
        for t in tok:  # (L, P, D)
            d = torch.zeros(t.shape[1], device=t.device)
            for layer in range(t.shape[0]):
                q = F.normalize(t[layer], dim=-1)
                d += nearest_distance(q, self.bank[layer].to(q.device), self.k) / t.shape[0]
            m = d.reshape(GRID, GRID)
            up = F.interpolate(
                m[None, None], size=(TILE, TILE), mode="bilinear", align_corners=False
            )
            out.append(up[0, 0].float().cpu().numpy())
        return out

    # -- persistence --------------------------------------------------------------------------
    def save(self, folder: Path) -> Path:
        if self.bank is None:
            raise RuntimeError("nothing to save: call fit() first")
        folder = Path(folder)
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / MEMORY_FILE
        np.savez_compressed(
            path,
            bank=self.bank.cpu().numpy().astype(np.float16),
            meta=np.array(json.dumps({"layers": list(self.layers), "k": self.k})),
        )
        return path

    def load(self, path: Path) -> None:
        with np.load(Path(path)) as z:
            meta = json.loads(str(z["meta"]))
            if tuple(meta["layers"]) != self.layers:
                raise ValueError(
                    f"memory was built from layers {meta['layers']}, not {self.layers}"
                )
            self.bank = torch.from_numpy(z["bank"].astype(np.float32)).to(self.device)
