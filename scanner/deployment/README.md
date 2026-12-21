# Host TexPilot on Modal

The `texpilot-scanner` app serves the FastAPI scanner at
`https://anastabba--texpilot-scanner-scanner.us-east.modal.run`. The deployment requests
four physical CPU cores and 8 GiB RAM, allows one container, and scales to zero with
a 30-second scaledown window. One scan can run at a time. The Yarnflow client allows
120 seconds per request.

The deployment packages scanner-v8, six taught heads in `models/custom`, and the
Dinomaly fault bundle in `models/fault-texpilot-v2` (fetch it with `make fault-v2`). When
`models/pk-fabric-v1` is there (fetch it with `make pk-fabric`), the retrained fabric-type head
is packaged too and answers the fabric type (`TEXPILOT_FABRIC_TYPE_HEAD`); without the folder,
or with `TEXPILOT_PK_FABRIC=off` at deploy time, the image is as before and the installed
`local_fabric` head answers. The image build caches OWLv2 and DINO
weights and the PaddleOCR assets. PaddleOCR runs in its own Linux virtual environment
with oneDNN disabled to avoid a Paddle inference error on this CPU image.
Scan records and photos are stored in the private `texpilot-scanner-scans` Modal Volume.
The image build uses the scanner's serving code and model bundles. Scan history,
training datasets, and credentials stay out of the image.

## Cut planning release

