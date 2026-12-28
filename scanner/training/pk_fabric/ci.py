"""GitHub Actions side of the fabric-type job (.github/workflows/kaggle-pk-fabric.yml).

Two Kaggle kernels on the anastabba account: "scrape" collects the shop photos (CPU, internet)
and its output is the private dataset; "train" reads that output, crops, encodes and retrains on
both T4s. Same pattern as training/fault/kaggle/retrain_v2/ci.py. Standard library only.

    ci.py credentials                  ~/.kaggle from KAGGLE_API_TOKEN (or USERNAME + KEY)
    ci.py plan                         stage and mode from the event and pk-fabric-run.json
    ci.py bake --stage S --dst DIR     kernel folder with the settings baked into run.py
    ci.py push --stage S --dir DIR     kaggle kernels push
    ci.py wait --stage S --minutes N   poll until it ends
    ci.py status --stage S             one status check
    ci.py collect --stage S ...        download the small outputs, write scanner/docs/pk-fabric/
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
KERNELS = {
    "scrape": "anastabba/texpilot-pk-shop-scrape",
    "train": "anastabba/texpilot-pk-fabric-train",
}
#: Each collection run is its own kernel holding only that run's new photos (plus the whole
#: manifest), so the dataset can grow past Kaggle's 20 GB output limit. The first two runs
#: (A, then B which copied A in) each hold everything up to them.
SCRAPE_PREFIX = "anastabba/texpilot-pk-shop-scrape"
SCRAPE_PAIR = ("anastabba/texpilot-pk-shop-scrape", "anastabba/texpilot-pk-shop-scrape-b")
DOCS = Path("scanner/docs/pk-fabric")
RUNNING = ("queued", "running", "new_script", "cancel_requested")
FINISHED = ("complete", "error", "cancel_acknowledged")
#: pk-fabric-run.json keys passed to the kernel.
SETTINGS = (
    "stores", "max_images", "per_product", "hours", "gap", "max_pages", "limit_photos",
    "min_products", "crop_size", "crops_per_photo", "seg_batch", "feat_batch", "served_encoder",
    "max_photos_per_class", "flip_aug", "refit_trainval",
    "eval_served", "served_head_url", "served_head_sha256", "max_test_photos",
    "photos_per_product",
)  # fmt: skip
#: Kept from a kernel's output; the photos, crops and their tars stay on Kaggle.
KEEP = ("report.md", "metrics.json", "stats.json", "DATASET_CARD.md", "confusion.csv")


def output(**values) -> None:
    path = os.environ.get("GITHUB_OUTPUT")
    for k, v in values.items():
        v = "" if v is None else str(v)
        print(f"{k}={v}")
        if path:
            with open(path, "a") as f:
                f.write(f"{k}={v}\n")


def summary(text: str) -> None:
    if path := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(path, "a") as f:
            f.write(text.rstrip() + "\n\n")


def fail(message: str):
    print(f"::error title=Kaggle fabric type::{message}")
    summary(f"**Failed.** {message}")
    raise SystemExit(1)


def kaggle(*args: str) -> subprocess.CompletedProcess:
    proc = subprocess.run(["kaggle", *args], capture_output=True, text=True)
    print(((proc.stdout or "") + (proc.stderr or "")).rstrip())
    return proc


def cmd_credentials(a) -> None:
    user = os.environ.get("KAGGLE_USERNAME", "").strip()
    key = os.environ.get("KAGGLE_KEY", "").strip()
    token = os.environ.get("KAGGLE_API_TOKEN", "").strip()
    if key.startswith("KGAT_"):
        token, key = token or key, ""
    if not token and not (user and key):
        fail("Kaggle secrets are missing (KAGGLE_API_TOKEN, or KAGGLE_USERNAME + KAGGLE_KEY).")
    folder = Path.home() / ".kaggle"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = folder / ("access_token" if token else "kaggle.json")
    path.write_text(token if token else json.dumps({"username": user, "key": key}))
    path.chmod(0o600)
    output(configured="true")


def read_config(path: Path) -> dict:
    if not path.is_file():
        return {}
    data = json.loads(path.read_text())
    if not isinstance(data, dict):
        fail(f"{path} must hold a JSON object")
    return data


def good_collections(docs: Path = DOCS) -> list[tuple[str, str, int, bool]]:
    """(run id, kernel, photos in all, holds everything) of every full collection that ended
    well, oldest first."""
    found = []
    for m in sorted(docs.glob("*-scrape-full/metrics.json")):
        if (m.parent / "ERROR.md").exists():
            continue
        data = json.loads(m.read_text())
        total = int(data.get("photos_total", data.get("photos", 0)) or 0)
        whole = bool(data.get("self_contained", True))  # runs before 21 Dec copied everything
        if total > 0:
            found.append((m.parent.name, data.get("kernel") or SCRAPE_PAIR[0], total, whole))
    return found


def chain(docs: Path = DOCS) -> list[str]:
    """Kernels whose outputs together hold the whole collection: the newest good run back to
    the last one that held everything by itself."""
    kernels = []
    for _, kernel, _, whole in reversed(good_collections(docs)):
        kernels.append(kernel)
        if whole:
            break
    return kernels[::-1]


def kernels_for(stage: str, docs: Path = DOCS, stamp: str = "") -> tuple[str, list[str]]:
    """The kernel to push for ``stage`` and the kernel outputs it reads."""
    sources = chain(docs)
    if stage == "scrape":
        if not sources:
            return SCRAPE_PAIR[0], []
        stamp = stamp or time.strftime("%Y%m%d%H%M", time.gmtime())
        return f"{SCRAPE_PREFIX}-{stamp}", sources
    return KERNELS[stage], sources or [SCRAPE_PAIR[0]]


def cmd_plan(a) -> None:
    cfg = read_config(Path(a.config))
    event = os.environ.get("EVENT_NAME")
    if event == "workflow_dispatch":
        stage, mode = os.environ.get("INPUT_STAGE", ""), os.environ.get("INPUT_MODE", "")
    elif event == "schedule":  # the daily runs: the cron line says which stage
        cron = os.environ.get("SCHEDULE", "")
        stage, mode = ("train" if cron == os.environ.get("TRAIN_CRON") else "scrape"), "full"
    else:
        stage, mode = str(cfg.get("stage", "scrape")), str(cfg.get("mode", "smoke"))
    if stage not in KERNELS:
        fail(f"stage must be scrape or train, got {stage!r}")
    if mode not in ("smoke", "full", "collect"):
        fail(f"mode must be smoke, full or collect, got {mode!r}")
    kernel, sources = kernels_for(stage)
    if mode == "collect" and stage == "scrape":  # each run has its own kernel: name it
        kernel = str(cfg.get("kernel") or fail('collect needs "kernel" in the run file'))
    output(stage=stage, mode=mode, kernel=kernel, sources=",".join(sources))


def bake(stage: str, dst: Path, settings: dict, kernel: str = "", sources: list | None = None):
    dst.mkdir(parents=True, exist_ok=True)
    code = (HERE / "kaggle" / "run_template.py").read_text()
    marker = re.compile(r"^BAKED: dict = \{\}.*$", re.M)
    if len(marker.findall(code)) != 1:
        raise ValueError("run_template.py must hold exactly one 'BAKED: dict = {}' line")
    literal = repr(json.dumps(settings, sort_keys=True))
    (dst / "run.py").write_text(marker.sub(lambda _: f"BAKED: dict = json.loads({literal})", code))
    meta = json.loads((HERE / "kaggle" / stage / "kernel-metadata.json").read_text())
    if kernel:
        meta["id"], meta["title"] = kernel, kernel.split("/")[-1]
    if sources is not None:
        meta["kernel_sources"] = list(sources)
    (dst / "kernel-metadata.json").write_text(json.dumps(meta, indent=2) + "\n")
    return dst


def cmd_bake(a) -> None:
    cfg = read_config(Path(a.config))
    s = {k: cfg[k] for k in SETTINGS if k in cfg}
    run_id = time.strftime("%Y%m%d-%H%M%S", time.gmtime()) + f"-{a.stage}-{a.mode}"
    kernel, sources = kernels_for(a.stage)
    kernel = a.kernel or kernel
    sources = [x for x in a.sources.split(",") if x] if a.sources is not None else sources
    s |= {"stage": a.stage, "mode": a.mode, "branch": a.branch, "commit": a.commit,
          "run_id": run_id, "note": str(cfg.get("note", "")), "kernel": kernel,
          "sources": sources}  # fmt: skip
    bake(a.stage, Path(a.dst), s, kernel, sources)
    print("baked:", json.dumps(s))


def status(kernel: str) -> tuple[str, str]:
    proc = kaggle("kernels", "status", kernel)
    text = (proc.stdout or "") + (proc.stderr or "")
    m = re.search(r'has status "([^"]+)"', text)
    if not m:
        return ("missing" if "404" in text or "not found" in text.lower() else "unknown"), text
    msg = re.search(r'Failure message: "(.*)"', text, re.S)
    return m.group(1).split(".")[-1].strip().lower(), msg.group(1).strip() if msg else ""


def cmd_status(a) -> None:
    state, message = status(a.kernel or KERNELS[a.stage])
    output(state=state, message=message[:400].replace("\n", " "))


def cmd_push(a) -> None:
    kernel = a.kernel or KERNELS[a.stage]
    state, _ = status(kernel)
    if state in RUNNING:
        fail(f"{kernel} is still {state}; collect it or wait before pushing again.")
    # The account runs at most two GPU kernels at once, shared with other TexPilot jobs:
    # while both are busy, try again every few minutes instead of failing the run.
    t0 = time.time()
    while True:
        proc = kaggle("kernels", "push", "-p", a.dir)
        text = (proc.stdout or "") + (proc.stderr or "")
        busy = "session count" in text.lower()
        if not busy or time.time() - t0 > a.retry_minutes * 60:
            break
        print("both GPU slots are busy; trying again in 5 minutes", flush=True)
        time.sleep(300)
    if proc.returncode or "successfully" not in text.lower():
        fail(f"kaggle kernels push failed: {text.strip()[-600:]}")
    output(pushed="true", waited=str(int((time.time() - t0) / 60)))


def cmd_wait(a) -> None:
    kernel, deadline, last = a.kernel or KERNELS[a.stage], time.time() + a.minutes * 60, None
    while True:
        state, message = status(kernel)
        if state != last:
            print(f"{time.strftime('%H:%M:%S')} {kernel}: {state}", flush=True)
            last = state
        if state in FINISHED:
            output(state=state, message=message[:400].replace("\n", " "))
            return
        if time.time() + a.interval > deadline:
            print(f"::notice::{kernel} still {state}; run the workflow with mode collect later.")
            output(state=state, message="")
            return
        time.sleep(a.interval)


def log_text(out: Path) -> str:
    if (out / "log.txt").is_file():
        return (out / "log.txt").read_text(errors="replace")
    for path in out.glob("*.log"):
        raw = path.read_text(errors="replace")
        try:
            return "".join(e.get("data", "") for e in json.loads(raw) if isinstance(e, dict))
        except json.JSONDecodeError:
            return raw
    return ""


def cmd_collect(a) -> None:
    kernel, out = a.kernel or KERNELS[a.stage], Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    for attempt in range(4):
        proc = kaggle(
            "kernels", "output", kernel, "-p", str(out), "--file-pattern", r"^(?!.*\.tar$)"
        )
        text = (proc.stdout or "") + (proc.stderr or "")
        if "429" not in text and "too many requests" not in text.lower():
            break
        time.sleep(60 * (attempt + 1))
    metrics = (
        json.loads((out / "metrics.json").read_text()) if (out / "metrics.json").is_file() else {}
    )
    log = log_text(out)
    run_id = metrics.get("run_id") or (re.findall(r"RUN_ID (\S+)", log) or [""])[-1]
    run_id = run_id or time.strftime("%Y%m%d-%H%M%S", time.gmtime()) + f"-{a.stage}-unknown"
    docs = Path(a.docs)
    for marker in docs.glob("*/run_id.txt"):
        if marker.read_text().strip() == run_id:
            print(f"{run_id} already collected in {marker.parent}")
            output(docs_dir="")
            return
    folder = docs / run_id
    folder.mkdir(parents=True, exist_ok=True)
    for name in KEEP:
        if (out / name).is_file():
            shutil.copy(out / name, folder / name)
    (folder / "log-tail.txt").write_text("\n".join(log.splitlines()[-250:]) + "\n")
    (folder / "run_id.txt").write_text(run_id + "\n")
    if a.state != "complete":
        (folder / "ERROR.md").write_text(f"# {kernel} ended `{a.state}`\n\n{a.message}\n")
    art = Path(a.artifact)
    art.mkdir(parents=True, exist_ok=True)
    for name in (*KEEP, "crops.csv", "log.txt", "pk_shops/manifest.csv"):
        if (out / name).is_file():
            shutil.copy(out / name, art / Path(name).name)
    if (out / "model").is_dir():
        shutil.copytree(out / "model", art / "model", dirs_exist_ok=True)
    if (folder / "report.md").is_file():
        summary((folder / "report.md").read_text())
    output(docs_dir=str(folder), run_id=run_id)


def main(argv=None) -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("credentials")
    p = sub.add_parser("plan")
    p.add_argument("--config", default=".github/pk-fabric-run.json")
    p = sub.add_parser("bake")
    p.add_argument("--stage", required=True, choices=list(KERNELS))
    p.add_argument("--mode", required=True, choices=("smoke", "full"))
    p.add_argument("--dst", required=True)
    p.add_argument("--config", default=".github/pk-fabric-run.json")
    p.add_argument("--branch", required=True)
    p.add_argument("--commit", default="")
    p.add_argument("--kernel", default="")
    p.add_argument("--sources", default=None, help="comma-separated kernel outputs to attach")
    for name in ("push", "status", "wait", "collect"):
        p = sub.add_parser(name)
        p.add_argument("--stage", required=True, choices=list(KERNELS))
        p.add_argument("--kernel", default="")
        if name == "push":
            p.add_argument("--dir", required=True)
            p.add_argument("--retry-minutes", type=float, default=0)
        if name == "wait":
            p.add_argument("--minutes", type=float, default=330)
            p.add_argument("--interval", type=int, default=60)
        if name == "collect":
            p.add_argument("--state", required=True)
            p.add_argument("--message", default="")
            p.add_argument("--out", required=True)
            p.add_argument("--docs", default="scanner/docs/pk-fabric")
            p.add_argument("--artifact", required=True)
    a = ap.parse_args(argv)
    {"credentials": cmd_credentials, "plan": cmd_plan, "bake": cmd_bake, "push": cmd_push,
     "status": cmd_status, "wait": cmd_wait, "collect": cmd_collect}[a.cmd](a)  # fmt: skip


if __name__ == "__main__":
    sys.exit(main())
