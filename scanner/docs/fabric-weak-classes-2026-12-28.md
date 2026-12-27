# Weak fabric-type classes: georgette, crepe, marina, satin (and lawn / cambric / cotton)

Written 28 Dec 2026 for the jury and the team. Read-only analysis: no model, training code or
scanner code was changed and no Kaggle run was started.

**Where the numbers come from.** The latest training run is `20261227-005844-train-full`. Its
files are on `origin/main` (commit `0d7b7ab`), not yet on this branch; paths below are relative to
`scanner/docs/pk-fabric/` on main. Earlier runs (`20261220-224115` to `20261226-012805`) are on
both. Confidence intervals, family merges and error breakdowns were recomputed from each run's
`confusion.csv` (test products, 2,000 bootstrap resamples of the 1,889 test products). The
scripts I used aren't committed. Each step is described where it's used, so anyone can redo it.

**What "test" means here.** Shop catalogue photos of products the head never saw in training
(split by product, 70/15/15). Each product's 224 px weave close-ups are averaged into one answer.
Labels come from the shop's own listing text and were **not checked by hand**
(`20261227-005844-train-full/DATASET_CARD.md`). None of these are phone photos.

---

## Headline (latest run, 24 classes, 1,889 test products)

| Measure | Value | 95% interval | Source |
|---|---:|---:|---|
| Top-1, class level | 57.2% | 55–60% | `report.md`, bootstrap of `confusion.csv` |
| Macro F1, class level | 0.557 | 0.53–0.58 | same |
| When the head answers (it says "not sure" on the rest) | 15.8% of products | | `metrics.json` `new_head.product.answered` |
| Right when it answers | 90.3% | | `metrics.json` `right_when_answering` |
| Top-1 if answers are read at **family** level (13 groups, proposed below) | 67.3% | | recomputed from `confusion.csv` |
| Old installed head on the same photos | 27.5% top-1, 0.212 macro F1 | | `report.md` |

Strong classes: wash-and-wear 0.87, denim 0.86, fleece 0.80, wool 0.77, jersey 0.76, velvet 0.71,
chiffon 0.68 (F1).

---

## 1. The weak classes, one by one

Support: **products** is the total number of labelled products with crops. **Crops**
train/val/test come from the dataset card. **Test products** are the row sums of
`confusion.csv`. P, R and F1 are product-level on the test set.

| Class | Products | Crops train / val / test | Test products | Precision | Recall | F1 | F1 95% interval |
|---|---:|---:|---:|---:|---:|---:|---:|
| georgette | 82 | 363 / 77 / 88 | **12** | 0.24 (5 of 21) | 0.42 (5 of 12) | **0.303** | 0.09–0.50 |
| crepe | 104 | 437 / 91 / 101 | **16** | 0.31 (9 of 29) | 0.56 (9 of 16) | **0.400** | 0.21–0.57 |
| marina | 76 | 324 / 120 / 49 | **9** | 0.29 (6 of 21) | 0.67 (6 of 9) | **0.400** | 0.15–0.60 |
| satin | 331 | 1,260 / 374 / 271 | 46 | 0.35 (22 of 63) | 0.48 (22 of 46) | **0.404** | 0.28–0.51 |
| lawn | 671 | 3,044 / 625 / 566 | 94 | 0.40 (50 of 125) | 0.53 | 0.457 | 0.37–0.53 |
| cotton | 666 | 2,813 / 746 / 738 | 114 | 0.58 | 0.46 | 0.512 | 0.43–0.59 |
| cambric | 670 | 3,088 / 670 / 678 | 109 | 0.56 | 0.48 | 0.515 | 0.43–0.59 |

For comparison, 17 of the 24 classes have 520–700 products each (`DATASET_CARD.md`, "Crops per class").

### Top confusions (latest run, test products)

"Goes to" means true class answered as something else (its row). "Comes from" means
another class answered as this one (its column).

