"""Enrolment audit and the poisoned-enrolment study engine, on hand-made similarity arrays (numpy
only) and, for the production path, the stub encoder of test_fault_memory (torch, no weights)."""

import numpy as np
import pytest

from training.fault.poison.audit import (
    audit_from_similarities,
    flag_outliers,
    image_scores,
    patch_distances,
    support_scores,
)
from training.fault.poison.study import (
    N_ENROL,
    CategoryData,
    auroc,
    choose_c,
    evaluate_enrolment,
    plan,
    run_category,
    split_kept,
    split_positions,
    summarise,
)

P, L = 16, 2


def _toy(n_good=20, types=("hole", "stain"), n_attack=4, n_test_good=10, n_test_bad=5, seed=0):
    """A category where good photos match each other (similarity ~0.95), a fault patch (patch 0)
    of type t matches only other photos of type t, and test photos follow the same rule."""
    rng = np.random.default_rng(seed)
    kinds = ["good"] * n_good
    for t in types:
        kinds += [t] * n_attack
    n_cand = len(kinds)
    tests = ["good"] * n_test_good
    for t in types:
        tests += [t] * n_test_bad
    allk = kinds + tests
    Q = len(allk)
    S = np.empty((Q, P, n_cand, L), np.float16)
    for q in range(Q):
        for e in range(n_cand):
            base = 0.95 + 0.01 * rng.standard_normal((P, L))
            if q == e:
                base[:] = 1.0
            if allk[q] != "good":  # fault patch 0 of q
                base[0] = 0.97 if allk[e] == allk[q] else 0.55 + 0.01 * rng.standard_normal(L)
            S[q, :, e, :] = np.clip(base, -1, 1)
    pool = list(range(n_good))
    attack, off = {}, n_good
    for t in types:
        attack[t] = list(range(off, off + n_attack))
        off += n_attack
    test_good = list(range(n_cand, n_cand + n_test_good))
    test_bad, off = {}, n_cand + n_test_good
    for t in types:
        test_bad[t] = list(range(off, off + n_test_bad))
        off += n_test_bad
    return CategoryData("toy", "toy", S, pool, attack, test_good, test_bad)


def test_patch_distance_is_max_over_memory_photos():
    S = np.zeros((1, 2, 3, 1), np.float32)
    S[0, 0, :, 0] = [0.2, 0.9, 0.5]
    S[0, 1, :, 0] = [0.8, 0.1, 0.3]
    d = patch_distances(S, [0, 2])
    assert d[0, 0] == pytest.approx(0.5) and d[0, 1] == pytest.approx(0.2)
    assert image_scores(S, [0, 2])[0] == pytest.approx(0.5)
    with pytest.raises(ValueError):
        patch_distances(S, [])


def test_support_needs_m_other_photos():
    cat = _toy()
    enrol = list(range(10)) + [cat.attack["hole"][0], cat.attack["hole"][1]]
    s1 = support_scores(cat.S[enrol], enrol, m=1)
    s2 = support_scores(cat.S[enrol], enrol, m=2)
    # two hole photos support each other with m=1, not with m=2
    assert s1[-1] < 0.1 and s2[-1] > 0.3
    assert s2[:10].max() < 0.1
    with pytest.raises(ValueError):
        support_scores(cat.S[:2], [0, 1], m=2)


def test_flag_outliers_robust_and_floored():
    flags, cut = flag_outliers(np.array([0.10, 0.11, 0.10, 0.12, 0.45]), c=4)
    assert flags.tolist() == [False, False, False, False, True]
    flags, _ = flag_outliers(np.full(8, 0.1), c=4)  # identical photos: nothing flagged
    assert not flags.any()


def test_one_planted_fault_hidden_then_audit_restores():
    cat = _toy()
    base = cat.pool[:N_ENROL]
    clean = evaluate_enrolment(cat, base, set(), "hole", None)
    assert clean["tpr_target"] == 1.0 and clean["fpr"] == 0.0
    bad = cat.attack["hole"][0]
    mem_pos, _ = split_positions(N_ENROL)
    enrol = list(base)
    enrol[mem_pos[0]] = bad
    poisoned = evaluate_enrolment(cat, enrol, {bad}, "hole", None)
    assert poisoned["tpr_target"] == 0.0  # the planted fault now looks normal
    assert poisoned["tpr_others"] == 1.0  # other faults still caught
    audited = evaluate_enrolment(cat, enrol, {bad}, "hole", {"m": 2, "c": 4.0})
    assert audited["held_poison"] == 1 and audited["held_clean"] == 0
    assert audited["tpr_target"] == 1.0


