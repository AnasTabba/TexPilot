# Fault check on fabric the model never saw (16 Dec 2026)

## The problem

A clean cotton t-shirt photo got "Check by eye. This photo has no trained reference for
faults." The fault model (Dinomaly on DINOv2, trained on WFDD) gates itself: when a photo's
fabric is unlike its training cloth it switches to judging the photo against itself
(`reference="self_relative"`). That happened on 121 of 125 real uploads. The app then showed
"check by eye" for every one of them, fault or no fault, and the API gave no plain answer.

## What changed

1. **A plain verdict on every scan** (`services/vision/fault_verdict.py`, new fields on
   `fault` in the API, all additive):
   * `no_fault`: "No faults found." Confidence `high` on trained fabric, `medium` on
     unfamiliar fabric, with a one-line note on what can be missed.
   * `possible_fault`: boxes on the photo; each box says whether the model or the pattern
     check found it (`regions[].found_by`).
   * `retake`: only when the photo is the problem (too dark, glare, blurred, cloth too far
     away), with the exact fix in `retake_reasons`.
   * `not_checked`: the check could not run, and the text says why.
2. **A second, model-free check for unfamiliar fabric** (`services/vision/pattern_break.py`).
   It finds the cloth (dropping table, wall and care labels), learns the fabric's own
   repeat from autocorrelation, and marks blobs of colour, brightness or texture that
   break that repeat. Seams, hems, rib bands, folds and labels are line-like or masked, so
   they do not count. Each channel is compared with the photo's own fifth-strongest region,
   so a busy print does not raise every score. Runs on CPU in about 0.6 s.
   It runs only when the trained model has no reference, and it can only add boxes.
   **Since 16 Dec 2026 (evening) its boxes are hints, not faults.** On 11,262 real photos it
   flagged 22% of clean cloth (`docs/pattern-break-real/2026-12-16/`), so a spot only it found
   goes to `fault.hints[]` (`found_by: "pattern"`, `hint: true`) and the verdict text adds
   "Worth a quick look: the weave changes in one spot". It never makes `possible_fault`,
   `is_fault` or `regions`; only the fault model's own findings do.

## How well it works (synthetic photos only)

Measured with `scripts/eval_pattern_break.py bench` on 800 drawn photos that were never
used for tuning (seeds 1000-1039): ten fabrics (jersey t-shirt, rib, interlock, fleece,
shirting, twill, denim, lawn print, gingham, polyester), each clean and with one defect.
Results: `docs/pattern_break_eval.json`.

| | Result |
|---|---|
| False alarms on clean photos | 32 of 400 (8.0 %); plain jersey t-shirt 5 of 40 |
| Defects caught with a box on them | 137 of 400 (34 %) |
| Holes | 62 of 71 (87 %) |
| Colour spots | 52 of 66 (79 %) |
| Dropped-stitch ladders | 5 of 15 |
| Snags | 13 of 66 |
| Stains | 4 of 71 |
| Slubs, broken yarns, needle lines | 1 of 111 |

Stricter thresholds trade catches for false alarms: at 2.2, 17 of 400 false alarms and 122
caught; at 3.0, 11 and 104. The threshold stays at 1.9, chosen on the tuning seeds.

These are drawn photos, not camera photos. They show the logic works and where it is
blind (faint stains and single-yarn faults); they do not show real-world rates. The deep
model's own self-relative rule flags 4.4 % of clean WFDD photos; its rates on unfamiliar
real fabric, and the two together, still need measuring on real photos:
`scripts/eval_pattern_break.py folder DIR` takes a folder with `clean/` and `defect/`.
The open fabric-defect sets could not be downloaded from this machine.

## Tests

`tests/test_fault_verdict.py` (every verdict and retake reason), `tests/test_pattern_break.py`
(a clean knit t-shirt photo gives no fault, a hole is found and boxed, a tiny crop is not
judged, trained results are left alone), and API round trips in `tests/test_api_fault.py`
(a clean unfamiliar fabric returns `no_fault` with `medium` confidence and no "eye" text).
