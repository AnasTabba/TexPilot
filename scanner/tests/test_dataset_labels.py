"""Unified defect labels: per-source tables, insensitive matching, fallbacks to 'other'."""

from training.fault.dataset.labels import (
    CLASS_DESCRIPTIONS,
    GOOD,
    OTHER,
    SOURCE_TABLES,
    UNIFIED_CLASSES,
    LabelMapper,
    lookup,
    norm,
)


def test_norm_is_case_space_dash_and_plural_insensitive() -> None:
    assert norm("Needle Mark") == norm("needle_mark") == norm("NEEDLE-MARKS") == "needle_mark"
    assert norm("  Stains ") == "stain"
    assert norm("Defect-free") == "defect_free"
    assert norm("glass") == "glass"  # double s is not a plural


def test_every_table_value_is_a_unified_class_or_good() -> None:
    allowed = set(UNIFIED_CLASSES) | {GOOD}
    for table in SOURCE_TABLES.values():
        assert set(table.values()) <= allowed
    assert set(CLASS_DESCRIPTIONS) == set(UNIFIED_CLASSES)
    assert UNIFIED_CLASSES[-1] == OTHER


def test_aitex_codes_follow_the_paper_table() -> None:
    expected = {
        "002": "broken_yarn",  # broken end
        "006": "broken_yarn",  # broken yarn
        "010": "broken_yarn",  # broken pick
        "016": "misweave",  # weft curling
        "019": "contamination",  # fuzzy ball
        "022": "broken_yarn",  # cut selvage
        "023": "fold_crease",  # crease
        "025": "slub_knot",  # warp ball
        "027": "slub_knot",  # knots
        "029": "contamination",  # contamination
        "030": "slub_knot",  # nep
        "036": "misweave",  # weft crack
    }
    for code, cls in expected.items():
        assert lookup("aitex", code) == cls
    assert lookup("aitex", "000") == GOOD


def test_source_names_map_as_expected() -> None:
    assert lookup("mvtec", "metal_contamination") == "contamination"
    assert lookup("mvtec", "color") == "stain"
    assert lookup("wfdd", "flecked") == "stain"
    assert lookup("wfdd", "defect") == OTHER
    assert lookup("fabrid", "Needle Mark") == "hole"
    assert lookup("fabrid", "Missing Yarn") == "broken_yarn"
    assert lookup("fabrid", "Defect-free") == GOOD
    assert lookup("mendeley_663j", "Lines") == "fold_crease"
    assert lookup("mendeley_663j", "Horizontal") == "misweave"
    # generic synonyms and unified names work for any source, including the factory folder
    assert lookup("factory", "Oil Stain") == "stain"
    assert lookup("factory", "slub_knot") == "slub_knot"
    assert lookup("factory", "Good") == GOOD
    assert lookup("factory", "non-defective") == GOOD
    assert lookup("factory", "banana") is None


def test_mapper_counts_fallbacks_and_mappings() -> None:
    m = LabelMapper()
    assert m.map("factory", "Banana") == OTHER
    assert m.map("factory", "Banana") == OTHER
    assert m.map("factory", "hole") == "hole"
    assert m.fallback_report() == {"factory": {"Banana": 2}}
    assert m.mapping_report() == {"factory": {"Banana": OTHER, "hole": "hole"}}
