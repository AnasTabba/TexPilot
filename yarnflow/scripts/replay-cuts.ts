/**
 * Offline replay page for the WFDD cutting experiment. Reads the frozen predictions, never reruns inference.
 *   node --experimental-strip-types scripts/replay-cuts.ts [predictions.jsonl report.json out.html]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { deepStrictEqual } from "node:assert/strict";
import { evaluateWfddTest, hit } from "./evaluate-cuts.ts";

const dir = import.meta.dirname;
const [predPath = `${dir}/../../scanner/runs/cut_benchmark/predictions.jsonl`,
  reportPath = `${dir}/../../scanner/runs/cut_benchmark/report.json`,
  outPath = `${dir}/../../scanner/runs/cut_benchmark/replay.html`] = process.argv.slice(2);

// Strict: the same 444-image frozen split check as the evaluator CLI.
const { rows, report } = evaluateWfddTest(readFileSync(predPath, "utf8"));
// The stored report must be exactly what these predictions produce, or the page would show unrelated numbers.
deepStrictEqual(report, JSON.parse(readFileSync(reportPath, "utf8")));

const previewFile = join(dirname(predPath), "previews.json");
const previews = existsSync(previewFile) ? JSON.parse(readFileSync(previewFile, "utf8")) : null;
if (previews) deepStrictEqual(previews.predictions_sha256, report.predictionsSha256);

const images = rows.map(({ row, plans }) => {
  const { id, fabric, width, height, reference, boxes, mask } = row;
  const cuts = (ps: typeof plans.plain) => ps.map(p => [p.x, p.y, hit(p, mask) ? 1 : 0]);
  const photo = previews?.images[id];
  if (previews && (typeof photo !== "string" || !/^[A-Za-z0-9+/]+=*$/.test(photo)))
    throw new Error("Invalid preview for " + id);
  return {
    photo,
    id, fabric, w: width, h: height, pw: plans.pieceWidth, ph: plans.pieceHeight, ref: reference, boxes, mask,
    plans: { plain: cuts(plans.plain), fixed: cuts(plans.fixed), optimized: cuts(plans.optimized) },
  };
});

// Per-image counts must add up to the audited aggregate.
for (const key of ["plain", "fixed", "optimized"] as const) {
  const contaminated = images.reduce((n, im) => n + im.plans[key].filter(c => c[2]).length, 0);
  const planned = images.reduce((n, im) => n + im.plans[key].length, 0);
  deepStrictEqual([planned, contaminated],
    [report.totals[key].plannedPieces, report.totals[key].contaminatedPieces], key);
}

const json = JSON.stringify({ report, images }).replace(/[<\u2028\u2029]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const template = readFileSync(`${dir}/replay-cuts.html`, "utf8");
writeFileSync(outPath, template.replace("__DATA__", () => json));
console.log(`${outPath}: ${images.length} images, ${(json.length / 1e6).toFixed(2)} MB data`);
