# Fault model v2 retrain: 20261228-001647-full

Kernel `anastabba/texpilot-retrain-v2`, mode **full**, branch `main`, commit `fab5e7a4007b191eccb5c117dfc07777fffc7e1f`. Started 2026-12-28T00:16:47+00:00, 107.4 min. GPU: Tesla T4.

Note: daily retrain (Anas, 20 Dec: train every day; 15-20k fault photos). Week to 26 Dec: 1.5 GPU h a day, the rest of the 30 h to the fabric model (13.3 of 30 GPU h left until Sat 02 Jan 00:00 UTC; budget 1.5 h)

## Dataset

210 fabrics from 16 sources (aitex, annotated_textile_fabric, bdfd9, biodegradable_fabrics, cottonfabricimagebd, dme, fabric_stain, fabricspot, fabrid, itd, mendeley_663j, msminhas_fabricdefect, mvtec, raw_fabrid, textileclass7, wfdd). Train 32386, calib 5402, test good 11086, real defects 13318, synthetic defects 7920. Built in 54.0 min. Full counts: stats.json and DATASET_CARD.md.
Images not kept as output: 12.2 GB is over the output limit; manifest kept.

## Training: fault-texpilot-v2

11816 of 30781 good photos (24000 tiles, 196 fabrics), 2000 iterations, 25.9 min, GPU peak 0.55 GiB.

Reference: fault-wfdd-v1 (served) on the WFDD original test split, 444 photos: macro F1 0.871 (pooled over photos, fixed threshold; v2 numbers use the rebuilt split and per-fabric calibration, so compare with the WFDD-only baseline below when it ran).

## Exported model

`model/fault-texpilot-v2` (620 MB), default threshold 0.1718 (0.5 % false alarms on 19880 calibration tiles of 5219 good photos, tiled as the scanner does), unfamiliar-fabric gate 0.1469, memory banks none, validation passed.

## Skipped

- source factory: not found under /tmp/texpilot-raw; upload texpilot-factory
- full training length: 2000 of 10000 iterations fit 3 min on 2 GPU(s)
- dinomaly_v2__real: needs ~46 min, -0 min allowed
- dinomaly_v2__held_out_real: needs ~43 min, -0 min allowed
- dinomaly_v2__synthetic: needs ~99 min, -0 min allowed
- dinomaly_v2 served view: ~56 min, -37 min allowed
- reference__real: needs ~46 min, 0 min allowed
- reference__held_out_real: needs ~43 min, 0 min allowed
- served_v2: needs ~0 min, -17 min left
- memory banks: no factory photos attached (texpilot-factory)
- memory_k1: needs ~424 min, too little time left
- memory_k4: needs ~424 min, too little time left
- memory_k16: needs ~424 min, too little time left
- baseline: needs ~118 min, -17 min left; BASELINE=on forces it

## Stages

| Stage | Status | Minutes |
|---|---|---:|
| setup | ok | 0.44 |
| build | ok | 64.27 |
| train | ok | 25.97 |
| evaluate | ok | 16.56 |
| export | ok | 0.02 |
| served_reference | ok | 0.01 |
| export_memory | ok | 0.0 |
| evaluate_memory | ok | 0.0 |
| baseline_wfdd_only | ok | 0.0 |