| Class | Goes to (top 3) | Comes from (top 3) |
|---|---|---|
| georgette | 7 misses spread over 7 classes, one each (chiffon, crepe, dobby, karandi, lawn, satin, wash-and-wear) | dobby 3, khaddar 2, crepe 2 (also chiffon 2) |
| crepe | velvet 2, georgette 2, silk 1 (7 misses in all) | viscose 3, linen 2, khaddar 2 (also jacquard 2, cotton 2) |
| marina | viscose 1, linen 1, jacquard 1 (3 misses in all) | karandi 3, viscose 2, khaddar 2 (also dobby, chiffon, cambric 2 each) |
| satin | viscose 4, silk 4, lawn 3 | **linen 10**, silk 4, cotton 4 |
| lawn | cambric 10, slub 6, linen 5 | **cambric 21**, linen 9, slub 6 |
| cambric | **lawn 21**, khaddar 7, silk 6 | lawn 10, viscose 7, dobby 5 |
| cotton | **jersey 17**, dobby 7, viscose 5 | viscose 7, linen 7, jersey 4 |

### Trend over the daily runs (product-level F1)

| Run | Top-1 | Macro F1 | georgette | crepe | marina | satin | lawn | cambric | cotton |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 20 Dec (`20261220-224115`)* | 58.8% | 0.572 | 0.35 | 0.50 | 0.38 | 0.39 | 0.48 | 0.50 | 0.54 |
| 22 Dec (`20261222-024721`) | 59.5% | 0.573 | 0.35 | 0.38 | 0.32 | 0.40 | 0.59 | 0.49 | 0.66 |
| 23 Dec (`20261223-013221`) | 58.6% | 0.567 | 0.26 | 0.36 | 0.47 | 0.39 | 0.56 | 0.48 | 0.58 |
| 24 Dec (`20261224-013912`) | 56.7% | 0.547 | 0.32 | 0.36 | 0.29 | 0.41 | 0.50 | 0.50 | 0.49 |
| 26 Dec (`20261226-012805`) | 57.9% | 0.565 | 0.31 | 0.42 | 0.43 | 0.41 | 0.44 | 0.50 | 0.54 |
| 27 Dec (`20261227-005844`) | 57.2% | 0.557 | 0.30 | 0.40 | 0.40 | 0.40 | 0.46 | 0.51 | 0.51 |

\* The 21 Dec run (`20261221-015617`) gave the same numbers as 20 Dec, to the last digit, so it is
counted once. The 16 Dec run had 15 classes and no georgette, crepe, marina or satin, so it is not
comparable.

**Reading the trend: it is flat.** Every weak-class swing (georgette 0.26–0.35, marina 0.29–0.47)
sits inside that class's 95% interval. With 9–16 test products, one product more or less right
moves F1 by about 0.05–0.08. The daily runs have not improved these classes, and the next section
explains why they can't on the current data.

---

## 2. Likely causes, with the evidence

### 2a. Too few examples, and the daily scrape adds none (strongest evidence)

Collected photos per class, from each daily scrape's `metrics.json` (`photos_per_fabric`):

| Scrape | georgette | crepe | marina | satin | lawn | cotton |
|---|---:|---:|---:|---:|---:|---:|
| 20 Dec `20261220-175236` | 343 | 459 | 313 | 1,620 | 10,244 | 6,297 |
| 21 Dec `20261221-222512` | 343 | 464 | 313 | 1,667 | 15,004 | 14,711 |
| 24 Dec `20261224-202909` | 343 | 464 | 313 | 1,694 | 38,408 | 27,904 |
| 27 Dec `20261227-192749-scrape-full` | 343 | 464 | 313 | 1,707 | 44,723 | 32,760 |

