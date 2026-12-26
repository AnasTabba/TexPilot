# Fault model v2 retrain: 20261226-003442-full

Kernel `anastabba/texpilot-retrain-v2`, mode **full**, branch `main`, commit `22c2f6d489b324b6a3da9c94239b9759990ef154`. Started 2026-12-26T00:34:42+00:00, 100.3 min. GPU: Tesla T4.

Note: daily retrain (Anas, 20 Dec: train every day; 15-20k fault photos). Week to 26 Dec: 1.5 GPU h a day, the rest of the 30 h to the fabric model (30.0 of 30 GPU h left until Sat 02 Jan 00:00 UTC; budget 1.5 h)

## Dataset

180 fabrics from 13 sources (aitex, annotated_textile_fabric, bdfd9, biodegradable_fabrics, dme, fabric_stain, itd, mendeley_663j, msminhas_fabricdefect, mvtec, raw_fabrid, textileclass7, wfdd). Train 29886, calib 4746, test good 10144, real defects 6726, synthetic defects 6720. Built in 43.1 min. Full counts: stats.json and DATASET_CARD.md.
Images not kept as output: packed into texpilot-fabric-v1.tar (9.2 GB).

## Training: fault-texpilot-v2

12526 of 29886 good photos (24000 tiles, 168 fabrics), 2000 iterations, 25.4 min, GPU peak 0.55 GiB.

Reference: fault-wfdd-v1 (served) on the WFDD original test split, 444 photos: macro F1 0.871 (pooled over photos, fixed threshold; v2 numbers use the rebuilt split and per-fabric calibration, so compare with the WFDD-only baseline below when it ran).

## Exported model

`model/fault-texpilot-v2` (615 MB), default threshold 0.1660 (0.5 % false alarms on 17061 calibration tiles of 4746 good photos, tiled as the scanner does), unfamiliar-fabric gate 0.1376, memory banks none, validation passed.

## Skipped

- source factory: not found under /tmp/texpilot-raw; upload texpilot-factory
- source fabrid: download failed: sha256 mismatch for https://data.mendeley.com/public-files/datasets/vncdwps24r/files/3d2dee27-fbe3-418c-b862-4f9a96eb1de9/file_downloaded: expected e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855, got c298ba77a4ce144e4706cbbc505f004212c89f5fd84b059e5d8a4e1e60ae50cf (395 bytes, other)
- source fabricspot: download failed: sha256 mismatch for https://data.mendeley.com/public-files/datasets/6574nhzm8x/files/4a9becfc-a48c-4c52-9d7e-a4bdded0d597/file_downloaded: expected 6e4e50c9e351751501cd49e451c9356fc72f2c7168bbc82f021c263e38290865, got 82bab5bbc6bb563033169974a33a019a8b0c223438ca6bf8dd5737c1ec269c2a (395 bytes, other)
- source cottonfabricimagebd: download failed: sha256 mismatch for https://data.mendeley.com/public-files/datasets/3vc56ddjhw/files/9fdfb2cd-2d55-4ce5-a4c2-304b35dabbb8/file_downloaded: expected 5ef6409e2c983cb1169f2d6755c15b6ffd83d73e1617b6acc9700a9238f98775, got 18e77908debe9baad4c0af973fdd8ff2ae18198941959d662c4f9ef6411808d8 (395 bytes, other)
- full training length: 2000 of 10000 iterations fit 5 min on 2 GPU(s)
- dinomaly_v2__real: needs ~34 min, -0 min allowed
- dinomaly_v2__held_out_real: needs ~19 min, -0 min allowed
- dinomaly_v2__synthetic: needs ~83 min, -0 min allowed
- dinomaly_v2 served view: ~53 min, -29 min allowed
- reference__real: needs ~34 min, 0 min allowed
- reference__held_out_real: needs ~19 min, 0 min allowed
- served_v2: needs ~0 min, -9 min left
- memory banks: no factory photos attached (texpilot-factory)
- memory_k1: needs ~293 min, too little time left
- memory_k4: needs ~293 min, too little time left
- memory_k16: needs ~293 min, too little time left
- baseline: needs ~118 min, -9 min left; BASELINE=on forces it

## Stages

| Stage | Status | Minutes |
|---|---|---:|
| setup | ok | 0.3 |
| build | ok | 59.67 |
| train | ok | 25.49 |
| evaluate | ok | 13.22 |
| export | ok | 0.02 |
| served_reference | ok | 0.0 |
| export_memory | ok | 0.0 |
| evaluate_memory | ok | 0.0 |
| baseline_wfdd_only | ok | 0.0 |
