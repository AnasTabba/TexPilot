import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { isolate } from './shared/bidi';
import { useForgetKept, useKeptDraft, useKeptRequestId } from './shared/kept-draft';
import { BadgeCheck, MessageCircle, Ban, ChartNoAxesCombined, CheckCheck, CheckCircle2, ClipboardList, Clock3, ExternalLink, FileSpreadsheet, FileText, PackageCheck, Pencil, Plus, Receipt, RefreshCw, RotateCcw, Send, Star, TriangleAlert, Truck, type LucideIcon } from 'lucide-react';
import { AnalyticsSection, BarList, ReportingPeriodLabel, StackedBar, firstCurrency, type BarRow, type ReportingPeriod, type Tone } from './AnalyticsKit';
import { AsyncForm, Field, errorMessage } from './shared/forms';
import { useLanguage } from './shared/i18n';
import { InterventionField, NextStep, ReasonField, SectionTabs, StatusTag, kg, money, moneyFigure } from './PortalCommon';
import { type StageIconName } from './iso/StageIcons';
import { SplitView, StepFlow } from './SplitView';
import { ActionBar, Sheet, Stat, StatRow, StatusTag as KitStatusTag, type StatusTone } from './shared/ui';
import { inventoryRequest, type Member } from './inventory-client';
import { factoryTime, fixedInput } from './erp-client';
import { InvoiceGenerator } from './InvoiceGenerator';
import { PortalAccess } from './PortalAccess';
import { BuyerRatingHistory, BuyerRatingSummary, RateBuyer } from './BuyerRating';
import { InvoiceDocument } from './InvoiceDocument';
import { invoiceDocData } from './invoice-pdf';
import { recentMaterial } from './quote-material';
import { DispatchIcons, DispatchSummary, FollowUp, PaymentPanel, QuoteSend, SaleFromQuote, Summary, amountOf, lastSale } from './sales-day';
import './sales.css';
import './sales-screens.css';
import './sales-ui.css';

type Buyer = { id: string; name: string; contact_name: string; email: string; phone: string; city: string; notes: string; status: string; version: number; created_at: number };
type Rfq = { id: string; buyer_id: string; buyer_name: string; reference: string; specifications: string; quantity_milli: number; unit: string; requested_delivery_at: number; payment_terms: string; status: string; state: string; created_at: number };
type Revision = { id: string; buyer_po_id: string; version: number; quantity_milli: number; unit: string; price_minor: number; currency: string; specifications: string; requested_delivery_at: number; payment_terms: string; credit_days: number; note: string; status: string; created_at: number };
type Invoice = { id: string; number: string; sales_order_id: string; buyer_id: string; buyer_name?: string; order_reference?: string; lines_json: string; subtotal_minor: number | null; tax_rate_bp: number | null; tax_minor: number | null; total_minor: number; currency: string; issued_at: number; due_at: number | null; payment_terms?: string; credit_days?: number; credited_minor: number; paid_minor: number; outstanding_minor: number; status: string; days_to_due: number | null; voided_at?: number | null; void_reason?: string | null; alerts: { id: string; kind: string; created_at: number }[] };
type CreditNote = { id: string; invoice_id: string; number: string; amount_minor: number; reason: string; created_at: number };
type InvoicePayment = { id: string; invoice_id: string; amount_minor: number; received_at: number; note: string; reversal_id: string | null; reversal_reason: string | null };
type SalesOrder = { id: string; revision_id: string; buyer_id: string; reference: string; status: string; terms_snapshot: string; created_at: number };
type SalesState = { buyers: Buyer[]; rfqs: Rfq[]; revisions: Revision[]; orders: SalesOrder[]; invoices: Invoice[]; creditNotes: CreditNote[]; products: { id: string; sku: string; name: string; product_type: string | null }[]; settings: { currency: string; tax_rate_bp: number };
  saleLines: { sales_order_id: string; product_id: string | null; product_name: string | null }[]; invoicePayments: InvoicePayment[]; factoryName: string };
type DispatchRecord = { id: string; sales_order_id: string; status: 'pending_approval' | 'approved' | 'on_hold' | 'dispatched' | 'delivered' | 'cancelled'; cancel_reason?: string | null; cancelled_at?: number | null; order_reference: string; buyer_name: string; product_name: string; lot_batch: string; quantity_milli: number; grams: number; hold_reason: string | null; approval_request_id: string | null; hold_notice_id: string | null; created_at: number; dispatched_at: number | null; delivered_at: number | null };
type StockQuery = { id: string; product_id: string; product_name: string; quantity_milli: number | null; buyer_rfq_id: string | null; question: string; status: string; available_grams: number | null; answer: string | null; created_at: number };
type Props = { member: Member; section: string; tab: string; id: string; navigate: (to: string) => void };
type BuyerSummary = { id: string; name: string; contact_name: string; email: string; phone: string; city: string; notes: string; version: number; status: string; credit_limit_minor: number | null; credit_limit_currency: string | null; sold: { unit: string; quantity_milli: number }[]; invoiced: { currency: string; total_minor: number; invoices: number }[]; outstanding: { currency: string; outstanding_minor: number }[]; overdue: { currency: string; overdue_minor: number }[]; next_due_at: number | null; days_left: number | null; credit_used_minor: number | null; over_limit: boolean };
type SalesSettings = { currency: string; tax_rate_bp: number; invoice_format: string; reminder_hours: number; credit_alert_days: number[] };
type Analytics = { period?: ReportingPeriod; byPeriod: { period: string; currency: string; totalMinor: number }[]; byBuyer: { buyer: string; currency: string; totalMinor: number }[]; byProduct: { product: string | null; currency: string; totalMinor: number }[]; paymentStatus: Record<string, number>; overdueByCurrency: { currency: string; overdueMinor: number }[] };

/** Sections this screen renders; LiveApp routes these to SalesScreens for the sales manager and admin. */
export { SALES_SECTIONS } from './screen-sections';

const owner = ['sales_manager'] as const;
/** The outcome of a save that moved to another section, shown there once (SalesScreens remounts with the route). */
let carriedNotice = '';
const dateInput = (time: number) => new Date(time + 5 * 60 * 60_000).toISOString().slice(0, 10);
const dateAtStart = (value: string) => Date.parse(value + 'T00:00:00+05:00');
const amountInput = (minor: number) => (minor / 100).toFixed(2);
const today = () => dateInput(Date.now());
const dueDate = (time: number | null) => time == null ? '—' : new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium' }).format(time);
const tabs: Record<string, { id: string; en: string; ur: string }[]> = {
  buyers: [{ id: 'pending', en: 'To approve', ur: 'منظوری کے لیے' }, { id: 'active', en: 'Buyers', ur: 'خریدار' }, { id: 'all', en: 'All', ur: 'سب' }, { id: 'settings', en: 'Settings', ur: 'ترتیبات' }],
  'buyer-rfqs': [{ id: 'open', en: 'To quote', ur: 'قیمت دینے کے لیے' }, { id: 'quoted', en: 'Quoted', ur: 'قیمت دی گئی' }, { id: 'sold', en: 'Sold', ur: 'فروخت شدہ' }, { id: 'all', en: 'All', ur: 'سب' }],
  invoices: [{ id: 'owed', en: 'To collect', ur: 'وصولی کے لیے' }, { id: 'paid', en: 'Paid', ur: 'ادا شدہ' }, { id: 'all', en: 'All', ur: 'سب' }],
  'dispatch-requests': [{ id: 'pending_approval', en: 'Needs approval', ur: 'منظوری درکار' }, { id: 'all', en: 'All', ur: 'سب' }],
};
// Status moves the sales team can make, mirroring the supplier rules: pending is approved or rejected, approved can be suspended and reinstated, rejected is final.
type BuyerMove = { en: string; ur: string; options: [string, string, string][] };
const buyerMoves: Record<string, BuyerMove> = {
  pending: { en: 'Review buyer', ur: 'خریدار کی جانچ', options: [['active', 'Approve', 'منظور'], ['rejected', 'Reject', 'مسترد']] },
  active: { en: 'Suspend buyer', ur: 'خریدار معطل کریں', options: [['suspended', 'Suspend access', 'رسائی معطل کریں']] },
  suspended: { en: 'Reactivate buyer', ur: 'خریدار دوبارہ فعال کریں', options: [['active', 'Reactivate access', 'رسائی بحال کریں']] },
};
const termOptions = [
  ['payment_overdue', 'Payment overdue', 'ادائیگی کی مدت گزر گئی'],
  ['terms_not_met', 'Terms not met', 'شرائط پوری نہیں ہوئیں'],
  ['other', 'Other', 'دیگر'],
] as const;

const rfqStep = (state: string) => state === 'sold' ? 2 : state === 'quoted' || state === 'awaiting_buyer_approval' ? 1 : 0;

