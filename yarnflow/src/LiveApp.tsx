import { useLanguage } from './shared/i18n';
import { dateFormat } from './shared/intl.ts';
import { clearReportingCache } from './AnalyticsKit';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AsyncForm, Field, errorMessage, type FormProblem } from './shared/forms';
import { ArrowRight, FileSpreadsheet, ScanLine, Boxes, CheckCheck, ClipboardList, Factory, Plus, Printer, RefreshCw, ShieldCheck, WifiOff, X, CheckCircle2, TriangleAlert, Bell, Settings, Menu, Truck, Search, ChevronLeft, ChevronRight, ArrowRightLeft, ClipboardCheck, ScanBarcode, LogOut } from 'lucide-react';
import { QualityBadge, movedName, when, yarnName } from './WorkspaceDashboard';
import { isolate, listComma } from './shared/bidi';
import { moveIcon } from './icons';
import { isOpening, keepAmounts } from './opening-move';
import { Dashboard, Notifications, type Inbox, type Notice } from './Notifications';
import { WAKE_GAP_MS, WAKE_WAIT_MS, unseenStockNotice } from './shared/fresh-stock';
import { NoticeToast } from './NoticeToast';
import './Profile?styles';
import AppSettings from './AppSettings';
import { portal } from './PortalCommon';
import { EmptyIso } from './shared/iso/EmptyIso';
import { APP_SETTINGS, CHAT, COMMON, IMPORT_LISTS, NAV, PROFILE, ROUTE_ALIASES, pagesFor, type Section, type StockView } from './roles';
// The screens below load their code when first opened (see lazyScreen further down). Each `?styles` import
// keeps that screen's CSS in the first download, at the place its import always stood, so the override
// layers (warm-*.css, polish.css) still come last and win (vite-screen-styles.ts).
import './Chat?styles';
import './Inspections?styles';
import './IncomingFabricQC?styles';
import { clearQCDrafts } from './qc-client';
import { qcDrafts } from './qc-drafts';
import './InspectArrival?styles';
import type { Arrival } from './InspectArrival';
import ToProduction, { ReverseControl, lastMove, type ProductionJob } from './ToProduction';
import './AdminScreens?styles';
import './SalesScreens?styles';
import './DispatchScreens?styles';
import './SupervisorScreens?styles';
import './Review?styles';
import { ADMIN_SECTIONS, DISPATCH_SECTIONS, SALES_SECTIONS, SUPERVISOR_SECTIONS } from './screen-sections';
import { parseHash } from './routes.ts';
import SignIn, { Avatar, PinConfirmHost } from './shared/SignIn';
import { IdleWarning, useIdleLock } from './shared/IdleLock';
import { forgetAllKept, forgetKept, keepOnly, KeptDrafts, keptStorage, readKept, writeKept, type DraftOwner } from './shared/kept-draft';
import './Team?styles';
import './Procurement?styles';
import './ImportLists?styles';
import { permissionInfo } from './permission-info';
import CommandPalette, { type PaletteItem } from './CommandPalette';
import './BarcodeScanner?styles';
import './scanner/inspection?styles';
import type { ScanResult } from './scanner/inspection';
import { LotRolls } from './lot-rolls';
import { BatchLabel } from './batch-label';
import { usePrintSheet } from './shared/print-sheet';
import { announceIdleLock, announceSignOut, clearPendingSignOut, IDLE_LOCK_KEY, markPendingSignOut, pendingSignOut, postLogout, PENDING_SIGN_OUT_KEY, SIGNED_OUT_KEY } from './shared/session';
import { Cone, materialHue } from './Cone';
import { EmptyState, RowCard, Sheet, StatusTag } from './shared/ui';
import { PARTLY_DISPATCHED_LABEL, inFilter, lotStockStatus, stockLabel, type NextStepKey } from './stock-status';
import { adjustProblems, finishedProblems, inspectionProblems, productProblems } from './stock-validation';
import { dockLabel, phoneBarIds } from './stock-nav';
import { useScrolledFlag } from './shared/scrolled-flag';
import './stock-shell.css';
import { roleLabel, can, gramsFromKg, InventoryError, inventoryRequest as api, stageName, timestamp, weight, type Member, type Permission, type Role, type StockLot, type StockMovement, type StockStage, type WorkspaceState } from './inventory-client';
import { lazyScreen } from './shared/lazy-screen';
import { startEarlyReads } from './shared/session';
import { homeReads, landsOnHome } from './home-reads';
import { screenReads } from './screen-reads';
import { ScreenBoundary } from './shared/render-boundary';
import { usePhoneLayout } from './shared/after-paint';
// Screens other than Home, Stock and a batch load their code the first time they open: a phone on weak
// data then downloads only what the first page needs. The service worker still saves every file for offline.
const Chat = lazyScreen(() => import('./Chat'));
// These screens' first reads start with their code (screen-reads.ts), for the person signed in (`opening`, set as LiveApp draws).
let opening: Member | null = null;
const Inspections = lazyScreen(() => { startEarlyReads(screenReads('inspections', opening, location.hash)); return import('./Inspections'); });
const IncomingFabricQC = lazyScreen(() => import('./IncomingFabricQC'));
const InspectArrival = lazyScreen(() => import('./InspectArrival'));
// Opened straight on Analytics or Security, their code (loaded by AdminScreens when shown) downloads beside AdminScreens' own.
const AdminScreens = lazyScreen(() => { startEarlyReads(screenReads('admin', opening, location.hash)); if (/^#\/analytics/.test(location.hash)) void import('./AdminAnalytics'); else if (/^#\/security/.test(location.hash)) void import('./SecurityView'); return import('./AdminScreens'); });
const SalesScreens = lazyScreen(() => import('./SalesScreens'));
// The dispatch list's own read starts with its code (once, the first time it opens), not after the code has arrived.
const DispatchScreens = lazyScreen(() => { startEarlyReads(['/erp/dispatch']); return import('./DispatchScreens'); });
const SupervisorScreens = lazyScreen(() => import('./SupervisorScreens').then(module => ({ default: module.SupervisorScreens })));
const Review = lazyScreen(() => { startEarlyReads(screenReads('review', opening, location.hash)); return import('./Review'); });
const Team = lazyScreen(() => import('./Team'));
const Procurement = lazyScreen(() => import('./Procurement'));
const ImportLists = lazyScreen(() => import('./ImportLists'));
const BarcodeScanner = lazyScreen(() => import('./BarcodeScanner'));
// Opened from a person's name, and the photo check inside the inspection form: neither is on the first screen.
const Profile = lazyScreen(() => import('./Profile'));
const AttachScan = lazyScreen(() => import('./scanner/inspection').then(module => ({ default: module.AttachScan })));

type FormType = 'product' | 'finished' | 'adjust' | 'inspection';
type Action = { type: FormType; lotId?: string; productId?: string };
type View = StockView;
const aliases = ROUTE_ALIASES;
const sections = [...new Set([...Object.values(NAV).flat(), CHAT, ...COMMON, PROFILE, APP_SETTINGS, IMPORT_LISTS])];
/**
 * Sidebar groups by the job a person comes to do. A section with no group lands under Work.
 * The breadcrumb and the search palette read the same groups, so "Group › Page" always matches the sidebar
 * (audit U5: Procurement, Activity and Reports used to sit under "Stock").
 */
const JOB_GROUPS: { en: string; ur: string; ids: string[] }[] = [
  { en: 'Work', ur: 'کام', ids: ['dashboard', 'approvals', 'reviews', 'lots', 'incoming-qc'] },
  { en: 'Stock', ur: 'اسٹاک', ids: ['inventory', 'dispatches', 'new-dispatch', 'requests', 'report', 'history', 'activity'] },
  { en: 'Buying', ur: 'خریداری', ids: ['procurement', 'claims'] },
  { en: 'Sales', ur: 'سیلز', ids: ['buyers', 'buyer-rfqs', 'invoices', 'dispatch-requests'] },
  { en: 'Records', ur: 'ریکارڈ', ids: ['admin-activity', 'security', 'reports', 'analytics'] },
  { en: 'People', ur: 'لوگ', ids: ['team', 'chat', 'help'] },
];
function jobGroups(items: Section[]) {
  const named = new Set(JOB_GROUPS.flatMap(group => group.ids));
  return JOB_GROUPS.map((group, index) => ({ group, items: items.filter(section => group.ids.includes(section.id) || (index === 0 && !named.has(section.id))) })).filter(({ items }) => items.length);
}
const tabsOf = Object.fromEntries(sections.flatMap(section => section.tabs ? [[section.id, section.tabs.map(tab => tab.id)]] : []));
const routeFromHash = () => {
  const { section } = parseHash(location.hash, tabsOf);
  return aliases[section]?.[0] ?? (sections.some(known => known.id === section) ? section : 'dashboard');
};
const lotFromHash = () => location.hash.startsWith('#/inventory/') ? location.hash.split('/')[2] || '' : '';
// An open "Adjust stock" form has no URL of its own (audit W3). Its typed values already live in the
// localStorage draft below; this per-batch marker reopens the form after a refresh. Cleared on save,
// Cancel, Close and on leaving the batch. The request sent is unchanged.
const OPEN_FORM_KEY = (lotId: string) => `yarnflow.openForm:${lotId}`;
function restoreOpenForm(): Action | null {
  const lotId = lotFromHash();
  if (!lotId) return null;
  try { return sessionStorage.getItem(OPEN_FORM_KEY(lotId)) === 'adjust' ? { type: 'adjust', lotId } : null; } catch { return null; }
}
function rememberOpenForm(action: Action | null, lotId: string) {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) { const key = sessionStorage.key(i); if (key?.startsWith('yarnflow.openForm:') && key !== OPEN_FORM_KEY(action?.lotId || '')) sessionStorage.removeItem(key); }
    if (action?.type === 'adjust' && action.lotId && action.lotId === lotId) sessionStorage.setItem(OPEN_FORM_KEY(action.lotId), 'adjust');
  } catch { /* Without session storage a refresh simply returns to the batch page; the draft values are still kept. */ }
}
// What was open when the idle lock fired, kept for the same person (kept-draft.ts) and reopened after their PIN:
// the stock form (its typed values are in its own localStorage draft), and the arrival inspection or production
// sheet (their fields keep their own drafts). Another person's sign-in deletes it unread.
const LOCKED_SCREEN = 'live.locked-screen';
type LockedScreen = { action: Action | null; arrivalId: string; producing: ProductionJob | null };
const FORM_TYPES: readonly string[] = ['product', 'finished', 'adjust', 'inspection'];
const validAction = (value: unknown): value is Action => !!value && typeof value === 'object' && FORM_TYPES.includes((value as Action).type)
  && ['lotId', 'productId'].every(field => (value as Record<string, unknown>)[field] === undefined || typeof (value as Record<string, unknown>)[field] === 'string');
const validJob = (value: unknown): value is ProductionJob => !!value && typeof value === 'object' && ['lotId', 'batch', 'productName'].every(field => typeof (value as Record<string, unknown>)[field] === 'string')
  && typeof (value as ProductionJob).rawGrams === 'number' && [undefined, 'start', 'finish'].includes((value as ProductionJob).mode);
function saveFile(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function InventoryForm({ action, state, onSaved, onCancel }: { action: Action; state: WorkspaceState; onSaved: (message: string, lotId?: string) => Promise<void>; onCancel: () => void }) {
  const { t } = useLanguage();
  const key = `yf-live-draft:${state.workspace.id}:${state.member.user_id}:${action.type}:${action.lotId || action.productId || ''}`;
  const initial = { id: crypto.randomUUID(), sku: '', name: '', barcode: '', productId: action.productId || state.products[0]?.id || '', batch: '', supplier: '', lotId: action.lotId || state.lots[0]?.id || '', stage: 'raw', toStage: 'wip', kg: '', cartons: '0', cones: '0', note: '', quality: 'approved', labelText: '', change: 'write_off', reason: '', intervention: '' };
  const [draft, setDraft] = useState(() => {
    try { const saved = JSON.parse(localStorage.getItem(key) || 'null'); return saved && typeof saved === 'object' ? { ...initial, ...Object.fromEntries(Object.keys(initial).filter(k => typeof saved[k] === 'string').map(k => [k, saved[k]])) } as typeof initial : initial; }
    catch { return initial; }
  });
  const set = (field: keyof typeof draft, value: string) => setDraft(old => ({ ...old, [field]: value, id: crypto.randomUUID() }));
  const [result, setResult] = useState<ScanResult | null>(null);
  const [scanBusy, setScanBusy] = useState(false);
  const [draftError, setDraftError] = useState(false);
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(draft)); setDraftError(false); } catch { setDraftError(true); } }, [draft, key]);
  const selected = state.lots.find(lot => lot.id === draft.lotId);
  // A lot created by the supervisor or a report decision holds one kind of stock; only raw and finished stock can be adjusted.
  // Stages the batch actually holds; the server decides by balances, so a produced raw batch can also be adjusted in finished stock.
  const heldStages = selected ? (['raw', 'finished'] as StockStage[]).filter(s => (state.balances.find(b => b.lot_id === selected.id && b.stage === s)?.grams ?? 0) > 0) : [];
  const adjustStages: StockStage[] = heldStages.length ? heldStages : ['raw', 'finished'];
  const stage: StockStage = action.type === 'adjust' && !adjustStages.includes(draft.stage as StockStage) ? adjustStages[0] : draft.stage as StockStage;
  const available = state.balances.find(b => b.lot_id === draft.lotId && b.stage === stage);
  const stepIn = state.member.role === 'admin' ? { interventionReason: draft.intervention } : {};
  const titles: Record<FormType, string> = { product: t("Add a material"), finished: t("Add finished goods"), adjust: t("Adjust stock"), inspection: t("Record an inspection", "معائنہ درج کریں") };
  async function submit() {
    let lotId = draft.lotId, pending = false;
    const counted = () => { if (!/^\d+$/.test(draft.cartons) || !/^\d+$/.test(draft.cones)) throw new Error('Cartons and cones must be whole numbers.'); return { cartons: Number(draft.cartons), cones: Number(draft.cones) }; };
    if (action.type === 'product') await api('/products', { id: draft.id, sku: draft.sku, name: draft.name, barcode: draft.barcode, ...stepIn });
    else if (action.type === 'finished') { lotId = (await api<{ lotId: string }>('/erp/stock/finished', { id: draft.id, productId: draft.productId, batch: draft.batch, grams: gramsFromKg(draft.kg), ...counted(), note: draft.note, ...stepIn })).lotId; }
    else if (action.type === 'adjust') {
      const grams = gramsFromKg(draft.kg);
      pending = !!(await api<{ pendingApproval?: boolean }>('/erp/stock/adjustments', { id: draft.id, lotId, stage, kind: draft.change === 'write_off' ? 'write_off' : 'adjustment', deltaGrams: draft.change === 'add' ? grams : -grams, reason: draft.reason, ...stepIn })).pendingApproval;
    }
    else if (action.type === 'inspection') {
      await api('/inspections', { id: draft.id, lotId, labelText: draft.labelText, note: draft.note, result });

    }
    try { localStorage.removeItem(key); } catch { /* Saved inventory is not affected by draft storage. */ }
    // A new material has no batch yet: stay on Stock instead of opening whichever batch the draft defaulted to.
    await onSaved(action.type === 'inspection' ? 'Inspection saved. QC approval is still required.' : pending ? 'Sent to the admin for approval. The stock changes only after they approve.' : 'Saved. Everyone on the team sees it now.', action.type === 'product' ? undefined : lotId);
  }
  const summary: [string, string][] = action.type === 'product'
    ? [[t("Material"), draft.name], [t("SKU"), draft.sku], [t("Barcode"), draft.barcode || t("Not recorded")]]
    : action.type === 'finished' ? [[t("Material"), state.products.find(p => p.id === draft.productId)?.name || ''], [t("Batch / dye lot"), draft.batch], [t("Weight"), `${draft.kg} kg`], [t("Cartons"), draft.cartons], [t("Cones"), draft.cones], [t("Notes"), draft.note || t("None")]]
    : action.type === 'adjust' ? [[t("Batch"), state.lots.find(l => l.id === draft.lotId)?.batch || ''], [t("Stage"), t(stageName[stage])], [t("Change"), `${draft.change === 'add' ? '+' : '−'}${draft.kg} kg`], [t("Reason"), draft.reason]]
    : [[t("Batch"), state.lots.find(l => l.id === draft.lotId)?.batch || ''],
      [t("Care label"), draft.labelText || t("Not recorded")],
      ...(result ? [[t("TexPilot evidence"), t("Scan attached", "اسکین منسلک ہے")]] : []),
      [t("Notes"), draft.note || t("None")]] as [string, string][];
  // Every problem at once, with the server's own rules (stock-validation.ts), before the review step.
  const isAdmin = state.member.role === 'admin';
  const validate = (): readonly FormProblem[] => scanBusy
    ? [['Wait for the scan or cancel it before saving.', 'محفوظ کرنے سے پہلے اسکین مکمل ہونے دیں یا اسے منسوخ کریں۔']]
    : action.type === 'product' ? productProblems({ name: draft.name, sku: draft.sku, barcode: draft.barcode, isAdmin, intervention: draft.intervention })
    : action.type === 'finished' ? finishedProblems({ productId: draft.productId, batch: draft.batch, kg: draft.kg, cartons: draft.cartons, cones: draft.cones, note: draft.note, isAdmin, intervention: draft.intervention })
    : action.type === 'adjust' ? adjustProblems({ lotId: draft.lotId, kg: draft.kg, reason: draft.reason, change: draft.change, stage, availableGrams: available?.grams || 0, isAdmin, intervention: draft.intervention })
    : inspectionProblems({ lotId: draft.lotId, labelText: draft.labelText, note: draft.note });
  // Cancel and Close drop the draft; leaving the page (or an idle lock) keeps it for this person.
  const cancel = () => { try { localStorage.removeItem(key); } catch { /* Nothing kept to drop. */ } onCancel(); };
  return <AsyncForm title={titles[action.type]} detail={t("Review the entry, then save it for the whole team.")} submit={action.type === 'inspection' ? t("Save inspection") : t("Save entry")} onSubmit={submit} onCancel={cancel} validate={validate} review={<dl>{summary.map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>)}</dl>}>
    {draftError && <p className="live-error" role="alert">{t("This browser could not save the draft. Keep this form open until you finish.")}</p>}
    {action.type === 'product' && <><Field>{t("Material name")}<input name="name" value={draft.name} onChange={e => set('name', e.target.value)} minLength={2} maxLength={160} placeholder={t("e.g. Cotton combed 30/1")} required /></Field><Field>{t("SKU")}<input name="sku" value={draft.sku} onChange={e => set('sku', e.target.value)} maxLength={80} autoCapitalize="characters" placeholder="e.g. COT-30" required /></Field><Field>{t("Product barcode (optional)")}<input name="barcode" value={draft.barcode} onChange={e => set('barcode', e.target.value)} maxLength={120} autoCapitalize="off" /></Field><p className="live-muted">{t("All weights use kg, stored as whole grams. Each batch gets its own printable QR label.")}</p></>}
    {action.type === 'finished' && <><Field>{t("Material")}<select name="productId" value={draft.productId} onChange={e => set('productId', e.target.value)} required><option value="" disabled>{t("Choose a material")}</option>{state.products.map(p => <option key={p.id} value={p.id}>{p.name}, {p.sku}</option>)}</select></Field><Field>{t("Batch / dye lot")}<input name="batch" value={draft.batch} onChange={e => set('batch', e.target.value)} maxLength={100} required /></Field><div className="live-fields"><Field>{t("Weight (kg)")}<input name="kg" value={draft.kg} onChange={e => set('kg', e.target.value)} dir="ltr" inputMode="decimal" placeholder="0.000" required /></Field><Field>{t("Cartons")}<input name="cartons" value={draft.cartons} onChange={e => set('cartons', e.target.value)} dir="ltr" inputMode="numeric" pattern="[0-9]+" required /></Field><Field>{t("Cones")}<input name="cones" value={draft.cones} onChange={e => set('cones', e.target.value)} dir="ltr" inputMode="numeric" pattern="[0-9]+" required /></Field></div><p className="live-muted">{t("Raw stock arrives when you accept an inspection report. Finished goods are recorded here.")}</p></>}
    {['adjust', 'inspection'].includes(action.type) && <Field>{t("Batch")}<select name="lotId" value={draft.lotId} onChange={e => set('lotId', e.target.value)} required><option value="" disabled>{t("Choose a batch")}</option>{state.lots.map(l => <option key={l.id} value={l.id}>{l.batch}, {state.products.find(p => p.id === l.product_id)?.name}</option>)}</select></Field>}
    {action.type === 'adjust' && <>{adjustStages.length > 1 && <Field>{t("Stage")}<select value={stage} onChange={e => set('stage', e.target.value)}>{adjustStages.map(s => <option key={s} value={s}>{t(stageName[s])}</option>)}</select></Field>}<Field>{t("Change")}<select value={draft.change} onChange={e => set('change', e.target.value)}><option value="write_off">{t("Write off (remove stock)")}</option><option value="remove">{t("Correction: remove stock")}</option><option value="add">{t("Correction: add stock")}</option></select></Field>
      <div className="live-available">{t("Available:")} <strong>{weight(available?.grams || 0)} kg</strong></div>
      <Field>{t("Weight (kg)")}<input name="kg" value={draft.kg} onChange={e => set('kg', e.target.value)} dir="ltr" inputMode="decimal" placeholder="0.000" required /></Field>
      <Field>{t("Reason")}<textarea name="reason" value={draft.reason} onChange={e => set('reason', e.target.value)} minLength={5} maxLength={1000} rows={3} required placeholder={t("What happened to this stock?")} /></Field>
      <p className="live-muted">{t("Large changes wait for admin approval and take effect only once approved.")}</p></>}
    {action.type === 'inspection' && <><Field>{t("Care-label text (optional)")}<textarea name="labelText" value={draft.labelText} onChange={e => { setResult(null); set('labelText', e.target.value); }} disabled={scanBusy} maxLength={4000} rows={3} placeholder={t("Record what the care label actually states.")} /></Field>{state.member.role !== 'quality_inspector' && can(state.member, 'inspect') && <AttachScan labelText={draft.labelText} result={result} onResult={next => { setResult(next); setDraft(old => ({ ...old, id: crypto.randomUUID() })); }} onBusy={setScanBusy} />}</>}
    {state.member.role === 'admin' && ['product', 'finished', 'adjust'].includes(action.type) && <Field>{t("Why are you stepping in?")}<textarea name="intervention" value={draft.intervention} onChange={e => set('intervention', e.target.value)} minLength={5} maxLength={1000} rows={2} required placeholder={t("The reason an admin does this instead of the usual role")} /></Field>}
    {['finished', 'inspection'].includes(action.type) && <Field>{t("Notes")}<textarea name="note" value={draft.note} onChange={e => set('note', e.target.value)} rows={3} maxLength={1000} minLength={action.type === 'inspection' ? 3 : undefined} required={action.type === 'inspection'} placeholder={t("What should the next operator know?")} /></Field>}
  </AsyncForm>;
}

