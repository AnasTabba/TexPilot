/**
 * Client-side checks for the stock forms. Each one mirrors a rule the server ALREADY enforces
 * (server/inventory.mjs, server/stock.mjs, server/erp-utils.mjs), so a person sees every problem at
 * once, in plain words, before saving. Nothing here is stricter or looser than the server: the server
 * stays the authority and still checks everything again.
 *
 * Each problem is an [English, Urdu] pair, shown with t(...problem).
 */
/** [English, Urdu, name of the form control it is about]. */
export type Problem = [string, string, string?];
/** Ties a problem to the form control (its `name`) so the form can mark that field and link to it. */
const on = (field: string, problem: Problem | null): Problem | null => problem ? [problem[0], problem[1], field] : null;
type Label = [string, string];

/** server/stock.mjs MAX_GRAMS; gramsFromKg in inventory-client.ts uses the same ceiling. */
export const MAX_GRAMS = 9_000_000_000_000;
const MAX_COUNT = 1_000_000_000;

/**
 * Which control characters each server text helper refuses:
 * - `line`: erp-utils text() (no control characters at all, so no line breaks)
 * - `multiline`: erp-utils multiline() and reason() (line breaks and tabs allowed)
 * - `inventory`: inventory.mjs text() (only \u0000–\u0008 refused)
 */
export type TextRule = 'line' | 'multiline' | 'inventory';
const CONTROL: Record<TextRule, RegExp> = {
  line: /[\u0000-\u001f]/,
  multiline: /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/,
  inventory: /[\u0000-\u0008]/,
};

/** Grams from a kg text exactly as gramsFromKg reads it, or null when gramsFromKg would refuse it. */
export function kgToGrams(value: string): number | null {
  const v = value.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(v)) return null;
  const [whole, part = ''] = v.split('.');
  const grams = Number(whole) * 1000 + Number(part.padEnd(3, '0'));
  return Number.isSafeInteger(grams) && grams > 0 && grams <= MAX_GRAMS ? grams : null;
}

/** The weight field: what gramsFromKg and the server's integer(1..MAX_GRAMS) accept. */
export function weightProblem(value: string, label: Label = ['Weight', 'وزن']): Problem | null {
  const v = value.trim();
  if (!v) return [`Enter the ${label[0].toLowerCase()} in kg.`, `${label[1]} کلوگرام میں درج کریں۔`];
  if (/^[-−]/.test(v)) return [`${label[0]} must be more than 0.`, `${label[1]} صفر سے زیادہ ہونا چاہیے۔`];
  if (!/^\d+(\.\d{1,3})?$/.test(v)) return [`${label[0]} must be a number in kg with up to 3 decimals, for example 12.5.`, `${label[1]} کلوگرام میں عدد ہو، زیادہ سے زیادہ 3 اعشاریہ، مثلاً 12.5۔`];
  const grams = kgToGrams(v);
  if (grams === null && /^0+(\.0+)?$/.test(v)) return [`${label[0]} must be more than 0.`, `${label[1]} صفر سے زیادہ ہونا چاہیے۔`];
  if (grams === null) return [`${label[0]} must be at most 9,000,000,000 kg.`, `${label[1]} زیادہ سے زیادہ 9,000,000,000 کلوگرام ہو سکتا ہے۔`];
  return null;
}

/** A text the server trims and then checks for length and control characters. */
export function textProblem(value: string, label: Label, min: number, max: number, rule: TextRule): Problem | null {
  const length = value.trim().length;
  if (min > 0 && length === 0) return [`${label[0]} is required.`, `${label[1]} درج کریں۔`];
  if (length < min) return [`${label[0]} must be at least ${min} characters.`, `${label[1]} کم از کم ${min} حروف کا ہو۔`];
  if (length > max) return [`${label[0]} must be at most ${max} characters.`, `${label[1]} زیادہ سے زیادہ ${max} حروف کا ہو۔`];
  if (CONTROL[rule].test(value)) return rule === 'line'
    ? [`${label[0]} must be on one line.`, `${label[1]} ایک ہی سطر میں لکھیں۔`]
    : [`${label[0]} contains a character that cannot be saved.`, `${label[1]} میں ایسا حرف ہے جو محفوظ نہیں ہو سکتا۔`];
  return null;
}

/** Cartons and cones: the form's own whole-number check plus the server's integer(0..1,000,000,000). */
export function countProblem(value: string, label: Label): Problem | null {
  if (!/^\d+$/.test(value)) return [`${label[0]} must be a whole number, 0 or more.`, `${label[1]} پورا عدد ہو، 0 یا زیادہ۔`];
  if (Number(value) > MAX_COUNT) return [`${label[0]} must be at most 1,000,000,000.`, `${label[1]} زیادہ سے زیادہ 1,000,000,000 ہو سکتے ہیں۔`];
  return null;
}

const kgText = (grams: number) => String(grams / 1000);

/** An admin acting outside their role gives an intervention reason: erp-utils role() → reason() → multiline 5–1000. */
export const interventionProblem = (value: string) => textProblem(value, ['The reason for stepping in', 'مداخلت کی وجہ'], 5, 1000, 'multiline');

