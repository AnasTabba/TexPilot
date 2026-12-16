// One-page A4 roll report, made in the browser. jsPDF is already in the app (src/invoice-pdf.ts) and is loaded
// with a dynamic import, so it stays out of the scanner bundle until someone makes a report.
// The PDF is English: jsPDF's built-in Helvetica has no Urdu glyphs (see research/ideas.md, idea 7).
import type { jsPDF } from 'jspdf';
import type { Roll, Stop } from './roll-store';
import { fmt, fmtM, GRADE_EN, karachiDateTime, summarize, TYPE_EN } from './roll-summary';
import { coverageOf, currentGrade, findingText, lettersFor, machineFindings, pct, span, verdictEn } from './roll-grade';

const INK: [number, number, number] = [30, 29, 28];
const INK2: [number, number, number] = [87, 82, 76];
const INK3: [number, number, number] = [107, 101, 94];
const PEACH: [number, number, number] = [242, 162, 115];
const PEACH_SOFT: [number, number, number] = [248, 205, 177];
const PEACH_INK: [number, number, number] = [181, 101, 47];
const CREAM: [number, number, number] = [245, 242, 237];
const LINE: [number, number, number] = [230, 224, 216];

/** Plain Latin text for Helvetica: anything it cannot draw becomes "?" rather than garbage. */
const latin = (s: string) => s.normalize('NFC').replace(/[\u2013\u2014]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[^\x20-\x7E -ÿ]/g, '?');

export function reportFileName(roll: Roll) {
  const safe = roll.rollNo.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'roll';
  return `TexPilot-roll-${safe}${roll.sample && !/sample/i.test(safe) ? '-SAMPLE' : ''}.pdf`;
}

/** Photos for the report: those with confirmed faults first, then the rest, two to four. */
function pickPhotos(roll: Roll): Stop[] {
  const confirmed = new Set(roll.defects.filter(d => d.status === 'confirmed' && d.stopId).map(d => d.stopId));
  return [...roll.stops].sort((a, b) => Number(confirmed.has(b.id)) - Number(confirmed.has(a.id)) || a.metre - b.metre).slice(0, 4)
    .sort((a, b) => a.metre - b.metre);
}

