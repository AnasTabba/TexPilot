import { Suspense, lazy, useCallback, useContext, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Boxes, Building2, Check, CircleCheck, CircleSlash, ClipboardPaste, Copy, FileSpreadsheet, PackageOpen, RotateCcw, TriangleAlert, UsersRound } from 'lucide-react';
import { InventoryError, inventoryRequest, type Member, type WorkspaceState } from './inventory-client';
import { useKeptDraft, forgetKept, keptStorage, readKept, writeKept, KeptDraftOwner } from './shared/kept-draft';
import { useLanguage } from './shared/i18n';
import { isolateIn } from './shared/bidi';
import { ErrorState, LoadingCards } from './shared/ui';
import { FIELDS, MAX_COLUMNS, MAX_FILE_BYTES, MAX_ROWS, buildPreview, bytesProblem, decodeFile, fileProblem, matchColumns, payloadKey, readTable, sheetText,
  type Category, type ListKind, type Mapping, type Pair, type PreviewRow } from './import-lists-parse';
import './import-lists.css';

/**
 * "Bring in your lists": an admin brings the factory's buyers, suppliers or materials in from its own spreadsheet
 * (Excel's "Save as CSV", or rows copied from Excel and pasted). Nothing is saved until the one "Add N …" press. Then
 * each row goes to the server on its own, with its own request id: buyers and suppliers to POST /api/erp/import/*
 * (server/import-lists.mjs), materials to the existing POST /api/products. The ids are kept with the draft across an
 * idle lock (useKeptDraft), so a row whose answer was lost and is sent again is saved once (SECURITY.md 3.11).
 *
 * The file is data: every cell is cleaned and drawn as text (import-lists-parse.ts).
 *
 * Opening stock is the fourth choice, and works differently (OpeningStock.tsx): the whole list in one request, all or
 * nothing, with the decision PIN. Its code and CSS load only when it is chosen, so none of it is in the first download.
 */
const OpeningStock = lazy(() => import('./OpeningStock'));

const KEY = 'import.lists';
/** Lists of another kind that were part-way when the address asked for a different one, by kind: kept, never dropped. */
const PARKED = 'import.lists.parked';
/** Why the admin added materials, which is otherwise the supervisor's or purchase manager's work (audited with each one). */
const MATERIAL_REASON = 'Brought in from the factory list (Bring in your lists)';

type Outcome = { state: 'added' | 'skipped' | 'failed'; why?: Pair; retry?: boolean };
/** A row as it was when Add was pressed: the result reads these, not the list worked out again afterwards. */
type RunRow = { line: number; name: string; status: PreviewRow['status']; key: string; payload: Record<string, unknown> | null; why: Pair[] };
interface ImportDraft {
  kind: string; text: string; fileName: string; utf8: boolean;
  /** null: columns as matched by their names; set once the admin picks a column. */
  mapping: Mapping | null; hasHeader: boolean | null; defaultCategory: string;
  /** Request id per row payload (payloadKey). */
  ids: Record<string, string>;
  run: RunRow[] | null; outcomes: Record<string, Outcome>;
}
const EMPTY: ImportDraft = { kind: '', text: '', fileName: '', utf8: true, mapping: null, hasHeader: null, defaultCategory: '', ids: {}, run: null, outcomes: {} };
const isKind = (value: string): value is ListKind => value === 'buyers' || value === 'suppliers' || value === 'materials';
/** A list, or opening stock. */
type Choice = ListKind | 'stock';
const isChoice = (value: string): value is Choice => isKind(value) || value === 'stock';
/** A list was read in, or sent: leaving it for another kind must keep it. */
const hasWork = (draft: ImportDraft) => !!draft.text || !!draft.run;
/** The address says which list this screen shows (#/import/stock from Stock); `location.replace` keeps Back working. */
const showInAddress = (choice: Choice | '') => { const want = choice ? `#/import/${choice}` : '#/import'; if (location.hash !== want) location.replace(want); };

