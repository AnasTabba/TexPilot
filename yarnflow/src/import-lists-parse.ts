/**
 * "Bring in your lists" (ImportLists.tsx): reading a factory's own spreadsheet. Pure functions, no React, so they are
 * unit tested directly (tests/import-lists-parse.test.ts).
 *
 * The file is data, never code: it is read as text, every cell is cleaned (control and direction-override characters
 * removed, spaces tidied, a leading =, +, - or @ removed so a spreadsheet can never run it as a formula), and nothing
 * from it is ever drawn as HTML (React draws text). The checks here mirror the server's (server/import-lists.mjs,
 * server/inventory.mjs POST /api/products, server/erp-utils.mjs), so the preview says in plain words what the server
 * would refuse; the server stays the authority and checks everything again.
 *
 * Each problem is an [English, Urdu] pair, shown with t(...problem).
 */

export type ListKind = 'buyers' | 'suppliers' | 'materials';
export const LIST_KINDS: readonly ListKind[] = ['buyers', 'suppliers', 'materials'];
export type Pair = readonly [string, string];

/** A CSV from Excel of a few thousand rows is well under this; anything bigger is not a contact list. */
export const MAX_FILE_BYTES = 1_000_000;
/** One import at a time: the server also counts at most 500 per person and hour (IMPORT_LIMIT). */
export const MAX_ROWS = 500;
export const MAX_COLUMNS = 40;

// ---- Reading a chosen file ----------------------------------------------------------------------------------------

/** Why a chosen file cannot be read, before reading it: a workbook, or too big. null when it can be read. */
export function fileProblem(name: string, size: number): Pair | null {
  if (/\.(xlsx|xlsm|xls|ods|numbers)$/i.test(name)) return ['This is a spreadsheet workbook, not a CSV file. In Excel choose File, Save a copy, then "CSV UTF-8", and choose that file. Or copy the rows and paste them below.', 'یہ اسپریڈشیٹ ورک بک ہے، CSV فائل نہیں۔ ایکسل میں File، پھر Save a copy، پھر "CSV UTF-8" چنیں اور وہ فائل منتخب کریں۔ یا قطاریں کاپی کر کے نیچے پیسٹ کریں۔'];
  if (size > MAX_FILE_BYTES) return ['This file is larger than 1 MB. Bring in at most 500 rows at a time: split the list into smaller files.', 'یہ فائل 1 MB سے بڑی ہے۔ ایک وقت میں زیادہ سے زیادہ 500 قطاریں لائیں: فہرست کو چھوٹی فائلوں میں بانٹ دیں۔'];
  return null;
}
/** A workbook renamed to .csv: a zip (xlsx) or an old Office file (xls). null when the bytes can be read as text. */
export function bytesProblem(bytes: Uint8Array): Pair | null {
  if ((bytes[0] === 0x50 && bytes[1] === 0x4b) || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) return ['This file is a spreadsheet workbook, not a CSV file. In Excel choose File, Save a copy, then "CSV UTF-8".', 'یہ فائل اسپریڈشیٹ ورک بک ہے، CSV نہیں۔ ایکسل میں File، پھر Save a copy، پھر "CSV UTF-8" چنیں۔'];
  return null;
}

// ---- Reading bytes and text ---------------------------------------------------------------------------------------

/** Text from a file's bytes: UTF-8, or UTF-16 when the file starts with its byte order mark (Excel's "Unicode Text").
 * Anything else (Excel's plain "CSV" on Windows, in the local code page) is read as Windows-1252 only to show it, and
 * `utf8` is false: Urdu letters in it are already lost, so the screen blocks Add and says how to save the file again. */
export function decodeFile(bytes: Uint8Array): { text: string; utf8: boolean } {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null;
  try { return { text: new TextDecoder(utf16 ?? 'utf-8', { fatal: true }).decode(bytes).replace(/^\ufeff/, ''), utf8: true }; }
  catch { return { text: new TextDecoder('windows-1252').decode(bytes), utf8: false }; }
}

/** The separator of the first line: a tab (rows copied from Excel), a semicolon (Excel in some regions) or a comma. */
export function detectDelimiter(text: string): ',' | '\t' | ';' {
  let quoted = false, tabs = 0, commas = 0, semicolons = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) { if (tabs + commas + semicolons) break; }
    else if (!quoted) { if (c === '\t') tabs++; else if (c === ',') commas++; else if (c === ';') semicolons++; }
  }
  return tabs ? '\t' : semicolons > commas ? ';' : ',';
}

