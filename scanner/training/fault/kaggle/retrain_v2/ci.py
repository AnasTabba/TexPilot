"""GitHub Actions side of the retrain kernel: credentials, bake, push, wait, collect.

Used by .github/workflows/kaggle-retrain.yml; every step is one subcommand so the YAML stays short
and this file can be tested without Kaggle. Standard library only (plus the `kaggle` CLI on PATH).

    ci.py credentials       write ~/.kaggle/kaggle.json from KAGGLE_USERNAME / KAGGLE_KEY
    ci.py mode              smoke | full | daily | collect, from the event and kaggle-run.json
    ci.py daily --out FILE  daily gate: skip if the kernel runs, else a full run sized to the
                            weekly GPU hours left (kaggle quota)
    ci.py bake --dst DIR    copy run.py + kernel-metadata.json with the settings baked in
    ci.py push --dir DIR    kaggle kernels push, with plain-English errors
    ci.py wait --minutes N  poll kaggle kernels status every 60 s
    ci.py status            one status check
    ci.py collect --state S download outputs, write scanner/docs/retrain-v2/<date>-<mode>/

Secrets are never printed: they go straight from the environment into ~/.kaggle (mode 600).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
KERNEL = "anastabba/texpilot-retrain-v2"
#: "kernel" in kaggle-run.json picks a sibling notebook (KERNEL plus "-<suffix>"), so a second
#: run can start while the first is still running instead of waiting for it.
KERNEL_SUFFIX = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
DATASET_DIR = "texpilot-fabric-v1"
MODEL_DIR = "model/fault-texpilot-v2"
RELEASE_LIMIT = 2 * 1024**3
RUNNING = ("queued", "running", "new_script", "cancel_requested")
FINISHED = ("complete", "error", "cancel_acknowledged")
#: Kaggle's answer when both of the account's GPU sessions are busy.
SESSIONS_FULL = "maximum batch gpu session count"
#: The workflow's daily schedule (Anas, 20 Dec: train every day and use the weekly GPU hours).
#: Keep it equal to the second cron line of .github/workflows/kaggle-retrain.yml.
DAILY_CRON = "40 20 * * *"
#: Kaggle stops a session at 12 h; run.py also needs time to write its outputs.
MAX_SESSION_HOURS = 11.0
#: A daily run shorter than this trains too little to be worth the GPU time.
MIN_DAILY_HOURS = 1.5
#: Hours kept back each week for a manual run or another notebook on the same account.
RESERVE_HOURS = 1.0
#: GPU hours a day left to the fabric-type retrain (kaggle-pk-fabric.yml, 21:30 UTC, about 2.7
#: h since 21 Dec), which draws on the same weekly quota.
OTHER_DAILY_HOURS = 2.7
QUOTA_GPU = re.compile(
    r"^\s*GPU\s+([\d.]+)h\s+([\d.]+)h\s+([\d.]+)h\s+(\d{4}-\d\d-\d\dT[\d:]+(?:[+-]\d\d:\d\d|Z)?)",
    re.M,
)
#: kaggle-run.json keys that may be passed to the kernel (anything else is ignored).
SETTINGS = (
    "sources",
    "iters",
    "synth_per_category",
    "phone_copies",
    "max_side",
    "limit_per_source",
    "hard_negative_cap",
    "source_caps",
    "accept_changed_downloads",
    "candidate_url",
    "candidate_sha256",
    "download_max_mb",
    "holdout_sources",
    "memory_shots",
    "baseline",
    "max_train_tiles",
    "max_tiles_per_photo",
    "budget_hours",
    "gpus",
    "download",
    "reuse_build",
)
DATASET_SLUG = re.compile(r"^[a-z0-9][a-z0-9-]*/[a-z0-9][a-z0-9-]*(/\d+)?$")

HELP = {
    "secrets": (
        "Kaggle secrets are missing. In GitHub: Settings > Secrets and variables > Actions > "
        "New repository secret, add KAGGLE_USERNAME (your Kaggle user name, e.g. anastabba) and "
        "KAGGLE_KEY (kaggle.com > Settings > API > Create New Token; the key is in the "
        "downloaded kaggle.json, or the new-style token itself). Then re-run this workflow."
    ),
    "401": (
        "Kaggle rejected the credentials (401 Unauthorized). KAGGLE_KEY is wrong, expired or "
        "for another user than KAGGLE_USERNAME. Make a new token at kaggle.com > Settings > API "
        "and update the KAGGLE_KEY secret."
    ),
    "phone": (
        "Kaggle needs a phone-verified account to run a kernel with GPU or internet. Verify the "
        "phone number at kaggle.com > Settings > Phone verification, then re-run this workflow."
    ),
    "403": (
        "Kaggle refused the request (403 Forbidden). Either the account behind KAGGLE_KEY does not "
        "own anastabba/texpilot-retrain-v2, or it is not phone-verified (needed for GPU and "
        "internet). Check kaggle.com > Settings."
    ),
    "quota": (
        "The weekly Kaggle GPU quota is used up. It refills each week (see kaggle.com > Settings "
        "> Quotas); re-run then, or push mode smoke, which needs far less GPU time."
    ),
    "ratelimit": (
        "Kaggle rate-limited the download (429 Too Many Requests) after several retries. Wait "
        "ten minutes, then push .github/kaggle-run.json with mode collect."
    ),
    "sessions": (
        "Kaggle allows only a few GPU sessions at once and they are in use. Stop the other "
        "running notebook at kaggle.com > Code > Your Work, or wait, then re-run."
    ),
    "datasets": (
        "A dataset in dataset_sources was not found or is private to another account. Check the "
        "slugs in kernel-metadata.json and the 'datasets' list in .github/kaggle-run.json."
    ),
}


def explain(text: str) -> str | None:
    """Plain-English reason for a Kaggle CLI failure, or None when nothing is recognised."""
    t = text.lower()
    if "429" in t or "too many requests" in t or "rate limit" in t:
        return HELP["ratelimit"]
    if "phone" in t:
        return HELP["phone"]
    if "401" in t or "unauthorized" in t or "invalid credentials" in t:
        return HELP["401"]
    if "quota" in t or "exceeded" in t:
        return HELP["quota"]
    if "session" in t and ("maximum" in t or "concurrent" in t or "limit" in t):
        return HELP["sessions"]
    if "not valid dataset sources" in t:
        return HELP["datasets"]
    if "403" in t or "forbidden" in t or "permission" in t:
        return HELP["403"]
    return None


# ---- GitHub plumbing -------------------------------------------------------------------------


def output(**values) -> None:
    """Step outputs (GITHUB_OUTPUT) and a copy on stdout."""
    path = os.environ.get("GITHUB_OUTPUT")
    for key, value in values.items():
        value = "" if value is None else str(value)
        # one line: a newline in a value (Kaggle's multi-line errors) breaks GITHUB_OUTPUT
        value = " ".join(value.split("\n")).replace("\r", " ")
        print(f"{key}={value}")
        if path:
            with open(path, "a") as f:
                f.write(f"{key}={value}\n")


def summary(text: str) -> None:
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a") as f:
            f.write(text.rstrip() + "\n\n")


def fail(message: str, code: int = 1):
    one_line = message.replace("\n", " ")
    print(f"::error title=Kaggle retrain::{one_line}")
    summary(f"**Kaggle retrain failed.** {message}")
    raise SystemExit(code)


def kaggle(*args: str, check: bool = False) -> subprocess.CompletedProcess:
    proc = subprocess.run(["kaggle", *args], capture_output=True, text=True)
    text = (proc.stdout or "") + (proc.stderr or "")
    print(text.rstrip())
    if check and proc.returncode:
        fail(explain(text) or f"`kaggle {args[0]} {args[1]}` failed: {text.strip()[-500:]}")
    return proc


# ---- subcommands -----------------------------------------------------------------------------


def cmd_credentials(a) -> None:
    user = os.environ.get("KAGGLE_USERNAME", "").strip()
    key = os.environ.get("KAGGLE_KEY", "").strip()
    token = os.environ.get("KAGGLE_API_TOKEN", "").strip()
    if key.startswith("KGAT_"):  # a new-style API token pasted into KAGGLE_KEY
        token, key = token or key, ""
    if not token and not (user and key):
        if a.soft:
            print("::notice title=Kaggle retrain::Kaggle secrets not set; nothing to do.")
            output(configured="false")
            return
        fail(HELP["secrets"])
    folder = Path.home() / ".kaggle"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    if token:
        path = folder / "access_token"
        path.write_text(token)
    else:
        path = folder / "kaggle.json"
        path.write_text(json.dumps({"username": user, "key": key}))
    path.chmod(0o600)
    print(f"Kaggle credentials written to {path} (mode 600)")
    output(configured="true")


def read_run_config(path: Path) -> dict:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text())
    except json.JSONDecodeError as exc:
        fail(f"{path} is not valid JSON: {exc}")
    if not isinstance(data, dict):
        fail(f'{path} must hold a JSON object such as {{"mode": "smoke"}}')
    return data


def select_kernel(config: Path) -> None:
    """Point every command at the notebook kaggle-run.json names (default: KERNEL)."""
    global KERNEL
    if not str(config) or not config.is_file():
        return
    name = str(read_run_config(config).get("kernel", "") or "").strip().lower()
    base = KERNEL.split("/", 1)[1]
    if not name or name == base:
        return
    suffix = name[len(base) + 1 :] if name.startswith(base + "-") else ""
    if not KERNEL_SUFFIX.match(suffix):
        fail(f'"kernel" must be {base} or {base}-<suffix> (a-z, 0-9, hyphens), got {name!r}')
    KERNEL = f"{KERNEL.split('/', 1)[0]}/{base}-{suffix}"


def cmd_mode(a) -> None:
    event = os.environ.get("EVENT_NAME", "")
    cfg = read_run_config(Path(a.config))
    if event == "schedule":
        mode = "daily" if os.environ.get("SCHEDULE", "").strip() == DAILY_CRON else "collect"
    elif event == "workflow_dispatch":
        mode = os.environ.get("INPUT_MODE") or "collect"
    else:
        mode = str(cfg.get("mode", "smoke"))
    mode = mode.strip().lower()
    if mode not in ("smoke", "full", "memory", "compare", "daily", "collect", "check"):
        fail(
            f"mode must be smoke, full, memory, compare, daily, collect or check, got {mode!r} "
            f"(from {a.config})"
        )
    output(mode=mode)


def parse_quota(text: str):
    """(used h, limit h, left h, reset) of the GPU line of `kaggle quota`, or None. The columns
    are used, remaining, limit: ``GPU  6.05h  23.95h  30.00h  2026-12-26T00:00:00+00:00`` (20 Dec,
    after a 6 h run) means 23.95 h left of 30."""
    from datetime import datetime, timezone

    m = QUOTA_GPU.search(text or "")
    if not m:
        return None
    reset = datetime.fromisoformat(m.group(4).replace("Z", "+00:00"))
    if reset.tzinfo is None:
        reset = reset.replace(tzinfo=timezone.utc)
    used, left, limit = float(m.group(1)), float(m.group(2)), float(m.group(3))
    return used, limit, left, reset


def last_full_run(docs: Path):
    """UTC start of the newest full run collected under ``docs`` (its run_id.txt), or None."""
    from datetime import datetime, timezone

    starts = []
    for f in docs.glob("*-full*/run_id.txt"):
        m = re.match(r"(\d{8}-\d{6})-full", f.read_text().strip())
        if m:
            starts.append(
                datetime.strptime(m.group(1), "%Y%m%d-%H%M%S").replace(tzinfo=timezone.utc)
            )
    return max(starts, default=None)


def too_soon(last, now, every_days: int) -> bool:
    """True while the last full run started less than ``every_days`` days ago, less 8 hours of
    slack for a late GitHub cron (the 20:40 UTC cron has fired up to 3.5 h late)."""
    if every_days <= 1 or last is None:
        return False
    return (now - last).total_seconds() < every_days * 86400 - 8 * 3600


def daily_budget(
    left: float, reset, now, agreed: float | None = None, every_days: int = 1
) -> float:
    """GPU hours for today's run. With ``agreed`` (kaggle-daily.json budget_hours, the share
    agreed with the fabric retrain for the week): that, or less when the week can't afford it.
    Without: what is left this week, less a reserve, shared evenly over the days before the
    quota resets (today's included), less the fabric retrain's daily share. Never more than one
    Kaggle session."""
    seconds = max(0.0, (reset - now).total_seconds())
    days_left = max(1, int(-(-seconds // 86400)))  # ceil: days until the reset, today included
    runs_left = max(1, -(-days_left // max(1, every_days)))  # one run every ``every_days`` days
    even = max(0.0, left - RESERVE_HOURS) / runs_left
    share = min(float(agreed), even) if agreed else even - OTHER_DAILY_HOURS
    return round(min(MAX_SESSION_HOURS, max(0.0, share)), 2)


def cmd_daily(a) -> None:
    """Daily gate. Prints why it skips; never fails the job, so a busy day stays green."""
    from datetime import datetime, timezone

    base = read_run_config(Path(a.base))
    paused = str(base.get("paused_until") or "")
    if paused and datetime.now(timezone.utc).isoformat() < paused:
        summary(f"Daily retrain paused until {paused} (kaggle-daily.json).")
        output(go="false", reason=f"paused until {paused}")
        return
    every = int(base.get("every_days") or 1)
    last = last_full_run(Path(a.docs))
    if too_soon(last, datetime.now(timezone.utc), every):
        summary(
            f"Daily retrain skipped: runs every {every} days; last started {last:%d %b %H:%M} UTC."
        )
        output(go="false", reason=f"every {every} days; last run {last:%d %b %H:%M} UTC")
        return
    state, _ = status(strict=False)
    if state in RUNNING:
        summary(f"Daily retrain skipped: `{KERNEL}` is still {state}; it is collected later.")
        output(go="false", reason=f"kernel {state}")
        return
    proc = subprocess.run(["kaggle", "quota"], capture_output=True, text=True)
    quota = parse_quota((proc.stdout or "") + (proc.stderr or ""))
    if quota is None:
        hours = float(a.fallback_hours)
        note = f"quota unreadable; {hours} h"
    else:
        used, limit, left, reset = quota
        agreed = base.get("budget_hours")
        hours = daily_budget(left, reset, datetime.now(timezone.utc), agreed, every)
        note = f"{left:.1f} of {limit:.0f} GPU h left until {reset:%a %d %b %H:%M} UTC"
    if hours < MIN_DAILY_HOURS:
        summary(f"Daily retrain skipped: {note}, {hours} h per day is under {MIN_DAILY_HOURS} h.")
        output(go="false", reason=note)
        return
    cfg = dict(base)
    cfg.pop("paused_until", None)
    cfg.update(mode="full", budget_hours=hours)
    cfg["note"] = f"{cfg.get('note') or 'daily retrain'} ({note}; budget {hours} h)"
    Path(a.out).write_text(json.dumps(cfg, indent=2) + "\n")
    summary(f"Daily retrain: {note}; this run gets {hours} h.")
    output(go="true", config=a.out, budget=hours)


def bake(
    src: Path, dst: Path, settings: dict, datasets: list[str], kernels: list[str] = ()
) -> Path:
    """Copy the kernel folder with ``settings`` baked into run.py's BAKED line (a kernel cannot
    read GitHub's environment) and any extra Kaggle datasets added to the metadata."""
    dst.mkdir(parents=True, exist_ok=True)
    code = (src / "run.py").read_text()
    marker = re.compile(r"^BAKED: dict = \{\}.*$", re.M)
    if len(marker.findall(code)) != 1:
        raise ValueError("run.py must contain exactly one 'BAKED: dict = {}' line")
    literal = repr(json.dumps(settings, sort_keys=True))
    code = marker.sub(lambda _: f"BAKED: dict = json.loads({literal})  # baked by CI", code)
    (dst / "run.py").write_text(code)
    meta = json.loads((src / "kernel-metadata.json").read_text())
    if meta["id"] != KERNEL:  # a sibling notebook: Kaggle derives the slug from the title
        meta["id"] = KERNEL
        meta["title"] = KERNEL.split("/", 1)[1]
    for slug in datasets:
        if not DATASET_SLUG.match(slug):
            raise ValueError(f"not a Kaggle dataset slug: {slug!r}")
        if slug not in meta["dataset_sources"]:
            meta["dataset_sources"].append(slug)
    for slug in kernels:  # notebook outputs, e.g. an earlier run's packed set (reuse_build)
        if not DATASET_SLUG.match(slug):
            raise ValueError(f"not a Kaggle notebook slug: {slug!r}")
        if slug not in meta.setdefault("kernel_sources", []):
            meta["kernel_sources"].append(slug)
    (dst / "kernel-metadata.json").write_text(json.dumps(meta, indent=2) + "\n")
    return dst


def cmd_bake(a) -> None:
    cfg = read_run_config(Path(a.config))
    settings = {k: cfg[k] for k in SETTINGS if k in cfg}
    settings.update(mode=a.mode, branch=a.branch, commit=a.commit, note=str(cfg.get("note", "")))
    settings["kernel"] = KERNEL
    datasets = cfg.get("datasets", [])
    kernels = cfg.get("kernel_sources", [])
    if not isinstance(datasets, list) or not isinstance(kernels, list):
        fail("'datasets' and 'kernel_sources' in kaggle-run.json must be lists of owner/slug")
    try:
        bake(HERE, Path(a.dst), settings, [str(d) for d in datasets], [str(k) for k in kernels])
    except ValueError as exc:
        fail(str(exc))
    print("baked settings:", json.dumps(settings))


def parse_status(text: str) -> tuple[str, str]:
    m = re.search(r'has status "([^"]+)"', text)
    if not m:
        return "unknown", ""
    state = m.group(1).split(".")[-1].strip().lower()
    msg = re.search(r'Failure message: "(.*)"', text, re.S)
    return state, msg.group(1).strip() if msg else ""


def status(strict: bool = True) -> tuple[str, str]:
    """(state, failure message). A kernel never pushed reads "missing" (Kaggle answers 404, or
    403 "kernels.get"); ``strict`` stops on bad credentials or quota, else returns "unknown"."""
    proc = kaggle("kernels", "status", KERNEL)
    text = (proc.stdout or "") + (proc.stderr or "")
    if proc.returncode or "has status" not in text:
        lower = text.lower()
        if "404" in text or "not found" in lower or "kernels.get" in lower:
            return "missing", text.strip()
        reason = explain(text)
        if reason and strict and "kernels.get" not in lower:
            fail(reason)
        return "unknown", text.strip()
    return parse_status(text)


def cmd_status(a) -> None:
    state, message = status()
    if state in ("missing", "unknown"):
        print(f"::notice title=Kaggle retrain::{KERNEL} has no run to collect ({state}).")
    output(state=state, message=message[:500])


def cmd_push(a) -> None:
    state, _ = status(strict=False)  # the push itself reports credential problems clearly
    if state in RUNNING:
        fail(
            f"{KERNEL} is still {state}. A new push would start a second GPU session; wait for "
            'it, or set "mode": "collect" in .github/kaggle-run.json to fetch its results.'
        )
    deadline = time.time() + a.slot_minutes * 60
    while True:
        proc = kaggle("kernels", "push", "-p", a.dir)
        text = (proc.stdout or "") + (proc.stderr or "")
        # Kaggle runs two GPU sessions at once (the daily fault run and the fabric job share
        # them): wait for a free one rather than fail.
        if SESSIONS_FULL not in text.lower() or time.time() + 300 > deadline:
            break
        print("both Kaggle GPU sessions are in use; trying again in 5 min", flush=True)
        time.sleep(300)
    if proc.returncode or "push error" in text.lower() or "successfully" not in text.lower():
        fail(explain(text) or f"kaggle kernels push failed: {text.strip()[-600:]}")
    if "not valid dataset sources" in text:
        print(f"::warning title=Kaggle retrain::{HELP['datasets']}")
    url = re.search(r"https://www\.kaggle\.com/\S+", text)
    output(pushed="true", url=url.group(0) if url else "")
    summary(f"Pushed `{KERNEL}`: {url.group(0) if url else ''}")


def cmd_wait(a) -> None:
    deadline = time.time() + a.minutes * 60
    last, started, polls = None, time.time(), 0
    while True:
        state, message = status()
        if state != last or polls % 10 == 0:
            print(f"[{(time.time() - started) / 60:5.1f} min] {KERNEL}: {state}", flush=True)
            last = state
        polls += 1
        if state in FINISHED:
            output(state=state, message=message[:500])
            return
        if time.time() + a.interval > deadline:
            print(
                f"::notice title=Kaggle retrain::{KERNEL} is still {state} after {a.minutes} "
                "min. Its results will be collected by the 2-hourly schedule (when this "
                "workflow is on the default branch), by running this workflow with mode "
                'collect, or by pushing "mode": "collect" in .github/kaggle-run.json.'
            )
            summary(f"`{KERNEL}` still **{state}**; collect later (mode collect).")
            output(state=state, message="")
            return
        time.sleep(a.interval)


# ---- collect ---------------------------------------------------------------------------------


def log_text(out: Path) -> str:
    """The kernel's own log.txt if it wrote one, else Kaggle's JSON session log as text."""
    if (out / "log.txt").is_file():
        return (out / "log.txt").read_text(errors="replace")
    for path in out.glob("*.log"):
        raw = path.read_text(errors="replace")
        try:
            entries = json.loads(raw)
            return "".join(e.get("data", "") for e in entries if isinstance(e, dict))
        except json.JSONDecodeError:
            return raw
    return ""


def tail(text: str, lines: int = 300) -> str:
    return "\n".join(text.splitlines()[-lines:]) + "\n"


def already_collected(docs: Path, run_id: str) -> Path | None:
    for marker in docs.glob("*/run_id.txt"):
        if marker.read_text().strip() == run_id:
            return marker.parent
    return None


def pack_model(out: Path, dest: Path) -> Path | None:
    model = out / MODEL_DIR
    packed = model.parent / f"{model.name}.tar.gz"  # newer kernels pack the folder themselves
    if packed.is_file():
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(packed), dest)
        return dest
    if not (model / "config.json").is_file():
        return None
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(dest, "w:gz") as tar:
        tar.add(model, arcname=model.name)
    return dest


