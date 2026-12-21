# TexPilot fabric-defect dataset

Built by `python -m training.fault.dataset.build` for one-class fabric anomaly detection (train on good images only, per fabric category). MVTec-AD folder layout, readable by `training.fault.data.index_mvtec_layout`.

## Summary

| images | real good | real defect | synthetic | phone copies | train | test | categories | masks |
|---|---|---|---|---|---|---|---|---|
| 2584 | 1174 | 1410 | 0 | 0 | 823 | 1761 | 9 | 667 |

Seed 2026, max side 1024 px, synthetic per category 0, phone copies per train image 0, limited to 1500 items per source (smoke build).

## Intended use and licence

Academic final-year-project research (training and evaluating the TexPilot fault scanner). **Non-commercial only**: it includes sources whose licence forbids commercial use (AITEX Fabric Image Database (AFID)). Do not redistribute the built dataset: several sources forbid derivatives or require share-alike, so share the build recipe (this card + the builder) and let others fetch the sources themselves. Cite every source used.

## Sources

| id | name | licence | academic | commercial | status | kind | raw items | loaded | after dedupe | kept after caps | priority |
|---|---|---|---|---|---|---|---|---|---|---|---|
| aitex | AITEX Fabric Image Database (AFID) | CC BY-NC-ND 4.0 per Kaggle mirror (CC0 per Dataset Ninja); academic use only | yes | no | indexed | defect | 2423 | 1395 | 1369 | 567 | 78 |
| fabrid | FabriD: Fabric Defect Detection Dataset | CC BY 4.0 | yes | yes | indexed | defect | 5116 | 1500 | 1481 | 1481 | 60 |
| fabricspot | FabricSpotDefect | CC BY 4.0 | yes | yes | indexed | defect | 1014 | 1014 | 984 | 536 | 56 |

Per-source caps applied after dedupe (round-robin over categories and classes, seeded sha1 order), so no single large source dominates the mix:

| source | images | cap | dropped |
|---|---|---|---|
| aitex | good | 400 | 802 |
| fabricspot | defect | 500 | 448 |


Citations:

- **aitex**: Silvestre-Blanes J., Albero-Albero T., Miralles I., Perez-Llorens R., Moreno J. A Public Fabric Database for Defect Detection Methods and Results. AUTEX Research Journal 19(4), 2019. doi:10.2478/aut-2019-0035 (https://www.aitex.es/afid/)
- **fabricspot**: FabricSpotDefect: An annotated dataset for identifying spot defects in different fabric types. Mendeley Data 6574nhzm8x, v1 (Data in Brief, 2024). (https://data.mendeley.com/datasets/6574nhzm8x/1)
- **fabrid**: Rahman H., Ahmed S., Islam T., Sardar M.S., Mahzabin N., Arifin K.N., Hasan M. FabriD: Fabric Defect Detection Dataset, v5. Mendeley Data, 2026. doi:10.17632/vncdwps24r.5 (https://data.mendeley.com/datasets/vncdwps24r)

Raw layout and what was verified about it:

- **aitex**: NODefect_images/<sub>/nnnn_000_ff.png, Defect_images/nnnn_ddd_ff.png, Mask_images/nnnn_ddd_ff_mask.png (+_mask1/_mask2); 4096x256 strips cut into 256x256. Verified: defect codes from Table 1 of the AUTEX paper; Defect_images/ and Mask_images/ on the Kaggle file list; folders as already read by training/fault/data.py.
- **fabricspot**: FabricSpotDefect/Orginal/{train,valid,test}/ Roboflow COCO (416x416); the Augmented/ folder is skipped (augmented copies would leak). Verified: Mendeley public API (folders/<version> + files?folder_id=) listed by the research worker; file GETs not testable from the build container.
- **fabrid**: 'Fabric Defect Detection & Segmentation (Original Data)'/{Defect Free, Hole Defect, Missing Yarn Defect, Needle Mark Defect, Stain Defect}/*.jpg and a Roboflow YOLO-seg export {train,valid,test}/{images,labels} + data.yaml. Verified: Mendeley public API (folders/<version> + files?folder_id=) listed by the research worker; file GETs not testable from the build container; classes, counts and licence from the dataset page.

## Counts per category

| category | source | eval only | train good | test good | test real defect | test synthetic | synth_base (held out) |
|---|---|---|---|---|---|---|---|
| aitex__00 | aitex | no | 41 | 17 | 9 | 0 | 0 |
| aitex__01 | aitex | no | 40 | 17 | 27 | 0 | 0 |
| aitex__02 | aitex | no | 40 | 17 | 26 | 0 | 0 |
| aitex__03 | aitex | no | 40 | 17 | 85 | 0 | 0 |
| aitex__04 | aitex | no | 40 | 17 | 12 | 0 | 0 |
| aitex__05 | aitex | no | 40 | 17 | 1 | 0 | 0 |
| aitex__06 | aitex | no | 40 | 17 | 7 | 0 | 0 |
| fabricspot__all | fabricspot | no | 25 | 11 | 500 | 0 | 0 |
| fabrid__all | fabrid | no | 517 | 221 | 743 | 0 | 0 |

## Counts per source, split and class (real images only)

| source | split | class | images |
|---|---|---|---|
| aitex | test | broken_yarn | 93 |
| aitex | test | contamination | 30 |
| aitex | test | fold_crease | 5 |
| aitex | test | good | 119 |
| aitex | test | misweave | 21 |
| aitex | test | slub_knot | 18 |
| aitex | train | good | 281 |
| fabricspot | test | good | 11 |
| fabricspot | test | stain | 500 |
| fabricspot | train | good | 25 |
| fabrid | test | broken_yarn | 168 |
| fabrid | test | good | 221 |
| fabrid | test | hole | 575 |
| fabrid | train | good | 517 |

## Label scheme

| folder | covers |
|---|---|
| hole | holes, cuts and needle marks through the fabric |
| stain | oil, dirt, colour spots and other stains |
| broken_yarn | broken end/pick, thread cut, missing yarn, cut selvage |
| slub_knot | thick place, slub, knot, nep, warp ball |
| misweave | float, wrong pattern, double pick, weft/warp defect, mispick, bar, bent grid |
| fold_crease | crease, wrinkle, fold, line |
| contamination | foreign fibre, fly, fuzz ball, metal or other contamination |
| other | defect whose source name maps to no unified class |

Source names mapped in this build:

| source | source class | unified class |
|---|---|---|
| aitex | 002 | broken_yarn |
| aitex | 006 | broken_yarn |
| aitex | 010 | broken_yarn |
| aitex | 016 | misweave |
| aitex | 019 | contamination |
| aitex | 022 | broken_yarn |
| aitex | 023 | fold_crease |
| aitex | 025 | slub_knot |
| aitex | 027 | slub_knot |
| aitex | 029 | contamination |
| aitex | 030 | slub_knot |
| aitex | 036 | misweave |
| fabricspot | spot | stain |
| fabrid | Hole Defect | hole |
| fabrid | Missing Yarn Defect | broken_yarn |

No source name fell back to `other`.

## Split rules

- Category = `<source>__<fabric>`. Every good image is in exactly one split.
- Good images: 70% train / 30% test, ordered by a seeded hash of the pixel sha1 (stable across reruns).
- A category with fewer than 8 good images is **eval only**: all its good images are in test and its train/good folder is empty. Eval-only: none.
- Every real defect is in test. A calibration split is carved from train at load time by `training/fault/data.py`, so the builder writes only train/test.
- Long AITEX-style strips (aspect >= 4) are cut into square crops; a defect crop holds >= 16 mask pixels, crops of defect strips without mask pixels are dropped.

## Duplicates

Removed 75 images (1 exact pixel duplicates, 40 near duplicates: a candidate from dHash or pHash hamming <= 4 or a texture search, confirmed by a Laplacian-texture correlation (32 px grey thumbnail) >= 0.9). The copy from the higher-priority source is kept. Label conflicts (good vs defect copy of one image): 5. Every removal is listed in `duplicates.csv`.

| removed from -> kept in | images |
|---|---|
| aitex->aitex | 26 |
| fabricspot->fabricspot | 30 |
| fabrid->fabrid | 19 |

## Synthetic defects

0 synthetic defects (`test/synth_<class>/`, with masks), drawn by `training/fault/dataset/synth.py` on good images held out of train as `synth_base` (listed in the manifest, not written as images), so no synthetic image is a near copy of a train or test image. They measure recall on defect kinds the real sets lack; report them apart from real defects.

Not generated: disabled.

## Phone-capture copies

0 images made by `training/fault/dataset/phone_aug.py` (blur, glare, perspective, JPEG, low light, noise, white-balance shift): 0 extra train copies (`train/good/<id>_ph<k>.png`) and 0 images in the parallel `<category>__phone` categories, which hold one phone-style copy of every train and test image of the clean category (masks warped with the image). Train on a clean category, evaluate on both to report clean vs phone conditions.

Not generated: disabled.

## Files

- `<category>/train/good/`, `<category>/test/<class>/`, `<category>/ground_truth/<class>/<id>_mask.png` (binary 0/255, same size as the image)
- `manifest.csv`: id, path, source, category, label (0 good / 1 defect), source_class, unified_class, split (train / test / synth_base), synthetic, phone_aug, sha1 (of the decoded RGB pixels), dhash, orig_path (raw file, `#crop=x0,y0,x1,y1` for crops), licence, width, height, mask
- `stats.json`: every number in this card; `duplicates.csv`: removed duplicates

## Known limitations

- Public sets are lab or line-scan captures; the phone copies only approximate a phone in a factory. Add the team's own photos (`RAW/factory/`) for a real-world test.
- Some sources have no pixel masks (class-folder sets); their defects carry no mask, so pixel metrics only cover images that have one.
- Class mapping is many-to-one and partly a judgement call (see the table above); WFDD's grid_cloth, pink_flower and yellow_cloth only say `defect` (-> `other`).
- Mixed-source sets (Mendeley 663j22s43c) are grouped into categories by image size, which approximates but does not guarantee one fabric per category.
- Skipped while building: blank 105.
