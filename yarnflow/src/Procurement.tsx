import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useKeptDraft, useKeptRequestId } from './shared/kept-draft';
import { Ban, Building2, CheckCheck, KeyRound, CheckCircle2, ClipboardList, Clock3, ExternalLink, FileSpreadsheet, Gavel, Hourglass, Lock, Mail, PackageCheck, Pencil, Phone, Plus, Scale, Send, ShieldCheck, SlidersHorizontal, Star, TriangleAlert, Truck, UsersRound, type LucideIcon } from 'lucide-react';
import { inventoryRequest as api, can, type Member } from './inventory-client';
import { AsyncForm, Field, errorMessage } from './shared/forms';
import { InterventionField } from './PortalCommon';
import { useLanguage } from './shared/i18n';
import { CategoryPicker } from './ErpCommon';
import { OrderShipments, type OrderRecord } from './PurchaseOrders';
import { PurchaseOrderPrintAction } from './purchase-order-print';
import { type SupplierCategory, type Supplier, type SupplierRating, type ProcurementState, type ProcurementRfq, type SupplierBid, type PendingPurchasing, type PurchaseOrder, rate, factoryTime, quantity, fixedInput } from './erp-client';
import './erp.css';
import './people-ui.css';
import IncomingStock, { type QcLot } from './IncomingStock';
import { ShipmentTracking } from './ShipmentTracking';
import { Correction } from './CorrectionForm';
import { EmptyState, StatusTag, Sheet, type StatusTone } from './shared/ui';
import { SplitView } from './SplitView';
import { CheckedField, RfqForm } from './procurement-rfq';
import { orderQuantityProblem, parseProcurementHash, procurementHash, type ProcurementStage, type ProcurementView } from './procurement-rules';
import './procurement-layout.css';
import { BidAccept, RateDelivery, SupplierFollowUp } from './purchase-day';
import { PortalAccess, canGivePortalAccess } from './PortalAccess';

type View = ProcurementView;
type Stage = ProcurementStage;
type Rec = { kind: 'rfq'; rfq: ProcurementRfq } | { kind: 'bid'; bid: SupplierBid; rfq: ProcurementRfq } | { kind: 'order'; order: OrderRecord } | { kind: 'lot'; lot: QcLot };
// One row. `stage` is the list it sits in; null means finished, kept so an open record survives a status change.
// `rank` orders a list by what needs doing first, then `when` (a date, or a bid's price, lowest first).
interface Item { key: string; stage: Stage | null; title: string; meta: string; text: string; figure: ReactNode; word: Word; rank: number; when: number; supplier: string; overdue: boolean; mine: boolean; rec: Rec }

const EMPTY: Record<Stage, { kind: 'inbox' | 'people' | 'orders' | 'shipments' | 'stock'; en: string; ur: string }> = {
 rfq: { kind: 'inbox', en: 'No price requests yet. Publish one to ask approved suppliers for a price.', ur: 'ابھی قیمت کی کوئی درخواست نہیں۔ منظور شدہ سپلائرز سے قیمت کے لیے درخواست شائع کریں۔' },
 bids: { kind: 'people', en: 'Supplier bids appear here as they arrive.', ur: 'سپلائر کی بولیاں آتے ہی یہاں نظر آئیں گی۔' },
 po: { kind: 'orders', en: 'Accepting a bid creates a purchase order here.', ur: 'بولی منظور کرنے پر یہاں خریداری کا آرڈر بنے گا۔' },
 incoming: { kind: 'shipments', en: 'Dispatched orders stay here until their arrival is registered.', ur: 'روانہ شدہ آرڈر یہاں اس وقت تک رہیں گے جب تک ان کی آمد درج نہ ہو۔' },
 inspect: { kind: 'stock', en: 'Arrivals waiting for a quality inspector show here.', ur: 'معائنہ کار کے منتظر مال کی آمد یہاں نظر آئے گی۔' },
};

/** A status in the purchase desk's words, each with its own icon, so it never rests on colour alone. */
type Word = { en: string; ur: string; tone: StatusTone; icon: LucideIcon };
const W = {
 rfqClosed: { en: 'Choose a bid', ur: 'بولی چنیں', tone: 'warn', icon: Gavel },
 rfqDraft: { en: 'Not sent yet', ur: 'ابھی نہیں بھیجی', tone: 'warn', icon: Pencil },
 rfqLate: { en: 'Bid deadline passed', ur: 'بولی کی آخری تاریخ گزر گئی', tone: 'warn', icon: TriangleAlert },
 rfqOpen: { en: 'Taking bids', ur: 'بولیاں آ رہی ہیں', tone: 'progress', icon: Send },
 rfqAwarded: { en: 'Order made', ur: 'آرڈر بن گیا', tone: 'done', icon: CheckCheck },
 rfqCancelled: { en: 'Cancelled', ur: 'منسوخ', tone: 'neutral', icon: Ban },
 bidReview: { en: 'To review', ur: 'جائزہ لینا ہے', tone: 'warn', icon: Clock3 },
 bidAdmin: { en: 'Waiting for admin', ur: 'ایڈمن کا انتظار', tone: 'warn', icon: Hourglass },
 bidEnded: { en: 'Offer ended', ur: 'پیشکش ختم', tone: 'bad', icon: TriangleAlert },
 bidWon: { en: 'Accepted', ur: 'منظور', tone: 'done', icon: CheckCheck },
 bidLost: { en: 'Another bid won', ur: 'دوسری بولی منظور ہوئی', tone: 'neutral', icon: Ban },
 bidRejected: { en: 'Rejected', ur: 'مسترد', tone: 'neutral', icon: Ban },
 bidClosed: { en: 'Request closed', ur: 'درخواست بند', tone: 'neutral', icon: Ban },
 poLate: { en: 'Late from supplier', ur: 'سپلائر سے تاخیر', tone: 'bad', icon: TriangleAlert },
 poChange: { en: 'Change waiting for admin', ur: 'تبدیلی ایڈمن کی منتظر', tone: 'warn', icon: Hourglass },
 poWaiting: { en: 'Waiting for dispatch', ur: 'روانگی کا انتظار', tone: 'progress', icon: Clock3 },
 arriveDue: { en: 'Due at the gate', ur: 'گیٹ پر متوقع', tone: 'warn', icon: TriangleAlert },
 onTheWay: { en: 'On the way', ur: 'راستے میں', tone: 'progress', icon: Truck },
 received: { en: 'Received', ur: 'موصول', tone: 'done', icon: PackageCheck },
 closed: { en: 'Closed', ur: 'بند', tone: 'neutral', icon: CheckCheck },
 cancelled: { en: 'Cancelled', ur: 'منسوخ', tone: 'neutral', icon: Ban },
 lotWaiting: { en: 'Waiting for inspector', ur: 'معائنہ کار کا انتظار', tone: 'warn', icon: Clock3 },
 lotReview: { en: 'Waiting for supervisor', ur: 'سپروائزر کا فیصلہ باقی', tone: 'warn', icon: Hourglass },
 lotSettled: { en: 'Decided', ur: 'فیصلہ ہو گیا', tone: 'done', icon: CheckCheck },
} satisfies Record<string, Word>;
// What needs doing first comes first in each list.
const RFQ_RANK: Word[] = [W.rfqClosed, W.rfqDraft, W.rfqLate, W.rfqOpen];
const BID_RANK: Word[] = [W.bidReview, W.bidAdmin, W.bidEnded];
const ORDER_RANK: Word[] = [W.poLate, W.arriveDue, W.poChange, W.poWaiting, W.onTheWay];
const LOT_RANK: Word[] = [W.lotWaiting, W.lotReview];
function rfqWord(r: ProcurementRfq, now: number): Word {
 if (r.status === 'draft') return W.rfqDraft;
 if (r.status === 'closed') return W.rfqClosed;
 if (r.status === 'awarded') return W.rfqAwarded;
 if (r.status === 'cancelled') return W.rfqCancelled;
 return r.deadline_at < now ? W.rfqLate : W.rfqOpen;
}
function bidWord(b: SupplierBid, r: ProcurementRfq, orders: PurchaseOrder[], pending: PendingPurchasing, now: number): Word {
 if (orders.some(o => o.bid_id === b.id && o.status !== 'cancelled')) return W.bidWon;
 if (b.status === 'rejected') return W.bidRejected;
 if (r.status === 'awarded') return W.bidLost;
 if (r.status === 'cancelled' || r.status === 'draft') return W.bidClosed;
 if (pending.awards.some(a => a.bidId === b.id)) return W.bidAdmin;
 return b.valid_until < now ? W.bidEnded : W.bidReview;
}
function orderWord(o: OrderRecord, now: number): Word {
 if (o.status === 'dispatched') return o.terms.delivery_at < now ? W.arriveDue : W.onTheWay;
 if (o.status === 'received') return W.received;
 if (o.status === 'closed') return W.closed;
 if (o.status === 'cancelled') return W.cancelled;
 if (o.approval_status === 'pending_admin') return W.poChange;
 return o.terms.delivery_at < now ? W.poLate : W.poWaiting;
}
const lotWord = (l: QcLot): Word => l.cancelled_at ? W.cancelled : l.status === 'awaiting_inspection' ? W.lotWaiting : l.status === 'under_review' ? W.lotReview : W.lotSettled;
// "20 Dec" in factory time, kept in one piece (and in order) inside Urdu text.
const shortDay = (time: number) => `\u2068${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short' }).format(time).replace(/ /g, '\u00a0')}\u2069`;
/** One plain line under a record's header: what to do next, or why it waits. */
function Note({ tone, children }: { tone: 'ok' | 'warn' | 'bad'; children: ReactNode }) {
 const Icon = tone === 'ok' ? CheckCircle2 : tone === 'bad' ? TriangleAlert : Clock3;
 return <p className={`split-note${tone === 'ok' ? '' : ' live-warning'}${tone === 'bad' ? ' is-bad' : ''}`}><Icon size={20} aria-hidden="true" /><span>{children}</span></p>;
}