export interface AdjustDraft { lotId: string; kg: string; reason: string; change: string; stage: string; availableGrams: number; isAdmin: boolean; intervention: string }
/** POST /api/erp/stock/adjustments (server/stock.mjs). */
export function adjustProblems(d: AdjustDraft): Problem[] {
  const problems: (Problem | null)[] = [on('lotId', !d.lotId ? ['Choose a batch.', 'بیچ منتخب کریں۔'] : null)];
  problems.push(on('kg', weightProblem(d.kg)));
  // No client balance check here: the on-screen balance can be stale, and the server replays a sent adjustment ID before it
  // checks stock (server/stock.mjs), so a cached check could refuse what the server accepts. The server's own message is shown.
  problems.push(on('reason', textProblem(d.reason, ['Reason', 'وجہ'], 5, 1000, 'multiline')));
  if (d.isAdmin) problems.push(on('intervention', interventionProblem(d.intervention)));
  return problems.filter((p): p is Problem => !!p);
}

export interface FinishedDraft { productId: string; batch: string; kg: string; cartons: string; cones: string; note: string; isAdmin: boolean; intervention: string }
/** POST /api/erp/stock/finished (server/stock.mjs). */
export function finishedProblems(d: FinishedDraft): Problem[] {
  return [
    on('productId', !d.productId ? ['Choose a material.', 'مٹیریل منتخب کریں۔'] : null),
    on('batch', textProblem(d.batch, ['Batch / dye lot', 'بیچ / ڈائی لاٹ'], 1, 100, 'line')),
    on('kg', weightProblem(d.kg)),
    on('cartons', countProblem(d.cartons, ['Cartons', 'کارٹن'])),
    on('cones', countProblem(d.cones, ['Cones', 'کونز'])),
    on('note', textProblem(d.note, ['Notes', 'نوٹس'], 0, 1000, 'line')),
    d.isAdmin ? on('intervention', interventionProblem(d.intervention)) : null,
  ].filter((p): p is Problem => !!p);
}

export interface ProductDraft { name: string; sku: string; barcode: string; isAdmin: boolean; intervention: string }
/** POST /api/products (server/inventory.mjs). A barcode is optional, but one that is only spaces is refused. */
export function productProblems(d: ProductDraft): Problem[] {
  return [
    on('name', textProblem(d.name, ['Material name', 'مٹیریل کا نام'], 2, 160, 'inventory')),
    on('sku', textProblem(d.sku, ['SKU', 'SKU'], 1, 80, 'inventory')),
    d.barcode ? on('barcode', textProblem(d.barcode, ['Product barcode', 'پروڈکٹ بارکوڈ'], 1, 120, 'inventory')) : null,
    d.isAdmin ? on('intervention', interventionProblem(d.intervention)) : null,
  ].filter((p): p is Problem => !!p);
}

export interface InspectionDraft { lotId: string; labelText: string; note: string }
/** POST /api/inspections (server/inventory.mjs). */
export function inspectionProblems(d: InspectionDraft): Problem[] {
  return [
    on('lotId', !d.lotId ? ['Choose a batch.', 'بیچ منتخب کریں۔'] : null),
    on('labelText', textProblem(d.labelText, ['Care-label text', 'کیئر لیبل کی تحریر'], 0, 4000, 'inventory')),
    on('note', textProblem(d.note, ['Notes', 'نوٹس'], 3, 2000, 'inventory')),
  ].filter((p): p is Problem => !!p);
}

export interface ProductionDraft { kg: string; availableGrams: number; finishing: boolean; note: string; isAdmin: boolean; reason: string }
/** POST /api/erp/stock/production and /finish (server/stock.mjs): grams 1..MAX, at most what the stage holds, note 0–1000 on one line. */
export function productionProblems(d: ProductionDraft): Problem[] {
  const label: Label = d.finishing ? ['Finished yarn', 'تیار دھاگہ'] : ['Raw stock to send', 'بھیجا جانے والا خام اسٹاک'];
  const weight = weightProblem(d.kg, label);
  const grams = weight ? null : kgToGrams(d.kg);
  return [
    on('kg', weight),
    on('kg', grams !== null && grams > d.availableGrams ? (d.finishing
      ? [`Only ${kgText(d.availableGrams)} kg of work in progress is on hand for this batch.`, `اس بیچ میں ${kgText(d.availableGrams)} کلوگرام زیرِ کار اسٹاک موجود ہے۔`]
      : [`Only ${kgText(d.availableGrams)} kg of raw stock is on hand for this batch.`, `اس بیچ میں ${kgText(d.availableGrams)} کلوگرام خام اسٹاک موجود ہے۔`]) as Problem : null),
    // ToProduction sends note.trim(), so judge the trimmed text the server will receive.
    on('note', textProblem(d.note.trim(), ['Note', 'نوٹ'], 0, 1000, 'line')),
    d.isAdmin ? textProblem(d.reason, ['Reason for this admin action', 'ایڈمن کارروائی کی وجہ'], 5, 1000, 'multiline') : null,
  ].filter((p): p is Problem => !!p);
}