export function SalesScreens({ member, section, tab, id, navigate }: Props) {
  const { t, language, fromServer } = useLanguage();
  const [state, setState] = useState<SalesState | null>(null);
  const [dispatches, setDispatches] = useState<DispatchRecord[]>([]);
  const [queries, setQueries] = useState<StockQuery[]>([]);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [summaries, setSummaries] = useState<BuyerSummary[]>([]);
  const [salesSettings, setSalesSettings] = useState<SalesSettings | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState(() => { const carried = carriedNotice; carriedNotice = ''; return carried; });
  // The form that was open and what was typed in it are kept across an idle lock for the same person (kept-draft.ts).
  const [online, setOnline] = useState(navigator.onLine), [open, setOpen] = useKeptDraft('sales.open', '', value => !/^(more|more-dispatch|detail):/.test(value));
  const [intervention, setIntervention] = useKeptDraft('sales.intervention', ''), [running, setRunning] = useState('');
  // Set when a voided invoice's "issue corrected invoice" is used: the generator starts from that invoice's values.
  const [regenerateFrom, setRegenerateFrom] = useKeptDraft('sales.regenerate', '');
  const [from, setFrom] = useState(() => dateInput(Date.now() - 30 * 86400000)), [to, setTo] = useState(today);
  // All time by default, the same period Home shows, so the two screens read the same invoices (audit B7).
  const [allTime, setAllTime] = useState(true);
  const allowed = member.role === 'sales_manager' || member.role === 'admin';

  const load = useCallback(async () => {
    if (!allowed) return;
    setLoading(true);
    try {
      const next = await inventoryRequest<SalesState>('/erp/sales');
      setState(next);
      if (section === 'buyers' || section === 'analytics') setSummaries((await inventoryRequest<{ buyers: BuyerSummary[] }>('/erp/sales/buyers/summary')).buyers);
      if (section === 'buyers' && tab === 'settings' && member.admin) setSalesSettings((await inventoryRequest<{ settings: SalesSettings }>('/erp/sales/settings')).settings);
      if (section === 'buyer-rfqs') setQueries((await inventoryRequest<{ queries: StockQuery[] }>('/erp/stock/queries')).queries);
      if (section === 'dashboard' || section === 'dispatch-requests' || section === 'buyers') setDispatches((await inventoryRequest<{ dispatches: DispatchRecord[] }>('/erp/dispatch')).dispatches);
      if (section === 'analytics') {
        if (allTime) setAnalytics(await inventoryRequest<Analytics>('/erp/analytics/sales'));
        else {
          const start = dateAtStart(from), end = dateAtStart(to) + 24 * 60 * 60_000 - 1;
          if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) throw new Error('Choose a valid date range.');
          setAnalytics(await inventoryRequest<Analytics>(`/erp/analytics/sales?from=${start}&to=${end}`));
        }
      }
      setError('');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load sales records.'); }
    finally { setLoading(false); }
  }, [section, tab, from, to, allTime, allowed, member.admin]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const changed = () => setOnline(navigator.onLine);
    window.addEventListener('online', changed); window.addEventListener('offline', changed);
    return () => { window.removeEventListener('online', changed); window.removeEventListener('offline', changed); };
  }, []);

  // On a phone an opened record starts at the top of the page (SplitView).

  // A save that opens another section (an accepted quote's invoice) carries its message there: the page remounts.
  const saved = async (message: string, urdu: string, path?: string) => {
    setOpen(''); setRegenerateFrom(''); setNotice(t(message, urdu));
    if (path) { if (path.split('/')[0] !== section) carriedNotice = t(message, urdu); navigate(path); }
    await load();
  };
  const act = async (message: string, urdu: string, run: () => Promise<unknown>, path?: string) => { setError(''); await run(); await saved(message, urdu, path); };
  // Button actions: show the failure and block repeat clicks while one is running.
  const quick = async (key: string, ...args: Parameters<typeof act>) => {
    if (running) return;
    setRunning(key);
    try { await act(...args); } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'The change was not saved.';
      // A decision whose answer was lost, pressed again: the server says it is already decided. Read the records
      // again and say so in words; the record then shows its new status (22 Dec).
      if (message === 'This request was already decided. Reload.') { await load(); setNotice(t('This was already decided. It shows its status now.', 'اس کا فیصلہ پہلے ہو چکا ہے۔ اب اس کی حالت دکھائی دے رہی ہے۔')); }
      else setError(message);
    }
    finally { setRunning(''); }
  };
  const salesPost = (path: string, body: unknown) => inventoryRequest(`/erp/sales${path}`, body);
  // A new invoice opens its locked document straight away, where the PDF download is offered.
  const issueInvoice = async (body: unknown) => {
    const result = await salesPost('/invoices/generate', body) as { invoice: { id: string } };
    await saved(t('Invoice issued.', 'انوائس جاری ہو گئی۔'), 'انوائس جاری ہو گئی۔', 'invoices/' + result.invoice.id);
  };
  // A quote is saved and sent in one press (22 Dec); a send whose answer was lost replays the same draft by its request id.
  const sendQuote = async (rfq: Rfq, payload: Record<string, unknown>, send: boolean) => {
    const made = await salesPost('/quotes', payload) as { revision: { id: string } };
    if (send) await salesPost('/quotes/send', { id: made.revision.id, ...(payload.interventionReason ? { interventionReason: payload.interventionReason } : {}) });
    const price = money(payload.priceMinor as number, state?.settings.currency ?? 'PKR'), days = payload.creditDays as number;
    if (send) await saved(`Quote sent to ${rfq.buyer_name}: ${price} a ${rfq.unit}, ${days} days credit.`, `قیمت ${isolate(rfq.buyer_name)} کو بھیج دی گئی: ${isolate(price)} فی ${rfq.unit}، ${days} دن ادھار۔`);
    else await saved('Quote saved as a draft. Send it when ready.', 'قیمت مسودے میں محفوظ ہو گئی۔ تیار ہونے پر بھیجیں۔');
  };
  // The invoice for an accepted quote opens as soon as it is issued.
  const issueFromQuote = async (payload: Record<string, unknown>) => {
    const sale = await salesPost('/sales', payload) as { invoice: { id: string; number: string; total_minor: number; currency: string } };
    const total = money(sale.invoice.total_minor, sale.invoice.currency);
    await saved(`Invoice ${sale.invoice.number} issued for ${total}.`, `انوائس ${isolate(sale.invoice.number)} جاری ہو گئی: ${isolate(total)}۔`, 'invoices/' + sale.invoice.id);
  };
  const dispatchPost = (path: string, body: unknown) => inventoryRequest(`/erp/dispatch${path}`, body);
  const adminIntervention = (value: string) => member.role === 'admin' && value ? { interventionReason: value } : {};

  if (!allowed) return <section className="live-panel" role="alert"><h2>{t('Sales access required', 'فروخت کی رسائی درکار ہے')}</h2><p>{t('Ask an admin to open this screen for your role.', 'ایڈمن سے اپنے کردار کے لیے یہ صفحہ کھولنے کو کہیں۔')}</p></section>;
  if (loading && !state) return <p role="status">{t('Loading sales records…', 'فروخت کا ریکارڈ لوڈ ہو رہا ہے…')}</p>;
  if (!state && error) return <section className="live-panel"><p className="live-error" role="alert">{fromServer(error)}</p><button className="button" onClick={() => void load()}><RefreshCw size={18} aria-hidden="true" />{t('Retry', 'دوبارہ کوشش کریں')}</button></section>;
  if (!state) return null;
  const s: SalesState = state;

  const pendingBuyer = s.buyers.find(buyer => buyer.status === 'pending');
  const openRfq = s.rfqs.find(rfq => rfq.state === 'open');
  const pendingDispatch = dispatches.find(item => item.status === 'pending_approval');
  const overdue = new Map<string, number>();
  for (const invoice of s.invoices.filter(item => item.status === 'overdue')) overdue.set(invoice.currency, (overdue.get(invoice.currency) ?? 0) + invoice.outstanding_minor);
  // An unknown buyers tab (for example a stale link) falls back to the approval queue instead of an empty page.
  // Settings are admin-only: a sales manager opening buyers/settings by URL lands on the approval queue.
  const buyerTabs = member.admin ? tabs.buyers : tabs.buyers.filter(item => item.id !== 'settings');
  const currentTab = section === 'buyers' ? (buyerTabs.some(item => item.id === tab) ? tab : 'pending') : tab || (section === 'buyer-rfqs' ? 'open' : section === 'invoices' ? 'owed' : 'pending_approval');
  const alerts = s.invoices.flatMap(invoice => invoice.alerts.map(alert => ({ invoice, alert })));
  // Values for a corrected invoice: the voided invoice's buyer, material and the terms of its sales order.
  const regenPrefill = (() => {
    const source = s.invoices.find(invoice => invoice.id === regenerateFrom), order = source && s.orders.find(item => item.id === source.sales_order_id);
    if (!source || !order) return undefined;
    const terms = JSON.parse(order.terms_snapshot) as { quantity_milli: number; unit: string; price_minor: number; currency: string; payment_terms: string; credit_days: number; specifications: string; requested_delivery_at: number };
    return { buyerId: source.buyer_id, productId: s.saleLines.find(line => line.sales_order_id === order.id && line.product_id)?.product_id ?? '', quantity: String(terms.quantity_milli / 1000), unit: terms.unit,
      rate: (terms.price_minor / 100).toFixed(2), currency: terms.currency, paymentTerms: terms.payment_terms, creditDays: String(terms.credit_days), specifications: terms.specifications,
      delivery: dateInput(terms.requested_delivery_at), voidedNumber: source.number };
  })();

  const dashboardView = () => {
    const target: [string, string, string] = pendingBuyer ? ['buyers/' + pendingBuyer.id, 'Review pending buyer', 'زیرِ التوا خریدار کی جانچ کریں'] : openRfq ? ['buyer-rfqs/' + openRfq.id, 'Quote buyer request', 'خریدار کی درخواست کی قیمت دیں'] : pendingDispatch ? ['dispatch-requests/' + pendingDispatch.id, 'Review dispatch request', 'ڈسپیچ کی درخواست کی جانچ کریں'] : ['', 'No sales action is waiting', 'فروخت کا کوئی کام منتظر نہیں'];
    return <div className="erp-workspace">
      <NextStep tone={target[0] ? 'warn' : 'ok'} title={t(target[1], target[2])}
        reason={pendingBuyer?.name ?? openRfq?.reference ?? pendingDispatch?.order_reference ?? t('Buyer reviews, quotations and dispatch approvals appear here.', 'خریدار کی جانچ، قیمتیں اور ڈسپیچ کی منظوری یہاں دکھائی دیتی ہے۔')}
        action={target[0] ? <button className="button primary" onClick={() => navigate(target[0])}>{t('Open next item', 'اگلا کام کھولیں')}</button> : undefined} />
      <section className="live-panel"><h2>{t('Overdue invoices', 'مدت سے واجب انوائسز')}</h2>{overdue.size ? <ul className="erp-facts">{[...overdue].map(([currency, amount]) => <li key={currency}><span>{t('Outstanding', 'بقایا')}, {currency}</span><strong>{moneyFigure(amount, currency)}</strong></li>)}</ul> : <p>{t('No overdue invoice balance.', 'کوئی واجب انوائس بقایا نہیں۔')}</p>}</section>
      <section className="live-panel"><h2>{t('Sales at a glance', 'فروخت کا خلاصہ')}</h2><ul className="erp-facts">
        <li><span>{t('Buyers awaiting review', 'جانچ کے منتظر خریدار')}</span><strong>{s.buyers.filter(b => b.status === 'pending').length}</strong></li>
        <li><span>{t('Buyer requests to quote', 'قیمت کے منتظر خریدار کی درخواستیں')}</span><strong>{s.rfqs.filter(r => r.state === 'open').length}</strong></li>
        <li><span>{t('Invoices still owed', 'بقایا انوائسز')}</span><strong>{s.invoices.filter(i => i.outstanding_minor > 0).length}</strong></li>
      </ul></section>
    </div>;
  };

  const saveDecision = (buyer: BuyerSummary, status: string, reason: string, intervention: string) =>
    act(t('Buyer status saved.', 'خریدار کی حالت محفوظ ہوئی۔'), 'خریدار کی حالت محفوظ ہوئی۔', () => salesPost('/buyers/review', { id: buyer.id, status, version: buyer.version, ...(reason ? { reason } : {}), ...(intervention ? { interventionReason: intervention } : {}) }));
  const saveProfile = (buyer: BuyerSummary, fields: { contactName: string; phone: string; city: string; notes: string }, intervention: string) =>
    act(t('Buyer profile saved.', 'خریدار کا پروفائل محفوظ ہوا۔'), 'خریدار کا پروفائل محفوظ ہوا۔', () => salesPost('/buyers/profile', { id: buyer.id, version: buyer.version, ...fields, ...(intervention ? { interventionReason: intervention } : {}) }));

  // Material type: saved through the products route (not the sales route); the sales screen reloads so the generator sees it.
  const saveProductType = async (productId: string, productType: string | null, intervention: string) => {
    setError('');
    await inventoryRequest('/erp/products/type', { productId, productType, ...(intervention ? { interventionReason: intervention } : {}) });
    await load();
  };
  const saveReopen = (buyer: BuyerSummary, requestId: string, reason: string) =>
    act(t('Buyer reopened for review.', 'خریدار دوبارہ جانچ کے لیے کھول دیا گیا۔'), 'خریدار دوبارہ جانچ کے لیے کھول دیا گیا۔', () => salesPost('/buyers/reopen', { id: requestId, buyerId: buyer.id, version: buyer.version, reason }));

  // Lists keep their tab counts; each tab is a filter on the same records. A list is a split view (SplitView.tsx):
  // on a phone the opened record is its own page with Back, on a computer it sits beside the list.
  const splitTabs = (section: string, count: (id: string) => number) => tabs[section].map(item => ({ id: item.id, label: t(item.en, item.ur), count: count(item.id) }));
  const missing = <p className="split-none">{t('This record is not in the list. Refresh, or go back to the list.', 'یہ ریکارڈ فہرست میں نہیں۔ تازہ کریں یا فہرست پر واپس جائیں۔')}</p>;
  // How far off an unpaid invoice's due date is, in words, with the tone of the date.
  const dueWords = (invoice: Invoice) => {
    const days = invoice.days_to_due;
    if (invoice.outstanding_minor <= 0 || days == null) return { text: '', tone: '' };
    if (days < 0) return { text: t(`${-days} ${-days === 1 ? 'day' : 'days'} overdue`, `${-days} دن کی تاخیر`), tone: 'is-bad' };
    if (days === 0) return { text: t('due today', 'آج واجب'), tone: 'is-warn' };
    return { text: t(`in ${days} ${days === 1 ? 'day' : 'days'}`, `${days} دن میں`), tone: days <= 7 ? 'is-warn' : '' };
  };
  const buyerName = (buyerId: string, fallback?: string) => fallback || s.buyers.find(buyer => buyer.id === buyerId)?.name || '';

  const buyersView = () => {
    if (currentTab === 'settings') return <div className="erp-workspace"><SectionTabs tabs={buyerTabs} value={currentTab} onChange={value => navigate('buyers/' + value)} />
      <CreditLimitForm key={summaries.length} buyers={summaries} currency={s.settings.currency}
        onSave={payload => act(t('Credit limit saved.', 'ادھار کی حد محفوظ ہوئی۔'), 'ادھار کی حد محفوظ ہوئی۔', () => salesPost('/buyers/credit-limit', payload))} />
      {salesSettings && <InvoiceSettingsForm key={JSON.stringify(salesSettings)} settings={salesSettings}
        onSave={changes => act(t('Settings saved.', 'ترتیبات محفوظ ہوئیں۔'), 'ترتیبات محفوظ ہوئیں۔', async () => { for (const change of changes) await salesPost('/settings', change); })} />}
    </div>;
    const orderBuyer = new Map(s.orders.map(order => [order.id, order.buyer_id]));
    const owes = (buyer: BuyerSummary) => buyer.outstanding.reduce((sum, row) => sum + row.outstanding_minor, 0);
    const shownBuyers = summaries.filter(buyer => currentTab === 'all' || buyer.status === currentTab)
      .sort((a, b) => rankOf(buyerOrder, a.status) - rankOf(buyerOrder, b.status) || owes(b) - owes(a));
    return <div className="erp-workspace">
      <SplitView onRefresh={() => void load()} refreshing={loading} label={t('Buyers', 'خریدار')} tabs={buyerTabs.map(item => ({ id: item.id, label: t(item.en, item.ur), count: item.id === 'settings' ? undefined : summaries.filter(buyer => item.id === 'all' || buyer.status === item.id).length }))}
        tab={currentTab} onTab={value => navigate('buyers/' + value)}
        items={shownBuyers.map(buyer => {
          const owed = buyer.outstanding.filter(row => row.outstanding_minor > 0), late = buyer.overdue.filter(row => row.overdue_minor > 0);
          return { id: buyer.id, title: buyer.name, meta: [buyer.contact_name, buyer.city].filter(Boolean).join(', ') || buyer.email, text: buyer.email,
            figure: owed.length ? <><bdi>{owed.map(row => moneyFigure(row.outstanding_minor, row.currency)).join(', ')}</bdi>{late.length > 0 && <small>{t('Overdue', 'مدت گزر گئی')} <bdi>{late.map(row => moneyFigure(row.overdue_minor, row.currency)).join(', ')}</bdi></small>}</> : undefined,
            status: <SalesStatus word={buyerWords[buyer.status]} fallback={buyer.status} /> };
        })}
        selectedId={id} onSelect={next => navigate(next ? `buyers/${currentTab}/${next}` : 'buyers/' + currentTab)}
        renderDetail={rowId => { const buyer = summaries.find(item => item.id === rowId); return buyer ? <BuyerRecord key={buyer.id} buyer={buyer} sales={s} dispatches={dispatches.filter(item => orderBuyer.get(item.sales_order_id) === buyer.id)} member={member} open={open} setOpen={setOpen} navigate={navigate} onDecide={(status, reason, intervention) => saveDecision(buyer, status, reason, intervention)} onProfile={(fields, intervention) => saveProfile(buyer, fields, intervention)} onReopen={(requestId, reason) => saveReopen(buyer, requestId, reason)} /> : missing; }}
        empty={t(...(buyerEmpty[currentTab] ?? buyerEmpty.all))} emptyDetail={t('Choose a buyer to see their account.', 'اکاؤنٹ دیکھنے کے لیے خریدار منتخب کریں۔')} />
      {!id && <a className="sales-portal-link" href="#/buyer" target="_blank" rel="noreferrer"><ExternalLink size={18} aria-hidden="true" />{t('Open buyer registration portal', 'خریدار رجسٹریشن پورٹل کھولیں')}</a>}
      {!id && member.admin && <a className="sales-portal-link" href="#/import/buyers"><FileSpreadsheet size={18} aria-hidden="true" />{t('Bring in buyers from Excel', 'ایکسل سے خریدار لائیں')}</a>}
    </div>;
  };

  // A buyer request's state as the sales desk acts on it: a quote the buyer accepted waits for the sale, a drafted quote waits to be sent.
  const newestQuote = (rfqId: string) => s.revisions.filter(revision => revision.buyer_po_id === rfqId).sort((a, b) => b.version - a.version)[0];
  const requestKey = (rfq: Rfq) => {
    const newest = newestQuote(rfq.id);
    if (rfq.state === 'quoted' && newest?.status === 'approved' && !s.orders.some(order => order.revision_id === newest.id)) return 'accepted';
    if (rfq.state === 'open' && newest?.status === 'draft') return 'draft';
    return rfq.state;
  };
  const buyerRfqsView = () => {
    const rfqDetail = (selected: Rfq) => {
      const newest = newestQuote(selected.id);
      const stockQueries = queries.filter(query => query.buyer_rfq_id === selected.id);
      const key = requestKey(selected);
      return <article className="split-record sales-record">
        <header className="live-panel">
          <div className="split-title"><h2>{selected.buyer_name}</h2><SalesStatus word={requestWords[key]} fallback={key} /></div>
          {selected.reference && <p className="split-ref">{t('Buyer order', 'خریدار کا آرڈر')} <bdi className="split-code">{selected.reference}</bdi></p>}
          <dl className="split-facts">
            <div className="is-key"><dt>{t('Quantity', 'مقدار')}</dt><dd><bdi>{quantity(selected.quantity_milli, selected.unit)}</bdi></dd></div>
            <div><dt>{t('Specification', 'تفصیل')}</dt><dd>{selected.specifications}</dd></div>
            <div><dt>{t('Delivery requested', 'مطلوبہ ترسیل')}</dt><dd><bdi>{dueDate(selected.requested_delivery_at)}</bdi></dd></div>
            <div><dt>{t('Buyer terms', 'خریدار کی شرائط')}</dt><dd>{selected.payment_terms}</dd></div>
          </dl>
        </header>
        {/* An open request shows its quote form at once, headed "Your price", so it needs no line of its own. */}
        {!(selected.state === 'open' && !newest) && <SalesNote tone={['open', 'draft', 'accepted', 'awaiting_buyer_approval'].includes(key) ? 'warn' : 'ok'}>{key === 'accepted' ? t('The buyer accepted the quote. Check the amount and issue the invoice.', 'خریدار نے قیمت قبول کر لی۔ رقم دیکھ کر انوائس جاری کریں۔')
          : key === 'draft' ? t('The quotation is saved as a draft. Send it to the buyer.', 'قیمت مسودے میں محفوظ ہے۔ اسے خریدار کو بھیجیں۔')
          : key === 'open' ? t('Prepare a quotation for this buyer request.', 'اس درخواست کے لیے قیمت تیار کریں۔')
          : key === 'awaiting_buyer_approval' ? t('Awaiting buyer approval. A quotation cannot be sent yet.', 'خریدار کی منظوری کا انتظار ہے۔ ابھی قیمت نہیں بھیجی جا سکتی۔')
          : key === 'sold' ? t('Sold. The invoice is under Invoices.', 'فروخت ہو گئی۔ انوائس، انوائسز میں ہے۔')
          : t('Wait for the buyer to respond to the quotation.', 'خریدار کے قیمت پر جواب کا انتظار کریں۔')}</SalesNote>}
        {selected.state === 'open' && !newest && <QuoteSend key={selected.id} rfq={selected} currency={s.settings.currency} taxRateBp={s.settings.tax_rate_bp} member={member} products={s.products}
          last={lastSale(s.orders, s.saleLines, selected.buyer_id, selected.unit)} recent={recentMaterial(s.orders, s.saleLines)} onSend={(payload, send) => sendQuote(selected, payload, send)} />}
        {newest && <section className="live-panel sales-quote-card"><div className="split-title"><h3>{t('Quotation', 'قیمت')} <bdi>v{newest.version}</bdi></h3><StatusTag status={newest.status} /></div>
          <dl className="split-facts">
            <div className="is-key"><dt>{t('Rate', 'شرح')}</dt><dd><bdi>{money(newest.price_minor, newest.currency)} / {selected.unit}</bdi></dd></div>
            <div><dt>{t('Credit', 'ادھار')}</dt><dd>{t(`${newest.credit_days} days`, `${newest.credit_days} دن`)}</dd></div>
            <div><dt>{t('Specification', 'تفصیل')}</dt><dd>{newest.specifications}</dd></div>
            <div><dt>{t('Terms', 'شرائط')}</dt><dd>{newest.payment_terms}</dd></div>
          </dl>
          {newest.status === 'draft' && <><InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
            <button className="button primary sales-main" disabled={!!running} onClick={() => void quick('send:' + newest.id, t('Quotation sent to buyer.', 'قیمت خریدار کو بھیج دی گئی۔'), 'قیمت خریدار کو بھیج دی گئی۔', () => salesPost('/quotes/send', { id: newest.id, ...adminIntervention(intervention) }))}><Send size={18} aria-hidden="true" />{t('Send quotation', 'قیمت بھیجیں')}</button></>}
          {newest.status === 'approved' && !s.orders.some(order => order.revision_id === newest.id) && <>
            <SaleFromQuote key={newest.id} revision={newest} buyerName={selected.buyer_name} taxRateBp={s.settings.tax_rate_bp} member={member} onIssue={issueFromQuote} />
          </>}
          {newest.status === 'sent' && <>
            {open !== 'withdraw:' + newest.id && <button className="button" onClick={() => setOpen('withdraw:' + newest.id)}><RotateCcw size={18} aria-hidden="true" />{t('Withdraw quotation', 'قیمت واپس لیں')}</button>}
            {open === 'withdraw:' + newest.id && <CorrectionForm title={t('Withdraw quotation', 'قیمت واپس لیں')} detail={t('The buyer has not accepted it. It returns to draft, where you can correct it and send it again.', 'خریدار نے اسے قبول نہیں کیا۔ یہ مسودہ بن جائے گی، جہاں آپ درست کر کے دوبارہ بھیج سکتے ہیں۔')}
              submit={t('Withdraw quotation', 'قیمت واپس لیں')} member={member} keepAs={`sales.withdraw:${newest.id}`} onCancel={() => setOpen('')}
              onSave={(requestId, reason, intervention) => act(t('Quotation withdrawn. It is back in draft.', 'قیمت واپس لے لی گئی۔ اب یہ مسودہ ہے۔'), 'قیمت واپس لے لی گئی۔ اب یہ مسودہ ہے۔', () => salesPost('/quotes/withdraw', { id: requestId, revisionId: newest.id, reason, ...adminIntervention(intervention) }))} />}
          </>}
        </section>}
        <section className="live-panel sales-progress"><h3>{t('Progress', 'پیش رفت')}</h3>
          <StepFlow label={t('Request steps', 'درخواست کے مراحل')} current={rfqStep(selected.state)} steps={[{ icon: 'rfq', label: t('Request', 'درخواست') }, { icon: 'bid', label: t('Quote', 'قیمت') }, { icon: 'po', label: t('Sale', 'فروخت') }]} /></section>
        <section className="live-panel sales-query"><h3>{t('Check stock availability', 'اسٹاک کی دستیابی معلوم کریں')}</h3>
          <button className="button" onClick={() => setOpen(open === 'query:' + selected.id ? '' : 'query:' + selected.id)}><MessageCircle size={18} aria-hidden="true" />{t('Ask supervisor', 'سپروائزر سے پوچھیں')}</button>
          {open === 'query:' + selected.id && <StockQueryForm rfq={selected} products={s.products} member={member} onCancel={() => setOpen('')} onSave={payload => act(t('Stock question sent to the supervisor.', 'اسٹاک کا سوال سپروائزر کو بھیج دیا گیا۔'), 'اسٹاک کا سوال سپروائزر کو بھیج دیا گیا۔', () => inventoryRequest('/erp/stock/queries', payload))} />}
          {stockQueries.length > 0 && <div className="erp-records">{stockQueries.map(query => <article className="erp-record" key={query.id}><strong>{query.product_name}, {query.quantity_milli === null ? t('Quantity not specified', 'مقدار درج نہیں') : <bdi>{quantity(query.quantity_milli, selected.unit)}</bdi>}</strong><p>{query.question}</p>{query.status === 'answered' ? <p role="status"><bdi>{kg(query.available_grams ?? 0)}</bdi>, {query.answer}</p> : <StatusTag status={query.status} />}</article>)}</div>}
        </section>
      </article>;
    };
    const counts = (value: string) => s.rfqs.filter(rfq => value === 'all' || rfq.state === value).length;
    const shown = s.rfqs.filter(rfq => currentTab === 'all' || rfq.state === currentTab)
      .sort((a, b) => rankOf(requestOrder, requestKey(a)) - rankOf(requestOrder, requestKey(b)) || a.requested_delivery_at - b.requested_delivery_at);
    return <div className="erp-workspace">
      <SplitView onRefresh={() => void load()} refreshing={loading} label={t('Buyer requests', 'خریدار کی درخواستیں')} tabs={splitTabs('buyer-rfqs', counts)} tab={currentTab} onTab={value => navigate('buyer-rfqs/' + value)}
        items={shown.map(rfq => ({ id: rfq.id, title: rfq.buyer_name, meta: [...[rfq.reference, rfq.specifications].filter(Boolean).map(isolate), `${t('Wanted by', 'مطلوب تاریخ')} ${day(rfq.requested_delivery_at)}`].join('\u00a0· '), text: rfq.reference,
          figure: <bdi>{quantity(rfq.quantity_milli, rfq.unit)}</bdi>, status: <SalesStatus word={requestWords[requestKey(rfq)]} fallback={rfq.state} /> }))}
        selectedId={id} onSelect={next => navigate(next ? `buyer-rfqs/${currentTab}/${next}` : 'buyer-rfqs/' + currentTab)}
        renderDetail={rowId => { const rfq = s.rfqs.find(item => item.id === rowId); return rfq ? rfqDetail(rfq) : missing; }}
        empty={t(...(requestEmpty[currentTab] ?? requestEmpty.all))} emptyDetail={t('Choose a buyer request to quote it or see where it stands.', 'قیمت دینے یا حالت دیکھنے کے لیے خریدار کی درخواست منتخب کریں۔')} />
    </div>;
  };

  const invoicesView = () => {
    if (open === 'new-invoice') return <div className="erp-workspace"><InvoiceGenerator member={member} buyers={s.buyers} products={s.products} currency={s.settings.currency} taxRateBp={s.settings.tax_rate_bp} prefill={regenPrefill} orders={s.orders} lines={s.saleLines}
        onCancel={() => { setOpen(''); setRegenerateFrom(''); }} onSave={issueInvoice} onSaveProductType={saveProductType} /></div>;
    const invoiceDetail = (invoice: Invoice) => {
      const doc = invoiceDocData(invoice, s.saleLines, s.buyers.find(buyer => buyer.id === invoice.buyer_id), s.factoryName, invoice.buyer_name);
      const owed = invoice.outstanding_minor > 0, due = dueWords(invoice);
      return <article className="split-record sales-record">
        <header className="live-panel">
          <div className="split-title"><h2>{buyerName(invoice.buyer_id, invoice.buyer_name)}</h2><SalesStatus word={invoiceWords[invoice.status]} fallback={invoice.status} /></div>
          <p className="split-ref">{t('Invoice', 'انوائس')} <bdi className="split-code">{invoice.number}</bdi>{invoice.order_reference && <>{'\u00a0· '}{t('Sale', 'فروخت')} <bdi className="split-code">{invoice.order_reference}</bdi></>}{'\u00a0· '}<bdi>{factoryTime(invoice.issued_at)}</bdi></p>
          <dl className="split-facts">
            <div className="is-key"><dt>{owed ? t('To collect', 'وصول کرنا ہے') : t('Total', 'کل')}</dt><dd><bdi>{money(owed ? invoice.outstanding_minor : invoice.total_minor, invoice.currency)}</bdi></dd></div>
            {owed && <div><dt>{t('Due', 'آخری تاریخ')}</dt><dd className={due.tone}><bdi>{dueDate(invoice.due_at)}</bdi>{due.text && <>{t(', ', '، ')}{due.text}</>}</dd></div>}
            {owed && <div><dt>{t('Invoice total', 'انوائس کا کل')}</dt><dd><bdi>{money(invoice.total_minor, invoice.currency)}</bdi></dd></div>}
            {invoice.paid_minor > 0 && <div><dt>{t('Paid', 'ادا شدہ')}</dt><dd><bdi>{money(invoice.paid_minor, invoice.currency)}</bdi></dd></div>}
          </dl>
        </header>
        <SalesNote tone={invoice.status === 'overdue' ? 'bad' : owed ? 'warn' : 'ok'}>{invoice.status === 'void' ? t('This invoice is voided and not payable.', 'یہ انوائس منسوخ ہے اور قابلِ ادائیگی نہیں۔')
          : owed ? t('Record the payment when it arrives.', 'رقم ملنے پر ادائیگی درج کریں۔') : t('This invoice is paid in full.', 'یہ انوائس پوری ادا ہو چکی ہے۔')}</SalesNote>
        <InvoiceDetail key={invoice.id} invoice={invoice} buyer={s.buyers.find(buyer => buyer.id === invoice.buyer_id)} onOpenBuyer={() => navigate(`buyers/all/${invoice.buyer_id}`)} creditNotes={s.creditNotes.filter(note => note.invoice_id === invoice.id)} member={member} document={<InvoiceDocument doc={doc} />}
          payments={s.invoicePayments.filter(item => item.invoice_id === invoice.id)} orderStatus={s.orders.find(order => order.id === invoice.sales_order_id)?.status ?? ''}
          onPayment={payload => {
            const paid = money(payload.amountMinor as number, invoice.currency), left = invoice.outstanding_minor - (payload.amountMinor as number);
            const [en, ur] = left <= 0 ? [`Payment of ${paid} recorded. Invoice ${invoice.number} is paid in full.`, `${isolate(paid)} کی ادائیگی درج ہو گئی۔ انوائس ${isolate(invoice.number)} پوری ادا ہو گئی۔`]
              : [`Payment of ${paid} recorded. ${money(left, invoice.currency)} is left to collect.`, `${isolate(paid)} کی ادائیگی درج ہو گئی۔ ${isolate(money(left, invoice.currency))} ابھی وصول کرنا ہے۔`];
            return act(en, ur, () => salesPost('/payments', payload));
          }}
          onCredit={payload => act(t('Credit note issued.', 'کریڈٹ نوٹ جاری ہو گیا۔'), 'کریڈٹ نوٹ جاری ہو گیا۔', () => salesPost('/credit-notes', payload))}
          onReversePayment={payload => act(t('Payment reversed. The balance is restored.', 'ادائیگی منسوخ ہو گئی۔ بقایا بحال ہو گیا۔'), 'ادائیگی منسوخ ہو گئی۔ بقایا بحال ہو گیا۔', () => salesPost('/payments/reverse', payload))}
          onVoid={payload => act(t('Invoice voided. Issue a corrected invoice when ready.', 'انوائس منسوخ ہو گئی۔ تیار ہونے پر درست شدہ انوائس جاری کریں۔'), 'انوائس منسوخ ہو گئی۔', () => salesPost('/invoices/void', payload))}
          onRegenerate={() => { setRegenerateFrom(invoice.id); setOpen('new-invoice'); navigate('invoices'); }} />
      </article>;
    };
    const paidOnly = (invoice: Invoice) => currentTab === 'paid' ? invoice.status === 'paid' : invoice.outstanding_minor > 0;
    // Overdue first, the most overdue at the top; then what falls due soonest; paid and voided invoices last, newest first.
    const visibleInvoices = s.invoices.filter(invoice => currentTab === 'all' || paidOnly(invoice))
      .sort((a, b) => rankOf(invoiceOrder, a.status) - rankOf(invoiceOrder, b.status) || (a.outstanding_minor > 0 ? (a.due_at ?? Infinity) - (b.due_at ?? Infinity) : b.issued_at - a.issued_at));
    // What is still to collect across every invoice, whichever filter is on.
    const collectByCurrency = new Map<string, number>();
    s.invoices.forEach(invoice => { if (invoice.outstanding_minor > 0) collectByCurrency.set(invoice.currency, (collectByCurrency.get(invoice.currency) ?? 0) + invoice.outstanding_minor); });
    const collectable = collectByCurrency.size ? [...collectByCurrency].map(([code, amount]) => moneyFigure(amount, code)).join(', ') : moneyFigure(0, s.settings.currency);
    const counts = (value: string) => s.invoices.filter(invoice => value === 'all' || (value === 'paid' ? invoice.status === 'paid' : invoice.outstanding_minor > 0)).length;
    const acceptedQuotes = s.rfqs.filter(rfq => requestKey(rfq) === 'accepted').map(rfq => ({ rfq, quote: newestQuote(rfq.id)! }));
    return <div className="erp-workspace">
      <SplitView onRefresh={() => void load()} refreshing={loading} label={t('Invoices', 'انوائسز')} tabs={splitTabs('invoices', counts)} tab={currentTab} onTab={value => navigate('invoices/' + value)}
        head={<section className="live-panel sales-head">
          <div className="sales-head-figure"><span>{t('To collect', 'وصولی کے لیے')}</span><strong><bdi>{collectable}</bdi></strong></div>
          <button type="button" className="button primary" onClick={() => { setRegenerateFrom(''); setOpen('new-invoice'); }}><Plus size={18} aria-hidden="true" />{t('New invoice', 'نئی انوائس')}</button>
          <p className="sales-head-note">{t('Invoices are locked once issued.', 'جاری انوائس مقفل ہو جاتی ہے۔')}</p>
          {/* Quotes a buyer accepted are the next invoices to issue (22 Dec): each opens its request, where one press issues it. */}
          {acceptedQuotes.length > 0 && <div className="sales-head-accepted"><h3 className="sd-heading">{t('Accepted by the buyer, ready to invoice', 'خریدار نے قبول کیا، انوائس کے لیے تیار')}</h3>
            <ul className="sd-accepted">{acceptedQuotes.map(({ rfq, quote }) => <li key={rfq.id}><a href={`#/buyer-rfqs/all/${rfq.id}`} onClick={event => { event.preventDefault(); navigate(`buyer-rfqs/all/${rfq.id}`); }}>
              <span>{rfq.buyer_name}<br /><small><bdi>{[rfq.reference, quantity(quote.quantity_milli, quote.unit)].filter(Boolean).map(isolate).join('\u00a0· ')}</bdi></small></span>
              <bdi>{moneyFigure(amountOf(quote.price_minor, quote.quantity_milli) ?? 0, quote.currency)}</bdi></a></li>)}</ul></div>}
        </section>}
        items={visibleInvoices.map(invoice => {
          const owed = invoice.outstanding_minor > 0, part = owed && invoice.outstanding_minor !== invoice.total_minor, due = dueWords(invoice);
          return { id: invoice.id, title: buyerName(invoice.buyer_id, invoice.buyer_name) || invoice.number, text: `${invoice.number} ${invoice.order_reference ?? ''}`,
            meta: [isolate(invoice.number), owed ? `${t('Due', 'آخری تاریخ')} ${day(invoice.due_at)}${due.text ? t(', ', '، ') + due.text : ''}` : day(invoice.issued_at)].join('\u00a0· '),
            figure: <><bdi>{moneyFigure(owed ? invoice.outstanding_minor : invoice.total_minor, invoice.currency)}</bdi>{part && <small>{t('of', 'کل')} <bdi>{moneyFigure(invoice.total_minor, invoice.currency)}</bdi></small>}</>,
            status: <SalesStatus word={invoiceWords[invoice.status]} fallback={invoice.status} /> };
        })}
        selectedId={id} onSelect={next => navigate(next ? `invoices/${currentTab}/${next}` : 'invoices/' + currentTab)}
        renderDetail={rowId => { const invoice = s.invoices.find(item => item.id === rowId); return invoice ? invoiceDetail(invoice) : missing; }}
        empty={t(...(invoiceEmpty[currentTab] ?? invoiceEmpty.all))} emptyDetail={t('Choose an invoice to see it and record a payment.', 'انوائس دیکھنے اور ادائیگی درج کرنے کے لیے اسے منتخب کریں۔')} />
      {!id && <section className="live-panel"><h2>{t('Credit alerts', 'ادائیگی کی یاددہانیاں')}</h2>{alerts.length ? <ul className="erp-records">{alerts.map(({ invoice, alert }) => <li className="erp-record" key={alert.id}><strong><bdi className="split-code">{invoice.number}</bdi>, {buyerName(invoice.buyer_id, invoice.buyer_name)}</strong><p><StatusTag status={alert.kind} />, <bdi>{money(invoice.outstanding_minor, invoice.currency)}</bdi>, <bdi>{dueDate(invoice.due_at)}</bdi></p></li>)}</ul> : <p>{t('No credit alerts.', 'ادائیگی کی کوئی یاددہانی نہیں۔')}</p>}</section>}
    </div>;
  };

  // What a dispatch means for the money (22 Dec): what the buyer owes and has overdue, and what stays on the sale after
  // this load, from the records the sales screen already holds.
  const dispatchMoney = (item: DispatchRecord) => {
    const order = s.orders.find(row => row.id === item.sales_order_id);
    const invoices = order ? s.invoices.filter(invoice => invoice.buyer_id === order.buyer_id && invoice.status !== 'void') : [];
    const currency = invoices[0]?.currency ?? s.settings.currency;
    const late = invoices.filter(invoice => invoice.status === 'overdue' && invoice.currency === currency).sort((a, b) => (a.due_at ?? 0) - (b.due_at ?? 0));
    let leftMilli: number | null = null;
    try {
      const terms = order ? JSON.parse(order.terms_snapshot) as { quantity_milli: number; unit: string } : null;
      if (terms?.unit === 'kg') leftMilli = terms.quantity_milli - dispatches.filter(row => row.sales_order_id === item.sales_order_id && row.status !== 'on_hold' && row.status !== 'cancelled').reduce((sum, row) => sum + row.quantity_milli, 0);
    } catch { leftMilli = null; }
    return { currency, leftMilli, owed: invoices.filter(invoice => invoice.currency === currency).reduce((sum, invoice) => sum + invoice.outstanding_minor, 0),
      overdue: late.reduce((sum, invoice) => sum + invoice.outstanding_minor, 0), overdueInvoice: late[0]?.number ?? '' };
  };
  const approvedWords = (item: DispatchRecord): [string, string] => [`Approved. ${kg(item.grams)} of batch ${item.lot_batch} can now be loaded for ${item.buyer_name}.`,
    `منظور ہو گیا۔ بیچ ${isolate(item.lot_batch)} کا ${isolate(kg(item.grams))} اب ${isolate(item.buyer_name)} کے لیے لوڈ ہو سکتا ہے۔`];
  const dispatchRequestsView = () => {
    const dispatchDetail = (selected: DispatchRecord) => {
      const formOpen = open === 'hold:' + selected.id || open === 'notice:' + selected.id || open === 'cancel:' + selected.id;
      const current = selected.status === 'on_hold' || selected.status === 'cancelled' ? 0 : dispatchSteps.indexOf(selected.status as typeof dispatchSteps[number]);
      // Nobody has approved it yet, so the sales manager may cancel it with a reason and the PIN (22 Dec): its stock is freed.
      const cancellable = (selected.status === 'pending_approval' || selected.status === 'on_hold') && !formOpen;
      const cancelButton = cancellable && <button type="button" className="button id-again" onClick={() => setOpen('cancel:' + selected.id)}><Ban size={18} aria-hidden="true" />{t('Cancel load', 'لوڈ منسوخ کریں')}</button>;
      const money_ = dispatchMoney(selected);
      // Waiting for approval, the summary below says what the load is, so the header keeps to who and which sale and
      // Approve stays on the first screen of a phone (22 Dec).
      const deciding = selected.status === 'pending_approval' && !!selected.approval_request_id && !formOpen;
      return <article className="split-record sales-record">
        <header className="live-panel">
          <div className="split-title"><h2>{selected.buyer_name}</h2><SalesStatus word={dispatchWords[selected.status]} fallback={selected.status} /></div>
          <p className="split-ref">{t('Sale', 'فروخت')} <bdi className="split-code">{selected.order_reference}</bdi></p>
          {!deciding && <dl className="split-facts">
            <div className="is-key"><dt>{t('Weight', 'وزن')}</dt><dd><bdi>{kg(selected.grams)}</bdi></dd></div>
            <div><dt>{t('Material', 'مٹیریل')}</dt><dd><bdi>{selected.product_name}</bdi></dd></div>
            <div><dt>{t('Batch', 'بیچ')}</dt><dd><bdi className="split-code">{selected.lot_batch}</bdi></dd></div>
          </dl>}
        </header>
        {deciding ? null : selected.status === 'cancelled' ? <SalesNote tone="neutral"><strong>{t('Cancelled', 'منسوخ')}:</strong> <span dir="auto">{selected.cancel_reason}</span> {t('Its stock is free for other orders.', 'اس کا اسٹاک دوسرے آرڈرز کے لیے آزاد ہے۔')}</SalesNote>
          : selected.status === 'on_hold' ? <SalesNote tone="bad"><strong>{t('On hold', 'روکی گئی')}:</strong> {selected.hold_reason}</SalesNote>
          : <SalesNote tone={selected.status === 'pending_approval' ? 'warn' : 'ok'}>{selected.status === 'pending_approval' ? t('Approve this dispatch or place it on hold.', 'ڈسپیچ منظور کریں یا روک دیں۔') : t('Follow the dispatch status until delivery.', 'پہنچانے تک ڈسپیچ کی حالت دیکھیں۔')}</SalesNote>}
        {selected.status === 'pending_approval' && selected.approval_request_id && <>
          <DispatchSummary buyerName={selected.buyer_name} material={selected.product_name} grams={selected.grams} batch={selected.lot_batch} leftMilli={money_.leftMilli} owedMinor={money_.owed} overdueMinor={money_.overdue} overdueInvoice={money_.overdueInvoice} currency={money_.currency} />
          <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
          {!formOpen && <div className="sd-decide">
            <button type="button" className="button primary id-send" disabled={!!running} onClick={() => void quick('approve:' + selected.id, ...approvedWords(selected), () => dispatchPost('/requests/decide', { requestId: selected.approval_request_id, decision: 'approve', ...adminIntervention(intervention) }))}>{DispatchIcons.approve}{t('Approve dispatch', 'ڈسپیچ منظور کریں')}</button>
            {money_.overdue > 0 && <button type="button" className="button" disabled={!!running} onClick={() => void quick('hold:' + selected.id, `On hold: payment overdue. The loading bay sees why.`, 'روک دی گئی: ادائیگی کی مدت گزر چکی ہے۔ لوڈنگ والے وجہ دیکھ سکتے ہیں۔', () => dispatchPost('/requests/decide', { requestId: selected.approval_request_id, decision: 'hold', term: 'payment_overdue', reason: t(`${money(money_.overdue, money_.currency)} overdue on invoice ${money_.overdueInvoice}`, `انوائس ${money_.overdueInvoice} پر ${money(money_.overdue, money_.currency)} کی مدت گزر گئی`), ...adminIntervention(intervention) }))}>{DispatchIcons.hold}{t('Hold: payment overdue', 'روکیں: ادائیگی واجب ہے')}</button>}
            <button type="button" className="button id-again" onClick={() => setOpen('hold:' + selected.id)}>{t('Hold for another reason', 'کسی اور وجہ سے روکیں')}</button>
            {cancelButton}
          </div>}
        </>}
        {selected.status === 'on_hold' && cancelButton}
        {open === 'cancel:' + selected.id && <DispatchCancelForm key={selected.id} item={selected} keepAs={`sales.cancel:${selected.id}`} member={member} onClose={() => setOpen('')}
          onSave={(requestId, reason, cancelIntervention) => act(`Load cancelled. ${kg(selected.grams)} of batch ${selected.lot_batch} is free for other orders.`, `لوڈ منسوخ ہو گیا۔ بیچ ${isolate(selected.lot_batch)} کا ${isolate(kg(selected.grams))} دوسرے آرڈرز کے لیے آزاد ہے۔`,
            () => dispatchPost('/cancel', { id: requestId, dispatchId: selected.id, reason, ...(cancelIntervention ? { interventionReason: cancelIntervention } : {}) }))} />}
        {open === 'hold:' + selected.id && <DispatchHoldForm keepAs={`sales.hold:${selected.id}`} member={member} onCancel={() => setOpen('')} onSave={(term, reason, holdIntervention) => act(t('Dispatch placed on hold.', 'ڈسپیچ روک دی گئی۔'), 'ڈسپیچ روک دی گئی۔', () => dispatchPost('/requests/decide', { requestId: selected.approval_request_id, decision: 'hold', term, reason, ...(holdIntervention ? { interventionReason: holdIntervention } : {}) }))} />}
        {selected.status === 'approved' && !formOpen && <><button className="button" onClick={() => setOpen('more-dispatch:' + selected.id)}><ClipboardList size={18} aria-hidden="true" />{t('More actions', 'مزید کام')}</button><Sheet open={open === 'more-dispatch:' + selected.id} title={t('More actions', 'مزید کام')} onClose={() => setOpen('')}><button className="button" onClick={() => setOpen('notice:' + selected.id)}><Send size={18} aria-hidden="true" />{t('Send hold notice', 'ڈسپیچ کو روکنے کا نوٹس بھیجیں')}</button></Sheet></>}
        {open === 'notice:' + selected.id && <HoldNoticeForm keepAs={`sales.notice:${selected.id}`} member={member} onCancel={() => setOpen('')} onSave={(term, message, noticeIntervention) => act(t('Hold notice sent to dispatch.', 'ڈسپیچ کو روکنے کا نوٹس بھیج دیا گیا۔'), 'ڈسپیچ کو روکنے کا نوٹس بھیج دیا گیا۔', () => dispatchPost('/hold-notices', { dispatchId: selected.id, term, message, ...(noticeIntervention ? { interventionReason: noticeIntervention } : {}) }))} />}
        <section className="live-panel sales-progress"><h3>{t('Progress', 'پیش رفت')}</h3>
          <StepFlow label={t('Dispatch status history', 'ڈسپیچ کی حالت کی تاریخ')} current={current}
            steps={dispatchStepWords.map(([en, ur], i) => ({ icon: dispatchIcons[i], label: t(en, ur), note: selected.status === 'on_hold' && i === 1 ? t('On hold', 'روکی گئی') : selected.status === 'cancelled' && i === 1 ? t('Cancelled', 'منسوخ') : undefined }))} /></section>
      </article>;
    };
    const counts = (value: string) => dispatches.filter(item => value === 'all' || item.status === value).length;
    const shown = dispatches.filter(item => currentTab === 'all' || item.status === currentTab).sort((a, b) => rankOf(dispatchOrder, a.status) - rankOf(dispatchOrder, b.status) || a.created_at - b.created_at);
    return <div className="erp-workspace">
      <SplitView onRefresh={() => void load()} refreshing={loading} label={t('Dispatch requests', 'ڈسپیچ درخواستیں')} tabs={splitTabs('dispatch-requests', counts)} tab={currentTab} onTab={value => navigate('dispatch-requests/' + value)}
        items={shown.map(item => ({ id: item.id, title: item.buyer_name, meta: [item.order_reference, item.product_name, item.lot_batch].map(isolate).join('\u00a0· '), text: item.order_reference,
          figure: <bdi>{kg(item.grams)}</bdi>, status: <SalesStatus word={dispatchWords[item.status]} fallback={item.status} /> }))}
        selectedId={id} onSelect={next => navigate(next ? `dispatch-requests/${currentTab}/${next}` : 'dispatch-requests/' + currentTab)}
        renderDetail={rowId => { const selected = dispatches.find(item => item.id === rowId); return selected ? dispatchDetail(selected) : missing; }}
        empty={t(...(dispatchEmpty[currentTab] ?? dispatchEmpty.all))}
        emptyDetail={t('Choose a dispatch request to approve it or see where it stands.', 'منظوری یا حالت دیکھنے کے لیے ڈسپیچ درخواست منتخب کریں۔')} />
    </div>;
  };

  const analyticsView = () => {
    const rangeValid = allTime || Number.isFinite(dateAtStart(from)) && Number.isFinite(dateAtStart(to)) && dateAtStart(to) >= dateAtStart(from);
    const currency = analytics ? firstCurrency(analytics.byPeriod, analytics.byBuyer, analytics.overdueByCurrency) : undefined;
    const invoiced = analytics && currency ? moneyFigure(analytics.byPeriod.filter(row => row.currency === currency).reduce((sum, row) => sum + row.totalMinor, 0), currency) : null;
    const overdue = analytics && currency ? moneyFigure(analytics.overdueByCurrency.find(row => row.currency === currency)?.overdueMinor ?? 0, currency) : null;
    const paymentTone: Record<string, Tone> = { unpaid: 'stone', partially_paid: 'warn', paid: 'ok', overdue: 'bad' };
    const grouped = (rows: { key: string; label: string; currency: string; amount: number }[]): BarRow[] => rows.map(row => ({ key: row.key, label: row.label, value: row.amount, text: moneyFigure(row.amount, row.currency), group: row.currency }));
    // Who owes: what each buyer still owes, with the overdue part named on the row. Bars scale per currency.
    const owed: BarRow[] = summaries.flatMap(buyer => buyer.outstanding.filter(row => row.outstanding_minor > 0).map(row => {
      const late = buyer.overdue.find(item => item.currency === row.currency)?.overdue_minor ?? 0;
      return { key: `${buyer.id}-${row.currency}`, label: buyer.name, sub: late > 0 ? `${t('Overdue', 'مدت گزر گئی')} ${moneyFigure(late, row.currency)}` : undefined, value: row.outstanding_minor, text: moneyFigure(row.outstanding_minor, row.currency), group: row.currency };
    })).sort((a, b) => b.value - a.value);
    return <div className="ak-page">
      <div className="ak-toolbar">
        <div className="live-segments" role="group" aria-label={t('Reporting period', 'رپورٹ کی مدت')}>
          <button type="button" aria-pressed={allTime} onClick={() => setAllTime(true)}>{t('All time', 'تمام وقت')}</button>
          <button type="button" aria-pressed={!allTime} onClick={() => setAllTime(false)}>{t('Date range', 'تاریخوں کی حد')}</button>
        </div>
        {!allTime && <>
          <Field>{t('From', 'سے')}<input type="date" value={from} onChange={event => setFrom(event.target.value)} /></Field>
          <Field>{t('To', 'تک')}<input type="date" value={to} onChange={event => setTo(event.target.value)} /></Field>
        </>}
        <button className="button" onClick={() => void load()} disabled={loading}><ChartNoAxesCombined size={18} aria-hidden="true" />{t('Refresh analytics', 'تجزیہ تازہ کریں')}</button>
      </div>
      {!analytics ? (rangeValid && error ? <p role="alert">{t('Could not load analytics.', 'تجزیہ لوڈ نہیں ہو سکا۔')} <button className="live-text-button" onClick={() => void load()}>{t('Retry', 'دوبارہ کوشش کریں')}</button></p>
        : <p role="status">{t('Choose a valid period to load analytics.', 'تجزیے کے لیے درست مدت منتخب کریں۔')}</p>) : <>
        {analytics.period && <p className="live-muted"><ReportingPeriodLabel period={analytics.period} /></p>}
        <StatRow className="sales-analytics-stats">
          <Stat label={t('Total invoiced', 'کل انوائس')} value={invoiced ?? '—'} />
          <Stat label={t('Overdue', 'مدت گزر گئی')} value={overdue ?? '—'} />
          {/* The server's "unpaid" leaves out overdue and part-paid invoices, so this adds every invoice not yet paid in full. */}
          <Stat label={t('Not yet paid in full', 'پوری ادا نہیں ہوئی')} value={String((analytics.paymentStatus.unpaid ?? 0) + (analytics.paymentStatus.partially_paid ?? 0) + (analytics.paymentStatus.overdue ?? 0))} />
        </StatRow>
        <AnalyticsSection title={t('Who owes us', 'کون کتنا دینا ہے')} note={t('Outstanding balance per buyer, largest first.', 'ہر خریدار کا بقایا، سب سے بڑا پہلے۔')}>
          <BarList rows={owed} empty={t('Nobody owes money right now.', 'اس وقت کوئی بقایا نہیں۔')} />
        </AnalyticsSection>
        <AnalyticsSection title={t('What sells', 'کیا بکتا ہے')} note={t('Invoiced sales by material in this period.', 'اس مدت میں مواد کے لحاظ سے انوائس شدہ فروخت۔')}>
          <BarList rows={grouped(analytics.byProduct.map((row, i) => ({ key: `${row.product}-${row.currency}-${i}`, label: row.product ?? t('Unassigned material', 'غیر مختص مواد'), currency: row.currency, amount: row.totalMinor })))} empty={t('No product totals in this period.', 'اس مدت میں مصنوعات کا کوئی مجموعہ نہیں۔')} />
        </AnalyticsSection>
          <AnalyticsSection title={t('Sales by month', 'ماہانہ فروخت')} note={t('Invoiced total for each month.', 'ہر ماہ کا انوائس شدہ مجموعہ۔')}>
            <BarList rows={grouped(analytics.byPeriod.map(row => ({ key: `${row.period}-${row.currency}`, label: monthLabel(row.period, language), currency: row.currency, amount: row.totalMinor })))} empty={t('No invoiced sales in this period.', 'اس مدت میں کوئی انوائس شدہ فروخت نہیں۔')} />
          </AnalyticsSection>
          <AnalyticsSection title={t('Sales by buyer', 'خریدار کے لحاظ سے فروخت')} note={t('Invoiced total for each buyer.', 'ہر خریدار کا انوائس شدہ مجموعہ۔')}>
            <BarList rows={grouped(analytics.byBuyer.map(row => ({ key: `${row.buyer}-${row.currency}`, label: row.buyer, currency: row.currency, amount: row.totalMinor })))} empty={t('No buyer totals in this period.', 'اس مدت میں خریدار کا کوئی مجموعہ نہیں۔')} />
          </AnalyticsSection>
          <AnalyticsSection title={t('Payment status', 'ادائیگی کی حالت')} note={t('Invoices by payment status.', 'ادائیگی کی حالت کے لحاظ سے انوائسز۔')}>
            <StackedBar segments={Object.entries(analytics.paymentStatus).map(([status, count]) => ({ key: status, label: <StatusTag status={status} />, value: Number(count), text: String(count), tone: paymentTone[status] ?? 'stone' }))} />
          </AnalyticsSection>
      </>}
    </div>;
  };

  // The lists carry their own Refresh under the list (SplitView); the other sections keep it at the top.
  const splitSection = ['buyers', 'buyer-rfqs', 'dispatch-requests'].includes(section) || section === 'invoices' && open !== 'new-invoice';
  return <div className="erp-workspace yf-sales-screens">
    {!online && <p role="status" className="live-warning">{t('Offline. Sales records cannot be changed until the connection returns.', 'آف لائن ہیں۔ رابطہ بحال ہونے تک فروخت کا ریکارڈ تبدیل نہیں ہو سکتا۔')}</p>}
    {error && <p className="live-error" role="alert">{fromServer(error)} <button className="live-text-button" onClick={() => void load()}>{t('Retry', 'دوبارہ کوشش کریں')}</button></p>}
    {notice && <p role="status" className="live-success">{notice}</p>}
    {!splitSection && <div className="erp-toolbar"><span>{t('Sales records update from the shared factory records.', 'فروخت کا ریکارڈ فیکٹری کے مشترکہ ریکارڈ سے تازہ ہوتا ہے۔')}</span>
      <button className="button" onClick={() => void load()} disabled={loading}><RefreshCw size={18} aria-hidden="true" />{loading ? t('Loading…', 'لوڈ ہو رہا ہے…') : t('Refresh', 'تازہ کریں')}</button></div>}
    {loading && <p role="status">{t('Refreshing sales records…', 'فروخت کا ریکارڈ تازہ ہو رہا ہے…')}</p>}
    {section === 'dashboard' && dashboardView()}
    {section === 'buyers' && buyersView()}
    {section === 'buyer-rfqs' && buyerRfqsView()}
    {section === 'invoices' && invoicesView()}
    {section === 'dispatch-requests' && dispatchRequestsView()}
    {section === 'analytics' && analyticsView()}
  </div>;
}

