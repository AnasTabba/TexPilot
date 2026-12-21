# Fault model v2 retrain: 20261220-234835-full

Kernel `anastabba/texpilot-retrain-v2`, mode **full**, branch `main`, commit `664b9af9f794ed5070b888f18285dda396a38171`. Started 2026-12-20T23:48:35+00:00, 465.1 min. GPU: Tesla T4.

Note: daily retrain (Anas, 20 Dec: train every day, use the weekly GPU hours; 15-20k fault photos) (30.0 of 24 GPU h left until Sat 26 Dec 00:00 UTC; budget 3.33 h)

## Headline

Defect F1 and AUROC are means over fabrics at each fabric's calibrated threshold (bench.py); clean photos go through the scanner's own tiling: a false alarm is a clean photo scored over the exported default threshold, and 'check by eye' is a photo whose map median is over the unfamiliar-fabric gate, where the scanner gives up on the trained threshold (the served v1 did that for 121 of 125 real uploads).

| Model | Defects scored | Defect F1 | Macro F1 (2-class) | AUROC | Clean photos | False alarms (default thr.) | Check by eye |
|---|---|---:|---:|---:|---|---:|---:|
| v2 | real, all trained fabrics | 0.614 | 0.760 | 0.913 | all fabrics (5252) | 2.7 % | 0.0 % |
| v2 | real, WFDD | 0.557 | 0.748 | 0.879 | WFDD (400) | 2.2 % | 0.0 % |
| v1 served (reference) | WFDD original test split, 444 photos | - | 0.871 | - | real phone uploads (125) | - | 96.8 % |

## Dataset

206 fabrics from 14 sources (aitex, annotated_textile_fabric, bdfd9, biodegradable_fabrics, cottonfabricimagebd, dme, fabric_stain, itd, mendeley_663j, msminhas_fabricdefect, mvtec, raw_fabrid, textileclass7, wfdd). Train 30746, calib 5185, test good 10548, real defects 6726, synthetic defects 7760. Built in 46.2 min. Full counts: stats.json and DATASET_CARD.md.
Images not kept as output: packed into texpilot-fabric-v1.tar (10.2 GB).

## Training: fault-texpilot-v2

2898 of 30746 good photos (24000 tiles, 194 fabrics), 10000 iterations, 227.6 min, GPU peak 7.37 GiB.

## Results

