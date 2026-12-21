# Fault model v2 retrain: 20261216-091702-full

Kernel `anastabba/texpilot-retrain-v2`, mode **full**, branch `claude/dataset-retrain`, commit `655cd50c0f56812a351fec10e80bb9ebac7f9807`. Started 2026-12-16T09:17:02+00:00, 578.0 min. GPU: Tesla T4.

Note: full v2 run, second try: image set built under /tmp as JPEG, 1,500 photos per source, 1 phone copy, disk guard; training on both T4s (DDP) with a one-GPU fallback

## Headline

Defect F1 and AUROC are means over fabrics at each fabric's calibrated threshold (bench.py); clean photos go through the scanner's own tiling: a false alarm is a clean photo scored over the exported default threshold, and 'check by eye' is a photo whose map median is over the unfamiliar-fabric gate, where the scanner gives up on the trained threshold (the served v1 did that for 121 of 125 real uploads).

| Model | Defects scored | Defect F1 | Macro F1 (2-class) | AUROC | Clean photos | False alarms (default thr.) | Check by eye |
|---|---|---:|---:|---:|---|---:|---:|
| v2 | real, all trained fabrics | 0.686 | 0.642 | 0.902 | all fabrics (4054) | 5.5 % | 0.0 % |
| v2 | real, held-out sources | 0.039 | 0.203 | 0.531 | held-out sources (442) | 22.6 % | 0.0 % |
| v2 | real, WFDD | 0.606 | 0.732 | 0.885 | WFDD (650) | 3.1 % | 0.0 % |
| WFDD-only baseline | real, WFDD | 0.551 | 0.680 | 0.922 | WFDD (650) | 1.7 % | 1.1 % |
| WFDD-only baseline | - | - | - | - | all fabrics (4054) | 46.9 % | 37.3 % |
| v1 served (reference) | WFDD original test split, 444 photos | - | 0.871 | - | real phone uploads (125) | - | 96.8 % |

## Dataset

212 fabrics from 16 sources (aitex, annotated_textile_fabric, bdfd9, biodegradable_fabrics, cottonfabricimagebd, dme, fabric_stain, fabricspot, fabrid, itd, mendeley_663j, msminhas_fabricdefect, mvtec, raw_fabrid, textileclass7, wfdd). Train 10520, calib 2971, test good 4054, real defects 8960, synthetic defects 8000. Built in 37.5 min. Full counts: stats.json and DATASET_CARD.md.
Images not kept as output: packed into texpilot-fabric-v1.tar (8.1 GB).

## Training: fault-texpilot-v2

3347 of 9155 good photos (24000 tiles, 198 fabrics), 10000 iterations, 223.7 min, GPU peak 7.37 GiB.

## Training: dinomaly_wfdd_only

657 of 657 good photos (2628 tiles, 4 fabrics), 10000 iterations, 104.2 min, GPU peak 1.36 GiB.

## Results