/** A status in the sales desk's words, each with its own icon, so it never rests on colour alone. */
type SalesWord = { en: string; ur: string; tone: StatusTone; icon: LucideIcon };
function SalesStatus({ word, fallback }: { word?: SalesWord; fallback: string }) {
  const { t } = useLanguage();
  return word ? <KitStatusTag tone={word.tone} label={t(word.en, word.ur)} icon={word.icon} /> : <StatusTag status={fallback} />;
}
/** One plain line under a record's header: what to do next, or why it waits. */
function SalesNote({ tone, children }: { tone: 'ok' | 'warn' | 'bad' | 'neutral'; children: ReactNode }) {
  const Icon = tone === 'ok' ? CheckCircle2 : tone === 'bad' ? TriangleAlert : tone === 'neutral' ? Ban : Clock3;
  return <p className={`split-note${tone === 'ok' || tone === 'neutral' ? '' : ' live-warning'}${tone === 'bad' ? ' is-bad' : ''}`}><Icon size={20} aria-hidden="true" /><span>{children}</span></p>;
}
const invoiceWords: Record<string, SalesWord> = {
  overdue: { en: 'Overdue', ur: 'مدت گزر گئی', tone: 'bad', icon: TriangleAlert },
  partially_paid: { en: 'Part paid', ur: 'جزوی ادا', tone: 'warn', icon: Clock3 },
  unpaid: { en: 'Not paid yet', ur: 'ابھی ادا نہیں', tone: 'warn', icon: Clock3 },
  paid: { en: 'Paid', ur: 'ادا شدہ', tone: 'done', icon: CheckCheck },
  void: { en: 'Voided', ur: 'منسوخ', tone: 'neutral', icon: Ban },
};
const requestWords: Record<string, SalesWord> = {
  accepted: { en: 'Buyer accepted', ur: 'خریدار نے قبول کیا', tone: 'ok', icon: BadgeCheck },
  draft: { en: 'Quote not sent', ur: 'قیمت نہیں بھیجی', tone: 'warn', icon: Pencil },
  open: { en: 'To quote', ur: 'قیمت دینی ہے', tone: 'warn', icon: Clock3 },
  awaiting_buyer_approval: { en: 'Buyer not approved yet', ur: 'خریدار ابھی منظور نہیں', tone: 'warn', icon: Clock3 },
  quoted: { en: 'Quote sent', ur: 'قیمت بھیج دی', tone: 'progress', icon: Send },
  sold: { en: 'Sold', ur: 'فروخت ہو گئی', tone: 'done', icon: CheckCheck },
  closed: { en: 'Closed', ur: 'بند', tone: 'neutral', icon: Ban },
};
const dispatchWords: Record<string, SalesWord> = {
  pending_approval: { en: 'Needs your approval', ur: 'آپ کی منظوری درکار', tone: 'warn', icon: Clock3 },
  on_hold: { en: 'On hold', ur: 'روکی گئی', tone: 'bad', icon: TriangleAlert },
  approved: { en: 'Ready to load', ur: 'لوڈ کے لیے تیار', tone: 'ok', icon: PackageCheck },
  dispatched: { en: 'On the way', ur: 'راستے میں', tone: 'neutral', icon: Truck },
  delivered: { en: 'Delivered', ur: 'پہنچ گئی', tone: 'done', icon: CheckCheck },
  cancelled: { en: 'Cancelled', ur: 'منسوخ', tone: 'neutral', icon: Ban },
};
const buyerWords: Record<string, SalesWord> = {
  pending: { en: 'To approve', ur: 'منظوری کے لیے', tone: 'warn', icon: Clock3 },
  active: { en: 'Active', ur: 'فعال', tone: 'ok', icon: CheckCircle2 },
  suspended: { en: 'Suspended', ur: 'معطل', tone: 'bad', icon: Ban },
  rejected: { en: 'Rejected', ur: 'مسترد', tone: 'neutral', icon: Ban },
};
// What needs doing first comes first in each list.
const invoiceOrder = ['overdue', 'partially_paid', 'unpaid', 'paid', 'void'];
const requestOrder = ['accepted', 'draft', 'open', 'awaiting_buyer_approval', 'quoted', 'sold', 'closed'];
const dispatchOrder = ['pending_approval', 'on_hold', 'approved', 'dispatched', 'delivered', 'cancelled'];
const buyerOrder = ['pending', 'active', 'suspended', 'rejected'];
const rankOf = (order: string[], key: string) => { const at = order.indexOf(key); return at < 0 ? order.length : at; };
const invoiceEmpty: Record<string, [string, string]> = {
  owed: ['Nothing to collect. Every invoice is paid.', 'وصول کرنے کو کچھ نہیں۔ ہر انوائس ادا ہو چکی ہے۔'],
  paid: ['No invoice is paid in full yet.', 'ابھی کوئی انوائس پوری ادا نہیں ہوئی۔'],
  all: ['No invoices yet. Issue one with New invoice, or note a sale on an accepted quotation.', 'ابھی کوئی انوائس نہیں۔ نئی انوائس سے جاری کریں، یا قبول شدہ قیمت پر فروخت درج کریں۔'],
};
const requestEmpty: Record<string, [string, string]> = {
  open: ['Nothing to quote. New buyer requests from the buyer portal appear here.', 'قیمت دینے کو کچھ نہیں۔ خریدار پورٹل سے نئی درخواستیں یہاں آتی ہیں۔'],
  quoted: ['No quotation is waiting for a buyer.', 'کوئی قیمت خریدار کے جواب کی منتظر نہیں۔'],
  sold: ['Nothing sold from a buyer request yet.', 'خریدار کی درخواست سے ابھی کچھ فروخت نہیں ہوا۔'],
  all: ['No buyer requests yet. They arrive from the buyer portal.', 'ابھی خریدار کی کوئی درخواست نہیں۔ یہ خریدار پورٹل سے آتی ہیں۔'],
};
const buyerEmpty: Record<string, [string, string]> = {
  pending: ['No buyer is waiting for approval.', 'کوئی خریدار منظوری کا منتظر نہیں۔'],
  active: ['No active buyers yet. Approve a registration to add one.', 'ابھی کوئی فعال خریدار نہیں۔ رجسٹریشن منظور کر کے شامل کریں۔'],
  all: ['No buyers yet. Buyers register on the buyer portal.', 'ابھی کوئی خریدار نہیں۔ خریدار، خریدار پورٹل پر رجسٹر ہوتے ہیں۔'],
};
const dispatchEmpty: Record<string, [string, string]> = {
  pending_approval: ['Nothing is waiting for your approval.', 'آپ کی منظوری کے لیے کچھ منتظر نہیں۔'],
  all: ['No dispatch requests yet. The dispatch desk asks here before goods leave.', 'ابھی کوئی ڈسپیچ درخواست نہیں۔ مال روانہ ہونے سے پہلے ڈسپیچ یہاں منظوری مانگتی ہے۔'],
};
const dispatchSteps = ['pending_approval', 'approved', 'dispatched', 'delivered'] as const;
const dispatchStepWords: [string, string][] = [['Requested', 'درخواست'], ['Approved', 'منظور'], ['On the way', 'راستے میں'], ['Delivered', 'پہنچ گئی']];
/** A sales month ("2026-12") as people say it: "Dec 2026", "دسمبر 2026". Anything else is shown as it came. */
const monthLabel = (period: string, language: 'en' | 'ur') => {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  return match ? new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)) : period;
};
/** A date kept on one line and set apart inside Urdu: "17 Jan 2027". */
const day = (time: number | null) => isolate(dueDate(time).replace(/ /g, '\u00a0'));
const quantity = (milli: number, unit: string) => `${(milli / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 })} ${unit}`;

