"""The fault check's plain answer (services/vision/fault_verdict.py): logic only, fakes."""

import pytest

from services.vision.fault import SMALL_REASON
from services.vision.fault_verdict import RETAKE_TEXT, fault_verdict
from services.vision.predictor import FaultOutput, FaultRegion

GOOD = {"blur": 800.0, "exposure": "ok", "framing": "ok"}


def _f(is_fault=False, reference="trained", skipped=None, regions=(), pattern=None, hints=()):
    return FaultOutput(
        0.4, is_fault, 0.5, regions, None, "f-1", skipped, reference, pattern, None, hints
    )


def test_no_fault_model_says_nothing():
    assert fault_verdict(None, GOOD) is None


def test_clean_trained_fabric_is_no_fault_with_high_confidence():
    v = fault_verdict(_f(), GOOD)
    assert (v.verdict, v.confidence, v.text) == ("no_fault", "high", "No faults found.")
    assert v.note is None


def test_clean_unfamiliar_fabric_is_still_an_answer():
    v = fault_verdict(_f(reference="self_relative", pattern=0.6), GOOD)
    assert v.verdict == "no_fault" and v.confidence == "medium"
    assert "eye" not in v.text and "missed" in v.note
    assert len(v.checked_by) == 2


@pytest.mark.parametrize("reference", ["trained", "self_relative"])
def test_a_spot_is_a_possible_fault(reference):
    regions = (FaultRegion((0, 0, 0.1, 0.1), 0.9), FaultRegion((0.5, 0.5, 0.6, 0.6), 0.8))
    v = fault_verdict(_f(True, reference, regions=regions), GOOD)
    assert v.verdict == "possible_fault" and "2 spots" in v.text and v.confidence is None


@pytest.mark.parametrize(
    ("quality", "key"),
    [
        ({"blur": 800.0, "exposure": "under"}, "dark"),
        ({"blur": 800.0, "exposure": "over"}, "bright"),
        ({"blur": 2.0, "exposure": "ok"}, "blurred"),
        ({"blur": 800.0, "exposure": "ok", "framing": "too_small"}, "too_far"),
    ],
)
def test_a_poor_photo_gets_a_retake_that_says_what_to_fix(quality, key):
    v = fault_verdict(_f(), quality)
    assert v.verdict == "retake" and v.text == RETAKE_TEXT[key]
    assert v.retake_reasons == (RETAKE_TEXT[key],)


def test_a_clear_fault_on_a_poor_photo_is_still_reported():
    regions = (FaultRegion((0, 0, 0.1, 0.1), 0.9),)
    v = fault_verdict(_f(True, regions=regions), {"blur": 800.0, "exposure": "under"})
    assert v.verdict == "possible_fault" and v.retake_reasons == (RETAKE_TEXT["dark"],)


def test_cloth_too_small_for_the_check_says_move_closer():
    v = fault_verdict(_f(skipped=SMALL_REASON, reference=None), GOOD)
    assert v.verdict == "retake" and v.text == RETAKE_TEXT["too_far"]


def test_a_check_that_could_not_run_says_why():
    v = fault_verdict(_f(skipped="model failed", reference=None), GOOD)
    assert v.verdict == "not_checked" and "model failed" in v.text


def test_several_problems_are_all_listed():
    v = fault_verdict(_f(), {"blur": 1.0, "exposure": "over", "framing": "too_small"})
    assert v.retake_reasons == (
        RETAKE_TEXT["bright"],
        RETAKE_TEXT["blurred"],
        RETAKE_TEXT["too_far"],
    )


HINT = FaultRegion((0.2, 0.2, 0.3, 0.3), 2.5, found_by="pattern")


def test_pattern_hints_alone_never_make_a_possible_fault():
    v = fault_verdict(_f(reference="self_relative", pattern=2.5, hints=(HINT, HINT)), GOOD)
    assert v.verdict == "no_fault" and v.confidence == "medium"
    assert v.text == (
        "No faults found. Worth a quick look: the weave changes in 2 spots, marked on the photo."
    )


def test_a_model_fault_with_hints_mentions_both():
    regions = (FaultRegion((0, 0, 0.1, 0.1), 0.9),)
    v = fault_verdict(_f(True, "self_relative", regions=regions, hints=(HINT,)), GOOD)
    assert v.verdict == "possible_fault"
    assert v.text.startswith("Possible fault: one spot") and "in one spot, marked" in v.text


def test_hints_on_a_poor_photo_still_ask_for_a_retake():
    v = fault_verdict(_f(reference="self_relative", hints=(HINT,)), {"blur": 2.0})
    assert v.verdict == "retake"
