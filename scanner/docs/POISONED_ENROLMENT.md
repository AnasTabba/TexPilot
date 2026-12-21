# Poisoned enrolment: when the reference photos lie

TexPilot learns a new fabric from a handful of "good" photos (Learn fabric, `training/fault/enroll.py`,
the few-shot `FabricMemory`, AnomalyDINO-style DINOv2 patch matching). Whatever is in those photos
becomes "normal". This page is about what happens when someone wants a fault to pass.

## Threat model

- **Who:** a supplier, a contractor's QC person or a factory worker who takes or hands over the
  enrolment photos, and who later wants rolls with one kind of fault accepted.
- **What they can do:** swap a few of the ~12 enrolment photos for photos of cloth that has the
  fault (a hole, a line, a stain). They cannot change the model, the code or the threshold rule.
- **What they want:** that fault type scored as normal later, without the enrolment looking odd.
- **Variants measured:** random faults (careless contamination, the case earlier work studies),
  *targeted* (n photos of one fault type X, the attacker's case) and *calibration* (one photo of X
  placed where enrolment sets its threshold, so the bar rises for everything).

No published work we found studies this deliberate case for training-free few-shot detectors:
SoftPatch (NeurIPS 2022), InReaCh and Villanueva López et al. (Electronics 2026) clean *random*
contamination, and the adversarial work on these detectors (Khan and Krawczyk 2025, PatchGuard
CVPR 2025) perturbs test images, not the reference set.

## Defence: the enrolment audit (`training/fault/poison/audit.py`)

A real fault is local and rare. So for each enrolment photo, every patch is matched against the
*other* enrolment photos, and the photo is scored by its worst patch's distance to its m-th best
supporting photo. With m = 2, a patch must be found in two other photos to count as normal, so an
attacker needs at least three photos of the same fault, and three near-identical faulty photos are
themselves easy for a person to spot. Photos whose score is far above the median (median + c robust
spreads, with a floor at 5 % of the median) are held back and shown to a person. Enrolment refuses
when fewer than three photos remain. It runs by default in `enroll()`; `--no-audit` turns it off.

## Study protocol (`training/fault/poison/study.py`, Kaggle kernel `poison_study/run.py`)

- One 392 px centre tile per photo, DINOv2 ViT-B/14 reg4 patch tokens at layers 5/8/11, as the
  served memory. One encoder pass per photo; every enrolment is then a max over a stored
  similarity tensor, so thousands of enrolments are exact and cheap.
- Per category and seed: 12 good photos; attacks swap in faulty photos from an attacker pool that
  is never tested on; the enrolment split and threshold rule of `enroll.py` are applied
  (every 4th photo calibrates, 99.5 % quantile x 1.10). After the audit the calibration size is
  held at three photos so the comparison is not distorted by a smaller calibration set.
- Defences: none, audit m = 1 and audit m = 2. c is chosen on MVTec AD textures (development:
  carpet, grid, leather, tile, wood) and reported on WFDD (held-out test). Five seeds.
- Measures: share of the target fault caught, AUROC on the target fault, false alarms on good
  cloth, poisoned and clean photos held back, enrolments stopped.

## Results

Full run of 2026-12-16 (commit 7c2ecae, five seeds, 47 min on a Kaggle CPU), raw tables in
[poison-study/2026-12-16-full](poison-study/2026-12-16-full/poison_study.md). The cut-off chosen on
MVTec AD was c = 3 for both m = 1 and m = 2; it is now the default in `audit.py`. Numbers below are
**WFDD, held out**, mean over four fabrics and five seeds ("caught" is the share of test photos of
the attacker's fault type that the enrolled detector flags).

| Attack (photos of 12) | Caught, no audit | Caught, audit m = 2 | Poisoned photos held back | Clean photos held back | False alarms, no audit / audit |
|---|---|---|---|---|---|
| none (honest enrolment) | 72 % | 76 % | – | 6 % | 7 % / 11 % |
| 1 photo of the fault where it calibrates | **14 %** | **85 %** | 94 % | 3 % | 0 % / 11 % |
| 1 targeted photo | 73 % | 86 % | 89 % | 3 % | 7 % / 9 % |
| 2 targeted photos | 55 % | 83 % | 81 % | 2 % | 6 % / 9 % |
| 3 targeted photos | 40 % | 73 % | 61 % | 1 % | 4 % / 8 % |
| 4 targeted photos | 29 % | 43 % | 25 % | 0 % | 2 % / 3 % |

What this shows:

1. **One photo is enough.** A single faulty photo in the calibration slot raises the threshold so
   far that the detector catches 14 % of that fault instead of 72 %, and the honest-looking false
   alarm rate falls to 0 %, so nothing looks wrong. On MVTec AD the same attack drops 100 % to 20 %.
2. **The damage is in the threshold, not the ranking.** Under the calibration attack the AUROC on
   the target fault is still 0.947: faulty cloth still scores above good cloth, the bar is just set
   above it. A defence that only cleans the memory bank, as earlier work does, would miss this.
3. **The audit undoes it for small attacks.** With m = 2 the audit holds back 81-94 % of the
   poisoned photos for one or two faulty photos and restores detection to 83-86 %, above the honest
   baseline. On MVTec AD it holds back 98-99 % and restores 100 %.
4. **It costs something.** On honest enrolments it holds back 6 % of good photos on WFDD (3-4 % on
   MVTec, where c was chosen) and false alarms rise from 7 % to 11 %.
5. **Its limit is where the design says.** At four photos of one fault the audit holds back only
   25 %: a fault that appears in three or more photos looks normal to it. That case needs a person
   to look at the photos, which is why held-back photos are shown rather than silently dropped.


## Limits

- Datasets, not phones: WFDD and MVTec photos are lab shots. The same study on a factory's own
  phone photos is the next step (needs about 20 good and 5-10 faulty photos of three fabrics).
- One tile per photo in the study; the app tiles whole photos, so absolute rates differ.
- An attacker with three or more near-identical faulty photos passes the m = 2 audit by design;
  the defence for that is the person who sees the held-back photos and a second enroller.