function LotDetail({ lot, state, onAction, onProduce, onFinish, onDispatch, onChanged }: { lot: StockLot; state: WorkspaceState; onAction: (action: Action) => void; onProduce?: () => void; onFinish?: () => void; onDispatch?: () => void; onChanged: (message: string) => Promise<void> }) {
  const { t, language } = useLanguage();
  const product = state.products.find(p => p.id === lot.product_id);
  const [qr, setQr] = useState(''); const [qrError, setQrError] = useState('');
  const label = usePrintSheet('label');
  type Evidence = Pick<WorkspaceState, 'inspections' | 'qualityEvents' | 'photos'> & { nextOffset: number | null };
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [evidenceError, setEvidenceError] = useState(''); const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [evidenceRetry, setEvidenceRetry] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  // The More actions sheet draws its contents the first time it opens (and keeps them after), not with the page: a cheap
  // phone opens a batch with less to draw, and a closed sheet shows nothing anyway.
  const [moreSeen, setMoreSeen] = useState(false); if (moreOpen && !moreSeen) setMoreSeen(true);
  const merge = <T extends { id: string }>(latest: T[], older: T[]) => [...latest, ...older.filter(item => !latest.some(record => record.id === item.id))];
  useEffect(() => {
    const controller = new AbortController(); let alive = true;
    api<Evidence>(`/lots/${lot.id}/evidence`, undefined, controller.signal).then(page => {
      if (!alive) return;
      setEvidence(previous => previous ? { inspections: merge(page.inspections, previous.inspections), qualityEvents: merge(page.qualityEvents, previous.qualityEvents), photos: merge(page.photos, previous.photos), nextOffset: previous.nextOffset === null ? page.nextOffset : Math.max(page.nextOffset || 0, previous.nextOffset) || null } : page);
      setEvidenceError('');
    }).catch(error => { if (alive) setEvidenceError(errorMessage(error)); });
    return () => { alive = false; controller.abort(); };
  }, [lot.id, state.serverTime, evidenceRetry]);
  async function loadEvidence() {
    if (evidence?.nextOffset == null) return;
    setEvidenceBusy(true);
    try {
      const page = await api<Evidence>(`/lots/${lot.id}/evidence?offset=${evidence.nextOffset}`);
      setEvidence(previous => previous ? { inspections: merge(previous.inspections, page.inspections), qualityEvents: merge(previous.qualityEvents, page.qualityEvents), photos: merge(previous.photos, page.photos), nextOffset: page.nextOffset } : page);
      setEvidenceError('');
    } catch (error) { setEvidenceError(errorMessage(error)); } finally { setEvidenceBusy(false); }
  }
  // The QR (and the QR library) only for the More actions sheet, where the label and its Print button are: opening a
  // batch on a slow phone no longer waits for them.
  useEffect(() => { setQr(''); setQrError(''); }, [lot.id]);
  useEffect(() => { if (!moreOpen) return; let alive = true; import('qrcode').then(({ default: QRCode }) => QRCode.toDataURL(`YF:${lot.id}`, { width: 240, margin: 2, errorCorrectionLevel: 'M' })).then(value => { if (alive) setQr(value); }).catch(() => { if (alive) setQrError(t("Could not generate the QR image. Refresh to try again.")); }); return () => { alive = false; }; }, [lot.id, moreOpen]);
  const lotMoves = state.movements.filter(m => m.lot_id === lot.id);
  const lotBalances = state.balances.filter(b => b.lot_id === lot.id);
  const at = (...stages: StockStage[]) => lotBalances.filter(b => stages.includes(b.stage)).reduce((sum, b) => sum + b.grams, 0);
  // Where this batch is in its life, and the one step that moves it on: one shared derivation (stock-status.ts)
  // for the tag, the Stock filters and this page. Milestones come from the ledger, not only today's balances.
  const stock = lotStockStatus(lot, state.balances, state.movements, !!evidence?.inspections.length);
  // Action rules below keep their original meaning: "dispatched" is any dispatch on record.
  const dispatched = stock.dispatchedEver;
  // Opening stock (server/opening-stock.mjs) was in the store before TexPilot and was never inspected or QC approved here:
  // the page says when it came in and who brought it in, and names no inspection step (review 27 Dec 2026). The batch
  // carries the mark from the server; its movement, when among the latest 100, is the fallback for an older server.
  const openingMove = lotMoves.find(isOpening);
  const opening = lot.opening_at != null ? { at: lot.opening_at, by: lot.opening_by ?? '' } : openingMove ? { at: openingMove.created_at, by: openingMove.actor_name } : null;
  const actions = { inspection: [t("Add inspection"), ClipboardCheck, 'inspect'], adjust: [t("Adjust stock"), ArrowRightLeft, 'waste'] } as const;
  type Step = keyof typeof actions;
  // Inspectors inspect through the Inspections page, so the old inspection note is not offered to them.
  const closed: Partial<Record<Role, Step[]>> = { quality_inspector: ['inspection'] };
  const allowed = (type: Step) => can(state.member, actions[type][2] as Permission) && !closed[state.member.role]?.includes(type);
  // Work in progress not yet finished is the finish step; once some finished stock exists, dispatch stays the next step.
  const toFinish = at('wip') > 0 && at('finished') === 0;
  // Stock arrives, and a batch becomes QC-approved, only when the supervisor decides an inspection report.
  const nextText: Record<NextStepKey, [string, string, Step | null]> = {
    await_delivery: [t("Waiting for the first delivery"), t("Stock appears here when the supervisor accepts an inspection report."), null],
    inspect: [t("Inspect this batch"), t("Record the care label and a physical check. QC approval comes after."), 'inspection'],
    hold: [t("On QC hold"), t("The supervisor approves a batch by accepting its inspection report."), null],
    await_qc: [t("Waiting for QC approval"), t("The supervisor approves a batch by accepting its inspection report."), null],
    to_production: [t("Send to production"), opening ? t('Opening stock, not inspected in TexPilot: it was in the store before. Move it into production next.', 'شروع کا اسٹاک، ٹیکس پائلٹ میں اس کا معائنہ نہیں ہوا: یہ پہلے سے اسٹور میں تھا۔ اگلا قدم اسے پیداوار میں بھیجنا ہے۔') : t("This batch passed QC. Move it into production next."), null],
    finish: [t("Finish production", 'پیداوار مکمل کریں'), t("Record the yarn that came off the machines as finished stock.", 'مشینوں سے نکلا دھاگہ تیار اسٹاک کے طور پر درج کریں۔'), null],
    dispatch: [t("Ready to dispatch", 'ڈسپیچ کے لیے تیار'), t("Dispatch raises a request for this stock; the sales manager approves it before it leaves.", 'ڈسپیچ اس اسٹاک کی درخواست بھیجتا ہے؛ جانے سے پہلے سیلز مینیجر منظوری دیتا ہے۔'), null],
    dispatched: [t("Dispatched"), t("This batch has left the factory. Nothing is waiting on it.", 'یہ بیچ فیکٹری سے جا چکا ہے۔ اس پر کچھ منتظر نہیں۔'), null],
    empty: [t("No stock left", 'کوئی اسٹاک باقی نہیں'), t("Nothing in this batch is waiting for a step.", 'اس بیچ میں کوئی قدم منتظر نہیں۔'), null],
  };
  const next = nextText[stock.next];
  // QC-passed raw stock goes to production next; the button only shows for people who can start production.
  const toProduce = lot.quality === 'approved' && !stock.milestones[3];
  // Finishing is also offered beside the dispatch step when finished stock already exists and work in progress remains.
  const finishMore = !!onFinish && !toFinish && at('wip') > 0;
  const toDispatch = !toFinish && stock.milestones[3] && at('finished') > 0;
  const NextIcon = next[2] ? actions[next[2]][1] : toProduce ? Factory : toFinish ? CheckCircle2 : toDispatch || dispatched ? Truck : ShieldCheck;
  // Once a batch has been dispatched it never goes back into production; leftover stock can only be adjusted.
  const produceMore = !!onProduce && !toProduce && !dispatched;
  // Someone without the permission for the next step still sees it, with who can do it instead of a button.
  const nextAllowed = !!next[2] && allowed(next[2]);
  const permissionName = next[2] ? permissionInfo.find(([id]) => id === actions[next[2]!][2])![1] : '';
  const whoCan = next[2] ? t(`Someone with “${permissionName}” access records this step.`, `یہ کام “${t(permissionName)}” کی اجازت رکھنے والا ممبر درج کرے گا۔`) : '';
  const others = (Object.keys(actions) as Step[]).filter(type => type !== next[2] && allowed(type)
    && !(dispatched && type === 'inspection'));
  const notes = [...(evidence?.inspections || []).map(i => ({ id: i.id, at: i.created_at, kind: 'inspection' as const, i })), ...(evidence?.qualityEvents || []).map(e => ({ id: e.id, at: e.created_at, kind: 'quality' as const, e }))].sort((a, b) => b.at - a.at);
  const status = <StatusTag tone={stock.tone} label={t(...stockLabel(stock, !!opening))} icon={stock.kind === 'dispatched' ? Truck : undefined} />;
  const primaryAction = nextAllowed && next[2] ? { label: actions[next[2]][0], onClick: () => onAction({ type: next[2]!, lotId: lot.id }), icon: (() => { const NextIcon = actions[next[2]!][1]; return <NextIcon aria-hidden="true" />; })() }
    : toProduce && onProduce ? { label: t('To production'), onClick: onProduce, icon: <Factory aria-hidden="true" /> }
    : toFinish && onFinish ? { label: t('Mark finished', 'تیار درج کریں'), onClick: onFinish, icon: <CheckCircle2 aria-hidden="true" /> }
    : toDispatch && onDispatch ? { label: t('Request dispatch', 'ڈسپیچ کی درخواست کریں'), onClick: onDispatch, icon: <Truck aria-hidden="true" /> } : null;
  const raw = at('raw'), wip = at('wip'), finished = at('finished'), total = raw + wip + finished;
  const split: [string, string, number][] = [['raw', t('Raw', 'خام مال'), raw], ['wip', t('In production', 'زیرِ تیاری'), wip], ['finished', t('Finished', 'تیار مال'), finished]];
  const moveRow = (m: StockMovement) => {
    const reversedBy = state.movements.some(x => x.reverses === m.id), isReversal = !!m.reverses;
    const untouched = lotMoves.every(x => x.id === m.id || !!x.reverses);
    // Opening stock is not a finished-batch entry: it is corrected with a stock adjustment (server/opening-stock.mjs).
    const openingStock = isOpening(m);
    const reversible = !isReversal && !reversedBy && (m.action === 'transfer' || (m.action === 'receive' && m.to_stage === 'finished' && untouched && !openingStock));
    const kgOf = weight(m.grams), isBatch = m.action === 'receive';
    const stageUr: Record<string, string> = { raw: 'خام مال', wip: 'زیرِ تیاری', finished: 'تیار مال' };
    const impact = isBatch ? t(`Takes ${kgOf} kg out of Finished stock, batch ${lot.batch}.`, `بیچ ${lot.batch} سے ${kgOf} کلوگرام تیار مال سے نکل جائے گا۔`)
      : t(`Puts ${kgOf} kg back into ${stageName[m.from_stage as StockStage] ?? ''}, batch ${lot.batch}, and takes it out of ${stageName[m.to_stage as StockStage] ?? ''}.`, `بیچ ${lot.batch} کے ${kgOf} کلوگرام واپس ${stageUr[m.from_stage ?? ''] ?? ''} میں جائیں گے اور ${stageUr[m.to_stage ?? ''] ?? ''} سے نکلیں گے۔`);
    // Timeline row (audit U13): what happened, from which stage to which, how much, who, when and why.
    const Icon = moveIcon[m.action] || ArrowRight;
    const from = m.from_stage ? t(stageName[m.from_stage]) : openingStock ? t('Before TexPilot', 'ٹیکس پائلٹ سے پہلے') : m.action === 'receive' ? t('Delivery', 'آمد') : '';
    const to = m.to_stage ? t(stageName[m.to_stage]) : m.action === 'dispatch' ? t('Left the factory', 'فیکٹری سے روانہ') : m.action === 'waste' ? t('Waste') : '';
    return <li key={m.id} className={reversedBy ? 'is-reversed' : undefined}>
      <span className="bp-node"><Icon size={18} aria-hidden="true" /></span>
      <div className="bp-move">
        <strong>{openingStock ? t('Opening stock', 'شروع کا اسٹاک') : t(movedName[m.action] || m.action)}{reversedBy && <StatusTag tone="neutral" label={t('Reversed', 'الٹ دیا گیا')} />}</strong>
        {(from || to) && <span className="bp-stages">{from && <span>{from}</span>}{from && to && <ArrowRight size={14} aria-hidden="true" className="bp-arrow" />}{to && <span>{to}</span>}</span>}
        <span className="bp-who"><bdi>{m.actor_name || t('System', 'سسٹم')}</bdi>{listComma(language)}<time dateTime={new Date(m.created_at).toISOString()}>{when.format(m.created_at, language)}</time>{m.cartons || m.cones ? `${listComma(language)}${m.cartons} ${t('cartons', 'کارٹن')}${listComma(language)}${m.cones} ${t('cones', 'کونز')}` : ''}</span>
        {m.note && <span className="bp-note">{isReversal ? t('Reason', 'وجہ') : t('Note', 'نوٹ')}: <bdi>{openingStock ? keepAmounts(m.note) : m.note}</bdi></span>}
        {reversible && <ReverseControl keepAs={`lot.reverse:${m.id}`} label={t("Reverse", 'واپس کریں')} confirm={isBatch ? t("Reverse batch entry", 'بیچ کا اندراج واپس کریں') : t("Reverse movement", 'یہ اندراج واپس کریں')} impact={impact} isAdmin={state.member.role === 'admin'} adminIntervention run={async ({ id, reason, interventionReason }) => { await api(isBatch ? '/erp/stock/batches/reverse' : '/erp/stock/transfers/reverse', { id, movementId: m.id, reason, ...(interventionReason ? { interventionReason } : {}) }); await onChanged(isBatch ? t("Batch entry reversed. Its finished stock is taken back out.", 'بیچ کا اندراج واپس ہو گیا۔ اس کا تیار اسٹاک واپس نکال لیا گیا۔') : t("Movement reversed. Stock is back where it was.", 'اندراج واپس ہو گیا۔ اسٹاک پہلی جگہ پر واپس ہے۔')); }} />}
      </div>
      <span className="bp-kg" dir="ltr">{kgOf}<small> kg</small></span>
    </li>;
  };
  const shownMoves = 4;
  return <div className="bp-page">
    <section className="bp-hero" aria-label={t('Batch summary', 'بیچ کا خلاصہ')}>
      <header className="bp-hero-top">
        <span className="bp-cone" aria-hidden="true"><Cone hue={materialHue(state.products, lot.product_id)} size={40} /></span>
        <div className="bp-title"><h2>{yarnName(product?.name || t("Material"))}</h2><p>{t('Batch', 'بیچ')} <bdi>{lot.batch}</bdi></p></div>
        {status}
      </header>
      <p className="bp-weight"><span className="yf-sr-only">{t('Weight in stock', 'اسٹاک کا وزن')}</span><span dir="ltr"><strong>{weight(total)}</strong> <span className="bp-unit">kg</span></span></p>
      <div className="bp-split">
        <div className="bp-split-bar" aria-hidden="true">{total > 0 ? split.filter(([, , grams]) => grams > 0).map(([key, , grams]) => <span key={key} data-stage={key} style={{ flexGrow: grams }} />) : <span data-stage="empty" style={{ flexGrow: 1 }} />}</div>
        <dl className="bp-split-legend">{split.map(([key, label, grams]) => <div key={key} data-stage={key}><dt>{label}</dt><dd dir="ltr">{weight(grams)} <small>kg</small></dd></div>)}</dl>
      </div>
      {opening ? <p className="bp-meta"><span>{t('Opening stock, before TexPilot', 'شروع کا اسٹاک، ٹیکس پائلٹ سے پہلے')}</span><span>{t('Brought in by', 'شامل کیا:')} <bdi>{opening.by || t('System', 'سسٹم')}</bdi>{listComma(language)}<time dateTime={new Date(opening.at).toISOString()}>{when.format(opening.at, language)}</time></span></p>
        : <p className="bp-meta"><span>{lot.supplier ? <bdi>{lot.supplier}</bdi> : t('Supplier not recorded', 'سپلائر درج نہیں')}</span><span>{t('Received', 'موصول ہوا')} {when.format(lot.created_at, language)}</span></p>}
      <div className="bp-actions">
        {primaryAction && <button type="button" className="bp-pill is-primary" onClick={primaryAction.onClick}>{primaryAction.label}{primaryAction.icon}</button>}
        <button type="button" className="bp-pill yf-more-button" aria-label={t('More actions', 'مزید کام')} onClick={() => setMoreOpen(true)}><Menu size={18} aria-hidden="true" />{primaryAction ? t('More', 'مزید') : t('More actions', 'مزید کام')}</button>
      </div>
    </section>
    <section className="bp-next" aria-label={t('Next step', 'اگلا مرحلہ')}>
      <span className="bp-next-icon" aria-hidden="true"><NextIcon size={22} /></span>
      <div><h3><span>{t('Next step', 'اگلا مرحلہ')}</span>{next[0]}</h3><p>{nextAllowed || !next[2] ? next[1] : whoCan}</p></div>
    </section>
    {evidence?.photos.length ? <section className="bp-photos" aria-label={t('Inspection photos', 'معائنے کی تصاویر')}>{evidence.photos.map(photo => <figure key={photo.id}><a href={`/api/photos/${photo.id}`} target="_blank" rel="noreferrer"><img src={`/api/photos/${photo.id}`} alt={`${t('Inspection evidence for batch', 'بیچ کے معائنے کا ثبوت')} ${lot.batch}`} width={420} height={320} loading="lazy" /></a><figcaption>{photo.actor_name}, {timestamp(photo.created_at)}</figcaption></figure>)}</section> : null}
    <LotRolls lot={lot} />
    <section className="bp-card bp-history" aria-label={t("Movements in this batch", 'اس بیچ کی نقل و حرکت')}>
      <h3>{t('History', 'ہسٹری')}{lotMoves.length > 0 && <span>{lotMoves.length}</span>}</h3>
      {lotMoves.length ? <ol className="bp-timeline yf-timeline yf-batch-timeline" aria-label={t("Movements in this batch", 'اس بیچ کی نقل و حرکت')}>{lotMoves.slice(0, shownMoves).map(moveRow)}</ol> : <p className="bp-empty">{t("No movements yet.", 'ابھی کوئی نقل و حرکت نہیں۔')}</p>}
      <details className="bp-more">
        <summary>{t("History and details", "تاریخ اور تفصیلات")}</summary>
        {lotMoves.length > shownMoves && <ol className="bp-timeline yf-timeline yf-batch-timeline" aria-label={t('Earlier movements', 'پہلے کی نقل و حرکت')}>{lotMoves.slice(shownMoves).map(moveRow)}</ol>}
        <h4>{t("Inspection notes")}</h4>
        {evidenceError && <p className="live-error" role="alert">{t("Batch history could not be refreshed.")}<button className="live-text-button" onClick={() => setEvidenceRetry(value => value + 1)}>{t("Retry history")}</button></p>}
        {!evidence && !evidenceError && <p role="status" className="bp-empty">{t("Loading this batch’s inspection history…")}</p>}
        {notes.length ? <ol className="bp-timeline yf-timeline">{notes.map(n => n.kind === 'inspection'
          ? <li key={n.id}><span className="bp-node"><ClipboardCheck size={18} aria-hidden="true" /></span><div className="bp-move"><strong>{n.i.source === 'manual' ? t("Manual inspection") : t("TexPilot evidence")}</strong><span className="bp-note">{n.i.note}{n.i.label_text ? `, ${t('Label', 'لیبل')}: ${n.i.label_text}` : ''}</span><span className="bp-who">{n.i.actor_name}, <time>{when.format(n.at, language)}</time></span></div></li>
          : <li key={n.id}><span className="bp-node"><ShieldCheck size={18} aria-hidden="true" /></span><div className="bp-move"><strong><QualityBadge value={n.e.status} /></strong><span className="bp-note">{n.e.note}</span><span className="bp-who">{n.e.actor_name}, <time>{when.format(n.at, language)}</time></span></div></li>)}</ol>
          : evidence && !evidenceError && <p className="bp-empty">{opening ? t('Opening stock was in the store before TexPilot, so it has no inspection here.', 'شروع کا اسٹاک ٹیکس پائلٹ سے پہلے اسٹور میں تھا، اس لیے یہاں اس کا کوئی معائنہ نہیں۔') : t("No inspection notes yet. Record the label and physical checks before approving the batch.")}</p>}
        {evidence?.nextOffset != null && <button className="bp-pill" onClick={() => void loadEvidence()} disabled={evidenceBusy}>{evidenceBusy ? t("Loading…") : t("Load older batch evidence")}</button>}
      </details>
    </section>
    <Sheet open={moreOpen} title={t('More actions', 'مزید کام')} onClose={() => setMoreOpen(false)} className="yf-more-actions-sheet bp-sheet">
      {moreSeen && <div className="yf-more-actions-list">
        {others.map(type => { const [label, Icon] = actions[type]; return <button className="yf-sheet-action" key={type} onClick={() => { setMoreOpen(false); onAction({ type, lotId: lot.id }); }}><Icon size={22} aria-hidden="true" /><span><strong>{label}</strong><small>{t('Record this batch action', 'اس بیچ کا کام درج کریں')}</small></span></button>; })}
        {produceMore && onProduce && <button className="yf-sheet-action" onClick={() => { setMoreOpen(false); onProduce(); }}><Factory size={22} aria-hidden="true" /><span><strong>{t('To production')}</strong><small>{t('Move approved yarn into production', 'منظور شدہ دھاگہ پیداوار میں بھیجیں')}</small></span></button>}
        {finishMore && onFinish && <button className="yf-sheet-action" onClick={() => { setMoreOpen(false); onFinish(); }}><CheckCircle2 size={22} aria-hidden="true" /><span><strong>{t('Mark finished', 'تیار درج کریں')}</strong><small>{t('Record finished yarn', 'تیار دھاگہ درج کریں')}</small></span></button>}
        <div className="yf-sheet-label"><div className="live-print-label"><Cone hue={materialHue(state.products, lot.product_id)} size={30} /><strong>{product?.name}</strong><p>{t('Batch', 'بیچ')} {lot.batch}, {product?.sku}</p>{qr && <img src={qr} alt={`${t('QR code for batch', 'بیچ کا QR کوڈ')} ${lot.batch}`} width={240} height={240} className="live-qr" />}<code>YF:{lot.id}</code></div>{qrError && <p role="alert" className="live-error">{qrError}</p>}<p>{t('Print and attach this label to the batch.', 'یہ لیبل پرنٹ کرکے بیچ پر لگائیں۔')}</p><button className="button" disabled={!qr} onClick={() => void label.print()}><Printer size={20} aria-hidden="true" />{t('Print batch label', 'بیچ کا لیبل پرنٹ کریں')}</button>{qr && label.sheet(<BatchLabel qr={qr} factory={state.workspace.name} material={product?.name ?? ''} batch={lot.batch} sku={product?.sku ?? ''} code={`YF:${lot.id}`} />)}</div>
      </div>}
    </Sheet>
  </div>;
}

