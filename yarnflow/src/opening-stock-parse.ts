/**
 * Opening stock (OpeningStock.tsx): reading what a factory already has in its store from its own spreadsheet. Pure
 * functions, no React, unit tested directly (tests/opening-stock-parse.test.ts). The file is read like the other lists
 * (import-lists-parse.ts: encodings, separators, cleaned cells, matched headers); this module reads the stock columns:
 * which material, how much in which unit, batch, raw or finished, where it is kept and what it cost.
 *
 * Numbers are read only when there is one sensible reading. "1,250" and "1,25,000" are thousands (Pakistani and
 * international grouping), "12.5" is a decimal; "12,5", "1.250,5" and "1.234.567" could mean two different amounts, so
 * they are problem rows and never a guess. A minus sign is never dropped (the formula clean-up would remove it): a
 * negative quantity is a problem. Excel's short form (1.2E+05) may have lost digits, so it is a problem too.
 * A unit in the quantity or cost column's name ("Weight (lbs)", "Rate/lb") counts like a unit column; a name in bags or
 * packs ("Stock (10 lb bags)", "Rate/Bundle") is a problem, never read as kg.
 *
 * The server (server/opening-stock.mjs) checks everything again and is the authority. Each problem or note is an
 * [English, Urdu] pair, shown with t(...pair).
 */
import { cleanCell, headerKey, nameKey, type FieldDef, type Mapping, type Pair } from './import-lists-parse.ts';

export type StockStage = 'raw' | 'finished';
export type WeightUnit = 'kg' | 'g' | 'tonne' | 'lb';
export const WEIGHT_UNITS: readonly WeightUnit[] = ['kg', 'tonne', 'lb', 'g'];
export const GRAMS_PER: Record<WeightUnit, number> = { kg: 1000, g: 1, tonne: 1_000_000, lb: 453.59237 };
export const UNIT_NAME: Record<WeightUnit, Pair> = { kg: ['kg', 'کلو'], g: ['grams', 'گرام'], tonne: ['tonnes', 'ٹن'], lb: ['lb', 'پاؤنڈ'] };
/** The server's limits (server/opening-stock.mjs OPENING_ROWS, and the 64 KB request cap in inventory.mjs). */
export const OPENING_ROWS = 500;
export const MAX_BODY_BYTES = 60_000;
const MAX_GRAMS = 9_000_000_000_000;

const UNIT_WORDS = ['unit', 'units', 'uom', 'unit of measure', 'measure', 'اکائی', 'یونٹ', 'پیمانہ'];
export const STOCK_FIELDS: readonly FieldDef[] = [
  { key: 'material', en: 'Material', ur: 'مٹیریل', required: true, aliases: ['material', 'material name', 'name', 'naam', 'item', 'item name', 'product', 'product name', 'description', 'yarn', 'yarn name', 'quality', 'count', 'yarn count', 'article', 'مٹیریل', 'میٹیریل', 'مٹیریل کا نام', 'نام', 'آئٹم', 'دھاگہ', 'دھاگے کا نام', 'کوالٹی', 'مال', 'کاؤنٹ'] },
  { key: 'code', en: 'SKU or code', ur: 'SKU یا کوڈ', aliases: ['sku', 'code', 'item code', 'material code', 'product code', 'article no', 'article number', 'کوڈ', 'آئٹم کوڈ'] },
  { key: 'quantity', en: 'Quantity', ur: 'مقدار', required: true, aliases: ['quantity', 'qty', 'weight', 'net weight', 'kg', 'kgs', 'lbs', 'balance', 'closing', 'closing stock', 'closing balance', 'opening', 'opening stock', 'opening balance', 'stock', 'in stock', 'stock in hand', 'on hand', 'miqdar', 'wazan', 'مقدار', 'وزن', 'اسٹاک', 'سٹاک', 'بیلنس', 'موجود', 'موجودہ اسٹاک'] },
  { key: 'unit', en: 'Unit', ur: 'اکائی', aliases: UNIT_WORDS },
  { key: 'batch', en: 'Batch', ur: 'بیچ', aliases: ['batch', 'batch no', 'batch number', 'lot', 'lot no', 'lot number', 'bale', 'بیچ', 'بیچ نمبر', 'لاٹ', 'لاٹ نمبر'] },
  { key: 'stage', en: 'Raw or finished', ur: 'خام یا تیار', aliases: ['stage', 'status', 'state', 'condition', 'raw or finished', 'raw finished', 'stock type', 'مرحلہ', 'حالت', 'خام یا تیار'] },
  { key: 'location', en: 'Where it is kept', ur: 'کہاں رکھا ہے', aliases: ['location', 'godown', 'warehouse', 'store', 'store room', 'rack', 'place', 'shelf', 'گودام', 'جگہ', 'مقام', 'اسٹور', 'ریک'] },
  { key: 'cost', en: 'Cost per unit', ur: 'فی اکائی لاگت', aliases: ['rate', 'cost', 'unit cost', 'unit rate', 'price', 'unit price', 'rate per kg', 'cost per kg', 'rate kg', 'rate lb', 'per kg', 'value per kg', 'قیمت', 'ریٹ', 'لاگت', 'نرخ', 'فی کلو'] },
  { key: 'cartons', en: 'Cartons', ur: 'کارٹن', aliases: ['cartons', 'carton', 'ctn', 'ctns', 'boxes', 'box', 'کارٹن', 'ڈبے'] },
  { key: 'cones', en: 'Cones', ur: 'کون', aliases: ['cones', 'cone', 'کون', 'کونز'] },
];

