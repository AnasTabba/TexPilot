# Fault model v2 retrain: 20270102-015337-full

Kernel `anastabba/texpilot-retrain-v2`, mode **full**, branch `main`, commit `9ddb47398b36eee0811c7db6972d3828f24090af`. Started 2027-01-02T01:53:37+00:00, 150.8 min. GPU: Tesla T4.

Note: fault retrain every other day, 3 GPU h a run (Anas, 28 Dec: every other day; replaces daily 1.5 h runs, which ran out of time before scoring) (30.0 of 30 GPU h left until Sat 09 Jan 00:00 UTC; budget 3.0 h)

## Headline

Defect F1 and AUROC are means over fabrics at each fabric's calibrated threshold (bench.py); clean photos go through the scanner's own tiling: a false alarm is a clean photo scored over the exported default threshold, and 'check by eye' is a photo whose map median is over the unfamiliar-fabric gate, where the scanner gives up on the trained threshold (the served v1 did that for 121 of 125 real uploads).

| Model | Defects scored | Defect F1 | Macro F1 (2-class) | AUROC | Clean photos | False alarms (default thr.) | Check by eye |
|---|---|---:|---:|---:|---|---:|---:|
| v2 | real, all trained fabrics | - | - | - | all fabrics (4270) | 2.6 % | 0.2 % |
| v2 | real, held-out sources | - | - | - | held-out sources (100) | 43.0 % | 7.0 % |
| v2 | real, WFDD | - | - | - | WFDD (400) | 1.5 % | 0.0 % |
| v1 served (reference) | WFDD original test split, 444 photos | - | 0.871 | - | real phone uploads (125) | - | 96.8 % |

## Dataset

170 fabrics from 14 sources (aitex, annotated_textile_fabric, bdfd9, biodegradable_fabrics, dme, fabric_stain, fabricspot, fabrid, itd, mendeley_663j, msminhas_fabricdefect, mvtec, raw_fabrid, wfdd). Train 27261, calib 4470, test good 9290, real defects 13324, synthetic defects 6320. Built in 51.7 min. Full counts: stats.json and DATASET_CARD.md.
Images not kept as output: packed into texpilot-fabric-v1.tar (11.2 GB).

## Training: fault-texpilot-v2

11566 of 25653 good photos (24000 tiles, 156 fabrics), 3700 iterations, 41.7 min, GPU peak 0.55 GiB.

## Results

