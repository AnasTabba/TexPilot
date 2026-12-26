# Fabric-type retrain on Pakistani shop photos (20261226-012805-train-full)

57340 photos, 79682 weave crops, 24 classes, encoder `vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`. Test = products never seen in training.

| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |
|---|---:|---:|---:|---:|---:|
| Installed local_fabric (17 classes) | 1877 | 0.212 | 27.5% | 9.6% | 52.2% |
| New PK head | 1877 | **0.565** | **57.9%** | 16.0% | 91.0% |

Product = average over the product's test crops. Crop-level: new 0.455 macro F1, 46.6% top-1; installed 0.180, 22.3%.

On test products whose fabric the installed head knows (cambric, chiffon, denim, fleece, jacquard, jersey, karandi, khaddar, lawn, linen, satin, silk, slub, velvet): installed 0.413 macro F1 / 41.5%, new 0.641 / 60.2%.

For reference, the installed head scored 0.625 macro F1 on its own (older) shop test split; that number is not on these photos.

| Class | New head F1 | Installed F1 |
|---|---:|---:|
| cambric | 0.505 | 0.211 |
| chiffon | 0.680 | 0.486 |
| cotton | 0.537 | 0.000 |
| crepe | 0.419 | 0.000 |
| denim | 0.874 | 0.805 |
| dobby | 0.447 | 0.000 |
| fleece | 0.805 | 0.545 |
| georgette | 0.312 | 0.000 |
| jacquard | 0.569 | 0.400 |
| jersey | 0.789 | 0.224 |
| karandi | 0.565 | 0.345 |
| khaddar | 0.566 | 0.376 |
| lawn | 0.444 | 0.342 |
| linen | 0.483 | 0.213 |
| marina | 0.429 | 0.000 |
| net | 0.463 | 0.000 |
| organza | 0.525 | 0.000 |
| satin | 0.411 | 0.132 |
| silk | 0.441 | 0.286 |
| slub | 0.470 | 0.079 |
| velvet | 0.702 | 0.637 |
| viscose | 0.458 | 0.000 |
| wash_and_wear | 0.891 | 0.000 |
| wool | 0.770 | 0.000 |

Most common mix-ups (new head, test products):

| True fabric | Answered as | Products | Share of the true fabric |
|---|---|---:|---:|
| cambric | lawn | 22 | 20.2% |
| jacquard | dobby | 17 | 15.3% |
| cotton | jersey | 16 | 14.3% |
| organza | net | 15 | 15.6% |
| khaddar | karandi | 13 | 12.6% |
| chiffon | net | 12 | 9.9% |
| lawn | cambric | 12 | 12.9% |
| organza | chiffon | 12 | 12.5% |
| linen | lawn | 11 | 11.0% |
| dobby | jacquard | 10 | 10.0% |

Dropped (too few products): {'boski': 26, 'cottel': 6, 'dhanak': 2}.
Run time 201.6 min (79.9 min finding crops).
