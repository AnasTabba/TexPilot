# Fault model v2 retrain: 20261227-005835-full

Kernel `anastabba/texpilot-retrain-v2`, mode **full**, branch `main`, commit `b11865f4b876cecbc64b8aed1cc689310ddaa56d`. Started 2026-12-27T00:58:35+00:00, 112.0 min. GPU: Tesla T4.

Note: daily retrain (Anas, 20 Dec: train every day; 15-20k fault photos). Week to 26 Dec: 1.5 GPU h a day, the rest of the 30 h to the fabric model (24.9 of 30 GPU h left until Sat 02 Jan 00:00 UTC; budget 1.5 h)

## Dataset

184 fabrics from 15 sources (aitex, annotated_textile_fabric, bdfd9, biodegradable_fabrics, dme, fabric_stain, fabricspot, fabrid, itd, mendeley_663j, msminhas_fabricdefect, mvtec, raw_fabrid, textileclass7, wfdd). Train 31526, calib 4963, test good 10682, real defects 13318, synthetic defects 6880. Built in 52.5 min. Full counts: stats.json and DATASET_CARD.md.
Images not kept as output: packed into texpilot-fabric-v1.tar (11.4 GB).

## Training: fault-texpilot-v2

12498 of 29921 good photos (24000 tiles, 170 fabrics), 2000 iterations, 23.9 min, GPU peak 0.55 GiB.

Reference: fault-wfdd-v1 (served) on the WFDD original test split, 444 photos: macro F1 0.871 (pooled over photos, fixed threshold; v2 numbers use the rebuilt split and per-fabric calibration, so compare with the WFDD-only baseline below when it ran).

## Exported model

`model/fault-texpilot-v2` (619 MB), default threshold 0.1664 (0.5 % false alarms on 17250 calibration tiles of 4780 good photos, tiled as the scanner does), unfamiliar-fabric gate 0.1435, memory banks none, validation passed.

## Skipped

- source factory: not found under /tmp/texpilot-raw; upload texpilot-factory
- source cottonfabricimagebd: download failed: sha256 mismatch for https://data.mendeley.com/public-files/datasets/3vc56ddjhw/files/4f1a062b-3215-45eb-b1e4-64a50a15fca8/file_downloaded: expected cefba39cec6e3322a4210d0e9a6a4a62073905e890f3734f3166bf50c91e4236, got 6f242ac58406e1342b30d9b02b98ac89566c11543735e3c6d11f131cbbf2f3d0 (395 bytes, other)
- full training length: 2000 of 10000 iterations fit -1 min on 2 GPU(s)
- dinomaly_v2__real: needs ~46 min, -0 min allowed
- dinomaly_v2__held_out_real: needs ~43 min, -0 min allowed
- dinomaly_v2__synthetic: needs ~84 min, -0 min allowed
- dinomaly_v2 served view: ~55 min, -40 min allowed
- reference__real: needs ~46 min, 0 min allowed
- reference__held_out_real: needs ~43 min, 0 min allowed
- served_v2: needs ~0 min, -20 min left
- memory banks: no factory photos attached (texpilot-factory)
- memory_k1: needs ~386 min, too little time left
- memory_k4: needs ~386 min, too little time left
- memory_k16: needs ~386 min, too little time left
- baseline: needs ~118 min, -20 min left; BASELINE=on forces it

## Stages

| Stage | Status | Minutes |
|---|---|---:|
| setup | ok | 0.29 |
| build | ok | 72.23 |
| train | ok | 24.03 |
| evaluate | ok | 13.26 |
| export | ok | 0.02 |
| served_reference | ok | 0.01 |
| export_memory | ok | 0.0 |
| evaluate_memory | ok | 0.0 |
| baseline_wfdd_only | ok | 0.0 |