Georgette, crepe and marina have not gained a single photo since 20 Dec. The 27 Dec scrape added
3,002 photos, and all of them were cotton. Training caps each class at 3,000 photos, so the big
classes are already at the cap while these three use everything there is (about 300–460 photos,
76–104 products). The 16 shops in use simply list very few of them. In the 27 Dec scrape's
`stats.json`, all shops together have 86 georgette, 106 crepe and 80 marina labelled products,
against 13,091 lawn.

They are also concentrated in a few shops (same `stats.json`, `labelled_products_per_fabric`):

- **marina:** 72% from edenrobe.com (58 of 80)
- **crepe:** 60% from edenrobe and gulahmedshop (64 of 106)
- **georgette:** 60% from almirah and motifz (52 of 86)
- **satin:** 39% from edenrobe

So the head may be learning one shop's photography (lighting, models, backgrounds, prints) as
"marina". With one shop holding three quarters of the class, the test split can't tell the two
apart.

### 2b. The class weighting makes rare classes over-predicted

The head is a logistic regression with `class_weight="balanced"` (`training/pk_fabric/train.py`,
`fit_head`). That pushes it to say rare classes more often. The run shows exactly that pattern:
**recall is higher than precision for every weak class**:

| Class | Times the head said it | Right | Wrong answers came from |
|---|---:|---:|---|
| georgette | 21 | 5 | 16, from 11 different classes (dobby 3, khaddar 2, crepe 2, chiffon 2, ...) |
| crepe | 29 | 9 | 20, from 14 classes |
| marina | 21 | 6 | 15, from 8 classes (karandi 3, ...) |
| satin | 63 | 22 | 41, from 18 classes (linen 10, silk 4, cotton 4, ...) |

Most of the low F1 is false alarms scattered across many big classes, not one twin. On the real
mix of fabrics in Pakistani wardrobes, where georgette is rarer still, precision would be lower than
these test figures.

### 2c. Visual near-twins: real for some pairs, weak for others

- **lawn ↔ cambric (strong).** Both are fine plain-weave cotton; cambric is a little denser. At a
  224 px close-up of a printed shirt they look the same. 21 of 109 cambric test products were
  answered as lawn and 10 of 94 lawn as cambric, in every run since 20 Dec. That is the biggest
  single mix-up in `report.md`.
- **satin ↔ silk (moderate).** 4 each way. Merging them barely helps: the satin+silk group still
  has F1 0.49, because satin's main confusion is **linen** (10 products), which is not a sheen
  twin. See 2d.
- **georgette ↔ chiffon (weak in the data).** This was the expected twin, but only 1 georgette was
  answered as chiffon and 2 chiffon as georgette. Only 6 of 12 georgette products land anywhere in
  the sheer group (chiffon, georgette, organza, net). Georgette's errors are spread out, which
  points to too little data and noisy labels more than to one look-alike.
- **marina ↔ karandi / khaddar (moderate).** Marina is a brushed winter fabric. Its false alarms
  come from karandi (3), khaddar (2) and viscose (2). 6 of 9 marina products stay inside the
  winter-weave group.
- **cotton ↔ jersey (a label problem more than a twin).** "Cotton" is a fibre, not a weave
  (`training/pk_fabric/labels.py` says so). A listing that only says "cotton" can be a woven
  shirt or a knit tee. 17 of 114 cotton test products were answered as jersey, and gulahmedshop
  alone supplies 1,893 cotton products. Cotton is a mixed bag of weaves by construction.

### 2d. Label noise from shop text (plausible, partly checkable)

How a label is made (`DATASET_CARD.md`, `labels.py`): the shirt's fabric as the listing names it.
If no shirt fabric is named, the title is used. If the title doesn't name one either, a description
that names **exactly one** fabric is used. Tags are ignored. Nothing is checked by hand. Ways this
can go wrong for the weak classes:

- **Dupatta fabric taken as the shirt's.** If a listing names only "Dupatta: Georgette" and no
  shirt fabric, the shirt rule finds nothing. If "georgette" is then the only fabric named
  anywhere, the description fallback labels the whole product georgette, even though the shirt in
  the photo may be lawn or cambric. Georgette, chiffon and organza are common dupatta fabrics, so
  they are the most exposed. This fits georgette being "confused" with dobby, khaddar and lawn,
  which look nothing like georgette.