// ---- Numbers ----------------------------------------------------------------------------------------------------------

const UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069\u200e\u200f]/g;
/** Urdu (Extended Arabic-Indic) and Arabic-Indic digits as 0-9, the Arabic decimal and thousands signs as . and ,. */
export const westernDigits = (value: string) => value
  .replace(/[\u06f0-\u06f9]/g, d => String(d.charCodeAt(0) - 0x06f0)).replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
  .replace(/\u066b/g, '.').replace(/\u066c/g, ',');

const unclear = (shown: string): Pair => [`The number "${shown}" can be read two ways (is the comma or point a decimal point?). Write it like 1250 or 1250.5, without other signs.`,
  `عدد "\u2066${shown}\u2069" دو طرح پڑھا جا سکتا ہے (کیا کوما یا نقطہ اعشاریہ ہے؟)۔ اسے \u20661250\u2069 یا \u20661250.5\u2069 کی طرح بغیر دوسرے نشانوں کے لکھیں۔`];
/**
 * A plain number from a cell's digits ("1,25,000", "1 250.5", "۱۲۵۰"), or why it cannot be read as one. Grouping by
 * commas (thousands, or Pakistani lakhs) or by single spaces is accepted; a point is the decimal point.
 */
export function readNumber(text: string): { value: number; decimals: number } | { problem: Pair } {
  const shown = text.trim();
  let s = westernDigits(shown).replace(/\s+/g, ' ').trim();
  if (/^\d{1,3}( \d{3})+(\.\d+)?$/.test(s)) s = s.replace(/ /g, '');
  if (/e/i.test(s) && /^\d+(\.\d+)?e[+-]?\d+$/i.test(s)) return { problem: [`Excel wrote "${shown}" in its short form, which may have lost digits. In Excel make the column wider or format it as Number, then save the file again.`, `ایکسل نے "\u2066${shown}\u2069" مختصر شکل میں لکھا ہے، جس میں ہندسے کم ہو سکتے ہیں۔ ایکسل میں کالم چوڑا کریں یا اسے Number بنائیں، پھر فائل دوبارہ محفوظ کریں۔`] };
  const comma = s.includes(','), dots = (s.match(/\./g) ?? []).length;
  const grouped = (whole: string) => /^\d{1,3}(,\d{3})+$/.test(whole) || /^\d{1,2}(,\d{2})+,\d{3}$/.test(whole);
  if (dots > 1) return { problem: unclear(shown) };
  if (comma) {
    const [whole, fraction] = s.split('.');
    if (!grouped(whole) || (dots && s.lastIndexOf(',') > s.indexOf('.'))) return { problem: unclear(shown) };
    s = whole.replace(/,/g, '') + (fraction !== undefined ? '.' + fraction : '');
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return { problem: [`"${shown}" is not a number.`, `"\u2066${shown}\u2069" عدد نہیں۔`] };
  return { value: Number(s), decimals: s.includes('.') ? s.split('.')[1].length : 0 };
}

/** A unit as written ("kgs", "کلو", "Lbs.", "MT"), or what kind of thing it is when it is not a weight. */
export function readUnit(text: string): WeightUnit | 'count' | 'length' | 'unknown' | null {
  const key = headerKey(text).replace(/\s+/g, '');
  if (!key) return null;
  if (['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'kilogramme', 'کلو', 'کلوگرام', 'کلوگرامز', 'کےجی'].includes(key)) return 'kg';
  if (['g', 'gm', 'gms', 'gr', 'gram', 'grams', 'گرام'].includes(key)) return 'g';
  if (['t', 'mt', 'ton', 'tons', 'tonne', 'tonnes', 'metricton', 'ٹن'].includes(key)) return 'tonne';
  if (['lb', 'lbs', 'pound', 'pounds', 'پاؤنڈ', 'پاونڈ'].includes(key)) return 'lb';
  if (['bag', 'bags', 'bori', 'bora', 'nos', 'بوری', 'بورے', 'بوریاں', 'bundle', 'bundles', 'bale', 'bales', 'گانٹھ', 'pcs', 'pieces', 'roll', 'rolls', 'than', 'تھان', 'رول'].includes(key)) return 'count';
  if (['m', 'mtr', 'mtrs', 'meter', 'meters', 'metre', 'metres', 'yd', 'yds', 'yard', 'yards', 'میٹر', 'گز'].includes(key)) return 'length';
  return 'unknown';
}

/** What a column's name says about the unit of its numbers ("Weight (lbs)", "Closing stock (MT)", "Qty (bags)", "Rate/10 lb"):
 * a weight unit, a count or a length (not weights), 'pack' for a pack size like "10 lb bags", or null when it says none. */
export type NameUnit = WeightUnit | 'count' | 'length' | 'pack' | null;
export function nameUnit(header: string): NameUnit {
  const words = westernDigits(headerKey(header)).split(' ').filter(Boolean);
  let weight: WeightUnit | null = null;
  for (const [i, word] of words.entries()) {
    const attached = word.match(/^\d+(?:\.\d+)?(\D+)$/);
    const kind = readUnit(attached ? attached[1] : word);
    if (kind === 'count' || kind === 'length') return kind;
    if (kind && kind in GRAMS_PER) {
      if (attached || (i > 0 && /^\d+(\.\d+)?$/.test(words[i - 1]))) return 'pack';
      weight ??= kind as WeightUnit;
    }
  }
  return weight;
}
const nameProblem = (kind: 'count' | 'length' | 'pack', column: string, what: Pair): Pair => kind === 'count'
  ? [`The column "${column}" counts bags or pieces, not weight. TexPilot keeps stock by weight: give the ${what[0]} in kg, or write the unit in each row.`, `کالم "\u2066${column}\u2069" بوریاں یا نگ گنتا ہے، وزن نہیں۔ ٹیکس پائلٹ اسٹاک وزن سے رکھتا ہے: ${what[1]} کلو میں دیں، یا ہر قطار میں اکائی لکھیں۔`]
  : kind === 'length' ? [`The column "${column}" is a length, not a weight. Give the ${what[0]} in kg, or write the unit in each row.`, `کالم "\u2066${column}\u2069" لمبائی ہے، وزن نہیں۔ ${what[1]} کلو میں دیں، یا ہر قطار میں اکائی لکھیں۔`]
  : [`The column "${column}" is per pack (like 10 lb bags). Give the ${what[0]} in kg, or write the unit in each row.`, `کالم "\u2066${column}\u2069" فی پیک ہے (جیسے \u206610 lb\u2069 کی بوری)۔ ${what[1]} کلو میں دیں، یا ہر قطار میں اکائی لکھیں۔`];

const unitProblem = (kind: 'count' | 'length' | 'unknown', written: string): Pair => kind === 'count'
  ? [`"${written}" is a count, not a weight. TexPilot keeps stock by weight: give the weight in kg (bags or rolls weigh different amounts).`, `"\u2066${written}\u2069" گنتی ہے، وزن نہیں۔ ٹیکس پائلٹ اسٹاک وزن سے رکھتا ہے: وزن کلو میں دیں (بوریوں یا رولز کا وزن الگ الگ ہوتا ہے)۔`]
  : kind === 'length' ? [`"${written}" is a length, not a weight. TexPilot keeps stock by weight: give the weight in kg.`, `"\u2066${written}\u2069" لمبائی ہے، وزن نہیں۔ ٹیکس پائلٹ اسٹاک وزن سے رکھتا ہے: وزن کلو میں دیں۔`]
  : [`TexPilot does not know the unit "${written}". Use kg, tonnes, lb or grams.`, `ٹیکس پائلٹ اکائی "\u2066${written}\u2069" نہیں جانتا۔ کلو، ٹن، پاؤنڈ یا گرام لکھیں۔`];

export interface Quantity { grams?: number; zero?: boolean; unit?: WeightUnit; problem?: Pair; notes: Pair[] }
/**
 * The weight in a quantity cell, in grams. The unit is the one written in the cell ("1,250 kg"), else the row's unit
 * column, else the one in the quantity column's name ("Weight (lbs)"), else the unit for the whole list; the cell and the
 * unit column must agree. A column named in bags, metres or packs is a problem unless the row gives its own weight unit.
 * Rounded to the gram (said so).
 */
export function readQuantity(cell: string | undefined, rowUnit: string | undefined, listUnit: WeightUnit, columnName = ''): Quantity {
  const notes: Pair[] = [];
  const raw = westernDigits((cell ?? '').replace(UNSAFE, '')).trim();
  if (!raw) return { problem: ['The quantity is empty.', 'مقدار خالی ہے۔'], notes };
  if (/^[-\u2212(]|-\s*$|^\s*[=+@]+\s*-/.test(raw)) return { problem: [`The quantity "${raw}" is below zero. Opening stock is what is in the store: a number above zero.`, `مقدار "\u2066${raw}\u2069" صفر سے کم ہے۔ شروع کا اسٹاک وہ ہے جو اسٹور میں موجود ہے: صفر سے بڑا عدد۔`], notes };
  const match = raw.replace(/^[=+@\s]+/, '').match(/^([\d.,\s]+(?:e[+-]?\d+)?)\s*([^\d\s].*)?$/i);
  if (!match) return { problem: [`"${raw}" is not a number.`, `"\u2066${raw}\u2069" عدد نہیں۔`], notes };
  const written = (match[2] ?? '').trim(), inCell = readUnit(written), inColumn = readUnit(rowUnit ?? '');
  for (const [kind, text] of [[inCell, written], [inColumn, rowUnit ?? '']] as const) if (kind === 'count' || kind === 'length' || kind === 'unknown') return { problem: unitProblem(kind, cleanCell(text)), notes };
  if (inCell && inColumn && inCell !== inColumn) return { problem: [`The quantity says ${written} but the unit column says ${cleanCell(rowUnit)}. Keep one unit.`, `مقدار میں \u2066${written}\u2069 لکھا ہے مگر اکائی کے کالم میں \u2066${cleanCell(rowUnit)}\u2069۔ ایک ہی اکائی رکھیں۔`], notes };
  const named = inCell || inColumn ? null : nameUnit(columnName);
  if (named === 'count' || named === 'length' || named === 'pack') return { problem: nameProblem(named, cleanCell(columnName), ['weight', 'وزن']), notes };
  const unit = (inCell || inColumn || named || listUnit) as WeightUnit;
  if (named && named !== listUnit && named !== 'lb') notes.push([`Read in ${UNIT_NAME[named][0]}, as the column name says.`, `کالم کے نام کے مطابق ${UNIT_NAME[named][1]} میں پڑھا گیا۔`]);
  const number = readNumber(match[1]);
  if ('problem' in number) return { problem: number.problem, notes };
  if (number.value === 0) return { zero: true, unit, notes };
  const exact = number.value * GRAMS_PER[unit], grams = Math.round(exact);
  if (grams < 1) return { problem: ['The quantity is less than one gram.', 'مقدار ایک گرام سے کم ہے۔'], notes };
  if (grams > MAX_GRAMS) return { problem: ['The quantity is too large.', 'مقدار بہت زیادہ ہے۔'], notes };
  if (unit === 'lb') notes.push(['Changed from lb to kg (1 lb = 0.4536 kg).', 'پاؤنڈ سے کلو میں بدلا گیا (\u20661 lb = 0.4536 kg\u2069)۔']);
  else if (Math.abs(exact - grams) > 1e-6) notes.push(['Rounded to the nearest gram.', 'قریب ترین گرام تک پورا کیا گیا۔']);
  // "1.250 kg" is one and a quarter kg here; in some countries the point groups thousands. Say how it was read.
  if (unit !== 'g' && number.decimals === 3 && number.value < 1000 && /^\d{1,3}\.\d{3}$/.test(westernDigits(match[1]).trim())) {
    const shown = match[1].trim();
    notes.push([`Read ${shown} as ${shown} ${UNIT_NAME[unit][0]} with a decimal point. If you meant ${shown.replace('.', '')} ${UNIT_NAME[unit][0]}, remove the point.`, `\u2066${shown}\u2069 کو اعشاریہ کے ساتھ \u2066${shown}\u2069 ${UNIT_NAME[unit][1]} پڑھا گیا۔ اگر مطلب \u2066${shown.replace('.', '')}\u2069 ${UNIT_NAME[unit][1]} تھا تو نقطہ ہٹا دیں۔`]);
  }
  return { grams, unit, notes };
}

/** A count of cartons or cones: a whole number, 0 when empty. */
export function readCount(cell: string | undefined, label: Pair): { value: number } | { problem: Pair } {
  const raw = westernDigits((cell ?? '').replace(UNSAFE, '')).trim();
  if (!raw) return { value: 0 };
  const number = /^-/.test(raw) ? null : readNumber(raw.replace(/^[=+@\s]+/, ''));
  if (!number || 'problem' in number || number.decimals || number.value > 1_000_000_000) return { problem: [`${label[0]} must be a whole number, like 40.`, `${label[1]} پورا عدد ہو، جیسے \u206640\u2069۔`] };
  return { value: number.value };
}

/**
 * A cost cell ("450", "Rs 450.50", "PKR 1,200/kg", "450 فی کلو") as paisa per kg. The cost's unit is the one written in
 * the cell, else the one in the column name ("Rate/lb"), else the quantity's unit; a cost per lb or tonne is worked out
 * per kg (said so). A currency other than the factory's is a problem. null for an empty cell.
 */
export function readCost(cell: string | undefined, header: string, quantityUnit: WeightUnit, currency: string): { perKgMinor: number | null; notes: Pair[] } | { problem: Pair } {
  const notes: Pair[] = [];
  const raw = westernDigits((cell ?? '').replace(UNSAFE, '')).trim();
  if (!raw || /^[-\u2013]$/.test(raw)) return { perKgMinor: null, notes };
  if (/^[-\u2212(]/.test(raw)) return { problem: [`The cost "${raw}" is below zero.`, `لاگت "\u2066${raw}\u2069" صفر سے کم ہے۔`] };
  let text = raw.replace(/^[=+@\s]+/, '');
  // "Rs 450", "Rs.450", "PKR1200", "450 روپے", "$3.10", "450/-" (Pakistani for "exactly, in rupees").
  const named = /\$|\busd(?![a-z])|dollars?/i.test(text) ? 'USD' : /\b(?:rs|pkr)(?![a-z])|rupees?|روپے|روپیہ/i.test(text) ? 'PKR' : /€|\beur(?![a-z])/i.test(text) ? 'EUR' : null;
  if (named && named !== currency) return { problem: [`The cost is in ${named}, but this factory keeps money in ${currency}.`, `لاگت ${named} میں ہے، مگر یہ فیکٹری رقم ${currency} میں رکھتی ہے۔`] };
  text = text.replace(/\$|\busd(?![a-z])\.?|dollars?|\b(?:rs|pkr)(?![a-z])\.?|rupees?|روپے|روپیہ|€|\beur(?![a-z])/gi, '').replace(/\/-\s*$/, '').trim();
  const per = text.match(/^(.*?)(?:\/|\bper\b|\bfi\b|فی)\s*(.+)$/i);
  const amount = (per ? per[1] : text).trim();
  const writtenUnit = per ? readUnit(per[2]) : null;
  if (writtenUnit && !(writtenUnit in GRAMS_PER)) return { problem: [`The cost is per ${per![2].trim()}, which is not a weight. Give the cost per kg.`, `لاگت فی \u2066${per![2].trim()}\u2069 ہے، جو وزن نہیں۔ لاگت فی کلو دیں۔`] };
  // "Rate/lb" is per lb; "Rate/Bundle" or "Rate (Rs/10 lb)" is per bag or pack, which TexPilot cannot turn into a cost per kg.
  const fromHeader = writtenUnit ? null : nameUnit(header);
  if (fromHeader === 'count' || fromHeader === 'length' || fromHeader === 'pack') return { problem: nameProblem(fromHeader, cleanCell(header), ['cost', 'لاگت']) };
  const unit = (writtenUnit as WeightUnit | null) ?? fromHeader ?? quantityUnit;
  const number = readNumber(amount);
  if ('problem' in number) return { problem: number.problem };
  const perKgMinor = Math.round(number.value * 100 * GRAMS_PER.kg / GRAMS_PER[unit]);
  if (perKgMinor > 1_000_000_000_000) return { problem: ['The cost is too large.', 'لاگت بہت زیادہ ہے۔'] };
  if (unit !== 'kg') notes.push([`The cost per ${UNIT_NAME[unit][0]} was worked out per kg.`, `فی ${UNIT_NAME[unit][1]} لاگت کو فی کلو میں بدلا گیا۔`]);
  return { perKgMinor, notes };
}

/** Raw or finished, as people write it ("Kacha", "خام مال", "FG", "تیار"); 'wip' for stock still in production. */
export function readStage(cell: string | undefined): StockStage | 'wip' | 'unknown' | null {
  const key = headerKey(cell ?? '');
  if (!key) return null;
  if (['raw', 'raw material', 'raw materials', 'rm', 'kacha', 'kachha', 'kacha maal', 'خام', 'خام مال', 'کچا', 'کچا مال', 'grey', 'greige', 'yarn'].includes(key)) return 'raw';
  if (['finished', 'finished goods', 'finished good', 'fg', 'ready', 'tayyar', 'tayar', 'tayyar maal', 'packed', 'تیار', 'تیار مال', 'پیک'].includes(key)) return 'finished';
  if (['wip', 'in production', 'work in progress', 'in process', 'process', 'زیر تیاری', 'زیرِ تیاری', 'پروڈکشن میں'].includes(key)) return 'wip';
  return 'unknown';
}

// ---- Preview ----------------------------------------------------------------------------------------------------------

export interface StockProduct { id: string; name: string; sku: string }
export interface StockContext {
  products: readonly StockProduct[];
  /** Materials that already have a batch (stock history): their rows are skipped. */
  stocked: ReadonlySet<string>;
  /** Deliveries registered for inspection and not yet received into stock, waiting, rejected or any other (product and
   * lot reference; GET /api/erp/import/opening-stock): a batch may not take their name (the server refuses it,
   * LOT_REFERENCE), or the delivery could not be received. The automatic OPENING name steps past them too. */
  arrivals?: readonly { product_id: string; reference: string }[];
  /** For rows without their own unit or stage. */
  unit: WeightUnit;
  stage: StockStage;
  currency: string;
}
export type StockStatus = 'add' | 'skip' | 'unknown' | 'problem';
export interface StockRow {
  line: number;
  status: StockStatus;
  /** As written in the list. */
  material: string;
  /** The material it matched, when it did. */
  product: StockProduct | null;
  batch: string;
  stage: StockStage;
  grams: number;
  cartons: number;
  cones: number;
  location: string;
  costPerKgMinor: number | null;
  reasons: Pair[];
  notes: Pair[];
  /** [productId, batch, stage, grams, cartons, cones, location, costPerKgMinor], what the server takes; null unless 'add'. */
  payload: [string, string, StockStage, number, number, number, string, number | null] | null;
}

/** The default batch name for a material's rows without one: OPENING, OPENING-2, … */
export const OPENING_BATCH = 'OPENING';

/** Every data row, checked and sorted into: to add, skipped, material not in TexPilot, problems. */
export function buildStockPreview(rows: readonly (readonly string[])[], mapping: Mapping, hasHeader: boolean, context: StockContext, numbers?: readonly number[]): StockRow[] {
  const header = hasHeader ? rows[0] ?? [] : [];
  const data = hasHeader ? rows.slice(1) : rows, lines = hasHeader ? numbers?.slice(1) : numbers;
  const byCode = new Map<string, StockProduct[]>(), byName = new Map<string, StockProduct[]>();
  for (const product of context.products) {
    const code = product.sku.trim().toLowerCase(), name = nameKey(product.name);
    byCode.set(code, [...(byCode.get(code) ?? []), product]); byName.set(name, [...(byName.get(name) ?? []), product]);
  }
  const waiting = new Set((context.arrivals ?? []).map(a => `${a.product_id}|${a.reference}`));
  const batches = new Map<string, number>();
  const used = new Map<string, Set<string>>();
  const out = data.map((row, index): StockRow => {
    const line = lines?.[index] ?? index + (hasHeader ? 2 : 1);
    const raw = (key: string) => (mapping[key] ?? -1) >= 0 ? row[mapping[key]] ?? '' : '';
    const reasons: Pair[] = [], notes: Pair[] = [];
    const material = cleanCell(raw('material')), code = cleanCell(raw('code'));
    // The material: by its code when the list has one, else by its name (the same name key as the other lists).
    let product: StockProduct | null = null, unknown = false;
    const fromCode = code ? byCode.get(code.toLowerCase()) ?? [] : [], fromName = material ? byName.get(nameKey(material)) ?? [] : [];
    if (!material && !code) reasons.push(['The material is empty.', 'مٹیریل خالی ہے۔']);
    else if (fromCode.length === 1) {
      product = fromCode[0];
      if (material && nameKey(material) !== nameKey(product.name)) reasons.push([`The code ${code} is ${product.name} in TexPilot, not ${material}.`, `کوڈ \u2066${code}\u2069 ٹیکس پائلٹ میں ${product.name} کا ہے، ${material} کا نہیں۔`]);
    } else if (fromName.length === 1) {
      product = fromName[0];
      // The factory's own codes may differ from the ones TexPilot made from the names (Bring in your lists).
      if (code) notes.push([`The code ${code} is not in TexPilot: matched by the name.`, `کوڈ \u2066${code}\u2069 ٹیکس پائلٹ میں نہیں: نام سے ملایا گیا۔`]);
    } else if (fromName.length > 1) reasons.push([`TexPilot has more than one material called ${material}. Add a code column to say which.`, `ٹیکس پائلٹ میں ${material} نام کے ایک سے زیادہ مٹیریل ہیں۔ کون سا ہے یہ بتانے کے لیے کوڈ کا کالم شامل کریں۔`]);
    else unknown = true;
    // How much.
    const quantity = readQuantity(raw('quantity'), raw('unit'), context.unit, (mapping.quantity ?? -1) >= 0 ? header[mapping.quantity] ?? '' : '');
    if (quantity.problem) reasons.push(quantity.problem);
    notes.push(...quantity.notes);
    // Raw or finished.
    const stageCell = readStage(raw('stage'));
    let stage = context.stage;
    if (stageCell === 'raw' || stageCell === 'finished') stage = stageCell;
    else if (stageCell === 'wip') reasons.push(['Stock still in production cannot come in as opening stock. Enter it as raw or finished.', 'جو اسٹاک ابھی تیاری میں ہے وہ شروع کے اسٹاک میں نہیں آ سکتا۔ اسے خام یا تیار کے طور پر لکھیں۔']);
    else if (stageCell === 'unknown') reasons.push([`"${cleanCell(raw('stage'))}" is not raw or finished.`, `"${cleanCell(raw('stage'))}" نہ خام ہے نہ تیار۔`]);
    // Batch, place and cost.
    let batch = cleanCell(raw('batch'));
    if (batch.length > 100) reasons.push(['The batch is longer than 100 characters.', 'بیچ 100 حروف سے لمبا ہے۔']);
    const location = cleanCell(raw('location'));
    if (location.length > 100) reasons.push(['Where it is kept is longer than 100 characters.', 'رکھنے کی جگہ 100 حروف سے لمبی ہے۔']);
    const cost = readCost(raw('cost'), (mapping.cost ?? -1) >= 0 ? header[mapping.cost] ?? '' : '', quantity.unit ?? context.unit, context.currency);
    let costPerKgMinor: number | null = null;
    if ('problem' in cost) reasons.push(cost.problem); else { costPerKgMinor = cost.perKgMinor; notes.push(...cost.notes); }
    const cartons = readCount(raw('cartons'), ['Cartons', 'کارٹن']), cones = readCount(raw('cones'), ['Cones', 'کون']);
    if ('problem' in cartons) reasons.push(cartons.problem);
    if ('problem' in cones) reasons.push(cones.problem);
    if (product && batch) {
      const key = `${product.id}|${batch.toLowerCase()}`;
      if (batches.has(key)) reasons.push([`Same material and batch as row ${batches.get(key)} of this list.`, `اس فہرست کی قطار ${batches.get(key)} جیسا ہی مٹیریل اور بیچ۔`]);
      else batches.set(key, line);
      const names = used.get(product.id) ?? new Set<string>(); names.add(batch.toLowerCase()); used.set(product.id, names);
      if (waiting.has(`${product.id}|${batch}`)) reasons.push([`A delivery of this material registered for inspection, not yet received into stock, has the lot reference ${batch}. Give this batch another name.`, `اس مٹیریل کی ایک آمد جو معائنے کے لیے درج ہے اور ابھی اسٹاک میں وصول نہیں ہوئی، اس کا لاٹ حوالہ \u2066${batch}\u2069 ہے۔ اس بیچ کو کوئی اور نام دیں۔`]);
    }
    const status: StockStatus = unknown ? 'unknown' : reasons.length ? 'problem'
      : product && context.stocked.has(product.id) ? 'skip' : quantity.zero ? 'skip' : 'add';
    if (status === 'unknown') { reasons.splice(0, reasons.length, [`${material || code} is not a material in TexPilot.`, `${material || code} ٹیکس پائلٹ میں مٹیریل نہیں۔`]); }
    if (status === 'skip') reasons.splice(0, reasons.length, product && context.stocked.has(product.id)
      ? ['This material already has stock in TexPilot. Change it with a stock adjustment on its batch, not opening stock.', 'اس مٹیریل کا اسٹاک پہلے سے ٹیکس پائلٹ میں ہے۔ اسے اس کے بیچ پر اسٹاک ایڈجسٹمنٹ سے بدلیں، شروع کے اسٹاک سے نہیں۔']
      : ['The quantity is 0: nothing to bring in.', 'مقدار 0 ہے: لانے کو کچھ نہیں۔']);
    return { line, status, material: material || code, product, batch, stage, grams: quantity.grams ?? 0,
      cartons: 'value' in cartons ? cartons.value : 0, cones: 'value' in cones ? cones.value : 0, location, costPerKgMinor, reasons, notes, payload: null };
  });
  // A material's rows without a batch get OPENING, OPENING-2, … (never a batch name already used in the list).
  for (const row of out) {
    if (row.status !== 'add' || row.batch || !row.product) continue;
    const names = used.get(row.product.id) ?? new Set<string>();
    let batch = OPENING_BATCH;
    for (let n = 2; names.has(batch.toLowerCase()) || waiting.has(`${row.product.id}|${batch}`); n++) batch = `${OPENING_BATCH}-${n}`;
    names.add(batch.toLowerCase()); used.set(row.product.id, names);
    row.batch = batch;
    row.notes.push([`No batch in the list: named it ${batch}.`, `فہرست میں بیچ نہیں تھا: اس کا نام ${batch} رکھا گیا۔`]);
  }
  for (const row of out) if (row.status === 'add' && row.product) row.payload = [row.product.id, row.batch, row.stage, row.grams, row.cartons, row.cones, row.location, row.costPerKgMinor];
  return out;
}

/** What the press will bring in: rows, materials and kg, raw and finished. */
export function stockTotals(rows: readonly StockRow[]) {
  const adding = rows.filter(row => row.status === 'add');
  const raw = adding.filter(row => row.stage === 'raw').reduce((sum, row) => sum + row.grams, 0);
  const finished = adding.filter(row => row.stage === 'finished').reduce((sum, row) => sum + row.grams, 0);
  return { rows: adding.length, materials: new Set(adding.map(row => row.product!.id)).size, rawGrams: raw, finishedGrams: finished, grams: raw + finished };
}

/** The request body's rows, and whether it fits under the server's size cap. */
export function stockRequest(rows: readonly StockRow[]) {
  const payload = rows.flatMap(row => row.payload ? [row.payload] : []);
  const bytes = new TextEncoder().encode(JSON.stringify({ id: '00000000-0000-0000-0000-000000000000', pin: '0000', rows: payload })).length;
  return { rows: payload, fits: payload.length <= OPENING_ROWS && bytes <= MAX_BODY_BYTES };
}

/** Grams as kg for people: "1,250.5" (no trailing zeros). */
export const kgText = (grams: number, language: 'en' | 'ur' = 'en') => (grams / 1000).toLocaleString(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-PK', { maximumFractionDigits: 3 });
/** Paisa as money: "450.00". */
export const moneyText = (minor: number) => `${Math.floor(minor / 100).toLocaleString('en-PK')}.${String(minor % 100).padStart(2, '0')}`;