function BuyerDecision({ buyer, move, member, onSave, onCancel }: { buyer: BuyerSummary; move: BuyerMove; member: Member; onCancel: () => void; onSave: (status: string, reason: string, intervention: string) => Promise<void> }) {
  const { t } = useLanguage(); const [decision, setDecision] = useKeptDraft(`sales.decision:${buyer.id}/decision`, move.options[0][0]), [reason, setReason] = useKeptDraft(`sales.decision:${buyer.id}/reason`, ''), [intervention, setIntervention] = useKeptDraft(`sales.decision:${buyer.id}/intervention`, '');
  return <AsyncForm title={t(move.en, move.ur)} detail={buyer.name} submit={t('Save decision', 'فیصلہ محفوظ کریں')} kept={`sales.decision:${buyer.id}`} onCancel={onCancel} onSubmit={() => onSave(decision, decision === 'active' ? '' : reason, intervention)}
    note={decision === 'active' ? undefined : t('Suspending or rejecting ends the buyer’s open sessions. Past quotations and invoices stay on record.', 'معطل یا مسترد کرنے سے خریدار کے کھلے سیشن ختم ہو جاتے ہیں۔ پرانی قیمتیں اور انوائسز ریکارڈ میں رہتی ہیں۔')}>
    {move.options.length > 1 && <Field>{t('Decision', 'فیصلہ')}<select value={decision} onChange={event => setDecision(event.target.value)}>{move.options.map(([value, en, ur]) => <option key={value} value={value}>{t(en, ur)}</option>)}</select></Field>}
    {decision !== 'active' && <ReasonField label={t('Reason', 'وجہ')} value={reason} onChange={setReason} />}
    <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
  </AsyncForm>;
}

