# Fault model v2 retrain: 20261227-123002-compare

Kernel `anastabba/texpilot-retrain-v2-compare`, mode **compare**, branch `main`, commit `fdec2d6f3a743632d902792956522d3e2b55c8c3`. Started 2026-12-27T12:30:02+00:00, 179.3 min. GPU: Tesla T4.

Note: served v2 (16 Dec) vs the 20-21 Dec daily model on the same real photos; Anas said start (27 Dec 10:30 UTC)

## Headline

Defect F1 and AUROC are means over fabrics at each fabric's calibrated threshold (bench.py); clean photos go through the scanner's own tiling: a false alarm is a clean photo scored over the exported default threshold, and 'check by eye' is a photo whose map median is over the unfamiliar-fabric gate, where the scanner gives up on the trained threshold (the served v1 did that for 121 of 125 real uploads).

| Model | Defects scored | Defect F1 | Macro F1 (2-class) | AUROC | Clean photos | False alarms (default thr.) | Check by eye |
|---|---|---:|---:|---:|---|---:|---:|
| served v2 (same photos) | real, all trained fabrics | 0.766 | 0.846 | 0.937 | - | - | - |
| served v2 (same photos) | real, WFDD | 0.754 | 0.891 | 0.920 | - | - | - |
| candidate (same photos) | real, all trained fabrics | 0.728 | 0.746 | 0.933 | - | - | - |
| candidate (same photos) | real, WFDD | 0.727 | 0.873 | 0.922 | - | - | - |
| v1 served (reference) | WFDD original test split, 444 photos | - | 0.871 | - | real phone uploads (125) | - | 96.8 % |

## Dataset

104 fabrics from 15 sources (aitex, annotated_textile_fabric, bdfd9, biodegradable_fabrics, cottonfabricimagebd, dme, fabric_stain, fabricspot, itd, mendeley_663j, msminhas_fabricdefect, mvtec, raw_fabrid, textileclass7, wfdd). Train 10336, calib 1989, test good 5285, real defects 4309, synthetic defects 0. Built in 27.8 min. Full counts: stats.json and DATASET_CARD.md.
Images not kept as output: packed into texpilot-fabric-v1.tar (3.9 GB).

## Results

