"""Kaggle entry point for the Pakistani shop fabric-type job (training/pk_fabric).

CI (training/pk_fabric/ci.py bake) copies this file into the kernel folder with the run's
settings baked into the BAKED line. The kernel clones the public TexPilot repository at that
commit and runs one stage: "scrape" collects the shop photos (CPU, internet), "train" crops,
encodes and retrains on them (both T4s). Everything it prints also goes to log.txt.
"""

import json
import os
import subprocess
import sys

BAKED: dict = {}  # replaced by CI
REPO = "https://github.com/AnasTabba/TexPilot"
SRC = "/kaggle/temp/texpilot"
OUT = "/kaggle/working"


class Tee:
    def __init__(self, *streams):
        self.streams = streams

    def write(self, s):
        for st in self.streams:
            st.write(s)
            st.flush()

    def flush(self):
        for st in self.streams:
            st.flush()


def main():
    os.makedirs(OUT, exist_ok=True)
    log = open(f"{OUT}/log.txt", "a")  # noqa: SIM115 -- open for the whole run
    sys.stdout = Tee(sys.__stdout__, log)
    sys.stderr = Tee(sys.__stderr__, log)
    s = dict(BAKED)
    print("settings:", json.dumps(s), flush=True)
    if not os.path.isdir(SRC):
        subprocess.run(
            ["git", "clone", "--filter=blob:none", "--branch", s["branch"], REPO, SRC], check=True
        )
    if s.get("commit"):
        subprocess.run(["git", "-C", SRC, "checkout", "-q", s["commit"]], check=True)
    os.chdir(f"{SRC}/scanner")
    sys.path.insert(0, f"{SRC}/scanner")
    if s["stage"] == "scrape":
        import glob

        from training.pk_fabric import scrape

        smoke = s.get("mode") == "smoke"
        args = ["--out", f"{OUT}/pk_shops"]
        prev = sorted(glob.glob("/kaggle/input/**/pk_shops/manifest.csv", recursive=True))
        if prev:  # earlier collections, attached as this kernel's sources
            args += ["--prev", *[os.path.dirname(p) for p in prev]]
            print("earlier collections:", prev, flush=True)
        args += ["--max-pages", "1", "--max-images", "40", "--hours", "0.4"] if smoke else []
        for key in ("max_images", "per_product", "hours", "gap", "max_pages"):
            if key in s and not smoke:
                args += [f"--{key.replace('_', '-')}", str(s[key])]
        if s.get("stores"):
            args += ["--stores", *s["stores"]]
        scrape.main(args)
        with open(f"{OUT}/pk_shops/stats.json") as f:
            stats = json.load(f)
        with open(f"{OUT}/pk_shops/totals.json") as f:
            totals = json.load(f)
        with open(f"{OUT}/stats.json", "w") as f:
            json.dump(stats, f, indent=1)
        metrics = {"run_id": s["run_id"], "config": s, "kernel": s.get("kernel", "")}
        metrics |= {"photos": totals["photos_new"]} | totals
        with open(f"{OUT}/metrics.json", "w") as f:
            json.dump(metrics, f, indent=1)
    else:
        from training.pk_fabric import train

        train.run(s)


main()
