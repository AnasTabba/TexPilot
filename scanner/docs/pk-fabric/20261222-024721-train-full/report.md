# Fabric-type retrain on Pakistani shop photos (20261222-024721-train-full)

57041 photos, 79189 weave crops, 24 classes, encoder `vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`. Test = products never seen in training.

| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |
|---|---:|---:|---:|---:|---:|
| Installed local_fabric (17 classes) | 1830 | 0.208 | 27.7% | 10.4% | 51.1% |
| New PK head | 1830 | **0.573** | **59.5%** | 18.0% | 92.1% |

Product = average over the product's test crops. Crop-level: new 0.471 macro F1, 48.7% top-1; installed 0.181, 22.8%.

On test products whose fabric the installed head knows (cambric, chiffon, denim, fleece, jacquard, jersey, karandi, khaddar, lawn, linen, satin, silk, slub, velvet): installed 0.409 macro F1 / 41.8%, new 0.659 / 61.8%.

For reference, the installed head scored 0.625 macro F1 on its own (older) shop test split; that number is not on these photos.

| Class | New head F1 | Installed F1 |
|---|---:|---:|
| cambric | 0.492 | 0.145 |
| chiffon | 0.702 | 0.478 |
| cotton | 0.657 | 0.000 |
| crepe | 0.381 | 0.000 |
| denim | 0.870 | 0.800 |
| dobby | 0.430 | 0.000 |
| fleece | 0.840 | 0.510 |
| georgette | 0.350 | 0.000 |
| jacquard | 0.585 | 0.431 |
| jersey | 0.839 | 0.224 |
| karandi | 0.544 | 0.348 |
| khaddar | 0.547 | 0.332 |
| lawn | 0.591 | 0.402 |
| linen | 0.477 | 0.210 |
| marina | 0.316 | 0.000 |
| net | 0.456 | 0.000 |
| organza | 0.531 | 0.000 |
| satin | 0.404 | 0.133 |
| silk | 0.469 | 0.290 |
| slub | 0.477 | 0.078 |
| velvet | 0.713 | 0.608 |
| viscose | 0.387 | 0.000 |
| wash_and_wear | 0.895 | 0.000 |
| wool | 0.806 | 0.000 |

Most common mix-ups (new head, test products):

| True fabric | Answered as | Products | Share of the true fabric |
|---|---|---:|---:|
| organza | net | 17 | 17.7% |
| jacquard | dobby | 15 | 14.0% |
| chiffon | net | 11 | 9.0% |
| dobby | jacquard | 11 | 10.9% |
| khaddar | linen | 11 | 11.2% |
| linen | satin | 10 | 10.2% |
| net | organza | 10 | 13.7% |
| organza | chiffon | 10 | 10.4% |
| cambric | khaddar | 9 | 9.1% |
| khaddar | karandi | 9 | 9.2% |

Dropped (too few products): {'boski': 25, 'cottel': 6, 'dhanak': 2}.
Run time 182.9 min (83.6 min finding crops).