Threshold per fabric at 0.5 % false alarms on held-out good photos (bench.py). Defect F1, AUROC and false alarms are means over fabrics; two-class macro F1 is pooled over photos (the measure of the served model's 0.871). __real has no synthetic defects, __synthetic only synthetic ones, __real_plus_synthetic both (no AUROC: it cannot be pooled from rows). __eval_only: fabrics with no train or calib photos, which bench skips, scored with the scanner's tiling at the exported default threshold (a defect is found when the photo's largest tile score is over it). Groups: all, source:<id>, phone / not_phone, held_out.

| Evaluation | Group | Fabrics | Good | Defect | Defect F1 | AUROC | False alarms /1000 | Macro F1 (2-class) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| served_v2__real | all | 27 | 3281 | 2793 | 0.766 | 0.937 | 79.524 | 0.846 |
| served_v2__real | source:aitex | 7 | 609 | 167 | 0.454 | 0.918 | 61.315 | 0.786 |
| served_v2__real | not_phone | 27 | 3281 | 2793 | 0.766 | 0.937 | 79.524 | 0.846 |
| served_v2__real | source:dme | 1 | 5 | 80 | 0.869 | 0.880 | 400.000 | 0.554 |
| served_v2__real | source:fabric_stain | 1 | 20 | 397 | 0.810 | 0.821 | 200.000 | 0.505 |
| served_v2__real | source:fabricspot | 1 | 11 | 947 | 0.752 | 0.641 | 363.636 | 0.394 |
| served_v2__real | source:itd | 10 | 1219 | 624 | 0.959 | 0.994 | 32.876 | 0.966 |
| served_v2__real | source:mvtec | 2 | 175 | 146 | 0.909 | 0.982 | 156.888 | 0.906 |
| served_v2__real | source:raw_fabrid | 1 | 152 | 202 | 0.643 | 0.933 | 32.895 | 0.686 |
| served_v2__real | source:wfdd | 4 | 1090 | 230 | 0.754 | 0.920 | 19.720 | 0.891 |
| served_v2__real__photo_calibrated | all | 27 | 3281 | 2793 | 0.754 | 0.937 | 75.732 | 0.834 |
| served_v2__real__photo_calibrated | source:aitex | 7 | 609 | 167 | 0.448 | 0.918 | 64.951 | 0.785 |
| served_v2__real__photo_calibrated | not_phone | 27 | 3281 | 2793 | 0.754 | 0.937 | 75.732 | 0.834 |
| served_v2__real__photo_calibrated | source:dme | 1 | 5 | 80 | 0.861 | 0.880 | 400.000 | 0.546 |
| served_v2__real__photo_calibrated | source:fabric_stain | 1 | 20 | 397 | 0.723 | 0.821 | 100.000 | 0.448 |
| served_v2__real__photo_calibrated | source:fabricspot | 1 | 11 | 947 | 0.752 | 0.641 | 363.636 | 0.394 |
| served_v2__real__photo_calibrated | source:itd | 10 | 1219 | 624 | 0.955 | 0.994 | 37.475 | 0.963 |
| served_v2__real__photo_calibrated | source:mvtec | 2 | 175 | 146 | 0.914 | 0.982 | 127.357 | 0.913 |
| served_v2__real__photo_calibrated | source:raw_fabrid | 1 | 152 | 202 | 0.562 | 0.933 | 32.895 | 0.631 |
| served_v2__real__photo_calibrated | source:wfdd | 4 | 1090 | 230 | 0.739 | 0.920 | 16.025 | 0.887 |
| served_v2__real__top1pct | all | 27 | 3281 | 2793 | 0.773 | 0.941 | 73.065 | 0.833 |
| served_v2__real__top1pct | source:aitex | 7 | 609 | 167 | 0.510 | 0.919 | 50.405 | 0.823 |
| served_v2__real__top1pct | not_phone | 27 | 3281 | 2793 | 0.773 | 0.941 | 73.065 | 0.833 |
| served_v2__real__top1pct | source:dme | 1 | 5 | 80 | 0.869 | 0.858 | 400.000 | 0.554 |
| served_v2__real__top1pct | source:fabric_stain | 1 | 20 | 397 | 0.702 | 0.850 | 50.000 | 0.437 |
| served_v2__real__top1pct | source:fabricspot | 1 | 11 | 947 | 0.731 | 0.654 | 363.636 | 0.382 |
| served_v2__real__top1pct | source:itd | 10 | 1219 | 624 | 0.946 | 0.998 | 57.258 | 0.963 |
| served_v2__real__top1pct | source:mvtec | 2 | 175 | 146 | 0.938 | 0.996 | 38.044 | 0.950 |
| served_v2__real__top1pct | source:raw_fabrid | 1 | 152 | 202 | 0.537 | 0.893 | 32.895 | 0.614 |
| served_v2__real__top1pct | source:wfdd | 4 | 1090 | 230 | 0.784 | 0.938 | 31.180 | 0.900 |
| candidate__real | all | 27 | 3281 | 2793 | 0.728 | 0.933 | 62.801 | 0.746 |
| candidate__real | source:aitex | 7 | 609 | 167 | 0.452 | 0.916 | 56.110 | 0.798 |
| candidate__real | not_phone | 27 | 3281 | 2793 | 0.728 | 0.933 | 62.801 | 0.746 |
| candidate__real | source:dme | 1 | 5 | 80 | 0.892 | 0.890 | 400.000 | 0.582 |
| candidate__real | source:fabric_stain | 1 | 20 | 397 | 0.587 | 0.807 | 0.000 | 0.367 |
| candidate__real | source:fabricspot | 1 | 11 | 947 | 0.319 | 0.631 | 90.909 | 0.172 |
| candidate__real | source:itd | 10 | 1219 | 624 | 0.931 | 0.989 | 42.153 | 0.945 |
| candidate__real | source:mvtec | 2 | 175 | 146 | 0.909 | 0.976 | 105.618 | 0.916 |
| candidate__real | source:raw_fabrid | 1 | 152 | 202 | 0.647 | 0.931 | 32.895 | 0.689 |
| candidate__real | source:wfdd | 4 | 1090 | 230 | 0.727 | 0.922 | 36.569 | 0.873 |
| candidate__real__photo_calibrated | all | 27 | 3281 | 2793 | 0.726 | 0.933 | 62.698 | 0.737 |
| candidate__real__photo_calibrated | source:aitex | 7 | 609 | 167 | 0.470 | 0.916 | 59.614 | 0.797 |
| candidate__real__photo_calibrated | not_phone | 27 | 3281 | 2793 | 0.726 | 0.933 | 62.698 | 0.737 |
| candidate__real__photo_calibrated | source:dme | 1 | 5 | 80 | 0.877 | 0.890 | 400.000 | 0.563 |
| candidate__real__photo_calibrated | source:fabric_stain | 1 | 20 | 397 | 0.582 | 0.807 | 0.000 | 0.364 |
| candidate__real__photo_calibrated | source:fabricspot | 1 | 11 | 947 | 0.275 | 0.631 | 90.909 | 0.150 |
| candidate__real__photo_calibrated | source:itd | 10 | 1219 | 624 | 0.928 | 0.989 | 48.205 | 0.946 |
| candidate__real__photo_calibrated | source:mvtec | 2 | 175 | 146 | 0.914 | 0.976 | 77.855 | 0.922 |
| candidate__real__photo_calibrated | source:raw_fabrid | 1 | 152 | 202 | 0.611 | 0.931 | 32.895 | 0.664 |
| candidate__real__photo_calibrated | source:wfdd | 4 | 1090 | 230 | 0.712 | 0.922 | 28.496 | 0.871 |
| candidate__real__top1pct | all | 27 | 3281 | 2793 | 0.734 | 0.938 | 70.702 | 0.740 |
| candidate__real__top1pct | source:aitex | 7 | 609 | 167 | 0.489 | 0.918 | 56.421 | 0.816 |
| candidate__real__top1pct | not_phone | 27 | 3281 | 2793 | 0.734 | 0.938 | 70.702 | 0.740 |
| candidate__real__top1pct | source:dme | 1 | 5 | 80 | 0.861 | 0.853 | 400.000 | 0.546 |
| candidate__real__top1pct | source:fabric_stain | 1 | 20 | 397 | 0.669 | 0.830 | 50.000 | 0.415 |
| candidate__real__top1pct | source:fabricspot | 1 | 11 | 947 | 0.196 | 0.640 | 90.909 | 0.110 |
| candidate__real__top1pct | source:itd | 10 | 1219 | 624 | 0.928 | 0.996 | 64.041 | 0.952 |
| candidate__real__top1pct | source:mvtec | 2 | 175 | 146 | 0.905 | 0.995 | 38.044 | 0.930 |
| candidate__real__top1pct | source:raw_fabrid | 1 | 152 | 202 | 0.615 | 0.895 | 32.895 | 0.667 |
| candidate__real__top1pct | source:wfdd | 4 | 1090 | 230 | 0.738 | 0.931 | 55.925 | 0.875 |

Reference: fault-wfdd-v1 (served) on the WFDD original test split, 444 photos: macro F1 0.871 (pooled over photos, fixed threshold; v2 numbers use the rebuilt split and per-fabric calibration, so compare with the WFDD-only baseline below when it ran).

## Skipped

- source factory: not found under /tmp/texpilot-raw; upload texpilot-factory
- source fabrid: download failed: sha256 mismatch for https://data.mendeley.com/public-files/datasets/vncdwps24r/files/a70fcd7a-ab8b-4da7-a1b6-8359021de610/file_downloaded: expected c05e59eba34b24a33a4cfdfe2cf079da39088f557e58c5c91f2291962d8127ed, got 718043d6dd4d2fa2486d845dc7b796b4877efdf78ff5074c2ee02303b1caf275 (395 bytes, other)

## Stages

| Stage | Status | Minutes |
|---|---|---:|
| setup | ok | 0.44 |
| build | ok | 43.63 |
| compare | ok | 135.02 |
