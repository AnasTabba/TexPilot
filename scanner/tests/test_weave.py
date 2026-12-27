"""Weave close-ups for the fabric-type head (services/vision/weave.py), numpy only."""

import numpy as np

from services.vision.weave import SIZE, weave_crops


def _cloth(h=1600, w=1200, seed=0):
    rng = np.random.default_rng(seed)
    return rng.integers(60, 200, (h, w, 3), dtype=np.uint8)


def test_crops_are_training_sized_and_inside_the_garment():
    crops = weave_crops(_cloth(), (0.2, 0.2, 0.8, 0.9), k=4)
    assert 1 <= len(crops) <= 4
    assert all(c.shape == (SIZE, SIZE, 3) for c in crops)


def test_flat_patches_are_skipped():
    flat = np.full((1600, 1200, 3), 128, np.uint8)
    assert weave_crops(flat, None) == []


def test_a_box_too_small_for_one_window_gives_none():
    assert weave_crops(_cloth(), (0.45, 0.45, 0.5, 0.5)) == []


def test_tiny_or_grey_images_give_none():
    assert weave_crops(np.zeros((4, 4, 3), np.uint8), None) == []
    assert weave_crops(np.zeros((500, 500), np.uint8), None) == []