On 15 Dec 2026 we deployed `65ae294` to Modal v11, then to the
[Yarnflow Worker](https://yarnflow.yarnflow-workspace.workers.dev/scan) at 100% traffic
(version `18480312-729f-4ed6-bef1-2ca952571895`). The prior versions were Modal v10 and
Worker `deb04ebe-ad8e-479d-b62a-be96697d78bd`. No database migration or secret change.

Direct Modal checks returned HTTP 200 using a temporary proxy credential, removed after
verification. These are individual request times from one release, not performance targets.

| Request | Client time | Observed result |
|---|---:|---|
| Model after release | 45.66 s | Ready with scanner-v8, OWLv2, PaddleOCR, six custom heads and fault-wfdd-v1 |
| Flat WFDD swatch | 8.65 s | Full frame, no garment detector, four regions matching the offline replay |
| Catalogue jeans and separate care label during snapshot creation | 63.23 s | Pants, denim, 100% cotton from OCR and a completed fault check |
| Same garment and label after scale to zero | 21.92 s | Same outputs after snapshot restore, earlier photos persisted in the Volume |

Both model endpoints returned HTTP 401 without authentication. The live scanner HTML, JS,
CSS and service worker matched the local build. The signed-in production path through
Yarnflow still needs verification with a valid browser session. Use approved images, check
both scan modes and leave the inventory inspection unsaved.

## Deploy or redeploy

Use the owner's `anastabba` Modal profile in the `main` environment. The same workspace
runs `facescan` and shares the Starter plan's $30 monthly compute credit. Check the
remaining credit and the workspace out-of-pocket cap in **Settings → Usage & Billing**
before a new build. Leave the shared account settings and `facescan` in place.

Run from the repository root. If you work in a separate worktree, symlink
`scanner/models/` to the trained models in the main checkout. With the models
already present, skip the `ln` command. Keep the symlink out of Git.

```sh
cd scanner
ln -s /absolute/path/to/main/checkout/scanner/models models
uvx --python 3.12 --from modal==1.6.4 modal deploy deployment/modal_scanner.py \
  --profile anastabba --env main
```

`modal deploy` publishes a persistent HTTPS endpoint. Redeploying under the same app
and function names retains the URL, proxy authentication and Volume. Keep the URL
and token in the Worker secrets.

## Preview scanner (try a branch without touching the live one)

Set `TEXPILOT_MODAL_APP` to deploy a second, separate app. It gets its own URL (label
`<app>-scanner`) and its own scan Volume (`<app>-scans`); the live `texpilot-scanner` app is
not touched. It runs on the same Modal account, so it costs the same as the live scanner while
it is warm, and nothing while idle (scale to zero).

```sh
cd scanner
TEXPILOT_MODAL_APP=texpilot-scanner-preview \
  uvx --python 3.12 --from modal==1.6.4 modal deploy deployment/modal_scanner.py \
  --profile anastabba --env main
```

Then set the GitHub repository variable `PREVIEW_SCANNER_URL` (Settings > Secrets and
variables > Actions > Variables) to the https address `modal deploy` prints, and rerun the
"Preview (fyp branch)" workflow. Only the preview link then scans with it; the live app keeps
the live scanner. The proxy-auth token is per Modal workspace, so the Worker's existing token
works for both. Delete the variable to point the preview back at the live scanner.

## Cold start (memory snapshot)

The scanner is an `@app.cls` with `enable_memory_snapshot=True`. `@modal.enter(snap=True)`
loads scanner-v8, OWLv2, the heads and both Dinomaly copies, then runs one throwaway scan so
first-inference setup is in the snapshot. A restored container skips all of that; the FastAPI
lifespan reuses the loaded models (`services/api/main.py: load_models`). The PaddleOCR
subprocess cannot be snapshotted: `@modal.enter(snap=False)` starts it in a background
thread after restore, and the first label read waits for it. `/api/v1/model` never waits.
The endpoint label `texpilot-scanner-scanner` keeps the URL the Worker uses.

Measured 11 December 2026, CPU only, snapshot already built, three cold starts
(`modal container list` empty before each):

| Request after sleep | Run 1 | Run 2 | Run 3 | Before |
| --- | ---: | ---: | ---: | ---: |
| `GET /api/v1/model` | 10.4 s | 7.2 s | 6.1 s | ~30-45 s |
| `POST /api/v1/scan` (garment + label) | 37.5 s | 69.0 s | 42.6 s | 65.75 s |

Warm scan: 29-30 s right after a cold start (OCR still starting), about 20 s later.
Model target (15 s) is met. The 30 s scan target is not: a restored scan takes about
40 s, because PaddleOCR boots (~15 s) after restore and the scan competes with it for two
cores. Run 2 hit a start where Modal built a fresh snapshot instead of restoring (log:
`Creating CPU memory snapshot`), which adds about 30 s. The first requests after every
`modal deploy` build the snapshot and are slow (62 s and 71 s here), so send a request or
two after deploying before demonstrating. Cold scan cost at $0.00005284 per second (2 cores,
12 GiB, request seconds as proxy): about $0.0021 for 40 s, $0.0036 for the 69 s start.
No errors in `modal app logs`, including OCR, after restore. The care label was a rendered
text image (no real label photo was on hand); the garment was a stored phone photo.

## Scan speed (4 cores, 8 GiB)

Where a warm scan went on 2 cores (`timings_ms`, ms): garment detector 7,800, fault model
9,500, fabric heads 3,500, fibre model 400, label reader 3,600, total 25,000. The vision
models dominate; OCR (a separate process) now runs in a thread while they run
(`services/api/pipeline.py`). Settings changed: `cpu=4`, torch/MKL threads 4, `memory=8192`
(5 scans in a row with no out-of-memory error; 12 GiB was not needed). Not tried: skipping
OCR rotations (needs `services/ocr`, untouched) and `cpu=8`.

| Setting (11 Dec 2026) | Warm scan, client | Cold scan, client | Cost warm | Cost cold |
| --- | ---: | ---: | ---: | ---: |
| Before: 2 cores, 12 GiB | ~30 s (25 s exec) | 37-69 s | ~$0.0013-0.0016 | $0.0021-0.0036 |
| 4 cores, 12 GiB, OCR serial | 19.4 s | not run | $0.0015 | not run |
| 4 cores, 12 GiB, OCR parallel | 18.2-19.1 s | not run | $0.0014 | not run |
| After: 4 cores, 8 GiB, OCR parallel | 14.7-16.7 s (13-14 s exec) | 20.2, 24.7, 26.1 s | $0.0010 | $0.0014-0.0018 |

Cost uses $0.00007016 per second (4 cores, 8 GiB) on request seconds. Cold `/api/v1/model`
read 5.2 s, 22.6 s and 50.3 s; the last two coincided with Modal building a fresh snapshot
instead of restoring, so the 15 s model target holds only when a snapshot restores.

## Authentication and cutover

Modal proxy authentication accepts `Authorization: Bearer <proxy-key>.<proxy-secret>`.
The Yarnflow Worker sends that header upstream after validating the Yarnflow PIN
session. Browser cookies and browser-supplied authorization headers stay with Yarnflow.
All Modal routes require proxy credentials.

Use a dedicated proxy token for Yarnflow and allow it to authenticate in `main`
with `modal workspace proxy-tokens allow <proxy-key> main`. Keep the combined
credential out of files, command arguments, logs and frontend settings. Updating
either secret publishes a configuration version of the existing Worker. Change the URL
before writing a new token so the new credential only goes to its intended origin.

```sh
cd yarnflow
npx wrangler secret put TEXPILOT_API_URL
npx wrangler secret put TEXPILOT_API_TOKEN
```

Stop the Yarnflow tunnel supervisor before setting the secrets. Avoid running
`yarnflow/scripts/scanner-tunnel.sh` after cutover. It can overwrite the Worker's
scanner URL with a temporary tunnel. The previous `trycloudflare.com` endpoint
returned HTTP 502 before cutover and stopped resolving after the Yarnflow launch
agent was disabled. It provides no rollback target.

## Verification on 11 December 2026

Unauthenticated `GET /api/v1/model` returned HTTP 401. The same request with a
scoped Modal bearer credential returned HTTP 200 with `ready: true`,
`mode: scanner`, and this version:

```text
scanner-v8+det=owlv2+ocr=paddle+blend=386066eb+fibre=e02607d1+finish=4cbf6aab+garment_type=f3d9b849+local_fabric=3b72706d+mix=7d19f289+fault=fault-wfdd-v1
```

Both scans used a catalogue photo of jeans and an independent real care-label photo.
Each returned HTTP 200 with `pants`, `denim`, a Dinomaly `self_relative` fault result,
and OCR composition of 100% cotton. The cold request was sent after Modal reported
zero containers and completed on a different container. The warm scan's photo
remained in the Volume after restart.

The live `yarnflow` Worker now has both Modal secrets. Its unauthenticated model
route returned HTTP 401 with the PIN sign-in message. A signed-in Worker scan
remains unverified because there was no available PIN session. No verification
inspection was written to `yarnflow-db`.

| Request | End-to-end time | Estimated CPU and RAM |
| --- | ---: | ---: |
| Warm scan | 21.03 s | $0.00111 |
| Cold scan | 65.75 s | $0.00347 |

The cold request took 44.72 seconds longer than the warm request and finished within
Yarnflow's 120-second timeout. The estimates use end-to-end request seconds as a
proxy for container time at Modal's standard rates of $0.0000131 per physical CPU
core per second and $0.00000222 per GiB per second. Two cores and 12 GiB cost
$0.00005284 per second at those rates. The estimates exclude idle time, image builds,
storage, and network charges. The workspace billing cap was not verified.

## Checks after future redeployments

- Check unauthenticated `GET /api/v1/model` for HTTP 401.
- Check the same route with the proxy token for `ready: true`, `mode: scanner`, and a
  version string containing `scanner-v8`, `det=owlv2`, `ocr=paddle`, the six taught
  heads and `+fault=`.
- Send a full-frame swatch with `flat_fabric=true`. Confirm the response echoes the mode,
  reports no garment, omits garment detection timing and includes a completed fault check.
- Send a real garment photo and an independently photographed care label to
  `POST /api/v1/scan` using multipart fields `surface_image` and `label_image`. Confirm
  garment, fabric, fault and OCR output. Keep test inspections out of `yarnflow-db`.
- Confirm that `modal container list --app-id <app-id>` shows zero scanner containers,
  then repeat the scan within 120 seconds. Check the first scan's files in the Volume
  after the restart.
- Check the Worker route using a signed-in Yarnflow session when one is available.
  Keep the inventory record unsaved.

[Modal pricing](https://modal.com/pricing) · [Billing limits](https://modal.com/docs/guide/budgets) ·
[Proxy authentication](https://modal.com/docs/guide/webhook-proxy-auth)