/**
 * Rows of cells from CSV or tab-separated text (RFC 4180): quoted cells may hold the separator, line breaks and ""
 * for a quote; CRLF, LF or CR end a row; a byte order mark is dropped; empty rows are skipped. Cells are returned as
 * written (see cleanCell). Stops reading after `limit` rows, and reports whether there were more.
 */
export function readTable(input: string, limit = Infinity): { rows: string[][]; numbers: number[]; more: boolean } {
  const text = input.replace(/^\ufeff/, '');
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [], numbers: number[] = [];
  let row: string[] = [], cell = '', quoted = false, started = false, i = 0, record = 0;
  const endCell = () => { row.push(cell); cell = ''; started = false; };
  // Each record is one spreadsheet row, empty or not, so `numbers` are the row numbers Excel shows.
  const endRow = () => { endCell(); record++; if (row.some(value => value.trim() !== '')) { rows.push(row); numbers.push(record); } row = []; };
  const done = (more: boolean) => ({ rows: rows.slice(0, limit), numbers: numbers.slice(0, limit), more });
  while (i < text.length) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i += 2; continue; } quoted = false; i++; continue; }
      cell += c; i++; continue;
    }
    if (c === '"' && !started && cell.trim() === '') { cell = ''; quoted = true; started = true; i++; continue; }
    if (c === delimiter) { endCell(); i++; continue; }
    if (c === '\r' || c === '\n') {
      endRow(); i += c === '\r' && text[i + 1] === '\n' ? 2 : 1;
      if (rows.length > limit) return done(true);
      continue;
    }
    cell += c; started = true; i++;
  }
  if (cell !== '' || row.length) endRow();
  return done(rows.length > limit);
}

// Control characters and the direction overrides that can make a name read differently from what is stored.
const UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069\u200e\u200f]/g;
/** A leading =, +, - or @ (and spaces or tabs before it) is how a spreadsheet starts a formula. */
export const FORMULA_START = /^[\s=+\-@]+/;
/** One cell as plain, safe text: unsafe characters removed, spaces tidied to one, formula signs at the start removed. */
export function cleanCell(value: string | undefined): string {
  return (value ?? '').replace(UNSAFE, '').replace(/\s+/g, ' ').trim().replace(FORMULA_START, '').trim();
}
/** True when cleaning removed formula signs from the start of the cell (the preview says so). */
export const hadFormula = (value: string | undefined) => /^[\s]*[=+\-@]/.test((value ?? '').replace(UNSAFE, '')) && !/^\s*\+?[\d\s()-]+$/.test(value ?? '');

// ---- Columns --------------------------------------------------------------------------------------------------------

