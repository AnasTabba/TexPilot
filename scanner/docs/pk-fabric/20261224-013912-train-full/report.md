# Fabric-type retrain on Pakistani shop photos (20261224-013912-train-full)

57234 photos, 79321 weave crops, 24 classes, encoder `vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`. Test = products never seen in training.

| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |
|---|---:|---:|---:|---:|---:|
| Installed local_fabric (17 classes) | 1851 | 0.212 | 27.8% | 9.8% | 53.3% |
| New PK head | 1851 | **0.547** | **56.7%** | 21.2% | 87.2% |

Product = average over the product's test crops. Crop-level: new 0.454 macro F1, 46.8% top-1; installed 0.181, 22.7%.

On test products whose fabric the installed head knows (cambric, chiffon, denim, fleece, jacquard, jersey, karandi, khaddar, lawn, linen, satin, silk, slub, velvet): installed 0.415 macro F1 / 42.1%, new 0.640 / 60.0%.

For reference, the installed head scored 0.625 macro F1 on its own (older) shop test split; that number is not on these photos.

| Class | New head F1 | Installed F1 |
|---|---:|---:|
| cambric | 0.502 | 0.203 |
| chiffon | 0.697 | 0.486 |
| cotton | 0.490 | 0.000 |
| crepe | 0.359 | 0.000 |
| denim | 0.885 | 0.809 |
| dobby | 0.400 | 0.000 |
| fleece | 0.779 | 0.510 |
| georgette | 0.324 | 0.000 |
| jacquard | 0.556 | 0.407 |
| jersey | 0.807 | 0.224 |
| karandi | 0.575 | 0.352 |
| khaddar | 0.484 | 0.344 |
| lawn | 0.500 | 0.398 |
| linen | 0.470 | 0.215 |
| marina | 0.286 | 0.000 |
| net | 0.436 | 0.000 |
| organza | 0.508 | 0.000 |
| satin | 0.408 | 0.133 |
| silk | 0.453 | 0.294 |
| slub | 0.443 | 0.079 |
| velvet | 0.683 | 0.623 |
| viscose | 0.431 | 0.000 |
| wash_and_wear | 0.883 | 0.000 |
| wool | 0.773 | 0.000 |

Most common mix-ups (new head, test products):

| True fabric | Answered as | Products | Share of the true fabric |
|---|---|---:|---:|
| jacquard | dobby | 18 | 16.2% |
| organza | net | 18 | 18.8% |
| cotton | jersey | 15 | 13.6% |
| dobby | jacquard | 14 | 13.9% |
| lawn | cambric | 13 | 14.0% |
| chiffon | net | 11 | 9.1% |
| net | organza | 11 | 15.1% |
| silk | net | 11 | 11.3% |
| slub | khaddar | 11 | 16.4% |
| cambric | lawn | 9 | 9.5% |

Dropped (too few products): {'boski': 25, 'cottel': 6, 'dhanak': 2}.
Run time 188.0 min (75.7 min finding crops).
