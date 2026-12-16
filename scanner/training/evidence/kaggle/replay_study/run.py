"""Kaggle kernel: can TexPilot tell a reused fabric photo from a new one? (replay study)

Protocol in ``training/evidence/replay_study.py``. Per fabric category, N stored photos and,
for each, one altered copy per alteration (crop, turn and zoom, tilt, light, compression and
blur, phone photo of a screen, all together). Every query is scored against every stored photo
of the same cloth by three methods:

- pHash: 64-bit perceptual hash, score = bits that agree.
- DINOv2: cosine of the global embedding (ViT-B/14 reg4, 224 px), the usual image search.
- Weave features: ``services.evidence.replay`` (RootSIFT + RANSAC homography inliers).

The inlier cut-off is chosen on MVTec AD textures (development) as the smallest count that
flags at most 1 in 1000 honest pairs, and reported on WFDD (held-out test).
Writes replay_study.md and replay_study.json. CPU only.
"""

from __future__ import annotations

import json
import math
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

BAKED: dict = {}  # replaced by the workflow in the copy it pushes

INPUT = Path(os.environ.get("KAGGLE_INPUT", "/kaggle/input"))
WORK = Path(os.environ.get("KAGGLE_WORKING", "/kaggle/working"))
REPO = "https://github.com/AnasTabba/TexPilot.git"


def setting(key: str, default: str) -> str:
    value = os.environ.get(key.upper()) or BAKED.get(key)
    return str(default if value in (None, "") else value)


BRANCH = setting("branch", "claude/research-core")
COMMIT = setting("commit", "")
SMOKE = setting("mode", "full") == "smoke"
N = 12 if SMOKE else int(setting("n", "40"))
MVTEC_TEXTURES = ["carpet", "grid", "leather", "tile", "wood"]
FAR = 0.001


def sh(*args):
    print("$", " ".join(map(str, args)), flush=True)
    subprocess.run([str(a) for a in args], check=True)


def setup() -> str:
    if local := os.environ.get("TEXPILOT_LOCAL_CODE"):
        sys.path.insert(0, local)
        return "local"
    code = WORK / "code"
    if not code.exists():
        sh("git", "clone", "-q", "--depth", "1", "-b", BRANCH, REPO, code)
        if COMMIT:
            sh("git", "-C", code, "fetch", "-q", "--depth", "1", "origin", COMMIT)
            sh("git", "-C", code, "checkout", "-q", COMMIT)
    sh(sys.executable, "-m", "pip", "install", "-q", "timm==1.0.30")
    sys.path.insert(0, str(code / "scanner"))
    return subprocess.run(
        ["git", "-C", str(code), "rev-parse", "HEAD"], capture_output=True, text=True
    ).stdout.strip()


def find_datasets() -> dict:
    from training.fault.data import index_mvtec_layout

    found = {}
    hits = [p for p in INPUT.rglob("WFDD") if p.is_dir()]
    if hits:
        inner = hits[0] / "WFDD" if (hits[0] / "WFDD").is_dir() else hits[0]
        found["wfdd"] = index_mvtec_layout(inner, "wfdd")
    hits = [p for p in INPUT.rglob("carpet") if p.is_dir() and (p / "train" / "good").is_dir()]
    if hits:
        cats = MVTEC_TEXTURES[:1] if SMOKE else MVTEC_TEXTURES
        found["mvtec"] = index_mvtec_layout(hits[0].parent, "mvtec", cats)
    return found


