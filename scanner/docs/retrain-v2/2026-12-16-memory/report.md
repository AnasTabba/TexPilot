# Fault model v2 retrain: 20261216-222441-memory

Kernel `anastabba/texpilot-retrain-v2-memory`, mode **memory**, branch `claude/fault-overnight`, commit `6ecd28d843b24d562c7873023bcf3e649af6de57`. Started 2026-12-16T22:24:41+00:00, 63.6 min. GPU: Tesla T4.

Note: overnight (try 2): FabricMemory k=1,4,16 on FabriD (held out), AITEX and FabricSpot, no training

## Dataset

9 fabrics from 3 sources (aitex, fabricspot, fabrid). Train 620, calib 203, test good 351, real defects 1410, synthetic defects 0. Built in 3.3 min. Full counts: stats.json and DATASET_CARD.md.
Images not kept as output: packed into texpilot-fabric-v1.tar (0.6 GB).

## Results

Threshold per fabric at 0.5 % false alarms on held-out good photos (bench.py). Defect F1, AUROC and false alarms are means over fabrics; two-class macro F1 is pooled over photos (the measure of the served model's 0.871). __real has no synthetic defects, __synthetic only synthetic ones, __real_plus_synthetic both (no AUROC: it cannot be pooled from rows). __eval_only: fabrics with no train or calib photos, which bench skips, scored with the scanner's tiling at the exported default threshold (a defect is found when the photo's largest tile score is over it). Groups: all, source:<id>, phone / not_phone, held_out.

| Evaluation | Group | Fabrics | Good | Defect | Defect F1 | AUROC | False alarms /1000 | Macro F1 (2-class) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| memory_k1__real | all | 9 | 351 | 1410 | 0.413 | 0.820 | 76.009 | 0.344 |
| memory_k1__real | source:aitex | 7 | 119 | 167 | 0.442 | 0.891 | 67.227 | 0.524 |
| memory_k1__real | not_phone | 9 | 351 | 1410 | 0.413 | 0.820 | 76.009 | 0.344 |
| memory_k1__real | source:fabricspot | 1 | 11 | 500 | 0.623 | 0.711 | 181.818 | 0.342 |
| memory_k1__real | source:fabrid | 1 | 221 | 743 | 0.003 | 0.436 | 31.674 | 0.183 |
| memory_k1__real | held_out | 1 | 221 | 743 | 0.003 | 0.436 | 31.674 | 0.183 |
| memory_k4__real | all | 9 | 351 | 1410 | 0.560 | 0.864 | 79.483 | 0.348 |
| memory_k4__real | source:aitex | 7 | 119 | 167 | 0.652 | 0.923 | 84.034 | 0.814 |
| memory_k4__real | not_phone | 9 | 351 | 1410 | 0.560 | 0.864 | 79.483 | 0.348 |
| memory_k4__real | source:fabricspot | 1 | 11 | 500 | 0.468 | 0.709 | 90.909 | 0.261 |
| memory_k4__real | source:fabrid | 1 | 221 | 743 | 0.011 | 0.607 | 36.199 | 0.187 |
| memory_k4__real | held_out | 1 | 221 | 743 | 0.011 | 0.607 | 36.199 | 0.187 |
| memory_k16__real | all | 9 | 351 | 1410 | 0.518 | 0.883 | 68.924 | 0.308 |
| memory_k16__real | source:aitex | 7 | 119 | 167 | 0.604 | 0.939 | 75.630 | 0.618 |
| memory_k16__real | not_phone | 9 | 351 | 1410 | 0.518 | 0.883 | 68.924 | 0.308 |
| memory_k16__real | source:fabricspot | 1 | 11 | 500 | 0.434 | 0.794 | 90.909 | 0.243 |
| memory_k16__real | source:fabrid | 1 | 221 | 743 | 0.000 | 0.579 | 0.000 | 0.186 |
| memory_k16__real | held_out | 1 | 221 | 743 | 0.000 | 0.579 | 0.000 | 0.186 |

Reference: fault-wfdd-v1 (served) on the WFDD original test split, 444 photos: macro F1 0.871 (pooled over photos, fixed threshold; v2 numbers use the rebuilt split and per-fabric calibration, so compare with the WFDD-only baseline below when it ran).

## Stages

| Stage | Status | Minutes |
|---|---|---:|
| setup | ok | 0.43 |
| build | ok | 25.81 |
| evaluate_memory | ok | 37.33 |
