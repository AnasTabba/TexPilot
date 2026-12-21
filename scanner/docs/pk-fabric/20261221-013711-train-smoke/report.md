# Fabric-type retrain on Pakistani shop photos (20261221-013711-train-smoke)

800 photos, 1089 weave crops, 22 classes, encoder `vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`. Test = products never seen in training.

| Head | Test products | Macro F1 | Top-1 | Answered | Right when answering |
|---|---:|---:|---:|---:|---:|
| Installed local_fabric (17 classes) | 78 | 0.128 | 26.9% | 9.0% | 14.3% |
| New PK head | 78 | **0.169** | **28.2%** | 0.0% | 0.0% |

Product = average over the product's test crops. Crop-level: new 0.207 macro F1, 28.9% top-1; installed 0.165, 27.6%.

On test products whose fabric the installed head knows (cambric, chiffon, denim, fleece, jacquard, jersey, karandi, khaddar, lawn, linen, satin, silk, slub, velvet): installed 0.227 macro F1 / 36.8%, new 0.232 / 28.1%.

For reference, the installed head scored 0.625 macro F1 on its own (older) shop test split; that number is not on these photos.

| Class | New head F1 | Installed F1 |
|---|---:|---:|
| cambric | 0.154 | 0.000 |
| chiffon | 0.400 | 0.286 |
| cotton | 0.556 | 0.000 |
| denim | 0.000 | 0.000 |
| dobby | 0.250 | 0.000 |
| fleece | 0.000 | 0.000 |
| jacquard | 0.500 | 0.500 |
| jersey | 0.500 | 0.000 |
| karandi | 0.000 | 0.167 |
| khaddar | 0.320 | 0.348 |
| lawn | 0.250 | 0.545 |
| linen | 0.333 | 0.000 |
| marina | 0.000 | 0.000 |
| net | 0.000 | 0.000 |
| organza | 0.000 | 0.000 |
| satin | 0.000 | 0.333 |
| silk | 0.286 | 0.500 |
| slub | 0.000 | 0.000 |
| velvet | 0.000 | 0.000 |
| viscose | 0.000 | 0.000 |
| wash_and_wear | 0.000 | 0.000 |
| wool | 0.000 | 0.000 |

Fine-tuned encoder (last 6 blocks, epoch 1, 0.7 min), same test products: **0.017** macro F1, **6.4%** top-1, answers 0.0%, right when answering 0.0%. Linear head on frozen features: 0.169 / 28.2%.

| Class | Fine-tuned F1 | Linear F1 |
|---|---:|---:|
| cambric | 0.000 | 0.154 |
| chiffon | 0.000 | 0.400 |
| cotton | 0.000 | 0.556 |
| denim | 0.000 | 0.000 |
| dobby | 0.000 | 0.250 |
| fleece | 0.000 | 0.000 |
| jacquard | 0.000 | 0.500 |
| jersey | 0.000 | 0.500 |
| karandi | 0.000 | 0.000 |
| khaddar | 0.000 | 0.320 |
| lawn | 0.200 | 0.250 |
| linen | 0.150 | 0.333 |
| marina | 0.000 | 0.000 |
| net | 0.000 | 0.000 |
| organza | 0.000 | 0.000 |
| satin | 0.000 | 0.000 |
| silk | 0.000 | 0.286 |
| slub | 0.000 | 0.000 |
| velvet | 0.000 | 0.000 |
| viscose | 0.000 | 0.000 |
| wash_and_wear | 0.000 | 0.000 |
| wool | 0.000 | 0.000 |

Fine-tuned mix-ups: khaddar as linen 5; lawn as linen 5; cotton as linen 4; khaddar as lawn 3; linen as lawn 3; silk as organza 3.

Most common mix-ups (new head, test products):

| True fabric | Answered as | Products | Share of the true fabric |
|---|---|---:|---:|
| khaddar | lawn | 4 | 28.6% |
| linen | lawn | 3 | 37.5% |
| cambric | lawn | 2 | 40.0% |
| cotton | dobby | 2 | 22.2% |
| khaddar | cotton | 2 | 14.3% |
| khaddar | karandi | 2 | 14.3% |
| lawn | khaddar | 2 | 22.2% |
| cambric | jacquard | 1 | 20.0% |
| cambric | linen | 1 | 20.0% |
| chiffon | organza | 1 | 33.3% |

Dropped (too few products): {'cottel': 1, 'crepe': 2, 'boski': 1, 'georgette': 1}.
Run time 17.4 min (13.9 min finding crops).
