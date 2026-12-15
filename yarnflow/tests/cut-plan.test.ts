import assert from "node:assert/strict";
import { test } from "node:test";
import { boxToRect, planCuts, type CutInput, type Rect } from "../src/scanner/cut-plan.ts";

const rect = (x: number, y: number, width = 1, height = 1): Rect => ({ x, y, width, height });
const sheet: CutInput = { width: 5, height: 5, pieceWidth: 2, pieceHeight: 2, clearance: 0, defects: [] };

test("converts a full-photo box outwards, including sub-mm marks and exact sheet edges", () => {
  assert.deepEqual(boxToRect([0, 0, 1, 1], 57, 103), rect(0, 0, 57, 103));
  assert.deepEqual(boxToRect([0.12, 0.25, 0.32, 0.8], 10, 11), rect(1, 2, 3, 7));
  assert.deepEqual(boxToRect([0.98, 0.94, 0.99, 1], 10, 11), rect(9, 10));
  assert.equal(boxToRect([1/3, 0, 0.33333333333333337, 1], 3, 1).width, 1);
});

test("invalid normalized boxes are rejected before rounding", () => {
  for (const box of [
    [], [0, 0, 1], [0, 0, 1, 1, 1], [-0.01, 0, 1, 1], [0, 0, 1.0001, 1], [0, 0, Infinity, 1],
    [0, NaN, 1, 1], [0.81, 0, 0.8, 1], [0, 0.75, 1, 0.75], new Array(4),
  ]) assert.throws(() => boxToRect(box, 100, 100), RangeError);
  assert.throws(() => boxToRect([0, 0, 1, 1], 1.5, 10), RangeError);
});

test("keeps the origin grid when tied and never rotates a blank to fit", () => {
  const tied = planCuts({ ...sheet, width: 4, height: 4, defects: [rect(0, 0)] });
  assert.equal(tied.capacity, 4);
  assert.deepEqual(tied.fixed, [rect(0, 2, 2, 2), rect(2, 0, 2, 2), rect(2, 2, 2, 2)]);
  assert.deepEqual(tied.optimized, tied.fixed);
  assert.deepEqual(planCuts({ ...sheet, width: 2, pieceWidth: 4 }), {
    capacity: 0, fixed: [], optimized: [], blocked: [],
  });
});

test("shifts strips and independently moves pieces down within a strip", () => {
  const input = { ...sheet, defects: [rect(0, 0, 1, 5), rect(3, 0, 2, 1)] };
  const plan = planCuts(input);
  assert.equal(plan.capacity, 4);
  assert.deepEqual(plan.fixed, [rect(2, 2, 2, 2)]);
  assert.deepEqual(plan.optimized, [
    rect(1, 0, 2, 2), rect(1, 2, 2, 2), rect(3, 1, 2, 2), rect(3, 3, 2, 2),
  ]);
  assert.deepEqual(planCuts(input), plan);
});

test("clearance clips at all sides, and touching an exclusion edge is legal", () => {
  const defects = [rect(0, 0), rect(4, 4)];
  const plan = planCuts({ ...sheet, defects, clearance: 1 });
  assert.deepEqual(plan.blocked, [rect(0, 0, 2, 2), rect(3, 3, 2, 2)]);
  assert.deepEqual(plan.fixed, [rect(0, 2, 2, 2), rect(2, 0, 2, 2)]);
  assert.deepEqual(defects, [rect(0, 0), rect(4, 4)]);
  assert.deepEqual(planCuts({ ...sheet, defects, clearance: 5 }).optimized, []);
});

test("duplicate, overlapping and nested marks remove each affected piece only once", () => {
  const defects = [rect(1, 1, 1, 2), rect(0, 0, 2, 2), rect(0, 0), rect(1, 1, 1, 2)];
  const { fixed, optimized } = planCuts({ ...sheet, defects });
  const union = planCuts({ ...sheet, defects: [rect(0, 0, 2, 3)] });
  assert.deepEqual(fixed, union.fixed);
  assert.deepEqual(optimized, union.optimized);
  assert.equal(optimized.length, 3);
  assert.deepEqual(planCuts({ ...sheet, defects: [...defects].reverse() }).optimized, optimized);
});

test("bounds invalid and expensive browser inputs", () => {
  const invalid: Partial<CutInput>[] = [
    { width: 0 }, { height: 10_001 }, { pieceWidth: -1 }, { pieceHeight: NaN }, { width: 3.25 },
    { clearance: -1 }, { clearance: 0.5 }, { clearance: 10_001 }, { width: 200, height: 200 },
    { defects: new Array(51).fill(rect(0, 0)) }, { defects: new Array(2) },
    ...[rect(-1, 0), rect(0, 0, 0), rect(2, 3, 1, 3), rect(4, 1, 2), rect(0, 0.5)].map(d => ({ defects: [d] })),
  ];
  for (const patch of invalid) assert.throws(() => planCuts({ ...sheet, ...patch }), RangeError);
  const plan = planCuts({
    ...sheet, width: 10_000, height: 10_000, pieceWidth: 200, pieceHeight: 200,
    defects: Array.from({ length: 50 }, (_, i) => rect(i, i)),
  });
  assert.equal(plan.capacity, 2500);
  assert.equal(plan.optimized.length, 2499);
});

// Independent oracle: try every legal position for each strip and each blank
// inside it, including leaving unused gaps, checking a grid one cell at a time.
function exhaustive(input: CutInput) {
  const { width, height, pieceWidth, pieceHeight, defects } = input;
  const free = (x: number, y: number) => !defects.some(d =>
    d.x >= x && d.x < x + pieceWidth && d.y >= y && d.y < y + pieceHeight);
  function column(x: number, from: number) {
    let best = 0;
    for (let y = from; y <= height - pieceHeight; y++)
      if (free(x, y)) best = Math.max(best, 1 + column(x, y + pieceHeight));
    return best;
  }
  function strips(from: number) {
    let best = 0;
    for (let x = from; x <= width - pieceWidth; x++)
      best = Math.max(best, column(x, 0) + strips(x + pieceWidth));
    return best;
  }
  return strips(0);
}

for (const [width, height] of [[5, 3], [3, 5]]) {
  test(`matches enumeration for all 32,768 defect patterns on a ${width} × ${height} sheet`, () => {
    const cells = Array.from({ length: width * height }, (_, i) => rect(i % width, Math.floor(i / width)));
    const offsets = [0, 1, width, width + 1];
    for (let mask = 0; mask < 1 << cells.length; mask++) {
      const defects = cells.filter((_, i) => mask & (1 << i));
      const input = { ...sheet, width, height, defects };
      const { fixed, optimized, capacity } = planCuts(input);
      assert.equal(optimized.length, exhaustive(input), `pattern ${mask}`);
      assert.ok(fixed.length <= optimized.length && optimized.length <= capacity);
      for (const cuts of [fixed, optimized]) {
        const occupied = new Set(defects.map(d => d.y * width + d.x));
        for (const p of cuts) {
          assert.ok(p.width === 2 && p.height === 2 && p.x >= 0 && p.x <= width - 2 && p.y >= 0 && p.y <= height - 2);
          for (const offset of offsets) {
            const id = p.y * width + p.x + offset;
            assert.ok(!occupied.has(id));
            occupied.add(id);
          }
        }
      }
    }
  });
}
