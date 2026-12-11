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

## Fault check (served `models/fault-wfdd-v1`)

WFDD test split, 444 photos (241 defect, 203 good), with the served rule (fixed threshold
0.118 on WFDD-like fabric; per-photo relative rule otherwise).

| Measure | Value |
|---|---:|
| Macro F1 (good and defect) | **0.871** |
| Defect F1 | 0.876 |
| Defect recall | 83.8% |
| False alarms per 1,000 good | 88.7 (all from pink_flower) |
| Image AUROC (peak score) | 0.972 |

Per category macro F1: grid_cloth 0.927, yellow_cloth 0.921, grey_cloth 0.871, pink_flower 0.598.
The WFDD table has no evidence path: the WFDD images were not on the machine used for this update, so it was not re-run (the figures are from the earlier measurement).
The rule that judged each photo is returned as `reference` (`trained` or `self_relative`). On real uploads, see the next section.
No labelled real-garment defect set exists, so accuracy on real garments is not measured.
(The earlier "195 real garment scans" figure was not deduplicated and had no evidence path; it is replaced below.)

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
