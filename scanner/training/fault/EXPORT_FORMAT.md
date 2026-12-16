# Fault model folder: the export contract

This is the folder that `services/vision/fault.py` (`FaultDetector`) loads from
`TEXPILOT_FAULT_MODEL`. A retrained model that follows it needs no code change:

```bash
make check-model FAULT_MODEL=models/fault-combined-v2     # no torch needed
make api-scanner FAULT_MODEL=models/fault-combined-v2     # serve it
```

`training/fault/export.py` writes this folder (`export_dinomaly`, `add_memory_bank`) and checks
it (`validate_model_dir`, `python -m training.fault.export --check DIR [--deep]`).

Format 1 is the served `models/fault-wfdd-v1` and the folders `training.fault.enroll` writes.
Format 2 adds provenance and makes the unfamiliar-fabric gate required. The loader reads both;
every format-2 key it does not use is for people and audits.

## Files

```
<model>/
  config.json                       required, keys below
  weights.pt                        dinomaly: trained bottleneck + decoder
  Dinomaly/                         dinomaly: checkout of guojiajeremy/Dinomaly at the training pin
    models/vit_encoder.py ...         (no .git needed)
    backbones/weights/dinov2_<arch>_reg4_pretrain.pth   the frozen encoder, see sizes below
  data_manifest.csv                 format 2: the dataset manifest it was trained on (copied)
  memory/<fabric>.npz               optional: per-fabric memory bank (enroll format)
  memory/<fabric>.json              required with each bank: that bank's enrolment config
  encoders/<file>                   required with banks: timm DINOv2 ViT-B/14 reg4 encoder
```

`selfref` and `memory` folders have no `weights.pt` or `Dinomaly/`; they name their files in
`encoder_file` (and `memory_file`) instead, as before.

## config.json

| Key | Format | Meaning |
|---|---|---|
| `method` | 1, 2 | `dinomaly` (default when absent), `selfref` or `memory` |
| `version` | 1, 2 | Model id. It reaches every scan as `fault.model_version` and in the API `model_version` (`+fault=<version>`). The exporter's default is `fault-dinomaly-<arch>-d<first 8 hex of manifest sha256>`, so the scan names the data it was trained on |
| `backbone` | 1, 2 | Dinomaly encoder: `dinov2reg_vit_small_14`, `dinov2reg_vit_base_14`, `dinov2reg_vit_large_14`. The aliases `vits14`, `vitb14`, `vitl14` are accepted. Required for `dinomaly`; must equal the `backbone` saved in `weights.pt` |
| `arch` | 2 | Short alias (`vitb14`), informational; used for `backbone` only if `backbone` is absent |
| `image_size` | 1, 2 | Int, kept for compatibility. The scanner always cuts 392-pixel tiles |
| `tile` | 2 | 392. Any other value is a problem: the code tiles at 392 (`services.vision.fault.TILE`) |
| `thresholds` | 1, 2 | `{"default": t, "<category>": t, ...}`. A scan is a fault when the stitched map's max exceeds the threshold. The scanner uses `default`, else the largest value. A category key is used when the scan names that fabric (below). Format 2 needs `default` |
| `max_map_median` | 1 optional, 2 required | Unfamiliar-fabric gate. A scan whose map median is above it is judged by its own level (`reference: "self_relative"`, the app says "check by eye") instead of `thresholds`. No constant in code; each folder sets its own |
| `relative_z` | 1, 2 optional | Robust deviations above the photo median that make a fault on the `self_relative` branch. Default 7.5 |
| `categories` | 2 | Categories trained on (`<source>__<fabric>`) |
| `trained_on` | 2 | Dataset provenance: `manifest_sha256` (64 hex, of `data_manifest.csv`), `manifest_file`, `rows`, `train_good`, `sources`, `splits`, `synthetic`, `categories` |
| `calibration` | 2 | How the threshold and gate were set: `far` (0.005), `level` (`tile` as bench.py, or `photo`), `margin`, `median_gate`, `median_quantile`, photo and score counts, `median_max` |
| `metrics` | 2 | Test metrics (bench rows or a summary). Never used to set the threshold |
| `mode` | 2 | `unified` (one model for all categories) or `per_category` |
| `repo_commit`, `training` | 2 | Dinomaly checkout commit and training provenance from `Dinomaly.training_provenance` |
| `files` | 2 | `{relative path: bytes}` for `weights.pt`, the encoder and the manifest. The checker compares sizes, which catches a half-copied folder |
| `memory` | optional | Memory banks: `encoder_file` (relative path), `fabrics` (list, must match `memory/*.npz`), `default_fabric` (bank every scan uses unless the request names another) |
| `format`, `created_utc`, `exporter`, `notes` | 2 | Bookkeeping |

