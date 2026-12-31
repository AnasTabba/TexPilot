# Depth: from a defect spotter to roll inspection

Branch `claude/scanner-depth`, 16 Dec 2026. Code: `services/inspection/`, API: `services/api/roll.py`,
tests: `tests/test_roll_inspection.py` (46), evaluation: `scripts/eval_roll.py` → `docs/roll_eval.json`.

## Why this direction

Until now the scanner answered one question per photo: "is there a fault here?". A factory does not
buy or sell photos. It buys and sells **rolls**, and every roll is accepted or rejected on a points
grade agreed with the buyer, most often the four-point system of ASTM D5430. Our own research notes
say it plainly (`research/qc/study-protocol.md`, `sampling-sop.md`): "Four-point/40-point grading is
not implemented", and "no points/100yd² without inspected area, defect size and an authorized scheme".

So the deepest next step is not another detector. It is the chain a real inspection system runs
after the detector, and every link of it is something a photo-level spotter cannot do:

| Link | Question it answers | Before | Now |
|---|---|---|---|
| Scale | How big is this fault in millimetres? | pixels only | per-rig calibration from the printed card, with uncertainty |
| Roll map | Where on the roll is it? Is it the same fault as in the last photo? | each photo alone | photos placed along the roll; duplicates merged; running faults joined across photos |
| Grade | Does this roll pass the buyer's limit? | none | D5430 Option A points per linear yard (cap 4), points per 100 sq yd, PASS / FAIL / BORDERLINE |
| Honesty | How sure is the grade? What was not looked at? | none | points as an interval from measurement error; coverage on a 10 mm grid; gaps to re-shoot |
| Cause | Which machine made it? | none | repeating faults → roller circumference (and its name from the factory's list); lines → warp end / needle; marks → loom stops; edges; bursts; each with a chance-level test |

Options weighed and not chosen as the main line: active learning from operator corrections (needs
operators and weeks of use we do not have before 31 Dec); a stronger detector (the dataset thread
owns retraining); explainability overlays (the heat map already exists). Calibrated per-photo
confidence matters, but on its own it is still a photo-level feature; here uncertainty is carried
through to the roll grade instead.

## What was built

**Scale** (`scale.py`). A fixed rig (phone on a stand over the table) is calibrated once with the
card's ArUco marker: mm per pixel from the four corners, refused if the sides differ by more than
5 % (camera not square to the cloth), uncertainty from corner error and side spread.
`POST /api/v1/roll/calibrate`. A photo can also declare `frame_mm` directly.

**Scale from the weave, no card** (`weave_scale.py`). A woven fabric is its own ruler: its spec
sheet gives the finished ends and picks per inch, and the photo shows how many pixels one thread
takes, measured the way the flatbed spec scan measures it (`threads.py`). With both counts, warp
and weft give two independent scales that must agree, which catches a wrong count, a harmonic of
the weave, and a tilted camera. It needs a rough scale to start from: how wide the photo is on
the cloth, to within about 25 %, or the rig's calibrated scale. Threads finer than the camera can
resolve make a beat pattern, and on fresh test photos no test on the photo alone told that
pattern from real threads, so each direction is only searched near the spacing the rough scale
predicts. Threads finer than 3 pixels are refused, and so are spacings under 3.9 pixels when the
rough scale leaves room for finer threads. Given the rig's calibrated scale, it doubles as a
check that the camera has not moved.
`POST /api/v1/roll/calibrate-weave`.

**Four-point rules** (`fourpoint.py`), from the D5430 text: 1/2/3/4 points for ≤3, ≤6, ≤9, >9 in
(75/150/230 mm metric); at most 4 points in any linear yard (or metre); 4 points in every yard a
running defect over 9 in crosses; 4 points for a full-width defect; points per 100 sq yd =
3600 × P / (W in × L yd), per 100 m² = 100 000 × P / (W mm × L m). Not in the standard, and therefore
options: the acceptance limit (default 40, the buyer's choice) and the trade rule for holes
(≤1 in: 2 points, larger: 4).

**Roll map and grade** (`roll.py`). Each photo's regions go onto the roll in mm. Regions from
*different* photos are one defect when they are the same fault seen twice in the strip the two photos
share, or a running fault that carries on into the next photo; regions inside one photo are never
merged, because the fault model already separated them. Views are matched one-to-one for each pair
of photos, nearest first, and only when they cover about the same span on both axes, so two spots
15 mm apart are not chained into one through a third photo, and a loom stop crossing a warp streak
stays two defects. The join gap is 10 mm plus each photo's placement and scale uncertainty
(`position_uncertainty_mm`, `rel_uncertainty`), so a photo placed by hand 30 mm off does not count
its faults twice; the same slack lowers the low end of the joined defect's length instead. A box cannot say whether a fault runs along
its side or its diagonal, so length is an interval [longest side, diagonal], widened by the scale's
uncertainty and 1 mm per edge. Points follow for both ends, so the grade is an interval, and a limit
inside it gives **BORDERLINE** with the defects that decide it listed for a tape measure. Photos whose
fault check did not run or whose capture failed are **not** clean cloth: their area is a gap to
re-shoot and is left out of the per-area denominator; below the coverage minimum (default 95 %) the
verdict is **INSUFFICIENT_COVERAGE**. Photos judged by the self-relative rule are named.

**Causes** (`attribution.py`). The idea is the one web-inspection systems use (e.g. US 7,797,133, 3M):
a fault that repeats at the same cross-web position every N mm is a roller of circumference N.
Faults are grouped in lanes across the width; candidate periods come from the spacings to the next
few faults (up to two missed turns); the period with most faults in phase wins, refined by least
squares, and the longest multiple that keeps 85 % of them replaces a fraction (p/2, p/3) of it. The
period gives the roller diameter (p/π) and, from a factory list of circumferences (±3 %), its name.
Shape rules find lengthwise lines (warp end or reed mark; needle line for knits) and full-width marks
(loom stop or restart; course mark for knits). Edge crowding is an exact binomial test against the
edge bands' share of the width; bursts are a Poisson test per metre with a Bonferroni correction.
Repeats use a Monte Carlo test: the same number of faults placed at random, 200 runs (stopped early
once five chance matches appear), so the smallest reportable p is 1/201 ≈ 0.005. Only p < 0.01 is
reported; four faults in phase are the minimum.

## How it was checked

1. **Arithmetic against the standard**: band edges, the 4-per-yard cap, running and full-width
   rules, the per-100 formulas against worked numbers (40 points, 60 in, 100 yd → 24.0).
2. **Geometry**: overlap duplicates counted once, retaken photos counted once, misplaced photos
   matched within their stated uncertainty, crossing faults kept apart, close faults not chained, running faults joined into one 4-point-per-yard
   defect, rotated photos (`along_axis: "x"`), unusable photos becoming gaps, coverage and the
   denominator.
3. **Pixels to points**: a 127 mm streak drawn on synthetic twill, found by the fault detector
   (stub network scoring darkness), placed on the roll and scored 2 points with the true length
   inside the measured interval.
4. **Simulated rolls** (`scripts/eval_roll.py`, 50 rolls per row, 1.5 m × 30 m, 500 × 400 mm photos,
   10 % overlap). These are **simulations, not factory rolls**; they test the logic, not the fault
   model.

With perfect detection the grader is exact: the true points lie inside the reported interval on
450 of 450 rolls and no verdict is wrong (between 2 % and 14 % are BORDERLINE where the truth sits
near the limit). Causes:

| Scenario (default rig: 2 mm jitter, 5 % missed, 0.02 false regions per photo) | Cause found | Wrong machine diagnosis | Period error | Roller named |
|---|---|---|---|---|
| Random faults only (8 / 25 / 60) | n/a | 0 % / 2 % / 0 % | | |
| Roller, 471 mm, + 8 random | 100 % | 0 % | 0.0 mm | 100 % |
| Roller, 1200 mm, + 20 random | 100 % | 0 % | 0.3 mm | 94 % |
| Warp line + 8 random | 100 % | 0 % | | |
| 2 loom stops + 8 random | 100 % | 4 % | | |
| Selvedge faults (7) + 8 random | 98 % | 2 % | | |
| Burst (8 in 0.8 m) + 8 random | 100 % | 0 % | | |

On a harsh rig (5 mm jitter, 20 % missed, 0.1 false regions per photo, 5 % photos unusable) rollers,
lines and stops are still found (96–100 %), edge crowding and bursts drop to 46 % and 58 %, and
24–42 % of rolls are correctly refused as INSUFFICIENT_COVERAGE instead of graded.

**What limits the grade is the fault model, not the grading**: the points error grows with false
regions per photo (mean error −1.6, −0.4, +3.1, +10.2, +23.1 points per 30 m roll at 0, 0.005,
0.02, 0.05, 0.1 false regions per photo; verdicts right 82 %, 84 %, 86 %, 66 %, 66 %; figures from
`roll-inspection-1`, within 0.2 points of `roll-inspection-2`). A 30 m roll
here is 252 photos, so a fault model needs well under one false region per hundred photos for a
trustworthy roll grade. That is a measurable target for the retrained model.

**Scale from the weave** (`scripts/eval_weave_scale.py`, synthetic cloth, every photo given a
rough width guess off by a random 0.8 to 1.25 times). On 360 random held-out photos never used
while tuning (random weave, 150 to 320 ppi, 1.5 to 16 pixels per thread, ±5° tilt, uneven
spacing, thick yarns, noise, and blur, JPEG and uneven light on 60 %): of 329 whose threads the
photo can resolve, 314 gave the right scale (true value within two reported uncertainties), 15
were refused and none was wrong; all 31 with threads too fine were refused. On the 108-photo tuning
grid: 61 right, 11 refused, 0 wrong; all 36 too fine refused. The refusals are mostly threads 3 to
4 pixels apart, the price of never handing back a beat pattern.

The first version worked from the photo alone. On the tuning grid it looked perfect after one
fix, but on the first 120 held-out photos it refused 9 clear, coarse cloths as "too fine" and
accepted 2 of 10 too-fine ones with the scale 25 % to 95 % wrong. Over 240 photos, neither a
near-limit power test nor a harmonic test separated beats from threads, and some beats passed
the warp/weft check, so the rough scale became a requirement. Synthetic cloth is regular, so the
0.05 % median error says nothing about real cloth; the declared count's tolerance (3 % by default)
is the honest uncertainty.

**Photo placement.** Real photos are not placed exactly: a hand-held phone is off by centimetres,
the scale drifts with the camera's height, operators keep a retake. With exact fault boxes, the
same 50 simulated rolls (12 random faults, a warp streak, two loom stops crossing it) graded by the
first version (`roll-inspection-1`, touch within 10 mm and join everything that touches) and the
current one (`roll-inspection-2`, the matching above):

| Photo placement | True points inside the interval, v1 → v2 | Something counted twice, v1 → v2 |
|---|---|---|
| As planned, 10 % overlap | 100 % → 100 % | 0 % → 0 % |
| 50 % overlap | 78 % → 100 % | 2 % → 0 % |
| Scale off by 3 % per photo, 30 % overlap | 72 % → 92 % | 18 % → 6 % |
| Placed 15 mm off (1 sigma), 30 % overlap | 48 % → 96 % | 38 % → 2 % |
| Placed 30 mm off (1 sigma), 30 % overlap | 24 % → 86 % | 74 % → 8 % |
| 20 % of photos sent twice | 90 % → 98 % | 2 % → 0 % |

Most of the v1 misses at 50 % overlap came from separate faults joined through a third view, or a
loom stop joined with the warp streak it crossed (one full-width defect instead of a stop plus a
running streak). A missing photo is a gap like an unusable one: the cloth it would have shown is
left out of the denominator and counts against coverage.

## Limits (say these out loud)

- No factory roll has been graded yet. Points from photos have not been compared with a human
  inspector's points on the same roll. That is the next real test: one roll, inspected by hand
  and by the rig, both scored.
- Defect size comes from the fault model's box, so a model that draws loose boxes inflates points.
- The defect type (needed for the hole rule) only exists once the naming classifier is wired in.
- Face side only; hidden faults are invisible to a camera.
- Scale from the weave is checked only on synthetic cloth so far; real cloth is less regular and
  its finished counts drift from the spec sheet. It needs a rough photo width (within about 25 %)
  and refuses threads closer than about 4 pixels unless that guess rules out finer ones.
- The cause rules give the likely machine or process. A person confirms it at the machine.

## API

`POST /api/v1/roll/grade` (JSON) → `RollReport`. Schema: `services/inspection/schemas.py`.

```json
{
  "roll_id": "R-1042", "width_mm": 1500, "length_mm": 30000,
  "construction": "woven", "units": "imperial", "acceptance_points": 40, "min_coverage": 0.95,
  "machines": [{"name": "calender roll 2", "circumference_mm": 471}],
  "frames": [
    {"frame_id": "F0", "start_mm": 0, "x_offset_mm": 0, "along_axis": "y",
     "position_uncertainty_mm": 0,
     "scale": {"frame_mm": [500, 400], "rel_uncertainty": 0.01, "source": "rig"},
     "regions": [{"box": [0.1, 0.2, 0.15, 0.24], "score": 0.9, "type": null}],
     "fault_checked": true, "reference": "trained", "capture_ok": true}
  ]
}
```

`regions`, `reference` and `fault_checked` are copied from each `POST /api/v1/scan` result's
`fault` (`fault_checked` is false when `fault` is null or `skipped_reason` is set).
`position_uncertainty_mm` (default 0) is how far `start_mm`/`x_offset_mm` may be off, 1 sigma: 0 for
a rig with an encoder, 10–30 for photos placed by hand. The report:
`grade` {verdict, points [low, high], points_per_100 [low, high], unit_area, coverage,
inspected_length_mm}, `defects` [{defect_id, box_mm, length_mm [low, high], points [low, high],
continuous, full_width, frames, yards}], `linear_units` [{index, points, inspected}], `findings`
[{kind, message, likely_cause, defect_ids, position_mm, period_mm, roller_diameter_mm, machine,
p_value}], `gaps` [{start_mm, end_mm}], `borderline_defects`, `frames_not_inspected`,
`frames_self_relative`, `notes`.

`POST /api/v1/roll/calibrate-weave` (multipart `image`, `ends_per_inch` and/or `picks_per_inch`,
`approx_frame_width_mm` (rough photo width on the cloth, 1 to 10000) or `expected_mm_per_px`
(required: one of the two), optional `count_tolerance` 0.03, `warp_axis` "y") → {mm_per_px,
rel_uncertainty, image_px, frame_mm, source: "weave", thread_period_px, cross_checked, skew_deg,
agrees_with_expected, note}. Use it as a photo's `scale` with `source: "weave"`.

`POST /api/v1/roll/calibrate` (multipart `image`, optional `marker_mm`, default 30) →
{mm_per_px, rel_uncertainty, image_px, frame_mm, marker_mm, tilt_ratio}. Use `frame_mm` and
`rel_uncertainty` as every photo's `scale` while the camera and zoom stay fixed.

## Hardening done alongside

- `tests/test_edge_cases.py`: 155 edge cases (odd image modes, huge and tiny photos, NaN maps,
  broken models). A crashed model gives a "not sure" scan with `COMPONENT_FAILED`, never a 500.
- 16-bit greyscale photos decode correctly in both decoders (v1 and QC v2); they used to come out
  near white.
- A scan waits at most `TEXPILOT_SCAN_TIMEOUT_S` seconds (default 90, under the app's 120 s) for
  its models. Past that it answers `INSUFFICIENT_EVIDENCE` with a `TIMEOUT` flag. A stuck call
  cannot be killed in Python, so while two are still stuck new scans answer at once instead of
  queueing behind them.

## 16-31 Dec: making each answer honest (slide-ready numbers)

Each line is something a juror can check in this repo. Test photos are shop catalogue photos of
products never seen in training; labels come from the shops' listings, not checked by hand; none
are phone photos.

| Change | Before | After | Evidence |
|---|---|---|---|
| Pattern hints on clean cloth (real photos) | 22% of clean photos flagged | 5.6% at the chosen threshold | `docs/pattern-hint-threshold-2026-12-17.md` |
| Clean cloth the fault model never saw | "check by eye" on 121 of 125 real uploads (v1) | "No faults found" when the fabric is clean | `services/vision/fault_verdict.py`, 16 Dec |
| Fabric type head (24 Pakistani fabrics) | 17-class head, 27.5% top-1 per product | 57.2% top-1, 0.557 macro F1; right 90% of the time when it answers | `docs/pk-fabric/20261227-103709-train-full` |
| Reading the weave as the head was taught (close-ups) | whole photo: 32% right per product | 4 close-ups: 46% per product (31% -> 37% per photo) | same run, `scan_views` |
| Garment settles the fabric | t-shirt read as denim 82% and lawn 89% (first live scan, 27 Dec) | a confident t-shirt, polo, hoodie or sweater reads knit; jeans read denim | `tests/test_knit_garment.py` |
| Fault model swap considered | served v2 (16 Dec) | kept: defect F1 0.77 vs 0.73 for the 21 Dec retrain on the same real photos | `docs/retrain-v2/2026-12-27-compare` |
| Fabric family first | exact type only | "Sheer family, 92% sure": family right on 43-47% of single photos, 49% per product | `docs/fabric-answer-sets-2026-12-29.md` |
| Answer sets with a guarantee (conformal prediction) | one guess | measured, not shipped: a 90% promise needs about 10 of 24 types per photo | same |

How to say it: the scanner is right about 9 times in 10 when it names a fabric, and says "not
sure" the rest of the time; one shop photo is genuinely ambiguous (the conformal table shows by
how much), so the honest answer is often the family. The 57% figure is per product on
training-style crops; a single scanned photo gets about 30% for the exact type.

Scan time: four close-ups add about one encoder pass each (3.5 s on the 27 Dec live scan, 4 CPUs).
`TEXPILOT_FABRIC_CROPS_K=2` halves that; `TEXPILOT_KEEP_WARM=1` removes the start-up wait during a
demo (it costs Modal compute while on).