def remote_tags() -> set[str]:
    proc = subprocess.run(["git", "ls-remote", "--tags", "origin"], capture_output=True, text=True)
    return {
        line.split("refs/tags/")[-1] for line in proc.stdout.splitlines() if "refs/tags/" in line
    }


def collect(out: Path, docs: Path, state: str, message: str, artifact: Path) -> dict:
    """Write the docs folder and the artifact folder from downloaded kernel outputs."""
    metrics = {}
    if (out / "metrics.json").is_file():
        metrics = json.loads((out / "metrics.json").read_text())
    log = log_text(out)
    run_id = metrics.get("run_id")
    if not run_id:
        m = re.search(r"^RUN_ID (\S+)", log, re.M)
        if m:
            run_id = m.group(1)
        elif log.strip():  # crashed before printing its id: name it by its log, stably
            run_id = "unknown-" + hashlib.sha1(log.encode()).hexdigest()[:12]
        else:
            print(f"::warning title=Kaggle retrain::{KERNEL} output has no metrics and no log")
            return {"run_id": "", "docs_dir": "", "already": ""}
    if (done := already_collected(docs, run_id)) is not None:
        return {"run_id": run_id, "docs_dir": "", "already": str(done)}
    date = f"{run_id[:4]}-{run_id[4:6]}-{run_id[6:8]}" if run_id[:8].isdigit() else "undated"
    mode = metrics.get("config", {}).get("mode") or (
        run_id.rsplit("-", 1)[-1] if run_id[:8].isdigit() else "unknown"
    )
    name = f"{date}-{mode}"
    folder, n = docs / name, 2
    while folder.exists():
        folder, n = docs / f"{name}-{n}", n + 1
    folder.mkdir(parents=True)
    for file in ("report.md", "metrics.json", "stats.json", "DATASET_CARD.md"):
        if (out / file).is_file():
            shutil.copy(out / file, folder / file)
    (folder / "log-tail.txt").write_text(tail(log))
    (folder / "run_id.txt").write_text(run_id + "\n")
    if state != "complete":
        errors = [line for line in log.splitlines() if re.search(r"error|traceback", line, re.I)]
        (folder / "ERROR.md").write_text(
            f"# Kernel {KERNEL} ended with status `{state}`\n\n"
            f"Kaggle's failure message: {message or '(none)'}\n\n"
            "Lines of the log that mention an error (full tail in log-tail.txt):\n\n```\n"
            + "\n".join(errors[-40:])
            + "\n```\n"
        )
    artifact.mkdir(parents=True, exist_ok=True)
    tar = pack_model(out, artifact / f"fault-texpilot-v2-{run_id}.tar.gz")
    for extra in ("manifest.csv", "metrics.json", "report.md", "log.txt"):
        if (out / extra).is_file():
            shutil.copy(out / extra, artifact / extra)
    if (out / "results").is_dir():
        shutil.copytree(out / "results", artifact / "results", dirs_exist_ok=True)
    release = bool(tar and state == "complete" and tar.stat().st_size < RELEASE_LIMIT)
    tag = f"retrain-v2-{date}-{mode}"
    if release:
        taken = remote_tags()
        n = 2
        while tag in taken:
            tag, n = f"retrain-v2-{date}-{mode}-{n}", n + 1
    return {
        "run_id": run_id,
        "docs_dir": str(folder),
        "model_tar": str(tar) if tar else "",
        "model_bytes": tar.stat().st_size if tar else 0,
        "release": "true" if release else "false",
        "tag": tag if release else "",
        "artifact_name": f"retrain-v2-{run_id}",
    }