function BuyerProfileForm({ buyer, member, onSave, onCancel }: { buyer: BuyerSummary; member: Member; onCancel: () => void; onSave: (fields: { contactName: string; phone: string; city: string; notes: string }, intervention: string) => Promise<void> }) {
  const { t } = useLanguage(); const [contactName, setContactName] = useKeptDraft(`sales.profile:${buyer.id}/contactName`, buyer.contact_name), [phone, setPhone] = useKeptDraft(`sales.profile:${buyer.id}/phone`, buyer.phone), [city, setCity] = useKeptDraft(`sales.profile:${buyer.id}/city`, buyer.city), [notes, setNotes] = useKeptDraft(`sales.profile:${buyer.id}/notes`, buyer.notes), [intervention, setIntervention] = useKeptDraft(`sales.profile:${buyer.id}/intervention`, '');
  return <AsyncForm title={t('Edit buyer profile', 'خریدار پروفائل میں ترمیم')} detail={buyer.name} submit={t('Save profile', 'پروفائل محفوظ کریں')} kept={`sales.profile:${buyer.id}`} onCancel={onCancel} note={t('Changing the profile does not change the buyer’s access or credit limit.', 'پروفائل بدلنے سے خریدار کی رسائی یا ادھار کی حد نہیں بدلتی۔')}
    onSubmit={() => onSave({ contactName, phone, city, notes }, intervention)}>
    <Field>{t('Contact name', 'رابطہ کار')}<input value={contactName} onChange={event => setContactName(event.target.value)} minLength={2} maxLength={80} required /></Field>
    <Field>{t('Phone (with country code)', 'فون (ملک کے کوڈ کے ساتھ)')}<input dir="ltr" inputMode="tel" value={phone} onChange={event => setPhone(event.target.value)} required /></Field>
    <Field>{t('City', 'شہر')}<input value={city} onChange={event => setCity(event.target.value)} maxLength={100} /></Field>
    <Field>{t('Notes', 'نوٹس')}<textarea value={notes} onChange={event => setNotes(event.target.value)} maxLength={2000} /></Field>
    <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
  </AsyncForm>;
}

