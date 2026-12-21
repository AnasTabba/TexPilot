# Fault model v2 retrain: 20261216-101238-full

Kernel `anastabba/texpilot-retrain-v2-full`, mode **full**, branch `claude/dataset-retrain`, commit `cffbcfac42864051314016b5b788bd7eee26e2f1`. Started 2026-12-16T10:12:38+00:00, 504.7 min. GPU: Tesla T4.

Note: full v2 run with every photo (no per-source limit), JPEG under /tmp, 1 phone copy, disk guard; both T4s (DDP) with a one-GPU fallback. Runs beside the capped run in texpilot-retrain-v2.

## Headline

Defect F1 and AUROC are means over fabrics at each fabric's calibrated threshold (bench.py); clean photos go through the scanner's own tiling: a false alarm is a clean photo scored over the exported default threshold, and 'check by eye' is a photo whose map median is over the unfamiliar-fabric gate, where the scanner gives up on the trained threshold (the served v1 did that for 121 of 125 real uploads).

| Model | Defects scored | Defect F1 | Macro F1 (2-class) | AUROC | Clean photos | False alarms (default thr.) | Check by eye |
|---|---|---:|---:|---:|---|---:|---:|
| v2 | real, all trained fabrics | 0.677 | 0.710 | 0.908 | all fabrics (5696) | 4.5 % | 0.1 % |
| v2 | real, held-out sources | 0.055 | 0.179 | 0.577 | held-out sources (516) | 25.8 % | 1.0 % |
| v2 | real, WFDD | 0.577 | 0.762 | 0.888 | WFDD (2180) | 1.0 % | 0.0 % |
| WFDD-only baseline | real, WFDD | 0.371 | 0.647 | 0.899 | WFDD (2180) | 1.4 % | 0.4 % |
| WFDD-only baseline | - | - | - | - | all fabrics (5696) | 29.8 % | 11.8 % |
| v1 served (reference) | WFDD original test split, 444 photos | - | 0.871 | - | real phone uploads (125) | - | 96.8 % |

## Dataset

210 fabrics from 16 sources (aitex, annotated_textile_fabric, bdfd9, biodegradable_fabrics, cottonfabricimagebd, dme, fabric_stain, fabricspot, fabrid, itd, mendeley_663j, msminhas_fabricdefect, mvtec, raw_fabrid, textileclass7, wfdd). Train 15724, calib 3482, test good 5696, real defects 10116, synthetic defects 7920. Built in 48.1 min. Full counts: stats.json and DATASET_CARD.md.
Images not kept as output: packed into texpilot-fabric-v1.tar (9.2 GB).

## Training: fault-texpilot-v2

3333 of 14119 good photos (24000 tiles, 196 fabrics), 10000 iterations, 103.1 min, GPU peak 0.55 GiB.

## Training: dinomaly_wfdd_only

2281 of 2281 good photos (9124 tiles, 4 fabrics), 10000 iterations, 101.2 min, GPU peak 1.11 GiB.

## Results

