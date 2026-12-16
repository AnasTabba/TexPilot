"""Replay detection of QC photos (services/evidence/replay.py) and its study protocol."""

import numpy as np
import pytest

cv2 = pytest.importorskip("cv2")

from services.evidence import replay  # noqa: E402
from tests.fabric_sim import render  # noqa: E402
from training.evidence import replay_study as rs  # noqa: E402


@pytest.fixture(scope="module")
def cloth():
    g = render("plain", 60, 50, 120, size=1200, jitter=0.6, thick=0.3, seed=3, noise=6)
    return np.repeat(g[..., None], 3, axis=2)


def test_a_reused_photo_matches_and_another_metre_of_the_same_cloth_does_not(cloth):
    a, b = cloth[:600, :600], cloth[600:, 600:]
    fa, fb = replay.fingerprint(a), replay.fingerprint(b)
    # Synthetic cloth has only pixel-scale irregularity, so blur and screen copies are left to
    # the study on real photos; geometric and lighting changes must already work here.
    for t in ("crop", "turn_zoom", "light"):
        q = replay.fingerprint(rs.alter(a, t, 1))
        same, other = replay.match(q, fa), replay.match(q, fb)
        assert same >= replay.REPLAY_INLIERS, (t, same)
        assert other < replay.REPLAY_INLIERS, (t, other)
    hits = replay.find_replays(replay.fingerprint(rs.alter(a, "crop", 2)), {"A": fa, "B": fb})
    assert [h[0] for h in hits] == ["A"]


def test_fingerprint_round_trips_and_handles_a_blank_photo():
    blank = np.full((300, 300, 3), 128, np.uint8)
    fp = replay.fingerprint(blank)
    assert len(fp.points) == 0 and replay.match(fp, fp) == 0
    g = render("2/2 twill", 40, 40, 100, size=400, jitter=0.5, seed=1)
    fp = replay.fingerprint(g)
    back = replay.Fingerprint.from_npz(fp.to_npz())
    assert back.size == fp.size and np.array_equal(back.points, fp.points)


def test_alterations_are_deterministic_and_keep_an_image():
    img = np.random.default_rng(0).integers(0, 255, (200, 240, 3), dtype=np.uint8)
    for t in rs.TRANSFORMS:
        x, y = rs.alter(img, t, 7), rs.alter(img, t, 7)
        assert x.dtype == np.uint8 and x.ndim == 3 and min(x.shape[:2]) >= 90
        assert np.array_equal(x, y), t


def test_evaluate_scores_a_perfect_and_a_useless_method():
    good = np.eye(20) * 50 + np.random.default_rng(1).integers(0, 5, (20, 20))
    ev = rs.evaluate(good)
    assert ev["auroc"] == 1.0 and ev["top1"] == 1.0 and ev["caught_at_far"] == 1.0
    caught, flagged = rs.caught_at(good, 25)
    assert caught == 1.0 and flagged == 0.0
    flat = np.ones((10, 10))
    assert rs.evaluate(flat)["auroc"] == 0.5
    bits = rs.phash(img := np.zeros((64, 64, 3), np.uint8))
    assert bits.shape == (64,) and set(np.unique(bits)) <= {0, 1} and img.sum() == 0


def test_cut_for_fabric_rises_with_how_alike_the_fabric_is(cloth):
    a, b, c = cloth[:400, :400], cloth[400:800, 400:800], cloth[800:, 800:]
    plain = [replay.fingerprint(x) for x in (a, b, c)]
    assert replay.cut_for_fabric(plain) == replay.REPLAY_INLIERS  # unrelated metres share little
    assert replay.cut_for_fabric([]) == replay.REPLAY_INLIERS
    same = [replay.fingerprint(a), replay.fingerprint(rs.alter(a, "light", 3))]
    assert replay.cut_for_fabric(same) > 2 * replay.REPLAY_INLIERS  # near-duplicates raise it
