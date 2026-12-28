"""Fabric family first, and answer sets with a coverage guarantee, for the fabric-type head.

Family: the 24 fabric types fall into groups that look alike up close (scanner/docs/
fabric-weak-classes-2026-12-28.md, section 3). Summing the head's probabilities per family gives
an answer that is right far more often than the exact type (57% -> 67% on test products), so a
scan can say "sheer family, most likely chiffon" even when the exact type is unsure.

Answer set: split conformal prediction (Vovk et al.; Angelopoulos & Bates, "A Gentle
Introduction to Conformal Prediction", 2021). On held-out photos the training run finds the
cut-off q such that the set {types with probability >= 1 - q} holds the true type on at least
90% of new photos from the same source. The cut-off belongs to one head and one way of looking
(whole photo, or k weave close-ups), so it is keyed by the head's digest and the view; with no
matching entry a scan gets no set, never a set with a guarantee it doesn't have.
"""

from __future__ import annotations

import numpy as np

#: Fabric types that look alike up close. Types not listed are their own family.
FAMILIES: dict[str, tuple[str, ...]] = {
    "sheer": ("chiffon", "georgette", "organza", "net"),
    "shiny": ("satin", "silk"),
    "light cotton": ("lawn", "cambric", "cotton"),
    "winter weave": ("khaddar", "karandi", "marina", "slub"),
    "patterned weave": ("jacquard", "dobby"),
    "knit": ("jersey", "fleece"),
}
FAMILY_OF = {c: fam for fam, members in FAMILIES.items() for c in members}

#: Coverage the answer sets are calibrated for.
COVERAGE = 0.9

#: head digest -> view ("whole", "crops4", "crops2" ...) -> cut-off q, from the fabric run's
#: served-head check (training/pk_fabric/eval_served.py, report in docs/pk-fabric/<run>).
CALIBRATION: dict[str, dict[str, float]] = {}


def family_of(fabric: str) -> str:
    return FAMILY_OF.get(fabric, fabric)


def family_probs(probs: np.ndarray, classes) -> dict[str, float]:
    """Probability of each family: the sum over its types."""
    out: dict[str, float] = {}
    for c, p in zip(classes, probs, strict=True):
        f = family_of(c)
        out[f] = out.get(f, 0.0) + float(p)
    return out


def top_family(probs: np.ndarray, classes) -> tuple[str, float, list[str]]:
    """(family, its probability, its types present in this head)."""
    fp = family_probs(probs, classes)
    fam = max(fp, key=lambda f: (fp[f], f))
    return fam, min(fp[fam], 1.0), [c for c in classes if family_of(c) == fam]


def answer_set(probs: np.ndarray, classes, q: float) -> list[str]:
    """Types with probability >= 1 - q, most likely first; never empty (the top type at least,
    which can only raise coverage)."""
    order = np.argsort(-probs, kind="stable")
    keep = [classes[i] for i in order if probs[i] >= 1.0 - q]
    return keep or [classes[order[0]]]


def calibration_q(scores: np.ndarray, coverage: float = COVERAGE) -> float:
    """Split-conformal cut-off from calibration scores 1 - p(true type): the
    ceil((n + 1) * coverage) / n empirical quantile (1.0 when n is too small to promise it)."""
    n = len(scores)
    k = int(np.ceil((n + 1) * coverage))
    if n == 0 or k > n:
        return 1.0
    return float(np.sort(scores)[k - 1])


def calibrated_q(digest: str | None, view: str | None) -> float | None:
    if not digest or not view:
        return None
    return CALIBRATION.get(digest, {}).get(view)