Threshold per fabric at 0.5 % false alarms on held-out good photos (bench.py). Defect F1, AUROC and false alarms are means over fabrics; two-class macro F1 is pooled over photos (the measure of the served model's 0.871). __real has no synthetic defects, __synthetic only synthetic ones, __real_plus_synthetic both (no AUROC: it cannot be pooled from rows). __eval_only: fabrics with no train or calib photos, which bench skips, scored with the scanner's tiling at the exported default threshold (a defect is found when the photo's largest tile score is over it). Groups: all, source:<id>, phone / not_phone, held_out.

| Evaluation | Group | Fabrics | Good | Defect | Defect F1 | AUROC | False alarms /1000 | Macro F1 (2-class) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| dinomaly_v2__eval_only | all | 12 | 4 | 452 | 0.557 | 0.590 | 500.000 | 0.289 |
| dinomaly_v2__eval_only | source:bdfd9 | 2 | 4 | 100 | 0.400 | 0.590 | 500.000 | 0.228 |
| dinomaly_v2__eval_only | not_phone | 6 | 2 | 226 | 0.652 | 0.620 | 500.000 | 0.326 |
| dinomaly_v2__eval_only | phone | 6 | 2 | 226 | 0.462 | 0.560 | 500.000 | 0.247 |
| dinomaly_v2__eval_only | source:mendeley_663j | 8 | 0 | 304 | 0.680 | - | - | 0.324 |
| dinomaly_v2__eval_only | source:msminhas_fabricdefect | 2 | 0 | 48 | 0.220 | - | - | 0.111 |

## Clean fabric false alarms and 'check by eye'

Every clean test photo (test/good) scored as the scanner scores a scan (export.served_map). Columns: share over the exported default threshold; share over the fabric's own calibrated threshold, for fabrics with calib photos; share whose map median is over max_map_median, where the scanner falls back to its self-relative rule and shows 'check by eye' (served v1: 121 of 125 real uploads); share the scanner would actually call a fault. kind:hard_negative is clean, patterned or unfamiliar fabric; held_out / unseen_fabric were never trained on.

### dinomaly_v2: default threshold 0.146, gate (max_map_median) 0.114, at most 50 photos per fabric

| Group | Clean photos | False alarms, default thr. | Own-fabric thr. (photos) | Check by eye | Scanner verdict false alarms |
|---|---:|---:|---:|---:|---:|
| all | 4270 | 2.6 % | 4.5 % (4266) | **0.2 %** (9) | 2.4 % |
| kind:defect | 2676 | 2.4 % | 2.3 % (2672) | **0.3 %** (9) | 2.1 % |
| kind:hard_negative | 1594 | 3.0 % | 8.3 % (1594) | **0.0 %** (0) | 3.0 % |
| held_out | 100 | 43.0 % | 0.0 % (100) | **7.0 %** (7) | 36.0 % |
| unseen_fabric | 104 | 43.3 % | 0.0 % (100) | **6.7 %** (7) | 36.5 % |
| not_phone | 2135 | 3.1 % | 4.7 % (2133) | **0.3 %** (6) | 2.9 % |
| phone | 2135 | 2.1 % | 4.4 % (2133) | **0.1 %** (3) | 2.0 % |
| source:aitex | 700 | 0.0 % | 3.0 % (700) | **0.0 %** (0) | 0.0 % |
| source:annotated_textile_fabric | 1056 | 3.5 % | 8.6 % (1056) | **0.0 %** (0) | 3.5 % |
| source:bdfd9 | 4 | 50.0 % | - (0) | **0.0 %** (0) | 50.0 % |
| source:biodegradable_fabrics | 538 | 2.0 % | 7.6 % (538) | **0.0 %** (0) | 2.0 % |
| source:dme | 10 | 0.0 % | 40.0 % (10) | **0.0 %** (0) | 0.0 % |
| source:fabric_stain | 40 | 0.0 % | 2.5 % (40) | **0.0 %** (0) | 0.0 % |
| source:fabricspot | 22 | 36.4 % | 22.7 % (22) | **9.1 %** (2) | 27.3 % |
| source:fabrid | 100 | 43.0 % | 0.0 % (100) | **7.0 %** (7) | 36.0 % |
| source:itd | 1000 | 0.0 % | 1.0 % (1000) | **0.0 %** (0) | 0.0 % |
| source:mendeley_663j | 100 | 3.0 % | 5.0 % (100) | **0.0 %** (0) | 3.0 % |
| source:mvtec | 200 | 1.0 % | 2.5 % (200) | **0.0 %** (0) | 1.0 % |
| source:raw_fabrid | 100 | 0.0 % | 2.0 % (100) | **0.0 %** (0) | 0.0 % |
| source:wfdd | 400 | 1.5 % | 2.0 % (400) | **0.0 %** (0) | 1.5 % |

Reference: fault-wfdd-v1 (served) on the WFDD original test split, 444 photos: macro F1 0.871 (pooled over photos, fixed threshold; v2 numbers use the rebuilt split and per-fabric calibration, so compare with the WFDD-only baseline below when it ran).

## Exported model

`model/fault-texpilot-v2` (616 MB), default threshold 0.1456 (0.5 % false alarms on 16757 calibration tiles of 4287 good photos, tiled as the scanner does), unfamiliar-fabric gate 0.1138, memory banks none, validation passed.

## Skipped

- source factory: not found under /tmp/texpilot-raw; upload texpilot-factory
- source cottonfabricimagebd: download failed: Mendeley 3vc56ddjhw v2: 34 of 1301 files failed, e.g. download failed: https://data.mendeley.com/public-files/datasets/3vc56ddjhw/files/a5187d67-8267-441d-b5ed-97a6a00d0983/file_downloaded: HTTP Error 502: Bad Gateway
- source textileclass7: download failed: unknown archive type: /tmp/texpilot-raw/textileclass7/Fabric Classification.v2.zip
- full training length: 3700 of 10000 iterations fit 40 min on 2 GPU(s)
- dinomaly_v2__real: needs ~46 min, 5 min allowed
- dinomaly_v2__held_out_real: needs ~43 min, 5 min allowed
- dinomaly_v2__synthetic: needs ~83 min, 9 min allowed
- dinomaly_v2 served view (part): ~49 min; capped at 50 per fabric
- reference__real: needs ~46 min, 8 min allowed
- reference__held_out_real: needs ~43 min, 11 min allowed
- served_v2: needs ~0 min, 31 min left
- memory banks: no factory photos attached (texpilot-factory)
- memory_k1: needs ~383 min, too little time left
- memory_k4: needs ~383 min, too little time left
- memory_k16: needs ~383 min, too little time left
- baseline: needs ~118 min, 31 min left; BASELINE=on forces it

## Stages

| Stage | Status | Minutes |
|---|---|---:|
| setup | ok | 0.28 |
| build | ok | 79.34 |
| train | ok | 41.81 |
| evaluate | ok | 27.47 |
| export | ok | 0.02 |
| served_reference | ok | 0.01 |
| export_memory | ok | 0.0 |
| evaluate_memory | ok | 0.0 |
| baseline_wfdd_only | ok | 0.0 |
