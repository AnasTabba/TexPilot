# Fabric-type retrain on Pakistani shop photos (20261223-013221-train-full)

57135 photos, 79278 weave crops, 24 classes, encoder `vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`. Test = products never seen in training.

| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |
|---|---:|---:|---:|---:|---:|
| Installed local_fabric (17 classes) | 1845 | 0.211 | 28.0% | 9.9% | 52.2% |
| New PK head | 1845 | **0.567** | **58.6%** | 20.9% | 87.6% |

Product = average over the product's test crops. Crop-level: new 0.460 macro F1, 47.5% top-1; installed 0.182, 23.0%.

On test products whose fabric the installed head knows (cambric, chiffon, denim, fleece, jacquard, jersey, karandi, khaddar, lawn, linen, satin, silk, slub, velvet): installed 0.414 macro F1 / 42.3%, new 0.650 / 61.4%.

For reference, the installed head scored 0.625 macro F1 on its own (older) shop test split; that number is not on these photos.

| Class | New head F1 | Installed F1 |
|---|---:|---:|
| cambric | 0.485 | 0.163 |
| chiffon | 0.699 | 0.482 |
| cotton | 0.585 | 0.000 |
| crepe | 0.359 | 0.000 |
| denim | 0.880 | 0.798 |
| dobby | 0.459 | 0.000 |
| fleece | 0.785 | 0.510 |
| georgette | 0.258 | 0.000 |
| jacquard | 0.583 | 0.422 |
| jersey | 0.782 | 0.224 |
| karandi | 0.588 | 0.357 |
| khaddar | 0.521 | 0.348 |
| lawn | 0.561 | 0.429 |
| linen | 0.481 | 0.211 |
| marina | 0.467 | 0.000 |
| net | 0.447 | 0.000 |
| organza | 0.511 | 0.000 |
| satin | 0.393 | 0.133 |
| silk | 0.478 | 0.293 |
| slub | 0.496 | 0.076 |
| velvet | 0.662 | 0.613 |
| viscose | 0.464 | 0.000 |
| wash_and_wear | 0.881 | 0.000 |
| wool | 0.773 | 0.000 |

Most common mix-ups (new head, test products):

| True fabric | Answered as | Products | Share of the true fabric |
|---|---|---:|---:|
| jacquard | dobby | 15 | 13.6% |
| organza | net | 15 | 15.6% |
| cotton | jersey | 14 | 13.1% |
| viscose | linen | 12 | 12.2% |
| chiffon | net | 11 | 9.0% |
| net | organza | 11 | 15.1% |
| linen | satin | 10 | 10.2% |
| organza | chiffon | 10 | 10.4% |
| cambric | khaddar | 9 | 9.3% |
| dobby | jacquard | 9 | 8.9% |

Dropped (too few products): {'boski': 25, 'cottel': 6, 'dhanak': 2}.
Run time 188.4 min (79.2 min finding crops).
