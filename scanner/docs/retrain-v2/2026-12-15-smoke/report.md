# Fault model v2 retrain: 20261215-223516-smoke

Kernel `anastabba/texpilot-retrain-v2`, mode **smoke**, branch `claude/dataset-retrain`, commit `00a3617ed4b32ab0a9da2b82969b8e89989d2bed`. Started 2026-12-15T22:35:16+00:00, 40.5 min. GPU: Tesla T4.

Note: first smoke run of the v2 retrain pipeline

## Dataset

84 fabrics from 8 sources (aitex, bdfd9, itd, mvtec, raw_fabrid, texture_ad_cloth, wfdd, zd001). Train 613, calib 347, test good 508, real defects 1896, synthetic defects 72. Built in 5.5 min. Full counts: stats.json and DATASET_CARD.md.

## Training: fault-texpilot-v2

613 of 613 good photos (3708 tiles, 46 fabrics), 200 iterations, 4.2 min, GPU peak 7.37 GiB.

## Results

Threshold per fabric at 0.5 % false alarms on held-out good photos (bench.py). Defect F1, AUROC and false alarms are means over fabrics; two-class macro F1 is pooled over photos (the measure of the served model's 0.871).

| Evaluation | Group | Fabrics | Good | Defect | Defect F1 | AUROC | False alarms /1000 | Macro F1 (2-class) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| dinomaly_v2__real | all | 46 | 296 | 924 | 0.799 | 0.931 | 163.069 | 0.754 |
| dinomaly_v2__real | source:aitex | 14 | 64 | 160 | 0.542 | 0.870 | 150.000 | 0.513 |
| dinomaly_v2__real | not_phone | 23 | 148 | 462 | 0.858 | 0.950 | 109.110 | 0.815 |
| dinomaly_v2__real | phone | 23 | 148 | 462 | 0.740 | 0.913 | 217.029 | 0.697 |
| dinomaly_v2__real | source:itd | 18 | 54 | 180 | 0.968 | 0.991 | 166.667 | 0.925 |
| dinomaly_v2__real | source:mvtec | 4 | 60 | 200 | 0.846 | 0.985 | 16.667 | 0.769 |
| dinomaly_v2__real | source:raw_fabrid | 2 | 60 | 200 | 0.899 | 0.962 | 33.333 | 0.833 |
| dinomaly_v2__real | source:wfdd | 8 | 58 | 184 | 0.820 | 0.872 | 283.482 | 0.743 |
| dinomaly_v2__synthetic | all | 24 | 226 | 72 | 0.819 | 0.942 | 166.716 | 0.855 |
| dinomaly_v2__synthetic | source:aitex | 10 | 48 | 30 | 0.836 | 1.000 | 160.000 | 0.855 |
| dinomaly_v2__synthetic | not_phone | 12 | 113 | 36 | 0.839 | 0.944 | 181.349 | 0.865 |
| dinomaly_v2__synthetic | phone | 12 | 113 | 36 | 0.799 | 0.940 | 152.083 | 0.844 |
| dinomaly_v2__synthetic | source:mvtec | 4 | 60 | 12 | 0.914 | 0.994 | 16.667 | 0.950 |
| dinomaly_v2__synthetic | source:raw_fabrid | 2 | 60 | 6 | 0.762 | 0.978 | 33.333 | 0.872 |
| dinomaly_v2__synthetic | source:wfdd | 8 | 58 | 24 | 0.764 | 0.833 | 283.482 | 0.760 |
| memory_k1__real | all | 46 | 296 | 924 | 0.569 | 0.896 | 81.159 | 0.514 |
| memory_k1__real | source:aitex | 14 | 64 | 160 | 0.358 | 0.788 | 125.000 | 0.396 |
| memory_k1__real | not_phone | 23 | 148 | 462 | 0.602 | 0.952 | 8.696 | 0.570 |
| memory_k1__real | phone | 23 | 148 | 462 | 0.535 | 0.841 | 153.623 | 0.457 |
| memory_k1__real | source:itd | 18 | 54 | 180 | 0.811 | 0.967 | 74.074 | 0.771 |
| memory_k1__real | source:mvtec | 4 | 60 | 200 | 0.312 | 0.907 | 16.667 | 0.386 |
| memory_k1__real | source:raw_fabrid | 2 | 60 | 200 | 0.322 | 0.903 | 0.000 | 0.385 |
| memory_k1__real | source:wfdd | 8 | 58 | 184 | 0.583 | 0.922 | 72.917 | 0.604 |
| memory_k1__synthetic | all | 24 | 226 | 72 | 0.640 | 0.930 | 68.750 | 0.821 |
| memory_k1__synthetic | source:aitex | 10 | 48 | 30 | 0.698 | 0.943 | 100.000 | 0.820 |
| memory_k1__synthetic | not_phone | 12 | 113 | 36 | 0.746 | 0.972 | 16.667 | 0.889 |
| memory_k1__synthetic | phone | 12 | 113 | 36 | 0.534 | 0.887 | 120.833 | 0.754 |
| memory_k1__synthetic | source:mvtec | 4 | 60 | 12 | 0.450 | 0.906 | 16.667 | 0.746 |
| memory_k1__synthetic | source:raw_fabrid | 2 | 60 | 6 | 0.500 | 0.906 | 0.000 | 0.734 |
| memory_k1__synthetic | source:wfdd | 8 | 58 | 24 | 0.698 | 0.931 | 72.917 | 0.832 |

Reference: fault-wfdd-v1 (served) on the WFDD original test split, 444 photos: macro F1 0.871 (pooled over photos, fixed threshold; v2 numbers use the rebuilt split and per-fabric calibration, so compare with the WFDD-only baseline below when it ran).

## Exported model

`model/fault-texpilot-v2` (596 MB), default threshold 0.4175 (0.5 % false alarms on 1012 calibration tiles of 347 good photos, tiled as the scanner does), unfamiliar-fabric gate 0.2543, memory banks none, validation passed.

## Skipped

- source factory: not found under /tmp/texpilot-raw; upload texpilot-factory
- source fabric_stain: not found under /tmp/texpilot-raw; attach Kaggle dataset priemshpathirana/fabric-stain-dataset
- source fabrid: not found under /tmp/texpilot-raw
- source fabricspot: not found under /tmp/texpilot-raw
- source dme: not found under /tmp/texpilot-raw
- source mendeley_663j: not found under /tmp/texpilot-raw; attach Kaggle dataset nexuswho/fabric-defects-dataset
- memory banks: no factory photos attached (texpilot-factory)
- baseline: BASELINE=off; the 0.871 reference is reported instead

## Stages

| Stage | Status | Minutes |
|---|---|---:|
| setup | ok | 0.26 |
| build | ok | 12.93 |
| train | ok | 4.29 |
| evaluate | ok | 10.8 |
| export | ok | 0.84 |
| export_memory | ok | 0.0 |
| evaluate_memory | ok | 11.39 |
| baseline_wfdd_only | ok | 0.0 |