Threshold per fabric at 0.5 % false alarms on held-out good photos (bench.py). Defect F1, AUROC and false alarms are means over fabrics; two-class macro F1 is pooled over photos (the measure of the served model's 0.871). __real has no synthetic defects, __synthetic only synthetic ones, __real_plus_synthetic both (no AUROC: it cannot be pooled from rows). __eval_only: fabrics with no train or calib photos, which bench skips, scored with the scanner's tiling at the exported default threshold (a defect is found when the photo's largest tile score is over it). Groups: all, source:<id>, phone / not_phone, held_out.

| Evaluation | Group | Fabrics | Good | Defect | Defect F1 | AUROC | False alarms /1000 | Macro F1 (2-class) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| dinomaly_v2__real | all | 54 | 1848 | 4646 | 0.686 | 0.902 | 70.180 | 0.642 |
| dinomaly_v2__real | source:aitex | 14 | 238 | 334 | 0.500 | 0.854 | 58.824 | 0.536 |
| dinomaly_v2__real | not_phone | 27 | 924 | 2323 | 0.729 | 0.931 | 65.607 | 0.686 |
| dinomaly_v2__real | phone | 27 | 924 | 2323 | 0.644 | 0.874 | 74.754 | 0.597 |
| dinomaly_v2__real | source:dme | 2 | 10 | 160 | 0.884 | 0.828 | 400.000 | 0.573 |
| dinomaly_v2__real | source:fabric_stain | 2 | 40 | 794 | 0.412 | 0.814 | 0.000 | 0.278 |
| dinomaly_v2__real | source:fabricspot | 2 | 22 | 1000 | 0.535 | 0.607 | 318.182 | 0.290 |
| dinomaly_v2__real | source:itd | 20 | 358 | 1202 | 0.854 | 0.980 | 29.825 | 0.806 |
| dinomaly_v2__real | source:mvtec | 4 | 350 | 292 | 0.764 | 0.959 | 104.374 | 0.838 |
| dinomaly_v2__real | source:raw_fabrid | 2 | 180 | 404 | 0.706 | 0.877 | 66.667 | 0.696 |
| dinomaly_v2__real | source:wfdd | 8 | 650 | 460 | 0.606 | 0.885 | 47.814 | 0.732 |
| dinomaly_v2__synthetic | all | 198 | 3608 | 7920 | 0.724 | 0.849 | 164.900 | 0.717 |
| dinomaly_v2__synthetic | source:aitex | 14 | 238 | 560 | 0.704 | 0.916 | 58.824 | 0.688 |
| dinomaly_v2__synthetic | not_phone | 99 | 1804 | 3960 | 0.792 | 0.896 | 144.051 | 0.772 |
| dinomaly_v2__synthetic | phone | 99 | 1804 | 3960 | 0.656 | 0.801 | 185.749 | 0.662 |
| dinomaly_v2__synthetic | source:annotated_textile_fabric | 88 | 440 | 3520 | 0.788 | 0.820 | 254.546 | 0.589 |
| dinomaly_v2__synthetic | source:biodegradable_fabrics | 12 | 452 | 480 | 0.586 | 0.851 | 55.190 | 0.682 |
| dinomaly_v2__synthetic | source:cottonfabricimagebd | 26 | 290 | 1040 | 0.735 | 0.908 | 131.201 | 0.682 |
| dinomaly_v2__synthetic | source:dme | 2 | 10 | 80 | 0.957 | 0.876 | 400.000 | 0.794 |
| dinomaly_v2__synthetic | source:fabric_stain | 2 | 40 | 80 | 0.505 | 0.876 | 0.000 | 0.580 |
| dinomaly_v2__synthetic | source:fabricspot | 2 | 22 | 80 | 0.692 | 0.686 | 318.182 | 0.557 |
| dinomaly_v2__synthetic | source:itd | 20 | 358 | 800 | 0.850 | 0.950 | 29.825 | 0.815 |
| dinomaly_v2__synthetic | source:mendeley_663j | 4 | 144 | 160 | 0.508 | 0.913 | 91.912 | 0.701 |
| dinomaly_v2__synthetic | source:mvtec | 4 | 350 | 160 | 0.774 | 0.949 | 104.374 | 0.839 |
| dinomaly_v2__synthetic | source:raw_fabrid | 2 | 180 | 80 | 0.724 | 0.913 | 66.667 | 0.819 |
| dinomaly_v2__synthetic | source:textileclass7 | 14 | 434 | 560 | 0.271 | 0.630 | 144.235 | 0.449 |
| dinomaly_v2__synthetic | source:wfdd | 8 | 650 | 320 | 0.784 | 0.904 | 47.814 | 0.850 |
| dinomaly_v2__held_out_real | all | 2 | 442 | 1486 | 0.039 | 0.531 | 33.937 | 0.203 |
| dinomaly_v2__held_out_real | source:fabrid | 2 | 442 | 1486 | 0.039 | 0.531 | 33.937 | 0.203 |
| dinomaly_v2__held_out_real | not_phone | 1 | 221 | 743 | 0.042 | 0.533 | 40.724 | 0.204 |
| dinomaly_v2__held_out_real | held_out | 2 | 442 | 1486 | 0.039 | 0.531 | 33.937 | 0.203 |
| dinomaly_v2__held_out_real | phone | 1 | 221 | 743 | 0.037 | 0.530 | 27.149 | 0.203 |
| dinomaly_v2__real_plus_synthetic | all | 198 | 3608 | 12566 | 0.716 | - | 164.900 | 0.643 |
| dinomaly_v2__real_plus_synthetic | source:aitex | 14 | 238 | 894 | 0.640 | - | 58.824 | 0.559 |
| dinomaly_v2__real_plus_synthetic | not_phone | 99 | 1804 | 6283 | 0.781 | - | 144.051 | 0.698 |
| dinomaly_v2__real_plus_synthetic | phone | 99 | 1804 | 6283 | 0.651 | - | 185.749 | 0.590 |
| dinomaly_v2__real_plus_synthetic | source:annotated_textile_fabric | 88 | 440 | 3520 | 0.788 | - | 254.546 | 0.589 |
| dinomaly_v2__real_plus_synthetic | source:biodegradable_fabrics | 12 | 452 | 480 | 0.586 | - | 55.190 | 0.682 |
| dinomaly_v2__real_plus_synthetic | source:cottonfabricimagebd | 26 | 290 | 1040 | 0.735 | - | 131.201 | 0.682 |
| dinomaly_v2__real_plus_synthetic | source:dme | 2 | 10 | 240 | 0.918 | - | 400.000 | 0.581 |
| dinomaly_v2__real_plus_synthetic | source:fabric_stain | 2 | 40 | 874 | 0.422 | - | 0.000 | 0.279 |
| dinomaly_v2__real_plus_synthetic | source:fabricspot | 2 | 22 | 1080 | 0.551 | - | 318.182 | 0.297 |
| dinomaly_v2__real_plus_synthetic | source:itd | 20 | 358 | 2002 | 0.869 | - | 29.825 | 0.740 |
| dinomaly_v2__real_plus_synthetic | source:mendeley_663j | 4 | 144 | 160 | 0.508 | - | 91.912 | 0.701 |
| dinomaly_v2__real_plus_synthetic | source:mvtec | 4 | 350 | 452 | 0.815 | - | 104.374 | 0.830 |
| dinomaly_v2__real_plus_synthetic | source:raw_fabrid | 2 | 180 | 484 | 0.721 | - | 66.667 | 0.686 |
| dinomaly_v2__real_plus_synthetic | source:textileclass7 | 14 | 434 | 560 | 0.271 | - | 144.235 | 0.449 |
| dinomaly_v2__real_plus_synthetic | source:wfdd | 8 | 650 | 780 | 0.706 | - | 47.814 | 0.752 |
| dinomaly_v2__eval_only | all | 12 | 4 | 2828 | 0.429 | 0.570 | 250.000 | 0.182 |
| dinomaly_v2__eval_only | source:bdfd9 | 2 | 4 | 2030 | 0.324 | 0.570 | 250.000 | 0.165 |
| dinomaly_v2__eval_only | not_phone | 6 | 2 | 1414 | 0.492 | 0.596 | 0.000 | 0.212 |
| dinomaly_v2__eval_only | phone | 6 | 2 | 1414 | 0.365 | 0.545 | 500.000 | 0.150 |
| dinomaly_v2__eval_only | source:mendeley_663j | 8 | 0 | 750 | 0.524 | - | - | 0.232 |
| dinomaly_v2__eval_only | source:msminhas_fabricdefect | 2 | 0 | 48 | 0.154 | - | - | 0.077 |
| dinomaly_wfdd_only__real | all | 8 | 650 | 460 | 0.551 | 0.922 | 29.227 | 0.680 |
| dinomaly_wfdd_only__real | source:wfdd | 8 | 650 | 460 | 0.551 | 0.922 | 29.227 | 0.680 |
| dinomaly_wfdd_only__real | not_phone | 4 | 325 | 230 | 0.603 | 0.989 | 0.000 | 0.720 |
| dinomaly_wfdd_only__real | phone | 4 | 325 | 230 | 0.500 | 0.856 | 58.455 | 0.640 |
| dinomaly_wfdd_only__eval_only | all | 12 | 4 | 2828 | 0.831 | 0.572 | 500.000 | 0.388 |
| dinomaly_wfdd_only__eval_only | source:bdfd9 | 2 | 4 | 2030 | 0.710 | 0.572 | 500.000 | 0.358 |
| dinomaly_wfdd_only__eval_only | not_phone | 6 | 2 | 1414 | 0.859 | 0.592 | 500.000 | 0.407 |
| dinomaly_wfdd_only__eval_only | phone | 6 | 2 | 1414 | 0.804 | 0.552 | 500.000 | 0.367 |
| dinomaly_wfdd_only__eval_only | source:mendeley_663j | 8 | 0 | 750 | 0.945 | - | - | 0.460 |
| dinomaly_wfdd_only__eval_only | source:msminhas_fabricdefect | 2 | 0 | 48 | 0.498 | - | - | 0.250 |

## Clean fabric false alarms and 'check by eye'

Every clean test photo (test/good) scored as the scanner scores a scan (export.served_map). Columns: share over the exported default threshold; share over the fabric's own calibrated threshold, for fabrics with calib photos; share whose map median is over max_map_median, where the scanner falls back to its self-relative rule and shows 'check by eye' (served v1: 121 of 125 real uploads); share the scanner would actually call a fault. kind:hard_negative is clean, patterned or unfamiliar fabric; held_out / unseen_fabric were never trained on.

### dinomaly_v2: default threshold 0.133, gate (max_map_median) 0.105

| Group | Clean photos | False alarms, default thr. | Own-fabric thr. (photos) | Check by eye | Scanner verdict false alarms |
|---|---:|---:|---:|---:|---:|
| all | 4054 | 5.5 % | 8.9 % (4050) | **0.0 %** (0) | 5.5 % |
| kind:defect | 2438 | 5.5 % | 5.2 % (2434) | **0.0 %** (0) | 5.5 % |
| kind:hard_negative | 1616 | 5.4 % | 14.4 % (1616) | **0.0 %** (0) | 5.4 % |
| held_out | 442 | 22.6 % | 3.2 % (442) | **0.0 %** (0) | 22.6 % |
| unseen_fabric | 446 | 22.7 % | 3.2 % (442) | **0.0 %** (0) | 22.7 % |
| not_phone | 2027 | 7.2 % | 8.4 % (2025) | **0.0 %** (0) | 7.2 % |
| phone | 2027 | 3.7 % | 9.3 % (2025) | **0.0 %** (0) | 3.7 % |
| source:aitex | 238 | 0.0 % | 5.9 % (238) | **0.0 %** (0) | 0.0 % |
| source:annotated_textile_fabric | 440 | 0.2 % | 25.7 % (440) | **0.0 %** (0) | 0.2 % |
| source:bdfd9 | 4 | 25.0 % | - (0) | **0.0 %** (0) | 25.0 % |
| source:biodegradable_fabrics | 452 | 1.3 % | 6.2 % (452) | **0.0 %** (0) | 1.3 % |
| source:cottonfabricimagebd | 290 | 0.7 % | 10.3 % (290) | **0.0 %** (0) | 0.7 % |
| source:dme | 10 | 0.0 % | 50.0 % (10) | **0.0 %** (0) | 0.0 % |
| source:fabric_stain | 40 | 0.0 % | 5.0 % (40) | **0.0 %** (0) | 0.0 % |
| source:fabricspot | 22 | 18.2 % | 22.7 % (22) | **0.0 %** (0) | 18.2 % |
| source:fabrid | 442 | 22.6 % | 3.2 % (442) | **0.0 %** (0) | 22.6 % |
| source:itd | 358 | 0.0 % | 3.1 % (358) | **0.0 %** (0) | 0.0 % |
| source:mendeley_663j | 144 | 6.2 % | 6.2 % (144) | **0.0 %** (0) | 6.2 % |
| source:mvtec | 350 | 0.3 % | 4.0 % (350) | **0.0 %** (0) | 0.3 % |
| source:raw_fabrid | 180 | 0.0 % | 11.1 % (180) | **0.0 %** (0) | 0.0 % |
| source:textileclass7 | 434 | 18.0 % | 14.3 % (434) | **0.0 %** (0) | 18.0 % |
| source:wfdd | 650 | 3.1 % | 4.9 % (650) | **0.0 %** (0) | 3.1 % |

### dinomaly_wfdd_only: default threshold 0.243, gate (max_map_median) 0.170

| Group | Clean photos | False alarms, default thr. | Own-fabric thr. (photos) | Check by eye | Scanner verdict false alarms |
|---|---:|---:|---:|---:|---:|
| all | 4054 | 46.9 % | 0.0 % (325) | **37.3 %** (1513) | 12.2 % |
| kind:defect | 2438 | 29.1 % | 0.0 % (325) | **20.0 %** (487) | 10.1 % |
| kind:hard_negative | 1616 | 73.6 % | - (0) | **63.5 %** (1026) | 15.3 % |
| held_out | 442 | 74.4 % | - (0) | **30.1 %** (133) | 46.2 % |
| unseen_fabric | 3729 | 50.9 % | - (0) | **40.6 %** (1513) | 13.2 % |
| not_phone | 2027 | 49.7 % | 0.0 % (325) | **40.6 %** (824) | 11.5 % |
| phone | 2027 | 44.0 % | - (0) | **34.0 %** (689) | 12.9 % |
| source:aitex | 238 | 3.8 % | - (0) | **1.7 %** (4) | 2.9 % |
| source:annotated_textile_fabric | 440 | 95.5 % | - (0) | **83.9 %** (369) | 12.0 % |
| source:bdfd9 | 4 | 50.0 % | - (0) | **0.0 %** (0) | 50.0 % |
| source:biodegradable_fabrics | 452 | 43.4 % | - (0) | **36.7 %** (166) | 8.6 % |
| source:cottonfabricimagebd | 290 | 67.6 % | - (0) | **80.3 %** (233) | 1.4 % |
| source:dme | 10 | 50.0 % | - (0) | **40.0 %** (4) | 10.0 % |
| source:fabric_stain | 40 | 0.0 % | - (0) | **0.0 %** (0) | 0.0 % |
| source:fabricspot | 22 | 63.6 % | - (0) | **31.8 %** (7) | 31.8 % |
| source:fabrid | 442 | 74.4 % | - (0) | **30.1 %** (133) | 46.2 % |
| source:itd | 358 | 2.2 % | - (0) | **0.6 %** (2) | 2.0 % |
| source:mendeley_663j | 144 | 11.1 % | - (0) | **2.8 %** (4) | 8.3 % |
| source:mvtec | 350 | 90.3 % | - (0) | **93.1 %** (326) | 0.0 % |
| source:raw_fabrid | 180 | 0.0 % | - (0) | **0.0 %** (0) | 0.0 % |
| source:textileclass7 | 434 | 87.1 % | - (0) | **59.5 %** (258) | 35.0 % |
| source:wfdd | 650 | 1.7 % | 0.0 % (325) | **1.1 %** (7) | 0.9 % |

Reference: fault-wfdd-v1 (served) on the WFDD original test split, 444 photos: macro F1 0.871 (pooled over photos, fixed threshold; v2 numbers use the rebuilt split and per-fabric calibration, so compare with the WFDD-only baseline below when it ran).

Like for like on the rebuilt WFDD test photos (two-class macro F1): v2 0.805 clean / 0.656 phone-style; the served recipe retrained on WFDD only 0.720 clean / 0.640 phone-style.

## Exported model

`model/fault-texpilot-v2` (608 MB), default threshold 0.1325 (0.5 % false alarms on 10861 calibration tiles of 2800 good photos, tiled as the scanner does), unfamiliar-fabric gate 0.1049, memory banks none, validation passed.

## Skipped

- source factory: not found under /tmp/texpilot-raw; upload texpilot-factory
- two-GPU training: ProcessRaisedException: 

-- Process 0 terminated with the following error:
Traceback (most recent call last):
  File "/usr/local/lib/python3.13/dist-packages/torch/multiprocessing/spawn.py", line 87, in _wrap
    fn(i, *args)
    ~~^^^^^^^^^^
  File "/kaggle/working/code/scanner/training/fault/methods/dinomaly.py", line 416, in _ddp_fit_worker
    method._fit_loop(train, rank=rank, world_size=2)
    ~~~~~~~~~~~~~~~~^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
  File "/kaggle/working/code/scanner/training/fault/methods/dinomaly.py", line 276, in _fit_loop
    raise RuntimeError(f"non-finite loss {value} at iteration {it}")
RuntimeError: non-finite loss nan at iteration 2843
; retrained on one GPU
- memory banks: no factory photos attached (texpilot-factory)
- memory_k1: needs ~317 min, too little time left
- memory_k4: needs ~317 min, too little time left
- memory_k16: needs ~317 min, too little time left

## Stages

| Stage | Status | Minutes |
|---|---|---:|
| setup | ok | 0.24 |
| build | ok | 61.68 |
| train | ok | 223.9 |
| evaluate | ok | 158.85 |
| export | ok | 0.02 |
| export_memory | ok | 0.0 |
| evaluate_memory | ok | 0.0 |
| baseline_wfdd_only | ok | 131.95 |
