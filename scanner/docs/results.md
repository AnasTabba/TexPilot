# TexPilot results

The structure and fibre benchmarks use the TextileNet catalogue test split. The tables below identify other image sources separately.

## Fabric structure

| Model | Test macro F1 | Test top-1 accuracy | Test n | Evidence |
|---|---:|---:|---:|---|
| Frozen DINOv2 ViT-B/14 linear probe, mean ± SD over 3 seeds | 0.5449 ± 0.0019 | 74.48% ± 0.03% | 40,970 per seed | `runs/fabric/probe_dinov2_vitb14/seed*/test_metrics.json` |
| Scanner-v8 DINOv2 linear structure head | 0.5428 | 74.45% | 40,970 | `models/scanner-v8/bundle.json` |
| Scanner-v8 installed SigLIP Head A, 24 classes | 0.7666 | 82.22% | 24,303 | `models/scanner-v8/head_a/head.json` |

## Fibre

| Model | Test macro F1 | Test top-1 accuracy | Test n | Evidence |
|---|---:|---:|---:|---|
| Frozen DINOv2 ViT-B/14 linear probe, mean ± SD over 3 seeds, 33 classes | 0.3530 ± 0.0020 | 58.45% ± 0.04% | 47,805 per seed | `runs/fibre/probe_dinov2_vitb14/seed*/test_metrics.json` |
| Scanner-v8 fibre-family head, 3 classes | 0.7326 | 74.47% | 47,805 | `models/scanner-v8/bundle.json` |

The 27-class DINOv2 structure head and the 24-class installed Head A are different models and test sets; their figures should not be combined. Class lists and metric definitions are in the cited model artifacts.

## Composition from the photo (installed `models/custom/mix`, 18 Nov 2026)

Shop product photos from 21 Shopify stores, labels from each product's stated composition,
split by product (70/15/15). Test: 5,954 photos of 1,560 products never seen in training.
Old = the previous 19-class mix head, its answers mapped to the same groups.

| Model | Test macro F1 | Test top-1 | Polyester F1 | Answers given | Right when answering |
|---|---:|---:|---:|---:|---:|
| Previous mix head | 0.395 | 56.1% | 0.529 | 44.1% | 64.9% |
| Installed 8-group head | **0.714** | **76.3%** | **0.719** | 53.2% | 91.1% |

Per group F1: nylon 0.84, acrylic 0.82, cotton 0.82, linen 0.74, polyester 0.72, wool 0.71,
cotton/polyester 0.67, viscose 0.39. Evidence: `runs/kaggle/mix_groups/refit_linen/mix_groups_results.json`.
Shop labels were not hand-checked, and these are catalogue photos, not phone photos.

## Fabric type on Pakistani shop photos (`local_fabric_pk`; the scanner serves the 16 Dec head from `models/pk-fabric-v1`)

Catalogue photos from Pakistani shops, labels from each listing's shirt fabric, split by product
(70/15/15). Each product's test crops are averaged. Same served v8 encoder; only the linear head
changes. Shop labels were not hand-checked; catalogue photos, not phone photos.

| Run | Photos (used) | Classes | Test products | New head macro F1 | Top-1 | Installed head macro F1 / top-1 |
|---|---:|---:|---:|---:|---:|---:|
| 16 Dec, 5 shops | 32,109 | 15 | 895 | 0.567 | 61.8% | 0.258 / 32.3% |
| 21 Dec, 16 shops | 105,492 (56,961, at most 3,000 per fabric) | 24 | 1,825 | **0.572** | **58.8%** | 0.205 / 27.6% |
| 21 Dec, same photos, encoder's last 6 blocks fine-tuned | 105,492 (56,961) | 24 | 1,825 | **0.594** | **61.6%** | 0.205 / 27.6% |

The two runs have different classes and test products, so compare each with the installed head on
the same photos, not with each other. 21 Dec, on fabrics the installed head also knows: installed
0.404 / 41.2%, new 0.653 / 61.5%. The new head answers 16.9% of products and is right 90.0% of the
time when it does. Most mix-ups are between look-alike fabrics: organza, net and chiffon; khaddar
and karandi; jacquard and dobby; cambric and lawn. Merging those four pairs or groups gives 65.9%
top-1. Weakest (F1): marina 0.38, viscose 0.38, satin 0.39, georgette 0.35.