export interface FieldDef { key: string; en: string; ur: string; required?: boolean; aliases: readonly string[] }
const NAME_WORDS = ['name', 'naam', 'نام', 'company', 'company name', 'company ka naam', 'کمپنی', 'کمپنی کا نام', 'firm', 'firm name', 'فرم', 'business', 'business name', 'party', 'party name', 'party ka naam', 'پارٹی', 'پارٹی کا نام'];
const CONTACT_WORDS = ['contact', 'contact name', 'contact person', 'person', 'owner', 'owner name', 'malik', 'مالک', 'rabta', 'رابطہ', 'رابطہ کار', 'نمائندہ', 'representative', 'manager'];
const PHONE_WORDS = ['phone', 'phone number', 'phone no', 'ph', 'ph no', 'mobile', 'mobile number', 'mobile no', 'mob', 'cell', 'cell number', 'cell no', 'contact number', 'contact no', 'tel', 'telephone', 'whatsapp', 'whatsapp number', 'number', 'فون', 'فون نمبر', 'موبائل', 'موبائل نمبر', 'نمبر', 'واٹس ایپ', 'رابطہ نمبر'];
const EMAIL_WORDS = ['email', 'e mail', 'email address', 'mail', 'ای میل', 'ای میل ایڈریس'];
const CITY_WORDS = ['city', 'town', 'shehar', 'sheher', 'shahar', 'شہر', 'area', 'location', 'علاقہ'];
export const FIELDS: Record<ListKind, readonly FieldDef[]> = {
  buyers: [
    { key: 'name', en: 'Buyer name', ur: 'خریدار کا نام', required: true, aliases: [...NAME_WORDS, 'buyer', 'buyer name', 'customer', 'customer name', 'client', 'client name', 'kharidar', 'gahak', 'خریدار', 'خریدار کا نام', 'گاہک', 'گاہک کا نام'] },
    { key: 'contactName', en: 'Contact person', ur: 'رابطہ کار', aliases: CONTACT_WORDS },
    { key: 'phone', en: 'Phone', ur: 'فون', aliases: PHONE_WORDS },
    { key: 'email', en: 'Email', ur: 'ای میل', aliases: EMAIL_WORDS },
    { key: 'city', en: 'City', ur: 'شہر', aliases: CITY_WORDS },
    { key: 'notes', en: 'Notes', ur: 'نوٹ', aliases: ['notes', 'note', 'remarks', 'remark', 'comments', 'comment', 'details', 'نوٹ', 'ریمارکس', 'تفصیل', 'کیفیت'] },
  ],
  suppliers: [
    { key: 'name', en: 'Supplier name', ur: 'سپلائر کا نام', required: true, aliases: [...NAME_WORDS, 'supplier', 'supplier name', 'vendor', 'vendor name', 'mill', 'mill name', 'سپلائر', 'سپلائر کا نام', 'مل', 'بیوپاری'] },
    { key: 'contactName', en: 'Contact person', ur: 'رابطہ کار', aliases: CONTACT_WORDS },
    { key: 'phone', en: 'Phone', ur: 'فون', aliases: PHONE_WORDS },
    { key: 'email', en: 'Email', ur: 'ای میل', aliases: EMAIL_WORDS },
    { key: 'city', en: 'City', ur: 'شہر', aliases: CITY_WORDS },
    { key: 'website', en: 'Website', ur: 'ویب سائٹ', aliases: ['website', 'web site', 'web', 'site', 'url', 'ویب سائٹ'] },
    { key: 'categories', en: 'Yarn category', ur: 'دھاگے کی قسم', aliases: ['category', 'categories', 'yarn category', 'yarn type', 'type', 'kind', 'kism', 'qism', 'items', 'supplies', 'قسم', 'اقسام', 'زمرہ', 'دھاگے کی قسم'] },
  ],
  materials: [
    { key: 'name', en: 'Material name', ur: 'مٹیریل کا نام', required: true, aliases: ['name', 'naam', 'نام', 'material', 'material name', 'item', 'item name', 'product', 'product name', 'description', 'yarn', 'yarn name', 'quality', 'مٹیریل', 'میٹیریل', 'مٹیریل کا نام', 'آئٹم', 'دھاگہ', 'دھاگے کا نام', 'کوالٹی', 'مال'] },
    { key: 'sku', en: 'SKU or code', ur: 'SKU یا کوڈ', aliases: ['sku', 'code', 'item code', 'material code', 'product code', 'article', 'article no', 'article number', 'کوڈ', 'آئٹم کوڈ'] },
    { key: 'barcode', en: 'Barcode', ur: 'بارکوڈ', aliases: ['barcode', 'bar code', 'ean', 'upc', 'gtin', 'بارکوڈ'] },
    { key: 'productType', en: 'Type', ur: 'قسم', aliases: ['type', 'product type', 'material type', 'category', 'kind', 'kism', 'qism', 'قسم', 'زمرہ'] },
  ],
};

