import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateCuts, evaluateWfddTest, WFDD_TEST_COUNTS } from "../scripts/evaluate-cuts.ts";

// 28 × 37 pixel pieces on a 128 × 128 image, arranged 4 across and 3 down.
const good = {
  id: "grid_cloth/test/good/01.png", fabric: "grid_cloth", width: 128, height: 128,
  reference: "trained", boxes: [], mask: [],
};
const defect = {
  ...good, id: "grey_cloth/test/line/01.png", fabric: "grey_cloth",
  boxes: [[0, 0, 1 / 128, 1 / 128]], mask: [[0, 0, 1]],
};
const replay = (...rows: object[]) => evaluateCuts(rows.map(r => JSON.stringify(r)).join("\n"));

test("scores the three layouts against masks and counts false alarms on good fabric", () => {
  const report = replay(good, defect, { ...good, id: "grid_cloth/test/good/02.png", boxes: defect.boxes },
    { ...good, id: "grid_cloth/test/good/03.png" });
  assert.equal(report.totals.model.macroF1, (2 / 3 + 4 / 5) / 2);
  assert.equal(report.totals.model.accuracy, 3 / 4);
  assert.equal(report.byActual.good.model.macroF1, null);
  assert.equal(report.byActual.good.model.fp, 1);
  assert.equal(report.byFabric.grey_cloth.plain.contaminatedPieces, 1);
  assert.equal(report.totals.fixed.cleanPieces, 46);
  assert.equal(report.totals.optimized.cleanPieces, 48);
  assert.equal(report.totals.optimizedVsFixed.imagesGainingCleanPieces, 2);
});

test("missed faults leave plans unchanged and half-open pixel runs count each affected piece once", () => {
  const { totals } = replay({ ...defect, boxes: [],
    mask: [[0, 0, 28], [1, 1, 3], [37, 27, 29], [111, 0, 1], [0, 112, 113]] });
  assert.equal(totals.model.fn, 1);
  assert.deepEqual(totals.plain, {
    plannedPieces: 12, cleanPieces: 9, contaminatedPieces: 3, imagesWithContamination: 1,
  });
  assert.deepEqual(totals.fixed, totals.plain);
  assert.deepEqual(totals.optimized, totals.plain);
});

test("records when extra placements expose more flaws and reduce clean output", () => {
  const { totals } = replay({ ...defect, mask: [[0, 0, 1], [37, 0, 1], [38, 0, 1], [111, 0, 1]] });
  assert.equal(totals.fixed.plannedPieces, 11);
  assert.equal(totals.optimized.plannedPieces, 12);
  assert.equal(totals.optimizedVsFixed.imagesLosingCleanPieces, 1);
  assert.equal(totals.optimizedVsFixed.cleanPiecesDelta, -1);
});

test("rejects missing evidence, invalid coordinates and repeated images", () => {
  assert.throws(() => replay(), /No predictions/);
  assert.throws(() => replay(good, good), /Line 2: .*Duplicate image/);
  assert.throws(() => replay({ ...defect, mask: [] }), /mask inconsistent/);
  assert.throws(() => replay({ ...good, boxes: null }), /Missing predicted boxes/);
  assert.throws(() => replay({ ...defect, mask: [[0, 0, 129]] }), /Invalid mask run/);
  assert.throws(() => replay({ ...defect, boxes: [[0, 0, 1.2, 1]] }), /Box coordinates/);
});

test("splits defective images by detection and counts defect-overlapping pieces", () => {
  const { byDetection } = replay(defect, { ...defect, id: "grey_cloth/test/line/02.png", boxes: [] });
  assert.equal(byDetection.flagged.images, 1);
  assert.equal(byDetection.missed.images, 1);
  assert.equal(byDetection.missed.optimized.contaminatedPieces, 1);
  assert.equal(byDetection.flagged.optimized.contaminatedPieces, 0);
  assert.equal(replay(good).byDetection.missed.images, 0);
});

test("bootstrap is seeded, paired and exact when every image agrees", () => {
  const input = [good, defect].map(r => JSON.stringify(r)).join("\n");
  const { bootstrap } = evaluateCuts(input);
  assert.deepEqual(bootstrap, evaluateCuts(input).bootstrap);
  assert.equal(bootstrap.replicates, 10_000);
  // One image per fabric: every replicate is the observed data, so the interval collapses to the estimate.
  const { cleanPieces: c, contaminatedPieces: x } = bootstrap.optimizedVsFixed;
  assert.deepEqual(c, { estimate: 1, low: 1, high: 1 });
  assert.deepEqual(x, { estimate: 0, low: 0, high: 0 });
  assert.equal(bootstrap.optimizedVsPlain.cleanPieces.estimate, 1);
});

test("bootstrap interval brackets the estimate and keeps fabric counts fixed", () => {
  const rows = [1, 2, 3, 4].map(i => ({ ...defect, id: `grey_cloth/test/line/0${i}.png`, boxes: i % 2 ? defect.boxes : [] }));
  const { cleanPieces } = replay(...rows, good).bootstrap.optimizedVsFixed;
  assert.ok(cleanPieces.low <= cleanPieces.estimate && cleanPieces.estimate <= cleanPieces.high);
  assert.ok(cleanPieces.low < cleanPieces.high);
});

// Rows with the right categories and counts, cheap enough to build (tiny images).
const split = () => Object.entries(WFDD_TEST_COUNTS).flatMap(([key, n]) => {
  const [fabric, category] = key.split("/");
  return Array.from({ length: n }, (_, i) => ({
    id: `${key.split("/")[0]}/test/${category}/${i}.png`, fabric, width: 8, height: 8, reference: "trained",
    boxes: [], mask: category === "good" ? [] : [[0, 0, 1]],
  }));
});
const strict = (rows: object[]) => evaluateWfddTest(rows.map(r => JSON.stringify(r)).join("\n"));

test("the frozen-split entry point accepts exactly 444 images and rejects anything else", () => {
  assert.equal(strict(split()).rows.length, 444);
  assert.throws(() => strict(split().slice(1)), /Expected \d+ \w+\/\w+ images, found/);
  assert.throws(() => strict([...split(), { ...split().find(r => r.id.includes("/good/")), id: "grey_cloth/test/good/extra.png" }]), /Expected 21 grey_cloth\/good/);
  const swapped = split().map((r, i) => i ? r : { ...r, id: "grey_cloth/test/blob/0.png", mask: [[0, 0, 1]] });
  assert.throws(() => strict(swapped), /Unknown WFDD category grey_cloth\/blob/);
  assert.throws(() => strict(split().map(r => r.fabric === "pink_flower" ? { ...r, id: r.id.replace("pink_flower/test/defect", "pink_flower/test/line") } : r)), /Unknown WFDD category pink_flower\/line/);
});
