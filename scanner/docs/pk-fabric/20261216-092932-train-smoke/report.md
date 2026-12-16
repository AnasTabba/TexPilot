# Fabric-type retrain on Pakistani shop photos (20261216-092932-train-smoke)

211 photos, 193 weave crops, 5 classes, encoder `vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`. Test = products never seen in training.

| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |
|---|---:|---:|---:|---:|---:|
| Installed local_fabric (17 classes) | 7 | 0.556 | 71.4% | 0.0% | 0.0% |
| New PK head | 7 | **0.296** | **57.1%** | 0.0% | 0.0% |

Product = average over the product's test crops. Crop-level: new 0.374 macro F1, 63.3% top-1; installed 0.452, 55.1%.

On test products whose fabric the installed head knows (jacquard, khaddar, lawn, silk): installed 0.556 macro F1 / 71.4%, new 0.296 / 57.1%.

For reference, the installed head scored 0.625 macro F1 on its own (older) shop test split; that number is not on these photos.

| Class | New head F1 | Installed F1 |
|---|---:|---:|
| cotton | 0.000 | 0.000 |
| jacquard | 0.000 | 0.667 |
| khaddar | 0.889 | 1.000 |
| lawn | 0.000 | 0.000 |
| silk | 0.000 | 0.000 |

Dropped (too few products): {'wash_and_wear': 2, 'fleece': 1, 'karandi': 2, 'linen': 1, 'crepe': 1, 'chiffon': 1, 'cambric': 1}.
Run time 2.3 min (0.9 min finding crops).