`selfref` adds `encoder_file` and `params`; `memory` (enrolled fabric) adds `encoder_file`,
`memory_file`, `params`, `fabric` and `enrolment`, all as `training.fault.enroll` writes them.

### Backwards compatibility with `models/fault-wfdd-v1`

The loader still needs only `version`, `image_size`, `thresholds` and (for `dinomaly`)
`backbone` plus `weights.pt`; `max_map_median` and `relative_z` stay optional there. The v1 folder
itself is not in git; its keys above are read from the loader and the tests.

## weights.pt

`torch.save` of a dict (what `Dinomaly.save` and the a2 export kernel write):

```python
{"state_dict": trainable.state_dict(),   # nn.ModuleList([bottleneck, decoder])
 "backbone": "dinov2reg_vit_base_14",    # canonical name; checked against config at load
 "repo_commit": "1f252be0...",           # optional
 "training_provenance": {...}}           # optional
```

`Dinomaly.load` rebuilds the model from the `Dinomaly/` checkout (small: 384 dim, 6 heads;
base: 768, 12; large: 1024, 16 with target layers 4-18), loads the frozen encoder from
`Dinomaly/backbones/weights/` and then this `state_dict`.

| backbone | encoder file | real size | checker minimum |
|---|---|---:|---:|
| `dinov2reg_vit_small_14` | `dinov2_vits14_reg4_pretrain.pth` | ~88 MB | 40 MB |
| `dinov2reg_vit_base_14` | `dinov2_vitb14_reg4_pretrain.pth` | ~347 MB | 150 MB |
| `dinov2reg_vit_large_14` | `dinov2_vitl14_reg4_pretrain.pth` | ~1.2 GB | 500 MB |

`weights.pt` must be at least 1 MB. The checker opens the zip and looks for `state_dict`,
`backbone` and the configured backbone name in `data.pkl`, without torch.

## Memory banks (optional)

A `dinomaly` folder may also carry FabricMemory banks, one per factory fabric:

- `memory/<fabric>.npz`: `bank` (layers x patches x dim, fp16) and `meta` (`{"layers", "k"}`), as
  `FabricMemory.save` writes `memory.npz`.
- `memory/<fabric>.json`: the `config.json` that `training.fault.enroll` wrote for it. The
  scanner uses its `thresholds`, `max_map_median`, `relative_z` and `params` for that fabric.
- `<fabric>`: lowercase `[a-z0-9_.-]`, not `default`.
- config `memory.encoder_file`: the timm DINOv2 ViT-B/14 reg4 file the banks were built with
  (one copy, shared by every bank with the same layers).

Add one: `export.add_memory_bank(model_dir, enroll_out_dir, fabric="denim-3x1",
encoder_file="encoders/dinov2.pt")`.

### Which fabric a scan uses

`FaultDetector.detect(image, box, fabric=None)`. The fabric is, in order: the `fabric` argument,
`FaultDetector(..., fabric=)`, the environment `TEXPILOT_FAULT_FABRIC` (`make api-scanner
FAULT_FABRIC=...`), config `memory.default_fabric`. A name with a bank is scored by that bank. A
name that is only a `thresholds` key uses the trained model with that category's threshold.
Either way the scan's `model_version` becomes `<version>+fabric=<name>`. A configured name the
folder does not know fails at load; an unknown per-call name falls back to the trained model
(logged) so a stale choice never stops a scan. With no fabric, scans run exactly as before.

## Calibration (threshold and gate)

On held-out good photos only (data.py's `calib` split), scored the way the scanner scores a flat
photo (at most six 392 tiles, stitched):

- `thresholds.default` = the 99.5 % quantile (FAR 0.5 %, as `bench.py`) of the tile maxima of all
  categories pooled, x `margin` (1.0); one more threshold per category.
- `max_map_median` = 1.1 x the largest calibration photo map median. v1 saw medians up to 0.097
  on WFDD and from 0.108 on other cloth, so the margin is small on purpose.

## Not done here (needs the API contract, owned by the UI thread)

- Done: optional form field `fault_fabric` on `POST /api/v1/scan`, checked against
  `FaultDetector.fabric_names()` (an unknown or malformed name is a 422, never a fallback) and
  passed to `ScannerPredictor` and on to `detect(..., fabric=)` for that scan only.
  `GET /api/v1/fabrics` lists the names and the default; the app shows a chooser when there
  are two or more.
- An optional `fault.model_info` object (`trained_on` hash, `categories`, `fabric`) in the
  response. Today `fault.model_version` carries the version (with the data hash in the default
  name and `+fabric=` when a fabric was used); the full record is logged at load
  (`FaultDetector.info`).
- `services/api/config.py:_fault_digest` (the QC artifact hash) does not yet include
  `memory/*.npz` or `memory.encoder_file`; add them before banks are used in Incoming QC.
