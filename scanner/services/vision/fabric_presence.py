"""Linear fabric-presence probe on scanner-v8's whole-photo DINOv2 features."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np

WEIGHTS = Path(__file__).with_suffix(".npz")


def backbone_fingerprint(backbone: dict) -> str:
    return hashlib.sha256(json.dumps(backbone, sort_keys=True).encode()).hexdigest()


@dataclass(frozen=True)
class FabricPresence:
    weights: np.ndarray
    bias: float
    threshold: float

    def keeps(self, features: np.ndarray) -> bool:
        vector = features[0]
        norm = float(np.linalg.norm(vector))
        if not np.isfinite(norm) or norm == 0:
            raise ValueError("Invalid fabric-presence embedding")
        score = float(vector @ self.weights) / norm + self.bias
        return score >= self.threshold


def load_fabric_presence(backbone: dict) -> FabricPresence:
    with np.load(WEIGHTS, allow_pickle=False) as saved:
        if saved["backbone_sha256"].item() != backbone_fingerprint(backbone):
            raise ValueError("Fabric-presence weights require the scanner-v8 backbone transform")
        weights = saved["weights"]
        bias = float(saved["bias"].item())
        threshold = float(saved["threshold"].item())
    if weights.shape != (1536,) or not np.isfinite(weights).all():
        raise ValueError("Invalid fabric-presence weights")
    if not np.isfinite(bias) or not np.isfinite(threshold):
        raise ValueError("Invalid fabric-presence bias or cutoff")
    return FabricPresence(weights, bias, threshold)
