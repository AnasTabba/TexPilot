# Served fabric-type head check (20261229-021828-train-full)

Head `local_fabric_pk` digest `6dcd5eae`, 24 types, read as scans read it, on test products never seen in training. Answer sets: split conformal, cut-off fitted on half the products, measured on the other half.

| View | Photos | Products | Type top-1 (photo / product) | Family top-1 (photo / product) | Set coverage (target 90%) | Mean set size | Single type | Cut-off |
|---|---:|---:|---|---|---:|---:|---:|---:|
| whole | 6000 | 2165 | 29.7% / 30.1% | 47.0% / 48.7% | 88.6% | 9.03 | 4.1% | 0.9973 |
| crops4 | 5998 | 2164 | 29.6% / 35.5% | 43.1% / 49.3% | 88.6% | 9.79 | 1.3% | 0.9883 |
| crops2 | 5998 | 2164 | 25.8% / 32.0% | 38.1% / 45.7% | 89.1% | 11.44 | 1.3% | 0.9961 |

Smaller sets (four close-ups): target coverage, measured coverage, mean size, share of photos with a set of at most 3, and how often those short sets are right.

| Target | Sets of | Cut-off | Coverage | Mean size | Short share | Short right | Single share | Single right |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 90% | type | 0.9883 | 88.6% | 9.79 | 5.1% | 87.2% | 1.3% | 84.6% |
| 90% | family | 0.9586 | 88.4% | 4.76 | 22.1% | 84.4% | 3.6% | 81.0% |
| 80% | type | 0.9700 | 77.0% | 6.61 | 11.0% | 78.8% | 2.4% | 84.1% |
| 80% | family | 0.9116 | 78.4% | 3.26 | 57.7% | 76.5% | 7.7% | 77.2% |
| 70% | type | 0.9493 | 67.8% | 4.89 | 21.0% | 71.0% | 2.8% | 75.9% |
| 70% | family | 0.8565 | 66.1% | 2.27 | 94.4% | 65.3% | 17.9% | 66.9% |
| 50% | type | 0.8751 | 47.7% | 2.36 | 91.6% | 46.2% | 15.8% | 46.3% |
| 50% | family | 0.7479 | 49.1% | 1.27 | 100.0% | 49.1% | 73.5% | 43.4% |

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
