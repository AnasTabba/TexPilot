"""Kaggle CPU kernel: the no-reference fault check (pattern_break) on real fabric photos.

The scanner-depth branch added ``services/vision/pattern_break.py``: a CPU check that marks
spots where the cloth stops looking like the rest of itself, for fabric the fault model was
never trained on. It was tuned and measured on drawn photos only. This kernel measures it on
real ones:

1. build the real photo set with the retrain-v2 builder (same sources and inputs as
   texpilot-retrain-v2; no synthetic defects, no phone copies; at most LIMIT_PER_SOURCE
   photos per source, stratified over fabric and label),
2. take pattern_break.py from the scanner-depth branch at a pinned commit,
3. score every real photo: clean ones (including the four clean-fabric sets, fabrics the
   defect sets lack) for false alarms, defect ones for "flagged at all" and, where the
   source has a mask, "flagged with a box on the defect",
4. write pattern_break_real.json (summaries by source, class and fabric), _rows.csv and .md.

No GPU, so none of the weekly GPU quota. Settings come from BAKED (filled in by the workflow
.github/workflows/kaggle-pattern-break.yml) or the environment.
"""

from __future__ import annotations

import csv
import importlib.util
import json
import os
import subprocess
import sys
import time
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

BAKED: dict = {}  # replaced by the workflow in the copy it pushes

WORK = Path(os.environ.get("KAGGLE_WORKING", "/kaggle/working"))
REPO = "https://github.com/AnasTabba/TexPilot.git"


def setting(key: str, default: str) -> str:
    value = os.environ.get(key.upper()) or BAKED.get(key)
    return str(default if value in (None, "") else value)


BUILD_BRANCH = setting("branch", "claude/dataset-retrain")
BUILD_COMMIT = setting("commit", "")
PB_BRANCH = setting("pb_branch", "claude/scanner-depth")
PB_COMMIT = setting("pb_commit", "")
LIMIT_PER_SOURCE = int(setting("limit_per_source", "1500"))
WORKERS = int(setting("workers", str(os.cpu_count() or 4)))
PB_DIR = Path("/tmp/pattern_break_code")


def sh(*args, cwd=None) -> str:
    print("$", " ".join(map(str, args)), flush=True)
    proc = subprocess.run([str(a) for a in args], cwd=cwd, capture_output=True, text=True)
    if proc.returncode:
        print(proc.stdout[-4000:], proc.stderr[-4000:], flush=True)
        raise RuntimeError(f"command failed ({proc.returncode}): {args[:4]}")
    return proc.stdout


def clone_builder() -> Path:
    repo = WORK / "code"
    if not repo.exists():
        sh("git", "clone", "-q", "--depth", "1", "-b", BUILD_BRANCH, REPO, repo)
        if BUILD_COMMIT:
            sh("git", "-C", repo, "fetch", "-q", "--depth", "1", "origin", BUILD_COMMIT)
            sh("git", "-C", repo, "checkout", "-q", BUILD_COMMIT)
    return repo


def fetch_pattern_break(repo: Path) -> str:
    """Copy pattern_break.py from the scanner-depth branch (pinned commit when given)."""
    ref = PB_COMMIT or PB_BRANCH
    sh("git", "-C", repo, "fetch", "-q", "--depth", "1", "origin", ref)
    commit = sh("git", "-C", repo, "rev-parse", "FETCH_HEAD").strip()
    PB_DIR.mkdir(parents=True, exist_ok=True)
    src = sh("git", "-C", repo, "show", f"{commit}:scanner/services/vision/pattern_break.py")
    (PB_DIR / "pattern_break.py").write_text(src)
    return commit


def build_set(repo: Path) -> tuple[Path, dict]:
    """The retrain-v2 build stage, real photos only."""
    spec = importlib.util.spec_from_file_location(
        "retrain_v2_run", repo / "scanner/training/fault/kaggle/retrain_v2/run.py"
    )
    rv2 = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = rv2
    spec.loader.exec_module(rv2)
    env = {
        "MODE": "full",
        "BRANCH": BUILD_BRANCH,
        "COMMIT": BUILD_COMMIT,
        "SYNTH_PER_CATEGORY": "0",
        "PHONE_COPIES": "0",
        "LIMIT_PER_SOURCE": str(LIMIT_PER_SOURCE),
        "IMAGE_FORMAT": "jpg",
        "BASELINE": "off",
    }
    cfg = rv2.load_config(env=env)
    pipe = rv2.Pipeline(cfg)
    pipe.setup()
    pipe.build()
    return pipe.out, {
        "skipped": pipe.metrics.get("skipped", []),
        "sources_used": pipe.metrics.get("sources_used", []),
        "build_minutes": pipe.metrics.get("dataset", {}).get("build_minutes"),
    }