const WORDS: Record<ListKind, { one: string; many: string; ur: string; list: Pair; open: string; openLabel: Pair; status: Pair }> = {
  buyers: { one: 'buyer', many: 'buyers', ur: 'خریدار', list: ['Buyers', 'خریدار'], open: '#/buyers/active', openLabel: ['Open buyers', 'خریدار کھولیں'],
    status: ['They are added as approved buyers. The sales manager can suspend any of them later, as with any buyer.', 'یہ منظور شدہ خریداروں کے طور پر شامل ہوں گے۔ سیلز مینیجر بعد میں کسی کو بھی معطل کر سکتا ہے، جیسے کسی بھی خریدار کو۔'] },
  suppliers: { one: 'supplier', many: 'suppliers', ur: 'سپلائر', list: ['Suppliers', 'سپلائرز'], open: '#/procurement/suppliers', openLabel: ['Open suppliers', 'سپلائرز کھولیں'],
    status: ['They are added as approved suppliers, ready for price requests. The purchase manager can suspend any of them later.', 'یہ منظور شدہ سپلائرز کے طور پر شامل ہوں گے اور قیمت کی درخواست لے سکیں گے۔ خریداری مینیجر بعد میں کسی کو بھی معطل کر سکتا ہے۔'] },
  materials: { one: 'material', many: 'materials', ur: 'مٹیریل', list: ['Materials', 'مٹیریل'], open: '#/inventory', openLabel: ['Open stock', 'اسٹاک کھولیں'],
    status: ['Only names and codes come in. What is in your store comes in afterwards, with Opening stock.', 'صرف نام اور کوڈ آتے ہیں۔ آپ کے اسٹور میں جو موجود ہے وہ بعد میں «شروع کا اسٹاک» سے آتا ہے۔'] },
};
const KINDS: { kind: Choice; icon: ReactNode; title: Pair; hint: Pair }[] = [
  { kind: 'buyers', icon: <UsersRound size={24} aria-hidden="true" />, title: ['Buyers', 'خریدار'], hint: ['Who you sell to: name, contact person, phone, city.', 'جنہیں آپ بیچتے ہیں: نام، رابطہ کار، فون، شہر۔'] },
  { kind: 'suppliers', icon: <Building2 size={24} aria-hidden="true" />, title: ['Suppliers', 'سپلائرز'], hint: ['Who you buy yarn from: name, phone, city, yarn category.', 'جن سے آپ دھاگہ خریدتے ہیں: نام، فون، شہر، دھاگے کی قسم۔'] },
  { kind: 'materials', icon: <Boxes size={24} aria-hidden="true" />, title: ['Materials', 'مٹیریل'], hint: ['Each yarn or cloth you keep: name and code.', 'ہر دھاگہ یا کپڑا جو آپ رکھتے ہیں: نام اور کوڈ۔'] },
  { kind: 'stock', icon: <PackageOpen size={24} aria-hidden="true" />, title: ['Opening stock', 'شروع کا اسٹاک'], hint: ['What is in your store today: material, weight, batch. Bring in materials first.', 'آج آپ کے اسٹور میں کیا ہے: مٹیریل، وزن، بیچ۔ پہلے مٹیریل لائیں۔'] },
];
const column = (index: number) => { let name = '', n = index + 1; while (n > 0) { const r = (n - 1) % 26; name = String.fromCharCode(65 + r) + name; n = Math.floor((n - 1) / 26); } return name; };
const SHOW = 60;

