import csv
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / "data" / "fabric_presence"
BASE = ROOT.parent / "no_fabric_gate"
phones = json.loads((BASE / "phone.json").read_text())
coco = json.loads((BASE / "coco.json").read_text())
swatch = next(
    r["path"]
    for r in csv.DictReader((BASE / "manifest.csv").open())
    if r["source"] == "swatch" and r["split"] == "val"
)
cases = {
    "phone garment": phones[66],
    "phone blue fabric": phones[1],
    "WFDD swatch": swatch,
    "cup and scissors": coco[75][0],
    "bare building": coco[174][0],
    "bus": coco[206][0],
}
directory = ROOT / "smoke"
directory.mkdir(exist_ok=True)
for case, path in cases.items():
    raw = subprocess.check_output(
        [
            "curl",
            "-fsS",
            "--max-time",
            "90",
            "-F",
            f"surface_image=@{path}",
            "http://127.0.0.1:8001/api/v1/scan",
        ]
    )
    (directory / f"{case}.json").write_bytes(raw)
    row = json.loads(raw)
    print(
        json.dumps(
            {
                "photo": case,
                "verdict": row["verdict"],
                "flags": [f["code"] for f in row["flags"]],
                "garment": (row["garment"] or {}).get("label"),
                "structure": (row["structure"] or {}).get("label"),
                "treatment": (row["treatment"] or {}).get("label"),
                "fibre_family": (row["fibre_family"] or {}).get("label"),
                "custom_answers": [
                    name for name, value in row["custom"].items() if value is not None
                ],
                "fault": None
                if row["fault"] is None
                else {
                    key: row["fault"][key] for key in ["reference", "is_fault", "skipped_reason"]
                },
                "timings_ms": row["timings_ms"],
            },
            ensure_ascii=False,
        ),
        flush=True,
    )
