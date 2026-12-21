"""The no-reference fault check (services/vision/pattern_break.py) on synthetic photos.

The photos come from tests/fault_bench.py: drawn cloth, not camera photos. These tests pin
behaviour that must hold; the measured rates are in docs/pattern_break_eval.md.
"""

import numpy as np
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


def test_a_weak_break_is_not_a_hint(monkeypatch):
    # Above the check's own threshold but below the hint threshold: on real clean photos
    # breaks this weak are common, so they are not shown.
    import services.vision.pattern_break as pbm
    from services.vision.fault import HINT_THRESHOLD

    weak = pbm.Break((0.4, 0.4, 0.5, 0.5), (pbm.THRESHOLD + HINT_THRESHOLD) / 2)
    strong = pbm.Break((0.1, 0.1, 0.2, 0.2), HINT_THRESHOLD + 1.0)
    for breaks, n in (((weak,), 0), ((strong, weak), 1)):
        fake = pbm.PatternBreak(breaks[0].score, True, pbm.THRESHOLD, breaks, None, True)
        monkeypatch.setattr(pbm, "pattern_break", lambda *a, _f=fake, **k: _f)
        out = add_pattern_check(_self_relative(), _clean_tee(1000), None)
        assert len(out.hints) == n and out.pattern_threshold == HINT_THRESHOLD
        assert not out.is_fault and out.regions == ()


def test_each_channel_reports_its_two_strongest_regions():
    pb = pattern_break(_photo("jersey_tshirt", 1000, "hole"))
    assert set(pb.channels) == {"L", "a", "b", "E", "N", "R"}
    assert all(len(v) == 2 and v[0] >= v[1] >= 0 for v in pb.channels.values())
    assert max(v[0] for v in pb.channels.values()) == pytest.approx(pb.score, abs=0.01)


@pytest.mark.parametrize(
    "convert",
    [
        lambda a: a.astype(np.uint16) * 257,  # 16-bit PNG
        lambda a: a.astype(np.float32) / 255.0,  # float in 0..1
        lambda a: a.astype(np.float64),  # float in 0..255
    ],
    ids=["uint16", "float01", "float255"],
)
def test_other_pixel_types_are_judged_like_the_8_bit_photo(convert):
    for defect in (None, "hole"):
        img = _photo("jersey_tshirt", 1000, defect)
        want = pattern_break(img).score
        assert pattern_break(convert(img)).score == pytest.approx(want, abs=0.05)


def test_a_photo_of_nan_does_not_crash():
    pb = pattern_break(np.full((300, 300, 3), np.nan, np.float32))
    assert not pb.is_fault