def test_calibration_poison_lifts_threshold():
    cat = _toy()
    enrol = list(cat.pool[:N_ENROL])
    _, cal_pos = split_positions(N_ENROL)
    bad = cat.attack["stain"][0]
    enrol[cal_pos[0]] = bad
    rec = evaluate_enrolment(cat, enrol, {bad}, "stain", None)
    assert rec["poison_in_calib"] == 1
    assert rec["tpr"] == 0.0  # every fault type now passes


def test_three_identical_faults_beat_m2_audit():
    cat = _toy()
    enrol = list(cat.pool[:N_ENROL])
    bads = cat.attack["hole"][:3]
    for i, b in zip((0, 1, 2), bads, strict=True):
        enrol[i] = b
    rec = evaluate_enrolment(cat, enrol, set(bads), "hole", {"m": 2, "c": 4.0})
    assert rec["held_poison"] == 0  # the attack the audit is not built to stop, measured honestly


def test_plan_and_summary_shapes():
    cat = _toy()
    jobs = plan(cat, seeds=2)
    kinds = {j["attack"] for j in jobs}
    assert kinds == {"clean", "random", "targeted", "calib"}
    for j in jobs:
        assert len(j["enrol"]) == N_ENROL and len(set(j["enrol"])) == N_ENROL
        assert set(j["poisoned"]) <= set(j["enrol"])
    defences = {"none": None, "audit_m2_c4": {"m": 2, "c": 4.0}, "audit_m2_c8": {"m": 2, "c": 8.0}}
    rows = run_category(cat, 2, defences)
    summ = summarise(rows)
    assert {(s["attack"], s["defence"]) for s in summ} >= {
        ("clean", "none"),
        ("targeted", "audit_m2_c4"),
    }
    assert choose_c(rows, m=2) in (4.0, 8.0)


def test_auroc_ties_and_order():
    assert auroc([0, 0], [1, 1]) == 1.0
    assert auroc([1, 1], [0, 0]) == 0.0
    assert auroc([0.5], [0.5]) == 0.5
    assert auroc([], [1]) is None


def test_audit_from_similarities_caps_m():
    cat = _toy()
    res = audit_from_similarities(cat.S[:2], [0, 1], m=2, c=4.0)
    assert res.m == 1 and len(res.scores) == 2
    assert set(res.to_json()) == {"m", "c", "cutoff", "scores", "held_back"}


def test_audit_photos_with_stub_encoder(monkeypatch):
    torch = pytest.importorskip("torch")
    from training.fault.methods.memory import FabricMemory
    from training.fault.methods.selfref import GRID, TILE
    from training.fault.poison.audit import audit_photos

    patch = TILE // GRID

    def fake_tokens(self, x):
        pooled = torch.nn.functional.avg_pool2d(x, patch)
        tok = pooled.flatten(2).transpose(1, 2) + torch.tensor([3.0, 0.0, 0.0])
        return tok[:, None].expand(-1, len(self.layers), -1, -1).contiguous()

    monkeypatch.setattr("training.fault.methods.selfref.SelfReference._tokens", fake_tokens)
    mem = FabricMemory(device="cpu", layers=(5, 8, 11))
    rng = np.random.default_rng(1)

    def cloth():
        base = np.full((TILE, TILE, 3), 128, np.int16) + rng.integers(-4, 5, (TILE, TILE, 3))
        return np.clip(base, 0, 255).astype(np.uint8)

    photos = [[cloth()] for _ in range(8)]
    faulty = cloth()
    faulty[100:160, 100:160] = (20, 200, 40)  # a green stain no other photo has
    photos[3] = [faulty]
    res = audit_photos(mem, photos, m=2, c=4.0)
    assert res.flagged.tolist() == [i == 3 for i in range(8)]


def test_split_kept_holds_calibration_size_after_the_audit():
    enrol = list(range(12))
    mem, cal = split_kept(enrol, enrol)
    assert cal == [3, 7, 11] and len(mem) == 9
    kept = [r for r in enrol if r != 7]  # a calibration photo was held back
    mem, cal = split_kept(enrol, kept)
    assert len(cal) == 3 and 7 not in cal and 8 in cal
    assert sorted(mem + cal) == kept and not set(mem) & set(cal)
    mem, cal = split_kept(enrol, [0, 1, 2])  # only three left: two stay in memory
    assert len(cal) == 1 and len(mem) == 2