export default function Procurement({ member, onInventoryChanged, factoryName = '', stockBatches = [] }: { member: Member; onInventoryChanged: () => Promise<void>; factoryName?: string; stockBatches?: readonly string[] }) {
 const { language, t, fromServer } = useLanguage(); const directoryAllowed = can(member, 'suppliers'), buyingAllowed = can(member, 'procure');
 const canManage = member.role === 'purchase_manager' || member.admin, canAct = buyingAllowed && canManage;
 // The view and the Buying stage live in the hash (#/procurement/<view>/<stage>), so refresh, Back and Forward keep them.
 const fallback: View = buyingAllowed ? 'board' : directoryAllowed ? 'suppliers' : 'incoming';
 const allowed = (wanted: View | null): View => wanted === 'board' || wanted === 'tracking' ? (buyingAllowed ? wanted : fallback) : wanted === 'suppliers' ? (directoryAllowed ? wanted : fallback) : wanted === 'incoming' && !buyingAllowed && can(member, 'receive') ? wanted : fallback;
 const [view, setView] = useState<View>(() => allowed(parseProcurementHash(location.hash).view));
 const [category, setCategory] = useState('all'), [search, setSearch] = useState('');
 const [suppliers, setSuppliers] = useState<Supplier[]>([]), [categories, setCategories] = useState<SupplierCategory[]>([]), [state, setState] = useState<ProcurementState>({ rfqs: [], bids: [], orders: [], shipments: [] }), [lots, setLots] = useState<QcLot[]>([]);
 const [pending, setPending] = useState<PendingPurchasing>({ awards: [], changes: [] }), [loading, setLoading] = useState(true), [error, setError] = useState(''), [open, setOpen] = useKeptDraft('procurement.open', '', value => !value.startsWith('detail:')), [notice, setNotice] = useState('');
 // The open form (and a new price request's sheet) come back after an idle lock for the same person (kept-draft.ts).
 const [sel, setSel] = useKeptDraft('procurement.sel', '', value => value === 'new'), [chip, setChip] = useState<'all' | 'mine' | 'overdue'>('all'), [supplierFilter, setSupplierFilter] = useState('');
 const [stage, setStage] = useState<Stage>(() => parseProcurementHash(location.hash).stage ?? 'rfq'), [filtersOpen, setFiltersOpen] = useState(false);
 const wantedRecord = useRef(parseProcurementHash(location.hash).recordId), [linkTick, setLinkTick] = useState(0);
 const [loadedOk, setLoadedOk] = useState(false);
 // The hash this screen wrote itself (a view or stage press); a hashchange to anything else is Back, Forward or a link.
 const pushed = useRef('');
 const load = useCallback(async () => {
  try {
   const [cat, list, procurement, waiting, qc] = await Promise.all([api<{ categories: SupplierCategory[] }>('/erp/categories'), directoryAllowed ? api<{ suppliers: Supplier[] }>('/erp/suppliers') : Promise.resolve({ suppliers: [] }), buyingAllowed ? api<ProcurementState>('/erp/procurement') : Promise.resolve({ rfqs: [], bids: [], orders: [], shipments: [] }), buyingAllowed ? api<PendingPurchasing>('/erp/orders/pending-approvals') : Promise.resolve({ awards: [], changes: [] }), buyingAllowed ? api<{ lots: QcLot[] }>('/erp/qc/lots') : Promise.resolve({ lots: [] })]);
   setPending(waiting); setCategories(cat.categories); setSuppliers(list.suppliers); setState(procurement); setLots(qc.lots); setError('');
   setLoadedOk(true);
  } catch (e) { setError(errorMessage(e)); } finally { setLoading(false); }
 }, [directoryAllowed, buyingAllowed]);
 useEffect(() => { void load(); }, [load]);
 // A form opened low on a record page starts out of sight, and its Save bar can only stick inside it: bring it up.
 useEffect(() => {
  if (!/^(award|reject|bl|qty):/.test(open)) return;
  const frame = requestAnimationFrame(() => document.querySelector('.erp-workspace.pb .pb-record form')?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
  return () => cancelAnimationFrame(frame);
 }, [open]);
 // A record id in the hash (#/procurement/<id>, #/procurement/board/order:<id>, #/procurement/suppliers/<id>; notification links)
 // opens that record once the lists are loaded. Display only: the same sheet or details a click would open.
 const [missing, setMissing] = useState(false), [trackTarget, setTrackTarget] = useState('');
 useEffect(() => {
  const wanted = wantedRecord.current;
  // Kept until a load succeeds: a failed first load (then Retry) must not use up the link.
  if (!wanted || loading || !loadedOk) return;
  wantedRecord.current = ''; setMissing(false);
  if (view === 'tracking') { setTrackTarget(wanted); return; }
  if (view === 'suppliers') {
   if (!suppliers.some(x => x.id === wanted)) { setMissing(true); return; }
   // Clear the directory filters so the linked supplier's card is in the list, then bring it into view.
   setCategory('all'); setSearch(''); setOpen('detail:' + wanted);
   requestAnimationFrame(() => document.getElementById(`pb-supplier-${wanted}`)?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
   return;
  }
  const [kind, id] = wanted.includes(':') ? wanted.split(':', 2) : ['', wanted];
  const found = [...state.rfqs.map(r => ['rfq', r.id]), ...state.bids.map(b => ['bid', b.id]), ...state.orders.map(o => ['order', o.id]), ...lots.map(l => ['lot', l.id])].find(([k, x]) => x === id && (!kind || k === kind));
  if (!found || !buyingAllowed) { setMissing(true); return; }
  setView('board'); setSel(`${found[0]}:${id}`);
 }, [loading, loadedOk, state, lots, suppliers, buyingAllowed, linkTick]);
 // All-time purchase order total (T3's read-only GET /erp/analytics/purchase, orders.total), shown beside the
 // current "Orders awaiting dispatch" stage so the two numbers are never read as the same thing.
 const [orderTotal, setOrderTotal] = useState<number | null>(null);
 useEffect(() => { if (!buyingAllowed || !canManage) return; let alive = true; api<{ orders?: { total?: number } }>('/erp/analytics/purchase').then(r => { if (alive && typeof r.orders?.total === 'number') setOrderTotal(r.orders.total); }, () => {}); return () => { alive = false; }; }, [buyingAllowed, canManage, state.orders.length]);
 // An opened record adds a history entry (#/procurement/buying/<stage>/<record>), so a phone's own Back returns to the
 // list. Closing goes back over that entry; a record opened from a link has none, so its id is only taken off the hash.
 const recordPushed = useRef(false);
 const close = () => {
  setSel(''); setOpen('');
  if (recordPushed.current) { recordPushed.current = false; history.back(); }
  else if (parseProcurementHash(location.hash).recordId) history.replaceState(history.state, '', location.hash.replace(/\/[^/]*$/, ''));
 };
 // Pressing a view or stage adds a history entry; the hashchange listener below applies Back and Forward.
 const go = (nextView: View, nextStage: Stage = stage) => { const target = '#' + procurementHash(nextView, nextStage); if (location.hash !== target) { pushed.current = target; location.hash = target; } };
 const goView = (next: View) => { setView(next); setOpen(''); go(next); };
 const goStage = (next: Stage) => { setStage(next); go('board', next); };
 useEffect(() => {
  const sync = () => {
   if (!/^#\/(procurement|tracking)(\/|$)/.test(location.hash)) return;
   const route = parseProcurementHash(location.hash), own = location.hash === pushed.current;
   pushed.current = '';
   setView(allowed(route.view));
   // Views other than Buying carry no stage in the hash: keep the stage the person was on, so Tracking → Buying returns to it.
   setStage(current => route.stage ?? (route.view === 'board' ? 'rfq' : current)); setOpen(''); setMissing(false); setTrackTarget('');
   if (!route.recordId) recordPushed.current = false;
   if (route.recordId) { wantedRecord.current = route.recordId; setLinkTick(n => n + 1); }
   // Back or Forward to a hash without a record closes the sheet that was open; a tab press keeps it.
   else if (!own) setSel('');
  };
  window.addEventListener('hashchange', sync);
  return () => window.removeEventListener('hashchange', sync);
 }, [buyingAllowed, directoryAllowed]);
 const select = (key: string) => {
  setOpen(''); setSel(key);
  if (key === 'new' || view !== 'board') return;
  const target = '#' + procurementHash('board', stage) + '/' + encodeURIComponent(key);
  if (location.hash === target) return;
  // From one record to another (a bid from its price request) the entry is replaced, so Back still means the list.
  if (parseProcurementHash(location.hash).recordId) { history.replaceState(history.state, '', target); return; }
  pushed.current = target; recordPushed.current = true; location.hash = target;
 };
 const saved = async (message?: string, key?: string) => { setOpen(''); if (key) setSel(key); setNotice(message ?? t('Saved.', 'محفوظ ہو گیا۔')); await load(); };
 // Escape closes the open record (not while a dialog such as the filter sheet is open); closing hands focus back to
 // the row or button that opened it. On a phone SplitView moves focus to the record page.
 const opener = useRef<HTMLElement | null>(null);
 useEffect(() => {
  if (!sel) { opener.current?.focus({ preventScroll: true }); opener.current = null; return; }
  opener.current ??= document.activeElement as HTMLElement;
  const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) close(); };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
 }, [sel]);

 const title = (id: string) => { const c = categories.find(c => c.id === id); return c ? language === 'ur' ? c.urdu_name : c.name : t('Unknown category', 'نامعلوم قسم'); };
 const now = Date.now();
 const say = (word: Word) => t(word.en, word.ur);
 const tag = (word: Word) => <StatusTag tone={word.tone} label={say(word)} icon={word.icon} />;
 const comma = t(', ', '، ');
 const unknown = t('Unknown supplier', 'نامعلوم سپلائر');
 // Every record becomes a row; `stage` decides the list it is in, `rank` puts what needs doing first.
 const items: Item[] = [
  ...state.rfqs.map((r): Item => {
   const live = ['draft', 'open', 'closed'].includes(r.status), word = rfqWord(r, now), bids = r.bid_count || 0;
   return { key: `rfq:${r.id}`, stage: live ? 'rfq' : null, title: r.title, text: `${r.reference} ${title(r.category_id)}`, rank: RFQ_RANK.indexOf(word), when: r.deadline_at,
    meta: [title(r.category_id), `${t('Bids by', 'بولی کی آخری تاریخ')} ${shortDay(r.deadline_at)}`].join('\u00a0· '),
    figure: <><bdi>{quantity(r.quantity_milli)} {r.unit}</bdi><small>{t(`${bids} bid${bids === 1 ? '' : 's'}`, `${bids} بولیاں`)}</small></>,
    word, supplier: '', overdue: word === W.rfqLate, mine: canAct && live, rec: { kind: 'rfq', rfq: r } };
  }),
  ...state.bids.flatMap((b): Item[] => {
   const r = state.rfqs.find(x => x.id === b.rfq_id);
   if (!r) return [];
   const live = b.status === 'submitted' && ['open', 'closed'].includes(r.status), word = bidWord(b, r, state.orders, pending, now);
   return [{ key: `bid:${b.id}`, stage: live ? 'bids' : null, title: b.supplier_name ?? unknown, text: `${r.reference} ${r.title}`, rank: BID_RANK.indexOf(word), when: b.price_minor,
    meta: [r.title, `${t('Delivery', 'ترسیل')} ${shortDay(b.delivery_at)}`].join('\u00a0· '),
    figure: <><bdi>{rate(b.price_minor, b.currency)} / {r.unit}</bdi><small><bdi>{quantity(b.quantity_milli)} {r.unit}</bdi></small></>,
    word, supplier: b.supplier_name ?? unknown, overdue: live && b.valid_until < now, mine: canAct && live && word === W.bidReview, rec: { kind: 'bid', bid: b, rfq: r } }];
  }),
  ...state.orders.map((o): Item => {
   const order = o as OrderRecord, stage: Stage | null = o.status === 'accepted' ? 'po' : o.status === 'dispatched' ? 'incoming' : null, word = orderWord(order, now);
   const sent = state.shipments.filter(s => s.purchase_order_id === o.id).reduce((last, s) => Math.max(last, s.dispatched_at), 0);
   return { key: `order:${o.id}`, stage, title: o.supplier_name ?? unknown, text: `${o.reference} ${o.terms.title}`, rank: ORDER_RANK.indexOf(word), when: o.terms.delivery_at,
    meta: [o.terms.title, stage === 'incoming' && sent ? `${t('Sent', 'روانہ')} ${shortDay(sent)}` : `${t('Due', 'متوقع')} ${shortDay(o.terms.delivery_at)}`].join('\u00a0· '),
    figure: <><bdi>{quantity(o.quantity_milli)} {o.terms.unit}</bdi><small><bdi>{rate(o.total_minor, o.terms.currency)}</bdi></small></>,
    word, supplier: o.supplier_name ?? unknown, overdue: stage !== null && o.terms.delivery_at < now, mine: canAct && stage !== null && (stage === 'incoming' || !order.bill_of_lading), rec: { kind: 'order', order } };
  }),
  ...lots.map((l): Item => {
   const live = !l.cancelled_at && l.status !== 'settled', supplier = state.orders.find(o => o.id === l.purchase_order_id)?.supplier_name ?? '', word = lotWord(l);
   return { key: `lot:${l.id}`, stage: live ? 'inspect' : null, title: l.product_name, text: `${l.reference} ${l.supplier_lot}`, rank: LOT_RANK.indexOf(word), when: l.arrived_at,
    meta: [supplier || unknown, `${t('Arrived', 'آمد')} ${shortDay(l.arrived_at)}`].join('\u00a0· '),
    figure: <bdi>{quantity(l.quantity_milli)} {l.unit}</bdi>, word, supplier: supplier || unknown, overdue: false, mine: false, rec: { kind: 'lot', lot: l } };
  }),
 ];
 const count = (stage: Stage) => items.filter(i => i.stage === stage).length;
 const pass = (i: Item) => (chip === 'all' || (chip === 'mine' ? i.mine : i.overdue)) && (!supplierFilter || i.supplier === supplierFilter);
 const supplierNames = [...new Set(items.map(i => i.supplier).filter(Boolean))].sort();
 const drafts = state.rfqs.filter(r => r.status === 'draft').length, openRfqs = state.rfqs.filter(r => r.status === 'open').length;
 const bidsToReview = count('bids'), accepted = count('po'), dispatched = count('incoming');
 const COLUMNS: { stage: Stage; name: string; tab: string; next: string }[] = [
  { stage: 'rfq', name: t('Price requests', 'قیمت کی درخواستیں'), tab: t('Price requests', 'قیمت کی درخواستیں'), next: drafts ? t(`Publish ${drafts} draft${drafts === 1 ? '' : 's'}`, `${drafts} مسودہ شائع کریں`) : openRfqs ? t('Bidding is open. Review bids as they arrive.', 'بولی کھلی ہے۔ بولیاں آتے ہی جائزہ لیں۔') : t('Create the first price request', 'پہلی قیمت کی درخواست بنائیں') },
  { stage: 'bids', name: t('Bids', 'بولیاں'), tab: t('Bids', 'بولیاں'), next: bidsToReview ? t('Review and accept a bid', 'بولی کا جائزہ لے کر منظور کریں') : t('Waiting for supplier bids', 'سپلائر کی بولیوں کا انتظار') },
  { stage: 'po', name: t('Orders awaiting dispatch', 'روانگی کے منتظر آرڈر'), tab: t('Orders', 'آرڈر'), next: accepted ? t('Attach the bill of lading at dispatch', 'روانگی پر بل آف لیڈنگ لگائیں') : t('An order is created when a bid is accepted', 'بولی منظور ہونے پر آرڈر بنتا ہے') },
  { stage: 'incoming', name: t('Arriving', 'راستے میں'), tab: t('Arriving', 'راستے میں'), next: dispatched ? t('Register the arrival for inspection', 'معائنے کے لیے آمد درج کریں') : t('Nothing is on the way', 'ابھی کچھ راستے میں نہیں') },
  { stage: 'inspect', name: t('To inspect', 'معائنے کے لیے'), tab: t('To inspect', 'معائنے کے لیے'), next: t('The inspector records the report, then the supervisor decides', 'معائنہ کار رپورٹ درج کرے، پھر سپروائزر فیصلہ کرے') },
 ];

 // A record page: a header card with the name, the status and the key figure, one line on what happens next, then
 // the action for its status, then the rest. The new price request form opens the same way.
 const head = (heading: string, word: Word | null, ref: ReactNode, facts: ReactNode) => <header className="live-panel">
  <div className="split-title"><h2 id="pb-sheet-title" tabIndex={-1}>{heading}</h2>{word && tag(word)}</div>
  <p className="split-ref">{ref}</p>
  {facts && <dl className="split-facts">{facts}</dl>}
 </header>;
 const fact = (label: string, value: ReactNode, key = false, tone = '') => <div className={key ? 'is-key' : undefined}><dt>{label}</dt><dd className={tone || undefined}>{value}</dd></div>;
 const record = (key: string): ReactNode => {
  if (key === 'new') return <article className="split-record pb-record">
   {head(t('Ask for prices', 'قیمت پوچھیں'), null, t('Price request', 'قیمت کی درخواست'), null)}
   <section className="live-panel"><RfqForm member={member} categories={categories} rfqs={state.rfqs} suppliers={suppliers} labelledBy="pb-sheet-title" onCancel={close} onSaved={(id, sentTo) => {
    return saved(sentTo === null ? t('Price request saved as a draft. Publish it when it is ready.', 'قیمت کی درخواست مسودے کے طور پر محفوظ ہو گئی۔ تیار ہونے پر شائع کریں۔') : t(`Sent to ${sentTo} supplier${sentTo === 1 ? '' : 's'}. Their bids come in under Bids.`, `${sentTo} سپلائرز کو بھیج دی گئی۔ ان کی بولیاں، بولیاں میں آئیں گی۔`), `rfq:${id}`);
   }} /></section>
  </article>;
  const current = items.find(i => i.key === key);
  if (!current) return <p className="split-none">{t('This record is no longer here. It may have finished or been removed.', 'یہ ریکارڈ اب یہاں نہیں۔ ہو سکتا ہے مکمل ہو گیا ہو یا ہٹا دیا گیا ہو۔')}</p>;
  const rec = current.rec, word = current.word;
  if (rec.kind === 'rfq') {
   const r = rec.rfq, bids = state.bids.filter(b => b.rfq_id === r.id).sort((a, b) => a.price_minor - b.price_minor);
   const rfqDetails = <section className="live-panel pb-details"><h3 className="pb-sub">{t('What is asked', 'کیا مانگا گیا ہے')}</h3><dl className="split-facts">
    {fact(t('Specification', 'تفصیل'), <span className="erp-multiline">{r.specifications}</span>)}
    {fact(t('Yarn category', 'دھاگے کی قسم'), title(r.category_id))}
    {fact(t('Deliver to', 'ترسیل کی جگہ'), r.delivery_location)}
   </dl></section>;
   return <article className="split-record pb-record">
    {head(r.title, word, <>{t('Price request', 'قیمت کی درخواست')} <bdi className="split-code">{r.reference}</bdi></>, <>
     {fact(t('Quantity', 'مقدار'), <bdi>{quantity(r.quantity_milli)} {r.unit}</bdi>, true)}
     {fact(t('Bids by', 'بولی کی آخری تاریخ'), <bdi>{factoryTime(r.deadline_at)}</bdi>, false, word === W.rfqLate ? 'is-warn' : '')}
     {fact(t('Delivery wanted', 'مطلوبہ ترسیل'), <bdi>{factoryTime(r.requested_delivery_at)}</bdi>)}
    </>)}
    <Note tone={word.tone === 'warn' ? 'warn' : 'ok'}>{r.status === 'draft' ? t('Not sent yet. Publish it to ask approved suppliers for a price.', 'ابھی نہیں بھیجی گئی۔ منظور شدہ سپلائرز سے قیمت پوچھنے کے لیے شائع کریں۔')
     : <>{t(`Sent to ${r.recipient_count || 0} supplier${r.recipient_count === 1 ? '' : 's'}`, `${r.recipient_count || 0} سپلائرز کو بھیجا گیا`)}{comma}{t(`${r.bid_count || 0} bid${r.bid_count === 1 ? '' : 's'}`, `${r.bid_count || 0} بولیاں`)}{t('. ', '۔ ')}{r.status === 'closed' ? t('Bidding is closed: open a bid below to accept it.', 'بولی بند ہے: منظور کرنے کے لیے نیچے بولی کھولیں۔') : r.status === 'open' ? word === W.rfqLate ? t('The deadline has passed. Close bidding, then accept a bid.', 'آخری تاریخ گزر گئی۔ بولی بند کریں، پھر کوئی بولی منظور کریں۔') : t('Suppliers can bid until the deadline.', 'سپلائر آخری تاریخ تک بولی دے سکتے ہیں۔') : ''}</>}</Note>
    {r.status === 'draft' && rfqDetails}
    {r.status === 'draft' && <RfqStep member={member} kind="publish" rfq={r} onSaved={saved} />}
    {r.status === 'open' && <RfqStep member={member} kind="close" rfq={r} onSaved={saved} />}
    {r.status === 'closed' && r.deadline_at > Date.now() && <Correction member={member} keepAs={`procurement.reopen:${r.id}`} label={t('Reopen bidding', 'بولی دوبارہ کھولیں')} title={t('Reopen bidding', 'بولی دوبارہ کھولیں')} effect={t('Suppliers can bid again until the deadline. Nothing is awarded by this.', 'deadline تک سپلائر دوبارہ بولی دے سکیں گے۔ اس سے کچھ منظور نہیں ہوتا۔')} submit={t('Reopen bidding', 'بولی دوبارہ کھولیں')} owners={['purchase_manager']} path="/erp/rfqs/reopen" payload={() => ({ rfqId: r.id })} onSaved={saved} />}
    {['draft', 'open', 'closed'].includes(r.status) && <RfqStep member={member} kind="cancel" rfq={r} onSaved={saved} />}
    {r.status !== 'draft' && rfqDetails}
    <section className="live-panel pb-bids"><h3 className="pb-sub">{t('Supplier bids', 'سپلائر بولیاں')}</h3>
     {bids.length ? <ol className="pb-bid-list">{bids.map(b => <li key={b.id}><button type="button" className="split-row has-figure" onClick={() => select(`bid:${b.id}`)}>
      <span className="split-row-text"><strong>{b.supplier_name ?? unknown}</strong><small>{t('Revision', 'ترمیم')} <bdi>{b.version}</bdi>{'\u00a0· '}{t('Delivery', 'ترسیل')} {shortDay(b.delivery_at)}</small></span>
      <span className="split-row-figure"><bdi>{rate(b.price_minor, b.currency)} / {r.unit}</bdi><small><bdi>{quantity(b.quantity_milli)} {r.unit}</bdi></small></span>
      {tag(bidWord(b, r, state.orders, pending, now))}
     </button></li>)}</ol> : <p className="live-muted">{t('No bids yet.', 'ابھی کوئی بولی نہیں۔')}</p>}
    </section>
   </article>;
  }
  if (rec.kind === 'bid') {
   const b = rec.bid, r = rec.rfq;
   const waiting = pending.awards.some(a => a.bidId === b.id), ended = b.valid_until < now;
   return <article className="split-record pb-record">
    {head(b.supplier_name ?? unknown, word, <>{t('Bid on', 'بولی برائے')} {r.title}{'\u00a0· '}<bdi className="split-code">{r.reference}</bdi>{'\u00a0· '}{t('Revision', 'ترمیم')} <bdi>{b.version}</bdi></>, <>
     {fact(t('Price', 'قیمت'), <bdi>{rate(b.price_minor, b.currency)} / {r.unit}</bdi>, true)}
     {fact(t('Quantity', 'مقدار'), <bdi>{quantity(b.quantity_milli)} {r.unit}</bdi>)}
     {fact(t('Delivery', 'ترسیل'), <bdi>{factoryTime(b.delivery_at)}</bdi>)}
     {fact(t('Payment terms', 'ادائیگی کی شرائط'), b.payment_terms)}
     {b.note && fact(t('Note', 'نوٹ'), <span className="erp-multiline">{b.note}</span>)}
    </>)}
    {b.status === 'rejected' ? <Note tone="bad">{t('Rejected:', 'مسترد:')} {b.rejection_reason}</Note>
     : waiting ? <Note tone="warn">{t('Waiting for admin approval. The purchase order is created once approved.', 'ایڈمن کی منظوری کا انتظار ہے۔ منظوری کے بعد خریداری آرڈر بنے گا۔')}</Note>
     : word === W.bidWon ? <Note tone="ok">{t('Accepted. The purchase order is under Orders.', 'منظور ہو گئی۔ خریداری آرڈر، آرڈر میں ہے۔')}</Note>
     : word === W.bidLost ? <Note tone="ok">{t('Another bid on this price request was accepted.', 'اس درخواست پر دوسری بولی منظور ہوئی۔')}</Note>
     : r.status === 'cancelled' || r.status === 'draft' ? null
     // A bid open for a decision: the accept form below says how it stands and until when the offer holds.
     : canAct && !ended && open !== 'reject:' + b.id ? null
     : <Note tone={ended ? 'bad' : 'warn'}>{ended ? t('The supplier’s offer has ended. Check the price with them before accepting.', 'سپلائر کی پیشکش ختم ہو چکی ہے۔ منظوری سے پہلے ان سے قیمت کی تصدیق کریں۔') : <>{t('Compare it with the other bids, then accept one. Accepting makes the purchase order.', 'دوسری بولیوں سے موازنہ کریں، پھر ایک منظور کریں۔ منظوری سے خریداری آرڈر بنتا ہے۔')} {t('The offer is valid until', 'پیشکش اس وقت تک ہے:')} <bdi>{factoryTime(b.valid_until)}</bdi>{t('.', '۔')}</>}</Note>}
    {b.status === 'rejected' && ['open', 'closed'].includes(r.status) && <Correction member={member} keepAs={`procurement.unreject:${b.id}`} label={t('Undo rejection', 'مسترد کرنا واپس لیں')} title={t('Undo rejection', 'مسترد کرنا واپس لیں')} effect={t('The bid goes back to submitted, so it can be reviewed and awarded again.', 'بولی دوبارہ جمع شدہ ہو جائے گی، تاکہ دوبارہ جائزہ لے کر منظور کی جا سکے۔')} submit={t('Restore bid', 'بولی بحال کریں')} owners={['purchase_manager']} path="/erp/bids/reject/undo" payload={() => ({ bidId: b.id, version: b.version })} onSaved={saved} />}
    {r.status === 'cancelled' || r.status === 'awarded' || r.status === 'draft' || b.status !== 'submitted' ? null : waiting ? <>
     <Correction member={member} keepAs={`procurement.withdraw:${b.id}`} label={t('Withdraw this award', 'یہ منظوری واپس لیں')} title={t('Withdraw this award', 'یہ منظوری واپس لیں')} effect={t('The award request is cancelled and nothing is ordered. The price request can then be awarded to another bid.', 'منظوری کی درخواست منسوخ ہو جائے گی اور کچھ نہیں منگوایا جائے گا۔ اس کے بعد کسی اور بولی کو منظور کیا جا سکتا ہے۔')} submit={t('Withdraw award', 'منظوری واپس لیں')} owners={['purchase_manager']} path="/erp/orders/cancel" payload={() => ({ approvalId: pending.awards.find(a => a.bidId === b.id)?.approvalId })} onSaved={saved} />
    </> : open === 'reject:' + b.id ? <BidDecision member={member} bid={b} rfq={r} accepting={false} onSaved={saved} onCancel={() => setOpen('')} />
     : canAct ? <BidAccept key={b.id + ':' + b.version} bid={b} rfq={r} bids={state.bids} member={member} onSaved={message => saved(message)} onReject={() => setOpen('reject:' + b.id)} onOpenBid={id => select(`bid:${id}`)} /> : null}
    {r.status !== 'draft' && <button type="button" className="button pb-quiet" onClick={() => select(`rfq:${r.id}`)}>{t('See the price request and all bids', 'قیمت کی درخواست اور تمام بولیاں دیکھیں')}</button>}
   </article>;
  }
  if (rec.kind === 'order') {
   const o = rec.order, orderLots = lots.filter(l => l.purchase_order_id === o.id && !l.cancelled_at), rater = suppliers.find(x => x.id === o.supplier_id);
   return <article className="split-record pb-record">
    {head(o.supplier_name ?? unknown, word, <>{t('Purchase order', 'خریداری آرڈر')} <bdi className="split-code">{o.reference}</bdi>{'\u00a0· '}{o.terms.title}</>, <>
     {fact(t('Quantity', 'مقدار'), <bdi>{quantity(o.quantity_milli)} {o.terms.unit}</bdi>, true)}
     {fact(t('Value', 'قیمت'), <bdi>{rate(o.total_minor, o.terms.currency)}</bdi>)}
     {fact(t('Delivery due', 'متوقع ترسیل'), <bdi>{factoryTime(o.terms.delivery_at)}</bdi>, false, word === W.poLate ? 'is-bad' : word === W.arriveDue ? 'is-warn' : '')}
     {fact(t('Bill of lading', 'بل آف لیڈنگ'), o.bill_of_lading ? <bdi className="split-code">{o.bill_of_lading}</bdi> : t('Not attached yet', 'ابھی منسلک نہیں'))}
    </>)}
    {/* Late and not sent: chasing the supplier is the job, so Call and the WhatsApp reminder come first. */}
    {word === W.poLate && canManage && <SupplierFollowUp order={o} supplier={suppliers.find(x => x.id === o.supplier_id)} late />}
    {o.status !== 'dispatched' && <PurchaseOrderPrintAction order={o} rfq={state.rfqs.find(r => r.id === o.rfq_id)} supplier={suppliers.find(x => x.id === o.supplier_id)} factory={factoryName} />}
    {/* On its way: registering the arrival is the job, so it comes first, open on the page. A received order keeps
        its arrivals and their inspection states here. */}
    {['dispatched', 'received'].includes(o.status) && <IncomingStock member={member} onInventoryChanged={onInventoryChanged} stockBatches={stockBatches} orderId={o.id} onRegistered={async message => { await onInventoryChanged(); await saved(message); }} />}
    {o.status === 'dispatched' && <PurchaseOrderPrintAction order={o} rfq={state.rfqs.find(r => r.id === o.rfq_id)} supplier={suppliers.find(x => x.id === o.supplier_id)} factory={factoryName} />}
    {o.approval_status === 'pending_admin' ? <Note tone="warn">{t('Quantity change waiting for admin approval', 'مقدار کی تبدیلی ایڈمن کی منظوری کی منتظر ہے')}</Note>
     : o.status === 'dispatched' ? <Note tone={word === W.arriveDue ? 'warn' : 'ok'}>{t('Register the arrival when it reaches the gate. Nothing goes into stock until it passes inspection.', 'گیٹ پر پہنچنے پر آمد درج کریں۔ معائنے میں پاس ہونے تک اسٹاک میں کچھ شامل نہیں ہوتا۔')}</Note>
     : o.status === 'accepted' ? <Note tone={word === W.poLate ? 'bad' : 'ok'}>{word === W.poLate ? t('The delivery date has passed and the supplier has not sent the goods. Call the supplier.', 'ترسیل کی تاریخ گزر گئی اور سپلائر نے مال نہیں بھیجا۔ سپلائر سے رابطہ کریں۔') : t('Waiting for the supplier to send the goods. Attach the bill of lading when they dispatch.', 'سپلائر کے مال بھیجنے کا انتظار ہے۔ روانگی پر بل آف لیڈنگ لگائیں۔')}</Note> : null}
    <div className="live-actions">{o.approval_status === 'approved' && ['accepted', 'dispatched'].includes(o.status) && !o.bill_of_lading && canManage && (open === 'bl:' + o.id ? <BillOfLadingForm member={member} order={o} onSaved={saved} onCancel={() => setOpen('')} /> : <button className="button primary" onClick={() => setOpen('bl:' + o.id)}><Truck size={18} />{t('Attach bill of lading', 'بل آف لیڈنگ لگائیں')}</button>)}{o.approval_status === 'approved' && o.status !== 'cancelled' && (open === 'qty:' + o.id ? <QuantityForm member={member} order={o} onSaved={saved} onCancel={() => setOpen('')} /> : <button className="button" onClick={() => setOpen('qty:' + o.id)}><Scale size={18} />{t('Change quantity', 'مقدار تبدیل کریں')}</button>)}</div>
    {o.status === 'accepted' && !o.bill_of_lading && canManage && <Correction member={member} keepAs={`procurement.cancel:${o.id}`} label={t('Cancel this order', 'یہ آرڈر منسوخ کریں')} title={t('Cancel this order', 'یہ آرڈر منسوخ کریں')} effect={t('The order is cancelled and the price request is reopened for awarding, so another bid can win. Only possible before goods are dispatched, arrive or have a bill of lading.', 'آرڈر منسوخ ہو جائے گا اور درخواست دوبارہ منظوری کے لیے کھل جائے گی۔ صرف روانگی، آمد یا بل آف لیڈنگ سے پہلے ممکن ہے۔')} submit={t('Cancel order', 'آرڈر منسوخ کریں')} owners={['purchase_manager']} path="/erp/orders/cancel" payload={() => ({ orderId: o.id })} onSaved={saved} />}
    {word === W.arriveDue && canManage && <SupplierFollowUp order={o} supplier={suppliers.find(x => x.id === o.supplier_id)} late />}
    {canManage && orderLots.length > 0 && rater?.status === 'approved' && <RateDelivery member={member} order={o} supplier={rater} lots={orderLots} onSaved={message => saved(message)} />}
    <OrderShipments order={o} shipments={state.shipments} terms={<dl className="split-facts">
     {fact(t('Price', 'نرخ'), <bdi>{rate(o.terms.price_minor, o.terms.currency)} / {o.terms.unit}</bdi>)}
     {fact(t('Payment terms', 'ادائیگی کی شرائط'), o.terms.payment_terms)}
    </dl>} />
   </article>;
  }
  const l = rec.lot;
  return <article className="split-record pb-record">
   {head(l.product_name, word, <>{t('Arrival', 'آمد')} <bdi className="split-code">{l.reference}</bdi></>, <>
    {fact(t('Quantity', 'مقدار'), <bdi>{quantity(l.quantity_milli)} {l.unit}</bdi>, true)}
    {fact(t('Supplier', 'سپلائر'), current.supplier)}
    {fact(t('Supplier lot', 'سپلائر لاٹ'), l.supplier_lot ? <bdi>{l.supplier_lot}</bdi> : '—')}
    {fact(t('Arrived', 'آمد'), <bdi>{factoryTime(l.arrived_at)}</bdi>)}
   </>)}
   <Note tone={l.cancelled_at ? 'bad' : 'warn'}>{l.cancelled_at ? `${t('Cancelled', 'منسوخ')}${l.cancel_reason ? `: ${l.cancel_reason}` : ''}` : t('The inspector records the report, then the supervisor decides.', 'معائنہ کار رپورٹ درج کرے، پھر سپروائزر فیصلہ کرے۔')}</Note>
   {state.orders.some(o => o.id === l.purchase_order_id) && <button type="button" className="button pb-quiet" onClick={() => select(`order:${l.purchase_order_id}`)}>{t('Open the purchase order and rate the supplier', 'خریداری آرڈر کھولیں اور سپلائر کی ریٹنگ دیں')}</button>}
  </article>;
 };
 const matches = suppliers.filter(s => (category === 'all' || s.categories.includes(category)) && [s.name, s.contact_name, s.city, s.email].join(' ').toLowerCase().includes(search.toLowerCase()));

 const portal = <a className="button" href="#/supplier" target="_blank" rel="noreferrer"><ExternalLink size={18} />{t('Open supplier registration portal', 'سپلائر رجسٹریشن پورٹل کھولیں')}</a>;
 // Admins bring a supplier list the factory already keeps in Excel in from a file (ImportLists.tsx).
 const bringIn = member.admin ? <a className="button" href="#/import/suppliers"><FileSpreadsheet size={18} aria-hidden="true" />{t('Bring in suppliers from Excel', 'ایکسل سے سپلائرز لائیں')}</a> : null;
 const col = COLUMNS.find(c => c.stage === stage)!, inStage = count(stage);
 const rows = items.filter(i => i.stage === stage && pass(i)).sort((a, b) => a.rank - b.rank || a.when - b.when);
 const filtered = chip !== 'all' || !!supplierFilter;
 // A new factory has no approved supplier yet: a price request would reach no one, so the empty list points to Suppliers first.
 const noSuppliers = directoryAllowed && loadedOk && !suppliers.some(s => s.status === 'approved');
 const boardEmpty = !items.length && !filtered;
 return <div className="erp-workspace pb">
  <div className="pb-bar"><div className="live-segments" role="group" aria-label={t('Procurement views', 'خریداری کے حصے')}>{buyingAllowed && <button aria-pressed={view === 'board'} onClick={() => goView('board')}>{t('Buying', 'خریداری')}</button>}{directoryAllowed && <button aria-pressed={view === 'suppliers'} onClick={() => goView('suppliers')}>{t('Suppliers', 'سپلائرز')}</button>}{buyingAllowed && <button aria-pressed={view === 'tracking'} onClick={() => goView('tracking')}>{t('Tracking', 'ٹریکنگ')}</button>}{!buyingAllowed && can(member, 'receive') && <button aria-pressed={view === 'incoming'} onClick={() => goView('incoming')}><Truck size={18} />{t('Incoming stock', 'آنے والا اسٹاک')}</button>}</div></div>
  {error && <p className="live-error" role="alert">{fromServer(error)}<button className="live-text-button" onClick={() => void load()}>{t('Retry', 'دوبارہ کوشش کریں')}</button></p>}{notice && <p className="live-success" role="status">{notice}</p>}{missing && <p className="live-warning" role="status">{t('This record is no longer here. It may have finished or been removed.', 'یہ ریکارڈ اب یہاں نہیں۔ ہو سکتا ہے مکمل ہو گیا ہو یا ہٹا دیا گیا ہو۔')}<button type="button" className="live-text-button" onClick={() => setMissing(false)}>{t('Dismiss', 'ہٹائیں')}</button></p>}{loading && <p role="status">{t('Loading procurement…', 'خریداری کی تفصیلات لوڈ ہو رہی ہیں…')}</p>}
  {view === 'board' && buyingAllowed && !loading && <SplitView label={col.name} tabsLabel={t('Buying stages', 'خریداری کے مراحل')}
   tabs={COLUMNS.map(c => ({ id: c.stage, label: c.tab, count: count(c.stage) }))} tab={stage} onTab={v => goStage(v as Stage)}
   head={<section className="live-panel pb-head">
    <div className="pb-head-text"><p className="pb-next">{stage === 'rfq' && !inStage && noSuppliers ? t('First approve a supplier, then ask for prices.', 'پہلے کسی سپلائر کی منظوری دیں، پھر قیمت پوچھیں۔') : col.next}</p>
     {stage === 'po' && <p className="pb-next">{t('Current', 'موجودہ')}: {t(`${inStage} awaiting dispatch`, `${inStage} روانگی کے منتظر`)}{orderTotal !== null && <>{comma}{t('All time', 'تمام وقت')}: {t(`${orderTotal} purchase order${orderTotal === 1 ? '' : 's'}`, `${orderTotal} خریداری آرڈر`)}</>}</p>}</div>
    <div className="pb-head-actions">
     {/* With no price request yet, the empty list carries this button instead. */}
     {stage === 'rfq' && canAct && inStage > 0 && <button type="button" className="button primary" onClick={() => select('new')}><Plus size={18} aria-hidden="true" />{t('Ask for prices', 'قیمت پوچھیں')}</button>}
     {/* Nothing on the board yet: no filter to offer. */}
     {!boardEmpty && <button type="button" className="button" aria-pressed={filtered} onClick={() => setFiltersOpen(true)}><SlidersHorizontal size={18} aria-hidden="true" />{filtered ? t('Filter on', 'فلٹر لگا ہے') : t('Filter', 'فلٹر')}</button>}
    </div>
   </section>}
   onRefresh={() => void load()}
   items={rows.map(i => ({ id: i.key, title: i.title, meta: i.meta, text: i.text, figure: i.figure, status: tag(i.word) }))}
   selectedId={sel} onSelect={next => next ? select(next) : close()} renderDetail={record}
   empty={error ? '' : inStage ? t('Nothing matches these filters.', 'ان فلٹرز سے کوئی مطابقت نہیں۔') : stage === 'rfq' && noSuppliers ? t('No approved suppliers yet. Suppliers sign up on the supplier portal; approve them under Suppliers, then ask them for prices here.', 'ابھی کوئی منظور شدہ سپلائر نہیں۔ سپلائر، سپلائر پورٹل پر رجسٹر ہوتے ہیں؛ سپلائرز میں ان کی منظوری دیں، پھر یہاں ان سے قیمت پوچھیں۔') : t(EMPTY[stage].en, EMPTY[stage].ur)}
   emptyAction={stage === 'rfq' && !inStage && noSuppliers ? <button type="button" className="button primary" onClick={() => goView('suppliers')}><UsersRound size={18} aria-hidden="true" />{t('Open Suppliers', 'سپلائرز کھولیں')}</button> : stage === 'rfq' && canAct && !inStage ? <button type="button" className="button primary" onClick={() => select('new')}><Plus size={18} aria-hidden="true" />{t('Ask for prices', 'قیمت پوچھیں')}</button> : filtered && inStage ? <button type="button" className="button" onClick={() => { setChip('all'); setSupplierFilter(''); }}>{t('Show all', 'سب دکھائیں')}</button> : undefined}
   emptyDetail={t('Choose a record from the list.', 'فہرست سے کوئی ریکارڈ چنیں۔')} />}
  {view === 'board' && buyingAllowed && <Sheet open={filtersOpen} title={t('Filter', 'فلٹر')} onClose={() => setFiltersOpen(false)}><div className="pb-filter-options"><button className="button" aria-pressed={chip === 'all'} onClick={() => setChip('all')}>{t('All', 'سب')}</button><button className="button" aria-pressed={chip === 'mine'} onClick={() => setChip('mine')}>{t('Needs my action', 'میرے عمل کا منتظر')}</button><button className="button" aria-pressed={chip === 'overdue'} onClick={() => setChip('overdue')}>{t('Overdue', 'تاخیر شدہ')}</button><Field>{t('Supplier', 'سپلائر')}<select value={supplierFilter} onChange={e => setSupplierFilter(e.target.value)}><option value="">{t('All suppliers', 'تمام سپلائرز')}</option>{supplierNames.map(name => <option key={name}>{name}</option>)}</select></Field></div></Sheet>}
  {view === 'suppliers' && directoryAllowed && <>
   <section className="live-panel pb-directory">
    <div className="yf-head"><div><h2>{t('Supplier directory', 'سپلائر ڈائریکٹری')}</h2><p>{t('Registered suppliers by yarn category. The purchase manager approves them before they can bid.', 'دھاگے کی اقسام کے مطابق رجسٹرڈ سپلائرز۔ بولی سے پہلے خریداری مینیجر انہیں منظور کرتا ہے۔')}</p></div>{suppliers.length > 0 && portal}{suppliers.length > 0 && bringIn}</div>
    <div className="live-fields erp-filters"><Field>{t('Yarn category', 'دھاگے کی قسم')}<select value={category} onChange={e => setCategory(e.target.value)}><option value="all">{t('All categories', 'تمام اقسام')}</option>{categories.map(c => <option value={c.id} key={c.id}>{title(c.id)}</option>)}</select></Field><Field>{t('Search suppliers', 'سپلائر تلاش کریں')}<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t('Company, contact, city', 'کمپنی، رابطہ، شہر')} /></Field></div>
    {!loading && !error && !suppliers.length && <EmptyState message={t('Share the registration portal link with your suppliers.', 'اپنے سپلائرز کو رجسٹریشن پورٹل کا لنک دیں۔')} emptyIso="people" action={<>{portal}{bringIn}</>} />}
    {suppliers.length > 0 && !matches.length && <p className="live-muted">{t('No supplier matches this search.', 'اس تلاش سے کوئی سپلائر نہیں ملا۔')}</p>}
    <div className="erp-records">{matches.map(s => <article className="erp-record" key={s.id} id={`pb-supplier-${s.id}`}><div className="erp-record-head"><div className="pb-record-title"><span className="pb-chip-icon"><Building2 aria-hidden="true" /></span><div><h3>{s.name}</h3><p>{s.contact_name}{s.city ? ', ' + s.city : ''}</p></div></div><span className={`erp-status is-${s.status}`}>{t({pending:'Pending',approved:'Approved',rejected:'Rejected',suspended:'Suspended'}[s.status] ?? s.status, {pending:'زیرِ التوا',approved:'منظور',rejected:'مسترد',suspended:'معطل'}[s.status])}</span></div><p className="live-muted">{s.categories.map(title).join(', ')}</p><StarSummary rating={s.rating} /><div className="live-actions"><a className="button" href={`tel:${s.phone}`}><Phone size={18} />{t('Call', 'کال کریں')} <bdi>{s.phone}</bdi></a><a className="button" href={`mailto:${encodeURIComponent(s.email)}`}><Mail size={18} />{s.email}</a>{s.website && <a className="button" href={s.website} target="_blank" rel="noreferrer">{t('Website', 'ویب سائٹ')}<ExternalLink size={16} /></a>}</div>{s.source_url && <p className="live-muted"><a href={s.source_url} target="_blank" rel="noreferrer">{t('Published contact source', 'شائع شدہ رابطے کا ذریعہ')}</a>{s.source_checked_at ? ', ' + factoryTime(s.source_checked_at) : ''}</p>}
     {member.admin && s.status === 'rejected' && (open === 'reopen:' + s.id ? <ReinstateSupplier supplier={s} onSaved={saved} onCancel={() => setOpen('')} /> : <button className="button" onClick={() => setOpen('reopen:' + s.id)}>{t('Reopen supplier', 'سپلائر دوبارہ کھولیں')}</button>)}
     {(member.role === 'purchase_manager' || member.admin) && s.status === 'approved' && (open === 'rate:' + s.id ? <RateSupplier member={member} supplier={s} onSaved={saved} onCancel={() => setOpen('')} /> : <button className="button" onClick={() => setOpen('rate:' + s.id)}><Star size={18} />{t('Rate supplier', 'سپلائر کی ریٹنگ دیں')}</button>)}
     {(member.role === 'purchase_manager' || member.admin) && SUPPLIER_MOVES[s.status].length > 0 && (open === 'review:' + s.id ? <SupplierReview supplier={s} admin={member.admin} categories={categories} onSaved={saved} onCancel={() => setOpen('')} /> : <button className="button" onClick={() => setOpen('review:' + s.id)}><ShieldCheck size={18} />{t('Review supplier access', 'سپلائر رسائی کا جائزہ لیں')}</button>)}
     {(member.role === 'purchase_manager' || member.admin) && (open === 'profile:' + s.id ? <SupplierProfileForm member={member} supplier={s} categories={categories} onSaved={saved} onCancel={() => setOpen('')} /> : <button className="button" onClick={() => setOpen('profile:' + s.id)}><Pencil size={18} />{t('Edit profile', 'پروفائل میں ترمیم')}</button>)}
     {/* An approved supplier brought in from a list, or approved, gets its portal login here (server/portal-access.mjs). */}
     {canGivePortalAccess('supplier', s, member) && <button className="button" aria-expanded={open === 'portal:' + s.id} onClick={() => setOpen(open === 'portal:' + s.id ? '' : 'portal:' + s.id)}><KeyRound size={18} />{t('Portal login', 'پورٹل لاگ اِن')}</button>}
     {open === 'portal:' + s.id && <PortalAccess kind="supplier" record={s} member={member} />}
     <button className="button" aria-expanded={open === 'detail:' + s.id} onClick={() => setOpen(open === 'detail:' + s.id ? '' : 'detail:' + s.id)}><ClipboardList size={18} />{t('Supplier details', 'سپلائر کی تفصیلات')}</button>
     {open === 'detail:' + s.id && <SupplierDetails member={member} supplierId={s.id} />}
    </article>)}</div>
   </section>
  </>}
  {view === 'tracking' && buyingAllowed && <ShipmentTracking member={member} focusId={trackTarget} onMissing={() => setMissing(true)} />}
  {view === 'incoming' && !buyingAllowed && <IncomingStock member={member} onInventoryChanged={onInventoryChanged} stockBatches={stockBatches} />}
 </div>;
}
// Mirrors the server: pending→approved|rejected, approved↔suspended; rejected is final.
const SUPPLIER_MOVES: Record<string, string[]> = { pending: ['approved', 'rejected'], approved: ['suspended'], suspended: ['approved'], rejected: [] };
function SupplierReview({ supplier, admin, categories, onSaved, onCancel }: { supplier: Supplier; admin: boolean; categories: SupplierCategory[]; onSaved: () => Promise<void>; onCancel: () => void }) {
 const { t } = useLanguage(); const moves = SUPPLIER_MOVES[supplier.status]; const [status, setStatus] = useKeptDraft(`procurement.review:${supplier.id}/status`, moves[0]), [reason, setReason] = useKeptDraft(`procurement.review:${supplier.id}/reason`, ''), [intervention, setIntervention] = useKeptDraft(`procurement.review:${supplier.id}/intervention`, ''), [selected, setSelected] = useKeptDraft(`procurement.review:${supplier.id}/selected`, supplier.categories);
 return <AsyncForm title={t('Review supplier access', 'سپلائر رسائی کا جائزہ لیں')} detail={supplier.name} submit={t('Save decision', 'فیصلہ محفوظ کریں')} kept={`procurement.review:${supplier.id}`} onCancel={onCancel} note={t('Access changes end existing supplier sessions. Past bids and dispatches stay in the audit history.', 'رسائی کی تبدیلی سے موجودہ سپلائر سیشن ختم ہو جائیں گے۔ پرانی بولیاں اور روانگی ہسٹری میں رہیں گی۔')} onSubmit={async () => { await api('/erp/suppliers/review', { id: supplier.id, version: supplier.version, status, reason, categories: selected, ...(admin ? { interventionReason: intervention } : {}) }); await onSaved(); }}>
  <Field>{t('Decision', 'فیصلہ')}<select value={status} onChange={e => setStatus(e.target.value)}>{moves.map(m => <option value={m} key={m}>{m === 'approved' ? t('Approve access', 'رسائی منظور کریں') : m === 'rejected' ? t('Reject registration', 'رجسٹریشن مسترد کریں') : t('Suspend access', 'رسائی معطل کریں')}</option>)}</select></Field><CategoryPicker categories={categories} value={selected} onChange={setSelected} /><Field>{status === 'approved' ? t('Verification details (optional)', 'تصدیق کی تفصیلات (اختیاری)') : t('Verification details / reason', 'تصدیق کی تفصیلات / وجہ')}<textarea value={reason} onChange={e => setReason(e.target.value)} minLength={5} maxLength={1000} required={status !== 'approved'} /></Field>{admin && <Field>{t('Why you are acting for this role', 'آپ اس کردار کی جگہ کیوں کام کر رہے ہیں')}<textarea value={intervention} onChange={e => setIntervention(e.target.value)} minLength={5} maxLength={1000} required /></Field>}{status === 'approved' && <label className="erp-confirm"><input type="checkbox" required />{t('I verified the company, contact and selected yarn categories.', 'میں نے کمپنی، رابطے اور منتخب اقسام کی تصدیق کی ہے۔')}</label>}
 </AsyncForm>;
}
// Half-star precision: the number shows one decimal, the stars round to the nearest half.
export function StarMeter({ value, label }: { value: number; label: string }) {
 const half = Math.round(value * 2) / 2;
 return <span className="erp-stars" role="img" aria-label={label}>{[0, 1, 2, 3, 4].map(i => <span className="erp-star" key={i} aria-hidden="true"><Star size={18} /><span className="erp-star-fill" style={{ width: `${Math.min(1, Math.max(0, half - i)) * 100}%` }}><Star size={18} /></span></span>)}</span>;
}
export function StarSummary({ rating }: { rating: SupplierRating | null }) {
 const { t } = useLanguage();
 if (!rating) return <p className="erp-rating live-muted">{t('No ratings yet', 'ابھی کوئی ریٹنگ نہیں')}</p>;
 const label = t(`${rating.average.toFixed(1)} out of 5 from ${rating.count} ratings`, `5 میں سے ${rating.average.toFixed(1)}، ${rating.count} ریٹنگز`);
 return <p className="erp-rating"><StarMeter value={rating.average} label={label} /><strong>{rating.average.toFixed(1)}</strong><span className="live-muted">({rating.count})</span></p>;
}
const CRITERIA = [
 { key: 'delivery', en: 'Delivery (on time, as promised)', ur: 'ترسیل (وقت پر، وعدے کے مطابق)' },
 { key: 'quality', en: 'Product quality', ur: 'مصنوعات کا معیار' },
 { key: 'terms', en: 'Following agreed terms', ur: 'طے شدہ شرائط کی پابندی' },
] as const;
type Criterion = typeof CRITERIA[number]['key'];
function RateSupplier({ member, supplier, onSaved, onCancel }: { member: Member; supplier: Supplier; onSaved: (message?: string) => Promise<void>; onCancel: () => void }) {
 const { t } = useLanguage(); const [id] = useKeptRequestId(`procurement.rate:${supplier.id}/requestId`);
 const [scores, setScores] = useKeptDraft<Record<Criterion, number>>(`procurement.rate:${supplier.id}/scores`, { delivery: 0, quality: 0, terms: 0 }), [hover, setHover] = useState<Partial<Record<Criterion, number>>>({});
 const [comment, setComment] = useKeptDraft(`procurement.rate:${supplier.id}/comment`, ''), [intervention, setIntervention] = useKeptDraft(`procurement.rate:${supplier.id}/intervention`, '');
 return <AsyncForm title={t('Rate supplier', 'سپلائر کی ریٹنگ دیں')} detail={supplier.name} submit={t('Save rating', 'ریٹنگ محفوظ کریں')} kept={`procurement.rate:${supplier.id}`} onCancel={onCancel} note={t('Ratings stay in the supplier history and cannot be edited afterwards.', 'ریٹنگ سپلائر کی تاریخ میں محفوظ رہے گی اور بعد میں بدلی نہیں جا سکتی۔')} onSubmit={async () => {
  if (CRITERIA.some(c => !scores[c.key])) throw new Error(t('Rate delivery, quality and terms before saving.', 'محفوظ کرنے سے پہلے ڈیلیوری، معیار اور شرائط کی ریٹنگ دیں۔'));
  await api('/erp/suppliers/ratings', { id, supplierId: supplier.id, ...scores, comment, ...(intervention ? { interventionReason: intervention } : {}) });
  await onSaved(t('Rating saved.', 'ریٹنگ محفوظ ہو گئی۔'));
 }}>
  {CRITERIA.map(c => { const shown = hover[c.key] ?? scores[c.key]; return <fieldset className="erp-rating-row" key={c.key} onPointerLeave={() => setHover(h => ({ ...h, [c.key]: undefined }))}>
   <legend>{t(c.en, c.ur)}</legend>
   <div className="erp-rating-stars">{[1, 2, 3, 4, 5].map(n => <button type="button" key={n} className={`erp-star-button${n <= shown ? ' is-on' : ''}`} aria-label={t(`${n} of 5 stars`, `5 میں سے ${n} ستارے`)} aria-pressed={scores[c.key] === n} onPointerEnter={() => setHover(h => ({ ...h, [c.key]: n }))} onClick={() => setScores(s => ({ ...s, [c.key]: n }))}><Star size={28} /></button>)}</div>
  </fieldset>; })}
  <Field>{t('Comment (optional)', 'تبصرہ (اختیاری)')}<textarea value={comment} onChange={e => setComment(e.target.value)} maxLength={500} /></Field>
  <InterventionField member={member} owners={['purchase_manager']} value={intervention} onChange={setIntervention} />
 </AsyncForm>;
}
function SupplierProfileForm({ member, supplier, categories, onSaved, onCancel }: { member: Member; supplier: Supplier; categories: SupplierCategory[]; onSaved: (message?: string) => Promise<void>; onCancel: () => void }) {
 const { t } = useLanguage(); const [contactName, setContactName] = useKeptDraft(`procurement.profile:${supplier.id}/contactName`, supplier.contact_name), [phone, setPhone] = useKeptDraft(`procurement.profile:${supplier.id}/phone`, supplier.phone), [city, setCity] = useKeptDraft(`procurement.profile:${supplier.id}/city`, supplier.city), [website, setWebsite] = useKeptDraft(`procurement.profile:${supplier.id}/website`, supplier.website), [selected, setSelected] = useKeptDraft(`procurement.profile:${supplier.id}/selected`, supplier.categories), [intervention, setIntervention] = useKeptDraft(`procurement.profile:${supplier.id}/intervention`, '');
 return <AsyncForm title={t('Edit supplier profile', 'سپلائر پروفائل میں ترمیم')} detail={supplier.name} submit={t('Save profile', 'پروفائل محفوظ کریں')} kept={`procurement.profile:${supplier.id}`} onCancel={onCancel} note={t('Changing the profile does not change the supplier’s access.', 'پروفائل بدلنے سے سپلائر کی رسائی نہیں بدلتی۔')} onSubmit={async () => { await api('/erp/suppliers/profile', { id: supplier.id, version: supplier.version, contactName, phone, city, website, categories: selected, ...(intervention ? { interventionReason: intervention } : {}) }); await onSaved(t('Profile saved.', 'پروفائل محفوظ ہو گیا۔')); }}>
  <Field>{t('Contact name', 'رابطہ کار')}<input value={contactName} onChange={e => setContactName(e.target.value)} minLength={2} maxLength={80} required /></Field>
  <Field>{t('Phone (with country code)', 'فون (ملک کے کوڈ کے ساتھ)')}<input dir="ltr" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} required /></Field>
  <Field>{t('City', 'شہر')}<input value={city} onChange={e => setCity(e.target.value)} maxLength={100} /></Field>
  <Field>{t('Website', 'ویب سائٹ')}<input dir="ltr" type="url" value={website} onChange={e => setWebsite(e.target.value)} maxLength={500} /></Field>
  <CategoryPicker categories={categories} value={selected} onChange={setSelected} />
  <InterventionField member={member} owners={['purchase_manager']} value={intervention} onChange={setIntervention} />
 </AsyncForm>;
}
interface SupplierDetail {
 ratings: { id: string; rating: number; delivery: number | null; quality: number | null; terms: number | null; feedback: string; created_by_name: string | null; created_at: number; void_reason: string | null; voided_at: number | null }[];
 performance: { qcPassRate: number | null; onTimeRate: number | null; claims: { return: number; replacement: number; claim: number } };
}
function SupplierDetails({ member, supplierId }: { member: Member; supplierId: string }) {
 const { t, fromServer } = useLanguage(); const [detail, setDetail] = useState<SupplierDetail | null>(null), [error, setError] = useState(''), [version, setVersion] = useState(0);
 useEffect(() => { let alive = true; api<SupplierDetail>('/erp/suppliers/' + supplierId).then(d => { if (alive) setDetail(d); }).catch(e => { if (alive) setError(errorMessage(e)); }); return () => { alive = false; }; }, [supplierId, version]);
 if (error) return <p className="live-error" role="alert">{fromServer(error)}</p>;
 if (!detail) return <p className="live-muted" role="status">{t('Loading supplier details…', 'سپلائر کی تفصیلات لوڈ ہو رہی ہیں…')}</p>;
 const pct = (value: number | null) => value === null ? t('No data yet', 'ابھی ڈیٹا نہیں') : `${Math.round(value * 100)}%`, p = detail.performance;
 return <div className="erp-bid">
  <h4>{t('Performance', 'کارکردگی')}</h4>
  <dl className="erp-facts"><div><dt>{t('QC pass rate', 'QC پاس ریٹ')}</dt><dd>{pct(p.qcPassRate)}</dd></div><div><dt>{t('On-time arrivals', 'وقت پر پہنچنے کی شرح')}</dt><dd>{pct(p.onTimeRate)}</dd></div><div><dt>{t('Returns / replacements / claims', 'واپسی / متبادل / دعوے')}</dt><dd>{p.claims.return} / {p.claims.replacement} / {p.claims.claim}</dd></div></dl>
  <h4>{t('Ratings and feedback', 'ریٹنگز اور رائے')}</h4>
  {!detail.ratings.length && <p className="live-muted">{t('No ratings yet', 'ابھی کوئی ریٹنگ نہیں')}</p>}
  <ul>{detail.ratings.map((r, i) => <li key={i}><span style={r.void_reason ? { textDecoration: 'line-through' } : undefined}><strong>{r.rating}/5</strong>, {factoryTime(r.created_at)}{r.created_by_name ? ', ' + r.created_by_name : ''}{r.delivery !== null && <span className="live-muted">, {t('Delivery', 'ترسیل')} {r.delivery}, {t('Quality', 'معیار')} {r.quality}, {t('Terms', 'شرائط')} {r.terms}</span>}{r.feedback && <span className="erp-multiline">{r.feedback}</span>}</span>{r.void_reason ? <span className="live-muted">, {t('Voided', 'منسوخ')}: {r.void_reason}</span> : (member.role === 'purchase_manager' || member.admin) && <Correction member={member} label={t('Void this rating', 'یہ ریٹنگ منسوخ کریں')} title={t('Void this rating', 'یہ ریٹنگ منسوخ کریں')} effect={t('The rating stays on record struck through and no longer counts in the supplier average.', 'ریٹنگ ریکارڈ میں کٹی ہوئی رہے گی اور سپلائر کی اوسط میں شامل نہیں ہوگی۔')} submit={t('Void rating', 'ریٹنگ منسوخ کریں')} owners={['purchase_manager']} path="/erp/suppliers/ratings/void" payload={() => ({ ratingId: r.id })} onSaved={async () => setVersion(v => v + 1)} />}</li>)}</ul>
 </div>;
}
function ReinstateSupplier({ supplier, onSaved, onCancel }: { supplier: Supplier; onSaved: (message?: string) => Promise<void>; onCancel: () => void }) {
 const { t } = useLanguage(); const [reason, setReason] = useKeptDraft(`procurement.reinstate:${supplier.id}/reason`, '');
 return <AsyncForm title={t('Reopen this supplier', 'یہ سپلائر دوبارہ کھولیں')} detail={supplier.name} submit={t('Move back to pending', 'زیر التواء میں واپس لائیں')} kept={`procurement.reinstate:${supplier.id}`} onCancel={onCancel} note={t('Back to pending, then approve again before it can bid. Only an admin can do this.', 'زیر التواء میں واپس، پھر بولی سے پہلے دوبارہ منظور کریں۔ یہ صرف ایڈمن کر سکتا ہے۔')}
  onSubmit={async () => { await api('/erp/suppliers/review', { id: supplier.id, status: 'pending', version: supplier.version, reason }); await onSaved(t('Supplier moved back to pending.', 'سپلائر زیر التواء میں واپس ہو گیا۔')); }}>
  <Field>{t('Reason', 'وجہ')}<textarea value={reason} onChange={e => setReason(e.target.value)} minLength={5} maxLength={1000} required /></Field>
 </AsyncForm>;
}
function BidDecision({ member, bid, rfq, accepting, onSaved, onCancel }: { member: Member; bid: SupplierBid; rfq: ProcurementRfq; accepting: boolean; onSaved: (message?: string) => Promise<void>; onCancel: () => void }) {
 const { t } = useLanguage(); const [reason, setReason] = useKeptDraft(`procurement.bid:${bid.id}/reason`, ''), [intervention, setIntervention] = useKeptDraft(`procurement.bid:${bid.id}/intervention`, '');
 return <AsyncForm title={accepting ? t('Accept this supplier bid', 'اس سپلائر کی بولی منظور کریں') : t('Reject this bid', 'یہ بولی مسترد کریں')} detail={bid.supplier_name} submit={accepting ? t('Accept and create purchase order', 'منظور کریں اور خریداری آرڈر بنائیں') : t('Confirm rejection', 'مسترد کرنے کی تصدیق کریں')} kept={`procurement.bid:${bid.id}`} onCancel={onCancel} note={accepting ? t('Only one bid can win this price request. The accepted rate, terms and delivery date are preserved.', 'اس درخواست میں صرف ایک بولی منظور ہو سکتی ہے۔ منظور شدہ قیمت، شرائط اور ترسیل کی تاریخ محفوظ رہیں گی۔') : undefined} onSubmit={async () => {
  let answer: { pendingApproval?: boolean };
  try { answer = await api<{ pendingApproval?: boolean }>(accepting ? '/erp/bids/award' : '/erp/bids/reject', { id: bid.id, version: bid.version, ...(accepting ? {} : { reason }), ...(intervention ? { interventionReason: intervention } : {}) }); }
  catch (error) {
   // Pressed again after a lost answer: the server refuses a second rejection. Say it is done instead of the refusal.
   const now = accepting ? null : await api<ProcurementState>('/erp/procurement').catch(() => null);
   if (now?.bids.some(x => x.id === bid.id && x.status === 'rejected')) { await onSaved(t('This bid is rejected. The supplier sees the reason.', 'یہ بولی مسترد ہو گئی۔ سپلائر وجہ دیکھ سکتا ہے۔')); return; }
   throw error;
  }
  await onSaved(answer.pendingApproval ? t('Sent to the admin for approval. The purchase order is created once approved.', 'منظوری کے لیے ایڈمن کو بھیج دیا گیا۔ منظوری کے بعد خریداری آرڈر بنے گا۔') : undefined); }}>
  {accepting ? <label className="erp-confirm"><input type="checkbox" required />{t('I accept this bid revision and its commercial terms.', 'میں اس بولی کی ترمیم اور تجارتی شرائط قبول کرتا ہوں۔')}</label> : <Field>{t('Rejection reason', 'مسترد کرنے کی وجہ')}<textarea value={reason} onChange={e => setReason(e.target.value)} minLength={5} maxLength={1000} required /></Field>}
  <InterventionField member={member} owners={['purchase_manager']} value={intervention} onChange={setIntervention} />
 </AsyncForm>;
}
// Publish, close and cancel are one small form each, so every purchasing write asks admins for the intervention reason.
function RfqStep({ member, kind, rfq, onSaved }: { member: Member; kind: 'publish' | 'close' | 'cancel'; rfq: ProcurementRfq; onSaved: () => Promise<void> }) {
 const { t } = useLanguage(); const [shown, setShown] = useKeptDraft(`procurement.${kind}:${rfq.id}/shown`, kind === 'publish'), [reason, setReason] = useKeptDraft(`procurement.${kind}:${rfq.id}/reason`, ''), [intervention, setIntervention] = useKeptDraft(`procurement.${kind}:${rfq.id}/intervention`, '');
 if (!shown) return <button className="button" onClick={() => setShown(true)}>{kind === 'close' ? <Lock size={18} aria-hidden /> : <Ban size={18} aria-hidden />}{kind === 'close' ? t('Close bidding', 'بولی بند کریں') : t('Cancel price request', 'قیمت کی درخواست منسوخ کریں')}</button>;
 const titles = { publish: t('Publish to supplier portals', 'سپلائر پورٹلز پر شائع کریں'), close: t('Close bidding now', 'بولی ابھی بند کریں'), cancel: t('Cancel this price request', 'یہ قیمت کی درخواست منسوخ کریں') };
 const submits = { publish: t('Publish price request', 'قیمت کی درخواست شائع کریں'), close: t('Close bidding', 'بولی بند کریں'), cancel: t('Confirm cancellation', 'منسوخی کی تصدیق کریں') };
 return <AsyncForm title={titles[kind]} detail={kind === 'publish' ? t('This sends the price request to every currently approved supplier in this category. Published requirements cannot be edited.', 'یہ درخواست اس قسم کے ہر موجودہ منظور شدہ سپلائر کو ملے گی۔ شائع شدہ ضروریات تبدیل نہیں ہو سکتیں۔') : undefined} submit={submits[kind]} kept={`procurement.${kind}:${rfq.id}`} onCancel={kind === 'publish' ? undefined : () => setShown(false)}
  note={kind === 'publish' ? t('Delivered to supplier portal inboxes. Email notifications are not configured.', 'سپلائر پورٹل ان باکس میں پہنچایا جائے گا۔ ای میل اطلاعات ابھی ترتیب نہیں دی گئیں۔') : undefined}
  onSubmit={async () => { await api('/erp/rfqs/' + kind, { id: rfq.id, ...(kind === 'cancel' ? { reason } : {}), ...(intervention ? { interventionReason: intervention } : {}) }); await onSaved(); }}>
  {kind === 'publish' && <label className="erp-confirm"><input type="checkbox" required />{t('I checked the specifications, quantity and deadline.', 'میں نے تفصیلات، مقدار اور آخری تاریخ جانچ لی ہے۔')}</label>}
  {kind === 'cancel' && <Field>{t('Cancellation reason', 'منسوخی کی وجہ')}<textarea value={reason} onChange={e => setReason(e.target.value)} minLength={5} maxLength={1000} required /></Field>}
  <InterventionField member={member} owners={['purchase_manager']} value={intervention} onChange={setIntervention} />
 </AsyncForm>;
}
function QuantityForm({ member, order, onSaved, onCancel }: { member: Member; order: PurchaseOrder; onSaved: (message?: string) => Promise<void>; onCancel: () => void }) {
 const { t } = useLanguage(); const [qty, setQty] = useKeptDraft(`procurement.qty:${order.id}/qty`, String(order.quantity_milli / 1000)), [intervention, setIntervention] = useKeptDraft(`procurement.qty:${order.id}/intervention`, ''), [checked, setChecked] = useState(false), [edited, setEdited] = useState(false), fieldId = useId();
 // The same checks the server makes (positive, at most 3 decimals, different from today's quantity), shown when leaving the field.
 const problem = orderQuantityProblem(qty, order.quantity_milli), shownProblem = checked && problem ? t(problem[0], problem[1]) : undefined;
 return <AsyncForm title={t('Change order quantity', 'آرڈر کی مقدار تبدیل کریں')} detail={order.reference} submit={t('Save quantity', 'مقدار محفوظ کریں')} kept={`procurement.qty:${order.id}`} onCancel={onCancel} note={t('A large order waits for admin approval before the quantity changes.', 'بڑے آرڈر کی مقدار تبدیل ہونے سے پہلے ایڈمن کی منظوری درکار ہے۔')}
  onSubmit={async () => { if (problem) { setChecked(true); throw new Error(t(problem[0], problem[1])); }
   const answer = await api<{ pendingApproval?: boolean }>('/erp/orders/quantity', { id: order.id, version: order.version, quantityMilli: fixedInput(qty, 3, 'Quantity'), ...(intervention ? { interventionReason: intervention } : {}) });
   await onSaved(answer.pendingApproval ? t('Sent to the admin for approval. The quantity changes once approved.', 'منظوری کے لیے ایڈمن کو بھیج دیا گیا۔ منظوری کے بعد مقدار تبدیل ہو گی۔') : undefined); }}>
  <CheckedField id={fieldId} label={t('New quantity', 'نئی مقدار')} error={shownProblem} hint={t(`Now ${quantity(order.quantity_milli)} ${order.terms.unit}`, `ابھی ${quantity(order.quantity_milli)} ${order.terms.unit}`)}><input inputMode="decimal" autoComplete="off" value={qty} onChange={e => { setQty(e.target.value); setEdited(true); }} onBlur={() => { if (edited) setChecked(true); }} required /></CheckedField>
  <InterventionField member={member} owners={['purchase_manager']} value={intervention} onChange={setIntervention} />
 </AsyncForm>;
}

