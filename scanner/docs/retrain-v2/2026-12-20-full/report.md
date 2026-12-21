# Fault model v2 retrain: 20261220-180725-full

Kernel `anastabba/texpilot-retrain-v2`, mode **full**, branch `main`, commit `b4610b55acad289428d32e09c2a0baaa38961750`. Started 2026-12-20T18:07:25+00:00, 295.3 min. GPU: Tesla T4.

Note: daily retrain (Anas, 20 Dec: train every day, use the weekly GPU hours) (30.0 of 30 GPU h left until Sat 26 Dec 00:00 UTC; budget 4.83 h)

## Headline

Defect F1 and AUROC are means over fabrics at each fabric's calibrated threshold (bench.py); clean photos go through the scanner's own tiling: a false alarm is a clean photo scored over the exported default threshold, and 'check by eye' is a photo whose map median is over the unfamiliar-fabric gate, where the scanner gives up on the trained threshold (the served v1 did that for 121 of 125 real uploads).

| Model | Defects scored | Defect F1 | Macro F1 (2-class) | AUROC | Clean photos | False alarms (default thr.) | Check by eye |
|---|---|---:|---:|---:|---|---:|---:|
| v2 | real, all trained fabrics | 0.685 | 0.762 | 0.931 | all fabrics (2768) | 3.7 % | 0.0 % |
| v2 | real, WFDD | 0.599 | 0.777 | 0.906 | WFDD (400) | 2.0 % | 0.0 % |
| v1 served (reference) | WFDD original test split, 444 photos | - | 0.871 | - | real phone uploads (125) | - | 96.8 % |

## Dataset

178 fabrics from 12 sources (aitex, annotated_textile_fabric, bdfd9, biodegradable_fabrics, fabric_stain, itd, mendeley_663j, msminhas_fabricdefect, mvtec, raw_fabrid, textileclass7, wfdd). Train 13520, calib 2860, test good 4858, real defects 6566, synthetic defects 6640. Built in 36.9 min. Full counts: stats.json and DATASET_CARD.md.
Images not kept as output: packed into texpilot-fabric-v1.tar (6.9 GB).

## Training: fault-texpilot-v2

4173 of 13520 good photos (24000 tiles, 166 fabrics), 10000 iterations, 113.1 min, GPU peak 0.55 GiB.

## Results