- **"cotton satin" and "charmeuse" both count as satin** (`labels.py` `SYNONYMS`). Cotton satin
  (sateen) is a matte-ish cotton weave and charmeuse is a fluid silky one, so one label covers two
  looks. That fits satin's biggest confusion being linen and cotton.
- **"grip" counts as viscose**, and viscose is a frequent source of false alarms for crepe and
  marina.

The share of labels that came from the description fallback can't be counted from the committed
files. It's in the run's `crops.csv` (the `source` field), which stays on Kaggle. Counting it per
class is the cheapest label-noise check (section 4).

### 2e. Whole photo vs close-up

- **Within the test set:** averaging a product's close-ups helps every class, and the rare ones
  most. Georgette goes from crop-level F1 0.12 to product-level 0.30, marina 0.28 → 0.40, satin
  0.29 → 0.40, crepe 0.31 → 0.40 (`metrics.json`, `new_head.crop` vs `new_head.product`). A
  single close-up of georgette is close to a guess.
- **At scan time:** the head is trained on 224 px weave close-ups cut from the shirt. The scanner,
  by default, gives it the whole photo (or the garment box). Weave close-ups at scan time are
  behind `TEXPILOT_FABRIC_CROPS=1` and off by default (`services/vision/scanner.py` on main). The
  check that compares the two on test products (`training/pk_fabric/eval_views.py`, added on main
  in `4a187f4` on 27 Dec 10:31) came **after** the latest training run's commit (`b11865f`).
  So no whole-photo vs close-up result exists yet in `docs/pk-fabric` or `docs/retrain-v2`. The
  next training run will write it under `new_head.scan_views` in `metrics.json`. Until then the gap
  between the test numbers above and what a live scan sees is **unmeasured**.
- **Update, 27 Dec evening (scanner task):** that check has since run in a separate fabric run that
  included it. On products the model never saw, scan-time close-ups raised right answers from 32 % to
  46 % against the whole photo. The scanner task turned close-ups on in the deploy prepared on branch
  `claude/scanner-depth-3`; they reach live scans only once that deploy is run. Per-class numbers from
  that check are not in this write-up.

---

## 3. What the "not sure" rule does

The rule (`train.py` `threshold_for`, `services/vision/fabric_type.py`) is one global threshold on
the top class's probability. It is set on validation products as the lowest confidence at which
answered products are right 90% of the time. Below it the scan reports `answered: false` and no
label. It never guesses.

| Run | Answered | Right when answering |
|---|---:|---:|
| 20 Dec | 16.9% | 90.0% |
| 22 Dec | 18.0% | 92.1% |
| 23 Dec | 20.9% | 87.6% |
| 24 Dec | 21.2% | 87.2% |
| 26 Dec | 16.0% | 91.0% |
| 27 Dec | 15.8% | 90.3% |

Source: each run's `metrics.json`, `new_head.product`. On 27 Dec that is about 299 answered of
1,889, roughly 270 right.

**Per-class coverage for georgette, crepe, marina and satin can't be computed from the committed
files.** The runs save only the overall coverage, not per-product confidences. With 9–16 test
products per weak class, even a per-class figure would rest on one to three answered products.
The honest statement for the jury: the 90% holds overall, and nobody has measured it for any
single class yet. A one-line addition to the run's report (answered and right per true class)
would give it on the next run. That is training code, so I didn't add it.

An indirect hint from a different head and dataset (the TextileNet structure head, not this one):
`training/textilenet/results/abstain/per_class_abstain_test.csv` shows crepe abstaining 41% of the
time and right 65% when it answers, satin 27% / 78%, against chiffon 12% / 94%. Rare, ambiguous
classes there get fewer answers and less reliable ones. Expect the same here, but don't quote it
as this head's number.

