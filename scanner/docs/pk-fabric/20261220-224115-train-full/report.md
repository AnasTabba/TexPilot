# Fabric-type retrain on Pakistani shop photos (20261220-224115-train-full)

56961 photos, 78224 weave crops, 24 classes, encoder `vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`. Test = products never seen in training.

| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |
|---|---:|---:|---:|---:|---:|
| Installed local_fabric (17 classes) | 1825 | 0.205 | 27.6% | 10.4% | 51.1% |
| New PK head | 1825 | **0.572** | **58.8%** | 16.9% | 90.0% |

Product = average over the product's test crops. Crop-level: new 0.463 macro F1, 47.8% top-1; installed 0.180, 22.9%.

On test products whose fabric the installed head knows (cambric, chiffon, denim, fleece, jacquard, jersey, karandi, khaddar, lawn, linen, satin, silk, slub, velvet): installed 0.404 macro F1 / 41.2%, new 0.653 / 61.5%.

For reference, the installed head scored 0.625 macro F1 on its own (older) shop test split; that number is not on these photos.

| Class | New head F1 | Installed F1 |
|---|---:|---:|
| cambric | 0.500 | 0.146 |
| chiffon | 0.677 | 0.470 |
| cotton | 0.536 | 0.000 |
| crepe | 0.500 | 0.000 |
| denim | 0.862 | 0.800 |
| dobby | 0.522 | 0.000 |
| fleece | 0.816 | 0.510 |
| georgette | 0.353 | 0.000 |
| jacquard | 0.617 | 0.437 |
| jersey | 0.828 | 0.222 |
| karandi | 0.547 | 0.341 |
| khaddar | 0.524 | 0.299 |
| lawn | 0.484 | 0.370 |
| linen | 0.519 | 0.212 |
| marina | 0.375 | 0.000 |
| net | 0.426 | 0.000 |
| organza | 0.497 | 0.000 |
| satin | 0.392 | 0.133 |
| silk | 0.519 | 0.309 |
| slub | 0.496 | 0.078 |
| velvet | 0.704 | 0.596 |
| viscose | 0.384 | 0.000 |
| wash_and_wear | 0.889 | 0.000 |
| wool | 0.773 | 0.000 |

Most common mix-ups (new head, test products):

| True fabric | Answered as | Products | Share of the true fabric |
|---|---|---:|---:|
| organza | net | 17 | 17.7% |
| khaddar | karandi | 14 | 13.9% |
| chiffon | net | 12 | 9.8% |
| organza | chiffon | 12 | 12.5% |
| jacquard | dobby | 11 | 10.7% |
| net | organza | 11 | 15.1% |
| cambric | lawn | 10 | 10.2% |
| dobby | jacquard | 10 | 9.9% |
| linen | satin | 10 | 10.1% |
| silk | organza | 10 | 9.7% |

Dropped (too few products): {'boski': 25, 'cottel': 6, 'dhanak': 2}.
Run time 160.6 min (59.7 min finding crops).
