# Served fabric-type head check (20261228-234246-train-full)

Head `local_fabric_pk` digest `6dcd5eae`, 24 types, read as scans read it, on test products never seen in training. Answer sets: split conformal, cut-off fitted on half the products, measured on the other half.

| View | Photos | Products | Type top-1 (photo / product) | Family top-1 (photo / product) | Set coverage (target 90%) | Mean set size | Single type | Cut-off |
|---|---:|---:|---|---|---:|---:|---:|---:|
| whole | 6000 | 2165 | 29.7% / 30.1% | 47.0% / 48.7% | 88.6% | 9.03 | 4.1% | 0.9973 |
| crops4 | 5998 | 2164 | 29.6% / 35.5% | 43.1% / 49.3% | 88.6% | 9.79 | 1.3% | 0.9883 |
| crops2 | 5998 | 2164 | 25.8% / 32.0% | 38.1% / 45.7% | 89.1% | 11.44 | 1.3% | 0.9961 |

Per-type coverage of the sets (four close-ups):

| Type | Photos | Coverage |
|---|---:|---:|
| cambric | 287 | 87.8% |
| chiffon | 69 | 95.7% |
| cotton | 515 | 84.9% |
| crepe | 6 | 83.3% |
| denim | 39 | 89.7% |
| dobby | 123 | 94.3% |
| fleece | 10 | 100.0% |
| georgette | 8 | 87.5% |
| jacquard | 133 | 88.0% |
| jersey | 43 | 90.7% |
| karandi | 63 | 84.1% |
| khaddar | 385 | 84.7% |
| lawn | 696 | 90.9% |
| linen | 72 | 81.9% |
| marina | 4 | 50.0% |
| net | 24 | 95.8% |
| organza | 57 | 89.5% |
| satin | 37 | 78.4% |
| silk | 105 | 95.2% |
| slub | 31 | 90.3% |
| velvet | 50 | 92.0% |
| viscose | 114 | 93.9% |
| wash_and_wear | 15 | 93.3% |
| wool | 29 | 96.6% |

Calibration for fabric_sets.CALIBRATION: `{"6dcd5eae": {"whole": 0.9973015785217285, "crops4": 0.9882678985595703, "crops2": 0.9960607290267944}}`
