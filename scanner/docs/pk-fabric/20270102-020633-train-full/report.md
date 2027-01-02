# Fabric-type retrain on Pakistani shop photos (20270102-020633-train-full)

57854 photos, 80158 weave crops, 24 classes, encoder `vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`. Test = products never seen in training.

| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |
|---|---:|---:|---:|---:|---:|
| Installed local_fabric (17 classes) | 1909 | 0.212 | 27.6% | 9.5% | 53.3% |
| New PK head | 1909 | **0.550** | **56.5%** | 16.4% | 91.1% |

Product = average over the product's test crops. Crop-level: new 0.450 macro F1, 46.2% top-1; installed 0.182, 22.7%.

On test products whose fabric the installed head knows (cambric, chiffon, denim, fleece, jacquard, jersey, karandi, khaddar, lawn, linen, satin, silk, slub, velvet): installed 0.414 macro F1 / 41.4%, new 0.628 / 58.8%.

For reference, the installed head scored 0.625 macro F1 on its own (older) shop test split; that number is not on these photos.

| Class | New head F1 | Installed F1 |
|---|---:|---:|
| cambric | 0.459 | 0.214 |
| chiffon | 0.669 | 0.485 |
| cotton | 0.457 | 0.000 |
| crepe | 0.340 | 0.000 |
| denim | 0.856 | 0.786 |
| dobby | 0.455 | 0.000 |
| fleece | 0.786 | 0.576 |
| georgette | 0.312 | 0.000 |
| jacquard | 0.595 | 0.399 |
| jersey | 0.776 | 0.224 |
| karandi | 0.587 | 0.336 |
| khaddar | 0.515 | 0.374 |
| lawn | 0.436 | 0.333 |
| linen | 0.495 | 0.204 |
| marina | 0.387 | 0.000 |
| net | 0.487 | 0.000 |
| organza | 0.506 | 0.000 |
| satin | 0.389 | 0.147 |
| silk | 0.438 | 0.286 |
| slub | 0.432 | 0.075 |
| velvet | 0.707 | 0.651 |
| viscose | 0.442 | 0.000 |
| wash_and_wear | 0.906 | 0.000 |
| wool | 0.777 | 0.000 |

Most common mix-ups (new head, test products):

| True fabric | Answered as | Products | Share of the true fabric |
|---|---|---:|---:|
| cambric | lawn | 24 | 22.2% |
| lawn | cambric | 17 | 16.3% |
| organza | net | 15 | 15.5% |
| jacquard | dobby | 13 | 11.7% |
| organza | chiffon | 13 | 13.4% |
| cotton | jersey | 12 | 11.0% |
| chiffon | net | 11 | 9.2% |
| khaddar | karandi | 11 | 10.2% |
| khaddar | slub | 11 | 10.2% |
| chiffon | organza | 9 | 7.6% |

Dropped (too few products): {'boski': 26, 'dhanak': 3, 'cottel': 6}.
Run time 209.3 min (81.5 min finding crops).
