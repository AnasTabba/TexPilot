# Fabric-type retrain on Pakistani shop photos (20261230-020205-train-full)

57607 photos, 79812 weave crops, 24 classes, encoder `vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`. Test = products never seen in training.

| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |
|---|---:|---:|---:|---:|---:|
| Installed local_fabric (17 classes) | 1895 | 0.211 | 27.5% | 9.5% | 53.9% |
| New PK head | 1895 | **0.550** | **56.5%** | 14.4% | 90.5% |

Product = average over the product's test crops. Crop-level: new 0.452 macro F1, 46.4% top-1; installed 0.181, 22.5%.

On test products whose fabric the installed head knows (cambric, chiffon, denim, fleece, jacquard, jersey, karandi, khaddar, lawn, linen, satin, silk, slub, velvet): installed 0.412 macro F1 / 41.5%, new 0.629 / 59.0%.

For reference, the installed head scored 0.625 macro F1 on its own (older) shop test split; that number is not on these photos.

| Class | New head F1 | Installed F1 |
|---|---:|---:|
| cambric | 0.495 | 0.214 |
| chiffon | 0.672 | 0.488 |
| cotton | 0.480 | 0.000 |
| crepe | 0.364 | 0.000 |
| denim | 0.848 | 0.786 |
| dobby | 0.442 | 0.000 |
| fleece | 0.780 | 0.561 |
| georgette | 0.312 | 0.000 |
| jacquard | 0.578 | 0.396 |
| jersey | 0.771 | 0.224 |
| karandi | 0.543 | 0.339 |
| khaddar | 0.531 | 0.373 |
| lawn | 0.450 | 0.341 |
| linen | 0.478 | 0.204 |
| marina | 0.387 | 0.000 |
| net | 0.436 | 0.000 |
| organza | 0.497 | 0.000 |
| satin | 0.393 | 0.132 |
| silk | 0.444 | 0.284 |
| slub | 0.460 | 0.076 |
| velvet | 0.707 | 0.651 |
| viscose | 0.448 | 0.000 |
| wash_and_wear | 0.921 | 0.000 |
| wool | 0.760 | 0.000 |

Most common mix-ups (new head, test products):

| True fabric | Answered as | Products | Share of the true fabric |
|---|---|---:|---:|
| cambric | lawn | 22 | 20.2% |
| organza | net | 16 | 16.5% |
| jacquard | dobby | 15 | 13.5% |
| cotton | jersey | 13 | 11.8% |
| organza | chiffon | 13 | 13.4% |
| khaddar | karandi | 12 | 11.0% |
| chiffon | net | 11 | 9.2% |
| khaddar | slub | 11 | 10.1% |
| lawn | cambric | 11 | 11.7% |
| net | organza | 11 | 14.9% |

Dropped (too few products): {'boski': 26, 'dhanak': 3, 'cottel': 6}.
Run time 219.7 min (80.7 min finding crops).