**Which head is actually served matters here.** The copy in `scanner/models/pk-fabric-v1` on this
machine is the **16 Dec** 15-class head (threshold 0.78), which has **no** georgette, crepe,
marina or satin class at all. The Makefile's default download (`PK_FABRIC_URL`) is the **20 Dec**
24-class release. I couldn't see which one the deployed server runs. Check that before the demo.

*Checked 28 Dec:* the deploy command the scanner task gives (on `claude/scanner-depth-3` and on main)
runs `make fault-v2 pk-fabric` first. That target deletes the old `models/pk-fabric-v1`, downloads the
20 Dec 24-class release, checks its SHA-256 against the Makefile, and `deployment/modal_scanner.py`
then bundles that folder. So a deploy run with that command serves the 24-class head; the 16 Dec copy
only matters if someone deploys without running `make pk-fabric` first.

---

## 4. Next steps, ranked

Gains are estimates. Where a number is computed from a run file, it says so.

### Before the presentation (no retraining, no Kaggle)

| # | Step | Expected gain | Cost |
|---|---|---|---|
| 1 | **Report family-level answers next to the class answer** on slides. Proposed groups: sheer (chiffon, georgette, organza, net), shiny (satin, silk), light cotton (lawn, cambric, cotton), winter weave (khaddar, karandi, marina, slub), patterned weave (jacquard, dobby), knit (jersey, fleece); the rest stay single. | Top-1 57.2% → **67.3%** on the same test products (computed by mapping `confusion.csv` answers to groups). The 4-group merge in `results.md` gives 64.4% on 27 Dec (65.6% recomputed on 20 Dec; `results.md` says 65.9%). Family F1: sheer 0.77, knit 0.82, winter weave 0.69, patterned 0.65, light cotton 0.61, shiny 0.49. | Slides only. Showing it in the app means summing probabilities per family, a scanner change for the session that owns it. |
| 2 | **Show an honest per-class table with the 95% intervals** (section 1) and say plainly which classes are reliable. | Credibility. Avoids a juror finding the 0.30 on their own. | Slides only. |
| 3 | **Lead with "right 90% of the time when it answers, and it says not sure otherwise"** (15.8% answered), next to the 57% forced-answer top-1. | Turns the abstain rule into the story it is. | None. |
| 4 | **Demo on strong classes** (denim, wash-and-wear, jersey, fleece, wool, velvet, chiffon). Don't demo georgette, crepe or marina live. | Avoids a live miss on a class with 9–16 test products. | None. |
| 5 | ~~**Confirm which head the deployed server loads**~~ (checked: the given deploy command fetches the 20 Dec 24-class head) (16 Dec, 15 classes, vs 20 Dec or later, 24 classes) and that the slides quote that head's numbers. | Prevents quoting 24-class numbers for a 15-class model. | Minutes. Config check by the owning session. |

### After the presentation

| # | Step | Expected gain | Cost |
|---|---|---|---|
| 6 | **Count label sources per class** from the run's `crops.csv` (shirt / title / description). Hand-check the georgette, crepe, marina and satin products, about 600 in all, and drop dupatta-only labels. Split "cotton satin" from satin. | Probably the largest gain per hour for these classes. Size unknown until the count is done. | About 1 day of one person. Touches labelling code (owning session). |
| 7 | **Add per-class coverage and accuracy-when-answering to the run report**, and read the `scan_views` result that the next run already produces. | Answers section 3 and the whole-photo vs close-up question with numbers. Decides whether to turn on `TEXPILOT_FABRIC_CROPS`. | A few lines of training code plus one scheduled run. |
| 8 | **Collect more georgette, crepe and marina products.** Scraping the current 16 shops has stalled. Candidates already listed as "not used yet" in the dataset card: khaadi, sapphire (terms still to confirm), or labelled close-ups shot in a fabric market. | The F1 intervals are 0.23–0.45 wide now. 50+ more products each would roughly halve that, and is the only route to real improvement for these classes. | Days. Terms checks first. |
| 9 | **Correct for class frequency** at serving: shift the bias by the log of the real-world class mix, tuned on validation. | Fewer false georgette, crepe and marina answers (precision up, recall down). Net F1 effect unknown. | Small post-hoc change, no encoder retrain. |
| 10 | **Merge, or answer at family level only**, where the data can't separate classes: lawn/cambric, and georgette into sheer, unless steps 6 and 8 fix them. | Small on headline top-1 (lawn+cambric alone: 57.2% → 58.9%; georgette into chiffon: 57.4%) because the weak classes are small. Mainly an honesty gain. | Training config. |
| 11 | **Phone-photo check** (see below). | The only number that reflects real use. | Needs the team's phone set. |
| 12 | Fine-tune the encoder or use higher-resolution close-ups. | Unknown. The head is linear on frozen features today. | GPU budget. Biggest change. |

