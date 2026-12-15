# TexPilot handover · 15 December 2026

**Next decision** — Can a cutter recover more usable pieces from one flawed remnant
without making rejects or extra handling too costly? Test this with a cutter before
expanding the dataset or retraining. Work on `main` and follow [AGENTS.md](../AGENTS.md).

## Demonstrate the workflow

1. Follow the [local demo instructions](../README.md#quick-start). Open `/scan` and choose
   **Flat fabric for cutting**. Fill the frame with a single flat rectangle, grain vertical.
2. Enter the roll ID, measured fabric and blank dimensions, allowances and fault clearance.
   Check each suggestion on the actual cloth, correct or dismiss it and mark missed faults.
   The web app requires a full physical review even when the detector marks nothing.
3. Compare the filtered **Fixed grid** and **Shifted strips** layouts. Print the selected
   coordinates or save the review as JSON. Keep the source photo separately. This is a
   planning aid for identical rectangular blanks. It neither releases stock nor operates a cutter.

For an offline demonstration, open `scanner/runs/cut_benchmark/replay.html` on the machine
where it was generated. Toggle the labelled mask and try **Missed defect** and **Fewer clear
pieces**. On a clean checkout, [rebuild it locally](../scanner/docs/results.md#reproduce-the-replay)
with the original WFDD archive and installed model. Photos, weights and run outputs stay out of Git.

## What the evidence supports

The frozen detector scored **macro F1 0.871 and accuracy 87.16%** on 444 WFDD laboratory
images across four fabrics. The simulation used one blank size and zero clearance. Shifting
strips produced 195 more clear pieces than the filtered fixed grid and 60 more affected pieces.
Of 212 affected pieces in the shifted layout, 146 came from images where the model had
already flagged a fault. Check the extent of each defect as well as whether it exists.
The [results and uncertainty estimates](../scanner/docs/results.md#cutting-around-faults)
do not establish factory savings or phone accuracy.

## What to do next

1. **Validate the job.** Ask a cutter for a recent rejected remnant, the blank they cut
   repeatedly, their usual layout, the time it took and the cost of a reject. Establish
   whether this is a recurring loss worth solving.
2. **Run a paired trial.** On the same remnants, record an unaided layout before showing
   model suggestions. Have a second inspector independently map defects. Compare clear blanks,
   rejects and elapsed time with overlays before cutting. Use actual costs to value the difference.
3. **Build the evaluation set.** Pair approved photos with independent measurements. Keep
   every photo from a roll in one split. Use operator corrections for error analysis, since
   the operator already saw the suggestions. Select clearance on validation rolls and evaluate
   once on unseen rolls. Prioritize missed defects and incomplete boundaries separately.
4. **Release separately.** A signed-in local scan passed through the Worker code with the real
   scanner. The new flow has not been deployed. When publishing, update the
   [Modal API](../scanner/deployment/README.md) before the web Worker, then verify a signed-in
   full-frame scan and a standard garment scan. Never add test stock to the live database.

## Where to work

- [Scan API](../scanner/services/api/main.py) and [predictor](../scanner/services/vision/scanner.py)
  handle `flat_fabric=true`. The fabric gate stays active and the garment crop is skipped.
- [Review flow](../yarnflow/src/scanner/CutPlanner.tsx) and [strip optimizer](../yarnflow/src/scanner/cut-plan.ts)
  own measurement, review and layout. The regular garment flow remains available.
- [Experiment scoring](../yarnflow/scripts/evaluate-cuts.ts) and [replay generator](../yarnflow/scripts/replay-cuts.ts)
  use the same optimizer as the web app.

The November [factory UI audit](AUDIT_REMEDIATION_REPORT.md) landed in `6a075d8`.
Its [proposals](PROPOSALS.md) remain a separate backlog.