# ---- scoring (spawned workers: no state inherited from this process) ------------------------


def _init_worker() -> None:
    sys.path.insert(0, str(PB_DIR))
    import cv2

    cv2.setNumThreads(1)


def _mask_box(path: str):
    import cv2
    import numpy as np

    m = cv2.imread(path, cv2.IMREAD_GRAYSCALE)
    if m is None or not m.any():
        return None
    ys, xs = np.nonzero(m > 127)
    if len(xs) == 0:
        return None
    h, w = m.shape
    return (xs.min() / w, ys.min() / h, (xs.max() + 1) / w, (ys.max() + 1) / h)


def _touch(a, b, pad=0.03) -> bool:
    return a[0] < b[2] + pad and a[2] > b[0] - pad and a[1] < b[3] + pad and a[3] > b[1] - pad


def score_one(job: dict) -> dict:
    import cv2
    from pattern_break import pattern_break

    out = dict(job)
    bgr = cv2.imread(job["file"], cv2.IMREAD_COLOR)
    if bgr is None:
        out["error"] = "unreadable"
        return out
    t = time.time()
    r = pattern_break(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
    out.update(
        score=round(float(r.score), 3),
        flagged=bool(r.is_fault),
        usable=bool(r.usable),
        reason=r.reason,
        seconds=round(time.time() - t, 3),
        width=int(bgr.shape[1]),
        height=int(bgr.shape[0]),
    )
    if job.get("mask"):
        box = _mask_box(job["mask"])
        if box is not None:
            out["caught_with_box"] = bool(
                any(b.score > r.threshold and _touch(b.box, box) for b in r.breaks)
            )
    return out


def jobs_from(out: Path) -> list[dict]:
    jobs = []
    with (out / "manifest.csv").open(newline="") as f:
        for row in csv.DictReader(f):
            if not row["path"] or row.get("synthetic") == "1" or row.get("phone_aug") == "1":
                continue
            jobs.append(
                {
                    "file": str(out / row["path"]),
                    "mask": str(out / row["mask"]) if row.get("mask") else "",
                    "source": row["source"],
                    "category": row["category"],
                    "label": int(row["label"]),
                    "unified_class": row.get("unified_class", ""),
                    "source_class": row.get("source_class", ""),
                    "split": row.get("split", ""),
                }
            )
    return jobs


# ---- summaries ------------------------------------------------------------------------------


def rate(rows, key) -> dict:
    n = len(rows)
    k = sum(bool(r.get(key)) for r in rows)
    return {"n": n, "count": k, "rate": round(k / n, 4) if n else None}


def summarize(rows: list[dict]) -> dict:
    ok = [r for r in rows if "error" not in r and r.get("usable")]
    clean = [r for r in ok if r["label"] == 0]
    bad = [r for r in ok if r["label"] == 1]
    boxed = [r for r in bad if "caught_with_box" in r]
    return {
        "photos": len(rows),
        "not_judged": len(rows) - len(ok),
        "false_alarms_on_clean": rate(clean, "flagged"),
        "flagged_on_defect": rate(bad, "flagged"),
        "caught_with_box_on_defect": rate(boxed, "caught_with_box"),
    }


def group(rows, key) -> dict:
    groups = defaultdict(list)
    for r in rows:
        groups[r[key]].append(r)
    return {k: summarize(v) for k, v in sorted(groups.items())}


HARD_NEGATIVES = (
    "annotated_textile_fabric",
    "cottonfabricimagebd",
    "textileclass7",
    "biodegradable_fabrics",
)


def pct(block: dict) -> str:
    if not block or not block.get("n"):
        return "n/a"
    return f"{100 * block['rate']:.1f}% ({block['count']} of {block['n']})"


def render(res: dict) -> str:
    lines = [
        "# Pattern-break check on real fabric photos",
        "",
        f"Run {res['run_id']}. pattern_break.py from `{PB_BRANCH}` at `{res['pb_commit'][:12]}`, "
        f"threshold {res['threshold']}. Photos built by the retrain-v2 builder at "
        f"`{res['build_commit'][:12]}`, at most {LIMIT_PER_SOURCE} per source, real only.",
        "",
        "A clean photo flagged is a false alarm. A defect photo counts as flagged if the check "
        "marks anything; 'with a box' counts only boxes touching the defect's mask, for sources "
        "that have masks.",
        "",
        "| Group | Photos | False alarms on clean | Flagged on defect | With a box on it |",
        "|---|---:|---|---|---|",
    ]

    def row(name, s):
        lines.append(
            f"| {name} | {s['photos']} | {pct(s['false_alarms_on_clean'])} | "
            f"{pct(s['flagged_on_defect'])} | {pct(s['caught_with_box_on_defect'])} |"
        )

    row("**All real photos**", res["overall"])
    row("All except WFDD", res["outside_wfdd"])
    row("Clean-fabric sets (fabrics outside the defect sets)", res["clean_fabric_sets"])
    for name, s in res["by_source"].items():
        row(name, s)
    lines += ["", "## Defect classes", "", "| Class | Flagged | With a box |", "|---|---|---|"]
    for name, s in res["by_class"].items():
        if s["flagged_on_defect"]["n"]:
            lines.append(
                f"| {name} | {pct(s['flagged_on_defect'])} | "
                f"{pct(s['caught_with_box_on_defect'])} |"
            )
    lines += [
        "",
        f"Mean {res['mean_seconds']} s per photo on one CPU core (photos at most 1024 px).",
    ]
    if res.get("skipped"):
        lines += ["", "Skipped sources: " + "; ".join(str(s) for s in res["skipped"])]
    return "\n".join(lines) + "\n"


def main() -> None:
    started = time.time()
    run_id = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S") + "-pattern-break"
    repo = clone_builder()
    build_commit = sh("git", "-C", repo, "rev-parse", "HEAD").strip()
    pb_commit = fetch_pattern_break(repo)
    print("pattern_break from", PB_BRANCH, pb_commit, flush=True)
    out, build_info = build_set(repo)
    jobs = jobs_from(out)
    print(f"scoring {len(jobs)} real photos with {WORKERS} workers", flush=True)
    import multiprocessing as mp

    rows = []
    with mp.get_context("spawn").Pool(WORKERS, initializer=_init_worker) as pool:
        for i, r in enumerate(pool.imap_unordered(score_one, jobs, chunksize=4), 1):
            rows.append(r)
            if i % 500 == 0:
                print(f"  {i}/{len(jobs)} ({(time.time() - started) / 60:.0f} min)", flush=True)
    sys.path.insert(0, str(PB_DIR))
    from pattern_break import THRESHOLD

    timed = [r["seconds"] for r in rows if "seconds" in r]
    res = {
        "run_id": run_id,
        "pb_branch": PB_BRANCH,
        "pb_commit": pb_commit,
        "build_commit": build_commit,
        "threshold": THRESHOLD,
        "limit_per_source": LIMIT_PER_SOURCE,
        "overall": summarize(rows),
        "outside_wfdd": summarize([r for r in rows if r["source"] != "wfdd"]),
        "clean_fabric_sets": summarize([r for r in rows if r["source"] in HARD_NEGATIVES]),
        "by_source": group(rows, "source"),
        "by_class": group([r for r in rows if r["label"] == 1], "unified_class"),
        "by_category": group(rows, "category"),
        "mean_seconds": round(sum(timed) / len(timed), 3) if timed else None,
        "minutes": round((time.time() - started) / 60, 1),
        **build_info,
    }
    (WORK / "pattern_break_real.json").write_text(json.dumps(res, indent=1))
    keys = ["source", "category", "label", "unified_class", "source_class", "split",
            "score", "flagged", "usable", "caught_with_box", "reason", "seconds", "error",
            "file"]  # fmt: skip
    with (WORK / "pattern_break_real_rows.csv").open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=keys, extrasaction="ignore")
        w.writeheader()
        for r in sorted(rows, key=lambda r: r["file"]):
            w.writerow({**r, "file": Path(r["file"]).relative_to(out).as_posix()})
    (WORK / "pattern_break_real.md").write_text(render(res))
    print((WORK / "pattern_break_real.md").read_text(), flush=True)
    import shutil

    shutil.rmtree(out, ignore_errors=True)  # keep the output to the three result files
    shutil.rmtree(WORK / "code", ignore_errors=True)
    for extra in WORK.iterdir():
        if extra.name not in {"pattern_break_real.json", "pattern_break_real_rows.csv",
                              "pattern_break_real.md", "metrics.json", "stats.json"}:  # fmt: skip
            shutil.rmtree(extra, ignore_errors=True) if extra.is_dir() else extra.unlink()


if __name__ == "__main__":
    main()