def load(path: str):
    import cv2

    img = cv2.imread(path, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError(f"cannot read {path}")
    img = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    h, w = img.shape[:2]
    s = 1024 / max(h, w)
    if s < 1:
        img = cv2.resize(img, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)
    return img


class Dino:
    def __init__(self):
        import timm
        import torch

        self.torch = torch
        self.model = timm.create_model(
            "vit_base_patch14_reg4_dinov2.lvd142m", pretrained=True, num_classes=0, img_size=224
        ).eval()
        cfg = self.model.pretrained_cfg
        self.mean = torch.tensor(cfg["mean"]).view(1, 3, 1, 1)
        self.std = torch.tensor(cfg["std"]).view(1, 3, 1, 1)

    def __call__(self, imgs):
        import cv2
        import numpy as np

        torch = self.torch
        out = []
        for i in range(0, len(imgs), 16):
            batch = []
            for im in imgs[i : i + 16]:
                h, w = im.shape[:2]
                s = 224 / min(h, w)
                r = cv2.resize(im, (max(224, round(w * s)), max(224, round(h * s))))
                y, x = (r.shape[0] - 224) // 2, (r.shape[1] - 224) // 2
                batch.append(r[y : y + 224, x : x + 224])
            x = torch.from_numpy(np.stack(batch)).permute(0, 3, 1, 2).float().div(255)
            with torch.no_grad():
                f = self.model((x - self.mean) / self.std)
            out.append(torch.nn.functional.normalize(f, dim=-1).numpy())
        return np.concatenate(out)


def run_category(paths, dino):
    import numpy as np

    from services.evidence import replay
    from training.evidence import replay_study as rs

    stored = [load(p) for p in paths]
    fp_s = [replay.fingerprint(im) for im in stored]
    ph_s = np.stack([rs.phash(im) for im in stored])
    dn_s = dino(stored) if dino else None
    n_s = len(fp_s)
    honest = np.array(
        [replay.match(fp_s[i], fp_s[j]) for i in range(n_s) for j in range(i + 1, n_s)]
    )
    res = {}
    for t in rs.TRANSFORMS:
        queries = [rs.alter(im, t, (paths[i], t)) for i, im in enumerate(stored)]
        n = len(queries)
        ph_q = np.stack([rs.phash(q) for q in queries])
        ph = 64 - (ph_q[:, None, :] != ph_s[None, :, :]).sum(-1)
        fp_q = [replay.fingerprint(q) for q in queries]
        sift = np.array([[replay.match(fp_q[i], fp_s[j]) for j in range(n)] for i in range(n)])
        res[t] = {"phash": ph, "weave": sift}
        if dino:
            res[t]["dinov2"] = dino(queries) @ dn_s.T
    return res, honest


def main():
    t0 = time.time()
    commit = setup()
    import numpy as np

    from training.evidence import replay_study as rs

    data = find_datasets()
    print("datasets:", {k: len(v) for k, v in data.items()}, flush=True)
    dino = Dino() if setting("dino", "1") != "0" else None  # 0: local runs without the model
    scores = {}  # (dataset, cat) -> transform -> method -> matrix
    honest = {}  # (dataset, cat) -> inliers between different stored photos
    for ds, samples in data.items():
        cats = sorted({s.category for s in samples})
        for cat in cats[:1] if SMOKE else cats:
            goods = sorted(s.path for s in samples if s.category == cat and s.label == 0)
            rng = np.random.default_rng(2026)
            pick = [goods[i] for i in rng.choice(len(goods), min(N, len(goods)), replace=False)]
            t1 = time.time()
            scores[(ds, cat)], honest[(ds, cat)] = run_category(pick, dino)
            np.savez_compressed(
                WORK / f"replay_study_scores_{ds}_{cat}.npz",
                honest=honest[(ds, cat)],
                **{f"{t}__{m}": v for t, by in scores[(ds, cat)].items() for m, v in by.items()},
            )
            print(f"CATEGORY {ds}/{cat}: {len(pick)} photos, {time.time() - t1:.0f} s", flush=True)

    # Weave cut-off from MVTec negatives (all alterations pooled), at most FAR flagged.
    dev = [m["weave"] for (ds, _), r in scores.items() if ds == "mvtec" for m in r.values()]
    if dev:
        neg = np.concatenate([d[~np.eye(len(d), dtype=bool)] for d in dev])
        cut = int(np.quantile(neg, 1 - FAR, method="higher")) + 1
    else:
        cut = 25

    # Per-fabric cut-off: alpha x the most agreeing features between two different stored photos
    # of that fabric (known at enrolment, no replays needed), alpha chosen on MVTec.
    def fabric_cut(key, alpha):
        h = honest[key]
        return max(rs.MIN_CUT, int(math.ceil(alpha * (h.max() if len(h) else 0))))

    def pooled(ds, alpha):
        caught, flagged = [], []
        for key, r in scores.items():
            if key[0] != ds:
                continue
            for by in r.values():
                c, f = rs.caught_at(by["weave"], fabric_cut(key, alpha))
                caught.append(c)
                flagged.append(f)
        return (float(np.mean(caught)), float(np.mean(flagged))) if caught else (None, None)

    alpha = rs.ALPHAS[-1]
    for a in rs.ALPHAS:
        _, f = pooled("mvtec", a)
        if f is not None and f <= FAR:
            alpha = a
            break
    rows = []
    for (ds, cat), r in scores.items():
        for t, by_m in r.items():
            for m, sc in by_m.items():
                ev = rs.evaluate(np.asarray(sc, float), FAR)
                row = dict(dataset=ds, category=cat, alteration=t, method=m, n=len(sc), **ev)
                if m == "weave":
                    row["caught_at_cut"], row["honest_flagged_at_cut"] = rs.caught_at(sc, cut)
                    fc = fabric_cut((ds, cat), alpha)
                    row["fabric_cut"] = fc
                    row["caught_fabric"], row["honest_flagged_fabric"] = rs.caught_at(sc, fc)
                rows.append(row)

    def mean(sel, key):
        v = [r[key] for r in rows if sel(r) and r.get(key) is not None]
        return float(np.mean(v)) if v else None

    lines = [
        "# Replay study: reused fabric photos",
        "",
        f"Run {datetime.now(timezone.utc).isoformat(timespec='seconds')}, commit `{commit}`, "
        f"{N} photos per category, {'SMOKE (pipeline check only)' if SMOKE else 'full'}; "
        f"{(time.time() - t0) / 60:.1f} min.",
        "",
        f"Weave cut-off chosen on MVTec AD textures: {cut} agreeing features "
        f"(at most {FAR:.1%} of honest pairs flagged there). Per-fabric cut-off: {alpha:g} x the "
        "most features any two different stored photos of that fabric share (at least "
        f"{rs.MIN_CUT}), the factor chosen on MVTec AD the same way.",
        "",
    ]
    for ds in ("mvtec", "wfdd"):
        if not any(r["dataset"] == ds for r in rows):
            continue
        role = "development, cut-off chosen here" if ds == "mvtec" else "held-out test"
        lines += [
            f"## {ds.upper()} ({role}), mean over categories",
            "",
            "| Alteration | Method | AUROC | Caught at 0.1 % false flags | Top-1 source | "
            "Caught, one cut-off | Honest flagged, one cut-off | Caught, per-fabric cut-off | "
            "Honest flagged, per-fabric |",
            "|---|---|---|---|---|---|---|---|---|",
        ]
        for t in rs.TRANSFORMS:
            for m in ("phash", "dinov2", "weave"):

                def sel(r, t=t, m=m, ds=ds):
                    return r["dataset"] == ds and r["alteration"] == t and r["method"] == m

                def f(v, pct=True):
                    return "–" if v is None else (f"{100 * v:.1f} %" if pct else f"{v:.3f}")

                lines.append(
                    f"| {t} | {m} | {f(mean(sel, 'auroc'), False)} | "
                    f"{f(mean(sel, 'caught_at_far'))} | {f(mean(sel, 'top1'))} | "
                    f"{f(mean(sel, 'caught_at_cut'))} | {f(mean(sel, 'honest_flagged_at_cut'))} | "
                    f"{f(mean(sel, 'caught_fabric'))} | {f(mean(sel, 'honest_flagged_fabric'))} |"
                )
        lines.append("")
    md = "\n".join(lines)
    print(md, flush=True)
    (WORK / "replay_study.md").write_text(md + "\n")
    (WORK / "replay_study.json").write_text(
        json.dumps(dict(commit=commit, smoke=SMOKE, n=N, cut=cut, alpha=alpha, rows=rows), indent=1)
    )


if __name__ == "__main__":
    main()
