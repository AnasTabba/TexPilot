/** Measured millimetres from the top left. The right and bottom edges are exclusive. */
export type Rect = { x: number; y: number; width: number; height: number };

export type CutInput = {
  width: number;
  height: number;
  pieceWidth: number;
  pieceHeight: number;
  clearance: number;
  defects: Rect[];
};

function checkSide(mm: number) {
  if (!Number.isInteger(mm) || mm < 1 || mm > 10_000)
    throw new RangeError("Lengths must be whole millimetres from 1 to 10,000.");
}

/** The image must show exactly the measured rectangle, square to the camera. */
export function boxToRect(box: readonly number[], width: number, height: number): Rect {
  checkSide(width);
  checkSide(height);
  if (!Array.isArray(box) || box.length !== 4)
    throw new RangeError("A box needs four coordinates.");
  for (const edge of box) {
    if (!Number.isFinite(edge) || edge < 0 || edge > 1)
      throw new RangeError("Box coordinates must be between 0 and 1.");
  }
  const [left, top, right, bottom] = box;
  if (left >= right || top >= bottom) throw new RangeError("A box must have positive area.");
  // Round out so that a sub-millimetre mark still blocks a cut.
  const x = Math.floor(left * width);
  const y = Math.floor(top * height);
  return {
    x, y,
    width: Math.max(1, Math.ceil(right * width) - x),
    height: Math.max(1, Math.ceil(bottom * height) - y),
  };
}

/** Maximum yield for parallel, non-overlapping vertical strips with fixed grain. */
export function planCuts(input: CutInput) {
  if (!input) throw new RangeError("Sheet and piece measurements are required.");
  const { width, height, pieceWidth, pieceHeight, clearance, defects } = input;
  for (const side of [width, height, pieceWidth, pieceHeight]) checkSide(side);
  if (!Number.isInteger(clearance) || clearance < 0 || clearance > 10_000)
    throw new RangeError("Clearance must be in whole millimetres from 0 to 10,000.");
  if (!Array.isArray(defects) || defects.length > 50)
    throw new RangeError("Provide at most 50 marked areas.");
  const capacity = Math.floor(width / pieceWidth) * Math.floor(height / pieceHeight);
  if (capacity > 2500) throw new RangeError("The planner supports at most 2,500 pieces per sheet.");

  const blocked: Rect[] = [];
  for (const mark of defects) {
    if (!mark || !Number.isInteger(mark.x) || !Number.isInteger(mark.y) || mark.x < 0 || mark.y < 0)
      throw new RangeError("Marks must start at whole millimetres inside the sheet.");
    checkSide(mark.width);
    checkSide(mark.height);
    if (mark.x + mark.width > width || mark.y + mark.height > height)
      throw new RangeError("Keep the entire mark inside the sheet.");
    const x = Math.max(0, mark.x - clearance);
    const y = Math.max(0, mark.y - clearance);
    blocked.push({
      x, y,
      width: Math.min(width, mark.x + mark.width + clearance) - x,
      height: Math.min(height, mark.y + mark.height + clearance) - y,
    });
  }

  const fixed: Rect[] = [];
  if (!capacity) return { fixed, optimized: [], blocked, capacity };
  const crosses = (x: number, b: Rect) => x < b.x + b.width && b.x < x + pieceWidth;
  const piece = (x: number, y: number) => ({ x, y, width: pieceWidth, height: pieceHeight });
  for (let x = 0; x + pieceWidth <= width; x += pieceWidth) {
    for (let y = 0; y + pieceHeight <= height; y += pieceHeight) {
      if (!blocked.some(b => crosses(x, b) && y < b.y + b.height && b.y < y + pieceHeight))
        fixed.push(piece(x, y));
    }
  }
  if (fixed.length === capacity) return { fixed, optimized: fixed, blocked, capacity };

  // Each free gap fits floor(gap / pieceHeight) pieces. Advancing to the furthest
  // blocked end merges overlaps, even when a new mark lies wholly inside another.
  const byTop = [...blocked].sort((a, b) => a.y - b.y);
  function strip(x: number, output?: Rect[]) {
    let start = 0, count = 0;
    function fill(end: number) {
      const n = Math.floor((end - start) / pieceHeight);
      count += n;
      if (output) for (let i = 0; i < n; i++) output.push(piece(x, start + i * pieceHeight));
    }
    for (const b of byTop) {
      if (!crosses(x, b)) continue;
      if (b.y > start) fill(b.y);
      start = Math.max(start, b.y + b.height);
    }
    fill(height);
    return count;
  }

  // The first strip in [x, width) either starts at x or leaves at least 1 mm.
  // Score all suffixes in O(width * marks), then materialize only chosen strips.
  const best = new Uint16Array(width + 1);
  const take = new Uint8Array(width);
  for (let x = width - pieceWidth; x >= 0; x--) {
    const count = strip(x);
    const total = count + best[x + pieceWidth];
    best[x] = Math.max(total, best[x + 1]);
    if (count > 0 && total === best[x]) take[x] = 1;
  }
  if (best[0] === fixed.length) return { fixed, optimized: fixed, blocked, capacity };
  const optimized: Rect[] = [];
  for (let x = 0; x + pieceWidth <= width;) {
    if (!take[x]) { x++; continue; }
    strip(x, optimized);
    x += pieceWidth;
  }
  return { fixed, optimized, blocked, capacity };
}