Threshold per fabric at 0.5 % false alarms on held-out good photos (bench.py). Defect F1, AUROC and false alarms are means over fabrics; two-class macro F1 is pooled over photos (the measure of the served model's 0.871). __real has no synthetic defects, __synthetic only synthetic ones, __real_plus_synthetic both (no AUROC: it cannot be pooled from rows). __eval_only: fabrics with no train or calib photos, which bench skips, scored with the scanner's tiling at the exported default threshold (a defect is found when the photo's largest tile score is over it). Groups: all, source:<id>, phone / not_phone, held_out.

| Evaluation | Group | Fabrics | Good | Defect | Defect F1 | AUROC | False alarms /1000 | Macro F1 (2-class) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| dinomaly_v2__real | all | 50 | 3348 | 3532 | 0.685 | 0.931 | 33.746 | 0.762 |
| dinomaly_v2__real | source:aitex | 14 | 238 | 334 | 0.409 | 0.879 | 29.412 | 0.473 |
| dinomaly_v2__real | not_phone | 25 | 1674 | 1766 | 0.727 | 0.956 | 19.881 | 0.808 |
| dinomaly_v2__real | phone | 25 | 1674 | 1766 | 0.643 | 0.906 | 47.611 | 0.714 |
| dinomaly_v2__real | source:fabric_stain | 2 | 40 | 794 | 0.371 | 0.810 | 25.000 | 0.249 |
| dinomaly_v2__real | source:itd | 20 | 360 | 1248 | 0.921 | 0.987 | 25.000 | 0.869 |
| dinomaly_v2__real | source:mvtec | 4 | 350 | 292 | 0.781 | 0.972 | 100.183 | 0.848 |
| dinomaly_v2__real | source:raw_fabrid | 2 | 180 | 404 | 0.728 | 0.884 | 66.667 | 0.712 |
| dinomaly_v2__real | source:wfdd | 8 | 2180 | 460 | 0.599 | 0.906 | 23.935 | 0.777 |
| dinomaly_v2__real__photo_calibrated | all | 50 | 3348 | 3532 | 0.674 | 0.931 | 27.910 | 0.754 |
| dinomaly_v2__real__photo_calibrated | source:aitex | 14 | 238 | 334 | 0.409 | 0.879 | 29.412 | 0.473 |
| dinomaly_v2__real__photo_calibrated | not_phone | 25 | 1674 | 1766 | 0.709 | 0.956 | 13.114 | 0.791 |
| dinomaly_v2__real__photo_calibrated | phone | 25 | 1674 | 1766 | 0.638 | 0.906 | 42.706 | 0.716 |
| dinomaly_v2__real__photo_calibrated | source:fabric_stain | 2 | 40 | 794 | 0.353 | 0.810 | 25.000 | 0.235 |
| dinomaly_v2__real__photo_calibrated | source:itd | 20 | 360 | 1248 | 0.926 | 0.987 | 25.000 | 0.876 |
| dinomaly_v2__real__photo_calibrated | source:mvtec | 4 | 350 | 292 | 0.800 | 0.972 | 47.080 | 0.867 |
| dinomaly_v2__real__photo_calibrated | source:raw_fabrid | 2 | 180 | 404 | 0.686 | 0.884 | 55.556 | 0.678 |
| dinomaly_v2__real__photo_calibrated | source:wfdd | 8 | 2180 | 460 | 0.521 | 0.906 | 16.790 | 0.734 |
| dinomaly_v2__real__top1pct | all | 50 | 3348 | 3532 | 0.663 | 0.932 | 27.215 | 0.743 |
| dinomaly_v2__real__top1pct | source:aitex | 14 | 238 | 334 | 0.425 | 0.878 | 29.412 | 0.483 |
| dinomaly_v2__real__top1pct | not_phone | 25 | 1674 | 1766 | 0.713 | 0.960 | 10.585 | 0.783 |
| dinomaly_v2__real__top1pct | phone | 25 | 1674 | 1766 | 0.613 | 0.904 | 43.844 | 0.702 |
| dinomaly_v2__real__top1pct | source:fabric_stain | 2 | 40 | 794 | 0.300 | 0.820 | 0.000 | 0.211 |
| dinomaly_v2__real__top1pct | source:itd | 20 | 360 | 1248 | 0.920 | 0.989 | 33.333 | 0.879 |
| dinomaly_v2__real__top1pct | source:mvtec | 4 | 350 | 292 | 0.722 | 0.984 | 11.164 | 0.849 |
| dinomaly_v2__real__top1pct | source:raw_fabrid | 2 | 180 | 404 | 0.624 | 0.846 | 50.000 | 0.621 |
| dinomaly_v2__real__top1pct | source:wfdd | 8 | 2180 | 460 | 0.510 | 0.908 | 17.206 | 0.728 |
| dinomaly_v2__synthetic | all | 166 | 4854 | 6640 | 0.724 | 0.844 | 159.106 | 0.767 |
| dinomaly_v2__synthetic | source:aitex | 14 | 238 | 560 | 0.587 | 0.928 | 29.412 | 0.625 |
| dinomaly_v2__synthetic | not_phone | 83 | 2427 | 3320 | 0.790 | 0.892 | 155.406 | 0.815 |
| dinomaly_v2__synthetic | phone | 83 | 2427 | 3320 | 0.657 | 0.796 | 162.805 | 0.718 |
| dinomaly_v2__synthetic | source:annotated_textile_fabric | 88 | 440 | 3520 | 0.790 | 0.817 | 252.273 | 0.593 |
| dinomaly_v2__synthetic | source:biodegradable_fabrics | 12 | 452 | 480 | 0.630 | 0.861 | 42.032 | 0.713 |
| dinomaly_v2__synthetic | source:fabric_stain | 2 | 40 | 80 | 0.472 | 0.888 | 25.000 | 0.545 |
| dinomaly_v2__synthetic | source:itd | 20 | 360 | 800 | 0.885 | 0.958 | 25.000 | 0.853 |
| dinomaly_v2__synthetic | source:mendeley_663j | 2 | 180 | 80 | 0.735 | 0.928 | 77.778 | 0.822 |
| dinomaly_v2__synthetic | source:mvtec | 4 | 350 | 160 | 0.777 | 0.951 | 100.183 | 0.841 |
| dinomaly_v2__synthetic | source:raw_fabrid | 2 | 180 | 80 | 0.759 | 0.921 | 66.667 | 0.841 |
| dinomaly_v2__synthetic | source:textileclass7 | 14 | 434 | 560 | 0.303 | 0.646 | 133.161 | 0.471 |
| dinomaly_v2__synthetic | source:wfdd | 8 | 2180 | 320 | 0.731 | 0.924 | 23.935 | 0.852 |
| dinomaly_v2__synthetic__photo_calibrated | all | 166 | 4854 | 6640 | 0.714 | 0.844 | 142.113 | 0.762 |
| dinomaly_v2__synthetic__photo_calibrated | source:aitex | 14 | 238 | 560 | 0.589 | 0.928 | 29.412 | 0.626 |
| dinomaly_v2__synthetic__photo_calibrated | not_phone | 83 | 2427 | 3320 | 0.779 | 0.892 | 133.957 | 0.807 |
| dinomaly_v2__synthetic__photo_calibrated | phone | 83 | 2427 | 3320 | 0.649 | 0.796 | 150.269 | 0.716 |
| dinomaly_v2__synthetic__photo_calibrated | source:annotated_textile_fabric | 88 | 440 | 3520 | 0.771 | 0.817 | 225.000 | 0.580 |
| dinomaly_v2__synthetic__photo_calibrated | source:biodegradable_fabrics | 12 | 452 | 480 | 0.600 | 0.861 | 33.138 | 0.696 |
| dinomaly_v2__synthetic__photo_calibrated | source:fabric_stain | 2 | 40 | 80 | 0.474 | 0.888 | 25.000 | 0.536 |
| dinomaly_v2__synthetic__photo_calibrated | source:itd | 20 | 360 | 800 | 0.893 | 0.958 | 25.000 | 0.862 |
| dinomaly_v2__synthetic__photo_calibrated | source:mendeley_663j | 2 | 180 | 80 | 0.745 | 0.928 | 66.667 | 0.830 |
| dinomaly_v2__synthetic__photo_calibrated | source:mvtec | 4 | 350 | 160 | 0.808 | 0.951 | 47.080 | 0.870 |
| dinomaly_v2__synthetic__photo_calibrated | source:raw_fabrid | 2 | 180 | 80 | 0.736 | 0.921 | 55.556 | 0.833 |
| dinomaly_v2__synthetic__photo_calibrated | source:textileclass7 | 14 | 434 | 560 | 0.312 | 0.646 | 133.161 | 0.478 |
| dinomaly_v2__synthetic__photo_calibrated | source:wfdd | 8 | 2180 | 320 | 0.728 | 0.924 | 16.790 | 0.856 |
| dinomaly_v2__synthetic__top1pct | all | 166 | 4854 | 6640 | 0.691 | 0.838 | 124.689 | 0.749 |
| dinomaly_v2__synthetic__top1pct | source:aitex | 14 | 238 | 560 | 0.624 | 0.929 | 29.412 | 0.646 |
| dinomaly_v2__synthetic__top1pct | not_phone | 83 | 2427 | 3320 | 0.764 | 0.891 | 108.431 | 0.801 |
| dinomaly_v2__synthetic__top1pct | phone | 83 | 2427 | 3320 | 0.617 | 0.786 | 140.946 | 0.695 |
| dinomaly_v2__synthetic__top1pct | source:annotated_textile_fabric | 88 | 440 | 3520 | 0.740 | 0.804 | 195.454 | 0.561 |
| dinomaly_v2__synthetic__top1pct | source:biodegradable_fabrics | 12 | 452 | 480 | 0.581 | 0.864 | 42.276 | 0.687 |
| dinomaly_v2__synthetic__top1pct | source:fabric_stain | 2 | 40 | 80 | 0.323 | 0.868 | 0.000 | 0.465 |
| dinomaly_v2__synthetic__top1pct | source:itd | 20 | 360 | 800 | 0.895 | 0.963 | 33.333 | 0.863 |
| dinomaly_v2__synthetic__top1pct | source:mendeley_663j | 2 | 180 | 80 | 0.705 | 0.929 | 33.333 | 0.809 |
| dinomaly_v2__synthetic__top1pct | source:mvtec | 4 | 350 | 160 | 0.768 | 0.960 | 11.164 | 0.860 |
| dinomaly_v2__synthetic__top1pct | source:raw_fabrid | 2 | 180 | 80 | 0.717 | 0.900 | 50.000 | 0.814 |
| dinomaly_v2__synthetic__top1pct | source:textileclass7 | 14 | 434 | 560 | 0.258 | 0.655 | 111.687 | 0.446 |
| dinomaly_v2__synthetic__top1pct | source:wfdd | 8 | 2180 | 320 | 0.724 | 0.924 | 17.206 | 0.855 |
| dinomaly_v2__real_plus_synthetic | all | 166 | 4854 | 10172 | 0.720 | - | 159.106 | 0.719 |
| dinomaly_v2__real_plus_synthetic | source:aitex | 14 | 238 | 894 | 0.527 | - | 29.412 | 0.494 |
| dinomaly_v2__real_plus_synthetic | not_phone | 83 | 2427 | 5086 | 0.781 | - | 155.406 | 0.771 |
| dinomaly_v2__real_plus_synthetic | phone | 83 | 2427 | 5086 | 0.658 | - | 162.805 | 0.668 |
| dinomaly_v2__real_plus_synthetic | source:annotated_textile_fabric | 88 | 440 | 3520 | 0.790 | - | 252.273 | 0.593 |
| dinomaly_v2__real_plus_synthetic | source:biodegradable_fabrics | 12 | 452 | 480 | 0.630 | - | 42.032 | 0.713 |
| dinomaly_v2__real_plus_synthetic | source:fabric_stain | 2 | 40 | 874 | 0.382 | - | 25.000 | 0.251 |
| dinomaly_v2__real_plus_synthetic | source:itd | 20 | 360 | 2048 | 0.915 | - | 25.000 | 0.803 |
| dinomaly_v2__real_plus_synthetic | source:mendeley_663j | 2 | 180 | 80 | 0.735 | - | 77.778 | 0.822 |
| dinomaly_v2__real_plus_synthetic | source:mvtec | 4 | 350 | 452 | 0.820 | - | 100.183 | 0.837 |
| dinomaly_v2__real_plus_synthetic | source:raw_fabrid | 2 | 180 | 484 | 0.745 | - | 66.667 | 0.705 |
| dinomaly_v2__real_plus_synthetic | source:textileclass7 | 14 | 434 | 560 | 0.303 | - | 133.161 | 0.471 |
| dinomaly_v2__real_plus_synthetic | source:wfdd | 8 | 2180 | 780 | 0.677 | - | 23.935 | 0.805 |
| dinomaly_v2__eval_only | all | 12 | 4 | 458 | 0.438 | 0.575 | 500.000 | 0.221 |
| dinomaly_v2__eval_only | source:bdfd9 | 2 | 4 | 100 | 0.336 | 0.575 | 500.000 | 0.194 |
| dinomaly_v2__eval_only | not_phone | 6 | 2 | 229 | 0.521 | 0.620 | 500.000 | 0.252 |
| dinomaly_v2__eval_only | phone | 6 | 2 | 229 | 0.354 | 0.530 | 500.000 | 0.187 |
| dinomaly_v2__eval_only | source:mendeley_663j | 8 | 0 | 310 | 0.534 | - | - | 0.246 |
| dinomaly_v2__eval_only | source:msminhas_fabricdefect | 2 | 0 | 48 | 0.154 | - | - | 0.077 |

## Clean fabric false alarms and 'check by eye'

Every clean test photo (test/good) scored as the scanner scores a scan (export.served_map). Columns: share over the exported default threshold; share over the fabric's own calibrated threshold, for fabrics with calib photos; share whose map median is over max_map_median, where the scanner falls back to its self-relative rule and shows 'check by eye' (served v1: 121 of 125 real uploads); share the scanner would actually call a fault. kind:hard_negative is clean, patterned or unfamiliar fabric; held_out / unseen_fabric were never trained on.

### dinomaly_v2: default threshold 0.128, gate (max_map_median) 0.105, at most 50 photos per fabric

| Group | Clean photos | False alarms, default thr. | Own-fabric thr. (photos) | Check by eye | Scanner verdict false alarms |
|---|---:|---:|---:|---:|---:|
| all | 2768 | 3.7 % | 8.7 % (2764) | **0.0 %** (0) | 3.7 % |
| kind:defect | 1442 | 1.0 % | 3.4 % (1438) | **0.0 %** (0) | 1.0 % |
| kind:hard_negative | 1326 | 6.7 % | 14.5 % (1326) | **0.0 %** (0) | 6.7 % |
| unseen_fabric | 4 | 50.0 % | - (0) | **0.0 %** (0) | 50.0 % |
| not_phone | 1384 | 5.0 % | 8.5 % (1382) | **0.0 %** (0) | 5.0 % |
| phone | 1384 | 2.5 % | 9.0 % (1382) | **0.0 %** (0) | 2.5 % |
| source:aitex | 238 | 0.0 % | 2.9 % (238) | **0.0 %** (0) | 0.0 % |
| source:annotated_textile_fabric | 440 | 1.8 % | 25.7 % (440) | **0.0 %** (0) | 1.8 % |
| source:bdfd9 | 4 | 50.0 % | - (0) | **0.0 %** (0) | 50.0 % |
| source:biodegradable_fabrics | 452 | 1.3 % | 4.9 % (452) | **0.0 %** (0) | 1.3 % |
| source:fabric_stain | 40 | 0.0 % | 2.5 % (40) | **0.0 %** (0) | 0.0 % |
| source:itd | 360 | 0.0 % | 2.5 % (360) | **0.0 %** (0) | 0.0 % |
| source:mendeley_663j | 100 | 3.0 % | 8.0 % (100) | **0.0 %** (0) | 3.0 % |
| source:mvtec | 200 | 0.5 % | 2.5 % (200) | **0.0 %** (0) | 0.5 % |
| source:raw_fabrid | 100 | 0.0 % | 12.0 % (100) | **0.0 %** (0) | 0.0 % |
| source:textileclass7 | 434 | 17.3 % | 13.1 % (434) | **0.0 %** (0) | 17.3 % |
| source:wfdd | 400 | 2.0 % | 1.8 % (400) | **0.0 %** (0) | 2.0 % |

Reference: fault-wfdd-v1 (served) on the WFDD original test split, 444 photos: macro F1 0.871 (pooled over photos, fixed threshold; v2 numbers use the rebuilt split and per-fabric calibration, so compare with the WFDD-only baseline below when it ran).

## Exported model

`model/fault-texpilot-v2` (607 MB), default threshold 0.1278 (0.5 % false alarms on 10224 calibration tiles of 2860 good photos, tiled as the scanner does), unfamiliar-fabric gate 0.1045, memory banks none, validation passed.

## Skipped

- source factory: not found under /tmp/texpilot-raw; upload texpilot-factory
- source fabrid: download failed: sha256 mismatch for https://data.mendeley.com/public-files/datasets/vncdwps24r/files/56560265-1864-4ecd-bc10-9a3e4d1dfc53/file_downloaded: expected 14390a51a7473302f4898df657f8f6941b27f38fac837d71eb357db6231c723d, got c69d71be69bc4e54d2aab2faefdcefa3314efdb25359bab7ade3c7ad4eb20213
- source fabricspot: download failed: sha256 mismatch for https://data.mendeley.com/public-files/datasets/6574nhzm8x/files/ee4d928b-9c23-4816-a848-688e8923ee4c/file_downloaded: expected 24892765005f3774f0b48a4e66a733c296479ee42bae2132a1adf8dd8e2c326b, got e49dbf2ea1ff0cffbcff81b19ddcf4350b81706e87366218e3625ac414a9acc8
- source dme: download failed: sha256 mismatch for https://data.mendeley.com/public-files/datasets/4fcvnr77sb/files/0e94e4e1-a3f1-44de-9865-0119683f0ca7/file_downloaded: expected 8c1add197f09a42e12067e8ea52f94d34d496163df5f6d5bb135379632163207, got a5dd27e1318c30b617dcf97df454eb02d00b41d7f6c7d666b330495ab1c66430
- source cottonfabricimagebd: download failed: sha256 mismatch for https://data.mendeley.com/public-files/datasets/3vc56ddjhw/files/a51b56ac-ba26-4912-9c33-17f6cf779be2/file_downloaded: expected f993f629775c7f4d9cdf53689ee8021101fa2377ede754f78bc6265cdec3af98, got 5afde44a64aad95c08ba60103ec2a79525001adc1e14ad9764355d7c300a0baa
- dinomaly_v2 served view (part): ~47 min; capped at 50 per fabric
- memory banks: no factory photos attached (texpilot-factory)
- memory_k1: needs ~242 min, too little time left
- memory_k4: needs ~242 min, too little time left
- memory_k16: needs ~242 min, too little time left
- baseline: needs ~123 min, -5 min left; BASELINE=on forces it

## Stages

| Stage | Status | Minutes |
|---|---|---:|
| setup | ok | 0.26 |
| build | ok | 45.81 |
| train | ok | 113.27 |
| evaluate | ok | 135.04 |
| export | ok | 0.01 |
| export_memory | ok | 0.0 |
| evaluate_memory | ok | 0.0 |
| baseline_wfdd_only | ok | 0.0 |