function BillOfLadingForm({ member, order, onSaved, onCancel }: { member: Member; order: PurchaseOrder; onSaved: (message?: string) => Promise<void>; onCancel: () => void }) {
 // The request id is kept with the typed number (22 Dec): a save whose answer was lost, pressed again after an idle
 // lock, sent a new id, which the server refused as "already on the order" although it had been saved.
 const { t } = useLanguage(); const [id] = useKeptRequestId(`procurement.bl:${order.id}/requestId`), [billOfLading, setBillOfLading] = useKeptDraft(`procurement.bl:${order.id}/billOfLading`, ''), [intervention, setIntervention] = useKeptDraft(`procurement.bl:${order.id}/intervention`, '');
 return <AsyncForm title={t('Attach bill of lading', 'بل آف لیڈنگ لگائیں')} detail={order.reference} submit={t('Save bill of lading', 'بل آف لیڈنگ محفوظ کریں')} kept={`procurement.bl:${order.id}`} onCancel={onCancel} note={t('Attach the shipment before registering its arrival for inspection.', 'معائنے کے لیے آمد درج کرنے سے پہلے مال کا بل آف لیڈنگ لگائیں۔')}
  onSubmit={async () => { await api('/erp/shipments', { id, orderId: order.id, billOfLading, ...(intervention ? { interventionReason: intervention } : {}) }); await onSaved(t('Bill of lading attached.', 'بل آف لیڈنگ لگا دیا گیا۔')); }}>
  <Field>{t('Bill of lading number', 'بل آف لیڈنگ نمبر')}<input value={billOfLading} onChange={e => setBillOfLading(e.target.value)} minLength={3} maxLength={100} required /></Field>
  <InterventionField member={member} owners={['purchase_manager']} value={intervention} onChange={setIntervention} />
 </AsyncForm>;
}
