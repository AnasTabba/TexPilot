# Fabric-type retrain on Pakistani shop photos (20261216-171343-train-full)

32109 photos, 41329 weave crops, 15 classes, encoder `vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`. Test = products never seen in training.

| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |
|---|---:|---:|---:|---:|---:|
| Installed local_fabric (17 classes) | 895 | 0.258 | 32.3% | 6.9% | 27.4% |
| New PK head | 895 | **0.567** | **61.8%** | 15.1% | 89.6% |

Product = average over the product's test crops. Crop-level: new 0.462 macro F1, 51.9% top-1; installed 0.212, 28.4%.

On test products whose fabric the installed head knows (cambric, chiffon, jacquard, karandi, khaddar, lawn, linen, silk, slub, velvet): installed 0.421 macro F1 / 43.5%, new 0.612 / 62.7%.

For reference, the installed head scored 0.625 macro F1 on its own (older) shop test split; that number is not on these photos.

| Class | New head F1 | Installed F1 |
|---|---:|---:|
| cambric | 0.507 | 0.198 |
| chiffon | 0.485 | 0.435 |
| cotton | 0.721 | 0.000 |
| dobby | 0.242 | 0.000 |
| jacquard | 0.623 | 0.552 |
| karandi | 0.561 | 0.266 |
| khaddar | 0.671 | 0.490 |
| lawn | 0.715 | 0.479 |
| linen | 0.417 | 0.132 |
| net | 0.556 | 0.000 |
| silk | 0.538 | 0.455 |
| slub | 0.500 | 0.057 |
| velvet | 0.812 | 0.812 |
| viscose | 0.419 | 0.000 |
| wash_and_wear | 0.742 | 0.000 |

Dropped (too few products): {'fleece': 32, 'denim': 46, 'georgette': 14, 'jersey': 38, 'wool': 44, 'satin': 35, 'organza': 53, 'dhanak': 1, 'crepe': 26, 'boski': 12, 'marina': 11}.
Run time 58.4 min (28.0 min finding crops).