def cmd_collect(a) -> None:
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    # Skip the dataset images (they stay as kernel output on Kaggle); keep everything else.
    # The loose model folder (older runs) holds a whole Dinomaly checkout: thousands of files
    # that trip Kaggle's rate limit. New runs ship it as one model/<name>.tar.gz instead.
    pattern = rf"^(?!{DATASET_DIR}/|{DATASET_DIR}\.tar$|model/[^/]+/Dinomaly/)"
    for attempt in range(4):
        proc = kaggle("kernels", "output", KERNEL, "-p", str(out), "--file-pattern", pattern)
        text = (proc.stdout or "") + (proc.stderr or "")
        if "429" not in text and "too many requests" not in text.lower():
            break
        wait = 60 * (attempt + 1)
        print(f"Kaggle rate limit (429); retrying in {wait} s", flush=True)
        time.sleep(wait)
    else:
        if not (out / "metrics.json").is_file():
            fail(HELP["ratelimit"])
        print(
            "::warning title=Kaggle collect::rate-limited before every file came down; "
            "the report and metrics did, so collecting what is there",
            flush=True,
        )
    if proc.returncode and not (out / "metrics.json").is_file():
        text = (proc.stdout or "") + (proc.stderr or "")
        if "file-pattern" in text or "unrecognized" in text:  # older CLI: take everything
            proc = kaggle("kernels", "output", KERNEL, "-p", str(out))
        if proc.returncode:
            fail(explain(text) or f"could not download the kernel output: {text.strip()[-500:]}")
    info = collect(out, Path(a.docs), a.state, a.message or "", Path(a.artifact))
    if info.get("already"):
        print(f"run {info['run_id']} was already collected into {info['already']}; nothing to do")
    output(**{k: v for k, v in info.items() if k != "already"})
    if info.get("docs_dir"):
        report = Path(info["docs_dir"]) / "report.md"
        summary(report.read_text() if report.is_file() else f"Collected {info['run_id']}.")


