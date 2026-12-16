"""Enrolment audit: hold back an enrolment photo that shows something the other photos do not.

The few-shot memory (``methods/memory.py``) scores a patch by its distance to the nearest patch of
the enrolment photos. One photo of faulty cloth among them is enough to make that fault "normal",
and if it lands among the calibration photos it also lifts the threshold for every fault.

Good cloth repeats itself: every patch of a good photo has a close match in the other good photos.
A fault does not. So before the memory is built, every enrolment photo is scored against the
others, and a patch counts as supported only if at least ``m`` *other* photos hold a close match
(its distance is the m-th smallest of its per-photo distances). With ``m = 1`` this is a plain
leave-one-out check; ``m = 2`` means an attacker must plant the same fault in at least three photos
before any of them looks normal. A photo whose worst patch is far above the other photos' worst
patches (median + ``c`` robust spreads) is held back for a person to look at.

Everything here works on per-photo nearest-neighbour similarities, so the Kaggle study can run
thousands of enrolments from one pass of the encoder:

``S[q, p, e, l]`` = highest cosine similarity between patch ``p`` of photo ``q`` and any patch of
photo ``e`` at encoder layer ``l``. The memory's patch distance for a set of memory photos ``M`` is
``mean_l(1 - max_{e in M} S[q, p, e, l])``, exactly what ``FabricMemory`` computes with ``k = 1``.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

#: Defaults chosen on MVTec AD textures (development set) by ``kaggle/poison_study``; see
#: ``docs/POISONED_ENROLMENT.md`` for the numbers on held-out WFDD.
DEFAULT_M = 2
DEFAULT_C = 3.0  # chosen on MVTec AD textures in the 2026-12-16 full study
#: The robust spread never counts as less than this share of the median, so a set of nearly
#: identical photos does not flag ordinary variation.
REL_FLOOR = 0.05
MAD_SCALE = 1.4826


@dataclass(frozen=True)
class AuditResult:
    scores: np.ndarray  # (n,) worst-patch support distance per photo
    flagged: np.ndarray  # (n,) bool
    cutoff: float
    m: int
    c: float

    def kept(self) -> list[int]:
        return [i for i, f in enumerate(self.flagged) if not f]

    def to_json(self) -> dict:
        return {
            "m": self.m,
            "c": self.c,
            "cutoff": round(float(self.cutoff), 6),
            "scores": [round(float(s), 6) for s in self.scores],
            "held_back": [i for i, f in enumerate(self.flagged) if f],
        }


def patch_distances(S: np.ndarray, members) -> np.ndarray:
    """S (Q, P, E, L), members: column indices -> (Q, P) memory patch distance (k = 1)."""
    members = list(members)
    if not members:
        raise ValueError("the memory needs at least one photo")
    best = S[:, :, members, :].astype(np.float32).max(axis=2)  # (Q, P, L)
    return (1.0 - best).mean(axis=-1)


def image_scores(S: np.ndarray, members) -> np.ndarray:
    """(Q,) image score = worst patch, as the served model takes the max of the fault map."""
    return patch_distances(S, members).max(axis=1)


def support_scores(S_self: np.ndarray, cols, m: int = DEFAULT_M) -> np.ndarray:
    """S_self (n, P, E, L): rows are the enrolment photos; ``cols[i]`` is photo i's own column.
    Returns (n,) worst-patch distance to the m-th nearest *other* enrolment photo."""
    cols = list(cols)
    n = len(cols)
    if n < m + 1:
        raise ValueError(f"an audit with m={m} needs at least {m + 1} photos, got {n}")
    out = np.empty(n, dtype=np.float64)
    for i in range(n):
        others = [c for j, c in enumerate(cols) if j != i]
        d = (1.0 - S_self[i][:, others, :].astype(np.float32)).mean(axis=-1)  # (P, n-1)
        d_m = np.partition(d, m - 1, axis=1)[:, m - 1] if d.shape[1] > 1 else d[:, 0]
        out[i] = float(d_m.max())
    return out


def flag_outliers(
    scores: np.ndarray, c: float = DEFAULT_C, rel_floor: float = REL_FLOOR
) -> tuple[np.ndarray, float]:
    """Flag scores above median + c * max(MAD spread, rel_floor * median).

    Returns (flags, cutoff)."""
    scores = np.asarray(scores, dtype=np.float64)
    med = float(np.median(scores))
    spread = max(MAD_SCALE * float(np.median(np.abs(scores - med))), rel_floor * abs(med))
    cutoff = med + c * spread
    return scores > cutoff, cutoff


def audit_from_similarities(
    S_self: np.ndarray, cols, m: int = DEFAULT_M, c: float = DEFAULT_C
) -> AuditResult:
    m_eff = max(1, min(m, len(cols) - 1))
    scores = support_scores(S_self, cols, m_eff)
    flags, cutoff = flag_outliers(scores, c)
    return AuditResult(scores=scores, flagged=flags, cutoff=cutoff, m=m_eff, c=float(c))


# -- production: from FabricMemory tokens ------------------------------------------------------
def photo_similarities(tokens_per_photo, chunk: int = 4096) -> np.ndarray:
    """tokens_per_photo: list of (L, P_i, D) float tensors (all tiles of one photo, patches
    concatenated). Returns S (n, Pmax, n, L) with rows padded by repeating the photo's first patch
    row, which never changes a max. Needs torch."""
    import torch
    import torch.nn.functional as F

    toks = [F.normalize(t.float(), dim=-1) for t in tokens_per_photo]
    n = len(toks)
    L = toks[0].shape[0]
    pmax = max(t.shape[1] for t in toks)
    S = np.empty((n, pmax, n, L), dtype=np.float32)
    for q, tq in enumerate(toks):
        for e, te in enumerate(toks):
            for layer in range(L):
                a, b = tq[layer], te[layer]
                best = torch.empty(a.shape[0])
                for s in range(0, a.shape[0], chunk):
                    best[s : s + chunk] = (a[s : s + chunk] @ b.T).max(dim=1).values.cpu()
                row = best.numpy()
                if row.shape[0] < pmax:
                    row = np.concatenate([row, np.repeat(row[:1], pmax - row.shape[0])])
                S[q, :, e, layer] = row
    return S


def audit_photos(method, photos_tiles, m: int = DEFAULT_M, c: float = DEFAULT_C) -> AuditResult:
    """Audit enrolment photos with a ``FabricMemory`` (its encoder). ``photos_tiles``: one list of
    TILE x TILE x 3 uint8 tiles per photo."""
    tokens = []
    for tiles in photos_tiles:
        tok = method._tokens(list(tiles))  # (T, L, P, D)
        T, L, P, D = tok.shape
        tokens.append(tok.permute(1, 0, 2, 3).reshape(L, T * P, D))
    S = photo_similarities(tokens)
    return audit_from_similarities(S, list(range(len(tokens))), m=m, c=c)