/** What the factory already has, to tell rows that already exist; null while loading. */
function useExisting(kind: ListKind | null, state: WorkspaceState, reloadKey: number) {
  const [names, setNames] = useState<string[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const products = state.products;
  useEffect(() => {
    if (!kind) return;
    let live = true;
    setFailed(false);
    if (kind === 'materials') { setNames(products.map(p => p.name)); return; }
    setNames(null);
    const read = kind === 'buyers'
      ? inventoryRequest<{ buyers: { name: string }[] }>('/erp/sales/buyers/summary').then(r => ({ names: r.buyers.map(b => b.name), categories: [] as Category[] }))
      : Promise.all([inventoryRequest<{ suppliers: { name: string }[] }>('/erp/suppliers'), inventoryRequest<{ categories: Category[] }>('/erp/categories')])
        .then(([s, c]) => ({ names: s.suppliers.map(x => x.name), categories: c.categories }));
    read.then(result => { if (live) { setNames(result.names); setCategories(result.categories); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [kind, products, reloadKey, attempt]);
  return { names, categories, failed, retry: () => setAttempt(n => n + 1) };
}

export default function ImportLists({ member, state, tab, onChanged }: { member: Member; state: WorkspaceState; tab: string; onChanged: () => Promise<void> | void }) {
  const { t, language, fromServer } = useLanguage();
  const owner = useContext(KeptDraftOwner);
  const [draft, setDraft] = useKeptDraft<ImportDraft>(KEY, () => ({ ...EMPTY, kind: isChoice(tab) ? tab : '' }));
  const [parked, setParked] = useKeptDraft<Record<string, ImportDraft>>(PARKED, {});
  const kind = isKind(draft.kind) ? draft.kind : null;
  const words = kind ? WORDS[kind] : null;
  const [reloadKey, setReloadKey] = useState(0);
  const existing = useExisting(kind, state, reloadKey);
  const [problem, setProblem] = useState<Pair | null>(null);
  const [pasted, setPasted] = useState('');
  const [running, setRunning] = useState(false);
  const [current, setCurrent] = useState('');
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState<'' | 'done' | 'manual'>('');
  const mounted = useRef(true);
  const outcomes = useRef(draft.outcomes);
  outcomes.current = draft.outcomes;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const count = (n: number) => isolateIn(String(n), language);
  const plural = (n: number) => words ? (n === 1 ? words.one : words.many) : '';

  // ---- The list as read --------------------------------------------------------------------------------------------
  const table = useMemo(() => {
    if (!draft.text) return null;
    const read = readTable(draft.text, MAX_ROWS + 2);
    const wide = read.rows.some(row => row.length > MAX_COLUMNS);
    return { ...read, rows: read.rows.map(row => row.slice(0, MAX_COLUMNS)), wide };
  }, [draft.text]);
  const matched = useMemo(() => table && kind ? matchColumns(table.rows[0] ?? [], kind) : null, [table, kind]);
  const mapping = draft.mapping ?? matched?.mapping ?? null;
  const hasHeader = draft.hasHeader ?? matched?.hasHeader ?? true;
  const dataCount = table ? table.rows.length - (hasHeader ? 1 : 0) : 0;
  const tooMany = !!table && (table.more || dataCount > MAX_ROWS);
  const preview = useMemo(() => !table || !kind || !mapping || !existing.names || tooMany ? null
    : buildPreview(kind, table.rows, mapping, hasHeader, { names: existing.names, skus: state.products.map(p => p.sku), barcodes: state.products.flatMap(p => p.barcode ? [p.barcode] : []),
      categories: existing.categories, defaultCategory: draft.defaultCategory }, table.numbers),
  [table, kind, mapping, hasHeader, existing.names, existing.categories, draft.defaultCategory, state.products, tooMany]);
  const toAdd = preview?.filter(row => row.status === 'add') ?? [];
  const skipped = preview?.filter(row => row.status === 'skip') ?? [];
  const problems = preview?.filter(row => row.status === 'problem') ?? [];

  // ---- Choosing ----------------------------------------------------------------------------------------------------
  const startAgain = () => {
    if (owner) forgetKept(keptStorage(), owner, KEY);
    setDraft({ ...EMPTY }); setProblem(null); setPasted(''); setShowAll({}); setCopied('');
    showInAddress('');
  };
  // Another kind: a list part-way is parked under its kind (not dropped), and a parked list of the new kind comes back.
  const switchTo = (next: Choice) => {
    if (draft.kind === next) return;
    const now = draft, back = parked[next];
    setParked(old => {
      const kept = { ...old };
      delete kept[next];
      if (now.kind && hasWork(now)) kept[now.kind] = now;
      return kept;
    });
    setDraft(back ? { ...back, ids: { ...now.ids, ...back.ids } } : { ...EMPTY, kind: next, ids: now.ids });
    setProblem(null); setPasted(''); setShowAll({}); setCopied('');
  };
  const choose = (next: Choice) => { switchTo(next); showInAddress(next); };
  // The address wins (a link from Stock, Suppliers or Buyers, or Back): it names the list to show. Not while rows are
  // being sent, since each answer is written into the list being sent; the switch waits until the sending stops.
  useEffect(() => { if (isChoice(tab) && !running) switchTo(tab); }, [tab, running]); // eslint-disable-line react-hooks/exhaustive-deps
  const takeText = (text: string, fileName: string, utf8: boolean) => {
    setProblem(null);
    if (!readTable(text, 2).rows.length) { setProblem(['There are no rows in it.', 'اس میں کوئی قطار نہیں۔']); return; }
    setDraft(old => ({ ...old, text, fileName, utf8, mapping: null, hasHeader: null, run: null, outcomes: {} }));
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

  // ---- Sending -----------------------------------------------------------------------------------------------------
  const record = useCallback((key: string, outcome: Outcome) => {
    outcomes.current = { ...outcomes.current, [key]: outcome };
    setDraft(old => ({ ...old, outcomes: { ...old.outcomes, [key]: outcome } }));
  }, [setDraft]);
  async function send(kindNow: ListKind, run: RunRow[], ids: Record<string, string>) {
    setRunning(true);
    let added = 0;
    try {
      for (const row of run) {
        if (!mounted.current) break;
        if (row.status !== 'add' || !row.payload) continue;
        const done = outcomes.current[row.key];
        if (done && done.state !== 'failed') continue;
        if (done && !done.retry) continue;
        setCurrent(row.key);
        try {
          const body = { id: ids[row.key], ...row.payload };
          if (kindNow === 'materials') await inventoryRequest('/products', { ...body, interventionReason: MATERIAL_REASON });
          else await inventoryRequest(`/erp/import/${kindNow}`, body);
          record(row.key, { state: 'added' }); added++;
        } catch (error) {
          const status = error instanceof InventoryError ? error.status : 0, message = error instanceof Error ? error.message : '';
          if (status === 409 && /already in TexPilot/.test(message)) { record(row.key, { state: 'skipped', why: ['Already in TexPilot.', 'ٹیکس پائلٹ میں پہلے سے موجود ہے۔'] }); continue; }
          if (status === 0 || status >= 500) {
            record(row.key, { state: 'failed', retry: true, why: ['No answer from the server. Press Try again: a row that was already saved is not added twice.', 'سرور سے جواب نہیں آیا۔ «دوبارہ کوشش کریں» دبائیں: جو قطار پہلے محفوظ ہو چکی وہ دوبارہ شامل نہیں ہو گی۔'] });
            break;
          }
          record(row.key, { state: 'failed', retry: status === 401 || status === 429, why: [message, ''] });
          if (status === 401 || status === 429) break;
        }
      }
    } finally {
      setRunning(false); setCurrent('');
    }
    if (added) { await onChanged(); setReloadKey(n => n + 1); }
  }
  async function start() {
    // A file that was not UTF-8 lost its Urdu letters: nothing from it is sent (the screen says how to save it again).
    if (!kind || !preview || !toAdd.length || running || !draft.utf8) return;
    const ids = { ...draft.ids };
    const run: RunRow[] = preview.map(row => {
      const key = row.payload ? payloadKey(kind, row.payload) : '';
      if (key && !ids[key]) ids[key] = crypto.randomUUID();
      return { line: row.line, name: row.name, status: row.status, key, payload: row.payload, why: row.reasons };
    });
    outcomes.current = {};
    const next = { ...draft, ids, run, outcomes: {} };
    setDraft(next);
    // Every request id is in the kept draft before the first row goes out (the hook writes it after the render too).
    if (owner) writeKept(keptStorage(), owner, KEY, next, EMPTY);
    await send(kind, run, ids);
  }
  const tryAgain = () => { if (kind && draft.run) void send(kind, draft.run, draft.ids); };

  // ---- Pieces ------------------------------------------------------------------------------------------------------
  const why = (pair: Pair) => pair[1] ? t(pair[0], pair[1]) : fromServer(pair[0]);
  // Each value in its own isolate, so a number or an English name keeps its order inside an Urdu line and the other way round.
  const detail = (row: PreviewRow): ReactNode => {
    const v = row.values;
    const parts: [string, 'ltr' | 'auto'][] = (kind === 'materials' ? [[v.sku && `${t('SKU', 'SKU')} ${v.sku}`, 'auto'], [v.barcode, 'ltr'], [v.productType, 'auto']]
      : [[v.contactName, 'auto'], [v.phone, 'ltr'], [v.email, 'ltr'], [v.city, 'auto'],
        [kind === 'suppliers' && row.payload ? (row.payload.categories as string[]).map(id => { const c = existing.categories.find(x => x.id === id); return c ? t(c.name, c.urdu_name) : id; }).join(language === 'ur' ? '، ' : ', ') : '', 'auto']]) as [string, 'ltr' | 'auto'][];
    const shown = parts.filter(([text]) => text);
    return shown.length ? shown.map(([text, dir], i) => <span key={i}>{i > 0 && '\u00a0· '}<bdi dir={dir}>{text}</bdi></span>) : null;
  };
  const rowList = (group: string, rows: PreviewRow[], tone: 'add' | 'skip' | 'problem') => {
    const shown = showAll[group] ? rows : rows.slice(0, SHOW);
    return <>
      <ol className="imp-rows" data-tone={tone}>{shown.map(row => <li key={row.line} className="imp-row">
        <span className="imp-line">{t('Row', 'قطار')} <bdi>{row.line}</bdi></span>
        <strong className="imp-name"><bdi>{row.name || t('(no name)', '(نام نہیں)')}</bdi></strong>
        {detail(row) && <span className="imp-detail">{detail(row)}</span>}
        {tone !== 'add' && row.reasons.map((reason, i) => <span key={i} className="imp-reason">{tone === 'problem' ? <TriangleAlert size={16} aria-hidden="true" /> : <CircleSlash size={16} aria-hidden="true" />}{t(reason[0], reason[1])}</span>)}
        {tone === 'add' && row.notes.map((note, i) => <span key={i} className="imp-note">{t(note[0], note[1])}</span>)}
      </li>)}</ol>
      {rows.length > shown.length && <button type="button" className="button imp-more" onClick={() => setShowAll(old => ({ ...old, [group]: true }))}>{t(`Show all ${rows.length}`, `تمام ${count(rows.length)} دکھائیں`)}</button>}
    </>;
  };

  // ---- Screens -----------------------------------------------------------------------------------------------------
  if (member.role !== 'admin') return <section className="live-panel imp"><p>{t('Only an admin can bring in lists.', 'فہرستیں صرف ایڈمن لا سکتا ہے۔')}</p></section>;

  // Lists kept from before, of another kind than the one shown: said plainly, each with the way back to it. Opening
  // stock keeps its own draft (OpeningStock.tsx), so it is read from there.
  const stockKept = draft.kind !== 'stock' && !!owner && !!readKept(keptStorage(), owner, 'import.stock', { text: '' }).text;
  const keptKinds = KINDS.filter(item => item.kind !== draft.kind && (item.kind === 'stock' ? stockKept : !!parked[item.kind] && hasWork(parked[item.kind])));
  const keptNote = keptKinds.map(item => <div key={item.kind} className="live-warning imp-kept" role="status">
    <span>{t(`Your ${item.title[0].toLowerCase()} list from before is kept as you left it.`, `آپ کی پہلے والی «${item.title[1]}» کی فہرست ویسے ہی محفوظ ہے جیسے آپ نے چھوڑی تھی۔`)}</span>
    <button type="button" className="button" disabled={running} onClick={() => choose(item.kind)}>{t(`Go back to ${item.title[0].toLowerCase()}`, `«${item.title[1]}» پر واپس جائیں`)}</button>
  </div>);

  const kindPicker = <section className="live-panel imp-step" aria-labelledby="imp-kind">
    <h2 id="imp-kind">{t('What do you want to bring in?', 'آپ کیا لانا چاہتے ہیں؟')}</h2>
    <p className="imp-lead">{t('If you keep buyers, suppliers or materials in Excel, bring them in here instead of typing each one. Nothing is saved until you check the list and press Add.', 'اگر آپ خریدار، سپلائرز یا مٹیریل ایکسل میں رکھتے ہیں تو ہر ایک ٹائپ کرنے کے بجائے یہاں لے آئیں۔ فہرست دیکھ کر «شامل کریں» دبانے تک کچھ محفوظ نہیں ہوتا۔')}</p>
    <div className="imp-kinds">{KINDS.map(item => <button key={item.kind} type="button" className="imp-kind" aria-pressed={draft.kind === item.kind} onClick={() => choose(item.kind)}>
      <span className="imp-kind-icon">{item.icon}</span><span className="imp-kind-copy"><strong>{t(...item.title)}</strong><small>{t(...item.hint)}</small></span>
    </button>)}</div>
  </section>;

  if (draft.kind === 'stock') return <div className="imp">
    {keptNote}
    <Suspense fallback={<LoadingCards label={t('Opening…', 'کھل رہا ہے…')} cards={2} />}>
      <OpeningStock state={state} onChanged={onChanged} onReset={startAgain} onMaterials={() => choose('materials')} />
    </Suspense>
  </div>;
  if (!kind || !words) return <div className="imp">{keptNote}{kindPicker}</div>;

  const head = <><div className="imp-head">
    <p><span className="imp-kind-chip">{t(...words.list)}</span>{draft.fileName && <bdi className="imp-file">{draft.fileName}</bdi>}</p>
    <button type="button" className="button" onClick={startAgain} disabled={running}><RotateCcw size={18} aria-hidden="true" />{t('Start again', 'دوبارہ شروع کریں')}</button>
  </div>{keptNote}</>;

  // Sending, sent, or stopped part-way: the rows as they were when Add was pressed, each with what happened.
  if (draft.run) {
    const run = draft.run, sent = run.filter(row => row.status === 'add');
    const outcome = (row: RunRow) => draft.outcomes[row.key];
    const added = sent.filter(row => outcome(row)?.state === 'added');
    const already = [...run.filter(row => row.status === 'skip'), ...sent.filter(row => outcome(row)?.state === 'skipped')];
    const failed = [...run.filter(row => row.status === 'problem'), ...sent.filter(row => outcome(row)?.state === 'failed')];
    const waiting = sent.filter(row => !outcome(row));
    const retryable = sent.filter(row => !outcome(row) || (outcome(row)?.state === 'failed' && outcome(row)?.retry));
    const finished = !running && !retryable.length;
    const reasonOf = (row: RunRow) => { const o = outcome(row); return o?.why ? why(o.why) : row.why.map(pair => t(pair[0], pair[1])).join(' '); };
    const copyText = sheetText([[t('Row', 'قطار'), t('Name', 'نام'), t('Result', 'نتیجہ'), t('Why', 'وجہ')],
      ...added.map(row => [String(row.line), row.name, t('Added', 'شامل ہوا'), '']),
      ...already.map(row => [String(row.line), row.name, t('Skipped', 'چھوڑ دیا'), reasonOf(row)]),
      ...failed.map(row => [String(row.line), row.name, t('Not added', 'شامل نہیں ہوا'), reasonOf(row)]),
      ...(running ? [] : waiting.map(row => [String(row.line), row.name, t('Not sent yet', 'ابھی نہیں بھیجا'), '']))]);
    const copy = async () => { try { await navigator.clipboard.writeText(copyText); setCopied('done'); } catch { setCopied('manual'); } };
    const doneCount = sent.length - waiting.length;
    const list = (title: string, rows: RunRow[], tone: 'add' | 'skip' | 'problem', id: string) => rows.length > 0 && <section className="imp-group" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      <ol className="imp-rows" data-tone={tone}>{rows.map(row => <li key={row.line} className="imp-row">
        <span className="imp-line">{t('Row', 'قطار')} <bdi>{row.line}</bdi></span>
        <strong className="imp-name"><bdi>{row.name || t('(no name)', '(نام نہیں)')}</bdi></strong>
        {tone !== 'add' && reasonOf(row) && <span className="imp-reason">{tone === 'problem' ? <TriangleAlert size={16} aria-hidden="true" /> : <CircleSlash size={16} aria-hidden="true" />}{reasonOf(row)}</span>}
      </li>)}</ol>
    </section>;
    return <div className="imp">
      {head}
      <section className="live-panel imp-step" aria-labelledby="imp-progress" aria-busy={running}>
        <h2 id="imp-progress">{running ? t(`Adding ${words.many}…`, `${words.ur} شامل ہو رہے ہیں…`) : finished ? t('Done', 'مکمل') : t('Stopped part-way', 'درمیان میں رک گیا')}</h2>
        <div className="imp-progress">
          <span className="imp-count" role="status">{t(`${doneCount} of ${sent.length} sent`, `${count(sent.length)} میں سے ${count(doneCount)} بھیجے گئے`)}</span>
          <span className="imp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={sent.length} aria-valuenow={doneCount} aria-label={t('Rows sent', 'بھیجی گئی قطاریں')}><span style={{ inlineSize: `${sent.length ? (doneCount / sent.length) * 100 : 100}%` }} /></span>
        </div>
        {running && current && <p className="imp-lead">{t('Sending', 'بھیجا جا رہا ہے')} <bdi>{run.find(row => row.key === current)?.name}</bdi></p>}
        <div className="imp-tally">
          <span><CircleCheck size={18} aria-hidden="true" />{t(`${added.length} added`, `${count(added.length)} شامل ہوئے`)}</span>
          <span><CircleSlash size={18} aria-hidden="true" />{t(`${already.length} skipped`, `${count(already.length)} چھوڑ دیے`)}</span>
          <span><TriangleAlert size={18} aria-hidden="true" />{t(`${failed.length} not added`, `${count(failed.length)} شامل نہیں ہوئے`)}</span>
        </div>
        {!running && retryable.length > 0 && <div className="imp-actions">
          <p className="imp-lead">{t('Some rows were not sent, or got no answer. Press Try again: rows already saved are not added twice.', 'کچھ قطاریں نہیں بھیجی گئیں یا ان کا جواب نہیں آیا۔ «دوبارہ کوشش کریں» دبائیں: پہلے سے محفوظ قطاریں دوبارہ شامل نہیں ہوں گی۔')}</p>
          <button type="button" className="button primary" onClick={tryAgain}><RotateCcw size={18} aria-hidden="true" />{t(`Try again (${retryable.length})`, `دوبارہ کوشش کریں (${count(retryable.length)})`)}</button>
        </div>}
        {/* Done: the list it went into is the next step (as on Opening stock); the copy is for the office. */}
        {!running && <div className="imp-actions">
          {finished && <a className="button primary" href={words.open}>{t(...words.openLabel)}</a>}
          {finished && <button type="button" className="button" onClick={startAgain}>{t('Bring in another list', 'ایک اور فہرست لائیں')}</button>}
          <button type="button" className="button" onClick={() => void copy()}><Copy size={18} aria-hidden="true" />{copied === 'done' ? t('Copied', 'کاپی ہو گیا') : t('Copy the result', 'نتیجہ کاپی کریں')}</button>
        </div>}
        {copied === 'manual' && <label className="imp-copy">{t('Copy this text:', 'یہ متن کاپی کریں:')}<textarea readOnly value={copyText} rows={6} onFocus={event => event.currentTarget.select()} /></label>}
      </section>
      {list(t('Added', 'شامل ہوئے'), added, 'add', 'imp-r-added')}
      {list(t('Skipped', 'چھوڑ دیے گئے'), already, 'skip', 'imp-r-skipped')}
      {list(t('Not added', 'شامل نہیں ہوئے'), failed, 'problem', 'imp-r-failed')}
      {!running && list(t('Not sent yet', 'ابھی نہیں بھیجے گئے'), waiting, 'skip', 'imp-r-waiting')}
    </div>;
  }

  if (!table) return <div className="imp">
    {head}
    <section className="live-panel imp-step" aria-labelledby="imp-source">
      <h2 id="imp-source">{t(`Your ${words.many} list`, `آپ کی ${words.ur} کی فہرست`)}</h2>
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
      {kind === 'materials' && <p className="imp-small">{t(words.status[0], words.status[1])}</p>}
      <p className="imp-small">{t(`At most ${MAX_ROWS} rows and 1 MB at a time. Excel workbooks (.xlsx) are not read: save them as CSV first.`, `ایک وقت میں زیادہ سے زیادہ ${count(MAX_ROWS)} قطاریں اور 1 MB۔ ایکسل ورک بک (.xlsx) نہیں پڑھی جاتی: پہلے اسے CSV کے طور پر محفوظ کریں۔`)}</p>
    </section>
  </div>;

  // ---- Preview -----------------------------------------------------------------------------------------------------
  const fields = FIELDS[kind];
  const header = table.rows[0] ?? [];
  const sample = hasHeader ? table.rows[1] ?? [] : header;
  const columns = Math.max(0, ...table.rows.slice(0, 20).map(row => row.length));
  const optionText = (index: number) => {
    const name = hasHeader ? header[index]?.trim() : '';
    const example = (sample[index] ?? '').trim().slice(0, 24);
    return `${column(index)}${name ? `: ${name}` : ''}${example && example !== name ? ` (${example})` : ''}`;
  };
  const pick = (key: string, value: number) => setDraft(old => {
    const next = { ...(old.mapping ?? matched?.mapping ?? {}) } as Mapping;
    // One column feeds one field: picking it here takes it off any other field.
    if (value >= 0) for (const other of Object.keys(next)) if (next[other] === value) next[other] = -1;
    next[key] = value;
    return { ...old, mapping: next };
  });
  const unsure = !matched?.sure || fields.some(field => field.required && (mapping?.[field.key] ?? -1) < 0);
  const needsCategory = kind === 'suppliers' && (mapping?.categories ?? -1) < 0;
  return <div className="imp">
    {head}
    {!draft.utf8 && <p className="live-error" role="alert"><TriangleAlert size={18} aria-hidden="true" />{t('This file was not saved as "CSV UTF-8", so its Urdu letters are lost and nothing can be added from it. In Excel choose File, Save a copy, then "CSV UTF-8", and choose that file.', 'یہ فائل "\u2066CSV\u00a0UTF-8\u2069" میں محفوظ نہیں تھی، اس لیے اس کے اردو حروف ضائع ہو گئے ہیں اور اس سے کچھ شامل نہیں ہو سکتا۔ ایکسل میں \u2066File\u2069، پھر \u2066Save a copy\u2069، پھر "\u2066CSV\u00a0UTF-8\u2069" چنیں اور وہ فائل منتخب کریں۔')}</p>}
    {table.wide && <p className="live-warning" role="status">{t(`Only the first ${MAX_COLUMNS} columns are read.`, `صرف پہلے ${count(MAX_COLUMNS)} کالم پڑھے جاتے ہیں۔`)}</p>}
    <section className="live-panel imp-step" aria-labelledby="imp-columns">
      <details className="imp-columns" open={unsure || undefined}>
        <summary><h2 id="imp-columns">{t('Columns', 'کالم')}</h2><span>{unsure ? t('Check which column holds what.', 'دیکھیں کس کالم میں کیا ہے۔') : t('Matched by their names. Tap to check.', 'ناموں سے ملا دیے گئے۔ دیکھنے کے لیے دبائیں۔')}</span></summary>
        <label className="imp-check"><input type="checkbox" checked={hasHeader} onChange={event => setDraft(old => ({ ...old, hasHeader: event.target.checked }))} />{t('The first row holds column names', 'پہلی قطار میں کالموں کے نام ہیں')}</label>
        <div className="imp-map">{fields.map(field => <div key={field.key} className="live-field">
          <label htmlFor={`imp-f-${field.key}`}>{t(field.en, field.ur)}{field.required ? ` ${t('(needed)', '(ضروری)')}` : ''}</label>
          <select id={`imp-f-${field.key}`} value={mapping?.[field.key] ?? -1} onChange={event => pick(field.key, Number(event.target.value))}>
            <option value={-1}>{t('Not in my list', 'میری فہرست میں نہیں')}</option>
            {Array.from({ length: columns }, (_, index) => <option key={index} value={index}>{optionText(index)}</option>)}
          </select>
        </div>)}</div>
      </details>
      {kind === 'suppliers' && <div className="live-field imp-category">
        <label htmlFor="imp-f-default-category">{needsCategory ? t('Yarn category for every supplier', 'ہر سپلائر کے لیے دھاگے کی قسم') : t('Yarn category for rows without one', 'جن قطاروں میں قسم نہیں ان کے لیے دھاگے کی قسم')}</label>
        <select id="imp-f-default-category" value={draft.defaultCategory} onChange={event => setDraft(old => ({ ...old, defaultCategory: event.target.value }))}>
          <option value="">{t('Choose a category', 'قسم منتخب کریں')}</option>
          {existing.categories.map(category => <option key={category.id} value={category.id}>{t(category.name, category.urdu_name)}</option>)}
        </select>
      </div>}
    </section>
    {tooMany ? <p className="live-error" role="alert"><TriangleAlert size={18} aria-hidden="true" />{t(`This list has more than ${MAX_ROWS} rows. Bring in at most ${MAX_ROWS} at a time: split it into smaller files.`, `اس فہرست میں ${count(MAX_ROWS)} سے زیادہ قطاریں ہیں۔ ایک وقت میں زیادہ سے زیادہ ${count(MAX_ROWS)} لائیں: اسے چھوٹی فائلوں میں بانٹ دیں۔`)}</p>
      : existing.failed ? <ErrorState reason={t(`Could not read the ${words.many} already in TexPilot, so rows that already exist cannot be told apart.`, `ٹیکس پائلٹ میں پہلے سے موجود ${words.ur} نہیں پڑھے جا سکے، اس لیے پہلے سے موجود قطاریں الگ نہیں کی جا سکتیں۔`)} onRetry={existing.retry} />
      : !preview ? <LoadingCards label={t('Checking the list…', 'فہرست دیکھی جا رہی ہے…')} cards={2} />
      : <>
        <section className="live-panel imp-step imp-summary" aria-labelledby="imp-summary">
          <h2 id="imp-summary">{t('Check before adding', 'شامل کرنے سے پہلے دیکھیں')}</h2>
          <div className="imp-tally">
            <span data-tone="add"><Check size={18} aria-hidden="true" />{t(`${toAdd.length} to add`, `${count(toAdd.length)} شامل ہوں گے`)}</span>
            <span data-tone="skip"><CircleSlash size={18} aria-hidden="true" />{t(`${skipped.length} already there`, `${count(skipped.length)} پہلے سے موجود`)}</span>
            <span data-tone="problem"><TriangleAlert size={18} aria-hidden="true" />{t(`${problems.length} with problems`, `${count(problems.length)} میں مسئلہ`)}</span>
          </div>
          <p className="imp-lead">{t(words.status[0], words.status[1])}</p>
          {problems.length > 0 && <p className="imp-lead">{t('Rows with problems are not added. Fix them in Excel and bring the file in again; rows already added are then skipped.', 'جن قطاروں میں مسئلہ ہے وہ شامل نہیں ہوں گی۔ انہیں ایکسل میں ٹھیک کر کے فائل دوبارہ لائیں؛ جو قطاریں شامل ہو چکی ہوں گی وہ چھوڑ دی جائیں گی۔')}</p>}
        </section>
        {toAdd.length > 0 && <section className="imp-group" aria-labelledby="imp-g-add"><h3 id="imp-g-add">{t(`Will be added (${toAdd.length})`, `شامل ہوں گے (${count(toAdd.length)})`)}</h3>{rowList('add', toAdd, 'add')}</section>}
        {skipped.length > 0 && <section className="imp-group" aria-labelledby="imp-g-skip"><h3 id="imp-g-skip">{t(`Already there, skipped (${skipped.length})`, `پہلے سے موجود، چھوڑ دیے جائیں گے (${count(skipped.length)})`)}</h3>{rowList('skip', skipped, 'skip')}</section>}
        {problems.length > 0 && <section className="imp-group" aria-labelledby="imp-g-problem"><h3 id="imp-g-problem">{t(`Problems, not added (${problems.length})`, `مسائل، شامل نہیں ہوں گے (${count(problems.length)})`)}</h3>{rowList('problem', problems, 'problem')}</section>}
        <div className="imp-go">
          <p>{!draft.utf8 ? t('Save the file as "CSV UTF-8" and choose it again to add these rows.', 'ان قطاروں کو شامل کرنے کے لیے فائل "\u2066CSV\u00a0UTF-8\u2069" میں محفوظ کر کے دوبارہ منتخب کریں۔') : toAdd.length ? t(`${toAdd.length} ${plural(toAdd.length)} will be added. Nothing is saved until you press the button.`, `${count(toAdd.length)} ${words.ur} شامل ہوں گے۔ بٹن دبانے تک کچھ محفوظ نہیں ہوتا۔`) : t('There is nothing new to add from this list.', 'اس فہرست میں شامل کرنے کو کچھ نیا نہیں۔')}</p>
          <button type="button" className="button primary" disabled={!toAdd.length || running || !draft.utf8} onClick={() => void start()}>{t(`Add ${toAdd.length} ${plural(toAdd.length)}`, `${count(toAdd.length)} ${words.ur} شامل کریں`)}</button>
        </div>
      </>}
  </div>;
}
