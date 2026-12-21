"""The rule comparison for the pattern check (scripts/pattern_rule_search.py)."""

import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "pattern_rule_search", Path(__file__).resolve().parents[1] / "scripts/pattern_rule_search.py"
)
prs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prs)


def _c(**top):
    return {n: [top.get(n, 0.0), 0.0] for n in prs.CH}


def test_today_s_rule_is_the_strongest_channel():
    assert prs.RULES["max (today)"](_c(L=3.0, N=5.0)) == 5.0
    assert prs.RULES["max without N"](_c(L=3.0, N=5.0)) == 3.0
    assert prs.RULES["second channel (two must agree)"](_c(L=3.0, N=5.0)) == 3.0


def test_the_threshold_is_never_chosen_on_the_source_it_grades():
    # Source "a" is noisy; "b" and "c" are quiet. Each is graded by a threshold from the others.
    rows = []
    for src, clean_score in (("a", 9.0), ("b", 1.0), ("c", 1.0)):
        rows += [{"source": src, "label": 0, "r": clean_score} for _ in range(20)]
        rows += [{"source": src, "label": 1, "r": 10.0} for _ in range(20)]
    fa, fl = prs.held_out(rows, "r", 0.05)
    assert fa == 20 / 60  # source a's clean photos all exceed the quiet sources' threshold
    assert fl == 1.0