Fine-tuning the last 6 of the encoder's blocks (3 epochs, 138 GPU minutes, epoch picked on
validation) adds 0.03 macro F1 and 2.8 points of top-1 over a linear head on frozen features
in the same run (0.562 / 58.7% there), and answers twice as many products (34.5% against 17.7%)
at the same 89% right when answering. It helps satin, marina, net, velvet and linen most, and
georgette loses (0.35 to 0.11, few test products). Validation stopped improving after epoch 2
(0.621). Serving it needs the tuned blocks, not only a head, so the scanner does not use it yet.
Evidence: `scanner/docs/pk-fabric/20261221-045357-train-full/`. Evidence:
`scanner/docs/pk-fabric/20261220-224115-train-full/` (earlier run: `20261216-171343-train-full/`).

Served when `make pk-fabric` has fetched `models/pk-fabric-v1` (`TEXPILOT_FABRIC_TYPE_HEAD`;
services/vision/fabric_type.py), else `local_fabric` answers as before. The scan API reports it
as `fabric_type`; on the 85% of products where the head declines, `answered` is false and the
label is null (not sure), never a forced guess.

## Fault check (served `models/fault-wfdd-v1`)

WFDD test split, 444 photos (241 defect, 203 good), with the served rule (fixed threshold
0.118 on WFDD-like fabric; per-photo relative rule otherwise).

| Measure | Value |
|---|---:|
| Macro F1 (good and defect) | **0.871** |
| Accuracy | **87.16%** |
| Defect F1 | 0.876 |
| Defect recall | 83.8% |
| False alarms per 1,000 good | 88.7 (all from pink_flower) |
| Historical image AUROC (peak score, not recomputed) | 0.972 |

The 15 Dec 2026 replay used the installed detector on the full WFDD test images. Macro F1 was
0.927 for grid_cloth, 0.921 for yellow_cloth, 0.870 for grey_cloth and 0.597 for pink_flower.
Of 241 defective images it flagged 202 and missed 39. Of 203 good images it flagged 18.
All 444 used the trained reference. The unlabelled upload study below mainly used the
`self_relative` fallback. Real-garment fault accuracy remains unknown.

## Cutting around faults

Each WFDD laboratory image represents a simulated sheet. Each rectangular blank spans 22%
of image width and 29% of height, rounded down to whole pixels, with zero clearance. We fixed
these values before scoring. No physical scale is known. The planner saw only the frozen
detector's boxes. A piece counts as affected if it contains any pixel of the WFDD defect mask
above 127. A clear piece has zero such pixels.

| Layout | Pieces proposed | Clear | Affected | Images with affected pieces |
|---|---:|---:|---:|---:|
| Plain grid ignoring all marks | 5,328 | 4,598 | 730 | 225 |
| Fixed grid dropping pieces that cross marks | 4,576 | 4,424 | 152 | 87 |
| Shifted parallel strips avoiding the same marks | 4,831 | 4,619 | 212 | 105 |

**Shifting strips yielded 195 more clear pieces than the filtered grid, with 60 more affected
pieces.** Clear yield rose on 104 images, fell on 3 and stayed level on 337. Of the 212 affected
pieces, 66 came from missed detections and 146 from images where the predicted regions left
defective pixels exposed. Flagging the right photo can still give the cutter an incomplete boundary.

Relative to the plain grid, shifting yielded 21 more clear pieces (95% interval −26 to +66)
and 518 fewer affected pieces (−597 to −443). Relative to the filtered grid the corresponding
intervals are +157 to +236 and +40 to +81. These paired percentile intervals resample images
10,000 times within fabric, seed 24301. Related swatches could make the intervals too narrow.
The evidence for increased clear yield versus the plain grid is inconclusive.