function StockQueryForm({ rfq, products, member, onSave, onCancel }: { rfq: Rfq; products: SalesState['products']; member: Member; onSave: (data: unknown) => Promise<void>; onCancel: () => void }) {
  const { t } = useLanguage(); const [requestId] = useKeptRequestId(`sales.query:${rfq.id}/requestId`); const [productId, setProductId] = useKeptDraft(`sales.query:${rfq.id}/productId`, products[0]?.id ?? ''), [question, setQuestion] = useKeptDraft(`sales.query:${rfq.id}/question`, t('Please confirm stock availability for this buyer request.', 'براہ کرم اس خریدار کی درخواست کے لیے اسٹاک کی دستیابی کی تصدیق کریں۔')), [intervention, setIntervention] = useKeptDraft(`sales.query:${rfq.id}/intervention`, '');
  return <AsyncForm title={t('Stock availability question', 'اسٹاک کی دستیابی کا سوال')} submit={t('Send to supervisor', 'سپروائزر کو بھیجیں')} kept={`sales.query:${rfq.id}`} onCancel={onCancel}
    onSubmit={async () => { if (!productId) throw new Error('Choose a material first.'); await onSave({ id: requestId, productId, quantityMilli: rfq.quantity_milli, buyerRfqId: rfq.id, question, ...(intervention ? { interventionReason: intervention } : {}) }); }}>
    <Field>{t('Material', 'مواد')}<select value={productId} onChange={event => setProductId(event.target.value)} required>{products.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}</select></Field>
    <Field>{t('Question', 'سوال')}<textarea minLength={5} maxLength={1000} value={question} onChange={event => setQuestion(event.target.value)} required /></Field>
    <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
  </AsyncForm>;
}

function InvoiceDetail({ invoice, buyer, creditNotes, payments, orderStatus, member, document, onPayment, onCredit, onReversePayment, onVoid, onRegenerate, onOpenBuyer }: {
  invoice: Invoice; buyer: Buyer | undefined; creditNotes: CreditNote[]; payments: InvoicePayment[]; orderStatus: string; member: Member; document: ReactNode; onPayment: (data: Record<string, unknown>) => Promise<void>; onCredit: (data: unknown) => Promise<void>;
  onReversePayment: (data: unknown) => Promise<void>; onVoid: (data: unknown) => Promise<void>; onRegenerate: () => void; onOpenBuyer: () => void;
}) {
  const { t } = useLanguage(); const [open, setOpen] = useKeptDraft(`sales.invoice:${invoice.id}/open`, '');
  const voided = invoice.status === 'void';
  // A void is refused while money stands on the invoice or goods left for the order; the reason is shown instead of the button.
  const voidBlocker = invoice.paid_minor > 0 ? t('A payment stands on this invoice. Reverse the payment to void the invoice, or issue a credit note.', 'اس انوائس پر ادائیگی درج ہے۔ انوائس منسوخ کرنے کے لیے ادائیگی منسوخ کریں، یا کریڈٹ نوٹ جاری کریں۔')
    : invoice.credited_minor > 0 ? t('A credit note stands on this invoice. Credit notes stay on record.', 'اس انوائس پر کریڈٹ نوٹ جاری ہے۔ کریڈٹ نوٹ ریکارڈ میں رہتے ہیں۔')
    : orderStatus !== 'confirmed' ? t('Goods were dispatched for this order. Issue a credit note instead.', 'اس آرڈر کا مال روانہ ہو چکا ہے۔ اس کے بجائے کریڈٹ نوٹ جاری کریں۔') : '';
  // The money first: record a payment (the invoice's main action), then the payments so far; the document and corrections after.
  return <>
    {voided && <section className="live-panel invoice-void-note"><h3>{t('Voided', 'منسوخ')}</h3>
      <p>{invoice.voided_at ? factoryTime(invoice.voided_at) : ''}{invoice.void_reason ? `, ${invoice.void_reason}` : ''}</p>
      <p>{t('This invoice is not payable. Issue a corrected invoice in its place; the voided number stays on record.', 'یہ انوائس قابلِ ادائیگی نہیں۔ اس کی جگہ درست شدہ انوائس جاری کریں؛ منسوخ شدہ نمبر ریکارڈ میں رہے گا۔')}</p>
      <button className="button primary sales-main" onClick={onRegenerate}><Receipt size={18} aria-hidden="true" />{t('Issue corrected invoice', 'درست شدہ انوائس جاری کریں')}</button></section>}
    {/* Money still owed (22 Dec): the payment form is open on the first screen with the full balance chosen; an overdue
        invoice leads with the follow-up (call, WhatsApp reminder), then the payment. */}
    {invoice.outstanding_minor > 0 && !voided && invoice.status === 'overdue' && <FollowUp buyer={buyer} invoice={invoice} onOpenBuyer={onOpenBuyer} />}
    {invoice.outstanding_minor > 0 && !voided && <PaymentPanel key={invoice.id + ':' + invoice.outstanding_minor} invoice={invoice} payments={payments} buyerName={buyer?.name ?? invoice.buyer_name ?? ''} member={member} onSave={onPayment} />}
    {invoice.outstanding_minor > 0 && !voided && invoice.status !== 'overdue' && <FollowUp buyer={buyer} invoice={invoice} onOpenBuyer={onOpenBuyer} />}
    <section className="live-panel"><h3>{t('Payment tracking', 'ادائیگی کا ریکارڈ')}</h3>
      <p>{t('Due', 'آخری تاریخ')}: <bdi>{dueDate(invoice.due_at)}</bdi>{t(', ', '، ')}{t('Outstanding', 'بقایا')}: <bdi>{money(invoice.outstanding_minor, invoice.currency)}</bdi></p>
      {payments.length ? <ul className="invoice-payments">{payments.map(item => <li key={item.id}>
        <span><bdi>{factoryTime(item.received_at)}</bdi>, <bdi>{money(item.amount_minor, invoice.currency)}</bdi>{item.note ? `, ${item.note}` : ''}</span>
        {item.reversal_id ? <span className="live-muted">{t('Reversed', 'منسوخ')}{item.reversal_reason ? `, ${item.reversal_reason}` : ''}</span>
          : open === 'reverse:' + item.id ? <CorrectionForm title={t('Reverse payment', 'ادائیگی منسوخ کریں')} detail={t('The payment stays on record as reversed. The balance goes back up by the same amount.', 'ادائیگی ریکارڈ میں منسوخ شدہ کے طور پر رہے گی۔ بقایا اتنی ہی رقم بڑھ جائے گا۔')} submit={t('Reverse payment', 'ادائیگی منسوخ کریں')} member={member} keepAs={`sales.invoice:${invoice.id}/reverse:${item.id}`} onCancel={() => setOpen('')}
            onSave={(requestId, reason, intervention) => onReversePayment({ id: requestId, paymentId: item.id, reason, ...(intervention ? { interventionReason: intervention } : {}) })} />
          : <button className="button" onClick={() => setOpen('reverse:' + item.id)}><RotateCcw size={18} aria-hidden="true" />{t('Reverse payment', 'ادائیگی منسوخ کریں')}</button>}
      </li>)}</ul> : <p>{t('No payments yet.', 'ابھی کوئی ادائیگی نہیں۔')}</p>}
    </section>
    {document}
    <section className="sales-invoice"><h3>{t('Locked invoice', 'مقفل انوائس')}</h3>
      <dl className="erp-facts">
        <div><dt>{t('Subtotal', 'ذیلی کل')}</dt><dd><bdi>{invoice.subtotal_minor == null ? '—' : money(invoice.subtotal_minor, invoice.currency)}</bdi></dd></div>
        <div><dt>{t(`GST (${(invoice.tax_rate_bp ?? 0) / 100}%)`, `جی ایس ٹی (${(invoice.tax_rate_bp ?? 0) / 100}%)`)}</dt><dd><bdi>{invoice.tax_minor == null ? '—' : money(invoice.tax_minor, invoice.currency)}</bdi></dd></div>
        <div><dt>{t('Total', 'کل')}</dt><dd><bdi>{money(invoice.total_minor, invoice.currency)}</bdi></dd></div>
        <div><dt>{t('Due date', 'آخری تاریخ')}</dt><dd><bdi>{dueDate(invoice.due_at)}</bdi></dd></div>
        <div><dt>{t('Paid', 'ادا شدہ')}</dt><dd><bdi>{money(invoice.paid_minor, invoice.currency)}</bdi></dd></div>
        <div><dt>{t('Credit notes', 'کریڈٹ نوٹس')}</dt><dd><bdi>{money(invoice.credited_minor, invoice.currency)}</bdi></dd></div>
        <div><dt>{t('Outstanding', 'بقایا')}</dt><dd><bdi>{money(invoice.outstanding_minor, invoice.currency)}</bdi></dd></div>
      </dl></section>
    <section className="live-panel"><h3>{t('Credit notes', 'کریڈٹ نوٹس')}</h3>
      {creditNotes.length ? creditNotes.map(note => <article className="erp-record" key={note.id}><strong><bdi>{note.number}</bdi>, <bdi>{money(note.amount_minor, invoice.currency)}</bdi></strong><p>{note.reason}, <bdi>{dueDate(note.created_at)}</bdi></p></article>) : <p>{t('No credit notes.', 'کوئی کریڈٹ نوٹ نہیں۔')}</p>}
      {invoice.outstanding_minor > 0 && !voided && open !== 'credit' && <button className="button" onClick={() => setOpen('credit')}><FileText size={18} aria-hidden="true" />{t('Issue credit note', 'کریڈٹ نوٹ جاری کریں')}</button>}
      {open === 'credit' && <CreditNoteForm invoice={invoice} member={member} onCancel={() => setOpen('')} onSave={async data => { await onCredit(data); setOpen(''); }} />}
    </section>
    {!voided && <section className="live-panel"><h3>{t('Void invoice', 'انوائس منسوخ کریں')}</h3>
      {voidBlocker ? <p className="live-muted">{voidBlocker}</p> : <>
        <p className="live-muted">{t('For an invoice issued by mistake. Nothing has been paid or dispatched, so the order is cancelled and a corrected invoice can replace it.', 'غلطی سے جاری ہونے والی انوائس کے لیے۔ کوئی ادائیگی یا ترسیل نہیں ہوئی، اس لیے آرڈر منسوخ ہوگا اور درست شدہ انوائس اس کی جگہ لے سکتی ہے۔')}</p>
        {open !== 'void' && <button className="button" onClick={() => setOpen('void')}><Ban size={18} aria-hidden="true" />{t('Void invoice', 'انوائس منسوخ کریں')}</button>}
        {open === 'void' && <CorrectionForm title={t('Void invoice', 'انوائس منسوخ کریں')} detail={t('The invoice number stays used. The buyer order is cancelled.', 'انوائس کا نمبر استعمال شدہ رہے گا۔ خریدار کا آرڈر منسوخ ہوگا۔')} submit={t('Void invoice', 'انوائس منسوخ کریں')} member={member} keepAs={`sales.invoice:${invoice.id}/void`} onCancel={() => setOpen('')}
          onSave={(requestId, reason, intervention) => onVoid({ id: requestId, invoiceId: invoice.id, reason, ...(intervention ? { interventionReason: intervention } : {}) })} />}
      </>}
    </section>}
  </>;
}

