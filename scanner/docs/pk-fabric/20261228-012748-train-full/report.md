# Fabric-type retrain on Pakistani shop photos (20261228-012748-train-full)

57458 photos, 79722 weave crops, 24 classes, encoder `vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`. Test = products never seen in training.

| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |
|---|---:|---:|---:|---:|---:|
| Installed local_fabric (17 classes) | 1884 | 0.212 | 27.5% | 9.6% | 53.0% |
| New PK head | 1884 | **0.557** | **57.2%** | 15.7% | 89.5% |

Product = average over the product's test crops. Crop-level: new 0.455 macro F1, 46.7% top-1; installed 0.181, 22.5%.

On test products whose fabric the installed head knows (cambric, chiffon, denim, fleece, jacquard, jersey, karandi, khaddar, lawn, linen, satin, silk, slub, velvet): installed 0.413 macro F1 / 41.4%, new 0.631 / 59.1%.

For reference, the installed head scored 0.625 macro F1 on its own (older) shop test split; that number is not on these photos.

| Class | New head F1 | Installed F1 |
|---|---:|---:|
| cambric | 0.517 | 0.214 |
| chiffon | 0.675 | 0.486 |
| cotton | 0.540 | 0.000 |
| crepe | 0.391 | 0.000 |
| denim | 0.868 | 0.805 |
| dobby | 0.449 | 0.000 |
| fleece | 0.790 | 0.561 |
| georgette | 0.303 | 0.000 |
| jacquard | 0.570 | 0.399 |
| jersey | 0.782 | 0.224 |
| karandi | 0.536 | 0.341 |
| khaddar | 0.522 | 0.369 |
| lawn | 0.444 | 0.339 |
| linen | 0.484 | 0.213 |
| marina | 0.400 | 0.000 |
| net | 0.468 | 0.000 |
| organza | 0.517 | 0.000 |
| satin | 0.393 | 0.132 |
| silk | 0.454 | 0.286 |
| slub | 0.456 | 0.078 |
| velvet | 0.709 | 0.642 |
| viscose | 0.439 | 0.000 |
| wash_and_wear | 0.880 | 0.000 |
| wool | 0.770 | 0.000 |

Most common mix-ups (new head, test products):

| True fabric | Answered as | Products | Share of the true fabric |
|---|---|---:|---:|
| cambric | lawn | 21 | 19.3% |
| jacquard | dobby | 16 | 14.4% |
| organza | net | 15 | 15.6% |
| cotton | jersey | 13 | 11.9% |
| chiffon | net | 12 | 9.9% |
| khaddar | karandi | 12 | 11.1% |
| khaddar | slub | 12 | 11.1% |
| organza | chiffon | 12 | 12.5% |
| lawn | cambric | 10 | 10.6% |
| linen | karandi | 10 | 10.0% |

Dropped (too few products): {'boski': 26, 'cottel': 6, 'dhanak': 2}.
Run time 203.8 min (78.8 min finding crops).
