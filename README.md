# TexPilot

Final Year Project, CSE 493/494, IBA (School of Mathematics and Computer Science).

**Can a cutter recover more usable pieces from flawed cloth without increasing rejects?**
Sign in to [TexPilot](https://yarnflow.yarnflow-workspace.workers.dev/scan) and select
**Flat fabric for cutting**. Photograph one flat rectangular
remnant edge to edge with the grain vertical. Select **Plan cuts around faults**, enter measured
dimensions and blank size including allowances, and verify each mark on the cloth. Add missed
faults and set a clearance. Compare a fixed grid with shifted strips, then print the selected
positions. Neither layout authorizes cutting or changes stock. The hosted scanner stores photos
in a private Modal Volume. For a demo without photo storage, use the [local setup](#quick-start).

**Save review** downloads a JSON record of the suggestions, corrections, selected layout, scan
ID and photo hash. Keep the original image separately and reuse the same roll ID across photos.
Reviewers see suggestions before making corrections. Use these records for error analysis and
have an independent inspector label a separate evaluation set.

The [WFDD experiment](scanner/docs/results.md#cutting-around-faults) compares three layouts
on 444 laboratory photos. Open `scanner/runs/cut_benchmark/replay.html` locally after generating
it to inspect every success and failure offline.

| Folder | What | Stack |
|---|---|---|
| [`yarnflow/`](yarnflow/) | **Yarnflow**, the factory app: yarn and fabric stock, production, quality, sales, dispatch and the scanner screen. Web app on a Cloudflare Worker with D1, plus an iPhone app in `ios/`. | React, TypeScript, Vite, Cloudflare Workers, Swift |
| [`scanner/`](scanner/) | **TexPilot scanner**. Takes one photo, optionally with the care label. Returns the garment, the fabric structure, the composition group and any fabric faults, then checks them against the label: PASS, FLAG or INSUFFICIENT_EVIDENCE. | Python, FastAPI, PyTorch |

Yarnflow calls the scanner's HTTP API (`GET /api/v1/model`, `POST /api/v1/scan`, `POST /api/v1/spec`).
The live app reaches it through the Worker secret `TEXPILOT_API_URL`.

## Quick start

For a local cutting demo with the existing weights, activate the scanner ML environment
with `source scanner/.venv/bin/activate` after setup, or `source .venv/bin/activate` if
the environment is at the repository root.
Run each line below from the repository root in its own terminal. This uses an in-memory
factory database and disables scan storage. Open `http://127.0.0.1:8788/scan` and sign in
as Anas with the local example PIN `2468`.

```sh
cd scanner && TEXPILOT_VISION=scanner TEXPILOT_FAULT_MODEL=models/fault-wfdd-v1 TEXPILOT_SCAN_STORE=none TEXPILOT_OCR_BACKEND=none python -m uvicorn services.api.main:app --host 127.0.0.1 --port 8000
cd yarnflow && npm run build && YARNFLOW_SQLITE_PATH=:memory: YARNFLOW_SEED_PIN=2468 TEXPILOT_API_URL=http://127.0.0.1:8000 npm run api:dev
```

The demo disables label OCR. For a fresh checkout follow [the installation order](AGENTS.md).
See the [current handover](.orca/HANDOFF.md) and [measured results](scanner/docs/results.md).

## Current models

| Task | Model | Test macro F1 |
|---|---|---:|
| Fabric structure (24 classes) | SigLIP 2 + LoRA, `scanner-v8` | 0.767 |
| Composition group (8 groups) | linear head, `custom/mix` | 0.714 |
| Fabric fault | Dinomaly on DINOv2, `fault-wfdd-v1` (WFDD) | 0.871 |

These are catalogue or benchmark test sets, not phone photos.
