# Fabric-type retrain on Pakistani shop photos (20261229-035110-train-full)

57530 photos, 79701 weave crops, 24 classes, encoder `vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`. Test = products never seen in training.

| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |
|---|---:|---:|---:|---:|---:|
| Installed local_fabric (17 classes) | 1885 | 0.211 | 27.6% | 9.7% | 53.0% |
| New PK head | 1885 | **0.555** | **57.1%** | 16.6% | 90.7% |

Product = average over the product's test crops. Crop-level: new 0.455 macro F1, 46.8% top-1; installed 0.181, 22.5%.

On test products whose fabric the installed head knows (cambric, chiffon, denim, fleece, jacquard, jersey, karandi, khaddar, lawn, linen, satin, silk, slub, velvet): installed 0.412 macro F1 / 41.4%, new 0.632 / 59.3%.

For reference, the installed head scored 0.625 macro F1 on its own (older) shop test split; that number is not on these photos.

| Class | New head F1 | Installed F1 |
|---|---:|---:|
| cambric | 0.475 | 0.214 |
| chiffon | 0.680 | 0.486 |
| cotton | 0.513 | 0.000 |
| crepe | 0.356 | 0.000 |
| denim | 0.865 | 0.795 |
| dobby | 0.452 | 0.000 |
| fleece | 0.805 | 0.561 |
| georgette | 0.343 | 0.000 |
| jacquard | 0.573 | 0.399 |
| jersey | 0.791 | 0.224 |
| karandi | 0.552 | 0.339 |
| khaddar | 0.526 | 0.374 |
| lawn | 0.454 | 0.341 |
| linen | 0.492 | 0.204 |
| marina | 0.353 | 0.000 |
| net | 0.461 | 0.000 |
| organza | 0.516 | 0.000 |
| satin | 0.400 | 0.132 |
| silk | 0.457 | 0.286 |
| slub | 0.441 | 0.076 |
| velvet | 0.690 | 0.642 |
| viscose | 0.434 | 0.000 |
| wash_and_wear | 0.911 | 0.000 |
| wool | 0.770 | 0.000 |

Most common mix-ups (new head, test products):

| True fabric | Answered as | Products | Share of the true fabric |
|---|---|---:|---:|
| cambric | lawn | 20 | 18.3% |
| jacquard | dobby | 16 | 14.4% |
| cotton | jersey | 14 | 13.3% |
| organza | chiffon | 13 | 13.4% |
| organza | net | 13 | 13.4% |
| khaddar | karandi | 12 | 11.0% |
| chiffon | net | 11 | 9.1% |
| khaddar | slub | 11 | 10.1% |
| lawn | cambric | 11 | 11.7% |
| linen | karandi | 10 | 10.0% |

Dropped (too few products): {'boski': 26, 'dhanak': 3, 'cottel': 6}.
Run time 199.2 min (72.0 min finding crops).
