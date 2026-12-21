# Fabric-type retrain on Pakistani shop photos (20261221-045357-train-full)

56961 photos, 78224 weave crops, 24 classes, encoder `vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`. Test = products never seen in training.

| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |
|---|---:|---:|---:|---:|---:|
| Installed local_fabric (17 classes) | 1825 | 0.205 | 27.6% | 10.4% | 51.1% |
| New PK head | 1825 | **0.562** | **58.7%** | 17.7% | 91.3% |

Product = average over the product's test crops. Crop-level: new 0.464 macro F1, 48.1% top-1; installed 0.180, 22.9%.

On test products whose fabric the installed head knows (cambric, chiffon, denim, fleece, jacquard, jersey, karandi, khaddar, lawn, linen, satin, silk, slub, velvet): installed 0.404 macro F1 / 41.2%, new 0.652 / 61.5%.

For reference, the installed head scored 0.625 macro F1 on its own (older) shop test split; that number is not on these photos.

| Class | New head F1 | Installed F1 |
|---|---:|---:|
| cambric | 0.515 | 0.146 |
| chiffon | 0.694 | 0.470 |
| cotton | 0.524 | 0.000 |
| crepe | 0.389 | 0.000 |
| denim | 0.882 | 0.800 |
| dobby | 0.536 | 0.000 |
| fleece | 0.785 | 0.510 |
| georgette | 0.353 | 0.000 |
| jacquard | 0.621 | 0.437 |
| jersey | 0.829 | 0.222 |
| karandi | 0.517 | 0.341 |
| khaddar | 0.533 | 0.299 |
| lawn | 0.503 | 0.370 |
| linen | 0.515 | 0.212 |
| marina | 0.263 | 0.000 |
| net | 0.438 | 0.000 |
| organza | 0.543 | 0.000 |
| satin | 0.376 | 0.133 |
| silk | 0.500 | 0.309 |
| slub | 0.500 | 0.078 |
| velvet | 0.695 | 0.596 |
| viscose | 0.361 | 0.000 |
| wash_and_wear | 0.833 | 0.000 |
| wool | 0.780 | 0.000 |

Fine-tuned encoder (last 6 blocks, epoch 3, 137.8 min), same test products: **0.594** macro F1, **61.6%** top-1, answers 34.5%, right when answering 89.2%. Linear head on frozen features: 0.562 / 58.7%.

| Class | Fine-tuned F1 | Linear F1 |
|---|---:|---:|
| cambric | 0.481 | 0.515 |
| chiffon | 0.685 | 0.694 |
| cotton | 0.549 | 0.524 |
| crepe | 0.375 | 0.389 |
| denim | 0.875 | 0.882 |
| dobby | 0.500 | 0.536 |
| fleece | 0.857 | 0.785 |
| georgette | 0.105 | 0.353 |
| jacquard | 0.667 | 0.621 |
| jersey | 0.853 | 0.829 |
| karandi | 0.584 | 0.517 |
| khaddar | 0.563 | 0.533 |
| lawn | 0.528 | 0.503 |
| linen | 0.582 | 0.515 |
| marina | 0.556 | 0.263 |
| net | 0.521 | 0.438 |
| organza | 0.571 | 0.543 |
| satin | 0.522 | 0.376 |
| silk | 0.530 | 0.500 |
| slub | 0.455 | 0.500 |
| velvet | 0.777 | 0.695 |
| viscose | 0.409 | 0.361 |
| wash_and_wear | 0.929 | 0.833 |
| wool | 0.787 | 0.780 |

Fine-tuned mix-ups: organza as net 15; khaddar as karandi 14; lawn as cambric 13; jacquard as dobby 12; slub as khaddar 12; chiffon as net 11.

Most common mix-ups (new head, test products):

| True fabric | Answered as | Products | Share of the true fabric |
|---|---|---:|---:|
| organza | net | 19 | 19.8% |
| khaddar | karandi | 15 | 14.9% |
| chiffon | net | 13 | 10.7% |
| net | organza | 11 | 15.1% |
| jacquard | dobby | 10 | 9.7% |
| khaddar | linen | 10 | 9.9% |
| silk | chiffon | 10 | 9.7% |
| silk | net | 10 | 9.7% |
| dobby | jacquard | 9 | 8.9% |
| cambric | lawn | 8 | 8.2% |

Dropped (too few products): {'boski': 25, 'cottel': 6, 'dhanak': 2}.
Run time 259.7 min (70.3 min finding crops).