/** A header as a comparable key: lower case, punctuation as spaces, Arabic-script letter variants as Urdu's, no diacritics. */
export function headerKey(value: string): string {
  return foldText(cleanCell(value)).replace(/[_.:#()[\]/\\|*'"’-]+/g, ' ').replace(/\s+/g, ' ').trim();
}
/** NFKC, lower case, no Arabic diacritics, and the Arabic yeh, kaf and heh as Urdu's ی, ک and ہ (people type both).
 * server/import-lists.mjs keeps the same mapping for its name check. */
const foldText = (value: string) => value.normalize('NFKC').toLowerCase()
  // Invisible format characters (zero-width joiners, soft hyphen) and the Arabic tatweel change nothing a person sees;
  // the alef forms with hamza or madda fold to the plain alef (25 Dec review).
  .replace(/[\p{Cf}\u0640]/gu, '').replace(/[\u0622\u0623\u0625]/g, '\u0627')
  .replace(/[\u064b-\u065f\u0670]/g, '').replace(/\u064a/g, '\u06cc').replace(/\u0643/g, '\u06a9').replace(/\u0647/g, '\u06c1');
const ALIAS_KEYS = new Map<string, Set<string>>();
const aliasKeys = (field: FieldDef) => {
  const cached = ALIAS_KEYS.get(field.key + '|' + field.aliases.join('|'));
  if (cached) return cached;
  const keys = new Set(field.aliases.map(headerKey));
  ALIAS_KEYS.set(field.key + '|' + field.aliases.join('|'), keys);
  return keys;
};

/** Which column (0-based) feeds each field; -1 for none. */
export type Mapping = Record<string, number>;
export interface ColumnMatch { mapping: Mapping; hasHeader: boolean; sure: boolean }

/**
 * Columns by their header names, in English, Urdu or Roman Urdu ("Party Name", "پارٹی کا نام", "Mobile No."). A header
 * equal to a known name is a sure match; one that only contains a known word ("Buyer Mobile 1") is a guess, and the
 * screen then opens the column picker. With no recognisable header the first row is data and every column is picked
 * by hand. A field is filled from one column only.
 */
export function matchColumns(header: readonly string[], kind: ListKind): ColumnMatch {
  return matchFields(header, FIELDS[kind]);
}
/** matchColumns for any list of fields (opening stock has its own, opening-stock-parse.ts). */
export function matchFields(header: readonly string[], fields: readonly FieldDef[]): ColumnMatch {
  const keys = header.map(headerKey);
  const mapping: Mapping = Object.fromEntries(fields.map(field => [field.key, -1]));
  const used = new Set<number>();
  let guessed = false;
  for (const field of fields) {
    const known = aliasKeys(field);
    const column = keys.findIndex((key, index) => !used.has(index) && known.has(key));
    if (column >= 0) { mapping[field.key] = column; used.add(column); }
  }
  for (const field of fields) {
    if (mapping[field.key] >= 0) continue;
    const words = [...aliasKeys(field)].filter(word => word.length >= 3);
    const column = keys.findIndex((key, index) => !used.has(index) && key.length >= 3 && words.some(word => ` ${key} `.includes(` ${word} `)));
    if (column >= 0) { mapping[field.key] = column; used.add(column); guessed = true; }
  }
  const hasHeader = used.size > 0;
  if (!hasHeader) return { mapping, hasHeader: false, sure: false };
  return { mapping, hasHeader, sure: !guessed && fields.filter(field => field.required).every(field => mapping[field.key] >= 0) };
}

// ---- Values ---------------------------------------------------------------------------------------------------------

/**
 * A phone number as the server wants it (+ and country code, digits only), from the ways Pakistani lists write it:
 * 0300-1234567, 0300 1234567, 3001234567 (Excel dropped the 0 of a mobile), 923001234567, 0092 300 1234567,
 * +92 300 1234567, +92 (0)300 1234567, 042-35761234. An extension ("ext 12", "x12", "#12") is left out. The first number
 * is used when a cell holds two ("0300..., 0321..."). '' for an empty cell; the cleaned text when it cannot be read as
 * a number (the preview then names it as a problem). A number of 10 digits or fewer with no 0, 00 or + in front (other
 * than a mobile 3xx xxxxxxx) could be a landline that lost its 0 or a foreign number: it is a `problem`, not a guess.
 */
export function normalisePhone(value: string | undefined): { phone: string; more: boolean; problem?: Pair } {
  const raw = (value ?? '').replace(UNSAFE, '').trim();
  if (!raw) return { phone: '', more: false };
  const parts = raw.split(/[,;/|]| or | and |،/).map(part => part.trim()).filter(Boolean);
  const first = parts[0] ?? '', more = parts.length > 1;
  // The extension goes before the digits are taken; "(0)" after a country code is the local 0, written but not dialled.
  const number = first.replace(/\s*(?:\b(?:ext|extn|extension)\b\.?|(?<=[\d\s)])x|#)\s*[:.]?\s*\d*\s*$/i, '')
    .replace(/^([\s=@-]*(?:\+|00)\s*\d{1,3})\s*\(\s*0\s*\)/, '$1');
  const plus = /^[\s=@-]*\+/.test(number), digits = number.replace(/\D/g, '');
  if (!digits || /[a-z]/i.test(number)) return { phone: cleanCell(first), more };
  if (plus) return { phone: '+' + digits, more };
  if (digits.startsWith('00')) return { phone: '+' + digits.slice(2), more };
  if (digits.startsWith('92') && digits.length >= 11) return { phone: '+' + digits, more };
  if (digits.startsWith('0')) return { phone: '+92' + digits.slice(1), more };
  if (digits.startsWith('3') && digits.length === 10) return { phone: '+92' + digits, more };
  if (digits.length <= 10) {
    const shown = cleanCell(number);
    return { phone: shown, more, problem: [`The phone number "${shown}" has no 0 or a country code in front, so it is not clear which number it is (Excel may have dropped the 0). Write it like 042 35761234, 0300 1234567 or +92 300 1234567.`,
      `فون نمبر "\u2066${shown}\u2069" کے شروع میں 0 یا ملک کا کوڈ نہیں، اس لیے واضح نہیں کہ یہ کون سا نمبر ہے (ہو سکتا ہے ایکسل نے 0 ہٹا دیا ہو)۔ اسے \u2066042\u00a035761234\u2069، \u20660300\u00a01234567\u2069 یا \u2066+92\u00a0300\u00a01234567\u2069 کی طرح لکھیں۔`] };
  }
  return { phone: '+' + digits, more };
}
export const PHONE = /^\+[1-9]\d{6,14}$/;
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A website as the server keeps it (an http or https address); "www.mill.pk" gets https:// in front. */
export function normaliseWebsite(value: string): string | null {
  if (!value) return '';
  const withScheme = /^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(withScheme);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || withScheme.length > 500 || !url.hostname.includes('.')) return null;
    return url.href;
  } catch { return null; }
}

/** A short code from a material's name for its SKU ("Cotton combed 30/1" → COTTON-COMBED-30-1); '' when the name has no
 * Latin letters or digits (an Urdu-only name), and the caller numbers it. */
export function skuFromName(name: string): string {
  return name.normalize('NFKD').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
}

/** Names compared the way people mean them: spaces tidied, case ignored, Unicode forms and Arabic or Urdu letter
 * variants taken as one (علي and علی). The name itself is kept as written. Same key as nameKey in server/import-lists.mjs. */
export const nameKey = (value: string) => foldText(cleanCell(value)).replace(/\s+/g, ' ').trim();

export interface Category { id: string; name: string; urdu_name: string }
/** Categories named in one cell ("Cotton; Blended", "خالص کپاس"), by id, English or Urdu name, or a word of the name. */
export function categoriesIn(cell: string, categories: readonly Category[]): { ids: string[]; unknown: string[] } {
  const ids: string[] = [], unknown: string[] = [];
  for (const part of cell.split(/[,;/|،]/).map(headerKey).filter(Boolean)) {
    const found = categories.find(c => [c.id, c.name, c.urdu_name].map(headerKey).includes(part))
      ?? (part.length >= 4 ? categories.find(c => headerKey(c.name).split(' ').includes(part) || headerKey(c.name).startsWith(part)) : undefined);
    if (found) { if (!ids.includes(found.id)) ids.push(found.id); } else unknown.push(part);
  }
  return { ids, unknown };
}

// ---- Preview --------------------------------------------------------------------------------------------------------

export type RowStatus = 'add' | 'skip' | 'problem';
export interface PreviewRow {
  /** The row's number as Excel shows it (the header is row 1 when there is one). */
  line: number;
  status: RowStatus;
  name: string;
  /** Cleaned values by field key, for the preview. */
  values: Record<string, string>;
  /** Why the row is skipped or has problems. */
  reasons: Pair[];
  /** What was changed on the way in (formula signs removed, a code made up), said in the preview. */
  notes: Pair[];
  /** What the app will send for this row (no request id yet); null unless status is 'add'. */
  payload: Record<string, unknown> | null;
}
export interface PreviewContext {
  /** Names already in the factory. */
  names: readonly string[];
  /** Materials: SKUs and barcodes already used in the factory. */
  skus?: readonly string[];
  barcodes?: readonly string[];
  /** Suppliers: the yarn categories, and the one used for rows that name none ('' for none chosen). */
  categories?: readonly Category[];
  defaultCategory?: string;
}

const tooLong = (label: Pair, max: number): Pair => [`${label[0]} is longer than ${max} characters.`, `${label[1]} ${max} حروف سے لمبا ہے۔`];

/** Every data row of the list, checked and sorted into: will be added, skipped (already there, or repeated), problems. */
export function buildPreview(kind: ListKind, rows: readonly (readonly string[])[], mapping: Mapping, hasHeader: boolean, context: PreviewContext, numbers?: readonly number[]): PreviewRow[] {
  const fields = FIELDS[kind];
  const label = (key: string): Pair => { const field = fields.find(f => f.key === key)!; return [field.en, field.ur]; };
  const existing = new Set(context.names.map(nameKey));
  const seen = new Map<string, number>();
  const skus = new Set((context.skus ?? []).map(sku => sku.trim()));
  const barcodes = new Set((context.barcodes ?? []).map(code => code.trim()));
  const data = hasHeader ? rows.slice(1) : rows, lines = hasHeader ? numbers?.slice(1) : numbers;
  return data.map((row, index) => {
    const line = lines?.[index] ?? index + (hasHeader ? 2 : 1);
    const raw = (key: string) => (mapping[key] ?? -1) >= 0 ? row[mapping[key]] ?? '' : '';
    const values: Record<string, string> = {};
    const reasons: Pair[] = [], notes: Pair[] = [];
    let formula = false;
    for (const field of fields) {
      if (field.key === 'phone') continue;
      values[field.key] = cleanCell(raw(field.key));
      if (hadFormula(raw(field.key))) formula = true;
    }
    const name = values.name;
    // The phone keeps its + (it is only + and digits once read); everything else had formula signs removed above.
    if (fields.some(field => field.key === 'phone')) {
      const { phone, more, problem } = normalisePhone(raw('phone'));
      values.phone = phone;
      if (more) notes.push(['Only the first phone number is kept.', 'صرف پہلا فون نمبر رکھا گیا ہے۔']);
      if (problem) reasons.push(problem);
      else if (phone && !PHONE.test(phone)) reasons.push([`The phone number "${phone}" cannot be read. Write it like 0300 1234567 or +92 300 1234567.`, `فون نمبر "\u2066${phone}\u2069" پڑھا نہیں جا سکا۔ اسے \u20660300\u00a01234567\u2069 یا \u2066+92\u00a0300\u00a01234567\u2069 کی طرح لکھیں۔`]);
    }
    if (formula) notes.push(['Formula signs (= + - @) at the start of a cell were removed.', 'خانے کے شروع سے فارمولے کے نشان (= + - @) ہٹا دیے گئے۔']);
    const nameMax = kind === 'materials' ? 160 : 120;
    // Excel writes ? for each letter its code page lacks: a name made mostly of ? lost its Urdu letters on saving.
    const garbled = (name.match(/\?/g)?.length ?? 0) * 2 > name.replace(/\s/g, '').length;
    if (!name) reasons.push([`${label('name')[0]} is empty.`, `${label('name')[1]} خالی ہے۔`]);
    else if (garbled) reasons.push(['Excel replaced the Urdu letters of this name with "?". In Excel choose File, Save a copy, then "CSV UTF-8", and bring that file in.', 'ایکسل نے اس نام کے اردو حروف کی جگہ "?" لکھ دیا۔ ایکسل میں File، پھر Save a copy، پھر "CSV UTF-8" چنیں اور وہ فائل لائیں۔']);
    else if (name.length < 2) reasons.push([`${label('name')[0]} needs at least 2 characters.`, `${label('name')[1]} کم از کم 2 حروف کا ہو۔`]);
    else if (name.length > nameMax) reasons.push(tooLong(label('name'), nameMax));
    const limits: Record<string, number> = { contactName: 80, city: 100, notes: 2000, productType: 60, barcode: 120, sku: 80, email: 254 };
    for (const [key, max] of Object.entries(limits)) if (key in values && values[key].length > max) reasons.push(tooLong(label(key), max));
    if (values.email) {
      values.email = values.email.toLowerCase();
      if (!EMAIL.test(values.email)) reasons.push([`The email "${values.email}" does not look right.`, `ای میل "${values.email}" درست نہیں لگتی۔`]);
    }
    let payload: Record<string, unknown> | null = null;
    if (kind === 'suppliers') {
      const website = normaliseWebsite(values.website ?? '');
      if (website === null) reasons.push([`The website "${values.website}" is not a web address.`, `ویب سائٹ "${values.website}" ویب ایڈریس نہیں۔`]);
      else { if (website && website !== values.website) notes.push(['https:// was added to the website.', 'ویب سائٹ کے آگے https:// لگایا گیا۔']); values.website = website; }
      const { ids, unknown } = categoriesIn(values.categories ?? '', context.categories ?? []);
      if (unknown.length) reasons.push([`TexPilot has no yarn category called "${unknown.join(', ')}". Use one of the categories listed above, or set the category column to "Not in my list" and choose one for all.`, `ٹیکس پائلٹ میں "${unknown.join('، ')}" نام کی دھاگے کی قسم نہیں۔ اوپر دی گئی اقسام میں سے کوئی لکھیں، یا قسم کے کالم کو "میری فہرست میں نہیں" کریں اور سب کے لیے ایک قسم چنیں۔`]);
      else if (ids.length > 9) reasons.push(['Choose at most 9 categories.', 'زیادہ سے زیادہ 9 اقسام منتخب کریں۔']);
      const chosen = ids.length ? ids : context.defaultCategory ? [context.defaultCategory] : [];
      if (!unknown.length && !chosen.length) reasons.push(['No yarn category. Choose one above for rows without one.', 'دھاگے کی قسم نہیں۔ جن قطاروں میں قسم نہیں ان کے لیے اوپر ایک قسم چنیں۔']);
      payload = { name, contactName: values.contactName, email: values.email, phone: values.phone, city: values.city, website: values.website, categories: chosen };
    } else if (kind === 'buyers') {
      payload = { name, contactName: values.contactName, email: values.email, phone: values.phone, city: values.city, notes: values.notes };
    } else {
      let sku = values.sku;
      if (!sku && name.length >= 2) {
        const base = skuFromName(name) || `MAT-${line}`;
        sku = base;
        for (let n = 2; skus.has(sku); n++) sku = `${base}-${n}`;
        notes.push([`No SKU in the list: made one from the name, ${sku}.`, `فہرست میں SKU نہیں تھا: نام سے بنایا گیا، ${sku}۔`]);
      } else if (sku && skus.has(sku)) reasons.push([`The SKU ${sku} is already used by another material.`, `SKU ${sku} پہلے ہی کسی اور مٹیریل کا ہے۔`]);
      if (values.barcode && barcodes.has(values.barcode)) reasons.push([`The barcode ${values.barcode} is already used by another material.`, `بارکوڈ ${values.barcode} پہلے ہی کسی اور مٹیریل کا ہے۔`]);
      values.sku = sku;
      payload = { name, sku, ...(values.barcode ? { barcode: values.barcode } : {}), ...(values.productType ? { productType: values.productType } : {}) };
    }
    const key = nameKey(name);
    let status: RowStatus = reasons.length ? 'problem' : 'add';
    if (garbled) { /* never "already there": two names that lost their letters are not the same name */ }
    else if (name && existing.has(key)) { status = 'skip'; reasons.splice(0, reasons.length, ['Already in TexPilot.', 'ٹیکس پائلٹ میں پہلے سے موجود ہے۔']); }
    else if (name && seen.has(key)) { status = 'skip'; reasons.splice(0, reasons.length, [`Same name as row ${seen.get(key)} of this list.`, `اس فہرست کی قطار ${seen.get(key)} جیسا ہی نام۔`]); }
    if (name && !garbled && !seen.has(key)) seen.set(key, line);
    if (status === 'add' && kind === 'materials') { skus.add(String(payload!.sku)); if (values.barcode) barcodes.add(values.barcode); }
    return { line, status, name, values, reasons, notes, payload: status === 'add' ? payload : null };
  });
}

/** The payload as a stable string, so the same row with the same values keeps its request id across presses. */
export const payloadKey = (kind: ListKind, payload: Record<string, unknown>) => JSON.stringify([kind, Object.keys(payload).sort().map(key => [key, payload[key]])]);

// ---- Writing --------------------------------------------------------------------------------------------------------

/** One cell for text a spreadsheet may open: a value starting with =, +, - or @ gets a ' in front so it is never run. */
export const safeSheetCell = (value: string) => {
  const text = value.replace(/[\t\r\n]+/g, ' ');
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
};
/** Tab-separated lines (pasting into Excel puts each value in its own cell), every cell made safe. */
export const sheetText = (rows: readonly (readonly string[])[]) => rows.map(row => row.map(safeSheetCell).join('\t')).join('\r\n') + '\r\n';
