// One-page A4 roll report, made in the browser. jsPDF is already in the app (src/invoice-pdf.ts) and is loaded
// with a dynamic import, so it stays out of the scanner bundle until someone makes a report.
// The PDF is English: jsPDF's built-in Helvetica has no Urdu glyphs (see research/ideas.md, idea 7).
import type { jsPDF } from 'jspdf';
import type { Roll, Stop } from './roll-store';
import { fmt, fmtM, GRADE_EN, karachiDateTime, summarize, TYPE_EN } from './roll-summary';

const INK: [number, number, number] = [30, 29, 28];
const INK2: [number, number, number] = [87, 82, 76];
const INK3: [number, number, number] = [107, 101, 94];
const PEACH: [number, number, number] = [242, 162, 115];
const PEACH_SOFT: [number, number, number] = [248, 205, 177];
const PEACH_INK: [number, number, number] = [181, 101, 47];
const CREAM: [number, number, number] = [245, 242, 237];
const LINE: [number, number, number] = [230, 224, 216];

/** Plain Latin text for Helvetica: anything it cannot draw becomes "?" rather than garbage. */
const latin = (s: string) => s.normalize('NFC').replace(/[^\x20-\x7E -ÿ]/g, '?');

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
    text('SAMPLE  -  made from bundled sample photos and results. Not a real inspection.', L + CW / 2, y + 17, 'center');
    y += 26;
  }

  // ---- Roll details (left) and grade (right) ----
  y += 22;
  const top = y;
  fill(CREAM); pdf.roundedRect(L, top, CW, 150, 16, 16, 'F');
  const widthText = roll.widthUnit === 'in' ? `${fmtM(roll.width)} in (${fmtM(roll.width * 2.54)} cm)` : `${fmtM(roll.width)} cm (${fmtM(roll.width / 2.54)} in)`;
  const details: [string, string][] = [
    ['Roll', roll.rollNo],
    ['Fabric', roll.fabric || '-'],
    ['Length', `${fmtM(roll.lengthM)} m (${fmtM(roll.lengthM / 0.9144)} yd)`],
    ['Cuttable width', widthText],
    ['Inspected', `${fmtM(s.inspectedM)} m${roll.status === 'open' ? ' (roll still open)' : ''}`],
    ['Inspector', roll.inspector || '-'],
    ['Photos', String(roll.stops.length)],
  ];
  font(10);
  details.forEach(([k, v], i) => {
    const ly = top + 24 + i * 18;
    color(INK3); text(k, L + 18, ly);
    color(INK); pdf.setFont('helvetica', 'bold'); text(v, L + 110, ly); pdf.setFont('helvetica', 'normal');
  });
  // Grade disc.
  const gx = R - 64, gy = top + 54;
  fill(roll.sample ? LINE : PEACH); pdf.circle(gx, gy, 38, 'F');
  font(s.grade === 'R' ? 15 : 40, 'bold'); color(INK); text(GRADE_EN[s.grade], gx, gy + (s.grade === 'R' ? 5 : 14), 'center');
  font(9); color(INK2); text(roll.sample ? 'Grade (sample)' : 'Grade', gx, top + 106, 'center');
  // Score beside it.
  const sx = L + 262;
  font(28, 'bold'); color(INK); text(fmt(s.per100yd2), sx, top + 50);
  font(9); color(INK2); text('points / 100 yd²', sx, top + 64);
  font(12, 'bold'); color(INK); text(fmt(s.per100m2), sx, top + 90);
  font(9); color(INK2); text('points / 100 m²', sx, top + 103);
  font(9); color(INK3);
  text(`Buyer's limit: A up to ${fmtM(roll.limits.a)}, B up to ${fmtM(roll.limits.b)}, C up to ${fmtM(roll.limits.c)}`, sx, top + 124);
  text(`${s.points} points${s.cappedYards ? ` (${s.rawPoints} before the 4-per-yard cap)` : ''}, ${s.confirmed.length} defects`, sx, top + 138);
  y = top + 150;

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

  // ---- Defect table ----
  y += 12;
  font(11, 'bold'); color(INK); text('Defects', L, y);
  y += 10;
  const cols: [string, number, 'left' | 'right'][] = [['#', 24, 'left'], ['At', 60, 'right'], ['Type', 140, 'left'], ['Est. size', 80, 'right'], ['Points', 60, 'right'], ['Found by', CW - 364, 'left']];
  const rowH = 17;
  fill(CREAM); pdf.rect(L, y, CW, rowH, 'F');
  font(8.5, 'bold'); color(INK2);
  let x = L + 8;
  for (const [label, w, align] of cols) { text(label, align === 'right' ? x + w - 10 : x, y + 12, align); x += w; }
  y += rowH;
  const photos = pickPhotos(roll);
  const maxRows = photos.length ? 12 : 22;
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
  if (photos.length) {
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
  font(9, 'bold'); color(INK); text('Points confirmed by the inspector. AI marks are suggestions.', L, 804);
  font(7.5); color(INK3);
  text('4-point system (ASTM D5430): points/100 yd² = points x 3600 / (yards inspected x width in); points/100 m² = points x 10000 / (metres x width cm).', L, 816);
  text(`Max 4 points per linear yard. Sizes from photos are estimates. Grade bands are the buyer's limit; above C the roll is rejected.${roll.sample ? ' SAMPLE - not a real inspection.' : ''}`, L, 826);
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