The optimizer packs as many blanks as fit in each free gap of a vertical strip. At each
horizontal position it takes the better of placing that strip or advancing one unit.
This maximizes placements for equal, fixed-grain blanks in disjoint parallel strips.
Tests compare the result with exhaustive search across 65,536 small defect patterns.
The simulation assumes no human corrections or blade loss. It cannot establish factory
savings or generalize to arbitrary garment patterns.

### Reproduce the replay

Use the installed model and original WFDD archive at `scanner/data/no_fabric_gate/wfdd.zip`.
Run from the repository root with the scanner ML environment active and Node 24 or newer.
Omit `--previews` for a fresh run without display copies of the photos. Keep the outputs local.

```sh
python scanner/scripts/export_cut_benchmark.py --previews
node --experimental-strip-types yarnflow/scripts/evaluate-cuts.ts scanner/runs/cut_benchmark/predictions.jsonl > scanner/runs/cut_benchmark/report.json
node --experimental-strip-types yarnflow/scripts/replay-cuts.ts
```

The gitignored directory `scanner/runs/cut_benchmark/` holds `provenance.json`, predictions,
the report and the offline replay. The measured predictions have SHA-256
`ce239e51bc9a665f45208f1dffef99e6e83bfc9419bb7bbb003bb2e22a93a44b`.

### Factory validation

Start with one fabric and one repeated blank the cutter actually sells. On each new roll,
have a cutter mark their usual layout before seeing suggestions. Independently record
physical defects and measurements without access to either layout. Compare the manual and
assisted layouts on the same remnant using transparent overlays before any cut. Record clear
blanks, defective blanks and elapsed time per remnant. Keep rolls together when splitting
data, freeze clearance on validation rolls and evaluate once on unseen rolls. Use observed
reject costs and handling time before claiming a saving.

## Calibration of the structure head (catalogue photos)

Served structure head (`models/scanner-v8` Head A), TextileNet catalogue test split, evidence
`docs/agent1-abstain-results.md`: coverage 0.8201, accuracy of answered photos 0.8952, macro F1 of answered photos 0.8540.
Test ECE 0.0567 uncalibrated (T=1), 0.0214 with T fitted on validation.

## Real uploaded photos (coverage, not accuracy)

Photos uploaded to the scanner by app users. These are not catalogue photos and no human labels exist yet, so this
section measures how often each head answers, not whether it is right.
Evidence: `scanner/runs/real_uploads/2026-11-22/` (`coverage.md`, `coverage.json`, `run_info.json`; gitignored, not in git).
Run: scanner-v8 with the fault model `fault-wfdd-v1`, photo only (no label text), CPU, 21 Nov 2026.

- 135 unique uploads; 10 excluded as web formats (6 PNG, 4 WEBP); 125 evaluated; 118 near-duplicate groups; 0 scanner errors.
- Sources of the 125: 2 camera photos with EXIF, 123 in-app JPEGs without EXIF. The in-app camera strips EXIF, so
  the 123 may be phone photos but this cannot be proved from the files. Do not call them "phone photos" without this caveat.
- Counts are per image; near-duplicates make them correlated.

Answer rate (answered / 125):

| Head | Answered | Rate | Catalogue reference |
|---|---:|---:|---|
| structure | 50 | 40.0% | 0.8201 coverage, catalogue test (`docs/agent1-abstain-results.md`) |
| fibre_family | 37 | 29.6% | none |
| treatment | 0 | 0.0% | none |
| garment | 97 | 77.6% | none |
| custom.blend | 98 | 78.4% | none |
| custom.fibre | 3 | 2.4% | none |
| custom.finish | 102 | 81.6% | none |
| custom.garment_type | 98 | 78.4% | none |
| custom.local_fabric | 55 | 44.0% | none |
| custom.mix | 60 | 48.0% | 53.2% answers given, catalogue test (table above) |

Fault check by rule (the flag rate is within each bucket; it is not a false-alarm rate, because no photo is labelled):

| Rule | n | Flagged |
|---|---:|---:|
| self_relative (fabric unlike WFDD) | 121 | 13 (10.7%) |
| trained (WFDD-like fabric) | 1 | 1 (100%) |
| skipped | 3 | none |

Composition is not measurable here: only 2 photos came with label text.