/** A credit note on one invoice. Its draft and request id are its own (`sales.invoice:<id>/credit`), so the payment form beside it never deletes them. */
function CreditNoteForm({ invoice, member, onSave, onCancel }: { invoice: Invoice; member: Member; onSave: (data: unknown) => Promise<void>; onCancel: () => void }) {
  const { t } = useLanguage(); const keep = `sales.invoice:${invoice.id}/credit`;
  const [requestId] = useKeptRequestId(`${keep}/requestId`), [credit, setCredit] = useKeptDraft(`${keep}/amount`, ''), [creditReason, setCreditReason] = useKeptDraft(`${keep}/reason`, ''), [intervention, setIntervention] = useKeptDraft(`${keep}/intervention`, '');
  // The server caps a credit at what is still owed (payments count) and asks for the PIN again (PIN sheet, SECURITY.md 3.4).
  const most = money(invoice.outstanding_minor, invoice.currency);
  return <AsyncForm title={t('Credit note', 'کریڈٹ نوٹ')} submit={t('Issue credit note', 'کریڈٹ نوٹ جاری کریں')} kept={keep} onCancel={onCancel}
    detail={t(`At most ${most}, what is still owed. You confirm with your PIN.`, `زیادہ سے زیادہ ${isolate(most)}، یعنی جتنی رقم ابھی باقی ہے۔ آپ اپنے پن سے تصدیق کریں گے۔`)}
    onSubmit={() => onSave({ id: requestId, invoiceId: invoice.id, amountMinor: fixedInput(credit, 2, 'Credit amount'), reason: creditReason, ...(intervention ? { interventionReason: intervention } : {}) })}>
    <Field>{t('Credit amount', 'کریڈٹ کی رقم')}, {invoice.currency}<input inputMode="decimal" value={credit} onChange={event => setCredit(event.target.value)} required /></Field>
    <ReasonField label={t('Reason', 'وجہ')} value={creditReason} onChange={setCreditReason} />
    <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
  </AsyncForm>;
}

/** One correction form: a fixed request ID (retries are safe), a reason of 3 to 500 characters, and the admin's intervention reason when needed. */
function CorrectionForm({ title, detail, submit, member, onSave, onCancel, keepAs }: { title: string; detail: string; submit: string; member: Member;
  onSave: (requestId: string, reason: string, intervention: string) => Promise<void>; onCancel: () => void; keepAs?: string }) {
  const [requestId] = useKeptRequestId(keepAs ? `${keepAs}/requestId` : null), [reason, setReason] = useKeptDraft(keepAs ? `${keepAs}/reason` : null, ''), [intervention, setIntervention] = useKeptDraft(keepAs ? `${keepAs}/intervention` : null, '');
  return <AsyncForm title={title} detail={detail} submit={submit} kept={keepAs} onCancel={onCancel} onSubmit={() => onSave(requestId, reason, intervention)}>
    <CorrectionReason value={reason} onChange={setReason} />
    <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
  </AsyncForm>;
}

function CorrectionReason({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useLanguage();
  return <Field>{t('Reason for the correction', 'درستی کی وجہ')}<textarea value={value} onChange={event => onChange(event.target.value)} minLength={3} maxLength={500} required /></Field>;
}

function DispatchHoldForm({ member, onSave, onCancel, keepAs }: { keepAs: string; member: Member; onSave: (term: string, reason: string, intervention: string) => Promise<void>; onCancel: () => void }) {
  const { t } = useLanguage(); const [term, setTerm] = useKeptDraft(`${keepAs}/term`, 'payment_overdue'), [reason, setReason] = useKeptDraft(`${keepAs}/reason`, ''), [intervention, setIntervention] = useKeptDraft(`${keepAs}/intervention`, '');
  return <AsyncForm title={t('Hold dispatch', 'ڈسپیچ روکیں')} submit={t('Place on hold', 'روکیں')} kept={keepAs} onCancel={onCancel} onSubmit={() => onSave(term, reason, intervention)}>
    <Field>{t('Hold term', 'روکنے کی شرط')}<select value={term} onChange={event => setTerm(event.target.value)}>{termOptions.map(([value, en, ur]) => <option key={value} value={value}>{t(en, ur)}</option>)}</select></Field>
    <ReasonField label={t('Reason', 'وجہ')} value={reason} onChange={setReason} />
    <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
  </AsyncForm>;
}

function HoldNoticeForm({ member, onSave, onCancel, keepAs }: { keepAs: string; member: Member; onSave: (term: string, message: string, intervention: string) => Promise<void>; onCancel: () => void }) {
  const { t } = useLanguage(); const [term, setTerm] = useKeptDraft(`${keepAs}/term`, 'terms_not_met'), [message, setMessage] = useKeptDraft(`${keepAs}/message`, ''), [intervention, setIntervention] = useKeptDraft(`${keepAs}/intervention`, '');
  return <AsyncForm title={t('Send a hold notice to dispatch', 'ڈسپیچ کو روکنے کا نوٹس بھیجیں')} submit={t('Send hold notice', 'نوٹس بھیجیں')} kept={keepAs} onCancel={onCancel} onSubmit={() => onSave(term, message, intervention)}>
    <Field>{t('Hold term', 'روکنے کی شرط')}<select value={term} onChange={event => setTerm(event.target.value)}>{termOptions.map(([value, en, ur]) => <option key={value} value={value}>{t(en, ur)}</option>)}</select></Field>
    <Field>{t('Message', 'پیغام')}<textarea minLength={1} maxLength={1000} value={message} onChange={event => setMessage(event.target.value)} required /></Field>
    <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
  </AsyncForm>;
}

const dispatchIcons: StageIconName[] = ['request', 'approve', 'dispatch', 'deliver'];

const cancelReasons: [string, string][] = [
  ['Buyer cancelled the order', 'خریدار نے آرڈر منسوخ کر دیا'],
  ['Payment is still overdue', 'ادائیگی ابھی تک واجب ہے'],
  ['Wrong batch or weight asked for', 'غلط بیچ یا وزن مانگا گیا'],
  ['Stock is needed for another order', 'اسٹاک دوسرے آرڈر کے لیے درکار ہے'],
];
/** Cancel a load nobody has approved yet: a reason (a chip or typed), what it means, then the PIN sheet. The request id
 * is kept across an idle lock, so a press whose answer was lost cancels once when pressed again. */
function DispatchCancelForm({ item, member, keepAs, onSave, onClose }: { item: DispatchRecord; member: Member; keepAs: string; onSave: (requestId: string, reason: string, intervention: string) => Promise<void>; onClose: () => void }) {
  const { t, language } = useLanguage();
  const forget = useForgetKept();
  const [requestId] = useKeptRequestId(`${keepAs}/requestId`);
  const [reason, setReason] = useKeptDraft(`${keepAs}/reason`, ''), [intervention, setIntervention] = useKeptDraft(`${keepAs}/intervention`, '');
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ cause: unknown } | null>(null);
  const reasonOk = reason.trim().length >= 5, interventionOk = member.role !== 'admin' || intervention.trim().length >= 5;
  const close = () => { forget(keepAs); onClose(); };
  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!reasonOk || !interventionOk) { setProblem({ cause: new Error(t('Choose or type a reason of at least 5 letters.', 'کم از کم 5 حروف کی وجہ منتخب کریں یا لکھیں۔')) }); return; }
    setBusy(true); setProblem(null);
    try { await onSave(requestId, reason.trim(), intervention.trim()); forget(keepAs); } catch (cause) { setProblem({ cause }); } finally { setBusy(false); }
  }
  return <form className="live-panel id-form sd-cancel" onSubmit={event => void send(event)} aria-label={t('Cancel this load', 'یہ لوڈ منسوخ کریں')}>
    <h3>{t('Cancel this load', 'یہ لوڈ منسوخ کریں')}</h3>
    <div className="id-chips" role="group" aria-label={t('Common reasons', 'عام وجوہات')}>{cancelReasons.map(pair => <button key={pair[0]} type="button" className="id-chip" aria-pressed={reason === t(...pair)} onClick={() => setReason(t(...pair))}>{t(...pair)}</button>)}</div>
    <Field>{t('Reason', 'وجہ')}<textarea dir="auto" value={reason} onChange={event => setReason(event.target.value)} rows={2} minLength={5} maxLength={1000} required /></Field>
    <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
    <Summary title={t('You are cancelling', 'آپ منسوخ کر رہے ہیں')} rows={[
      [t('Load', 'لوڈ'), kg(item.grams), t(`${item.product_name}, batch ${item.lot_batch}`, `${isolate(item.product_name)}، بیچ ${isolate(item.lot_batch)}`)],
      [t('For', 'کس کے لیے'), item.buyer_name, t(`Sale ${item.order_reference}`, `فروخت ${isolate(item.order_reference)}`)],
    ]} note={t(`The ${kg(item.grams)} of batch ${item.lot_batch} becomes free for other orders and the loading bay is told. This cannot be undone. Your PIN is asked next.`,
      `بیچ ${isolate(item.lot_batch)} کا ${isolate(kg(item.grams))} دوسرے آرڈرز کے لیے آزاد ہو جائے گا اور لوڈنگ والوں کو بتا دیا جائے گا۔ یہ واپس نہیں ہو سکتا۔ اس کے بعد آپ کا پن پوچھا جائے گا۔`)} />
    {problem && <p className="live-error" role="alert"><TriangleAlert size={20} aria-hidden="true" />{errorMessage(problem.cause, language)}</p>}
    <div className="id-actions">
      <button type="submit" className="button primary id-send" disabled={busy || !reasonOk || !interventionOk}>{busy ? <RefreshCw className="live-spinning" size={20} aria-hidden="true" /> : <Ban size={20} aria-hidden="true" />}{t('Cancel load', 'لوڈ منسوخ کریں')}</button>
      <button type="button" className="button" disabled={busy} onClick={close}>{t('Keep the load', 'لوڈ رہنے دیں')}</button>
    </div>
  </form>;
}

