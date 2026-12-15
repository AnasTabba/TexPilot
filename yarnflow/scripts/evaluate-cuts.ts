/** WFDD replay. A pixel is a simulation unit, with no physical length or cost attached. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { boxToRect, planCuts, type Rect } from "../src/scanner/cut-plan.ts";

export type Run = [y: number, start: number, endExclusive: number];
export type Prediction = {
  id: string;
  fabric: string;
  width: number;
  height: number;
  reference: "trained" | "self_relative";
  boxes: number[][];
  mask: Run[];
};

/** The one contamination rule: any foreground mask pixel inside the piece (runs are half-open). */
export const hit = (p: Rect, runs: Run[]) =>
  runs.some(([y, start, end]) => y >= p.y && y < p.y + p.height && start < p.x + p.width && end > p.x);

/** The one set of layouts. Everything is placed from the boxes alone; the mask is only used for scoring. */
export function layouts({ width, height, boxes }: Prediction) {
  const sheet = {
    width, height, pieceWidth: Math.floor(width * 0.22), pieceHeight: Math.floor(height * 0.29), clearance: 0,
  };
  const plain = planCuts({ ...sheet, defects: [] }).fixed;
  const { fixed, optimized } = planCuts({ ...sheet, defects: boxes.map(b => boxToRect(b, width, height)) });
  return { pieceWidth: sheet.pieceWidth, pieceHeight: sheet.pieceHeight, plain, fixed, optimized };
}

function score(pieces: Rect[], runs: Run[]) {
  const contaminatedPieces = pieces.filter(p => hit(p, runs)).length;
  return {
    plannedPieces: pieces.length,
    cleanPieces: pieces.length - contaminatedPieces,
    contaminatedPieces,
    imagesWithContamination: Number(contaminatedPieces > 0),
  };
}

function replay(row: Prediction) {
  const { id, fabric, width, height, reference, boxes, mask } = row;
  const path = typeof id === "string" && /^([a-z_]+)\/test\/([a-z_]+)\/[^/]+\.png$/.exec(id);
  if (!path || path[1] !== fabric) throw new Error("Expected a WFDD test image ID matching fabric");
  if (reference !== "trained" && reference !== "self_relative") throw new Error("Missing fault reference");
  if (!Array.isArray(boxes)) throw new Error("Missing predicted boxes");
  if (!Array.isArray(mask) || (path[2] === "good") !== (mask.length === 0))
    throw new Error("Missing mask or mask inconsistent with WFDD class");
  for (const run of mask) {
    if (!Array.isArray(run) || run.length !== 3 || !run.every(Number.isInteger)
        || run[0] < 0 || run[0] >= height || run[1] < 0 || run[1] >= run[2] || run[2] > width)
      throw new Error("Invalid mask run");
  }
  const plans = layouts(row);
  return {
    row, category: path[2], plans,
    fabric, reference, defective: mask.length > 0, flagged: boxes.length > 0,
    plain: score(plans.plain, mask), fixed: score(plans.fixed, mask), optimized: score(plans.optimized, mask),
  };
}

export type Observation = ReturnType<typeof replay>;

function summarize(rows: Observation[]) {
  const count = (check: (r: Observation) => boolean) => rows.filter(check).length;
  const tp = count(r => r.defective && r.flagged);
  const tn = count(r => !r.defective && !r.flagged);
  const fp = count(r => !r.defective && r.flagged);
  const fn = count(r => r.defective && !r.flagged);
  const f1 = (correct: number) => 2 * correct / (2 * correct + fp + fn);
  function totals(key: "plain" | "fixed" | "optimized") {
    const total = { plannedPieces: 0, cleanPieces: 0, contaminatedPieces: 0, imagesWithContamination: 0 };
    for (const row of rows) {
      const plan = row[key];
      total.plannedPieces += plan.plannedPieces;
      total.cleanPieces += plan.cleanPieces;
      total.contaminatedPieces += plan.contaminatedPieces;
      total.imagesWithContamination += plan.imagesWithContamination;
    }
    return total;
  }
  const fixed = totals("fixed"), optimized = totals("optimized");
  return {
    images: rows.length,
    model: {
      // A single actual-class stratum cannot estimate two-class macro F1.
      macroF1: tp + fn > 0 && tn + fp > 0 ? (f1(tp) + f1(tn)) / 2 : null,
      accuracy: rows.length ? (tp + tn) / rows.length : null,
      tp, tn, fp, fn,
      trained: count(r => r.reference === "trained"),
      selfRelative: count(r => r.reference === "self_relative"),
    },
    plain: totals("plain"), fixed, optimized,
    optimizedVsFixed: {
      cleanPiecesDelta: optimized.cleanPieces - fixed.cleanPieces,
      contaminatedPiecesDelta: optimized.contaminatedPieces - fixed.contaminatedPieces,
      imagesGainingCleanPieces: count(r => r.optimized.cleanPieces > r.fixed.cleanPieces),
      imagesLosingCleanPieces: count(r => r.optimized.cleanPieces < r.fixed.cleanPieces),
      imagesWithSameCleanCount: count(r => r.optimized.cleanPieces === r.fixed.cleanPieces),
    },
  };
}

/** Parse and validate every line. Observations also carry the raw row and layouts for the replay page. */
export function parseCuts(input: string) {
  const ids = new Set<string>();
  const rows: Observation[] = [];
  for (const [i, line] of input.split("\n").entries()) {
    if (!line.trim()) continue;
    try {
      const row: Prediction = JSON.parse(line);
      if (ids.has(row.id)) throw new Error(`Duplicate image ${row.id}`);
      rows.push(replay(row));
      ids.add(row.id);
    } catch (error) {
      throw new Error(`Line ${i + 1}: ${error}`);
    }
  }
  if (!rows.length) throw new Error("No predictions");
  return rows;
}

