# Fabric-type retrain on Pakistani shop photos (20261227-005844-train-full)

57457 photos, 79741 weave crops, 24 classes, encoder `vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`. Test = products never seen in training.

| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |
|---|---:|---:|---:|---:|---:|
| Installed local_fabric (17 classes) | 1889 | 0.212 | 27.5% | 9.6% | 52.7% |
| New PK head | 1889 | **0.557** | **57.2%** | 15.8% | 90.3% |

Product = average over the product's test crops. Crop-level: new 0.453 macro F1, 46.4% top-1; installed 0.181, 22.4%.

On test products whose fabric the installed head knows (cambric, chiffon, denim, fleece, jacquard, jersey, karandi, khaddar, lawn, linen, satin, silk, slub, velvet): installed 0.413 macro F1 / 41.4%, new 0.636 / 59.5%.

For reference, the installed head scored 0.625 macro F1 on its own (older) shop test split; that number is not on these photos.

| Class | New head F1 | Installed F1 |
|---|---:|---:|
| cambric | 0.515 | 0.214 |
| chiffon | 0.675 | 0.486 |
| cotton | 0.512 | 0.000 |
| crepe | 0.400 | 0.000 |
| denim | 0.859 | 0.805 |
| dobby | 0.458 | 0.000 |
| fleece | 0.795 | 0.561 |
| georgette | 0.303 | 0.000 |
| jacquard | 0.578 | 0.397 |
| jersey | 0.762 | 0.224 |
| karandi | 0.544 | 0.339 |
| khaddar | 0.534 | 0.369 |
| lawn | 0.457 | 0.339 |
| linen | 0.489 | 0.214 |
| marina | 0.400 | 0.000 |
| net | 0.463 | 0.000 |
| organza | 0.511 | 0.000 |
| satin | 0.404 | 0.132 |
| silk | 0.446 | 0.286 |
| slub | 0.464 | 0.078 |
| velvet | 0.713 | 0.642 |
| viscose | 0.444 | 0.000 |
| wash_and_wear | 0.873 | 0.000 |
| wool | 0.770 | 0.000 |

Most common mix-ups (new head, test products):

| True fabric | Answered as | Products | Share of the true fabric |
|---|---|---:|---:|
| cambric | lawn | 21 | 19.3% |
| cotton | jersey | 17 | 14.9% |
| jacquard | dobby | 16 | 14.4% |
| organza | net | 16 | 16.7% |
| chiffon | net | 13 | 10.7% |
| khaddar | slub | 12 | 11.1% |
| organza | chiffon | 12 | 12.5% |
| khaddar | karandi | 11 | 10.2% |
| lawn | cambric | 10 | 10.6% |
| linen | karandi | 10 | 10.0% |

Dropped (too few products): {'boski': 26, 'cottel': 6, 'dhanak': 2}.
Run time 195.5 min (73.9 min finding crops).