def main(argv=None) -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("credentials")
    p.add_argument("--soft", action="store_true", help="missing secrets are a notice, not an error")
    p = sub.add_parser("mode")
    p.add_argument("--config", default=".github/kaggle-run.json")
    p = sub.add_parser("bake")
    p.add_argument("--dst", required=True)
    p.add_argument("--config", default=".github/kaggle-run.json")
    p.add_argument("--mode", required=True, choices=("smoke", "full", "memory", "compare"))
    p.add_argument("--branch", required=True)
    p.add_argument("--commit", default="")
    p = sub.add_parser("push")
    p.add_argument("--dir", required=True)
    p.add_argument(
        "--slot-minutes", type=float, default=0, help="wait this long for a free GPU session"
    )
    sub.add_parser("status")
    p = sub.add_parser("daily")
    p.add_argument("--base", default=".github/kaggle-daily.json")
    p.add_argument("--out", required=True)
    p.add_argument("--fallback-hours", type=float, default=3.0)
    p.add_argument("--docs", default="scanner/docs/retrain-v2")
    p = sub.add_parser("wait")
    p.add_argument("--minutes", type=float, default=320)
    p.add_argument("--interval", type=int, default=60)
    p = sub.add_parser("collect")
    p.add_argument("--state", required=True)
    p.add_argument("--message", default="")
    p.add_argument("--out", required=True)
    p.add_argument("--docs", default="scanner/docs/retrain-v2")
    p.add_argument("--artifact", required=True)
    a = ap.parse_args(argv)
    select_kernel(Path(getattr(a, "config", None) or os.environ.get("RUN_CONFIG", "")))
    {
        "credentials": cmd_credentials,
        "mode": cmd_mode,
        "bake": cmd_bake,
        "push": cmd_push,
        "status": cmd_status,
        "daily": cmd_daily,
        "wait": cmd_wait,
        "collect": cmd_collect,
    }[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main())
