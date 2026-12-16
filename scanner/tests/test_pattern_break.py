"""The no-reference fault check (services/vision/pattern_break.py) on synthetic photos.

The photos come from tests/fault_bench.py: drawn cloth, not camera photos. These tests pin
behaviour that must hold; the measured rates are in docs/pattern_break_eval.md.
"""

import pytest

from services.vision.fault import add_pattern_check
from services.vision.pattern_break import THRESHOLD, pattern_break
from services.vision.predictor import FaultOutput, FaultRegion
from tests.fault_bench import make_photo

SIZE = (1200, 900)


def _photo(kind, seed, defect=None):
    return make_photo(kind, seed, defect, size=SIZE)[0]


def _clean_tee(seed):
    return _photo("jersey_tshirt", seed)


@pytest.mark.parametrize("seed", [1000, 1001, 1002])
def test_a_clean_knit_tshirt_photo_has_no_fault(seed):
    # The photo Anas sent: plain cotton jersey with no fault in it.
    pb = pattern_break(_clean_tee(seed))
    assert pb.usable and not pb.is_fault, pb.score


def test_a_hole_in_a_tshirt_is_found_and_boxed():
    pb = pattern_break(_photo("jersey_tshirt", 1000, "hole"))
    assert pb.is_fault and pb.score > THRESHOLD
    assert any(b.score > THRESHOLD for b in pb.breaks)


def test_a_tiny_crop_is_not_judged():
    img = _clean_tee(1000)[:60, :60]
    pb = pattern_break(img)
    assert not pb.usable and not pb.is_fault and pb.reason


def _self_relative(is_fault=False):
    return FaultOutput(0.3, is_fault, 0.5, (), None, "fault-1", None, "self_relative")


def test_trained_results_are_left_alone():
    trained = FaultOutput(0.3, False, 0.5, (), None, "fault-1", None, "trained")
    assert add_pattern_check(trained, _clean_tee(1000), None) is trained


def test_the_check_marks_a_hole_as_a_hint_not_a_fault():
    # 22% of clean real photos were flagged by this check: alone it is a hint, never a fault.
    out = add_pattern_check(_self_relative(), _photo("jersey_tshirt", 1000, "hole"), None)
    assert out.pattern_score > out.pattern_threshold
    assert not out.is_fault and out.regions == ()
    assert out.hints and all(r.found_by == "pattern" for r in out.hints)


def test_the_model_s_own_fault_is_kept_and_hints_never_cover_it():
    spot = FaultRegion((0.0, 0.0, 1.0, 1.0), 0.9)
    base = FaultOutput(0.9, True, 0.5, (spot,), None, "fault-1", None, "self_relative")
    out = add_pattern_check(base, _photo("jersey_tshirt", 1000, "hole"), None)
    assert out.is_fault and [r.found_by for r in out.regions] == ["model"]
    assert out.hints == ()  # every break touches the model's whole-photo spot


def test_the_check_keeps_a_clean_tshirt_clean():
    out = add_pattern_check(_self_relative(), _clean_tee(1000), None)
    assert not out.is_fault and out.regions == () and out.pattern_score is not None