export default function LiveApp() {
  const { t, language, fromServer } = useLanguage();
  const [moreOpen, setMoreOpen] = useState(false);
  // The phone's More sheet draws its tiles the first time it opens (and keeps them): until then every page change would
  // draw a closed sheet's twenty-odd tiles again.
  const [menuSeen, setMenuSeen] = useState(false); if (moreOpen && !menuSeen) setMenuSeen(true);
  // The sidebar is for laptops (yarnflow.css hides it at 900px and under, where the bottom bar and More take its place),
  // so a phone does not draw it on every page.
  const phone = usePhoneLayout();
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [error, setError] = useState(''); const [authNeeded, setAuthNeeded] = useState(true);
  // True when the sign-in screen opened because a signed-in session expired, so it can say so.
  const [sessionEnded, setSessionEnded] = useState(false);
  // The name of the person whose screen locked itself after no use; the sign-in opens on their PIN pad.
  const [lockedName, setLockedName] = useState('');
  const [loading, setLoading] = useState(true); const [, setRefreshing] = useState(false);
  const [endingSession, setEndingSession] = useState(false);
  const [route, setRoute] = useState(routeFromHash); const [hash, setHash] = useState(location.hash); const [selectedId, setSelectedId] = useState(lotFromHash);
  const [action, setAction] = useState<Action | null>(restoreOpenForm); const [query, setQuery] = useState('');
  const [view, setView] = useState<View>(() => aliases[location.hash.split('/')[1]]?.[1] ?? 'all');
  const [online, setOnline] = useState(navigator.onLine); const [savedAt, setSavedAt] = useState(0);
  const [notice, setNotice] = useState(''); const [labelScanOpen, setLabelScanOpen] = useState(false);
  const [inspecting, setInspecting] = useState<Arrival | null>(null);
  const [producing, setProducing] = useState<ProductionJob | null>(null);
  const [matches, setMatches] = useState<{ id: string; batch: string; name: string }[]>([]);
  const [allStockRows, setAllStockRows] = useState(false); // see the Stock list's first-screenful effect below
  const [exportBusy, setExportBusy] = useState(false); const [, setIntegration] = useState('');
  const [inbox, setInbox] = useState<Inbox>({ notifications: [], unread: 0 });
  const [chatUnread, setChatUnread] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const topbarRef = useScrolledFlag<HTMLElement>();
  const [toast, setToast] = useState<Notice | null>(null); const inboxSeen = useRef<number | null>(null);
  // Another phone's change catches up here (25 Dec): the ids of the notices already seen (a new one about stock reads the
  // workspace again at once), when the last workspace read started, and the wait that folds focus and visibilitychange
  // (both fire when the app comes back) into one read.
  const seenNotices = useRef<Set<string> | null>(null), lastRead = useRef(0), wakeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const workspaceSnapshot = useRef('');
  const dismissToast = useCallback(() => setToast(null), []);
  const [history, setHistory] = useState<StockMovement[]>([]); const [moreHistory, setMoreHistory] = useState(true);
  const [historyBusy, setHistoryBusy] = useState(false); 
  const requestSequence = useRef(0);
  const sessionLocked = useRef(false);
  const workspaceIdRef = useRef('');
  const logoutRequest = useRef<Promise<void> | null>(null);
  // Draft photos live only in memory; purge them here before a sign-out request can finish, and
  // tell the other tabs so none of them keeps showing the previous actor's status.
  const purgeQCDrafts = useCallback(() => {
    const workspaceId = workspaceIdRef.current;
    return (workspaceId ? clearQCDrafts(workspaceId) : Promise.resolve())
      .catch(() => { /* The local lock and invalidate still purge what this tab can reach. */ })
      .then(() => { qcDrafts().invalidate('signed-out'); });
  }, []);
  const signOut = useCallback((force = false, preserveRoute = false, remote = false) => {
    if (sessionLocked.current && !force) return logoutRequest.current ?? Promise.resolve();
    // Lock before any network work: a pending refresh or a failed logout must never reopen stock.
    sessionLocked.current = true; requestSequence.current++; clearReportingCache();
    setMoreOpen(false); setState(null); setAuthNeeded(true); setLoading(false); setRefreshing(false);
    setError(''); setNotice(''); setAction(null); setHistory([]); setMoreHistory(true);
    setInspecting(null); setProducing(null);
    // Drafts are kept only across an idle lock (preserveRoute, this tab). An explicit sign-out, here or in another tab, drops them all.
    if (!preserveRoute || remote) forgetAllKept(keptStorage());
    setLabelScanOpen(false); setMatches([]); setQuery(''); setPaletteOpen(false); setIntegration(''); setInbox({ notifications: [], unread: 0 }); inboxSeen.current = null; seenNotices.current = null; workspaceSnapshot.current = ''; setToast(null);
    if (!preserveRoute) location.hash = '/dashboard';
    // Remember the sign-out until the server confirms it: an offline request leaves the session
    // valid, and the next start must finish the sign-out instead of restoring the workspace.
    if (remote) return purgeQCDrafts();
    markPendingSignOut();
    if (logoutRequest.current) return logoutRequest.current;
    setEndingSession(true);
    const purge = purgeQCDrafts();
    // Explicit sign-out invalidates the session shared by all tabs.
    const request = purge.then(postLogout).then(response => {
      if (response.ok) clearPendingSignOut();
    }).catch(() => { /* The marker and the local lock survive an offline or interrupted logout. */ }).finally(() => {
      if (logoutRequest.current === request) { logoutRequest.current = null; setEndingSession(false); }
    });
    logoutRequest.current = request;
    return request;
  }, [purgeQCDrafts]);
  // The person chose to sign out: tell the other tabs first, so one that is already locked deletes its drafts too.
  const signOutByHand = () => { announceSignOut(); void signOut(); };
  useEffect(() => { workspaceIdRef.current = state?.workspace.id ?? ''; }, [state?.workspace.id]);
  // Another tab signed out or the workspace changed: drop this tab's status and drafts, never send
  // an old actor's upload. This is a local action, so an offline sign-out still hides the screen.
  useEffect(() => qcDrafts().subscribe(cause => {
    if ((cause === 'other-tab' || cause === 'signed-out') && !sessionLocked.current) void signOut();
  }), [signOut]);
  useEffect(() => {
    const lock = (event: StorageEvent) => {
      if (event.key === PENDING_SIGN_OUT_KEY && event.newValue === '1' && !sessionLocked.current) void signOut(false, true, true);
      // A sign-out by hand in another tab also reaches a tab that is already locked (idle): its drafts go too.
      if (event.key === SIGNED_OUT_KEY && event.newValue) forgetAllKept(keptStorage());
    };
    window.addEventListener('storage', lock);
    return () => window.removeEventListener('storage', lock);
  }, [signOut]);
  const refresh = useCallback(async (quiet = false, withInbox = true) => {
    if (sessionLocked.current) { setLoading(false); setRefreshing(false); return; }
    const sequence = ++requestSequence.current;
    lastRead.current = Date.now();
    if (!quiet) setRefreshing(true);
    if (pendingSignOut()) {
      // The last sign-out never reached the server, so its session may still be valid. Ask the
      // server to drop it before any /workspace request can restore the previous person's data.
      try { if ((await postLogout()).ok) clearPendingSignOut(); } catch { /* Offline: keep the marker and stay on the sign-in screen. */ }
      if (sequence === requestSequence.current) { setLoading(false); setRefreshing(false); }
      return;
    }
    try {
      const result = await api<WorkspaceState>('/workspace');
      if (sequence !== requestSequence.current || sessionLocked.current) return;
      const snapshot = JSON.stringify(result);
      // Start (or confirm) the QC draft session before its screen can render; a changed actor or
      // workspace purges earlier drafts and bumps the generation they were captured under.
      qcDrafts().begin({ actorId: result.member.user_id, workspaceId: result.workspace.id });
      // Shared phones: drafts kept across an idle lock belong to one person. Anyone else's are deleted before any screen reads them.
      keepOnly(keptStorage(), { workspaceId: result.workspace.id, userId: result.member.user_id });
      if (snapshot !== workspaceSnapshot.current) { workspaceSnapshot.current = snapshot; setState(result); }
      setAuthNeeded(false); setSessionEnded(false); setSavedAt(Date.now()); setError('');
      // The inbox rides the same refresh; a failed read keeps the last count rather than blocking the workspace.
      // The first read after signing in marks every notice there as seen; later ones are left to the inbox check below.
      if (withInbox) void portal<Inbox>('/notifications').then(next => {
        if (sequence !== requestSequence.current || sessionLocked.current) return;
        if (!seenNotices.current) seenNotices.current = new Set(next.notifications.map(n => n.id));
        setInbox(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
      }, () => {});
    } catch (error) {
      if (sequence !== requestSequence.current) return;
      if (error instanceof InventoryError && error.status === 401) { sessionLocked.current = true; void purgeQCDrafts(); setState(null); setAuthNeeded(true); setSessionEnded(workspaceSnapshot.current !== ''); }
      setError(errorMessage(error));
    } finally { if (sequence === requestSequence.current) { setLoading(false); setRefreshing(false); } }
  }, [purgeQCDrafts]);
  useEffect(() => { void refresh(); const interval = setInterval(() => { if (!document.hidden) void refresh(true); }, 30000); return () => { clearInterval(interval); requestSequence.current++; }; }, [refresh]);
  // Opening the app: if nobody is signed in, the sign-in screen needs the list of names next. Asking for it now, beside
  // the workspace read, saves a round trip; when someone is signed in it is a few hundred unused bytes.
  useEffect(() => { if (!pendingSignOut()) startEarlyReads(['/auth/people']); }, []);
  // Other people's changes raise notices: poll the inbox lightly, toast when unread rises, and read the workspace again
  // when unread rises or a notice about stock or loads arrives that this phone has not seen, so the new figures show at
  // once instead of at the next 30 s read. Coming back to the app (visibilitychange and focus fire together) is one
  // inbox check and one workspace read, after a short wait; none when the workspace was read in the last 2 s and after
  // the app was left. Skipped while hidden or signed out.
  useEffect(() => {
    const check = (wake = false) => {
      if (document.hidden || sessionLocked.current) return;
      const sequence = requestSequence.current;
      void portal<Inbox>('/notifications').then(next => {
        if (sequence !== requestSequence.current || sessionLocked.current) return;
        const previous = inboxSeen.current; inboxSeen.current = next.unread; setInbox(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
        void portal<{ unread: number }>('/chat/unread').then(chat => setChatUnread(current => current === chat.unread ? current : chat.unread), () => {});
        const rose = previous !== null && next.unread > previous;
        if (rose) setToast(next.notifications.find(n => n.status === 'unread') ?? null);
        if (wake || rose || unseenStockNotice(seenNotices, next)) void refresh(true, false);
      }, () => { if (wake) void refresh(true); /* A failed poll keeps the last inbox; the next tick retries. */ });
    };
    const interval = setInterval(check, 20000);
    // When the app last went to the background (or lost focus): a read since then, under 2 s ago, needs no second one.
    let leftAt = 0;
    const leave = () => { leftAt = Date.now(); };
    const wake = () => {
      if (document.hidden) { leave(); return; }
      clearTimeout(wakeTimer.current);
      wakeTimer.current = setTimeout(() => { if (lastRead.current < leftAt || Date.now() - lastRead.current >= WAKE_GAP_MS) check(true); }, WAKE_WAIT_MS);
    };
    window.addEventListener('focus', wake); window.addEventListener('blur', leave); document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(interval); clearTimeout(wakeTimer.current); window.removeEventListener('focus', wake); window.removeEventListener('blur', leave); document.removeEventListener('visibilitychange', wake); };
  }, [refresh]);
  // The chat badge shows as soon as someone signs in, not only after the first 20 s poll.
  const signedInId = state?.member.user_id;
  useEffect(() => { if (signedInId) void portal<{ unread: number }>('/chat/unread').then(chat => setChatUnread(current => current === chat.unread ? current : chat.unread), () => {}); }, [signedInId]);
  // Shared phones: after IDLE_LOCK_MINUTES with no touch, key or scroll, sign out and ask for the PIN
  // again. Kept for the same person (same user id, same workspace) when they sign back in: the page (route), the
  // form or sheet that was open (LOCKED_SCREEN) and what was typed in it (useKeptDraft, in this tab's
  // sessionStorage; the stock form's own localStorage draft). Never a PIN. Another person's sign-in deletes all of it
  // unread (keepOnly in refresh), an explicit sign-out deletes it, and a form's save or Cancel deletes its draft.
  // Lost: photos chosen in a form (QC draft photos are purged at every sign-out) and a fabric scan result.
  const signedInName = state && !authNeeded ? state.member.name : '';
  const draftOwner = useMemo<DraftOwner | null>(() => state && !authNeeded ? { workspaceId: state.workspace.id, userId: state.member.user_id } : null, [state?.workspace.id, state?.member.user_id, authNeeded]); // eslint-disable-line react-hooks/exhaustive-deps
  const lockIdle = useCallback(() => {
    if (draftOwner && (action || inspecting || producing)) writeKept<LockedScreen | null>(keptStorage(), draftOwner, LOCKED_SCREEN, { action, arrivalId: inspecting?.id ?? '', producing }, null);
    setLockedName(signedInName); setSessionEnded(false); announceIdleLock(); void signOut(false, true);
  }, [signedInName, signOut, draftOwner, action, inspecting, producing]);
  // An idle lock in another tab ended the shared session (and marks a pending sign-out, which reads as a sign-out
  // elsewhere): lock this tab as an idle lock first, so its open form is kept for the same person too.
  useEffect(() => {
    const other = (event: StorageEvent) => { if (event.key === IDLE_LOCK_KEY && event.newValue && signedInName && !sessionLocked.current) lockIdle(); };
    window.addEventListener('storage', other);
    return () => window.removeEventListener('storage', other);
  }, [lockIdle, signedInName]);
  // The same person is back after an idle lock: reopen what they had open. Done once; the entry is then deleted.
  useEffect(() => {
    if (!draftOwner || !state) return;
    const storage = keptStorage();
    const kept = readKept<LockedScreen | null>(storage, draftOwner, LOCKED_SCREEN, null);
    if (!kept) return;
    forgetKept(storage, draftOwner, LOCKED_SCREEN);
    if (validAction(kept.action)) setAction(kept.action);
    const arrival = kept.arrivalId ? state.qcArrivals?.find(candidate => candidate.id === kept.arrivalId) : undefined;
    if (arrival) setInspecting(arrival);
    // The production sheet reopens only while it could still be opened, with the stock as it is now (someone may have moved it meanwhile).
    const job = validJob(kept.producing) ? kept.producing : null, lot = job && state.lots.find(candidate => candidate.id === job.lotId);
    // A send whose answer was lost before the lock may have reached the server: its movement carries the kept request id.
    // Then say it was done, instead of reopening the sheet (or saying nothing because the stock has moved on).
    const sentKey = job ? `production.${job.mode ?? 'start'}:${job.lotId}` : '';
    const sentId = job ? readKept<string>(storage, draftOwner, `${sentKey}/requestId`, '') : '';
    const sent = sentId ? state.movements.find(move => move.id === sentId) : undefined;
    if (job && sent) {
      for (const part of ['kg', 'note', 'reason', 'choice', 'requestId']) forgetKept(storage, draftOwner, `${sentKey}/${part}`);
      setNotice(job.mode === 'finish'
        ? t(`Recorded before the lock. ${weight(sent.grams)} kg of batch ${job.batch} is finished stock.`, `لاک سے پہلے درج ہو گیا تھا۔ بیچ ${isolate(job.batch)} کا ${isolate(`${weight(sent.grams)} kg`)} تیار اسٹاک ہے۔`)
        : t(`Sent before the lock. ${weight(sent.grams)} kg of batch ${job.batch} is in production.`, `لاک سے پہلے بھیج دیا گیا تھا۔ بیچ ${isolate(job.batch)} کا ${isolate(`${weight(sent.grams)} kg`)} پیداوار میں ہے۔`));
    } else if (job && lot && lot.quality === 'approved' && (state.member.role === 'supervisor' || state.member.role === 'admin')) {
      const grams = state.balances.filter(b => b.lot_id === lot.id && b.stage === (job.mode === 'finish' ? 'wip' : 'raw')).reduce((sum, b) => sum + b.grams, 0);
      const started = job.mode !== 'finish' && state.balances.some(b => b.lot_id === lot.id && b.stage !== 'raw' && b.grams > 0);
      if (grams > 0 && !started) setProducing({ ...job, batch: lot.batch, rawGrams: grams, last: job.last && typeof job.last.grams === 'number' && typeof job.last.at === 'number' ? { grams: job.last.grams, at: job.last.at, sameBatch: !!job.last.sameBatch } : null });
    }
  }, [draftOwner]); // eslint-disable-line react-hooks/exhaustive-deps
  const idleSeconds = useIdleLock(signedInName !== '', lockIdle);
  useEffect(() => { const update = () => { setMoreOpen(false); setAllStockRows(false); const alias = aliases[location.hash.split('/')[1]]; if (alias) setView(alias[1]); setRoute(routeFromHash()); setHash(location.hash); setSelectedId(lotFromHash()); setAction(null); setLabelScanOpen(false); }; window.addEventListener('hashchange', update); return () => window.removeEventListener('hashchange', update); }, []);
  useEffect(() => { const network = () => { setOnline(navigator.onLine); void refresh(true); }; window.addEventListener('online', network); window.addEventListener('offline', network); return () => { window.removeEventListener('online', network); window.removeEventListener('offline', network); }; }, [refresh]);
  // Whether the page is already at its top, kept from scroll events: scrolling to the top when it is already there still
  // makes the browser lay the whole new page out at once, in the middle of drawing it (about 30 ms on a cheap phone).
  const atTop = useRef<boolean | null>(null);
  if (atTop.current === null) atTop.current = window.scrollY <= 0; // read once (useRef's argument would read it every render)
  useEffect(() => { const seen = () => { atTop.current = window.scrollY <= 0; }; window.addEventListener('scroll', seen, { passive: true }); return () => window.removeEventListener('scroll', seen); }, []);
  const toTop = () => { if (!atTop.current) { window.scrollTo({ top: 0, behavior: 'instant' }); atTop.current = true; } };
  // A form or reversal opens at its top, not wherever the page was scrolled to when it was asked for.
  useLayoutEffect(() => { if (action) toTop(); }, [action]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { rememberOpenForm(action, selectedId); }, [action, selectedId]);
  // Audit U6: a new page starts at its top. Only a change of section or of the open batch counts; a tab or a
  // record opened inside the same section keeps the scroll, because those sit beside or under the list the
  // person was reading (split views) and jumping away would lose their place. In-app links already scroll in navigate().
  const pageKey = `${route}:${selectedId}`; const lastPageKey = useRef(pageKey);
  useLayoutEffect(() => { if (lastPageKey.current !== pageKey) { lastPageKey.current = pageKey; toTop(); } }, [pageKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Stock draws its first screenful of batch rows at once and the rest two frames later, so tapping Stock shows a
  // usable list sooner on a cheap phone when a mill has a hundred or more batches. Every row is there a moment later.
  // Each page change starts it over (navigate and the hash listener), in the same render as the change itself.
  const stockListShown = route === 'inventory' && !selectedId && !action;
  useEffect(() => {
    if (!stockListShown || allStockRows) return;
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setAllStockRows(true)); });
    return () => cancelAnimationFrame(frame);
  }, [stockListShown, allStockRows]);
  // The page a batch was opened from (Home, Stock, or wherever a link or search led), so the phone's Back returns there.
  // The hash is kept too, so a filtered Stock list (Needs QC) comes back filtered.
  const openedFrom = useRef({ route: 'inventory', hash: '#/inventory' });
  useEffect(() => { if (!selectedId) openedFrom.current = { route, hash: location.hash || '#/dashboard' }; }, [route, selectedId, hash]);
  // A batch this phone has not heard of yet (a notice tapped before the 30 s refresh: "QC passed" for a batch made a
  // moment ago) is read again once, instead of showing an empty Stock list. 25 Dec factory journey.
  const askedFor = useRef(new Set<string>());
  useEffect(() => {
    if (route !== 'inventory' || !selectedId || !state || state.lots.some(lot => lot.id === selectedId) || askedFor.current.has(selectedId)) return;
    askedFor.current.add(selectedId); void refresh(true);
  }, [route, selectedId, state, refresh]);
  // On a short laptop screen the sidebar scrolls; the current page's item is scrolled into its view (Security, Team and
  // Analytics sat below the fold at 1366 x 768, so nothing in the sidebar showed where you were). Only the sidebar moves.
  useEffect(() => {
    const nav = document.querySelector<HTMLElement>('.live-sidebar nav');
    const item = nav?.querySelector<HTMLElement>('button.active');
    if (!nav || !item) return;
    const top = item.offsetTop, bottom = top + item.offsetHeight;
    if (top < nav.scrollTop) nav.scrollTop = Math.max(0, top - 48);
    else if (bottom > nav.scrollTop + nav.clientHeight) nav.scrollTop = bottom - nav.clientHeight + 48;
  }, [route, state === null]);
  // The white pill in both navs glides to the current tab (yarnflow.css reads --glide-*); segmented controls glide the same way.
  useLayoutEffect(() => {
    const selector = '.live-sidebar nav, .live-bottom-nav, .live-segments';
    const known = new Map<HTMLElement, string>();
    const pending = new Set<HTMLElement>();
    let frame = 0;
    const watch = new ResizeObserver(entries => entries.forEach(entry => place(entry.target as HTMLElement)));
    const flush = () => {
      frame = 0;
      pending.forEach(nav => {
        if (!nav.isConnected) return;
        const tab = nav.querySelector<HTMLElement>('.active, button[aria-pressed="true"]');
        if (tab) {
          nav.style.setProperty('--glide-w', `${tab.offsetWidth}px`); nav.style.setProperty('--glide-h', `${tab.offsetHeight}px`);
          nav.style.setProperty('--glide-x', `${tab.offsetLeft}px`); nav.style.setProperty('--glide-y', `${tab.offsetTop}px`);
        } else nav.style.setProperty('--glide-w', '0px'); // The phone Scan button is not a tab: no pill behind it.
        nav.dataset.glide = 'on';
      });
      pending.clear();
    };
    const place = (nav: HTMLElement) => {
      const tab = nav.querySelector<HTMLElement>('.active, button[aria-pressed="true"]');
      const signature = tab ? `${nav.childElementCount}:${tab.offsetWidth}:${tab.offsetHeight}:${tab.offsetLeft}:${tab.offsetTop}` : `${nav.childElementCount}:none`;
      if (known.get(nav) === signature && nav.dataset.glide === 'on') return;
      known.set(nav, signature);
      pending.add(nav);
      if (!frame) frame = requestAnimationFrame(flush);
    };
    const discover = () => {
      const current = new Set(document.querySelectorAll<HTMLElement>(selector));
      known.forEach((_signature, nav) => { if (!current.has(nav)) { known.delete(nav); pending.delete(nav); watch.unobserve(nav); } });
      current.forEach(nav => { if (!known.has(nav)) watch.observe(nav); place(nav); });
    };
    const flips = new MutationObserver(records => {
      for (const record of records) {
        const target = record.target instanceof Element ? record.target : record.target.parentElement;
        const nav = target?.closest<HTMLElement>(selector);
        if (nav) { place(nav); continue; }
        if (record.type === 'attributes') continue;
        const containsNav = (node: Node) => node instanceof Element && (node.matches(selector) || !!node.querySelector(selector));
        if ([...record.addedNodes, ...record.removedNodes].some(containsNav)) discover();
      }
    });
    flips.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-pressed', 'class'] });
    discover();
    return () => { watch.disconnect(); flips.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, []);
  function navigate(to: string, lotId = '') { setMoreOpen(false); setAllStockRows(false); const alias = aliases[to]; if (alias) { to = alias[0]; setView(alias[1]); } else if (to === 'inventory' && !lotId) setView('all'); location.hash = '/' + to + (lotId ? '/' + lotId : ''); setRoute(to); setSelectedId(lotId); setLabelScanOpen(false); setAction(null); setMatches([]); setQuery(''); setNotice(''); toTop(); }
  async function saved(message: string, lotId?: string) { setAction(null); if (lotId) navigate('inventory', lotId); setNotice(message); await refresh(); }
  if (loading || endingSession) return <main className="live-loading" aria-busy="true"><Cone hue="var(--brand)" size={48} /><h1>{endingSession ? t('Signing out…', 'سائن آؤٹ ہو رہا ہے…') : t("Opening stock…")}</h1><p>{endingSession ? t('Your PIN is needed to open the workspace again.', 'ورک اسپیس دوبارہ کھولنے کے لیے پن درج کرنا ہوگا۔') : t("Loading stock records.")}</p></main>;
  if (!state && authNeeded) return <SignIn sessionEnded={sessionEnded} lockedName={lockedName} onSignedIn={async who => {
    await logoutRequest.current;
    // Home's own reads start now, beside the workspace read below, instead of after it (one round trip less).
    if (who?.role && landsOnHome(location.hash) && !document.hidden) startEarlyReads(homeReads(who.role));
    setLockedName('');
    if (document.hidden) { await signOut(true); return; }
    // The login just issued a fresh server session, so the pending sign-out no longer applies.
    clearPendingSignOut();
    sessionLocked.current = false; await refresh();
  }} />;
  if (!state) return <main className="live-welcome"><Cone hue="var(--brand)" size={48} /><h1>{t("Stock is unavailable")}</h1><p role="alert">{fromServer(error)}</p><button className="button primary" onClick={() => void refresh()}><RefreshCw size={18} />{t("Try connection again")}</button><p>{t("The shared records are safe on the server.")}</p></main>;
  const workspace = state;
  const me = workspace.member;
  opening = me;
  // The draft store's generation is the session boundary the QC screen checks; refresh() begins
  // it for the signed-in actor/workspace before this render.
  const qcSessionGeneration = qcDrafts().generation;
  const stockSection = sections.find(section => section.id === 'inventory')!;
  // Profile and app settings are reachable by route and from the name and the gear, but not listed in the sidebar.
  const pages = pagesFor(me.role);
  // "Bring in your lists" opens from Home's setup card and the lists, and from search; it is not a sidebar page.
  const shown = pages.filter(section => section !== PROFILE && section !== APP_SETTINGS && section !== IMPORT_LISTS);
  const page = pages.some(section => section.id === route) ? route : 'dashboard';
  const { tab: routeTab, id: routeId } = parseHash(hash, tabsOf);
  // Role screens navigate with paths like "buyers/pending" or "approvals/<id>".
  const go = (path: string, id = '') => { location.hash = '/' + path + (id ? '/' + id : ''); };
  const role = me.role, isAdmin = role === 'admin';
  // Factory-default approval limits live under Team, next to each supervisor's own limits; invoice settings moved to Buyers > Settings.
  const adminSection = page === 'team' ? 'thresholds' : page;
  const reloadInbox = async () => { setInbox(await portal<Inbox>('/notifications')); };
  const selected = workspace.lots.find(l => l.id === selectedId);
  const productName = (lotId: string) => workspace.products.find(p => p.id === workspace.lots.find(l => l.id === lotId)?.product_id)?.name || t("Material");
  const batchName = (lotId: string) => workspace.lots.find(l => l.id === lotId)?.batch || lotId;
  // Filters, counts and tags all read one display status (stock-status.ts): a batch dispatched down to 0 kg
  // leaves Needs QC / In production / To dispatch and stays under All. lot.quality itself is not changed.
  // Balances and movements grouped by batch once per render, and each batch's status worked out once: the Stock list,
  // its filter counts and its tags used to rescan every balance and movement for every batch several times over, which
  // made opening Stock slow on a phone once a mill has a hundred batches. Same inputs, same answers (stock-status.ts).
  const byLot = <T extends { lot_id: string }>(rows: readonly T[]) => { const map = new Map<string, T[]>(); for (const row of rows) { const list = map.get(row.lot_id); if (list) list.push(row); else map.set(row.lot_id, [row]); } return map; };
  const balancesByLot = byLot(workspace.balances), movementsByLot = byLot(workspace.movements);
  const statuses = new Map<string, ReturnType<typeof lotStockStatus>>();
  const statusOf = (lot: StockLot) => { let status = statuses.get(lot.id); if (!status) { status = lotStockStatus(lot, balancesByLot.get(lot.id) ?? [], movementsByLot.get(lot.id) ?? []); statuses.set(lot.id, status); } return status; };
  const inView = (lot: StockLot, v: View) => inFilter(statusOf(lot), v);
  const filtered = workspace.lots.filter(lot => [lot.batch, lot.supplier, productName(lot.id), workspace.products.find(p => p.id === lot.product_id)?.sku].join(' ').toLowerCase().includes(query.toLowerCase()) && inView(lot, view));
  const views: [View, string][] = [['all', t("All")], ['quality', t("Needs QC")], ['production', t("In production")], ['dispatch', t("To dispatch")]];
  const totalFor = (v: View) => workspace.lots.filter(l => inView(l, v)).length + ((v === 'all' || v === 'quality') ? workspace.qcArrivals?.length ?? 0 : 0);
  const lotGrams = (lotId: string) => (balancesByLot.get(lotId) ?? []).reduce((sum, b) => sum + b.grams, 0);
  const rawOf = (lotId: string) => workspace.balances.filter(b => b.lot_id === lotId && b.stage === 'raw').reduce((sum, b) => sum + b.grams, 0);
  // Supervisors and admins send approved raw stock to production; the action appears only where it can be done.
  // Only QC-passed raw stock that has not started production yet; a batch with any WIP or later stock is already in production.
  const started = (lotId: string) => workspace.balances.some(b => b.lot_id === lotId && b.stage !== 'raw' && b.grams > 0);
  const canProduce = (lot: StockLot) => (me.role === 'supervisor' || me.role === 'admin') && lot.quality === 'approved' && rawOf(lot.id) > 0 && !started(lot.id);
  // "Same as last time" comes from the movements the app already holds: this batch first, else the same material.
  const lastOf = (lot: StockLot, mode: 'start' | 'finish') => lastMove(workspace.movements, lot.id, id => workspace.lots.find(other => other.id === id)?.product_id === lot.product_id, mode);
  const openProduction = (lot: StockLot) => setProducing({ lotId: lot.id, batch: lot.batch, productName: productName(lot.id), rawGrams: rawOf(lot.id), last: lastOf(lot, 'start') });
  // Finishing moves work-in-progress stock to finished stock; same permission as starting production, keyed on WIP instead of raw.
  const wipOf = (lotId: string) => workspace.balances.filter(b => b.lot_id === lotId && b.stage === 'wip').reduce((sum, b) => sum + b.grams, 0);
  const canFinish = (lot: StockLot) => (me.role === 'supervisor' || me.role === 'admin') && lot.quality === 'approved' && wipOf(lot.id) > 0;
  const openFinish = (lot: StockLot) => setProducing({ lotId: lot.id, batch: lot.batch, productName: productName(lot.id), rawGrams: wipOf(lot.id), mode: 'finish', last: lastOf(lot, 'finish') });
  // One list: each material with its batches under it (a material is what you buy; a batch is one delivery of it).
  function stockList() {
    const q = query.toLowerCase();
    const canAddMaterial = ['admin', 'supervisor', 'purchase_manager'].includes(me.role);
    const canInspect = me.role === 'quality_inspector' || me.role === 'admin';
    const arrivals = view === 'all' || view === 'quality' ? (workspace.qcArrivals ?? []).filter(a => [a.reference, a.supplier_name].join(' ').toLowerCase().includes(q)) : [];
    const groups = workspace.products.map(p => ({ p, lots: filtered.filter(l => l.product_id === p.id), waiting: arrivals.filter(a => a.product_id === p.id) }))
      .filter(({ p, lots, waiting }) => lots.length || waiting.length || (view === 'all' && [p.name, p.sku, p.barcode].join(' ').toLowerCase().includes(q)));
    const arrivalGrams = (a: { open_milli: number; unit: 'kg' | 'tonne' }) => a.open_milli * (a.unit === 'tonne' ? 1000 : 1);
    // Status as a small coloured dot and a word (the same words and tones as before, from stock-status.ts).
    const dot = (tone: string, label: string) => <span className="ws-status" data-tone={tone}><span className="ws-dot" aria-hidden="true" />{label}</span>;
    const lotTag = (lot: StockLot) => { const status = statusOf(lot); return dot(status.tone, t(...stockLabel(status, lot.opening_at != null))); };
    const lotDetail = (lot: StockLot) => [lot.supplier || (lot.opening_at != null ? t('Before TexPilot', 'ٹیکس پائلٹ سے پہلے') : t('Supplier not recorded', 'سپلائر درج نہیں')), ...(statusOf(lot).partlyDispatched ? [t(...PARTLY_DISPATCHED_LABEL)] : [])].join(listComma(language));
    // "Combed cotton Ne 30/1": the material on the title line and its count on the quiet line, so both read whole on a phone.
    const splitCount = (name: string): [string, string] => { const whole = yarnName(name); const found = whole.match(/^(.*?)[\s\u00a0]+((?:Ne|Nm|Tex)[\s\u00a0]*\d.*)$/); return found ? [found[1], found[2]] : [whole, '']; };
    const batchCount = (n: number) => n === 1 ? t('1 batch', '1 بیچ') : t(`${n} batches`, `${n} بیچ`);
    let rowBudget = allStockRows ? Infinity : 20;
    const firstRows = <T,>(rows: T[]) => { const shown = rows.slice(0, Math.max(0, rowBudget)); rowBudget -= shown.length; return shown; };
    return <div className="yf-stock-content ws-content">
      <div className="yf-stock-groups ws-groups">{groups.length ? groups.map(({ p, lots, waiting }) => <section className="yf-stock-group ws-card" key={p.id} aria-label={p.name}>
        <header className="ws-card-head"><span className="ws-cone" aria-hidden="true"><Cone hue={materialHue(workspace.products, p.id)} size={30} /></span><span className="ws-card-name"><strong>{splitCount(p.name)[0]}</strong><small>{splitCount(p.name)[1] && <><bdi dir="ltr">{splitCount(p.name)[1]}</bdi>{listComma(language)}</>}{batchCount(lots.length + waiting.length)}</small></span><strong className="yf-material-total ws-card-total" dir="ltr">{weight(lots.reduce((sum, l) => sum + lotGrams(l.id), 0) + waiting.reduce((sum, a) => sum + arrivalGrams(a), 0))}<small>kg</small></strong></header>
        {(lots.length > 0 || waiting.length > 0) && <div className="ws-rows">
          {firstRows(lots).map(lot => <RowCard key={lot.id} title={lot.batch} titleContext={t('Batch', 'بیچ')} detail={lotDetail(lot)} status={lotTag(lot)} value={<span dir="ltr">{weight(lotGrams(lot.id))}<small> kg</small></span>} onClick={() => navigate('inventory', lot.id)} className="yf-stock-row ws-row" />)}
          {firstRows(waiting).map(a => <RowCard key={a.id} title={a.reference} titleContext={t('Arrival', 'آمد')} detail={`${a.supplier_name}, ${t('Arrival', 'آمد')}`} status={dot('warn', t('Needs inspection', 'معائنہ درکار ہے'))} value={<span dir="ltr">{weight(arrivalGrams(a))}<small> kg</small></span>} onClick={canInspect ? () => setInspecting(a) : undefined} className="yf-stock-row ws-row is-arrival" />)}
        </div>}
        {!lots.length && !waiting.length && <p className="yf-stock-empty ws-empty">{t('No batches match this filter.', 'اس فلٹر میں کوئی بیچ نہیں۔')}</p>}
      </section>) : <EmptyState emptyIso={workspace.products.length ? 'inbox' : 'stock'} message={workspace.products.length ? t('Nothing matches. Try another name, batch or filter.', 'کچھ نہیں ملا۔ دوسرا نام، بیچ یا فلٹر آزمائیں۔') : canAddMaterial ? t('Start by adding your first material: each yarn or cloth you buy. Its batches show under it as they arrive.', 'اپنا پہلا مٹیریل شامل کریں: ہر دھاگہ یا کپڑا جو آپ خریدتے ہیں۔ آنے پر اس کے بیچ اس کے نیچے نظر آئیں گے۔') : t('Materials are added by the supervisor or purchase manager.', 'مٹیریل سپروائزر یا پرچیز مینیجر شامل کرتا ہے۔')}
        action={!workspace.products.length && canAddMaterial ? <button type="button" className="button primary" onClick={() => setAction({ type: 'product' })}><Plus size={20} aria-hidden="true" />{t('Add a material', 'مٹیریل شامل کریں')}</button> : undefined} />}</div>
      {/* With no material yet the empty card carries the button. */}
      {canAddMaterial && workspace.products.length > 0 && <button type="button" className="ws-add" onClick={() => setAction({ type: 'product' })}><Plus size={20} aria-hidden="true" />{t('Add a material', 'مٹیریل شامل کریں')}</button>}
      {/* Admins bring a material list the factory already keeps in Excel in from a file (ImportLists.tsx). */}
      {me.role === 'admin' && <a className="ws-add" href="#/import/materials"><FileSpreadsheet size={20} aria-hidden="true" />{t('Bring in materials from Excel', 'ایکسل سے مٹیریل لائیں')}</a>}
      {/* On the first day, what is already in the store (OpeningStock.tsx). */}
      {me.role === 'admin' && <a className="ws-add" href="#/import/stock"><FileSpreadsheet size={20} aria-hidden="true" />{t('Bring in opening stock from Excel', 'ایکسل سے شروع کا اسٹاک لائیں')}</a>}
    </div>;
  }
  function activityList(movements: StockMovement[]) {
    const hueOf = (lotId: string) => materialHue(workspace.products, workspace.lots.find(l => l.id === lotId)?.product_id);
    const day = dateFormat(language === 'ur' ? 'ur-PK' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Karachi' });
    const clock = dateFormat(language === 'ur' ? 'ur-PK' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Karachi' });
    const today = day.format(Date.now()); const yesterday = day.format(Date.now() - 86400000);
    const days: [string, StockMovement[]][] = [];
    for (const m of movements) { const label = day.format(m.created_at); const last = days[days.length - 1]; if (last?.[0] === label) last[1].push(m); else days.push([label, [m]]); }
    return movements.length ? <div className="hx">{days.map(([label, items]) => <section className="hx-day" key={label} aria-label={label === today ? t('Today', 'آج') : label === yesterday ? t('Yesterday', 'کل') : label}>
      <h3 className="hx-day-title">{label === today ? t('Today', 'آج') : label === yesterday ? t('Yesterday', 'کل') : label}<span>{items.length}</span></h3>
      <ol className="hx-list live-history">{items.map(m => { const Icon = moveIcon[m.action] || ArrowRight; return <li key={m.id}>
        <span className="hx-cone" aria-hidden="true"><Cone hue={hueOf(m.lot_id)} size={26} /><span className="hx-act"><Icon size={13} /></span></span>
        <div className="hx-body">
          <strong>{isOpening(m) ? t('Opening stock', 'شروع کا اسٹاک') : t(movedName[m.action] || m.action)}</strong>
          <button className="live-text-button hx-batch" onClick={() => { navigate('inventory', m.lot_id); }}><bdi>{yarnName(productName(m.lot_id))}</bdi>{listComma(language)}<bdi>{batchName(m.lot_id)}</bdi></button>
          <span className="hx-meta">{m.from_stage ? t(stageName[m.from_stage]) : isOpening(m) ? t('Before TexPilot', 'ٹیکس پائلٹ سے پہلے') : t('External')} {language === 'ur' ? '←' : '→'} {m.to_stage ? t(stageName[m.to_stage]) : m.action === 'waste' ? t('Waste') : t('Dispatched')}{listComma(language)}<bdi>{m.actor_name}</bdi>{m.note && <>{listComma(language)}<q dir="auto">{isOpening(m) ? keepAmounts(m.note) : m.note}</q></>}</span>
        </div>
        <div className="hx-side"><span className="hx-kg" dir="ltr">{weight(m.grams)} <small>kg</small></span><time dir="ltr" dateTime={new Date(m.created_at).toISOString()}>{clock.format(m.created_at)}</time></div>
      </li>; })}</ol>
    </section>)}</div> : <div className="live-empty"><EmptyIso kind="orders" /><ClipboardList size={32} aria-hidden="true" /><h3>{t("No movements yet")}</h3><p>{t("Receive stock into a batch to start its audit history.")}</p></div>;
  }
  // Audit F6: a printed batch label (QR "YF:<batch id>") opens that batch; its page shows only the actions this person already has.
  function openLabelScan() { setMatches([]); setLabelScanOpen(true); }
  async function lookup(code: string) {
    const found = await api<{ lotId?: string; lots?: typeof matches }>('/lookup?code=' + encodeURIComponent(code));
    await refresh();
    if (found.lotId) { navigate('inventory', found.lotId); }
    else { setMatches(found.lots || []); setNotice('This product has several batches. Choose the batch printed on the goods.'); }
  }
  async function backup() {
    setExportBusy(true);
    try {
      let offset: number | null = 0; let output: Record<string, unknown> = {}; const movements: StockMovement[] = [];
      const inspections: WorkspaceState['inspections'] = []; const qualityEvents: WorkspaceState['qualityEvents'] = []; const photos: WorkspaceState['photos'] = [];
      while (offset !== null) { const page: WorkspaceState & { nextOffset: number | null } = await api('/export?offset=' + offset); output = page as unknown as Record<string, unknown>; movements.push(...page.movements); inspections.push(...page.inspections); qualityEvents.push(...page.qualityEvents); photos.push(...page.photos); offset = page.nextOffset; }
      saveFile('yarnflow-backup-' + new Date().toISOString().slice(0, 10) + '.json', { ...output, movements, inspections, qualityEvents, photos }); setNotice('Stock backup downloaded.');
    } catch (error) { setError(errorMessage(error)); } finally { setExportBusy(false); }
  }
  const today = dateFormat(language === 'ur' ? 'ur-PK' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Karachi' }).format(Date.now());
  const current = pages.find(section => section.id === page);
  const pageTitle = action ? t("Stock entry") : selected ? t("Batch details") : t(current?.en || 'Home', current?.ur);
  // Counts that wait on the person: unread notifications, and sign-in requests for admins in Team.
  const badge = (id: string) => id === 'chat' && chatUnread > 0 ? <b className="yf-nav-count" aria-label={`${chatUnread} ${t('unread', 'نہ پڑھی ہوئی')}`}>{chatUnread}</b> : id === 'notifications' && inbox.unread > 0 ? <b className="yf-nav-count" aria-label={`${inbox.unread} ${t('unread', 'نہ پڑھی ہوئی')}`}>{inbox.unread}</b>
    : id === 'team' && workspace.pending > 0 ? <b className="yf-nav-count" aria-label={`${workspace.pending} ${t('waiting', 'منتظر')}`}>{workspace.pending}</b> : null;
  const brand = <a className="live-brand" href="#/dashboard"><Cone hue="var(--brand)" size={30} /><span className="yf-brand-word">TexPilot</span></a>;
  // Breadcrumb group: the job group the page sits under (none for profile and settings).
  // Notifications open from the bell, not the sidebar, so they carry no group either.
  const crumbGroup = page === PROFILE.id || page === APP_SETTINGS.id || page === 'notifications' || page === IMPORT_LISTS.id ? undefined : JOB_GROUPS.find(group => group.ids.includes(page)) ?? JOB_GROUPS[0];
  const crumbName = crumbGroup ? t(crumbGroup.en, crumbGroup.ur) : '';
  const shortcut = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';
  // Palette: every page the role can open, then the most recent batches for roles that work with stock.
  const paletteItems: PaletteItem[] = [
    ...pages.map(section => ({ id: `page:${section.id}`, label: t(section.en, section.ur), detail: section.id === PROFILE.id || section.id === APP_SETTINGS.id ? t('Account') : t(JOB_GROUPS.find(group => group.ids.includes(section.id))?.en ?? 'Work'), text: t(section.en, section.ur), icon: section.icon, run: () => navigate(section.id) })),
    ...(shown.some(section => section.id === 'inventory') ? [...workspace.lots].sort((a, b) => b.created_at - a.created_at).slice(0, 8).map(lot => ({ id: `lot:${lot.id}`, label: `${t("Batch")} ${lot.batch}`, detail: `${productName(lot.id)}, ${t("Stock")}`, text: `${t("Batch")} ${lot.batch} ${productName(lot.id)} ${lot.supplier}`, icon: Boxes, run: () => navigate('inventory', lot.id) })) : []),
  ];
  // The bar shows a short name where the section's full name cannot fit at 14px on a 360px phone; the page title says it in full.
  const barTab = ({ id, en, ur, icon: Icon }: Section) => { const [shortEn, shortUr] = dockLabel(id, en, ur); return <button key={id} aria-current={page===id?'page':undefined} className={page===id?'active':''} onClick={()=>navigate(id)}><Icon size={24} aria-hidden="true" /><span className="yf-dock-label">{t(shortEn, shortUr)}</span>{badge(id)}</button>; };
  // Audit U7: the bar follows the role's daily job (stock-nav.ts), using only sections this person already has.
  const phonePrimaryIds = phoneBarIds(me.role, shown.map(section => section.id));
  const barSection = (id: string | undefined) => shown.find(section => section.id === id) || stockSection;
  const moreIsActive = !phonePrimaryIds.includes(page);
  const moreSections = shown.filter(section => !phonePrimaryIds.includes(section.id));
  const whoAmI = <div className="yf-me"><button className="yf-me-open" onClick={() => navigate('profile')} ><Avatar name={me.name} /><span><strong>{me.name}</strong><span>{t(...roleLabel[me.role])}</span></span><span className="yf-sr-only">{t('Open my profile', 'میری پروفائل کھولیں')}</span></button><button className="live-icon-button yf-signout" onClick={() => { if (window.confirm(t('Sign out of Yarnflow?', 'کیا آپ یارن فلو سے سائن آؤٹ کرنا چاہتے ہیں؟'))) signOutByHand(); }} aria-label={`${t('Sign out')} ${me.name}`} title={t("Sign out")}><LogOut size={20} aria-hidden="true" /><span>{t('Sign out', 'سائن آؤٹ')}</span></button></div>;
  // An open batch gets a Back button on phones, in the avatar's place: back to the page it was opened from.
  const backTo = selected && !action ? (pages.find(section => section.id === openedFrom.current.route && section.id !== 'inventory') ?? stockSection) : null;
  const backLabel = backTo ? t(`Back to ${backTo.en}`, `${backTo.ur} پر واپس`) : '';
  const backButton = backTo && <button type="button" className="live-icon-button yf-back" onClick={() => { const { route: from, hash: back } = openedFrom.current; if (from === backTo.id) location.hash = back; else navigate(backTo.id); }} aria-label={backLabel} title={backLabel}><ChevronLeft size={24} aria-hidden="true" /></button>;
  // Settings is the admin screen; everyone else's settings (language) live on their profile.
  const settingsPage = 'app-settings';
  const unread = inbox.unread;
  const actionIcons = <>
    <button className="live-icon-button" onClick={() => navigate('notifications')} aria-current={page === 'notifications' ? 'page' : undefined} aria-label={`${t('Notifications', 'اطلاعات')}${unread > 0 ? `, ${unread} ${t('unread', 'نہ پڑھی ہوئی')}` : ''}`} title={t('Notifications', 'اطلاعات')}><Bell size={22} aria-hidden="true" />{unread > 0 && <b className="yf-nav-count" aria-hidden="true">{unread}</b>}</button>
    {!backTo && <button className="live-icon-button yf-profile-shortcut" onClick={() => navigate('profile')} aria-label={t('Open my profile', 'میری پروفائل کھولیں')} title={t('My profile', 'میری پروفائل')}><Avatar name={me.name} /></button>}
  </>;
  return <KeptDrafts owner={draftOwner}><div className="live-app"><a className="skip-link" href="#live-main" onClick={event => { event.preventDefault(); document.getElementById('live-main')?.focus(); }}>{t("Skip to content")}</a>
    {!phone && <aside className="live-sidebar"><div className="yf-rail-head">{brand}</div><div className="live-factory">{workspace.workspace.name}</div><nav aria-label={t("Main navigation")}>{jobGroups(shown.filter(section => section.id !== 'notifications')).map(({ group, items }) => <div className="yf-nav-group" key={group.en}><span className="yf-nav-label" aria-hidden="true">{t(group.en, group.ur)}</span>{items.map(({ id, en, ur, icon: Icon }) => <button key={id} aria-current={page===id?'page':undefined} className={page===id?'active':''} onClick={()=>navigate(id)}><Icon size={19} aria-hidden="true" /><span>{t(en, ur)}</span>{badge(id)}</button>)}</div>)}</nav>{whoAmI}</aside>}
    <Sheet open={labelScanOpen} title={t('Scan batch label', 'بیچ کا لیبل اسکین کریں')} onClose={() => { setLabelScanOpen(false); setMatches([]); }}>
      {labelScanOpen && <BarcodeScanner onFound={lookup} />}
      {!!matches.length && <section className="live-panel"><h2>{t("Choose the batch")}</h2>{matches.map(lot => <button className="live-match" key={lot.id} onClick={() => navigate('inventory', lot.id)}><span>{lot.name}, {lot.batch}</span><ChevronRight size={18} aria-hidden="true" /></button>)}</section>}
    </Sheet>
    {inspecting && <InspectArrival arrival={inspecting} isAdmin={me.role === 'admin'} onClose={() => setInspecting(null)} onDone={async message => { setInspecting(null); setNotice(message); await refresh(true); }} />}
    {producing && <ToProduction {...producing} isAdmin={me.role === 'admin'} onClose={() => setProducing(null)} onDone={async message => { setProducing(null); setNotice(message); await refresh(true); }} />}
    <Sheet open={moreOpen} title={t('More', 'مزید')} onClose={() => setMoreOpen(false)} className="yf-phone-more-sheet mm-sheet">
      {menuSeen && <>
        <button type="button" className="mm-me" onClick={() => navigate('profile')}><Avatar name={me.name} large /><span><strong>{me.name}</strong><small>{t(...roleLabel[me.role])}{t(', ', '، ')}<bdi>{workspace.workspace.name}</bdi></small></span><ChevronRight size={20} aria-hidden="true" /></button>
        <nav className="yf-phone-more-list mm-groups" aria-label={t('More sections', 'مزید حصے')}>
          {jobGroups(moreSections).map(({ group, items }) => <section className="mm-group" key={group.en} aria-label={t(group.en, group.ur)}><h3 aria-hidden="true">{t(group.en, group.ur)}</h3><div className="mm-grid">
            {items.map(({ id, en, ur, icon: Icon }) => <button key={id} type="button" className="mm-tile" aria-current={page === id ? 'page' : undefined} onClick={() => navigate(id)}><span className="mm-icon"><Icon size={24} aria-hidden="true" />{badge(id)}</span><span className="mm-label">{t(en, ur)}</span></button>)}
          </div></section>)}
          <section className="mm-group" aria-label={t('Account', 'اکاؤنٹ')}><h3 aria-hidden="true">{t('Account', 'اکاؤنٹ')}</h3><div className="mm-grid">
            <button type="button" className="mm-tile" aria-current={page === settingsPage ? 'page' : undefined} onClick={() => navigate(settingsPage)}><span className="mm-icon"><Settings size={24} aria-hidden="true" /></span><span className="mm-label">{t('Settings', 'ترتیبات')}</span></button>
            <button type="button" className="mm-tile is-signout" onClick={() => { setMoreOpen(false); if (window.confirm(t('Sign out of TexPilot?', 'کیا آپ ٹیکس پائلٹ سے سائن آؤٹ کرنا چاہتے ہیں؟'))) signOutByHand(); }}><span className="mm-icon"><LogOut size={24} aria-hidden="true" /></span><span className="mm-label">{t('Sign out', 'سائن آؤٹ')}</span></button>
          </div></section>
        </nav>
      </>}
    </Sheet>
    <div className="live-main-shell"><header className="live-topbar" ref={topbarRef}>{brand}{backButton}<p className="live-topbar-title">{crumbName && crumbName !== pageTitle && <span className="yf-crumb-group">{crumbName}<ChevronRight size={14} aria-hidden="true" /></span>}{pageTitle}</p><div className="live-head-actions"><button className="yf-search" onClick={() => setPaletteOpen(true)} aria-label={`${t("Search")} ${shortcut}: ${t("Search pages and batches")}`} aria-keyshortcuts="Control+K Meta+K" title={`${t("Search")} (${shortcut})`}><Search size={20} aria-hidden="true" /><span>{t("Search")}</span>{" "}<kbd aria-hidden="true">{shortcut}</kbd></button>{actionIcons}</div></header>
    <main id="live-main" key={`${route}:${selected?.id || ''}:${action?.type || ''}`} className="live-content" data-page={action ? 'form' : selected ? 'batch' : page} tabIndex={-1}>
      <div className="live-page-heading"><div><h1>{pageTitle}</h1><p hidden={!!(action || selected) || !['dashboard', 'inventory', 'scanner', 'activity', 'notifications', 'help', 'lots', 'team', 'procurement', 'profile'].includes(page)}>{page === 'dashboard' && !action && !selected ? `${workspace.workspace.name}, ${today}` : page === 'inventory' ? t("Your materials and their batches, from delivery to dispatch.") : page === 'activity' ? t("Every stock movement, oldest records kept.") : page === 'notifications' ? t('What needs your attention, newest first.', 'جن چیزوں پر توجہ چاہیے، تازہ ترین پہلے۔') : page === 'help' ? t("Answers to common questions.") : page === 'lots' ? t("Batches waiting for you, and your inspection drafts.", "آپ کے منتظر بیچ اور معائنے کے مسودے۔") : page === 'team' ? t("Who can sign in, and what each person can record.") : page === 'procurement' ? t("Buying from suppliers: directory, bids, orders and incoming stock.", "سپلائرز سے خریداری: ڈائریکٹری، بولیاں، آرڈر اور آنے والا اسٹاک۔") : page === 'profile' ? t("Your access, and the records everyone shares.") : ''}</p></div></div>
      {error && <div className="live-error" role="alert"><TriangleAlert size={20} aria-hidden="true" />{fromServer(error)}<button className="live-text-button" onClick={() => void refresh()}>{t("Retry connection")}</button></div>}
      {!online && <div className="live-warning" role="status"><WifiOff size={18} />{t("You are offline. Entries are not saved until the connection is back.")}</div>}
      {notice && <div className="live-success" role="status"><CheckCheck size={19} /><span>{t(notice)}</span><button aria-label={t("Dismiss message")} className="live-icon-button" onClick={() => setNotice('')}><X size={17} /></button></div>}
      {/* A page that throws while drawing says so here; the bars above and below keep working (render-boundary.tsx). */}
      <ScreenBoundary resetKey={`${route}:${selected?.id || ''}:${action?.type || ''}`} home={page === 'dashboard' && !selected && !action ? undefined : '#/dashboard'} name={`page ${page}`}>
      {action ? <InventoryForm key={`${action.type}:${action.lotId || ''}`} action={action} state={workspace} onSaved={saved} onCancel={() => setAction(null)} /> : selected ? <LotDetail key={selected.id} lot={selected} state={workspace} onAction={setAction} onChanged={message => saved(message)} onProduce={canProduce(selected) ? () => openProduction(selected) : undefined} onFinish={canFinish(selected) ? () => openFinish(selected) : undefined} onDispatch={me.role === 'dispatch' ? () => go('new-dispatch') : undefined} /> : <>
      {page === 'dashboard' && <Dashboard member={me} inbox={inbox} reload={reloadInbox} state={state} onChanged={() => refresh(true)} onProduce={setProducing} />}
      {page === 'notifications' && <Notifications member={me} inbox={inbox} reload={reloadInbox} />}
      {page === 'inventory' && <section className="yf-stock-panel ws" aria-label={t("Stock")}><div className="ws-find"><label className="ws-search"><Search size={20} aria-hidden="true" /><input type="search" aria-label={t("Search")} value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Material, batch, supplier', 'مٹیریل، بیچ، سپلائر')} /></label><button type="button" className="ws-scan yf-label-scan" onClick={openLabelScan} aria-label={t('Scan batch label', 'بیچ کا لیبل اسکین کریں')} title={t('Scan batch label', 'بیچ کا لیبل اسکین کریں')}><ScanBarcode size={22} aria-hidden="true" /></button></div><div className="yf-views ws-chips" role="group" aria-label={t("Filter stock")}>{views.map(([id, label]) => <button key={id} className="yf-filter-chip" aria-pressed={view === id} onClick={() => setView(id)}><span>{label}</span><b>{totalFor(id)}</b></button>)}</div>{stockList()}</section>}
      {page==='help' && <section className="live-panel yf-help"><h2>{t("Common questions")}</h2>{[[t("How do I receive stock?"),t("The purchase manager registers an arrival, the inspector inspects it, and the supervisor accepts the report. Only then does the stock appear in the batch.")],[t("How does quality approval work?"),t("Record the care label and physical inspection. A QC decision is required before dispatch; a scan result alone never approves a batch.")],[t("How do corrections work?"),t("The supervisor adjusts or writes off stock with a reason. Large changes wait for admin approval, the original entries stay visible and stock cannot become negative.")],[t("Where is my data stored?"),t("In one shared database. Everyone who signs in sees the same stock, and every entry records who made it.")],[t("Who can do what?"),t("Everyone can view stock and use the scanner. The supervisor records finished goods and adjusts stock; materials are added by the supervisor or purchase manager.")],[t("How do new people join?"),t("Ask an admin to create your account. The admin chooses your role in Team and gives you your PIN.")],[t("Forgot your PIN?"),t("Ask an admin to set a new one in Team. Five wrong PINs lock a name for five minutes.")],[t("Phone and computer"),t("Open the same link on any phone or computer and sign in with your name and PIN. On iPhone, Share then Add to Home Screen makes it open like an app.")],[t("Camera and privacy"),t("Camera access is requested when you start a scan. The TexPilot service must be connected for model analysis.")]].map(([q,a])=><details key={q}><summary>{t(q)}</summary><p>{t(a)}</p></details>)}</section>}
      {page === 'activity' && <section className="live-panel"><div className="live-panel-heading"><h2>{t("Stock movement register")}</h2><span>Asia/Karachi</span></div>{activityList([...workspace.movements, ...history.filter(h => !workspace.movements.some(m => m.id === h.id))])}{workspace.movements.length >= 100 && moreHistory && <button className="button" disabled={historyBusy} onClick={async () => { setHistoryBusy(true); try { const page = await api<{ movements: StockMovement[] }>('/movements?offset=' + (100 + history.length)); setHistory(previous => [...previous, ...page.movements]); setMoreHistory(page.movements.length === 100); } catch (error) { setError(errorMessage(error)); } finally { setHistoryBusy(false); } }}>{historyBusy ? t("Loading…") : t("Load earlier movements")}</button>}</section>}
      {page === 'chat' && <Chat member={me} state={workspace} navigate={navigate} onUnread={setChatUnread} />}
      {page === 'app-settings' && <AppSettings />}
      {page === 'profile' && <Profile state={workspace} backupBusy={exportBusy} onBackup={() => void backup()} onSessionEnded={() => { setSessionEnded(true); void signOut(); }} />}
      {page==='team' && <Team me={me} onChanged={() => refresh(true)} openId={routeId} openPin={hash.split('/')[3] === 'pin'} />}
      {page==='lots' && <Inspections itemId={routeId} />}
      {page === 'incoming-qc' && <IncomingFabricQC member={me} workspaceId={workspace.workspace.id} sessionGeneration={qcSessionGeneration} sampleId={routeId} />}
      {page==='reviews' && <Review itemId={routeId} />}
      {page==='procurement' && <Procurement member={me} onInventoryChanged={() => refresh(true)} factoryName={workspace.workspace.name} stockBatches={[...workspace.lots].sort((x, y) => y.created_at - x.created_at).map(lot => lot.batch)} />}
      {page === 'import' && isAdmin && <ImportLists member={me} state={workspace} tab={routeTab} onChanged={() => refresh(true)} />}
      {isAdmin && page !== 'dashboard' && ADMIN_SECTIONS.includes(adminSection) && <AdminScreens member={me} section={adminSection} tab={routeTab} id={routeId} navigate={go} state={workspace} onInventoryChanged={() => refresh(true)} />}
      {(role === 'sales_manager' || (isAdmin && page !== 'analytics')) && page !== 'dashboard' && SALES_SECTIONS.includes(page) && <SalesScreens member={me} section={page} tab={routeTab} id={routeId} navigate={go} />}
      {role === 'dispatch' && page !== 'dashboard' && DISPATCH_SECTIONS.includes(page) && <DispatchScreens member={me} section={page} tab={routeTab} id={routeId} navigate={go} workspace={workspace} refreshWorkspace={() => refresh(true)} />}
      {(role === 'supervisor' || isAdmin) && (SUPERVISOR_SECTIONS as readonly string[]).includes(page) && <SupervisorScreens section={page as 'requests' | 'report'} member={me} state={workspace} tab={routeTab} itemId={routeId} />}

      </>}
      </ScreenBoundary>
    </main><footer className="live-sync" role="status"><CheckCheck size={17} aria-hidden="true"/><span>{t("All changes saved")}{savedAt ? ', '+t('checked', 'چیک کیا')+' '+dateFormat(language === 'ur' ? 'ur-PK' : 'en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Karachi'}).format(savedAt) : ''}</span></footer></div>
    <nav className="live-bottom-nav" aria-label={t("Phone navigation")}>
      {barTab(barSection(phonePrimaryIds[0]))}
      {barTab(barSection(phonePrimaryIds[1]))}
      <a className="yf-dock-scan" href="/scan" aria-label={t('Scan fabric', 'کپڑا اسکین کریں')} title={t('Scan fabric', 'کپڑا اسکین کریں')}><ScanLine size={26} strokeWidth={2.2} aria-hidden="true" /></a>
      {barTab(barSection(phonePrimaryIds[2]))}
      <button className={moreIsActive ? 'active' : ''} aria-current={moreIsActive ? 'page' : undefined} onClick={() => setMoreOpen(true)}><Menu size={24} aria-hidden="true" /><span className="yf-dock-label">{t('More', 'مزید')}</span>{workspace.pending > 0 && me.role === 'admin' && <b className="yf-nav-count" aria-hidden="true">{workspace.pending}</b>}</button>
    </nav>
  <CommandPalette items={paletteItems} open={paletteOpen} onOpenChange={setPaletteOpen} />
  <NoticeToast notice={toast} onDismiss={dismissToast} />
  <IdleWarning secondsLeft={idleSeconds} />
  <PinConfirmHost name={me.name} />
  </div></KeptDrafts>;
}
