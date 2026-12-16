# TexPilot fabric-defect dataset

Built by `python -m training.fault.dataset.build` for one-class fabric anomaly detection (train on good images only, per fabric category). MVTec-AD folder layout, readable by `training.fault.data.index_mvtec_layout`.

## Summary

| images | real good | real defect | synthetic | phone copies | train | test | categories | masks |
|---|---|---|---|---|---|---|---|---|
| 42938 | 9250 | 5058 | 3960 | 24670 | 19206 | 23732 | 210 | 13882 |

Seed 2026, max side 1024 px, synthetic per category 40, phone copies per train image 1.

## Intended use and licence

Academic final-year-project research (training and evaluating the TexPilot fault scanner). **Non-commercial only**: it includes sources whose licence forbids commercial use (MVTec AD (carpet, grid), AITEX Fabric Image Database (AFID), Fabric Defects Dataset (Saleem, Mendeley 663j22s43c), CottonFabricImageBD (cotton-blend shop fabric photos), Biodegradable Fabrics Dataset (abaca, hessian, silk, linen, cotton, wool)). Do not redistribute the built dataset: several sources forbid derivatives or require share-alike, so share the build recipe (this card + the builder) and let others fetch the sources themselves. Cite every source used.

## Sources

| id | name | licence | academic | commercial | status | kind | raw items | loaded | after dedupe | kept after caps | priority |
|---|---|---|---|---|---|---|---|---|---|---|---|
| wfdd | WFDD (Woven Fabric Defect Detection) | MIT | yes | yes | indexed | defect | 4101 | 4101 | 3862 | 3862 | 90 |
| mvtec | MVTec AD (carpet, grid) | CC BY-NC-SA 4.0 | yes | no | indexed | defect | 739 | 739 | 731 | 731 | 80 |
| aitex | AITEX Fabric Image Database (AFID) | CC BY-NC-ND 4.0 per Kaggle mirror (CC0 per Dataset Ninja); academic use only | yes | no | indexed | defect | 2423 | 2242 | 2196 | 567 | 78 |
| fabric_stain | Fabric Stain Dataset (Pathirana, Univ. Moratuwa) | CC0 1.0 | yes | yes | indexed | defect | 466 | 466 | 465 | 465 | 76 |
| itd | Industrial Textile Dataset (ITD) | MIT | yes | yes | indexed | defect | 5532 | 5532 | 4688 | 1224 | 74 |
| raw_fabrid | RAW-FABRID: RAW FABRic Image Dataset | CC BY 4.0 | yes | yes | indexed | defect | 709 | 709 | 709 | 502 | 72 |
| fabrid | FabriD: Fabric Defect Detection Dataset | CC BY 4.0 | yes | yes | indexed | defect | 5116 | 5116 | 3221 | 2059 | 60 |
| bdfd9 | BDFD9: Bangladesh-centric fabric defect dataset (9 types) | CC BY 4.0 | yes | yes | indexed | defect | 1088 | 1088 | 1017 | 1017 | 58 |
| fabricspot | FabricSpotDefect | CC BY 4.0 | yes | yes | indexed | defect | 1014 | 1014 | 982 | 536 | 56 |
| dme | Fabric defects (NED University, Mendeley 4fcvnr77sb) | CC BY 4.0 | yes | yes | indexed | defect | 97 | 97 | 97 | 97 | 54 |
| msminhas_fabricdefect | FabricDefect (AnoNet weakly annotated set) | MIT | yes | yes | indexed | defect | 24 | 24 | 24 | 24 | 50 |
| mendeley_663j | Fabric Defects Dataset (Saleem, Mendeley 663j22s43c) | CC BY 4.0 (compilation; one component's licence is unknown) | yes | no | indexed | defect | 4854 | 4673 | 1495 | 773 | 40 |
| annotated_textile_fabric | Annotated Textile Fabric Image Dataset (clean fabric samples) | CC BY 4.0 | yes | yes | indexed | hard_negative | 1760 | 750 | 750 | 750 | 36 |
| cottonfabricimagebd | CottonFabricImageBD (cotton-blend shop fabric photos) | CC BY-NC 3.0 | yes | no | indexed | hard_negative | 1300 | 750 | 488 | 488 | 34 |
| textileclass7 | TextileClass-7 (fabric material photos) | CC BY 4.0 | yes | yes | indexed | hard_negative | 6284 | 750 | 724 | 724 | 32 |
| biodegradable_fabrics | Biodegradable Fabrics Dataset (abaca, hessian, silk, linen, cotton, wool) | CC BY-NC-SA 4.0 | yes | no | indexed | hard_negative | 900 | 750 | 746 | 746 | 30 |

Hard negatives (kind `hard_negative`): clean fabric photos only, no defects. They give good-only categories (train/good + test/good, plus synthetic defects on held-out bases) so the model learns that unfamiliar or patterned fabric is not a defect. Each such source is capped at 750 images at index time, round-robin over its fabrics in a seeded sha1 order.

- **annotated_textile_fabric**: capped from 1760 to 750.
- **biodegradable_fabrics**: capped from 900 to 750; NON-COMMERCIAL (CC BY-NC-SA 4.0).
- **cottonfabricimagebd**: capped from 1300 to 750; NON-COMMERCIAL (CC BY-NC 3.0).
- **textileclass7**: capped from 6284 to 750.

Per-source caps applied after dedupe (round-robin over categories and classes, seeded sha1 order), so no single large source dominates the mix:

| source | images | cap | dropped |
|---|---|---|---|
| aitex | good | 400 | 1629 |
| fabricspot | defect | 500 | 446 |
| fabrid | defect | 1200 | 1162 |
| itd | good | 600 | 3464 |
| mendeley_663j | good | 300 | 722 |
| raw_fabrid | good | 300 | 207 |


Citations:

- **aitex**: Silvestre-Blanes J., Albero-Albero T., Miralles I., Perez-Llorens R., Moreno J. A Public Fabric Database for Defect Detection Methods and Results. AUTEX Research Journal 19(4), 2019. doi:10.2478/aut-2019-0035 (https://www.aitex.es/afid/)
- **annotated_textile_fabric**: Zalutska O. Annotated Textile Fabric Image Dataset. Kaggle, 2026 (olyarnncnn/annotated-textile-fabric-image-dataset). (https://www.kaggle.com/datasets/olyarnncnn/annotated-textile-fabric-image-dataset)
- **bdfd9**: BDFD9: An annotated image dataset of nine fabric defect types collected in Bangladeshi textile and garment factories. Mendeley Data z49cc7zvfc, v3. (https://data.mendeley.com/datasets/z49cc7zvfc)
- **biodegradable_fabrics**: Gutierrez J. Biodegradable Fabrics Dataset. Kaggle (jhamilgutierrez/biodegradable-fabrics-dataset). (https://www.kaggle.com/datasets/jhamilgutierrez/biodegradable-fabrics-dataset)
- **cottonfabricimagebd**: Niloy N.T. et al. CottonFabricImageBD, v2. Mendeley Data 3vc56ddjhw, 2024. doi:10.17632/3vc56ddjhw.2 (Data in Brief, 2024) (https://data.mendeley.com/datasets/3vc56ddjhw/2)
- **dme**: 20250129_Fabric_defects. Mendeley Data 4fcvnr77sb, v1. (https://data.mendeley.com/datasets/4fcvnr77sb/1)
- **fabric_stain**: Pathirana P. Fabric Stain Dataset. Kaggle, 2020 (priemshpathirana/fabric-stain-dataset). (https://www.kaggle.com/datasets/priemshpathirana/fabric-stain-dataset)
- **fabricspot**: FabricSpotDefect: An annotated dataset for identifying spot defects in different fabric types. Mendeley Data 6574nhzm8x, v1 (Data in Brief, 2024). (https://data.mendeley.com/datasets/6574nhzm8x/1)
- **fabrid**: Rahman H., Ahmed S., Islam T., Sardar M.S., Mahzabin N., Arifin K.N., Hasan M. FabriD: Fabric Defect Detection Dataset, v5. Mendeley Data, 2026. doi:10.17632/vncdwps24r.5 (https://data.mendeley.com/datasets/vncdwps24r)
- **itd**: Thomine S., Snoussi H. Industrial Textile Dataset (ITD). Hugging Face SimTho/IndustrialTextileDataset. (https://huggingface.co/datasets/SimTho/IndustrialTextileDataset)
- **mendeley_663j**: Saleem S. Fabric Defects Dataset, v3. Mendeley Data, 2024. doi:10.17632/663j22s43c.3 (https://data.mendeley.com/datasets/663j22s43c/3)
- **msminhas_fabricdefect**: Minhas M.S., Zelek J. AnoNet: Weakly Supervised Anomaly Detection in Textured Surfaces. arXiv:1911.10608, 2019 (github.com/msminhas93/FabricDefect). (https://github.com/msminhas93/FabricDefect)
- **mvtec**: Bergmann P., Fauser M., Sattlegger D., Steger C. MVTec AD - A Comprehensive Real-World Dataset for Unsupervised Anomaly Detection. CVPR 2019. (https://www.mvtec.com/company/research/datasets/mvtec-ad)
- **raw_fabrid**: RAW-FABRID: RAW FABRic Image Dataset for defect detection. Mendeley Data db6g85xsyg, v1. (https://data.mendeley.com/datasets/db6g85xsyg)
- **textileclass7**: TextileClass-7: Dataset for Fabric Material Classification, v2. Mendeley Data m2h53zr39s, 2026. doi:10.17632/m2h53zr39s.2 (https://data.mendeley.com/datasets/m2h53zr39s/2)
- **wfdd**: Chen Q., Luo H., Lv C., Zhang Z. A Unified Anomaly Synthesis Strategy with Gradient Ascent for Industrial Anomaly Detection and Localization. ECCV 2024. (https://github.com/cqylunlun/GLASS)

Raw layout and what was verified about it:

- **aitex**: NODefect_images/<sub>/nnnn_000_ff.png, Defect_images/nnnn_ddd_ff.png, Mask_images/nnnn_ddd_ff_mask.png (+_mask1/_mask2); 4096x256 strips cut into 256x256. Verified: defect codes from Table 1 of the AUTEX paper; Defect_images/ and Mask_images/ on the Kaggle file list; folders as already read by training/fault/data.py.
- **annotated_textile_fabric**: FabricsCompositionDataset/FabricsCompositionDataset/<sample>/<sample>.txt + <sample>/{1,2,...}/<timestamp>.jpg; one category per sample, at most 40 photos each. Verified: Kaggle API view (CC BY 4.0, 12,724 images, 44 samples) + first file-list page. Download: 12 GB Kaggle mount.
- **bdfd9**: {train,valid,test}/{images,labels,labels_seg} YOLO (polygons preferred) + yaml. Verified: Mendeley public API (folders/<version> + files?folder_id=) listed by the research worker; file GETs not testable from the build container; inner layout from the dataset description. Download: 771 MB zip.
- **biodegradable_fabrics**: layout not listed: fabric = nearest folder or file name naming a fibre; 2560x1440 USB-camera photos at near/mid/far focus. Verified: Kaggle API view only (licence, description).
- **cottonfabricimagebd**: Original/<NNcotton>/*.jpg (13 blends x 100, 900x1200 Samsung phone photos); Augmented/ is neither downloaded nor indexed. Verified: Mendeley public API (folders/<version> + files?folder_id=) listed by the research worker; file GETs not testable from the build container.
- **dme**: Dataset/{broken thread, damage, holes, non defective, Stain}/*.jpg (1920x1080). Verified: Mendeley public API (folders/<version> + files?folder_id=) listed by the research worker; file GETs not testable from the build container.
- **fabric_stain**: class folders defect_free/ and stain/ (1920x1080 photos); box txt files in annotations/ are ignored. Verified: licence and annotations/{defect_free,stain}/ from the Kaggle API; image folder names not seen (generic tree indexer).
- **fabricspot**: FabricSpotDefect/Orginal/{train,valid,test}/ Roboflow COCO (416x416); the Augmented/ folder is skipped (augmented copies would leak). Verified: Mendeley public API (folders/<version> + files?folder_id=) listed by the research worker; file GETs not testable from the build container.
- **fabrid**: 'Fabric Defect Detection & Segmentation (Original Data)'/{Defect Free, Hole Defect, Missing Yarn Defect, Needle Mark Defect, Stain Defect}/*.jpg and a Roboflow YOLO-seg export {train,valid,test}/{images,labels} + data.yaml. Verified: Mendeley public API (folders/<version> + files?folder_id=) listed by the research worker; file GETs not testable from the build container; classes, counts and licence from the dataset page.
- **itd**: <typeXcamY>/{train/good,test/good,test/anomaly} for 10 fabrics; no masks. Verified: HF API + README (categories and counts); top folder inside the zip not seen.
- **mendeley_663j**: 'Fabric Defect Dataset'/{defect free, hole, horizontal, lines, stain, Vertical}/; merges AITEX, two Univ. Moratuwa sets and Peng et al.: fabric is guessed per file from its name pattern and size. Verified: Mendeley API folder list and the Kaggle mirror's file list (research worker).
- **msminhas_fabricdefect**: FabricDataset/Images/Fabric<N>.jpg (24, 512x512 RGB) + FabricDataset/Masks/Fabric<N>.png (RGBA, white rectangle over the defect). Verified: git clone of commit 4407a2986c36 read in the build container (24 images, 24 masks, MIT LICENSE); the codeload zip URL was not fetchable there. Download: about 10 MB.
- **mvtec**: <root>/{carpet,grid}/{train/good,test/<cls>,ground_truth/<cls>/<stem>_mask.png}. Verified: standard MVTec AD layout (as read by training/fault/data.py).
- **raw_fabrid**: images/*.png (1792x1024 grey) + masks/*.png for defective images; the MVTec/ patch folder is ignored (patches of the same images). Verified: Mendeley public API (folders/<version> + files?folder_id=) listed by the research worker; file GETs not testable from the build container. Download: 4.13 GB zip.
- **textileclass7**: 'Fabric Classification.v2.zip': Roboflow classification export, {train,valid,test}/<material>/ or _classes.csv; 7 materials. Verified: Mendeley public API (folders/<version> + files?folder_id=) listed by the research worker; file GETs not testable from the build container; inner layout not seen. Download: 61 MB zip.
- **wfdd**: WFDD/<fabric>/{train/good,test/good,test/<cls>,ground_truth/<cls>/<stem>_mask.png} for fabric in grey_cloth, grid_cloth, pink_flower, yellow_cloth. Verified: GLASS README + shell/run-wfdd.sh + datasets/mvtec.py (the MVTec reader is used for WFDD); grey_cloth test folders (contaminated, flecked, line, string) from the team's frozen WFDD split and the Kaggle file list.

## Counts per category

| category | source | eval only | train good | test good | test real defect | test synthetic | synth_base (held out) |
|---|---|---|---|---|---|---|---|
| aitex__00 | aitex | no | 74 | 17 | 9 | 40 | 4 |
| aitex__00__phone | aitex | no | 37 | 17 | 9 | 40 | 0 |
| aitex__01 | aitex | no | 72 | 17 | 27 | 40 | 4 |
| aitex__01__phone | aitex | no | 36 | 17 | 27 | 40 | 0 |
| aitex__02 | aitex | no | 72 | 17 | 26 | 40 | 4 |
| aitex__02__phone | aitex | no | 36 | 17 | 26 | 40 | 0 |
| aitex__03 | aitex | no | 72 | 17 | 85 | 40 | 4 |
| aitex__03__phone | aitex | no | 36 | 17 | 85 | 40 | 0 |
| aitex__04 | aitex | no | 72 | 17 | 12 | 40 | 4 |
| aitex__04__phone | aitex | no | 36 | 17 | 12 | 40 | 0 |
| aitex__05 | aitex | no | 72 | 17 | 1 | 40 | 4 |
| aitex__05__phone | aitex | no | 36 | 17 | 1 | 40 | 0 |
| aitex__06 | aitex | no | 72 | 17 | 7 | 40 | 4 |
| aitex__06__phone | aitex | no | 36 | 17 | 7 | 40 | 0 |
| annotated_textile_fabric__00547_780605 | annotated_textile_fabric | no | 24 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__00547_780605__phone | annotated_textile_fabric | no | 12 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__00547_880100 | annotated_textile_fabric | no | 24 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__00547_880100__phone | annotated_textile_fabric | no | 12 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__00547_880206 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__00547_880206__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__312l_l165 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__312l_l165__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__5412q_00_musel | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__5412q_00_musel__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__5612a_00_preola | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__5612a_00_preola__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__69705 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__69705__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__70012_782102 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__70012_782102__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__70612_672901 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__70612_672901__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__8419_1475 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__8419_1475__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__8421_5007 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__8421_5007__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__8426_1975 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__8426_1975__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__8435_1475 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__8435_1475__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__8444_1975 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__8444_1975__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__8519 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__8519__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__8523_1100 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__8523_1100__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__8523_1475 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__8523_1475__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__8526_1475 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__8526_1475__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__8537_1475 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__8537_1475__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__8539_1475 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__8539_1475__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__9274_500 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__9274_500__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__aruba | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__aruba__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__ch_6862_110115 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__ch_6862_110115__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__ch_6862_1315 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__ch_6862_1315__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__ch_6862_2123 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__ch_6862_2123__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__d023_6390 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__d023_6390__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__d023_8197 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__d023_8197__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__f_25799_hauteur | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__f_25799_hauteur__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__jaunty_a_68791 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__jaunty_a_68791__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__lucy_print_la1301 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__lucy_print_la1301__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__mf_4040 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__mf_4040__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__nemesi_print_la1298 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__nemesi_print_la1298__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__paco_joy_twin_la1660 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__paco_joy_twin_la1660__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__paco_plain_la1302 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__paco_plain_la1302__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__pne_4040 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__pne_4040__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__pse_5070 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__pse_5070__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__r149_1297 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__r149_1297__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__sharm_a | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__sharm_a__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__t353110 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__t353110__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__tulle_99936 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__tulle_99936__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__y7201_00257 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__y7201_00257__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__y7201_00260 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__y7201_00260__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__y7201_00263 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__y7201_00263__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| annotated_textile_fabric__y7202_00258 | annotated_textile_fabric | no | 22 | 5 | 0 | 40 | 1 |
| annotated_textile_fabric__y7202_00258__phone | annotated_textile_fabric | no | 11 | 5 | 0 | 40 | 0 |
| bdfd9__all | bdfd9 | yes | 0 | 2 | 1015 | 0 | 0 |
| bdfd9__all__phone | bdfd9 | yes | 0 | 2 | 1015 | 0 | 0 |
| biodegradable_fabrics__abaca | biodegradable_fabrics | no | 164 | 38 | 0 | 40 | 5 |
| biodegradable_fabrics__abaca__phone | biodegradable_fabrics | no | 82 | 38 | 0 | 40 | 0 |
| biodegradable_fabrics__cotton | biodegradable_fabrics | no | 164 | 38 | 0 | 40 | 5 |
| biodegradable_fabrics__cotton__phone | biodegradable_fabrics | no | 82 | 38 | 0 | 40 | 0 |
| biodegradable_fabrics__hessian | biodegradable_fabrics | no | 164 | 38 | 0 | 40 | 5 |
| biodegradable_fabrics__hessian__phone | biodegradable_fabrics | no | 82 | 38 | 0 | 40 | 0 |
| biodegradable_fabrics__linen | biodegradable_fabrics | no | 164 | 38 | 0 | 40 | 5 |
| biodegradable_fabrics__linen__phone | biodegradable_fabrics | no | 82 | 38 | 0 | 40 | 0 |
| biodegradable_fabrics__silk | biodegradable_fabrics | no | 164 | 38 | 0 | 40 | 5 |
| biodegradable_fabrics__silk__phone | biodegradable_fabrics | no | 82 | 38 | 0 | 40 | 0 |
| biodegradable_fabrics__wool | biodegradable_fabrics | no | 160 | 36 | 0 | 40 | 5 |
| biodegradable_fabrics__wool__phone | biodegradable_fabrics | no | 80 | 36 | 0 | 40 | 0 |
| cottonfabricimagebd__30cotton | cottonfabricimagebd | no | 50 | 11 | 0 | 40 | 2 |
| cottonfabricimagebd__30cotton__phone | cottonfabricimagebd | no | 25 | 11 | 0 | 40 | 0 |
| cottonfabricimagebd__40cotton | cottonfabricimagebd | no | 46 | 10 | 0 | 40 | 2 |
| cottonfabricimagebd__40cotton__phone | cottonfabricimagebd | no | 23 | 10 | 0 | 40 | 0 |
| cottonfabricimagebd__50cotton | cottonfabricimagebd | no | 42 | 10 | 0 | 40 | 2 |
| cottonfabricimagebd__50cotton__phone | cottonfabricimagebd | no | 21 | 10 | 0 | 40 | 0 |
| cottonfabricimagebd__53cotton | cottonfabricimagebd | no | 64 | 15 | 0 | 40 | 3 |
| cottonfabricimagebd__53cotton__phone | cottonfabricimagebd | no | 32 | 15 | 0 | 40 | 0 |
| cottonfabricimagebd__58cotton | cottonfabricimagebd | no | 40 | 10 | 0 | 40 | 2 |
| cottonfabricimagebd__58cotton__phone | cottonfabricimagebd | no | 20 | 10 | 0 | 40 | 0 |
| cottonfabricimagebd__60cotton | cottonfabricimagebd | no | 62 | 14 | 0 | 40 | 3 |
| cottonfabricimagebd__60cotton__phone | cottonfabricimagebd | no | 31 | 14 | 0 | 40 | 0 |
| cottonfabricimagebd__63cotton | cottonfabricimagebd | no | 26 | 6 | 0 | 40 | 1 |
| cottonfabricimagebd__63cotton__phone | cottonfabricimagebd | no | 13 | 6 | 0 | 40 | 0 |
| cottonfabricimagebd__65cotton | cottonfabricimagebd | no | 42 | 10 | 0 | 40 | 2 |
| cottonfabricimagebd__65cotton__phone | cottonfabricimagebd | no | 21 | 10 | 0 | 40 | 0 |
| cottonfabricimagebd__66cotton | cottonfabricimagebd | no | 36 | 8 | 0 | 40 | 1 |
| cottonfabricimagebd__66cotton__phone | cottonfabricimagebd | no | 18 | 8 | 0 | 40 | 0 |
| cottonfabricimagebd__80cotton | cottonfabricimagebd | no | 70 | 16 | 0 | 40 | 3 |
| cottonfabricimagebd__80cotton__phone | cottonfabricimagebd | no | 35 | 16 | 0 | 40 | 0 |
| cottonfabricimagebd__95cotton | cottonfabricimagebd | no | 46 | 11 | 0 | 40 | 2 |
| cottonfabricimagebd__95cotton__phone | cottonfabricimagebd | no | 23 | 11 | 0 | 40 | 0 |
| cottonfabricimagebd__98cotton | cottonfabricimagebd | no | 66 | 15 | 0 | 40 | 3 |
| cottonfabricimagebd__98cotton__phone | cottonfabricimagebd | no | 33 | 15 | 0 | 40 | 0 |
| cottonfabricimagebd__99cotton | cottonfabricimagebd | no | 40 | 9 | 0 | 40 | 2 |
| cottonfabricimagebd__99cotton__phone | cottonfabricimagebd | no | 20 | 9 | 0 | 40 | 0 |
| dme__all | dme | no | 22 | 5 | 80 | 40 | 1 |
| dme__all__phone | dme | no | 11 | 5 | 80 | 40 | 0 |
| fabric_stain__s1984x1488 | fabric_stain | no | 88 | 20 | 397 | 40 | 4 |
| fabric_stain__s1984x1488__phone | fabric_stain | no | 44 | 20 | 397 | 40 | 0 |
| fabricspot__all | fabricspot | no | 46 | 11 | 500 | 40 | 2 |
| fabricspot__all__phone | fabricspot | no | 23 | 11 | 500 | 40 | 0 |
| fabrid__all | fabrid | no | 1192 | 258 | 1200 | 40 | 5 |
| fabrid__all__phone | fabrid | no | 596 | 258 | 1200 | 40 | 0 |
| itd__type10cam2 | itd | no | 76 | 18 | 64 | 40 | 4 |
| itd__type10cam2__phone | itd | no | 38 | 18 | 64 | 40 | 0 |
| itd__type1cam1 | itd | no | 76 | 18 | 86 | 40 | 4 |
| itd__type1cam1__phone | itd | no | 38 | 18 | 86 | 40 | 0 |
| itd__type2cam2 | itd | no | 76 | 18 | 38 | 40 | 4 |
| itd__type2cam2__phone | itd | no | 38 | 18 | 38 | 40 | 0 |
| itd__type3cam1 | itd | no | 76 | 18 | 47 | 40 | 4 |
| itd__type3cam1__phone | itd | no | 38 | 18 | 47 | 40 | 0 |
| itd__type4cam2 | itd | no | 76 | 18 | 10 | 40 | 4 |
| itd__type4cam2__phone | itd | no | 38 | 18 | 10 | 40 | 0 |
| itd__type5cam2 | itd | no | 76 | 18 | 80 | 40 | 4 |
| itd__type5cam2__phone | itd | no | 38 | 18 | 80 | 40 | 0 |
| itd__type6cam2 | itd | no | 76 | 18 | 72 | 40 | 4 |
| itd__type6cam2__phone | itd | no | 38 | 18 | 72 | 40 | 0 |
| itd__type7cam2 | itd | no | 76 | 18 | 112 | 40 | 4 |
| itd__type7cam2__phone | itd | no | 38 | 18 | 112 | 40 | 0 |
| itd__type8cam1 | itd | no | 76 | 18 | 67 | 40 | 4 |
| itd__type8cam1__phone | itd | no | 38 | 18 | 67 | 40 | 0 |
| itd__type9cam2 | itd | no | 76 | 18 | 48 | 40 | 4 |
| itd__type9cam2__phone | itd | no | 38 | 18 | 48 | 40 | 0 |
| mendeley_663j__exp | mendeley_663j | yes | 0 | 0 | 3 | 0 | 0 |
| mendeley_663j__exp__phone | mendeley_663j | yes | 0 | 0 | 3 | 0 | 0 |
| mendeley_663j__moratuwa | mendeley_663j | yes | 0 | 0 | 157 | 0 | 0 |
| mendeley_663j__moratuwa__phone | mendeley_663j | yes | 0 | 0 | 157 | 0 | 0 |
| mendeley_663j__s1280x720 | mendeley_663j | yes | 0 | 0 | 67 | 0 | 0 |
| mendeley_663j__s1280x720__phone | mendeley_663j | yes | 0 | 0 | 67 | 0 | 0 |
| mendeley_663j__s2446x1000 | mendeley_663j | no | 410 | 90 | 0 | 40 | 5 |
| mendeley_663j__s2446x1000__phone | mendeley_663j | no | 205 | 90 | 0 | 40 | 0 |
| mendeley_663j__s640x360 | mendeley_663j | yes | 0 | 0 | 246 | 0 | 0 |
| mendeley_663j__s640x360__phone | mendeley_663j | yes | 0 | 0 | 246 | 0 | 0 |
| msminhas_fabricdefect__all | msminhas_fabricdefect | yes | 0 | 0 | 24 | 0 | 0 |
| msminhas_fabricdefect__all__phone | msminhas_fabricdefect | yes | 0 | 0 | 24 | 0 | 0 |
| mvtec__carpet | mvtec | no | 422 | 92 | 89 | 40 | 5 |
| mvtec__carpet__phone | mvtec | no | 211 | 92 | 89 | 40 | 0 |
| mvtec__grid | mvtec | no | 378 | 83 | 57 | 40 | 5 |
| mvtec__grid__phone | mvtec | no | 189 | 83 | 57 | 40 | 0 |
| raw_fabrid__all | raw_fabrid | no | 410 | 90 | 202 | 40 | 5 |
| raw_fabrid__all__phone | raw_fabrid | no | 205 | 90 | 202 | 40 | 0 |
| textileclass7__cotton | textileclass7 | no | 140 | 32 | 0 | 40 | 5 |
| textileclass7__cotton__phone | textileclass7 | no | 70 | 32 | 0 | 40 | 0 |
| textileclass7__cotton_mixed | textileclass7 | no | 136 | 32 | 0 | 40 | 5 |
| textileclass7__cotton_mixed__phone | textileclass7 | no | 68 | 32 | 0 | 40 | 0 |
| textileclass7__denim | textileclass7 | no | 140 | 32 | 0 | 40 | 5 |
| textileclass7__denim__phone | textileclass7 | no | 70 | 32 | 0 | 40 | 0 |
| textileclass7__polyester | textileclass7 | no | 128 | 30 | 0 | 40 | 5 |
| textileclass7__polyester__phone | textileclass7 | no | 64 | 30 | 0 | 40 | 0 |
| textileclass7__silk | textileclass7 | no | 132 | 30 | 0 | 40 | 5 |
| textileclass7__silk__phone | textileclass7 | no | 66 | 30 | 0 | 40 | 0 |
| textileclass7__viscose | textileclass7 | no | 128 | 29 | 0 | 40 | 5 |
| textileclass7__viscose__phone | textileclass7 | no | 64 | 29 | 0 | 40 | 0 |
| textileclass7__wool | textileclass7 | no | 140 | 32 | 0 | 40 | 5 |
| textileclass7__wool__phone | textileclass7 | no | 70 | 32 | 0 | 40 | 0 |
| wfdd__grey_cloth | wfdd | no | 422 | 93 | 59 | 40 | 5 |
| wfdd__grey_cloth__phone | wfdd | no | 211 | 93 | 59 | 40 | 0 |
| wfdd__grid_cloth | wfdd | no | 2896 | 623 | 55 | 40 | 5 |
| wfdd__grid_cloth__phone | wfdd | no | 1448 | 623 | 55 | 40 | 0 |
| wfdd__pink_flower | wfdd | no | 420 | 92 | 21 | 40 | 5 |
| wfdd__pink_flower__phone | wfdd | no | 210 | 92 | 21 | 40 | 0 |
| wfdd__yellow_cloth | wfdd | no | 1306 | 282 | 95 | 40 | 5 |
| wfdd__yellow_cloth__phone | wfdd | no | 653 | 282 | 95 | 40 | 0 |

## Counts per source, split and class (real images only)

| source | split | class | images |
|---|---|---|---|
| aitex | synth_base | good | 28 |
| aitex | test | broken_yarn | 93 |
| aitex | test | contamination | 30 |
| aitex | test | fold_crease | 5 |
| aitex | test | good | 119 |
| aitex | test | misweave | 21 |
| aitex | test | slub_knot | 18 |
| aitex | train | good | 253 |
| annotated_textile_fabric | synth_base | good | 44 |
| annotated_textile_fabric | test | good | 220 |
| annotated_textile_fabric | train | good | 486 |
| bdfd9 | test | broken_yarn | 116 |
| bdfd9 | test | contamination | 190 |
| bdfd9 | test | good | 2 |
| bdfd9 | test | hole | 82 |
| bdfd9 | test | misweave | 313 |
| bdfd9 | test | slub_knot | 228 |
| bdfd9 | test | stain | 86 |
| biodegradable_fabrics | synth_base | good | 30 |
| biodegradable_fabrics | test | good | 226 |
| biodegradable_fabrics | train | good | 490 |
| cottonfabricimagebd | synth_base | good | 28 |
| cottonfabricimagebd | test | good | 145 |
| cottonfabricimagebd | train | good | 315 |
| dme | synth_base | good | 1 |
| dme | test | broken_yarn | 20 |
| dme | test | good | 5 |
| dme | test | hole | 40 |
| dme | test | stain | 20 |
| dme | train | good | 11 |
| fabric_stain | synth_base | good | 4 |
| fabric_stain | test | good | 20 |
| fabric_stain | test | stain | 397 |
| fabric_stain | train | good | 44 |
| fabricspot | synth_base | good | 2 |
| fabricspot | test | good | 11 |
| fabricspot | test | stain | 500 |
| fabricspot | train | good | 23 |
| fabrid | synth_base | good | 5 |
| fabrid | test | broken_yarn | 400 |
| fabrid | test | good | 258 |
| fabrid | test | hole | 400 |
| fabrid | test | stain | 400 |
| fabrid | train | good | 596 |
| itd | synth_base | good | 40 |
| itd | test | good | 180 |
| itd | test | other | 624 |
| itd | train | good | 380 |
| mendeley_663j | synth_base | good | 5 |
| mendeley_663j | test | fold_crease | 137 |
| mendeley_663j | test | good | 90 |
| mendeley_663j | test | hole | 164 |
| mendeley_663j | test | misweave | 172 |
| mendeley_663j | train | good | 205 |
| msminhas_fabricdefect | test | other | 24 |
| mvtec | synth_base | good | 10 |
| mvtec | test | broken_yarn | 12 |
| mvtec | test | contamination | 58 |
| mvtec | test | good | 175 |
| mvtec | test | hole | 34 |
| mvtec | test | misweave | 12 |
| mvtec | test | stain | 30 |
| mvtec | train | good | 400 |
| raw_fabrid | synth_base | good | 5 |
| raw_fabrid | test | good | 90 |
| raw_fabrid | test | other | 202 |
| raw_fabrid | train | good | 205 |
| textileclass7 | synth_base | good | 35 |
| textileclass7 | test | good | 217 |
| textileclass7 | train | good | 472 |
| wfdd | synth_base | good | 20 |
| wfdd | test | contamination | 36 |
| wfdd | test | fold_crease | 9 |
| wfdd | test | good | 1090 |
| wfdd | test | other | 171 |
| wfdd | test | stain | 14 |
| wfdd | train | good | 2522 |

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
| bdfd9 | DropStitch | broken_yarn |
| bdfd9 | Hole | hole |
| bdfd9 | Horizontal LineMark | misweave |
| bdfd9 | Knot | slub_knot |
| bdfd9 | Oil Spot | stain |
| bdfd9 | Setup | misweave |
| bdfd9 | Slub | slub_knot |
| bdfd9 | Vertical LineMark | misweave |
| bdfd9 | Yarn Dust | contamination |
| dme | Stain | stain |
| dme | broken thread | broken_yarn |
| dme | damage | hole |
| dme | holes | hole |
| fabric_stain | stain | stain |
| fabricspot | spot | stain |
| fabrid | Hole Defect | hole |
| fabrid | Missing Yarn Defect | broken_yarn |
| fabrid | Needle Mark Defect | hole |
| fabrid | Stain Defect | stain |
| fabrid | hole Defect | hole |
| fabrid | missing yarn Defect | broken_yarn |
| fabrid | stain Defect | stain |
| itd | anomaly | other |
| mendeley_663j | Vertical | misweave |
| mendeley_663j | hole | hole |
| mendeley_663j | horizontal | misweave |
| mendeley_663j | lines | fold_crease |
| mendeley_663j | stain | stain |
| msminhas_fabricdefect | defect | other |
| mvtec | bent | misweave |
| mvtec | broken | broken_yarn |
| mvtec | color | stain |
| mvtec | cut | hole |
| mvtec | glue | stain |
| mvtec | hole | hole |
| mvtec | metal_contamination | contamination |
| mvtec | thread | contamination |
| raw_fabrid | defect | other |
| wfdd | contaminated | contamination |
| wfdd | defect | other |
| wfdd | flecked | stain |
| wfdd | line | fold_crease |
| wfdd | string | contamination |

No source name fell back to `other`.

## Split rules

- Category = `<source>__<fabric>`. Every good image is in exactly one split.
- Good images: 70% train / 30% test, ordered by a seeded hash of the pixel sha1 (stable across reruns).
- A category with fewer than 8 good images is **eval only**: all its good images are in test and its train/good folder is empty. Eval-only: bdfd9__all, mendeley_663j__exp, mendeley_663j__moratuwa, mendeley_663j__s1280x720, mendeley_663j__s640x360, msminhas_fabricdefect__all.
- Every real defect is in test. A calibration split is carved from train at load time by `training/fault/data.py`, so the builder writes only train/test.
- Long AITEX-style strips (aspect >= 4) are cut into square crops; a defect crop holds >= 16 mask pixels, crops of defect strips without mask pixels are dropped.

## Duplicates

Removed 6606 images (2812 exact pixel duplicates, 3378 near duplicates: a candidate from dHash or pHash hamming <= 4 or a texture search, confirmed by a Laplacian-texture correlation (32 px grey thumbnail) >= 0.9). The copy from the higher-priority source is kept. Label conflicts (good vs defect copy of one image): 187. Every removal is listed in `duplicates.csv`.

| removed from -> kept in | images |
|---|---|
| aitex->aitex | 46 |
| bdfd9->bdfd9 | 71 |
| biodegradable_fabrics->biodegradable_fabrics | 4 |
| cottonfabricimagebd->cottonfabricimagebd | 262 |
| fabric_stain->fabric_stain | 1 |
| fabricspot->fabricspot | 30 |
| fabricspot->fabrid | 2 |
| fabrid->fabrid | 1895 |
| itd->itd | 844 |
| mendeley_663j->aitex | 2075 |
| mendeley_663j->fabric_stain | 466 |
| mendeley_663j->fabrid | 104 |
| mendeley_663j->mendeley_663j | 533 |
| mvtec->mvtec | 8 |
| textileclass7->fabrid | 16 |
| textileclass7->textileclass7 | 10 |
| wfdd->wfdd | 239 |

## Synthetic defects

3960 synthetic defects (`test/synth_<class>/`, with masks), drawn by `training/fault/dataset/synth.py` on good images held out of train as `synth_base` (listed in the manifest, not written as images), so no synthetic image is a near copy of a train or test image. They measure recall on defect kinds the real sets lack; report them apart from real defects.

| class | images |
|---|---|
| broken_yarn | 594 |
| contamination | 495 |
| fold_crease | 495 |
| hole | 594 |
| misweave | 594 |
| slub_knot | 594 |
| stain | 594 |

No synthetic defects (too few good images to hold any out): bdfd9__all, mendeley_663j__exp, mendeley_663j__moratuwa, mendeley_663j__s1280x720, mendeley_663j__s640x360, msminhas_fabricdefect__all.

## Phone-capture copies

24670 images made by `training/fault/dataset/phone_aug.py` (blur, glare, perspective, JPEG, low light, noise, white-balance shift): 6402 extra train copies (`train/good/<id>_ph<k>.png`) and 18268 images in the parallel `<category>__phone` categories, which hold one phone-style copy of every train and test image of the clean category (masks warped with the image). Train on a clean category, evaluate on both to report clean vs phone conditions.

## Files

- `<category>/train/good/`, `<category>/test/<class>/`, `<category>/ground_truth/<class>/<id>_mask.png` (binary 0/255, same size as the image)
- `manifest.csv`: id, path, source, category, label (0 good / 1 defect), source_class, unified_class, split (train / test / synth_base), synthetic, phone_aug, sha1 (of the decoded RGB pixels), dhash, orig_path (raw file, `#crop=x0,y0,x1,y1` for crops), licence, width, height, mask
- `stats.json`: every number in this card; `duplicates.csv`: removed duplicates

## Known limitations

- Public sets are lab or line-scan captures; the phone copies only approximate a phone in a factory. Add the team's own photos (`RAW/factory/`) for a real-world test.
- Some sources have no pixel masks (class-folder sets); their defects carry no mask, so pixel metrics only cover images that have one.
- Class mapping is many-to-one and partly a judgement call (see the table above); WFDD's grid_cloth, pink_flower and yellow_cloth only say `defect` (-> `other`).
- Mixed-source sets (Mendeley 663j22s43c) are grouped into categories by image size, which approximates but does not guarantee one fabric per category.
- Skipped while building: blank 362, empty_mask_after_crop 333.