function BuyerRecord({ buyer, sales, dispatches, member, open, setOpen, navigate, onDecide, onProfile, onReopen }: {
  buyer: BuyerSummary; sales: SalesState; dispatches: DispatchRecord[]; member: Member; open: string; setOpen: (key: string) => void; navigate: (to: string) => void;
  onDecide: (status: string, reason: string, intervention: string) => Promise<void>; onProfile: (fields: { contactName: string; phone: string; city: string; notes: string }, intervention: string) => Promise<void>;
  onReopen: (requestId: string, reason: string) => Promise<void>;
}) {
  const { t } = useLanguage();
  const invoices = sales.invoices.filter(invoice => invoice.buyer_id === buyer.id), orders = sales.orders.filter(order => order.buyer_id === buyer.id);
  const move = buyerMoves[buyer.status], decisionKey = 'buyer:' + buyer.id, profileKey = 'profile:' + buyer.id, detailKey = 'detail:' + buyer.id, rateKey = 'rate:' + buyer.id, reopenKey = 'reopen:' + buyer.id;
  // The rating readers load once on mount; a save bumps this counter so they remount and show the new rating.
  const [ratingVersion, setRatingVersion] = useState(0), [ratingNotice, setRatingNotice] = useState('');
  const canRate = buyer.status === 'active' && (member.role === 'sales_manager' || member.admin);
  const days = buyer.days_left;
  const dueTone = days === null ? '' : days < 0 ? 'is-bad' : days <= 7 ? 'is-warn' : '';
  const dueText = days === null ? t('Nothing due', 'کوئی واجب رقم نہیں')
    : days < 0 ? t(`${-days} ${-days === 1 ? 'day' : 'days'} overdue`, `${-days} دن کی تاخیر`)
    : days === 0 ? t('Due today', 'آج واجب ہے')
    : t(`Due in ${days} ${days === 1 ? 'day' : 'days'}`, `${days} دن میں واجب`);
  const limit = buyer.credit_limit_minor, limitCurrency = buyer.credit_limit_currency, used = buyer.credit_used_minor ?? 0;
  const pct = !limit ? (used > 0 ? 100 : 0) : Math.min(100, (used / limit) * 100);
  const list = (values: string[]) => values.length ? values.join(', ') : '—';
  const formOpen = [decisionKey, profileKey, rateKey, reopenKey].includes(open);
  return <article className="split-record sales-record">
    <header className="live-panel">
      <div className="split-title"><h2>{buyer.name}</h2><div className="buyer-head-side"><SalesStatus word={buyerWords[buyer.status]} fallback={buyer.status} /><BuyerRatingSummary key={'summary' + ratingVersion} buyerId={buyer.id} /></div></div>
      <p className="split-ref">{[buyer.contact_name, buyer.city].filter(Boolean).join(', ')}</p>
      <dl className="split-facts">
        <div className="is-key"><dt>{t('Outstanding', 'بقایا')}</dt><dd><bdi>{list(buyer.outstanding.map(row => money(row.outstanding_minor, row.currency)))}</bdi></dd></div>
        <div><dt>{t('Email', 'ای میل')}</dt><dd><bdi>{buyer.email}</bdi></dd></div>
        <div><dt>{t('Phone', 'فون')}</dt><dd><bdi>{buyer.phone}</bdi></dd></div>
      </dl>
    </header>
    <SalesNote tone={buyer.status === 'pending' ? 'warn' : 'ok'}>{buyer.status === 'pending' ? t('Review this buyer registration and approve or reject it.', 'خریدار کی رجسٹریشن دیکھ کر منظور یا مسترد کریں۔') : t('Review this buyer’s account and any open invoices.', 'خریدار کا اکاؤنٹ اور کھلی انوائسز دیکھیں۔')}</SalesNote>
    <section className="live-panel sales-buyer-account">
    {buyer.notes && <p className="live-muted">{buyer.notes}</p>}
    {ratingNotice && <p role="status" className="live-success">{ratingNotice}</p>}
    <dl className="buyer-facts">
      <div><dt>{t('Total sold', 'کل فروخت')}</dt><dd>{buyer.sold.length ? buyer.sold.map(line => `${line.quantity_milli / 1000} ${line.unit}`).join(', ') : t('Nothing sold yet', 'ابھی کوئی فروخت نہیں')}</dd></div>
      <div><dt>{t('Invoiced', 'انوائس شدہ')}</dt><dd>{list(buyer.invoiced.map(row => money(row.total_minor, row.currency)))}</dd></div>
      <div><dt>{t('Outstanding', 'بقایا')}</dt><dd>{list(buyer.outstanding.map(row => money(row.outstanding_minor, row.currency)))}</dd></div>
      {buyer.overdue.length > 0 && <div><dt>{t('Overdue', 'مدت گزر گئی')}</dt><dd className="is-bad">{list(buyer.overdue.map(row => money(row.overdue_minor, row.currency)))}</dd></div>}
      <div><dt>{t('Next payment', 'اگلی ادائیگی')}</dt><dd className={dueTone}>{dueText}{buyer.next_due_at !== null && `, ${dueDate(buyer.next_due_at)}`}</dd></div>
    </dl>
    {limit === null || limitCurrency === null ? <p className="buyer-credit-note">{t('No credit limit set.', 'ادھار کی کوئی حد مقرر نہیں۔')}</p>
      : <div className="buyer-credit">
        <div className="buyer-credit-head"><span>{t('Credit used', 'استعمال شدہ ادھار')}: {money(used, limitCurrency)} / {money(limit, limitCurrency)}</span>{buyer.over_limit && <span className="buyer-over">{t('Over limit', 'حد سے زیادہ')}</span>}</div>
        <div className={`buyer-meter${buyer.over_limit ? ' is-warn' : ''}`} role="img" aria-label={`${t('Credit used', 'استعمال شدہ ادھار')}: ${Math.round(pct)}%`}><span style={{ width: `${pct}%` }} /></div>
      </div>}
    </section>
    {/* An active buyer brought in from a list, or approved, gets its portal login here (server/portal-access.mjs). */}
    <PortalAccess kind="buyer" record={buyer} member={member} />
    {open === decisionKey && move && <BuyerDecision buyer={buyer} move={move} member={member} onCancel={() => setOpen('')} onSave={onDecide} />}
    {open === reopenKey && <ReopenBuyerForm buyer={buyer} onCancel={() => setOpen('')} onSave={onReopen} />}
    {open === profileKey && <BuyerProfileForm buyer={buyer} member={member} onCancel={() => setOpen('')} onSave={onProfile} />}
    {open === rateKey && <RateBuyer member={member} buyerId={buyer.id} onCancel={() => setOpen('')}
      onSaved={async message => { setOpen(''); setRatingNotice(message ?? ''); setRatingVersion(version => version + 1); }} />}
    {/* An active buyer's everyday step is a rating after an order or a follow-up (22 Dec); suspending them moves under More actions. */}
    {!formOpen && <ActionBar primary={canRate ? { label: t('Rate buyer', 'خریدار کی ریٹنگ دیں'), icon: <Star size={18} aria-hidden="true" />, onClick: () => setOpen(rateKey) }
      : { label: move ? t(move.en, move.ur) : t('Edit profile', 'پروفائل میں ترمیم'), icon: <BadgeCheck size={18} aria-hidden="true" />, onClick: () => setOpen(move ? decisionKey : profileKey) }} secondary={{ label: t('More actions', 'مزید کام'), onClick: () => setOpen('more:' + buyer.id) }} />}
    <Sheet open={open === 'more:' + buyer.id} title={t('More actions', 'مزید کام')} onClose={() => setOpen('')}>
      {canRate && move && <button className="button" onClick={() => setOpen(decisionKey)}><Ban size={18} aria-hidden="true" />{t(move.en, move.ur)}</button>}
      {buyer.status === 'rejected' && member.admin && <button className="button" onClick={() => setOpen(reopenKey)}><RotateCcw size={18} aria-hidden="true" />{t('Reopen buyer', 'خریدار دوبارہ کھولیں')}</button>}
      <button className="button" onClick={() => setOpen(profileKey)}><Pencil size={18} aria-hidden="true" />{t('Edit profile', 'پروفائل میں ترمیم')}</button>
      <button className="button" aria-expanded={open === detailKey} onClick={() => setOpen(detailKey)}><ClipboardList size={18} aria-hidden="true" />{t('Buyer details', 'خریدار کی تفصیلات')}</button>
    </Sheet>
    {open === detailKey && <div className="buyer-detail">
      <h4>{t('Ratings', 'ریٹنگز')}</h4>
      <BuyerRatingHistory key={'history' + ratingVersion} buyerId={buyer.id} member={member} onChanged={() => setRatingVersion(version => version + 1)} />
      <h4>{t('Invoices', 'انوائسز')}</h4>
      {invoices.length ? <ul className="buyer-invoices">{invoices.map(invoice => <li key={invoice.id}><button className="live-text-button" onClick={() => navigate('invoices/' + invoice.id)}>{invoice.number}</button>
        <span>{money(invoice.total_minor, invoice.currency)}, {money(invoice.outstanding_minor, invoice.currency)} {t('outstanding', 'بقایا')}, {dueDate(invoice.due_at)}</span></li>)}</ul>
        : <p className="live-muted">{t('No invoices yet.', 'ابھی کوئی انوائس نہیں۔')}</p>}
      <h4>{t('Sales orders', 'فروخت کے آرڈر')}</h4>
      {orders.length ? <ul className="buyer-invoices">{orders.map(order => <li key={order.id}><span>{order.reference}</span><span>{dueDate(order.created_at)}, <StatusTag status={order.status} /></span></li>)}</ul>
        : <p className="live-muted">{t('No sales orders yet.', 'ابھی کوئی فروخت کا آرڈر نہیں۔')}</p>}
      <h4>{t('Dispatches', 'ڈسپیچ')}</h4>
      {dispatches.length ? <ul className="buyer-invoices">{dispatches.map(item => <li key={item.id}><span>{item.order_reference}, {item.product_name}, {item.lot_batch}, {kg(item.grams)}</span><StatusTag status={item.status} /></li>)}</ul>
        : <p className="live-muted">{t('No dispatches yet.', 'ابھی کوئی ڈسپیچ نہیں۔')}</p>}
    </div>}
  </article>;
}

// Admin-only (the admin assigns limits); the sales manager sees each buyer's limit read-only on the buyer record.
function CreditLimitForm({ buyers, currency, onSave }: { buyers: BuyerSummary[]; currency: string; onSave: (payload: unknown) => Promise<void> }) {
  const { t } = useLanguage(); const first = buyers[0];
  const [buyerId, setBuyerId] = useKeptDraft(`sales.credit-limit/buyerId`, first?.id ?? ''), [amount, setAmount] = useKeptDraft(`sales.credit-limit/amount`, first?.credit_limit_minor == null ? '' : amountInput(first.credit_limit_minor)),
    [limitCurrency, setLimitCurrency] = useKeptDraft(`sales.credit-limit/limitCurrency`, first?.credit_limit_currency ?? currency), [clear, setClear] = useKeptDraft(`sales.credit-limit/clear`, false);
  const pick = (next: string) => {
    const buyer = buyers.find(item => item.id === next);
    setBuyerId(next); setClear(false); setAmount(buyer?.credit_limit_minor == null ? '' : amountInput(buyer.credit_limit_minor)); setLimitCurrency(buyer?.credit_limit_currency ?? currency);
  };
  if (!buyers.length) return <section className="live-panel"><h2>{t('Credit limit per buyer', 'خریدار کے مطابق ادھار کی حد')}</h2><p className="live-empty">{t('No buyers yet.', 'ابھی کوئی خریدار نہیں۔')}</p></section>;
  return <AsyncForm title={t('Credit limit per buyer', 'خریدار کے مطابق ادھار کی حد')} detail={t('A warning only. Quotations and invoices are never blocked.', 'صرف انتباہ۔ قیمتیں اور انوائسز کبھی نہیں رکتیں۔')} kept="sales.credit-limit" submit={t('Save credit limit', 'ادھار کی حد محفوظ کریں')}
    onSubmit={() => onSave({ id: buyerId, ...(clear ? { amountMinor: null } : { amountMinor: fixedInput(amount, 2, 'Credit limit'), currency: limitCurrency }) })}>
    <Field>{t('Buyer', 'خریدار')}<select value={buyerId} onChange={event => pick(event.target.value)}>{buyers.map(buyer => <option key={buyer.id} value={buyer.id}>{buyer.name}</option>)}</select></Field>
    <label className="buyer-clear"><input type="checkbox" checked={clear} onChange={event => setClear(event.target.checked)} /> {t('Clear the limit (no limit for this buyer)', 'حد ہٹائیں (اس خریدار کی کوئی حد نہیں)')}</label>
    <Field>{t('Credit limit', 'ادھار کی حد')}<input inputMode="decimal" value={amount} disabled={clear} required={!clear} onChange={event => setAmount(event.target.value)} /></Field>
    <Field>{t('Currency', 'کرنسی')}<select value={limitCurrency} disabled={clear} onChange={event => setLimitCurrency(event.target.value)}>{['PKR', 'USD', 'EUR', 'GBP'].map(code => <option key={code} value={code}>{code}</option>)}</select></Field>
  </AsyncForm>;
}

// Admin-only, like the credit limits above.
function InvoiceSettingsForm({ settings, onSave }: { settings: SalesSettings; onSave: (changes: { key: string; value: unknown }[]) => Promise<void> }) {
  const { t } = useLanguage();
  const [currency, setCurrency] = useKeptDraft(`sales.invoice-settings/currency`, settings.currency), [gst, setGst] = useKeptDraft(`sales.invoice-settings/gst`, String(settings.tax_rate_bp / 100)), [format, setFormat] = useKeptDraft(`sales.invoice-settings/format`, settings.invoice_format),
    [hours, setHours] = useKeptDraft(`sales.invoice-settings/hours`, String(settings.reminder_hours)), [days, setDays] = useKeptDraft(`sales.invoice-settings/days`, settings.credit_alert_days.join(', '));
  return <AsyncForm title={t('Invoice and factory settings', 'انوائس اور فیکٹری کی ترتیبات')} submit={t('Save settings', 'ترتیبات محفوظ کریں')} kept="sales.invoice-settings" onSubmit={() => {
    // Only changed keys are sent, one at a time; the server validates each value with the admin rules.
    const changes: { key: string; value: unknown }[] = [], rate = Math.round(Number(gst) * 100), creditDays = days.split(',').map(item => item.trim()).filter(Boolean).map(Number);
    if (currency !== settings.currency) changes.push({ key: 'currency', value: currency });
    if (rate !== settings.tax_rate_bp) changes.push({ key: 'tax_rate_bp', value: rate });
    if (format !== settings.invoice_format) changes.push({ key: 'invoice_format', value: format });
    if (Number(hours) !== settings.reminder_hours) changes.push({ key: 'reminder_hours', value: Number(hours) });
    if (creditDays.join() !== settings.credit_alert_days.join()) changes.push({ key: 'credit_alert_days', value: creditDays });
    return onSave(changes);
  }}>
    <Field>{t('Currency', 'کرنسی')}<select value={currency} onChange={event => setCurrency(event.target.value)}>{['PKR', 'USD', 'EUR', 'GBP'].map(code => <option key={code} value={code}>{code}</option>)}</select></Field>
    <Field>{t('GST (%)', 'جی ایس ٹی (%)')}<input type="number" min="0" max="100" step="0.01" value={gst} onChange={event => setGst(event.target.value)} required /></Field>
    <Field>{t('Invoice number format', 'انوائس نمبر کی ترتیب')}<input value={format} onChange={event => setFormat(event.target.value)} /></Field>
    <Field>{t('Reminder hours', 'یاددہانی کے گھنٹے')}<input type="number" min="1" max="720" value={hours} onChange={event => setHours(event.target.value)} required /></Field>
    <Field>{t('Credit alert days (comma separated)', 'ادھار یاددہانی کے دن')}<input value={days} onChange={event => setDays(event.target.value)} /></Field>
  </AsyncForm>;
}

/** Admin-only: a rejected buyer goes back to pending review. Admins need no intervention reason here; the route takes none. */
function ReopenBuyerForm({ buyer, onSave, onCancel }: { buyer: BuyerSummary; onSave: (requestId: string, reason: string) => Promise<void>; onCancel: () => void }) {
  const { t } = useLanguage(); const [requestId] = useKeptRequestId(`sales.reopen:${buyer.id}/requestId`), [reason, setReason] = useKeptDraft(`sales.reopen:${buyer.id}/reason`, '');
  return <AsyncForm title={t('Reopen buyer', 'خریدار دوبارہ کھولیں')} detail={buyer.name} submit={t('Reopen for review', 'جانچ کے لیے دوبارہ کھولیں')} kept={`sales.reopen:${buyer.id}`} onCancel={onCancel}
    note={t('The buyer goes back to pending review. Requests closed when the buyer was rejected stay closed; the buyer must send them again.', 'خریدار دوبارہ زیرِ جانچ ہوگا۔ مسترد ہونے پر بند ہونے والی درخواستیں بند رہیں گی؛ خریدار انہیں دوبارہ بھیجے گا۔')}
    onSubmit={() => onSave(requestId, reason)}>
    <CorrectionReason value={reason} onChange={setReason} />
  </AsyncForm>;
}

export default SalesScreens;
