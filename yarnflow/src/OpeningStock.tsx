import { useContext, useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from 'react';
import { Check, CircleCheck, CircleSlash, ClipboardPaste, FileSpreadsheet, HelpCircle, RotateCcw, TriangleAlert } from 'lucide-react';
import { InventoryError, inventoryRequest, type WorkspaceState } from './inventory-client';
import { useKeptDraft, forgetKept, keptStorage, writeKept, KeptDraftOwner } from './shared/kept-draft';
import { useLanguage } from './shared/i18n';
import { isolateIn } from './shared/bidi';
import { ErrorState, LoadingCards } from './shared/ui';
import { MAX_COLUMNS, MAX_FILE_BYTES, MAX_ROWS, bytesProblem, decodeFile, fileProblem, matchFields, readTable, type Mapping, type Pair } from './import-lists-parse';
import { OPENING_ROWS, STOCK_FIELDS, UNIT_NAME, WEIGHT_UNITS, buildStockPreview, moneyText, nameUnit, stockRequest, stockTotals, type StockRow, type StockStage, type WeightUnit } from './opening-stock-parse';

/**
 * Opening stock (part of "Bring in your lists", loaded only when chosen so none of it is in the first download): an admin
 * brings in what is already in the store on the factory's first day, from its own spreadsheet. Unlike the other lists
 * the whole list is ONE request (POST /api/erp/import/opening-stock, server/opening-stock.mjs), all or nothing, with the
 * decision PIN (PIN_DECISIONS in shared/session.ts asks for it) and a request id kept with the draft across an idle lock,
 * so a lost answer sent again saves it once. Nothing goes while a row has a problem: a material left out now could not
 * take opening stock later. Rows of materials not in TexPilot are left out only when the admin says so.
 */

const KEY = 'import.stock';
type Result = { state: 'saved'; rows: number; materials: number; grams: number; rawGrams: number; finishedGrams: number } | { state: 'failed'; why: Pair; retry: boolean };
interface StockDraft {
  text: string; fileName: string; utf8: boolean;
  mapping: Mapping | null; hasHeader: boolean | null;
  unit: WeightUnit; stage: StockStage; skipUnknown: boolean;
  /** Request id per list as sent (the rows' JSON). */
  ids: Record<string, string>;
  result: Result | null;
}
const EMPTY: StockDraft = { text: '', fileName: '', utf8: true, mapping: null, hasHeader: null, unit: 'kg', stage: 'raw', skipUnknown: false, ids: {}, result: null };
const column = (index: number) => { let name = '', n = index + 1; while (n > 0) { const r = (n - 1) % 26; name = String.fromCharCode(65 + r) + name; n = Math.floor((n - 1) / 26); } return name; };
const SHOW = 60;

/** The factory's currency, for the cost column (admins read the settings). */
function useCurrency() {
  const [currency, setCurrency] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    inventoryRequest<{ settings: { currency: string } }>('/erp/admin/settings').then(r => { if (live) setCurrency(r.settings.currency || 'PKR'); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [attempt]);
  return { currency, failed, retry: () => setAttempt(n => n + 1) };
}

type Reference = { product_id: string; reference: string };
/** The lot references of deliveries not yet received (GET /api/erp/import/opening-stock): waiting, rejected or any other,
 * the same list the server refuses a batch name from (LOT_REFERENCE). Until it answers the preview waits; if it cannot
 * be read, the deliveries still waiting (in the workspace) are used and the server's own check still holds. */
function useReferences() {
  const [references, setReferences] = useState<readonly Reference[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    inventoryRequest<{ references: Reference[] }>('/erp/import/opening-stock').then(r => { if (live) { setReferences(r.references); setFailed(false); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [attempt]);
  return { references, ready: !!references || failed, reload: () => setAttempt(n => n + 1) };
}

export default function OpeningStock({ state, onChanged, onReset, onMaterials }: { state: WorkspaceState; onChanged: () => Promise<void> | void; onReset: () => void; onMaterials: () => void }) {
  const { t, language, fromServer } = useLanguage();
  const owner = useContext(KeptDraftOwner);
  const [draft, setDraft] = useKeptDraft<StockDraft>(KEY, () => ({ ...EMPTY }));
  const money = useCurrency();
  const deliveries = useReferences();
  const [problem, setProblem] = useState<Pair | null>(null);
  const [pasted, setPasted] = useState('');
  const [sending, setSending] = useState(false);
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  // Read materials and batches again on opening: a material added on another phone, or stock received there, must count.
  useEffect(() => { void onChanged(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const count = (n: number) => isolateIn(String(n), language);
  const kg = (grams: number) => isolateIn((grams / 1000).toLocaleString('en-PK', { maximumFractionDigits: 3 }), language);

  const table = useMemo(() => {
    if (!draft.text) return null;
    const read = readTable(draft.text, MAX_ROWS + 2);
    return { ...read, rows: read.rows.map(row => row.slice(0, MAX_COLUMNS)), wide: read.rows.some(row => row.length > MAX_COLUMNS) };
  }, [draft.text]);
  const matched = useMemo(() => table ? matchFields(table.rows[0] ?? [], STOCK_FIELDS) : null, [table]);
  const mapping = draft.mapping ?? matched?.mapping ?? null;
  const hasHeader = draft.hasHeader ?? matched?.hasHeader ?? true;
  const dataCount = table ? table.rows.length - (hasHeader ? 1 : 0) : 0;
  const tooMany = !!table && (table.more || dataCount > MAX_ROWS);
  // Materials with a batch already have stock history: they take no opening stock (the server refuses them too).
  const stocked = useMemo(() => new Set(state.lots.map(lot => lot.product_id)), [state.lots]);
  const arrivals = useMemo(() => [...(deliveries.references ?? []), ...(state.qcArrivals ?? [])], [deliveries.references, state.qcArrivals]);
  const preview = useMemo(() => !table || !mapping || !money.currency || !deliveries.ready || tooMany ? null
    : buildStockPreview(table.rows, mapping, hasHeader, { products: state.products, stocked, arrivals, unit: draft.unit, stage: draft.stage, currency: money.currency }, table.numbers),
  [table, mapping, hasHeader, state.products, stocked, arrivals, deliveries.ready, draft.unit, draft.stage, money.currency, tooMany]);
  const group = (status: StockRow['status']) => preview?.filter(row => row.status === status) ?? [];
  const toAdd = group('add'), skipped = group('skip'), unknown = group('unknown'), problems = group('problem');
  const totals = preview ? stockTotals(preview) : null;
  const request = preview ? stockRequest(preview) : null;
  const blocked: Pair | null = !draft.utf8 ? ['Save the file as "CSV UTF-8" and choose it again to add this stock.', 'یہ اسٹاک شامل کرنے کے لیے فائل "\u2066CSV\u00a0UTF-8\u2069" میں محفوظ کر کے دوبارہ منتخب کریں۔']
    : problems.length ? ['Fix the rows with problems in Excel and bring the file in again. Opening stock goes in all at once, so nothing is added while a row has a problem.', 'جن قطاروں میں مسئلہ ہے انہیں ایکسل میں ٹھیک کر کے فائل دوبارہ لائیں۔ شروع کا اسٹاک ایک ساتھ آتا ہے، اس لیے جب تک کسی قطار میں مسئلہ ہو کچھ شامل نہیں ہوتا۔']
    : unknown.length && !draft.skipUnknown ? ['Some materials are not in TexPilot. Bring them in first, or tick "Leave these rows out".', 'کچھ مٹیریل ٹیکس پائلٹ میں نہیں۔ پہلے انہیں لائیں، یا «یہ قطاریں چھوڑ دیں» پر نشان لگائیں۔']
    : request && !request.fits ? [`This list is too big to send at once. Split it into two files, keeping all the rows of a material in the same file (at most ${OPENING_ROWS} rows).`, `یہ فہرست ایک ساتھ بھیجنے کے لیے بہت بڑی ہے۔ اسے دو فائلوں میں بانٹیں اور ایک مٹیریل کی سب قطاریں ایک ہی فائل میں رکھیں (زیادہ سے زیادہ ${OPENING_ROWS} قطاریں)۔`]
    : null;

  // ---- Choosing ----------------------------------------------------------------------------------------------------
  const startAgain = () => { if (owner) forgetKept(keptStorage(), owner, KEY); setDraft({ ...EMPTY }); onReset(); };
  const takeText = (text: string, fileName: string, utf8: boolean) => {
    setProblem(null);
    if (!readTable(text, 2).rows.length) { setProblem(['There are no rows in it.', 'اس میں کوئی قطار نہیں۔']); return; }
    setDraft(old => ({ ...old, text, fileName, utf8, mapping: null, hasHeader: null, skipUnknown: false, result: null }));
  };
  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const before = fileProblem(file.name, file.size);
    if (before) { setProblem(before); return; }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const workbook = bytesProblem(bytes);
    if (workbook) { setProblem(workbook); return; }
    const { text, utf8 } = decodeFile(bytes);
    takeText(text, file.name, utf8);
  }
  const pick = (key: string, value: number) => setDraft(old => {
    const next = { ...(old.mapping ?? matched?.mapping ?? {}) } as Mapping;
    if (value >= 0) for (const other of Object.keys(next)) if (next[other] === value) next[other] = -1;
    next[key] = value;
    return { ...old, mapping: next };
  });

  // ---- Sending: the whole list, once ---------------------------------------------------------------------------------
  async function send() {
    if (!request || blocked || !toAdd.length || sending) return;
    const key = JSON.stringify(request.rows);
    const id = draft.ids[key] ?? crypto.randomUUID();
    const next = { ...draft, ids: { [key]: id }, result: null };
    setDraft(next);
    // The request id is in the kept draft before the request goes (the hook writes it after the render too).
    if (owner) writeKept(keptStorage(), owner, KEY, next, EMPTY);
    setSending(true);
    try {
      const saved = await inventoryRequest<{ import: { rows: number; materials: number; grams: number; rawGrams: number; finishedGrams: number } }>('/erp/import/opening-stock', { id, rows: request.rows });
      setDraft(old => ({ ...old, result: { state: 'saved', ...saved.import } }));
      await onChanged();
    } catch (error) {
      const status = error instanceof InventoryError ? error.status : 0, code = error instanceof InventoryError ? error.code : '';
      const message = error instanceof Error ? error.message : '';
      if (code === 'PIN_CANCELLED') setDraft(old => ({ ...old, result: { state: 'failed', retry: false, why: ['Nothing was saved. The PIN was not entered.', 'کچھ محفوظ نہیں ہوا۔ پن درج نہیں کیا گیا۔'] } }));
      else if (status === 0 || status >= 500) setDraft(old => ({ ...old, result: { state: 'failed', retry: true, why: ['No answer from the server, so nothing is confirmed. Press Try again: the same list goes with the same request id, so it is never added twice.', 'سرور سے جواب نہیں آیا، اس لیے کچھ تصدیق نہیں ہوا۔ «دوبارہ کوشش کریں» دبائیں: یہی فہرست اسی درخواست نمبر کے ساتھ جاتی ہے، اس لیے دو بار شامل نہیں ہو گی۔'] } }));
      else {
        setDraft(old => ({ ...old, result: { state: 'failed', retry: false, why: [message, ''] } }));
        // A material that got stock, or a delivery registered, meanwhile: read the stock again so the list shows the rows.
        if (code === 'LOT_REFERENCE') deliveries.reload();
        if (code === 'HAS_STOCK' || code === 'LOT_REFERENCE') await onChanged();
      }
    } finally {
      setSending(false);
    }
  }

  // ---- Pieces ------------------------------------------------------------------------------------------------------
  const why = (pair: Pair) => pair[1] ? t(pair[0], pair[1]) : fromServer(pair[0]);
  const stageText = (stage: StockStage) => stage === 'raw' ? t('Raw', 'خام مال') : t('Finished', 'تیار مال');
  const detail = (row: StockRow): ReactNode => {
    const parts: [string, 'ltr' | 'auto'][] = [
      [row.batch ? `${t('Batch', 'بیچ')} ${row.batch}` : '', 'auto'],
      [row.status === 'unknown' ? '' : stageText(row.stage), 'auto'],
      [row.grams ? `${(row.grams / 1000).toLocaleString('en-PK', { maximumFractionDigits: 3 })}\u00a0kg` : '', 'ltr'],
      [row.cartons ? `${row.cartons} ${t('cartons', 'کارٹن')}` : '', 'auto'], [row.cones ? `${row.cones} ${t('cones', 'کونز')}` : '', 'auto'],
      [row.location, 'auto'],
      [row.costPerKgMinor !== null && money.currency ? `${money.currency}\u00a0${moneyText(row.costPerKgMinor)}/kg` : '', 'ltr'],
    ];
    // A weight or a cost never breaks between its number and its unit, and a line never starts with the dot.
    const shown = parts.filter(([text]) => text);
    return shown.length ? shown.map(([text, dir], i) => <span key={i}>{i > 0 && '\u00a0· '}<bdi dir={dir}>{text}</bdi></span>) : null;
  };
  const rowList = (name: string, rows: StockRow[], tone: 'add' | 'skip' | 'problem') => {
    const shown = showAll[name] ? rows : rows.slice(0, SHOW);
    return <>
      <ol className="imp-rows" data-tone={tone}>{shown.map(row => <li key={row.line} className="imp-row">
        <span className="imp-line">{t('Row', 'قطار')} <bdi>{row.line}</bdi></span>
        <strong className="imp-name"><bdi>{row.product?.name || row.material || t('(no material)', '(مٹیریل نہیں)')}</bdi></strong>
        {detail(row) && <span className="imp-detail">{detail(row)}</span>}
        {tone !== 'add' && row.reasons.map((reason, i) => <span key={i} className="imp-reason">{tone === 'problem' ? <TriangleAlert size={16} aria-hidden="true" /> : <CircleSlash size={16} aria-hidden="true" />}{t(reason[0], reason[1])}</span>)}
        {tone === 'add' && row.notes.map((note, i) => <span key={i} className="imp-note">{t(note[0], note[1])}</span>)}
      </li>)}</ol>
      {rows.length > shown.length && <button type="button" className="button imp-more" onClick={() => setShowAll(old => ({ ...old, [name]: true }))}>{t(`Show all ${rows.length}`, `تمام ${count(rows.length)} دکھائیں`)}</button>}
    </>;
  };
  const head = <div className="imp-head">
    <p><span className="imp-kind-chip">{t('Opening stock', 'شروع کا اسٹاک')}</span>{draft.fileName && <bdi className="imp-file">{draft.fileName}</bdi>}</p>
    <button type="button" className="button" onClick={startAgain} disabled={sending}><RotateCcw size={18} aria-hidden="true" />{t('Start again', 'دوبارہ شروع کریں')}</button>
  </div>;
  const rule = t('Opening stock is marked as opening stock in each batch’s history. It is not counted as a delivery, a sale or a write-off. Each material takes opening stock once: later changes are stock adjustments.',
    'شروع کا اسٹاک ہر بیچ کی ہسٹری میں «شروع کا اسٹاک» کے طور پر درج ہوتا ہے۔ اسے آمد، فروخت یا ضائع شدہ مال میں نہیں گنا جاتا۔ ہر مٹیریل کا شروع کا اسٹاک ایک ہی بار آتا ہے: بعد کی تبدیلیاں اسٹاک ایڈجسٹمنٹ سے ہوتی ہیں۔');

  // ---- Saved ---------------------------------------------------------------------------------------------------------
  if (draft.result?.state === 'saved') {
    const done = draft.result;
    return <>
      {head}
      <section className="live-panel imp-step" aria-labelledby="ost-done">
        <h2 id="ost-done">{t('Opening stock added', 'شروع کا اسٹاک شامل ہو گیا')}</h2>
        <div className="imp-tally">
          <span data-tone="add"><CircleCheck size={18} aria-hidden="true" />{done.rows === 1 ? t('1 batch', '1 بیچ') : t(`${done.rows} batches`, `${count(done.rows)} بیچ`)}</span>
          <span>{done.materials === 1 ? t('1 material', '1 مٹیریل') : t(`${done.materials} materials`, `${count(done.materials)} مٹیریل`)}</span>
          <span>{t(`${kg(done.grams)} kg`, `${kg(done.grams)} کلو`)}</span>
        </div>
        <p className="imp-lead">{t(`${kg(done.rawGrams)} kg raw and ${kg(done.finishedGrams)} kg finished are in stock now, ready to use.`, `${kg(done.rawGrams)} کلو خام مال اور ${kg(done.finishedGrams)} کلو تیار مال اب اسٹاک میں ہے اور استعمال کے لیے تیار ہے۔`)}</p>
        <p className="imp-small">{rule}</p>
        <div className="imp-actions">
          <a className="button primary" href="#/inventory">{t('Open stock', 'اسٹاک کھولیں')}</a>
          <button type="button" className="button" onClick={startAgain}>{t('Bring in another list', 'ایک اور فہرست لائیں')}</button>
        </div>
      </section>
    </>;
  }

  // ---- The list ------------------------------------------------------------------------------------------------------
  if (!table) return <>
    {head}
    <section className="live-panel imp-step" aria-labelledby="ost-source">
      <h2 id="ost-source">{t('Your stock list', 'آپ کے اسٹاک کی فہرست')}</h2>
      <p className="imp-lead">{t('One row for each batch in your store: the material, how much, and if you have them the unit, batch, raw or finished, where it is kept and its cost.', 'اسٹور میں ہر بیچ کی ایک قطار: مٹیریل، کتنا ہے، اور اگر ہوں تو اکائی، بیچ، خام یا تیار، کہاں رکھا ہے اور اس کی لاگت۔')}</p>
      <div className="imp-source">
        <div className="imp-way">
          <h3><FileSpreadsheet size={20} aria-hidden="true" />{t('Choose a CSV file', 'CSV فائل منتخب کریں')}</h3>
          <p>{t('In Excel choose File, Save a copy, then "CSV UTF-8". Keep the first row for column names.', 'ایکسل میں \u2066File\u2069، پھر \u2066Save a copy\u2069، پھر "\u2066CSV\u00a0UTF-8\u2069" چنیں۔ پہلی قطار میں کالموں کے نام رہنے دیں۔')}</p>
          <label className="button primary imp-file-button">{t('Choose file', 'فائل منتخب کریں')}<input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values" onChange={event => void chooseFile(event)} className="ui-sr-only" /></label>
        </div>
        <div className="imp-way">
          <h3><ClipboardPaste size={20} aria-hidden="true" />{t('Or paste rows from Excel', 'یا ایکسل سے قطاریں پیسٹ کریں')}</h3>
          <label className="imp-paste">{t('Select the rows in Excel with their heading row, copy, and paste here.', 'ایکسل میں سرخی والی قطار سمیت قطاریں منتخب کریں، کاپی کریں اور یہاں پیسٹ کریں۔')}
            <textarea value={pasted} onChange={event => setPasted(event.target.value)} rows={6} maxLength={MAX_FILE_BYTES} dir="auto" spellCheck={false} /></label>
          <button type="button" className="button" disabled={!pasted.trim()} onClick={() => takeText(pasted, '', true)}>{t('Read these rows', 'یہ قطاریں پڑھیں')}</button>
        </div>
      </div>
      {problem && <p className="live-error" role="alert"><TriangleAlert size={18} aria-hidden="true" />{t(problem[0], problem[1])}</p>}
      <p className="imp-small">{t('Bring in your materials first: each row must name a material already in TexPilot.', 'پہلے اپنے مٹیریل لائیں: ہر قطار میں وہ مٹیریل ہو جو پہلے سے ٹیکس پائلٹ میں ہے۔')}</p>
      <p className="imp-small">{rule}</p>
    </section>
  </>;

  // ---- Preview -----------------------------------------------------------------------------------------------------
  const header = table.rows[0] ?? [];
  const sample = hasHeader ? table.rows[1] ?? [] : header;
  const columns = Math.max(0, ...table.rows.slice(0, 20).map(row => row.length));
  const optionText = (index: number) => {
    const name = hasHeader ? header[index]?.trim() : '';
    const example = (sample[index] ?? '').trim().slice(0, 24);
    return `${column(index)}${name ? `: ${name}` : ''}${example && example !== name ? ` (${example})` : ''}`;
  };
  // "Weight (lbs)": the quantity column's name gives the unit, so the list-wide choice applies only to rows with none.
  const named = hasHeader && (mapping?.quantity ?? -1) >= 0 ? nameUnit(header[mapping!.quantity] ?? '') : null;
  const namedWeight = named && named in UNIT_NAME ? named as WeightUnit : null;
  const unsure = !matched?.sure || STOCK_FIELDS.some(field => field.required && (mapping?.[field.key] ?? -1) < 0);
  const failed = draft.result?.state === 'failed' ? draft.result : null;
  return <>
    {head}
    {!draft.utf8 && <p className="live-error" role="alert"><TriangleAlert size={18} aria-hidden="true" />{t('This file was not saved as "CSV UTF-8", so its Urdu letters are lost and nothing can be added from it. In Excel choose File, Save a copy, then "CSV UTF-8", and choose that file.', 'یہ فائل "\u2066CSV\u00a0UTF-8\u2069" میں محفوظ نہیں تھی، اس لیے اس کے اردو حروف ضائع ہو گئے ہیں اور اس سے کچھ شامل نہیں ہو سکتا۔ ایکسل میں \u2066File\u2069، پھر \u2066Save a copy\u2069، پھر "\u2066CSV\u00a0UTF-8\u2069" چنیں اور وہ فائل منتخب کریں۔')}</p>}
    {table.wide && <p className="live-warning" role="status">{t(`Only the first ${MAX_COLUMNS} columns are read.`, `صرف پہلے ${count(MAX_COLUMNS)} کالم پڑھے جاتے ہیں۔`)}</p>}
    <section className="live-panel imp-step" aria-labelledby="ost-columns">
      <details className="imp-columns" open={unsure || undefined}>
        <summary><h2 id="ost-columns">{t('Columns', 'کالم')}</h2><span>{unsure ? t('Check which column holds what.', 'دیکھیں کس کالم میں کیا ہے۔') : t('Matched by their names. Tap to check.', 'ناموں سے ملا دیے گئے۔ دیکھنے کے لیے دبائیں۔')}</span></summary>
        <label className="imp-check"><input type="checkbox" checked={hasHeader} onChange={event => setDraft(old => ({ ...old, hasHeader: event.target.checked }))} />{t('The first row holds column names', 'پہلی قطار میں کالموں کے نام ہیں')}</label>
        <div className="imp-map">{STOCK_FIELDS.map(field => <div key={field.key} className="live-field">
          <label htmlFor={`ost-f-${field.key}`}>{t(field.en, field.ur)}{field.required ? ` ${t('(needed)', '(ضروری)')}` : ''}</label>
          <select id={`ost-f-${field.key}`} value={mapping?.[field.key] ?? -1} onChange={event => pick(field.key, Number(event.target.value))}>
            <option value={-1}>{t('Not in my list', 'میری فہرست میں نہیں')}</option>
            {Array.from({ length: columns }, (_, index) => <option key={index} value={index}>{optionText(index)}</option>)}
          </select>
        </div>)}</div>
      </details>
      <div className="imp-map">
        {namedWeight ? <div className="live-field">
          <p className="imp-small" role="note">{t(`The quantity column's name says ${UNIT_NAME[namedWeight][0]}, so its numbers are read in ${UNIT_NAME[namedWeight][0]}.`, `مقدار کے کالم کے نام میں ${UNIT_NAME[namedWeight][1]} لکھا ہے، اس لیے اس کے عدد ${UNIT_NAME[namedWeight][1]} میں پڑھے جاتے ہیں۔`)}</p>
        </div> : <div className="live-field">
          <label htmlFor="ost-unit">{(mapping?.unit ?? -1) >= 0 ? t('Unit for rows without one', 'جن قطاروں میں اکائی نہیں ان کی اکائی') : t('Unit of the quantities', 'مقدار کی اکائی')}</label>
          <select id="ost-unit" value={draft.unit} onChange={event => setDraft(old => ({ ...old, unit: event.target.value as WeightUnit }))}>
            {WEIGHT_UNITS.map(unit => <option key={unit} value={unit}>{t(...UNIT_NAME[unit])}</option>)}
          </select>
        </div>}
        <div className="live-field">
          <label htmlFor="ost-stage">{(mapping?.stage ?? -1) >= 0 ? t('Raw or finished, for rows without it', 'جن قطاروں میں نہیں لکھا: خام یا تیار') : t('Is this stock raw or finished?', 'یہ اسٹاک خام ہے یا تیار؟')}</label>
          <select id="ost-stage" value={draft.stage} onChange={event => setDraft(old => ({ ...old, stage: event.target.value as StockStage }))}>
            <option value="raw">{t('Raw material', 'خام مال')}</option>
            <option value="finished">{t('Finished goods', 'تیار مال')}</option>
          </select>
        </div>
      </div>
    </section>
    {tooMany ? <p className="live-error" role="alert"><TriangleAlert size={18} aria-hidden="true" />{t(`This list has more than ${MAX_ROWS} rows. Split it into smaller files, keeping all the rows of a material in the same file.`, `اس فہرست میں ${count(MAX_ROWS)} سے زیادہ قطاریں ہیں۔ اسے چھوٹی فائلوں میں بانٹیں اور ایک مٹیریل کی سب قطاریں ایک ہی فائل میں رکھیں۔`)}</p>
      : money.failed ? <ErrorState reason={t('Could not read the factory’s currency, so the cost column cannot be checked.', 'فیکٹری کی کرنسی نہیں پڑھی جا سکی، اس لیے لاگت کا کالم نہیں دیکھا جا سکتا۔')} onRetry={money.retry} />
      : !preview || !totals ? <LoadingCards label={t('Checking the list…', 'فہرست دیکھی جا رہی ہے…')} cards={2} />
      : <>
        <section className="live-panel imp-step imp-summary" aria-labelledby="ost-summary">
          <h2 id="ost-summary">{t('Check before adding', 'شامل کرنے سے پہلے دیکھیں')}</h2>
          <div className="imp-tally">
            <span data-tone="add"><Check size={18} aria-hidden="true" />{t(`${toAdd.length} to add`, `${count(toAdd.length)} شامل ہوں گے`)}</span>
            <span data-tone="skip"><CircleSlash size={18} aria-hidden="true" />{t(`${skipped.length} skipped`, `${count(skipped.length)} چھوڑ دیے`)}</span>
            <span data-tone={unknown.length ? 'problem' : 'skip'}><HelpCircle size={18} aria-hidden="true" />{t(`${unknown.length} not in TexPilot`, `${count(unknown.length)} ٹیکس پائلٹ میں نہیں`)}</span>
            <span data-tone="problem"><TriangleAlert size={18} aria-hidden="true" />{t(`${problems.length} with problems`, `${count(problems.length)} میں مسئلہ`)}</span>
          </div>
          <p className="imp-lead">{rule}</p>
        </section>
        {problems.length > 0 && <section className="imp-group" aria-labelledby="ost-g-problem"><h3 id="ost-g-problem">{t(`Problems (${problems.length})`, `مسائل (${count(problems.length)})`)}</h3>{rowList('problem', problems, 'problem')}</section>}
        {unknown.length > 0 && <section className="imp-group" aria-labelledby="ost-g-unknown">
          <h3 id="ost-g-unknown">{t(`Materials not in TexPilot (${unknown.length})`, `مٹیریل جو ٹیکس پائلٹ میں نہیں (${count(unknown.length)})`)}</h3>
          <div className="live-panel imp-step">
            <p className="imp-lead">{t('Bring these materials in first, then come back: your stock list is kept. Or leave their rows out now; they cannot take opening stock in this list.', 'پہلے یہ مٹیریل لائیں، پھر واپس آئیں: آپ کی اسٹاک فہرست رکھی رہتی ہے۔ یا ان کی قطاریں ابھی چھوڑ دیں؛ اس فہرست میں ان کا شروع کا اسٹاک نہیں آئے گا۔')}</p>
            <div className="imp-actions"><button type="button" className="button" onClick={onMaterials}>{t('Bring in materials first', 'پہلے مٹیریل لائیں')}</button></div>
            <label className="imp-check"><input type="checkbox" checked={draft.skipUnknown} onChange={event => setDraft(old => ({ ...old, skipUnknown: event.target.checked }))} />{t('Leave these rows out', 'یہ قطاریں چھوڑ دیں')}</label>
          </div>
          {rowList('unknown', unknown, 'skip')}
        </section>}
        {toAdd.length > 0 && <section className="imp-group" aria-labelledby="ost-g-add"><h3 id="ost-g-add">{t(`Will be added (${toAdd.length})`, `شامل ہوں گے (${count(toAdd.length)})`)}</h3>{rowList('add', toAdd, 'add')}</section>}
        {skipped.length > 0 && <section className="imp-group" aria-labelledby="ost-g-skip"><h3 id="ost-g-skip">{t(`Skipped (${skipped.length})`, `چھوڑ دیے جائیں گے (${count(skipped.length)})`)}</h3>{rowList('skip', skipped, 'skip')}</section>}
        <div className="imp-go" aria-busy={sending}>
          {failed && <p className="live-error" role="alert"><TriangleAlert size={18} aria-hidden="true" />{why(failed.why)}</p>}
          <p>{blocked ? t(...blocked) : toAdd.length
            ? t(`You are adding ${toAdd.length} batches of ${totals.materials} materials: ${kg(totals.rawGrams)} kg raw and ${kg(totals.finishedGrams)} kg finished. Your PIN is asked before anything is saved.`, `آپ ${count(totals.materials)} مٹیریل کے ${count(toAdd.length)} بیچ شامل کر رہے ہیں: ${kg(totals.rawGrams)} کلو خام مال اور ${kg(totals.finishedGrams)} کلو تیار مال۔ کچھ محفوظ ہونے سے پہلے آپ کا پن پوچھا جائے گا۔`)
            : t('There is no stock to add from this list.', 'اس فہرست میں شامل کرنے کو کوئی اسٹاک نہیں۔')}</p>
          <button type="button" className="button primary" disabled={!!blocked || !toAdd.length || sending} onClick={() => void send()}>
            {sending ? t('Adding opening stock…', 'شروع کا اسٹاک شامل ہو رہا ہے…') : failed?.retry ? t('Try again', 'دوبارہ کوشش کریں') : toAdd.length === 1 ? t('Add opening stock (1 batch)', 'شروع کا اسٹاک شامل کریں (1 بیچ)') : t(`Add opening stock (${toAdd.length} batches)`, `شروع کا اسٹاک شامل کریں (${count(toAdd.length)} بیچ)`)}
          </button>
        </div>
      </>}
  </>;
}
