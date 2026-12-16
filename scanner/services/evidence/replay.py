"""Has this fabric photo been used before? Replay detection for QC evidence.

The cheapest way to pass a bad roll is to submit photos of a good one: an old photo again, a
crop of it, or a phone shot of it on a screen. A global look-alike test cannot catch this on
fabric, because every photo of one cloth looks the same at a glance (two different metres of
the same grey cloth are near neighbours for a perceptual hash or a DINOv2 embedding). What
differs between two metres is where each slub, knot and uneven pick sits. So the fingerprint
keeps local SIFT features of the weave, and two photos match when many of those features line
up under one camera move (a RANSAC homography), which a different metre of the same cloth does
not give.

``fingerprint`` keeps up to ``MAX_FEATURES`` RootSIFT features (about 70 kB as float16);
``match`` returns how many line up. ``REPLAY_INLIERS`` is the default cut-off; the replay study
(training/evidence/replay_study.py) measures where it sits for honest and replayed photos.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

#: Long side the photo is resized to before features are found (keeps a 12 MP photo fast and
#: makes the feature scale comparable between a phone photo and a stored one).
WORK_PX = 1024
MAX_FEATURES = 1000
#: Lowe's ratio test: keep a match only when it is clearly better than the second best.
RATIO = 0.8
RANSAC_PX = 6.0
#: Floor for the number of agreeing features that marks a replay, used until a fabric has enough
#: stored photos for its own cut-off (``cut_for_fabric``).
REPLAY_INLIERS = 25
#: A fabric's own cut-off is FABRIC_ALPHA x the most features two of its different stored photos
#: share. Printed and grid cloth share many by pattern alone, plain cloth almost none, so one
#: number for all fabrics fails (docs/REPLAY_DETECTION.md). 2.0 was chosen on MVTec AD textures.
FABRIC_ALPHA = 2.0


@dataclass(frozen=True)
class Fingerprint:
    points: np.ndarray  # (N, 2) float32, in WORK_PX coordinates
    descriptors: np.ndarray  # (N, 128) float16, RootSIFT (L2-normalised)
    size: tuple[int, int]  # (height, width) after resizing

    def to_npz(self) -> dict:
        return {
            "points": self.points,
            "descriptors": self.descriptors,
            "size": np.array(self.size, np.int32),
        }

    @classmethod
    def from_npz(cls, d) -> Fingerprint:
        return cls(
            np.asarray(d["points"], np.float32),
            np.asarray(d["descriptors"], np.float16),
            tuple(int(v) for v in d["size"]),
        )


def _gray(image: np.ndarray) -> np.ndarray:
    import cv2

    img = np.asarray(image)
    if img.ndim == 3:
        img = cv2.cvtColor(img[..., :3].astype(np.uint8), cv2.COLOR_RGB2GRAY)
    img = img.astype(np.uint8)
    h, w = img.shape
    s = WORK_PX / max(h, w)
    if s < 1:
        img = cv2.resize(img, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)
    # Equalise locally so a dim or washed-out reshoot finds the same yarn features.
    return cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(img)


def fingerprint(image: np.ndarray, max_features: int = MAX_FEATURES) -> Fingerprint:
    """Local weave features of an RGB or grey photo."""
    import cv2

    gray = _gray(image)
    sift = cv2.SIFT_create(nfeatures=max_features)
    kps, desc = sift.detectAndCompute(gray, None)
    if desc is None or not kps:
        return Fingerprint(
            np.zeros((0, 2), np.float32), np.zeros((0, 128), np.float16), gray.shape[:2]
        )
    desc = desc / (desc.sum(1, keepdims=True) + 1e-7)  # RootSIFT
    desc = np.sqrt(desc)
    desc /= np.linalg.norm(desc, axis=1, keepdims=True) + 1e-7
    pts = np.array([k.pt for k in kps], np.float32)
    return Fingerprint(pts, desc.astype(np.float16), gray.shape[:2])


def match(a: Fingerprint, b: Fingerprint) -> int:
    """Number of features of ``a`` and ``b`` that agree under one homography (0 if none)."""
    import cv2

    if len(a.points) < 8 or len(b.points) < 8:
        return 0
    da, db = a.descriptors.astype(np.float32), b.descriptors.astype(np.float32)
    pairs = cv2.BFMatcher(cv2.NORM_L2).knnMatch(da, db, k=2)
    good = [p[0] for p in pairs if len(p) == 2 and p[0].distance < RATIO * p[1].distance]
    if len(good) < 8:
        return 0
    src = a.points[[m.queryIdx for m in good]]
    dst = b.points[[m.trainIdx for m in good]]
    _, mask = cv2.findHomography(src, dst, cv2.RANSAC, RANSAC_PX, maxIters=2000, confidence=0.995)
    return 0 if mask is None else int(mask.sum())


def cut_for_fabric(
    stored: list[Fingerprint], alpha: float = FABRIC_ALPHA, floor: int = REPLAY_INLIERS
) -> int:
    """Replay cut-off for one fabric from its own earlier photos (at least ``floor``)."""
    shared = [match(a, b) for i, a in enumerate(stored) for b in stored[i + 1 :]]
    return max(floor, int(round(alpha * max(shared)))) if shared else floor


def find_replays(
    query: Fingerprint, stored: dict[str, Fingerprint], min_inliers: int = REPLAY_INLIERS
) -> list[tuple[str, int]]:
    """Stored records whose photo the query repeats, most agreeing features first."""
    hits = [(key, match(query, fp)) for key, fp in stored.items()]
    return sorted([h for h in hits if h[1] >= min_inliers], key=lambda h: -h[1])
