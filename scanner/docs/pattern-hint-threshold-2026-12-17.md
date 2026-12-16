# Pattern hints: a stricter threshold from the real-photo run (17 Dec 2026)

## Why

The pattern-break check runs only on fabric the fault model does not know. Since 16 Dec its
spots are hints ("Worth a quick look"), not faults. The real-photo run
(`docs/pattern-break-real/2026-12-16/`, 11,262 photos from 16 public sources) showed that at
its own threshold, 1.9, it marked **22 % of clean photos**. A clean shirt would get "worth a
quick look" about one time in five, which is the same doubt Anas complained about.

## What the real run shows

* Separation is moderate: the photo score tells clean from defect with AUROC 0.76 over all
  sources, 0.90 on ITD and 0.98 on mendeley_663j, but 0.55 on MVTec and **0.47 on WFDD**
  (no better than chance there). On WFDD fabrics the fault model itself is trained, so the
  pattern check does not run on them in the app.
* False alarms come from fabric with natural variation: fabrid (57 % of clean photos marked),
  biodegradable fabrics (31 %), textileclass7 (27 %), WFDD (31 %). Uniform industrial
  fabrics (AITEX, ITD, MVTEC) stay under 1 %.

## The choice

`HINT_THRESHOLD = 4.7` in `services/vision/fault.py`; the check's own `THRESHOLD` (1.9) is
unchanged. To avoid grading a threshold on the photos that chose it, each source was left
out in turn: the threshold was chosen on the other 15 so their clean false alarms were at
most 5 %, then measured on the source left out (`scripts/pattern_hint_threshold.py`).

| | At 1.9 (before) | At 4.7 (now) |
|---|---|---|
| Clean photos given a hint, sources held out | 22.0 % | **5.6 %** |
| Defect photos given a hint, sources held out | 60.1 % | **29.0 %** |
| Worst single source (fabrid), clean | 56.9 % | 30.1 % |

The cost is real: about half the defect photos that got a hint before no longer do
(holes 77 % to 37 %, stains 61 % to 21 %, broken yarns 48 % to 21 %, counted by "anything
marked", not by a box on the defect). Hints never set the verdict, so this changes how often
"No faults found" comes with a "worth a quick look" line, not which photos read as faulty.
Defect counts are "the photo got any hint", so they overstate hits on the defect itself.

## Next

`PatternBreak.channels` now records, per channel (L, a, b, texture E, colour novelty N,
lattice residual R), the scores of its two strongest regions. If the real-photo kernel writes
that field into its rows, one run can compare other rules offline (drop a noisy channel,
require a gap between the strongest region and the next), instead of one run per rule.
