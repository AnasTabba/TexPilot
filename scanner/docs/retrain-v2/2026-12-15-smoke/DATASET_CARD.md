# TexPilot fabric-defect dataset

Built by `python -m training.fault.dataset.build` for one-class fabric anomaly detection (train on good images only, per fabric category). MVTec-AD folder layout, readable by `training.fault.data.index_mvtec_layout`.

## Summary

| images | real good | real defect | synthetic | phone copies | train | test | categories | masks |
|---|---|---|---|---|---|---|---|---|
| 3436 | 574 | 948 | 36 | 1878 | 960 | 2476 | 84 | 1401 |

Seed 2026, max side 1024 px, synthetic per category 3, phone copies per train image 1, limited to 200 items per source (smoke build).

## Intended use and licence

Academic final-year-project research (training and evaluating the TexPilot fault scanner). **Non-commercial only**: it includes sources whose licence forbids commercial use (MVTec AD (carpet, grid), AITEX Fabric Image Database (AFID)). Do not redistribute the built dataset: several sources forbid derivatives or require share-alike, so share the build recipe (this card + the builder) and let others fetch the sources themselves. Cite every source used.

## Sources

| id | name | licence | academic | commercial | status | raw items | loaded | kept after dedupe | priority |
|---|---|---|---|---|---|---|---|---|---|
| wfdd | WFDD (Woven Fabric Defect Detection) | MIT | yes | yes | indexed | 4101 | 200 | 185 | 90 |
| mvtec | MVTec AD (carpet, grid) | CC BY-NC-SA 4.0 | yes | no | indexed | 739 | 200 | 199 | 80 |
| aitex | AITEX Fabric Image Database (AFID) | CC BY-NC-ND 4.0 per Kaggle mirror (CC0 per Dataset Ninja); academic use only | yes | no | indexed | 2423 | 188 | 186 | 78 |
| itd | Industrial Textile Dataset (ITD) | MIT | yes | yes | indexed | 5532 | 200 | 194 | 74 |
| raw_fabrid | RAW-FABRID: RAW FABRic Image Dataset | CC BY 4.0 | yes | yes | indexed | 709 | 200 | 200 | 72 |
| texture_ad_cloth | Texture-AD benchmark, Cloth subset | Apache-2.0 | yes | yes | indexed | 6720 | 200 | 200 | 68 |
| bdfd9 | BDFD9: Bangladesh-centric fabric defect dataset (9 types) | CC BY 4.0 | yes | yes | indexed | 1088 | 200 | 195 | 58 |
| zd001 | ZD001 fabric defects (IFD-GAN base set) | CC BY 4.0 | yes | yes | indexed | 17726 | 200 | 183 | 52 |

Citations:

- **aitex**: Silvestre-Blanes J., Albero-Albero T., Miralles I., Perez-Llorens R., Moreno J. A Public Fabric Database for Defect Detection Methods and Results. AUTEX Research Journal 19(4), 2019. doi:10.2478/aut-2019-0035 (https://www.aitex.es/afid/)
- **bdfd9**: BDFD9: An annotated image dataset of nine fabric defect types collected in Bangladeshi textile and garment factories. Mendeley Data z49cc7zvfc, v3. (https://data.mendeley.com/datasets/z49cc7zvfc)
- **itd**: Thomine S., Snoussi H. Industrial Textile Dataset (ITD). Hugging Face SimTho/IndustrialTextileDataset. (https://huggingface.co/datasets/SimTho/IndustrialTextileDataset)
- **mvtec**: Bergmann P., Fauser M., Sattlegger D., Steger C. MVTec AD - A Comprehensive Real-World Dataset for Unsupervised Anomaly Detection. CVPR 2019. (https://www.mvtec.com/company/research/datasets/mvtec-ad)
- **raw_fabrid**: RAW-FABRID: RAW FABRic Image Dataset for defect detection. Mendeley Data db6g85xsyg, v1. (https://data.mendeley.com/datasets/db6g85xsyg)
- **texture_ad_cloth**: Texture-AD: An Anomaly Detection Dataset and Benchmark for Real Algorithm Development. Hugging Face texture-ad/Texture-AD-Benchmark (Cloth). (https://huggingface.co/datasets/texture-ad/Texture-AD-Benchmark)
- **wfdd**: Chen Q., Luo H., Lv C., Zhang Z. A Unified Anomaly Synthesis Strategy with Gradient Ascent for Industrial Anomaly Detection and Localization. ECCV 2024. (https://github.com/cqylunlun/GLASS)
- **zd001**: ZD001 fabric defect dataset. Mendeley Data 7bw2hngcvz, v1. (https://data.mendeley.com/datasets/7bw2hngcvz)

Raw layout and what was verified about it:

- **aitex**: NODefect_images/<sub>/nnnn_000_ff.png, Defect_images/nnnn_ddd_ff.png, Mask_images/nnnn_ddd_ff_mask.png (+_mask1/_mask2); 4096x256 strips cut into 256x256. Verified: defect codes from Table 1 of the AUTEX paper; Defect_images/ and Mask_images/ on the Kaggle file list; folders as already read by training/fault/data.py.
- **bdfd9**: {train,valid,test}/{images,labels,labels_seg} YOLO (polygons preferred) + yaml. Verified: Mendeley public API (folders/<version> + files?folder_id=) listed by the research worker; file GETs not testable from the build container; inner layout from the dataset description.
- **itd**: <typeXcamY>/{train/good,test/good,test/anomaly} for 10 fabrics; no masks. Verified: HF API + README (categories and counts); top folder inside the zip not seen.
- **mvtec**: <root>/{carpet,grid}/{train/good,test/<cls>,ground_truth/<cls>/<stem>_mask.png}. Verified: standard MVTec AD layout (as read by training/fault/data.py).
- **raw_fabrid**: images/*.png (1792x1024 grey) + masks/*.png for defective images; the MVTec/ patch folder is ignored (patches of the same images). Verified: Mendeley public API (folders/<version> + files?folder_id=) listed by the research worker; file GETs not testable from the build container.
- **texture_ad_cloth**: Cloth.zip (4.6 GB), expected MVTec-like per cloth type; walked generically. Verified: HF API (licence, file name, size); inner layout not seen.
- **wfdd**: WFDD/<fabric>/{train/good,test/good,test/<cls>,ground_truth/<cls>/<stem>_mask.png} for fabric in grey_cloth, grid_cloth, pink_flower, yellow_cloth. Verified: GLASS README + shell/run-wfdd.sh + datasets/mvtec.py (the MVTec reader is used for WFDD); grey_cloth test folders (contaminated, flecked, line, string) from the team's frozen WFDD split and the Kaggle file list.
- **zd001**: ZD001_FD.rar + specialized test sets zip; inner layout unknown (walked generically); the GAN-augmented _IG archive is not downloaded. Verified: Mendeley public API (folders/<version> + files?folder_id=) listed by the research worker; file GETs not testable from the build container; inner layout not stated anywhere.

## Counts per category

| category | source | eval only | train good | test good | test real defect | test synthetic | synth_base (held out) |
|---|---|---|---|---|---|---|---|
| aitex__00 | aitex | no | 16 | 4 | 9 | 0 | 0 |
| aitex__00__phone | aitex | no | 8 | 4 | 9 | 0 | 0 |
| aitex__01 | aitex | no | 20 | 4 | 17 | 3 | 1 |
| aitex__01__phone | aitex | no | 10 | 4 | 17 | 3 | 0 |
| aitex__02 | aitex | no | 22 | 5 | 17 | 3 | 1 |
| aitex__02__phone | aitex | no | 11 | 5 | 17 | 3 | 0 |
| aitex__03 | aitex | no | 16 | 4 | 17 | 0 | 0 |
| aitex__03__phone | aitex | no | 8 | 4 | 17 | 0 | 0 |
| aitex__04 | aitex | no | 22 | 5 | 12 | 3 | 1 |
| aitex__04__phone | aitex | no | 11 | 5 | 12 | 3 | 0 |
| aitex__05 | aitex | no | 20 | 5 | 1 | 3 | 1 |
| aitex__05__phone | aitex | no | 10 | 5 | 1 | 3 | 0 |
| aitex__06 | aitex | no | 22 | 5 | 7 | 3 | 1 |
| aitex__06__phone | aitex | no | 11 | 5 | 7 | 3 | 0 |
| bdfd9__all | bdfd9 | yes | 0 | 2 | 193 | 0 | 0 |
| bdfd9__all__phone | bdfd9 | yes | 0 | 2 | 193 | 0 | 0 |
| itd__type10cam2 | itd | no | 14 | 3 | 10 | 0 | 0 |
| itd__type10cam2__phone | itd | no | 7 | 3 | 10 | 0 | 0 |
| itd__type1cam1 | itd | no | 14 | 3 | 10 | 0 | 0 |
| itd__type1cam1__phone | itd | no | 7 | 3 | 10 | 0 | 0 |
| itd__type2cam2 | itd | no | 14 | 3 | 10 | 0 | 0 |
| itd__type2cam2__phone | itd | no | 7 | 3 | 10 | 0 | 0 |
| itd__type3cam1 | itd | no | 14 | 3 | 10 | 0 | 0 |
| itd__type3cam1__phone | itd | no | 7 | 3 | 10 | 0 | 0 |
| itd__type4cam2 | itd | no | 14 | 3 | 10 | 0 | 0 |
| itd__type4cam2__phone | itd | no | 7 | 3 | 10 | 0 | 0 |
| itd__type5cam2 | itd | no | 14 | 3 | 10 | 0 | 0 |
| itd__type5cam2__phone | itd | no | 7 | 3 | 10 | 0 | 0 |
| itd__type6cam2 | itd | no | 14 | 3 | 10 | 0 | 0 |
| itd__type6cam2__phone | itd | no | 7 | 3 | 10 | 0 | 0 |
| itd__type7cam2 | itd | no | 14 | 3 | 10 | 0 | 0 |
| itd__type7cam2__phone | itd | no | 7 | 3 | 10 | 0 | 0 |
| itd__type8cam1 | itd | no | 14 | 3 | 10 | 0 | 0 |
| itd__type8cam1__phone | itd | no | 7 | 3 | 10 | 0 | 0 |
| itd__type9cam2 | itd | yes | 0 | 4 | 10 | 0 | 0 |
| itd__type9cam2__phone | itd | yes | 0 | 4 | 10 | 0 | 0 |
| mvtec__carpet | mvtec | no | 64 | 15 | 50 | 3 | 3 |
| mvtec__carpet__phone | mvtec | no | 32 | 15 | 50 | 3 | 0 |
| mvtec__grid | mvtec | no | 62 | 15 | 50 | 3 | 3 |
| mvtec__grid__phone | mvtec | no | 31 | 15 | 50 | 3 | 0 |
| raw_fabrid__all | raw_fabrid | no | 130 | 30 | 100 | 3 | 5 |
| raw_fabrid__all__phone | raw_fabrid | no | 65 | 30 | 100 | 3 | 0 |
| texture_ad_cloth__1 | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__10 | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__10__phone | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__11 | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__11__phone | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__12 | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__12__phone | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__13 | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__13__phone | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__14 | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__14__phone | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__15 | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__15__phone | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__1__phone | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__2 | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__2__phone | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__3 | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__3__phone | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__4 | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__4__phone | texture_ad_cloth | yes | 0 | 7 | 7 | 0 | 0 |
| texture_ad_cloth__5 | texture_ad_cloth | yes | 0 | 6 | 6 | 0 | 0 |
| texture_ad_cloth__5__phone | texture_ad_cloth | yes | 0 | 6 | 6 | 0 | 0 |
| texture_ad_cloth__6 | texture_ad_cloth | yes | 0 | 6 | 6 | 0 | 0 |
| texture_ad_cloth__6__phone | texture_ad_cloth | yes | 0 | 6 | 6 | 0 | 0 |
| texture_ad_cloth__7 | texture_ad_cloth | yes | 0 | 6 | 6 | 0 | 0 |
| texture_ad_cloth__7__phone | texture_ad_cloth | yes | 0 | 6 | 6 | 0 | 0 |
| texture_ad_cloth__8 | texture_ad_cloth | yes | 0 | 6 | 6 | 0 | 0 |
| texture_ad_cloth__8__phone | texture_ad_cloth | yes | 0 | 6 | 6 | 0 | 0 |
| texture_ad_cloth__9 | texture_ad_cloth | yes | 0 | 6 | 6 | 0 | 0 |
| texture_ad_cloth__9__phone | texture_ad_cloth | yes | 0 | 6 | 6 | 0 | 0 |
| wfdd__grey_cloth | wfdd | no | 32 | 8 | 25 | 3 | 1 |
| wfdd__grey_cloth__phone | wfdd | no | 16 | 8 | 25 | 3 | 0 |
| wfdd__grid_cloth | wfdd | no | 32 | 8 | 25 | 3 | 1 |
| wfdd__grid_cloth__phone | wfdd | no | 16 | 8 | 25 | 3 | 0 |
| wfdd__pink_flower | wfdd | no | 24 | 6 | 17 | 3 | 1 |
| wfdd__pink_flower__phone | wfdd | no | 12 | 6 | 17 | 3 | 0 |
| wfdd__yellow_cloth | wfdd | no | 32 | 7 | 25 | 3 | 1 |
| wfdd__yellow_cloth__phone | wfdd | no | 16 | 7 | 25 | 3 | 0 |
| zd001__zd001_fd | zd001 | yes | 0 | 0 | 83 | 0 | 0 |
| zd001__zd001_fd__phone | zd001 | yes | 0 | 0 | 83 | 0 | 0 |
| zd001__zd001_specialized_test_sets | zd001 | yes | 0 | 0 | 100 | 0 | 0 |
| zd001__zd001_specialized_test_sets__phone | zd001 | yes | 0 | 0 | 100 | 0 | 0 |

## Counts per source, split and class (real images only)

| source | split | class | images |
|---|---|---|---|
| aitex | synth_base | good | 5 |
| aitex | test | broken_yarn | 28 |
| aitex | test | contamination | 28 |
| aitex | test | fold_crease | 2 |
| aitex | test | good | 32 |
| aitex | test | misweave | 17 |
| aitex | test | slub_knot | 5 |
| aitex | train | good | 69 |
| bdfd9 | test | broken_yarn | 24 |
| bdfd9 | test | contamination | 24 |
| bdfd9 | test | good | 2 |
| bdfd9 | test | hole | 17 |
| bdfd9 | test | misweave | 72 |
| bdfd9 | test | slub_knot | 42 |
| bdfd9 | test | stain | 14 |
| itd | test | good | 31 |
| itd | test | other | 100 |
| itd | train | good | 63 |
| mvtec | synth_base | good | 6 |
| mvtec | test | broken_yarn | 12 |
| mvtec | test | contamination | 15 |
| mvtec | test | good | 30 |
| mvtec | test | hole | 31 |
| mvtec | test | misweave | 12 |
| mvtec | test | stain | 30 |
| mvtec | train | good | 63 |
| raw_fabrid | synth_base | good | 5 |
| raw_fabrid | test | good | 30 |
| raw_fabrid | test | other | 100 |
| raw_fabrid | train | good | 65 |
| texture_ad_cloth | test | good | 100 |
| texture_ad_cloth | test | other | 100 |
| wfdd | synth_base | good | 4 |
| wfdd | test | contamination | 20 |
| wfdd | test | good | 29 |
| wfdd | test | other | 67 |
| wfdd | test | stain | 5 |
| wfdd | train | good | 60 |
| zd001 | test | other | 183 |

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
| aitex | 027 | slub_knot |
| aitex | 029 | contamination |
| aitex | 030 | slub_knot |
| aitex | 036 | misweave |
| bdfd9 | DropStitch | broken_yarn |
| bdfd9 | Hole | hole |
| bdfd9 | Horizontal LineMark | misweave |
| bdfd9 | Knot | slub_knot |
| bdfd9 | Oil Spot | stain |
| bdfd9 | Setup | misweave |
| bdfd9 | Slub | slub_knot |
| bdfd9 | Vertical LineMark | misweave |
| bdfd9 | Yarn Dust | contamination |
| itd | anomaly | other |
| mvtec | bent | misweave |
| mvtec | broken | broken_yarn |
| mvtec | color | stain |
| mvtec | cut | hole |
| mvtec | glue | stain |
| mvtec | hole | hole |
| mvtec | metal_contamination | contamination |
| mvtec | thread | contamination |
| raw_fabrid | defect | other |
| texture_ad_cloth | 0 | other |
| wfdd | contaminated | contamination |
| wfdd | defect | other |
| wfdd | flecked | stain |
| zd001 | JPEGImages | other |
| zd001 | images2 | other |

Names no table knew (mapped to `other`):

| source | name | images |
|---|---|---|
| texture_ad_cloth | 0 | 100 |
| zd001 | JPEGImages | 100 |
| zd001 | images2 | 100 |

## Split rules

- Category = `<source>__<fabric>`. Every good image is in exactly one split.
- Good images: 70% train / 30% test, ordered by a seeded hash of the pixel sha1 (stable across reruns).
- A category with fewer than 8 good images is **eval only**: all its good images are in test and its train/good folder is empty. Eval-only: bdfd9__all, itd__type9cam2, texture_ad_cloth__1, texture_ad_cloth__10, texture_ad_cloth__11, texture_ad_cloth__12, texture_ad_cloth__13, texture_ad_cloth__14, texture_ad_cloth__15, texture_ad_cloth__2, texture_ad_cloth__3, texture_ad_cloth__4, texture_ad_cloth__5, texture_ad_cloth__6, texture_ad_cloth__7, texture_ad_cloth__8, texture_ad_cloth__9, zd001__zd001_fd, zd001__zd001_specialized_test_sets.
- Every real defect is in test. A calibration split is carved from train at load time by `training/fault/data.py`, so the builder writes only train/test.
- Long AITEX-style strips (aspect >= 4) are cut into square crops; a defect crop holds >= 16 mask pixels, crops of defect strips without mask pixels are dropped.

## Duplicates

Removed 46 images (1 exact pixel duplicates, 45 near duplicates: a candidate from dHash or pHash hamming <= 4 or a texture search, confirmed by a Laplacian-texture correlation (32 px grey thumbnail) >= 0.9). The copy from the higher-priority source is kept. Label conflicts (good vs defect copy of one image): 7. Every removal is listed in `duplicates.csv`.

| removed from -> kept in | images |
|---|---|
| aitex->aitex | 2 |
| bdfd9->bdfd9 | 5 |
| itd->itd | 6 |
| mvtec->mvtec | 1 |
| wfdd->wfdd | 15 |
| zd001->zd001 | 17 |

## Synthetic defects

36 synthetic defects (`test/synth_<class>/`, with masks), drawn by `training/fault/dataset/synth.py` on good images held out of train as `synth_base` (listed in the manifest, not written as images), so no synthetic image is a near copy of a train or test image. They measure recall on defect kinds the real sets lack; report them apart from real defects.

| class | images |
|---|---|
| broken_yarn | 12 |
| hole | 12 |
| stain | 12 |

No synthetic defects (too few good images to hold any out): aitex__00, aitex__03, bdfd9__all, itd__type10cam2, itd__type1cam1, itd__type2cam2, itd__type3cam1, itd__type4cam2, itd__type5cam2, itd__type6cam2, itd__type7cam2, itd__type8cam1, itd__type9cam2, texture_ad_cloth__1, texture_ad_cloth__10, texture_ad_cloth__11, texture_ad_cloth__12, texture_ad_cloth__13, texture_ad_cloth__14, texture_ad_cloth__15, texture_ad_cloth__2, texture_ad_cloth__3, texture_ad_cloth__4, texture_ad_cloth__5, texture_ad_cloth__6, texture_ad_cloth__7, texture_ad_cloth__8, texture_ad_cloth__9, zd001__zd001_fd, zd001__zd001_specialized_test_sets.

## Phone-capture copies

1878 images made by `training/fault/dataset/phone_aug.py` (blur, glare, perspective, JPEG, low light, noise, white-balance shift): 320 extra train copies (`train/good/<id>_ph<k>.png`) and 1558 images in the parallel `<category>__phone` categories, which hold one phone-style copy of every train and test image of the clean category (masks warped with the image). Train on a clean category, evaluate on both to report clean vs phone conditions.

## Files

- `<category>/train/good/`, `<category>/test/<class>/`, `<category>/ground_truth/<class>/<id>_mask.png` (binary 0/255, same size as the image)
- `manifest.csv`: id, path, source, category, label (0 good / 1 defect), source_class, unified_class, split (train / test / synth_base), synthetic, phone_aug, sha1 (of the decoded RGB pixels), dhash, orig_path (raw file, `#crop=x0,y0,x1,y1` for crops), licence, width, height, mask
- `stats.json`: every number in this card; `duplicates.csv`: removed duplicates

## Known limitations

- Public sets are lab or line-scan captures; the phone copies only approximate a phone in a factory. Add the team's own photos (`RAW/factory/`) for a real-world test.
- Some sources have no pixel masks (class-folder sets); their defects carry no mask, so pixel metrics only cover images that have one.
- Class mapping is many-to-one and partly a judgement call (see the table above); WFDD's grid_cloth, pink_flower and yellow_cloth only say `defect` (-> `other`).
- Mixed-source sets (Mendeley 663j22s43c) are grouped into categories by image size, which approximates but does not guarantee one fabric per category.
- Skipped while building: blank 12, empty_mask_after_crop 60.