---

## 5. What to say to the jury

> On catalogue photos of 1,889 Pakistani shop products the model never saw, TexPilot names the
> fabric type out of 24 correctly 57% of the time (macro F1 0.56). The previous model managed 27%
> on the same photos. Grouped into fabric families it is right 67% of the time. When it is
> confident enough to answer, which is about one product in six, it is right 90% of the time.
> Otherwise it says "not sure" instead of guessing. Four fabrics are weak: georgette, crepe,
> marina and satin, at F1 0.30–0.40. That is mainly because Pakistani shops list very few of them
> online. We have only 76–104 products of georgette, crepe and marina, against 500 to 700 for
> most fabrics, and 9–16 test products each, so their scores have wide error bars. Their labels
> also come from shop descriptions that sometimes name the dupatta's fabric rather than the
> shirt's. Lawn and cambric are close to identical in a photo, and we are open about that. These
> are catalogue photos, not phone photos, and measuring on real phone photos is our next step.

(For the fault check: the served fault model scores macro F1 0.871 on the WFDD test split,
`docs/results.md`. The 26 Dec v2 retrain skipped its evaluations for lack of time,
`docs/retrain-v2/2026-12-26-full/report.md`, so quote only the served model's number.)

---

## Real phone-photo check: not run

It couldn't be run from this environment:

- **No phone photos.** `scanner/data/phone/` (gitignored, per `docs/phone-test-set.md`) isn't on
  this machine.
- **No encoder weights.** The fabric-type head is a linear layer on the scanner-v8 SigLIP encoder
  (`vit_so400m_patch16_siglip_384.v2_webli+lora-625a9fe1`). `scanner/models/scanner-v8` isn't
  here. Only the small 16 Dec head is (`scanner/models/pk-fabric-v1`), and that head lacks the weak
  classes anyway.
- **No script.** `services/vision/scanner.py` on main says crops stay off "until
  scripts/eval_fabric_views.py shows a gain on real photos", but no file of that name exists on
  any branch. Only `training/pk_fabric/eval_views.py` exists, and it runs on shop test photos
  inside a training run.

What the check needs:

1. Phone photos of real Pakistani garments, with a **Pakistani fabric-type** column. The existing
   `phone_ground_truth_template.csv` uses the TextileNet class list, not khaddar, lawn, karandi and
   the rest. It needs at least 10–15 garments per class to say anything per class, deliberately
   including georgette, crepe, marina and satin, and lawn next to cambric, with the fabric taken
   from the purchase tag or receipt rather than guessed.
2. The served encoder (`models/scanner-v8`) and the head under test (the 20 Dec or 27 Dec
   release), on one machine. A CPU is fine for about 100 photos.
3. A small script that scans each photo twice, whole photo and with `TEXPILOT_FABRIC_CROPS=1`. It
   should report top-1, family top-1, coverage and accuracy when answering, per class and overall.
   Each scan should be recorded with the head's run id.