Labels pending: there is no real-photo accuracy yet. To get one, a person labels the photos blind
(`cd scanner && ../.venv/bin/python scripts/label_sheet.py --out runs/real_uploads/2026-11-22`, then save the downloaded CSV in `labels/`)
and `scripts/eval_real_set.py --out runs/real_uploads/2026-11-22` scores it from human labels only.
Rebuild the report with `scripts/real_uploads.py triage|rerun|report`.

## No-fabric gate (scanner-v8)

### Round 3 (current): in-the-wild positives and hard negatives

**Held-out macro F1 0.9828, accuracy 98.30%** (2,474 test photos, phone, catalogue and web photos mixed, so not
comparable with the catalogue-only round 2). Fabric recall **99.70%** (1,343/1,347); non-fabric rejection
**96.63%** (1,089/1,127). Every one of the 22 positive sources kept at least 96.6% of its photos. Test was scored
once at the cutoff of −1.93, which was frozen on validation. The cutoff was first −2.26 (test then: macro F1 0.9796,
accuracy 97.98%, recall 99.78%, rejection 95.83%). It was re-picked after a Wikipedia bus photo scored −2.16 and
passed the gate; see "Cutoff re-pick" below. Weights are unchanged.

| Positive source (test) | n | Kept |
|---|---:|---:|
| Phone uploads (real phone photos) | 42 | 100% |
| WFDD, TextileNet crops, DeepFashion2 (round 2 sources) | 64 / 76 / 140 | 100%, 98.7%, 100% |
| South Asian clothing: Pakistani cultural clothes, BanglaDressNet, IndoFashion sarees, Palestinian thobes, bridal | 100 / 100 / 80 / 29 / 54 | 99%, 100%, 100%, 100%, 100% |
| Saree patterns, Anatolian kilims, carpets, handlooms | 59 / 60 / 46 / 46 | 98.3%, 100%, 100%, 100% |
| People in clothing, street and group scenes: Open Images worn clothing, COCO person, COCO crowd, DressCode | 80 / 80 / 50 / 80 | 100% each |
| Home textiles, Open Images boxes: towels, curtains, pillows | 20 / 29 / 30 | 100%, **96.6% (28/29)**, 100% |
| Textile-factory floor (egocentric video frames, 4 s apart) | 78 | 100% |
| Open Images looms and lace, reviewed by eye | 4 | 100% (too few to mean anything) |

| Non-fabric source (test) | n | Rejected |
|---|---:|---:|
| COCO: food, drink, electronics, animals, vehicles, outdoors, paper | 24 / 21 / 20 / 21 / 23 / 23 / 18 | 100%, 100%, 100%, 100%, 95.7%, 91.3%, 94.4% |
| Cardboard: Kaggle, Open Images | 80 / 30 | 100%, 96.7% |
| Paper: Kaggle, Open Images | 90 / 160 | 100%, **93.8%** |
| Plastic (Kaggle), marble (Kaggle) | 90 / 99 | 100%, 98.0% |
| Wood (Open Images) | 180 | **93.3%** |
| Hair crops (Kaggle) | 111 | **92.8%** |
| Leaves (Open Images), grass, animal fur | 120 / 14 / 3 | 99.2%, 100%, 100% (grass and fur: too few) |

**Targets.** At least 97% recall on every positive source: met on 21 of 22, missed by one photo on Open Images
curtains. At least 95% non-fabric rejection: met overall (96.63%), **not met for four hard-negative sources**:
wood (93.3%), hair crops (92.8%), Open Images paper (93.8%) and COCO outdoors (91.3%).

**Cutoff re-pick.** The Wikipedia "Bus" lead photo scored −2.161 against the −2.261 cutoff and passed the gate, so a
bus got a made-up fault. The rule for the new cutoff, applied on validation only (no test photo, no Wikipedia image):
the highest cutoff where validation recall stays at least 98% overall and at least 95% for every positive source with
20 or more validation photos. That gives **−1.9263**. Validation at −2.2605: macro F1 0.9776, accuracy 97.79%,
recall 99.77%, rejection 95.40%. Validation at −1.9263: macro F1 0.9798, accuracy 98.00%, recall 99.62%, rejection
96.04%; lowest source recall 95.2% (Open Images towels); the two sources under 20 validation photos (phone 10,
Open Images looms and lace 4) kept 100%. This cutoff is 0.33 above the old one. The bus score of −2.161 is still
below it, so that photo is now rejected, but that was not used to choose it.