Threshold per fabric at 0.5 % false alarms on held-out good photos (bench.py). Defect F1, AUROC and false alarms are means over fabrics; two-class macro F1 is pooled over photos (the measure of the served model's 0.871). __real has no synthetic defects, __synthetic only synthetic ones, __real_plus_synthetic both (no AUROC: it cannot be pooled from rows). __eval_only: fabrics with no train or calib photos, which bench skips, scored with the scanner's tiling at the exported default threshold (a defect is found when the photo's largest tile score is over it). Groups: all, source:<id>, phone / not_phone, held_out.

| Evaluation | Group | Fabrics | Good | Defect | Defect F1 | AUROC | False alarms /1000 | Macro F1 (2-class) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| dinomaly_v2__real | all | 52 | 6540 | 3692 | 0.614 | 0.913 | 47.160 | 0.760 |
| dinomaly_v2__real | source:aitex | 14 | 1218 | 334 | 0.289 | 0.871 | 31.805 | 0.565 |
| dinomaly_v2__real | not_phone | 26 | 3270 | 1846 | 0.636 | 0.945 | 34.686 | 0.780 |
| dinomaly_v2__real | phone | 26 | 3270 | 1846 | 0.591 | 0.882 | 59.633 | 0.741 |
| dinomaly_v2__real | source:dme | 2 | 10 | 160 | 0.876 | 0.814 | 400.000 | 0.563 |
| dinomaly_v2__real | source:fabric_stain | 2 | 40 | 794 | 0.398 | 0.790 | 25.000 | 0.263 |
| dinomaly_v2__real | source:itd | 20 | 2438 | 1248 | 0.818 | 0.976 | 21.330 | 0.878 |
| dinomaly_v2__real | source:mvtec | 4 | 350 | 292 | 0.871 | 0.956 | 88.364 | 0.885 |
| dinomaly_v2__real | source:raw_fabrid | 2 | 304 | 404 | 0.506 | 0.860 | 39.474 | 0.593 |
| dinomaly_v2__real | source:wfdd | 8 | 2180 | 460 | 0.557 | 0.879 | 37.252 | 0.748 |
| dinomaly_v2__real__photo_calibrated | all | 52 | 6540 | 3692 | 0.593 | 0.913 | 42.316 | 0.742 |
| dinomaly_v2__real__photo_calibrated | source:aitex | 14 | 1218 | 334 | 0.288 | 0.871 | 32.590 | 0.566 |
| dinomaly_v2__real__photo_calibrated | not_phone | 26 | 3270 | 1846 | 0.602 | 0.945 | 30.518 | 0.746 |
| dinomaly_v2__real__photo_calibrated | phone | 26 | 3270 | 1846 | 0.583 | 0.882 | 54.114 | 0.738 |
| dinomaly_v2__real__photo_calibrated | source:dme | 2 | 10 | 160 | 0.865 | 0.814 | 400.000 | 0.550 |
| dinomaly_v2__real__photo_calibrated | source:fabric_stain | 2 | 40 | 794 | 0.272 | 0.790 | 0.000 | 0.189 |
| dinomaly_v2__real__photo_calibrated | source:itd | 20 | 2438 | 1248 | 0.832 | 0.976 | 22.875 | 0.886 |
| dinomaly_v2__real__photo_calibrated | source:mvtec | 4 | 350 | 292 | 0.825 | 0.956 | 65.447 | 0.856 |
| dinomaly_v2__real__photo_calibrated | source:raw_fabrid | 2 | 304 | 404 | 0.439 | 0.860 | 29.605 | 0.552 |
| dinomaly_v2__real__photo_calibrated | source:wfdd | 8 | 2180 | 460 | 0.463 | 0.879 | 20.710 | 0.708 |
| dinomaly_v2__real__top1pct | all | 52 | 6540 | 3692 | 0.583 | 0.916 | 36.833 | 0.743 |
| dinomaly_v2__real__top1pct | source:aitex | 14 | 1218 | 334 | 0.237 | 0.872 | 30.417 | 0.552 |
| dinomaly_v2__real__top1pct | not_phone | 26 | 3270 | 1846 | 0.609 | 0.949 | 20.085 | 0.766 |
| dinomaly_v2__real__top1pct | phone | 26 | 3270 | 1846 | 0.558 | 0.883 | 53.580 | 0.719 |
| dinomaly_v2__real__top1pct | source:dme | 2 | 10 | 160 | 0.891 | 0.812 | 400.000 | 0.587 |
| dinomaly_v2__real__top1pct | source:fabric_stain | 2 | 40 | 794 | 0.312 | 0.803 | 0.000 | 0.217 |
| dinomaly_v2__real__top1pct | source:itd | 20 | 2438 | 1248 | 0.836 | 0.979 | 16.193 | 0.890 |
| dinomaly_v2__real__top1pct | source:mvtec | 4 | 350 | 292 | 0.883 | 0.975 | 44.002 | 0.897 |
| dinomaly_v2__real__top1pct | source:raw_fabrid | 2 | 304 | 404 | 0.233 | 0.823 | 19.737 | 0.429 |
| dinomaly_v2__real__top1pct | source:wfdd | 8 | 2180 | 460 | 0.486 | 0.887 | 18.765 | 0.713 |
| dinomaly_v2__synthetic | all | 194 | 10544 | 7760 | 0.642 | 0.852 | 89.151 | 0.757 |
| dinomaly_v2__synthetic | source:aitex | 14 | 1218 | 560 | 0.464 | 0.919 | 31.805 | 0.688 |
| dinomaly_v2__synthetic | not_phone | 97 | 5272 | 3880 | 0.725 | 0.896 | 81.762 | 0.813 |
| dinomaly_v2__synthetic | phone | 97 | 5272 | 3880 | 0.558 | 0.808 | 96.539 | 0.698 |
| dinomaly_v2__synthetic | source:annotated_textile_fabric | 88 | 1056 | 3520 | 0.677 | 0.835 | 114.583 | 0.617 |
| dinomaly_v2__synthetic | source:biodegradable_fabrics | 12 | 538 | 480 | 0.624 | 0.827 | 89.394 | 0.717 |
| dinomaly_v2__synthetic | source:cottonfabricimagebd | 26 | 404 | 1040 | 0.739 | 0.886 | 112.913 | 0.708 |
| dinomaly_v2__synthetic | source:dme | 2 | 10 | 80 | 0.943 | 0.848 | 400.000 | 0.757 |
| dinomaly_v2__synthetic | source:fabric_stain | 2 | 40 | 80 | 0.501 | 0.859 | 25.000 | 0.564 |
| dinomaly_v2__synthetic | source:itd | 20 | 2438 | 800 | 0.781 | 0.948 | 21.330 | 0.865 |
| dinomaly_v2__synthetic | source:mendeley_663j | 2 | 614 | 80 | 0.548 | 0.898 | 37.459 | 0.749 |
| dinomaly_v2__synthetic | source:mvtec | 4 | 350 | 160 | 0.806 | 0.949 | 88.364 | 0.866 |
| dinomaly_v2__synthetic | source:raw_fabrid | 2 | 304 | 80 | 0.562 | 0.897 | 39.474 | 0.738 |
| dinomaly_v2__synthetic | source:textileclass7 | 14 | 1392 | 560 | 0.161 | 0.646 | 48.301 | 0.505 |
| dinomaly_v2__synthetic | source:wfdd | 8 | 2180 | 320 | 0.693 | 0.901 | 37.252 | 0.829 |
| dinomaly_v2__synthetic__photo_calibrated | all | 194 | 10544 | 7760 | 0.609 | 0.852 | 67.458 | 0.738 |
| dinomaly_v2__synthetic__photo_calibrated | source:aitex | 14 | 1218 | 560 | 0.484 | 0.919 | 32.590 | 0.698 |
| dinomaly_v2__synthetic__photo_calibrated | not_phone | 97 | 5272 | 3880 | 0.690 | 0.896 | 57.332 | 0.790 |
| dinomaly_v2__synthetic__photo_calibrated | phone | 97 | 5272 | 3880 | 0.528 | 0.808 | 77.584 | 0.682 |
| dinomaly_v2__synthetic__photo_calibrated | source:annotated_textile_fabric | 88 | 1056 | 3520 | 0.626 | 0.835 | 86.174 | 0.584 |
| dinomaly_v2__synthetic__photo_calibrated | source:biodegradable_fabrics | 12 | 538 | 480 | 0.586 | 0.827 | 59.428 | 0.701 |
| dinomaly_v2__synthetic__photo_calibrated | source:cottonfabricimagebd | 26 | 404 | 1040 | 0.692 | 0.886 | 70.302 | 0.678 |
| dinomaly_v2__synthetic__photo_calibrated | source:dme | 2 | 10 | 80 | 0.943 | 0.848 | 400.000 | 0.757 |
| dinomaly_v2__synthetic__photo_calibrated | source:fabric_stain | 2 | 40 | 80 | 0.390 | 0.859 | 0.000 | 0.486 |
| dinomaly_v2__synthetic__photo_calibrated | source:itd | 20 | 2438 | 800 | 0.785 | 0.948 | 22.875 | 0.867 |
| dinomaly_v2__synthetic__photo_calibrated | source:mendeley_663j | 2 | 614 | 80 | 0.436 | 0.898 | 27.687 | 0.690 |
| dinomaly_v2__synthetic__photo_calibrated | source:mvtec | 4 | 350 | 160 | 0.803 | 0.949 | 65.447 | 0.865 |
| dinomaly_v2__synthetic__photo_calibrated | source:raw_fabrid | 2 | 304 | 80 | 0.552 | 0.897 | 29.605 | 0.734 |
| dinomaly_v2__synthetic__photo_calibrated | source:textileclass7 | 14 | 1392 | 560 | 0.163 | 0.646 | 50.481 | 0.505 |
| dinomaly_v2__synthetic__photo_calibrated | source:wfdd | 8 | 2180 | 320 | 0.685 | 0.901 | 20.710 | 0.832 |
| dinomaly_v2__synthetic__top1pct | all | 194 | 10544 | 7760 | 0.594 | 0.852 | 69.186 | 0.733 |
| dinomaly_v2__synthetic__top1pct | source:aitex | 14 | 1218 | 560 | 0.468 | 0.920 | 30.417 | 0.687 |
| dinomaly_v2__synthetic__top1pct | not_phone | 97 | 5272 | 3880 | 0.688 | 0.900 | 55.182 | 0.791 |
| dinomaly_v2__synthetic__top1pct | phone | 97 | 5272 | 3880 | 0.501 | 0.804 | 83.190 | 0.670 |
| dinomaly_v2__synthetic__top1pct | source:annotated_textile_fabric | 88 | 1056 | 3520 | 0.604 | 0.832 | 89.015 | 0.574 |
| dinomaly_v2__synthetic__top1pct | source:biodegradable_fabrics | 12 | 538 | 480 | 0.590 | 0.841 | 51.936 | 0.706 |
| dinomaly_v2__synthetic__top1pct | source:cottonfabricimagebd | 26 | 404 | 1040 | 0.665 | 0.880 | 87.451 | 0.657 |
| dinomaly_v2__synthetic__top1pct | source:dme | 2 | 10 | 80 | 0.935 | 0.812 | 400.000 | 0.741 |
| dinomaly_v2__synthetic__top1pct | source:fabric_stain | 2 | 40 | 80 | 0.335 | 0.841 | 0.000 | 0.476 |
| dinomaly_v2__synthetic__top1pct | source:itd | 20 | 2438 | 800 | 0.783 | 0.956 | 16.193 | 0.871 |
| dinomaly_v2__synthetic__top1pct | source:mendeley_663j | 2 | 614 | 80 | 0.481 | 0.892 | 34.202 | 0.713 |
| dinomaly_v2__synthetic__top1pct | source:mvtec | 4 | 350 | 160 | 0.837 | 0.947 | 44.002 | 0.884 |
| dinomaly_v2__synthetic__top1pct | source:raw_fabrid | 2 | 304 | 80 | 0.331 | 0.872 | 19.737 | 0.622 |
| dinomaly_v2__synthetic__top1pct | source:textileclass7 | 14 | 1392 | 560 | 0.172 | 0.652 | 50.578 | 0.508 |
| dinomaly_v2__synthetic__top1pct | source:wfdd | 8 | 2180 | 320 | 0.703 | 0.908 | 18.765 | 0.845 |
| dinomaly_v2__real_plus_synthetic | all | 194 | 10544 | 11452 | 0.641 | - | 89.151 | 0.728 |
| dinomaly_v2__real_plus_synthetic | source:aitex | 14 | 1218 | 894 | 0.428 | - | 31.805 | 0.609 |
| dinomaly_v2__real_plus_synthetic | not_phone | 97 | 5272 | 5726 | 0.714 | - | 81.762 | 0.774 |
| dinomaly_v2__real_plus_synthetic | phone | 97 | 5272 | 5726 | 0.568 | - | 96.539 | 0.681 |
| dinomaly_v2__real_plus_synthetic | source:annotated_textile_fabric | 88 | 1056 | 3520 | 0.677 | - | 114.583 | 0.617 |
| dinomaly_v2__real_plus_synthetic | source:biodegradable_fabrics | 12 | 538 | 480 | 0.624 | - | 89.394 | 0.717 |
| dinomaly_v2__real_plus_synthetic | source:cottonfabricimagebd | 26 | 404 | 1040 | 0.739 | - | 112.913 | 0.708 |
| dinomaly_v2__real_plus_synthetic | source:dme | 2 | 10 | 240 | 0.908 | - | 400.000 | 0.567 |
| dinomaly_v2__real_plus_synthetic | source:fabric_stain | 2 | 40 | 874 | 0.408 | - | 25.000 | 0.265 |
| dinomaly_v2__real_plus_synthetic | source:itd | 20 | 2438 | 2048 | 0.818 | - | 21.330 | 0.854 |
| dinomaly_v2__real_plus_synthetic | source:mendeley_663j | 2 | 614 | 80 | 0.548 | - | 37.459 | 0.749 |
| dinomaly_v2__real_plus_synthetic | source:mvtec | 4 | 350 | 452 | 0.881 | - | 88.364 | 0.873 |
| dinomaly_v2__real_plus_synthetic | source:raw_fabrid | 2 | 304 | 484 | 0.525 | - | 39.474 | 0.586 |
| dinomaly_v2__real_plus_synthetic | source:textileclass7 | 14 | 1392 | 560 | 0.161 | - | 48.301 | 0.505 |
| dinomaly_v2__real_plus_synthetic | source:wfdd | 8 | 2180 | 780 | 0.643 | - | 37.252 | 0.782 |
| dinomaly_v2__eval_only | all | 12 | 4 | 458 | 0.403 | 0.580 | 0.000 | 0.205 |
| dinomaly_v2__eval_only | source:bdfd9 | 2 | 4 | 100 | 0.329 | 0.580 | 0.000 | 0.212 |
| dinomaly_v2__eval_only | not_phone | 6 | 2 | 229 | 0.481 | 0.610 | 0.000 | 0.238 |
| dinomaly_v2__eval_only | phone | 6 | 2 | 229 | 0.324 | 0.550 | 0.000 | 0.169 |
| dinomaly_v2__eval_only | source:mendeley_663j | 8 | 0 | 310 | 0.483 | - | - | 0.217 |
| dinomaly_v2__eval_only | source:msminhas_fabricdefect | 2 | 0 | 48 | 0.154 | - | - | 0.077 |

## Clean fabric false alarms and 'check by eye'

Every clean test photo (test/good) scored as the scanner scores a scan (export.served_map). Columns: share over the exported default threshold; share over the fabric's own calibrated threshold, for fabrics with calib photos; share whose map median is over max_map_median, where the scanner falls back to its self-relative rule and shows 'check by eye' (served v1: 121 of 125 real uploads); share the scanner would actually call a fault. kind:hard_negative is clean, patterned or unfamiliar fabric; held_out / unseen_fabric were never trained on.

### dinomaly_v2: default threshold 0.137, gate (max_map_median) 0.122, at most 50 photos per fabric

| Group | Clean photos | False alarms, default thr. | Own-fabric thr. (photos) | Check by eye | Scanner verdict false alarms |
|---|---:|---:|---:|---:|---:|
| all | 5252 | 2.7 % | 4.9 % (5248) | **0.0 %** (0) | 2.7 % |
| kind:defect | 2554 | 0.5 % | 2.5 % (2550) | **0.0 %** (0) | 0.5 % |
| kind:hard_negative | 2698 | 4.8 % | 7.1 % (2698) | **0.0 %** (0) | 4.8 % |
| unseen_fabric | 4 | 0.0 % | - (0) | **0.0 %** (0) | 0.0 % |
| not_phone | 2626 | 3.7 % | 4.4 % (2624) | **0.0 %** (0) | 3.7 % |
| phone | 2626 | 1.8 % | 5.4 % (2624) | **0.0 %** (0) | 1.8 % |
| source:aitex | 700 | 0.1 % | 3.0 % (700) | **0.0 %** (0) | 0.1 % |
| source:annotated_textile_fabric | 1056 | 0.3 % | 9.3 % (1056) | **0.0 %** (0) | 0.3 % |
| source:bdfd9 | 4 | 0.0 % | - (0) | **0.0 %** (0) | 0.0 % |
| source:biodegradable_fabrics | 538 | 1.9 % | 5.2 % (538) | **0.0 %** (0) | 1.9 % |
| source:cottonfabricimagebd | 404 | 0.5 % | 8.4 % (404) | **0.0 %** (0) | 0.5 % |
| source:dme | 10 | 0.0 % | 60.0 % (10) | **0.0 %** (0) | 0.0 % |
| source:fabric_stain | 40 | 0.0 % | 0.0 % (40) | **0.0 %** (0) | 0.0 % |
| source:itd | 1000 | 0.0 % | 1.7 % (1000) | **0.0 %** (0) | 0.0 % |
| source:mendeley_663j | 100 | 3.0 % | 3.0 % (100) | **0.0 %** (0) | 3.0 % |
| source:mvtec | 200 | 0.5 % | 2.0 % (200) | **0.0 %** (0) | 0.5 % |
| source:raw_fabrid | 100 | 0.0 % | 2.0 % (100) | **0.0 %** (0) | 0.0 % |
| source:textileclass7 | 700 | 16.4 % | 4.6 % (700) | **0.0 %** (0) | 16.4 % |
| source:wfdd | 400 | 2.2 % | 3.0 % (400) | **0.0 %** (0) | 2.2 % |

Reference: fault-wfdd-v1 (served) on the WFDD original test split, 444 photos: macro F1 0.871 (pooled over photos, fixed threshold; v2 numbers use the rebuilt split and per-fabric calibration, so compare with the WFDD-only baseline below when it ran).

## Exported model

`model/fault-texpilot-v2` (616 MB), default threshold 0.1368 (0.5 % false alarms on 19691 calibration tiles of 5185 good photos, tiled as the scanner does), unfamiliar-fabric gate 0.1222, memory banks none, validation passed.

## Skipped

- source factory: not found under /tmp/texpilot-raw; upload texpilot-factory
- source fabrid: download failed: sha256 mismatch for https://data.mendeley.com/public-files/datasets/vncdwps24r/files/d547d14b-7c17-4d27-a509-62e335e95987/file_downloaded: expected 20af895682da6785b96edf63637c6637695403cda1026d41a170bf827ef3b3ea, got a842af2eee9abe27d0faea590760f78f3329ad2b87c87fb282c7cd81c04f2d50
- source fabricspot: download failed: sha256 mismatch for https://data.mendeley.com/public-files/datasets/6574nhzm8x/files/5d170660-239b-442b-a8cf-6006c6be0cbf/file_downloaded: expected edc9b4f7c82600106e78d1113a62614acabde6a4a20a70b8ea16fd40255fc56e, got 8e90ba6bd6123c76d9ccda88f4b130d2fc6c2efa7abcdfe8593a8f6bbf72af98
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
RuntimeError: non-finite loss nan at iteration 3155
; retrained on one GPU
- dinomaly_v2 served view (part): ~81 min; capped at 50 per fabric
- memory banks: no factory photos attached (texpilot-factory)
- memory_k1: needs ~330 min, too little time left
- memory_k4: needs ~330 min, too little time left
- memory_k16: needs ~330 min, too little time left
- baseline: needs ~123 min, -264 min left; BASELINE=on forces it

## Stages

| Stage | Status | Minutes |
|---|---|---:|
| setup | ok | 0.22 |
| build | ok | 55.06 |
| train | ok | 227.69 |
| evaluate | ok | 180.59 |
| export | ok | 0.02 |
| export_memory | ok | 0.0 |
| evaluate_memory | ok | 0.0 |
| baseline_wfdd_only | ok | 0.0 |
