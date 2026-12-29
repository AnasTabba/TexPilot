# Fabric family and answer sets on real scans (29 Dec 2026)

Two Kaggle checks of the served fabric-type head (digest `6dcd5eae`, 24 types, released 20 Dec):
`docs/pk-fabric/20261228-234246-train-full` and `docs/pk-fabric/20261229-021828-train-full`
(training/pk_fabric/eval_served.py). Test set: 6,000 shop photos of 2,165 products the head never
saw, at most 3 photos a product, each read the way a scan reads it (whole photo, or 4 or 2 weave
close-ups cut by services/vision/weave.py). Labels come from the shops' listings, not checked by
hand. None are phone photos.

## How often the answer is right, one photo at a time

| Read as | Type, per photo | Type, per product | Family, per photo | Family, per product |
|---|---:|---:|---:|---:|
| Whole photo | 29.7% | 30.1% | 47.0% | 48.7% |
| 4 close-ups (deployed) | 29.6% | 35.5% | 43.1% | 49.3% |
| 2 close-ups | 25.8% | 32.0% | 38.1% | 45.7% |

The 57% top-1 in the training report is per product, averaged over many training-style crops cut
with a clothes-parsing model. A single scanned photo gets about 30% for the exact type and about
45% for the family. Families: sheer (chiffon, georgette, organza, net), shiny (satin, silk), light
cotton (lawn, cambric, cotton), winter weave (khaddar, karandi, marina, slub), patterned weave
(jacquard, dobby), knit (jersey, fleece); the rest stand alone (services/vision/fabric_sets.py).

## What it takes to promise a coverage (split conformal prediction)

Cut-off fitted on half the products, measured on the other half (4 close-ups):

| Promise | Sets of | Measured coverage | Mean set size | Sets of 3 or fewer | Right when 3 or fewer |
|---:|---|---:|---:|---:|---:|
| 90% | types | 88.6% | 9.8 of 24 | 5% | 87% |
| 90% | families | 88.4% | 4.8 of 13 | 22% | 84% |
| 80% | types | 77.0% | 6.6 | 11% | 79% |
| 80% | families | 78.4% | 3.3 | 58% | 77% |
| 70% | types | 67.8% | 4.9 | 21% | 71% |
| 50% | types | 47.7% | 2.4 | 92% | 46% |

Measured coverage runs 1 to 3 points under the promise on these photos (photos of one product
are alike, so the halves are smaller than they look).

## Decision

- Served: the family with its probability, under the fabric type ("Sheer family, 92% sure").
- Not served: answer sets. To be right 9 times in 10 from one shop photo the scanner would list
  about 10 of the 24 fabrics, which tells a user nothing. `fabric_sets.CALIBRATION` stays empty,
  so no scan claims a guarantee; the app would show a set only when it holds 2 or 3 types.
- For the presentation, the table above is the honest measure of how uncertain one photo is, and
  why the scanner says "not sure" instead of guessing.
- Next lever is data, not the set: more products for the weak types, and phone photos for a real
  test (scanner/docs/fabric-weak-classes-2026-12-28.md).