**Trade-off on test (not used to choose the cutoff).** Raising the cutoff buys rejection and costs recall:

| Cutoff (logit) | Recall | Worst source recall (n ≥ 40) | Rejection | Worst hard negative |
|---:|---:|---:|---:|---:|
| −3.00 | 99.93% | 100% | 91.8% | 82.0% |
| −2.26 (round-3 first cutoff) | 99.78% | 98.3% | 95.8% | 90.1% |
| −1.42 | 99.48% | 97.8% | 98.1% | 93.8% |
| −0.99 | 99.41% | 97.8% | 98.9% | 95.6% |
| −0.42 | 99.18% | 95.7% | 99.2% | 96.3% |

The first cutoff (−2.26) was chosen on validation as the cutoff that keeps 97% of each positive source with at
least 40 validation photos and then rejects the most non-fabric. The current −1.93 is on the same validation curve
between the −2.26 and −1.42 rows. A cutoff near −1.0 would have met both targets on
this test set. It was not applied because that choice would be made on test. The curve is in the gitignored
`scanner/data/fabric_presence/test-curve.json`.

**Rule for ambiguous things, applied in every split.** Positive: woven or knitted cloth that fills a good part of
the frame, garments worn by a clearly visible person, towels, bedding, curtains, rugs and carpets, bolts and
stacks, looms with cloth on them, lace and doilies. Negative: wood, paper, cardboard, plastic, marble, animal
fur, hair, grass and leaves. **Excluded from every split:** leather and fur clothing, yarn and thread (cones,
skeins, spools), upholstered furniture (only a close-up of the cloth would count), and any photo where the
fabric is incidental (a dog on a blanket). Hair photos are Kaggle portraits cropped to the top 40% of the frame
so no clothing shows.

**Data (all splits by group, never by image).** Training used 8,696 photos: 3,919 positive, 4,777 negative.
New positives come from Kaggle (Pakistani cultural clothes, BanglaDressNet, IndoFashion sarees, saree patterns,
DressCode, rani-phee and wangkhei-phee handlooms, carpets, Anatolian kilims, bridal dresses, Palestinian thobes,
an egocentric textile-factory video sample), Open Images v7 (towel, curtain and pillow boxes covering at least
30–40% of the frame; clothing boxes covering at least 45%; looms and lace kept by eye from numbered contact
sheets, `training/fabric_presence/curated/`), and COCO train2017 (large person boxes with clothing captions,
and groups of four or more people covering at least half the frame). New hard negatives come from Open Images
(wood, paper, cardboard, leaves, grass, fur; any photo with a person, clothing or textile label was removed) and
Kaggle (marble, hair crops, paper, cardboard, plastic). Each wild source was grouped with single-link clustering
at cosine 0.90 on the DINOv2 vector, and whole clusters were assigned 60/20/20 to train, validation and test
(the factory video by clip). Exact duplicates across splits were dropped by SHA-256. Training manifest SHA-256
`742dc80e7cb5cc1e6c3700ff1d89249cbeb61d13b2c4274bdb871f1b0fb917f2`. Validation: macro F1 0.9776, accuracy
0.9779, rejection 95.4% at the old −2.26 cutoff (96.0% at the current −1.93), logistic regression `C=10`, source weights ∝ 1/n^0.5.

**What did not help or is still weak.**
- Hair, wood and paper still fool the gate about one time in ten. A non-linear head (RBF SVM) gave 95.1% validation
  rejection against 93.2% for the linear head on one intermediate dataset; adding more negatives helped more and
  kept the head linear, so no SVM was shipped.
- The Open Images and COCO "positives" carry label noise: the lowest-scoring validation positives were an astronaut
  helmet, a basketball game, a dog and a pizza table. The gate was right and the label was wrong. Test recall on
  those sources is therefore a floor, and the misses were not hand-cleaned.