Threshold per fabric at 0.5 % false alarms on held-out good photos (bench.py). Defect F1, AUROC and false alarms are means over fabrics; two-class macro F1 is pooled over photos (the measure of the served model's 0.871). __real has no synthetic defects, __synthetic only synthetic ones, __real_plus_synthetic both (no AUROC: it cannot be pooled from rows). __eval_only: fabrics with no train or calib photos, which bench skips, scored with the scanner's tiling at the exported default threshold (a defect is found when the photo's largest tile score is over it). Groups: all, source:<id>, phone / not_phone, held_out.

| Evaluation | Group | Fabrics | Good | Defect | Defect F1 | AUROC | False alarms /1000 | Macro F1 (2-class) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| dinomaly_v2__real | all | 54 | 3380 | 4692 | 0.677 | 0.908 | 53.764 | 0.710 |
| dinomaly_v2__real | source:aitex | 14 | 238 | 334 | 0.435 | 0.867 | 25.210 | 0.487 |
| dinomaly_v2__real | not_phone | 27 | 1690 | 2346 | 0.705 | 0.938 | 41.738 | 0.749 |
| dinomaly_v2__real | phone | 27 | 1690 | 2346 | 0.649 | 0.878 | 65.789 | 0.670 |
| dinomaly_v2__real | source:dme | 2 | 10 | 160 | 0.872 | 0.819 | 400.000 | 0.559 |
| dinomaly_v2__real | source:fabric_stain | 2 | 40 | 794 | 0.384 | 0.805 | 0.000 | 0.266 |
| dinomaly_v2__real | source:fabricspot | 2 | 22 | 1000 | 0.541 | 0.617 | 318.182 | 0.293 |
| dinomaly_v2__real | source:itd | 20 | 360 | 1248 | 0.889 | 0.985 | 19.444 | 0.825 |
| dinomaly_v2__real | source:mvtec | 4 | 350 | 292 | 0.750 | 0.957 | 95.632 | 0.840 |
| dinomaly_v2__real | source:raw_fabrid | 2 | 180 | 404 | 0.740 | 0.888 | 61.111 | 0.718 |
| dinomaly_v2__real | source:wfdd | 8 | 2180 | 460 | 0.577 | 0.888 | 27.537 | 0.762 |
| dinomaly_v2__synthetic | all | 196 | 5176 | 7840 | 0.706 | 0.849 | 149.593 | 0.746 |
| dinomaly_v2__synthetic | source:aitex | 14 | 238 | 560 | 0.558 | 0.920 | 25.210 | 0.600 |
| dinomaly_v2__synthetic | not_phone | 98 | 2588 | 3920 | 0.772 | 0.898 | 140.181 | 0.798 |
| dinomaly_v2__synthetic | phone | 98 | 2588 | 3920 | 0.640 | 0.800 | 159.006 | 0.693 |
| dinomaly_v2__synthetic | source:annotated_textile_fabric | 88 | 440 | 3520 | 0.782 | 0.819 | 238.636 | 0.584 |
| dinomaly_v2__synthetic | source:biodegradable_fabrics | 12 | 452 | 480 | 0.619 | 0.851 | 50.804 | 0.705 |
| dinomaly_v2__synthetic | source:cottonfabricimagebd | 26 | 290 | 1040 | 0.705 | 0.908 | 121.533 | 0.657 |
| dinomaly_v2__synthetic | source:dme | 2 | 10 | 80 | 0.943 | 0.877 | 400.000 | 0.757 |
| dinomaly_v2__synthetic | source:fabric_stain | 2 | 40 | 80 | 0.476 | 0.861 | 0.000 | 0.562 |
| dinomaly_v2__synthetic | source:fabricspot | 2 | 22 | 80 | 0.672 | 0.683 | 318.182 | 0.541 |
| dinomaly_v2__synthetic | source:itd | 20 | 360 | 800 | 0.842 | 0.957 | 19.444 | 0.811 |
| dinomaly_v2__synthetic | source:mendeley_663j | 2 | 180 | 80 | 0.751 | 0.928 | 66.667 | 0.830 |
| dinomaly_v2__synthetic | source:mvtec | 4 | 350 | 160 | 0.763 | 0.946 | 95.632 | 0.835 |
| dinomaly_v2__synthetic | source:raw_fabrid | 2 | 180 | 80 | 0.780 | 0.923 | 61.111 | 0.855 |
| dinomaly_v2__synthetic | source:textileclass7 | 14 | 434 | 560 | 0.236 | 0.641 | 108.159 | 0.443 |
| dinomaly_v2__synthetic | source:wfdd | 8 | 2180 | 320 | 0.698 | 0.905 | 27.537 | 0.835 |
| dinomaly_v2__held_out_real | all | 2 | 516 | 2400 | 0.055 | 0.577 | 17.442 | 0.179 |
| dinomaly_v2__held_out_real | source:fabrid | 2 | 516 | 2400 | 0.055 | 0.577 | 17.442 | 0.179 |
| dinomaly_v2__held_out_real | not_phone | 1 | 258 | 1200 | 0.107 | 0.578 | 31.008 | 0.206 |
| dinomaly_v2__held_out_real | held_out | 2 | 516 | 2400 | 0.055 | 0.577 | 17.442 | 0.179 |
| dinomaly_v2__held_out_real | phone | 1 | 258 | 1200 | 0.003 | 0.575 | 3.876 | 0.152 |
| dinomaly_v2__real_plus_synthetic | all | 196 | 5176 | 12532 | 0.703 | - | 149.593 | 0.683 |
| dinomaly_v2__real_plus_synthetic | source:aitex | 14 | 238 | 894 | 0.511 | - | 25.210 | 0.482 |
| dinomaly_v2__real_plus_synthetic | not_phone | 98 | 2588 | 6266 | 0.763 | - | 140.181 | 0.733 |
| dinomaly_v2__real_plus_synthetic | phone | 98 | 2588 | 6266 | 0.642 | - | 159.006 | 0.632 |
| dinomaly_v2__real_plus_synthetic | source:annotated_textile_fabric | 88 | 440 | 3520 | 0.782 | - | 238.636 | 0.584 |
| dinomaly_v2__real_plus_synthetic | source:biodegradable_fabrics | 12 | 452 | 480 | 0.619 | - | 50.804 | 0.705 |
| dinomaly_v2__real_plus_synthetic | source:cottonfabricimagebd | 26 | 290 | 1040 | 0.705 | - | 121.533 | 0.657 |
| dinomaly_v2__real_plus_synthetic | source:dme | 2 | 10 | 240 | 0.905 | - | 400.000 | 0.564 |
| dinomaly_v2__real_plus_synthetic | source:fabric_stain | 2 | 40 | 874 | 0.393 | - | 0.000 | 0.267 |
| dinomaly_v2__real_plus_synthetic | source:fabricspot | 2 | 22 | 1080 | 0.555 | - | 318.182 | 0.299 |
| dinomaly_v2__real_plus_synthetic | source:itd | 20 | 360 | 2048 | 0.879 | - | 19.444 | 0.750 |
| dinomaly_v2__real_plus_synthetic | source:mendeley_663j | 2 | 180 | 80 | 0.751 | - | 66.667 | 0.830 |
| dinomaly_v2__real_plus_synthetic | source:mvtec | 4 | 350 | 452 | 0.800 | - | 95.632 | 0.826 |
| dinomaly_v2__real_plus_synthetic | source:raw_fabrid | 2 | 180 | 484 | 0.758 | - | 61.111 | 0.714 |
| dinomaly_v2__real_plus_synthetic | source:textileclass7 | 14 | 434 | 560 | 0.236 | - | 108.159 | 0.443 |
| dinomaly_v2__real_plus_synthetic | source:wfdd | 8 | 2180 | 780 | 0.649 | - | 27.537 | 0.789 |
| dinomaly_v2__eval_only | all | 12 | 4 | 3024 | 0.409 | 0.556 | 250.000 | 0.194 |
| dinomaly_v2__eval_only | source:bdfd9 | 2 | 4 | 2030 | 0.311 | 0.556 | 250.000 | 0.159 |
| dinomaly_v2__eval_only | not_phone | 6 | 2 | 1512 | 0.499 | 0.587 | 0.000 | 0.225 |
| dinomaly_v2__eval_only | phone | 6 | 2 | 1512 | 0.319 | 0.525 | 500.000 | 0.161 |
| dinomaly_v2__eval_only | source:mendeley_663j | 8 | 0 | 946 | 0.497 | - | - | 0.265 |
| dinomaly_v2__eval_only | source:msminhas_fabricdefect | 2 | 0 | 48 | 0.154 | - | - | 0.077 |
| dinomaly_wfdd_only__real | all | 8 | 2180 | 460 | 0.371 | 0.899 | 16.533 | 0.647 |
| dinomaly_wfdd_only__real | source:wfdd | 8 | 2180 | 460 | 0.371 | 0.899 | 16.533 | 0.647 |
| dinomaly_wfdd_only__real | not_phone | 4 | 1090 | 230 | 0.415 | 0.985 | 0.000 | 0.665 |
| dinomaly_wfdd_only__real | phone | 4 | 1090 | 230 | 0.328 | 0.813 | 33.066 | 0.629 |
| dinomaly_wfdd_only__eval_only | all | 12 | 4 | 3024 | 0.756 | 0.561 | 500.000 | 0.349 |
| dinomaly_wfdd_only__eval_only | source:bdfd9 | 2 | 4 | 2030 | 0.596 | 0.561 | 500.000 | 0.301 |
| dinomaly_wfdd_only__eval_only | not_phone | 6 | 2 | 1512 | 0.789 | 0.576 | 500.000 | 0.371 |
| dinomaly_wfdd_only__eval_only | phone | 6 | 2 | 1512 | 0.724 | 0.545 | 500.000 | 0.325 |
| dinomaly_wfdd_only__eval_only | source:mendeley_663j | 8 | 0 | 946 | 0.914 | - | - | 0.437 |
| dinomaly_wfdd_only__eval_only | source:msminhas_fabricdefect | 2 | 0 | 48 | 0.286 | - | - | 0.143 |

## Clean fabric false alarms and 'check by eye'

Every clean test photo (test/good) scored as the scanner scores a scan (export.served_map). Columns: share over the exported default threshold; share over the fabric's own calibrated threshold, for fabrics with calib photos; share whose map median is over max_map_median, where the scanner falls back to its self-relative rule and shows 'check by eye' (served v1: 121 of 125 real uploads); share the scanner would actually call a fault. kind:hard_negative is clean, patterned or unfamiliar fabric; held_out / unseen_fabric were never trained on.

### dinomaly_v2: default threshold 0.133, gate (max_map_median) 0.107

| Group | Clean photos | False alarms, default thr. | Own-fabric thr. (photos) | Check by eye | Scanner verdict false alarms |
|---|---:|---:|---:|---:|---:|
| all | 5696 | 4.5 % | 5.7 % (5692) | **0.1 %** (5) | 4.4 % |
| kind:defect | 4080 | 4.0 % | 2.8 % (4076) | **0.1 %** (5) | 3.9 % |
| kind:hard_negative | 1616 | 5.8 % | 13.0 % (1616) | **0.0 %** (0) | 5.8 % |
| held_out | 516 | 25.8 % | 0.6 % (516) | **1.0 %** (5) | 24.8 % |
| unseen_fabric | 520 | 25.8 % | 0.6 % (516) | **1.0 %** (5) | 24.8 % |
| not_phone | 2848 | 6.0 % | 4.8 % (2846) | **0.1 %** (4) | 5.8 % |
| phone | 2848 | 3.0 % | 6.6 % (2846) | **0.0 %** (1) | 3.0 % |
| source:aitex | 238 | 0.0 % | 2.5 % (238) | **0.0 %** (0) | 0.0 % |
| source:annotated_textile_fabric | 440 | 0.4 % | 24.3 % (440) | **0.0 %** (0) | 0.4 % |
| source:bdfd9 | 4 | 25.0 % | - (0) | **0.0 %** (0) | 25.0 % |
| source:biodegradable_fabrics | 452 | 2.6 % | 5.1 % (452) | **0.0 %** (0) | 2.6 % |
| source:cottonfabricimagebd | 290 | 0.7 % | 11.7 % (290) | **0.0 %** (0) | 0.7 % |
| source:dme | 10 | 0.0 % | 40.0 % (10) | **0.0 %** (0) | 0.0 % |
| source:fabric_stain | 40 | 0.0 % | 2.5 % (40) | **0.0 %** (0) | 0.0 % |
| source:fabricspot | 22 | 13.6 % | 27.3 % (22) | **0.0 %** (0) | 13.6 % |
| source:fabrid | 516 | 25.8 % | 0.6 % (516) | **1.0 %** (5) | 24.8 % |
| source:itd | 360 | 0.0 % | 1.9 % (360) | **0.0 %** (0) | 0.0 % |
| source:mendeley_663j | 180 | 2.2 % | 3.9 % (180) | **0.0 %** (0) | 2.2 % |
| source:mvtec | 350 | 0.3 % | 3.7 % (350) | **0.0 %** (0) | 0.3 % |
| source:raw_fabrid | 180 | 0.0 % | 10.0 % (180) | **0.0 %** (0) | 0.0 % |
| source:textileclass7 | 434 | 18.0 % | 10.6 % (434) | **0.0 %** (0) | 18.0 % |
| source:wfdd | 2180 | 1.0 % | 2.2 % (2180) | **0.0 %** (0) | 1.0 % |

### dinomaly_wfdd_only: default threshold 0.241, gate (max_map_median) 0.198

| Group | Clean photos | False alarms, default thr. | Own-fabric thr. (photos) | Check by eye | Scanner verdict false alarms |
|---|---:|---:|---:|---:|---:|
| all | 5696 | 29.8 % | 0.0 % (1090) | **11.8 %** (674) | 18.1 % |
| kind:defect | 4080 | 16.5 % | 0.0 % (1090) | **7.8 %** (316) | 8.8 % |
| kind:hard_negative | 1616 | 63.5 % | - (0) | **22.1 %** (358) | 41.5 % |
| held_out | 516 | 63.9 % | - (0) | **8.5 %** (44) | 55.8 % |
| unseen_fabric | 4606 | 36.9 % | - (0) | **14.6 %** (674) | 22.4 % |
| not_phone | 2848 | 33.5 % | 0.0 % (1090) | **16.1 %** (457) | 17.6 % |
| phone | 2848 | 26.2 % | - (0) | **7.6 %** (217) | 18.6 % |
| source:aitex | 238 | 0.8 % | - (0) | **0.4 %** (1) | 0.4 % |
| source:annotated_textile_fabric | 440 | 88.2 % | - (0) | **30.9 %** (136) | 57.3 % |
| source:bdfd9 | 4 | 50.0 % | - (0) | **0.0 %** (0) | 50.0 % |
| source:biodegradable_fabrics | 452 | 36.3 % | - (0) | **15.7 %** (71) | 20.6 % |
| source:cottonfabricimagebd | 290 | 49.3 % | - (0) | **26.9 %** (78) | 22.4 % |
| source:dme | 10 | 40.0 % | - (0) | **0.0 %** (0) | 40.0 % |
| source:fabric_stain | 40 | 0.0 % | - (0) | **0.0 %** (0) | 0.0 % |
| source:fabricspot | 22 | 45.5 % | - (0) | **4.5 %** (1) | 40.9 % |
| source:fabrid | 516 | 63.9 % | - (0) | **8.5 %** (44) | 55.8 % |
| source:itd | 360 | 0.6 % | - (0) | **0.0 %** (0) | 0.6 % |
| source:mendeley_663j | 180 | 2.8 % | - (0) | **0.0 %** (0) | 2.8 % |
| source:mvtec | 350 | 82.6 % | - (0) | **74.9 %** (262) | 7.7 % |
| source:raw_fabrid | 180 | 0.0 % | - (0) | **0.0 %** (0) | 0.0 % |
| source:textileclass7 | 434 | 76.3 % | - (0) | **16.8 %** (73) | 60.1 % |
| source:wfdd | 2180 | 1.4 % | 0.0 % (1090) | **0.4 %** (8) | 1.0 % |

Reference: fault-wfdd-v1 (served) on the WFDD original test split, 444 photos: macro F1 0.871 (pooled over photos, fixed threshold; v2 numbers use the rebuilt split and per-fabric calibration, so compare with the WFDD-only baseline below when it ran).

Like for like on the rebuilt WFDD test photos (two-class macro F1): v2 0.810 clean / 0.718 phone-style; the served recipe retrained on WFDD only 0.665 clean / 0.629 phone-style.

## Exported model

`model/fault-texpilot-v2` (611 MB), default threshold 0.1330 (0.5 % false alarms on 12858 calibration tiles of 3299 good photos, tiled as the scanner does), unfamiliar-fabric gate 0.1066, memory banks none, validation passed.

## Skipped

- source factory: not found under /tmp/texpilot-raw; upload texpilot-factory
- memory banks: no factory photos attached (texpilot-factory)
- memory_k1: needs ~334 min, too little time left
- memory_k4: needs ~334 min, too little time left
- memory_k16: needs ~334 min, too little time left

## Stages

| Stage | Status | Minutes |
|---|---|---:|
| setup | ok | 0.32 |
| build | ok | 81.96 |
| train | ok | 103.28 |
| evaluate | ok | 176.77 |
| export | ok | 0.02 |
| export_memory | ok | 0.0 |
| evaluate_memory | ok | 0.0 |
| baseline_wfdd_only | ok | 140.77 |