export async function buildRollPdf(roll: Roll, now = Date.now()): Promise<jsPDF> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = 595.28, L = 40, R = W - 40, CW = R - L;
  const s = summarize(roll);
  const graded = currentGrade(roll);
  const g = graded?.report.grade;
  const server = g && g.verdict !== 'INSUFFICIENT_COVERAGE' ? g : null;
  const findings = graded ? machineFindings(graded.report).slice(0, 2) : [];
  const en = (x: string) => x;
  const color = (c: [number, number, number]) => pdf.setTextColor(c[0], c[1], c[2]);
  const fill = (c: [number, number, number]) => pdf.setFillColor(c[0], c[1], c[2]);
  const draw = (c: [number, number, number]) => pdf.setDrawColor(c[0], c[1], c[2]);
  const font = (size: number, style: 'normal' | 'bold' = 'normal') => { pdf.setFont('helvetica', style); pdf.setFontSize(size); };
  const text = (v: string, x: number, y: number, align: 'left' | 'right' | 'center' = 'left') => pdf.text(latin(v), x, y, { align });

  // ---- Header ----
  let y = 50;
  font(10, 'bold'); color(PEACH_INK); text('TEXPILOT', L, y);
  font(10); color(INK3); text(`${karachiDateTime(now)} (Pakistan time)`, R, y, 'right');
  y += 26; font(22, 'bold'); color(INK); text('Roll inspection report', L, y);
  if (roll.sample) {
    y += 14;
    fill(PEACH_SOFT); pdf.roundedRect(L, y, CW, 26, 13, 13, 'F');
    font(10, 'bold'); color(PEACH_INK);
    text('SAMPLE  -  made from bundled sample photos and results. Not an actual inspection.', L + CW / 2, y + 17, 'center');
    y += 26;
  }

  // ---- Roll details (left) and grade (right) ----
  y += 22;
  const top = y;
  // A linked stock batch adds one row, so the box grows by one line.
  const boxH = roll.lot ? 168 : 150;
  fill(CREAM); pdf.roundedRect(L, top, CW, boxH, 16, 16, 'F');
  const widthText = roll.widthUnit === 'in' ? `${fmtM(roll.width)} in (${fmtM(roll.width * 2.54)} cm)` : `${fmtM(roll.width)} cm (${fmtM(roll.width / 2.54)} in)`;
  const details: [string, string][] = [
    ['Roll', roll.rollNo],
    ['Fabric', roll.fabric || '-'],
    ['Length', `${fmtM(roll.lengthM)} m (${fmtM(roll.lengthM / 0.9144)} yd)`],
    ['Cuttable width', widthText],
    ['Inspected', `${fmtM(s.inspectedM)} m${roll.status === 'open' ? ' (roll still open)' : ''}`],
    ['Inspector', roll.inspector || '-'],
    ['Photos', String(roll.stops.length)],
    ...(roll.lot ? [['Stock batch', roll.lot.code.length > 24 ? `${roll.lot.code.slice(0, 21)}...` : roll.lot.code] as [string, string]] : []),
  ];
  font(10);
  details.forEach(([k, v], i) => {
    const ly = top + 24 + i * 18;
    color(INK3); text(k, L + 18, ly);
    color(INK); pdf.setFont('helvetica', 'bold'); text(v, L + 110, ly); pdf.setFont('helvetica', 'normal');
  });
  const sx = L + 262;
  if (server && graded) {
    // TexPilot's verdict leads; the inspector's count on the phone follows in one line.
    const letters = lettersFor(server.points_per_100, roll.limits);
    const gx = R - 58, gy = top + 54;
    fill(roll.sample ? LINE : server.verdict === 'FAIL' ? INK : PEACH); pdf.circle(gx, gy, 32, 'F');
    const letterText = letters[0] === letters[1] ? GRADE_EN[letters[0]] : `${letters[0]}/${letters[1] === 'R' ? 'Rej' : letters[1]}`;
    font(letterText.length > 2 ? 15 : 34, 'bold'); color(server.verdict === 'FAIL' && !roll.sample ? [255, 255, 255] : INK);
    text(letterText, gx, gy + (letterText.length > 2 ? 5 : 12), 'center');
    font(9); color(INK2); text(roll.sample ? 'Grade (sample)' : 'Grade', gx, top + 100, 'center');
    font(9); color(INK3); text(roll.sample ? 'Graded by TexPilot (sample)' : 'Graded by TexPilot', sx, top + 26);
    font(26, 'bold'); color(server.verdict === 'BORDERLINE' ? PEACH_INK : server.verdict === 'FAIL' ? [179, 38, 30] : INK);
    text(verdictEn[server.verdict], sx, top + 52);
    // Two lines, so the range never runs under the grade disc.
    font(11, 'bold'); color(INK); text(`${span(server.points)} points`, sx, top + 70);
    font(10, 'bold'); text(`${span(server.points_per_100, 1)} points / 100 yd²`, sx, top + 83);
    font(9); color(INK2);
    text(`Photographed ${pct(server.coverage)} of the roll`, sx, top + 97);
    text(`Pass up to ${fmtM(server.acceptance_points)} / 100 yd² (buyer's limit C)`, sx, top + 109);
    color(INK3);
    text(`Buyer's limit: A up to ${fmtM(roll.limits.a)}, B up to ${fmtM(roll.limits.b)}, C up to ${fmtM(roll.limits.c)}`, sx, top + 126);
    text(`On this phone (inspector): ${GRADE_EN[s.grade]}, ${fmt(s.per100yd2)} / 100 yd², ${s.points} pts`, sx, top + 139);
  } else {
    // Grade disc.
    const gx = R - 64, gy = top + 54;
    fill(roll.sample ? LINE : PEACH); pdf.circle(gx, gy, 38, 'F');
    font(s.grade === 'R' ? 15 : 40, 'bold'); color(INK); text(GRADE_EN[s.grade], gx, gy + (s.grade === 'R' ? 5 : 14), 'center');
    font(9); color(INK2); text(roll.sample ? 'Grade (sample)' : 'Grade', gx, top + 106, 'center');
    // Score beside it.
    font(9); color(INK3); text(g ? `Counted on this phone. TexPilot: not graded, ${pct(g.coverage)} photographed.` : 'Counted on this phone', sx, top + 24);
    font(28, 'bold'); color(INK); text(fmt(s.per100yd2), sx, top + 52);
    font(9); color(INK2); text('points / 100 yd²', sx, top + 66);
    font(12, 'bold'); color(INK); text(fmt(s.per100m2), sx, top + 90);
    font(9); color(INK2); text('points / 100 m²', sx, top + 103);
    font(9); color(INK3);
    text(`Buyer's limit: A up to ${fmtM(roll.limits.a)}, B up to ${fmtM(roll.limits.b)}, C up to ${fmtM(roll.limits.c)}`, sx, top + 124);
    text(`${s.points} points${s.cappedYards ? ` (${s.rawPoints} before the 4-per-yard cap)` : ''}, ${s.confirmed.length} defects`, sx, top + 138);
  }
  y = top + boxH;

  // ---- Defect map ----
  y += 30;
  font(11, 'bold'); color(INK); text('Defect map', L, y);
  font(9); color(INK3); text('Dot size = points', R, y, 'right');
  y += 16;
  const mapY = y + 18, mapH = 14;
  fill(CREAM); pdf.roundedRect(L, mapY, CW, mapH, 7, 7, 'F');
  const xAt = (m: number) => L + 7 + (Math.min(Math.max(m, 0), roll.lengthM) / Math.max(1, roll.lengthM)) * (CW - 14);
  draw(LINE); pdf.setLineWidth(0.6);
  font(8); color(INK3);
  for (const m of ticks(roll.lengthM)) {
    pdf.line(xAt(m), mapY + mapH + 2, xAt(m), mapY + mapH + 6);
    text(`${fmtM(m)} m`, xAt(m), mapY + mapH + 16, 'center');
  }
  s.confirmed.forEach((d, i) => {
    const r = 3 + (d.points ?? 1) * 1.6;
    fill((d.points ?? 1) >= 4 ? PEACH_INK : (d.points ?? 1) === 1 ? PEACH_SOFT : PEACH); draw([255, 255, 255]); pdf.setLineWidth(1.2);
    pdf.circle(xAt(d.metre), mapY + mapH / 2, r, 'FD');
    font(7, 'bold'); color(INK); text(String(i + 1), xAt(d.metre), mapY - 4 - (i % 2) * 8, 'center');
  });
  y = mapY + mapH + 30;

  // ---- Coverage: what was photographed edge to edge ----
  if (graded || roll.stops.length) {
    const cov = coverageOf(roll, graded);
    font(9, 'bold'); color(INK); text(`Photographed: ${pct(cov.share)} of the roll`, L, y);
    font(8); color(INK3);
    const reshoot = cov.frames.filter(f => f.state === 'reshoot').length;
    text(`${cov.gaps.length} gap${cov.gaps.length === 1 ? '' : 's'}${reshoot ? `, ${reshoot} photo${reshoot === 1 ? '' : 's'} to take again` : ''}${cov.narrow ? ' - photos narrower than the cloth' : ''}`, R, y, 'right');
    const by = y + 6, bh = 8;
    fill(CREAM); pdf.roundedRect(L, by, CW, bh, 4, 4, 'F');
    const bx = (m: number) => L + (Math.min(Math.max(m, 0), roll.lengthM) / Math.max(0.001, roll.lengthM)) * CW;
    for (const f of cov.frames) {
      fill(f.state === 'reshoot' ? PEACH_INK : f.state === 'partial' ? LINE : INK2);
      pdf.rect(bx(f.start), by + (f.state === 'partial' ? 2.5 : 0), Math.max(0.8, bx(f.end) - bx(f.start)), f.state === 'partial' ? 3 : bh, 'F');
    }
    const furthest = cov.frames.reduce((m, f) => Math.max(m, f.end), 0);
    if (!cov.narrow) for (const gap of cov.gaps.filter(x => x.start < furthest - 0.01)) {
      fill(PEACH); pdf.rect(bx(gap.start), by, Math.max(1.5, bx(Math.min(gap.end, furthest)) - bx(gap.start)), bh, 'F');
    }
    y = by + bh + 18;
  }

  // ---- Machine findings ----
  if (graded && findings.length) {
    font(11, 'bold'); color(INK); text('Machine findings', L, y);
    font(8); color(INK3); text('Likely causes, to confirm at the machine', R, y, 'right');
    y += 8;
    for (const f of findings) {
      const ft = findingText(f, en, graded.report);
      fill(CREAM); pdf.roundedRect(L, y, CW, 34, 8, 8, 'F');
      fill(PEACH); pdf.circle(L + 16, y + 17, 6, 'F');
      font(10, 'bold'); color(INK); text(ft.title, L + 30, y + 14);
      const tw = pdf.getTextWidth(latin(ft.title));
      font(9, 'bold'); color(PEACH_INK); text(ft.detail.replace(/ · /g, ', '), L + 36 + tw, y + 14);
      font(8.5); color(INK2); text(ft.cause, L + 30, y + 27);
      y += 40;
    }
    y += 2;
  }

  // ---- Defect table ----
  y += 12;
  font(11, 'bold'); color(INK); text(server ? 'Defects confirmed by the inspector' : 'Defects', L, y);
  y += 10;
  const cols: [string, number, 'left' | 'right'][] = [['#', 24, 'left'], ['At', 60, 'right'], ['Type', 140, 'left'], ['Est. size', 80, 'right'], ['Points', 60, 'right'], ['Found by', CW - 364, 'left']];
  const rowH = 17;
  fill(CREAM); pdf.rect(L, y, CW, rowH, 'F');
  font(8.5, 'bold'); color(INK2);
  let x = L + 8;
  for (const [label, w, align] of cols) { text(label, align === 'right' ? x + w - 10 : x, y + 12, align); x += w; }
  y += rowH;
  const photos = pickPhotos(roll);
  const maxRows = Math.max(4, (photos.length ? 12 : 22) - findings.length * 2 - (graded || roll.stops.length ? 2 : 0));
  const rows = s.confirmed.slice(0, maxRows);
  font(9.5); color(INK);
  if (!rows.length) { color(INK3); text('No defects confirmed.', L + 8, y + 13); y += rowH; }
  rows.forEach((d, i) => {
    const cells = [
      String(i + 1), `${fmtM(d.metre)} m`, d.type ? TYPE_EN[d.type] : 'Unnamed',
      d.sizeCm ? `~${fmtM(d.sizeCm)} cm` : '-', String(d.points), d.source === 'ai' ? 'AI mark, confirmed' : 'Inspector, by hand',
    ];
    x = L + 8;
    color(INK);
    cells.forEach((c, j) => { const [, w, align] = cols[j]; text(c, align === 'right' ? x + w - 10 : x, y + 12, align); x += w; });
    draw(LINE); pdf.setLineWidth(0.5); pdf.line(L, y + rowH, R, y + rowH);
    y += rowH;
  });
  if (s.confirmed.length > rows.length) { font(9); color(INK3); text(`+ ${s.confirmed.length - rows.length} more in the app`, L + 8, y + 13); y += rowH; }
  if (s.open.length) { font(9); color(PEACH_INK); text(`${s.open.length} AI marks were not confirmed and are not scored.`, L + 8, y + 13); y += rowH; }

  // ---- Photos ----
  if (photos.length && 770 - y - 44 >= 90) {
    y += 18;
    font(11, 'bold'); color(INK); text('Photos', L, y);
    y += 10;
    const gap = 12, cols = Math.max(3, photos.length), boxW = (CW - gap * (cols - 1)) / cols;
    const maxH = Math.min(240, 770 - y - 16);
    photos.forEach((stop, i) => {
      let w = boxW, h = w / stop.ratio;
      if (h > maxH) { h = maxH; w = h * stop.ratio; }
      const px = L + i * (boxW + gap) + (boxW - w) / 2;
      try { pdf.addImage(stop.photo, 'JPEG', px, y, w, h, undefined, 'FAST'); } catch { fill(LINE); pdf.rect(px, y, w, h, 'F'); }
      const confirmedHere = roll.defects.filter(d => d.stopId === stop.id && d.status === 'confirmed');
      draw(PEACH); pdf.setLineWidth(1.4);
      for (const d of confirmedHere) {
        const r = d.region !== undefined ? stop.regions[d.region] : undefined;
        if (!r) continue;
        pdf.roundedRect(px + r.box[0] * w, y + r.box[1] * h, (r.box[2] - r.box[0]) * w, (r.box[3] - r.box[1]) * h, 3, 3, 'S');
      }
      font(8.5); color(INK2);
      text(`At ${fmtM(stop.metre)} m${confirmedHere.length ? ` - ${confirmedHere.length} confirmed` : ''}`, px, y + h + 11);
    });
  }

  // ---- Footer ----
  draw(LINE); pdf.setLineWidth(0.6); pdf.line(L, 790, R, 790);
  font(9, 'bold'); color(INK);
  text(server ? 'Verdict by TexPilot from AI marks and photo scale. The defect list is the inspector\'s.' : 'Points confirmed by the inspector. AI marks are suggestions.', L, 804);
  font(7.5); color(INK3);
  text('4-point system (ASTM D5430): points/100 yd² = points x 3600 / (yards inspected x width in); points/100 m² = points x 10000 / (metres x width cm).', L, 816);
  text(`Max 4 points per linear yard. Sizes from photos are estimates. Grade bands are the buyer's limit; above C the roll is rejected.${roll.sample ? ' SAMPLE - not an actual inspection.' : ''}`, L, 826);
  return pdf;
}

/** Five round metre marks from 0 to the roll length. */
export function ticks(length: number): number[] {
  if (length <= 0) return [0];
  const raw = length / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(k => k >= raw * 0.75) ?? raw;
  const out: number[] = [];
  for (let m = 0; m < length - step * 0.35; m += step) out.push(Math.round(m * 10) / 10);
  out.push(length);
  return out;
}