- **Looms, lace and doilies are barely covered.** Open Images has only about 20 usable loom and lace photos and
  Kaggle has no loom photo set. Shelves of folded bolts and stacked towels in a shop are covered only by the
  towel boxes and the factory-floor frames. An unseen Wikipedia diagnostic (not used for training or for choosing
  anything; 288 non-lead article photos) still rejected a lace doily, a grid of carpet swatches and several
  hand looms at this cutoff.
- Curtains in a room are borderline by nature and stay the weakest home-textile source.

**Speed and wiring are unchanged.** The scoring is the same dot product (0.0025 ms median, 0.0030 ms p95 on 20
cached embeddings, M3 CPU); the six real API requests recorded 0.023 to 0.511 ms in the gate. The three fabric
smoke photos (phone garment, phone blue fabric, WFDD swatch) continued to the fault model, and cup and scissors,
bare building and bus returned `INSUFFICIENT_EVIDENCE` with only `NO_FABRIC_FOUND`. Weights are 6,950 bytes.

**Rebuild.** `training/fabric_presence/README.md` lists the commands. Data, features and manifests stay in the
gitignored `scanner/data/fabric_presence/`.

### Round 2 reference (DINOv2 logistic regression on catalogue and COCO photos)

**Held-out macro F1 was 0.9951, and accuracy was 99.58%.** Fabric recall was **99.38%**
(320/322), with at least 98% recall on each positive source. Non-fabric rejection was
**100%** (150/150) on the reviewed COCO sample.

| Actual source | Kept for scanning | Rejected | Fabric recall |
|---|---:|---:|---:|
| Phone uploads | 42 | 0 | 100% |
| WFDD close-ups | 64 | 0 | 100% |
| TextileNet catalogue crops | 76 | 0 | 100% |
| DeepFashion2 garment photos | 138 | 2 | 98.57% |
| COCO val2017 non-fabric | 0 | 150 | — |

Both misses were DeepFashion2 photos with substantial background: a white dress among
plants (`000995.jpg`, logit −0.706) and a standing person in front of a shop counter
(`017227.jpg`, logit −0.686).

The gate scores every photo before garment detection, so a false garment box cannot bypass it.
It is a CPU-fitted logistic regression on the L2-normalized DINOv2 vector that the scanner
already computes for its fibre head. Accepted photos reuse that vector. Rejected photos get
only `NO_FABRIC_FOUND` and skip the garment detector, classification heads and fault model.
The packaged weights are 6,947 bytes and include the backbone transform fingerprint and
the training manifest SHA-256
`5c0c17b1969ecbb0ad06053344460374ed2c2887aa7d0eb1655cdd6b2c89d415`.

The CPU fit used 1,830 COCO train2017 negatives and 776 positives: 13 reviewed phone
uploads, 129 WFDD close-ups, 57 TextileNet crops and 577 DeepFashion2 garment photos.
The COCO training set included 350 cup, plate and tableware examples, plus food, screens,
books, rigid furniture, animals, vehicles and outdoor scenes. Annotation and caption filters
removed person or textile evidence. Bags, shoes, luggage and upholstered furniture were
excluded where fabric content was uncertain. Validation and test reused the reviewed
COCO val2017 partitions from round 1.

The positive splits held out phone garment or fabric groups, WFDD fabric types, TextileNet
fabric types and DeepFashion2 product pairs. TextileNet crops were visually reviewed for
visible cloth and came from SHA-1-verified originals in the repository's existing fabric
test manifest. These are cropped catalogue photos. A phone upload that matched a WFDD
image byte-for-byte was excluded from the phone set. The final manifest used SHA-256 to
deduplicate across corpora and partitions.

Validation macro F1 and accuracy were both **1.000** (377/377). The frozen cutoff was
**0.11190 logit**. Validation selected the greatest non-fabric rejection while protecting
at least 98% recall for each positive source. Ties favored higher macro F1 and a wider
margin around the cutoff. The per-source weighted L2 logistic model used `C=1`.

