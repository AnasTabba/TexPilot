"""Offline comparison of replay decision rules on the score matrices a replay-study run saves.

Usage: python -m training.evidence.replay_rules scanner/docs/replay-study/<run>. Prints, per rule,
the share of replays caught / honest photos flagged per alteration (MVTec AD chooses each rule's
parameter, WFDD is held out), before and after dropping near-duplicate photos inside the datasets.
"""

import glob
import sys

import numpy as np

d = sys.argv[1]
T = ["crop", "turn_zoom", "tilt", "light", "jpeg_blur", "screen", "all"]
data = {}
for f in sorted(glob.glob(f"{d}/replay_study_scores_*.npz")):
    z = np.load(f)
    key = f.split("scores_")[1][:-4]
    data[key] = (z["honest"], {t: z[f"{t}__weave"].astype(float) for t in T})


def rows(M):
    n = len(M)
    rep, hon = [], []
    for i in range(n):
        r = M[i]
        off = np.delete(r, i)
        s = np.sort(off)[::-1]
        rep.append((r[i], s[0]))  # best=source, second=best other
        hon.append((s[0], s[1]))  # best other, second other
    return np.array(rep), np.array(hon)


def evaluate(score_fn, cut_fn):
    out = {}
    for ds in ("mvtec", "wfdd"):
        per_t = {t: [[], []] for t in T}
        for key, (h, mats) in data.items():
            if not key.startswith(ds):
                continue
            for t, M in mats.items():
                rep, hon = rows(M)
                c = cut_fn(key, h)
                per_t[t][0].append(np.mean(score_fn(rep, h) >= c))
                per_t[t][1].append(np.mean(score_fn(hon, h) >= c))
        out[ds] = {t: (np.mean(v[0]), np.mean(v[1])) for t, v in per_t.items()}
    return out


def choose(score_fn, cut_of_param, params, far=0.001):
    for p in params:
        r = evaluate(score_fn, lambda k, h, p=p: cut_of_param(k, h, p))["mvtec"]
        if max(v[1] for v in r.values()) <= far:  # every alteration at most far flagged
            return p
    return params[-1]


def show(name, score_fn, cut_of_param, params):
    p = choose(score_fn, cut_of_param, params)
    r = evaluate(score_fn, lambda k, h: cut_of_param(k, h, p))
    print(f"\n{name}: param {p}")
    for ds in ("mvtec", "wfdd"):
        print(ds, " ".join(f"{t}:{100 * c:.0f}/{100 * f:.1f}" for t, (c, f) in r[ds].items()))


def best(x, h):
    return x[:, 0]


show("fixed max-inliers", best, lambda k, h, p: p, list(range(10, 1000, 5)))
show(
    "per-fabric alpha*max(honest)",
    best,
    lambda k, h, p: max(12, p * h.max()),
    [0.5, 0.75, 1.0, 1.25, 1.5, 2, 3],
)
show(
    "per-fabric alpha*q99(honest)",
    best,
    lambda k, h, p: max(12, p * np.quantile(h, 0.99)),
    [1, 1.25, 1.5, 2, 3, 4],
)


def ratio(x, h):
    return x[:, 0] / (x[:, 1] + 10)


show("ratio best/(second+10)", ratio, lambda k, h, p: p, list(np.arange(1.0, 20, 0.1)))


def norm(x, h):
    return (x[:, 0] - np.median(h)) / (np.quantile(h, 0.99) - np.median(h) + 5)


show("robust z vs fabric honest", norm, lambda k, h, p: p, list(np.arange(0.5, 30, 0.1)))

# --- near-duplicates in the datasets themselves: drop photos in any stored pair > DUP inliers
DUP = 250


def dedupe(key):
    h, mats = data[key]
    n = mats["crop"].shape[0]
    iu = np.triu_indices(n, 1)
    full = np.zeros((n, n))
    full[iu] = h
    full = full + full.T
    bad = set(np.where((full > DUP).any(1))[0])
    keep = [i for i in range(n) if i not in bad]
    h2 = full[np.ix_(keep, keep)][np.triu_indices(len(keep), 1)]
    return len(bad), (h2, {t: M[np.ix_(keep, keep)] for t, M in mats.items()})


removed = {}
for k in list(data):
    removed[k], data[k] = dedupe(k)
print("\nnear-duplicate photos removed:", removed)


def choose_mean(score_fn, cut_of_param, params, far=0.001):
    for p in params:
        r = evaluate(score_fn, lambda k, h, p=p: cut_of_param(k, h, p))["mvtec"]
        if np.mean([v[1] for v in r.values()]) <= far:
            return p
    return params[-1]


def show2(name, score_fn, cut_of_param, params):
    p = choose_mean(score_fn, cut_of_param, params)
    r = evaluate(score_fn, lambda k, h: cut_of_param(k, h, p))
    print(f"\n{name} (deduped, mean flagged <=0.1% on MVTec): param {p}")
    for ds in ("mvtec", "wfdd"):
        print(ds, " ".join(f"{t}:{100 * c:.0f}/{100 * f:.1f}" for t, (c, f) in r[ds].items()))


show2("fixed", best, lambda k, h, p: p, list(range(10, 1000, 5)))
show2(
    "per-fabric alpha*q99",
    best,
    lambda k, h, p: max(12, p * np.quantile(h, 0.99)),
    [1, 1.25, 1.5, 2, 2.5, 3, 4, 5],
)
show2("per-fabric alpha*max", best, lambda k, h, p: max(12, p * h.max()), [0.75, 1, 1.25, 1.5, 2])