const SEED = 0x5eed, REPLICATES = 10_000;
const CONTRASTS = { optimizedVsPlain: ["optimized", "plain"], optimizedVsFixed: ["optimized", "fixed"] } as const;
const METRICS = ["cleanPieces", "contaminatedPieces"] as const;

/**
 * Paired percentile bootstrap (95%) of summed per-image piece-count differences. Images are resampled with
 * replacement inside each fabric, so fabric counts stay fixed, and one resample feeds every contrast, so the
 * plans stay paired. Seeded (mulberry32), so the report is byte-reproducible.
 * Limits: the image is the unit, but WFDD images of one fabric may be near-duplicates or share a roll, which makes
 * the intervals too narrow. They cover sampling noise over these 4 fabrics only: no model or threshold selection
 * uncertainty, no other fabrics, no money or length. Strata as small as 64 images make the tails coarse, the four
 * intervals are not corrected for multiple comparisons, and a count difference is not a rate. Optimized vs plain
 * mostly measures plain ignoring faults by design.
 */
function bootstrap(rows: Observation[]) {
  const strata = [...Map.groupBy(rows, r => r.fabric).values()]
    .sort((a, b) => a[0].fabric < b[0].fabric ? -1 : 1);
  const stats = Object.entries(CONTRASTS).flatMap(([name, [a, b]]) => METRICS.map(metric => ({
    name, metric, diffs: strata.map(s => s.map(r => r[a][metric] - r[b][metric])),
  })));
  let state = SEED;
  const random = () => { // mulberry32
    let t = (state = (state + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const draws = stats.map(() => new Float64Array(REPLICATES));
  for (let rep = 0; rep < REPLICATES; rep++) {
    const sums = new Array(stats.length).fill(0);
    strata.forEach(({length: n}, s) => {
      for (let i = 0; i < n; i++) {
        const pick = Math.floor(random() * n);
        stats.forEach((st, k) => { sums[k] += st.diffs[s][pick]; });
      }
    });
    sums.forEach((v, k) => { draws[k][rep] = v; });
  }
  const out: Record<string, Record<string, { estimate: number; low: number; high: number }>> = {};
  stats.forEach((st, k) => {
    const sorted = draws[k].sort();
    (out[st.name] ??= {})[st.metric] = {
      estimate: st.diffs.flat().reduce((x, y) => x + y, 0),
      low: sorted[Math.floor(0.025 * REPLICATES)],
      high: sorted[Math.ceil(0.975 * REPLICATES) - 1],
    };
  });
  return {
    seed: SEED, replicates: REPLICATES, confidence: 0.95,
    optimizedVsPlain: out.optimizedVsPlain, optimizedVsFixed: out.optimizedVsFixed,
  };
}

export function buildReport(rows: Observation[], input: string) {
  const fabrics = [...new Set(rows.map(r => r.fabric))].sort();
  return {
    predictionsSha256: createHash("sha256").update(input).digest("hex"),
    simulation: {
      units: "pixels", pieceWidth: "floor(width * 0.22)", pieceHeight: "floor(height * 0.29)", clearance: 0,
      contamination: "Any foreground mask pixel inside the piece",
    },
    totals: summarize(rows),
    byFabric: Object.fromEntries(fabrics.map(f => [f, summarize(rows.filter(r => r.fabric === f))])),
    byActual: {
      good: summarize(rows.filter(r => !r.defective)),
      defective: summarize(rows.filter(r => r.defective)),
    },
    // Defective images only. Contaminated pieces = pieces overlapping the defect mask.
    byDetection: {
      missed: summarize(rows.filter(r => r.defective && !r.flagged)),
      flagged: summarize(rows.filter(r => r.defective && r.flagged)),
    },
    bootstrap: bootstrap(rows),
  };
}

/** Any predictions, for small tests. */
export const evaluateCuts = (input: string) => buildReport(parseCuts(input), input);

/** The frozen WFDD test split: 444 images, by fabric/category. Anything else is not the experiment. */
export const WFDD_TEST_COUNTS: Record<string, number> = {
  "grey_cloth/contaminated": 20, "grey_cloth/flecked": 14, "grey_cloth/good": 21, "grey_cloth/line": 9,
  "grey_cloth/string": 16, "grid_cloth/defect": 55, "grid_cloth/good": 55, "pink_flower/defect": 32,
  "pink_flower/good": 32, "yellow_cloth/defect": 95, "yellow_cloth/good": 95,
};

/** Both entry points (evaluator and replay) use this, so neither accepts a partial or foreign split. */
export function evaluateWfddTest(input: string) {
  const rows = parseCuts(input);
  const seen: Record<string, number> = {};
  for (const r of rows) {
    const key = `${r.fabric}/${r.category}`;
    if (!(key in WFDD_TEST_COUNTS)) throw new Error(`Unknown WFDD category ${key}`);
    seen[key] = (seen[key] ?? 0) + 1;
  }
  for (const [key, n] of Object.entries(WFDD_TEST_COUNTS))
    if ((seen[key] ?? 0) !== n) throw new Error(`Expected ${n} ${key} images, found ${seen[key] ?? 0}`);
  return { rows, report: buildReport(rows, input) };
}

if (import.meta.main) {
  if (process.argv.length !== 3) throw new Error("Usage: node --experimental-strip-types scripts/evaluate-cuts.ts predictions.jsonl");
  console.log(JSON.stringify(evaluateWfddTest(readFileSync(process.argv[2], "utf8")).report, null, 2));
}