On an Apple M3 CPU the score calculation took **0.0025 ms median and 0.0030 ms p95**
over 1,600 calls on 20 cached embeddings. The six real API requests recorded between
0.060 and 2.861 ms in the gate. All three fabric smoke photos continued to the fault
model. The cup and scissors, bare building and bus each returned `INSUFFICIENT_EVIDENCE`
with only `NO_FABRIC_FOUND` and no model answers.

Incoming QC uses a separate fault-stage path and would need its own DINOv2 image pass to use
this gate. The manifests, score curves and six real API responses are in the gitignored
`scanner/data/fabric_presence/` directory.

### Round 1 reference (OWLv2 patch margin)

**Held-out macro F1 0.796, accuracy 79.7%.** Fabric recall was **98.9%** (90/91) and
non-fabric rejection was **68.0%** (102/150).

| Actual source | Kept for scanning | Rejected as no fabric |
|---|---:|---:|
| Fabric, phone uploads | 43 | 0 |
| Fabric, WFDD close-ups | 47 | 1 |
| Non-fabric, COCO val2017 | 48 | 102 |

The default OWLv2 detector compares its existing patch embeddings with cached text prompts for
fabric and other subjects only if the garment detector returns no usable box. It subtracts the
largest non-fabric cosine similarity from the largest fabric cosine similarity across unpadded
patches. The global OWLv2 embedding gave nearly constant scores in a validation pilot and was
dropped. The patch score requires one projection-free similarity calculation on the detector's
output, with no second image encoder pass or new weights.

The evaluation uses visually reviewed phone positives from the November real-upload manifest,
WFDD swatches sampled from its existing test split, and visually reviewed COCO val2017 negatives
with no annotated person or clothing. The negatives include food, cups, electronics, animals,
vehicles, vegetation, buildings and rooms without visible textiles. Phone photos were grouped by
garment or fabric. WFDD validation and test use disjoint fabric types. Related COCO scenes were
kept in one partition. Photos below the API's 224-pixel minimum short side were excluded. All
splits were assigned before scoring.

Validation macro F1 was **0.791**, accuracy **79.1%**, fabric recall **100%** (71/71),
and non-fabric rejection **65.1%** (69/106). The selected cutoff was **−0.033**, the highest
cutoff at 0.001 resolution that retained at least 98% of each positive source on validation.
Seven of the 37 validation non-fabric misses had a garment box. The cutoff was frozen before
the held-out run.

The missed fabric was a yellow woven WFDD swatch (`yellow_cloth/test/defect/001.png`,
margin −0.071). No held-out phone fabric was rejected. Of the 48 missed non-fabric photos,
14 bypassed the gate because OWLv2 returned a garment box, and 34 scored above the cutoff
without a box. Misses by COCO sampling group were food 10, drinks and tableware 9,
electronics 8, animals 8, vehicles 4, outdoors 1, and books and indoor objects 8.

The validation and held-out runs used MPS on an Apple M3. On the same machine with CPU inference,
120 measurements over three validation detector outputs put the added gate calculation at
**2.0 ms median, 2.7 ms p95, and 3.0 ms maximum**. CPU and MPS margins agreed within 0.000002
on those three photos. The three existing detector passes used for this measurement each took
2.9 to 4.2 seconds.

A local CPU scan with the real scanner and fault bundle kept all three fabric examples
(a phone garment, blue phone fabric and WFDD swatch). The bare building and bus returned
`INSUFFICIENT_EVIDENCE` with only `NO_FABRIC_FOUND` and empty model answers. A photo of a cup
and scissors still reached the fabric and fault models. The calibration manifest, per-image
scores, complete miss lists, timing and six smoke responses are in the gitignored
`scanner/data/no_fabric_gate/` directory.

Incoming QC defects already abstains when the swatch is outside the fault model's trained domain.
That stage does not run OWLv2, so using this gate there would require a fresh OWLv2 image pass for
every capture. The incremental cost measured here depends on an existing detector pass.

## Other evaluations

No factory-phone test result is available in this document. OCR exact-match accuracy is not reported here. The detector and yarn-count measurement do not have results in these tables.
