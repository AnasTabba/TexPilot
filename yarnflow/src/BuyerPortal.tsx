import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { CheckCircle2, CircleAlert, FileText, Plus, ShieldCheck, Truck } from 'lucide-react';
import { AsyncForm, Field } from './shared/forms';
import { useKeptRequestId } from './shared/kept-draft';
import { useLanguage } from './shared/i18n';
import { isolateIn } from './shared/bidi';
import { factoryInput, fixedInput, localFactoryInput, quantity, rate } from './erp-client';
import { InventoryError } from './inventory-client';
import {
  buyerRequest, factoryDate as dateOf,
  type BuyerIdentity, type BuyerWorkspace, type QuoteRevision, type SalesDispatch,
} from './sales-client';
import { PdfDownloadButton, InvoicePrint } from './InvoiceDocument';
import { invoiceDocData, type BuyerSource, type InvoiceDocData, type InvoiceSource, type SaleLineSource } from './invoice-pdf';
import { SplitView, StepFlow, type SplitItem } from './SplitView';
import { PrintButton, usePrintSheet } from './shared/print-sheet';
import { ActionBar, KeyFacts, StatusTag, Step, Steps, type StatusTone } from './shared/ui';
import { ChooseOwnPassword, PasswordField, PortalAuth, PortalHeader, SESSION_ENDED, guarded } from './portal-shell';
import './erp.css';
import './sales-screens.css';
import './approvals-ui.css';
import './buyer-rating.css';

// Every call goes through `call`: a refusal reads as a plain sentence, and a session that ended while signed in
// (12 hours, or signed out on another tab) sends the buyer back to sign-in with a message saying so.
let sessionEnded = () => {};
const call = guarded(buyerRequest, ['/login', '/register', '/config', '/logout'], () => sessionEnded());

type BuyerInvoiceResponse = { invoice: InvoiceSource; lines: SaleLineSource[]; buyer: BuyerSource; factoryName: string };
/** The buyer's own invoice with its balance, from the buyer invoice route; the PDF and the print are built from it. */
const buyerInvoiceDocument = async (invoiceId: string) => {
  const result = await call<BuyerInvoiceResponse>(`/invoices/${encodeURIComponent(invoiceId)}?format=json`);
  return invoiceDocData(result.invoice, result.lines, result.buyer, result.factoryName);
};

type Translate = (english: string, urdu?: string) => string;
const unitWord = (unit: string, t: Translate) => unit === 'metre' ? t('m', 'میٹر') : unit === 'piece' ? t('pcs', 'عدد') : t('kg', 'کلو');
const amount = (milli: number, unit: string, t: Translate) => `${quantity(milli)} ${unitWord(unit, t)}`;

export default function BuyerPortal() {
  const { t, fromServer } = useLanguage();
  const [identity, setIdentity] = useState<BuyerIdentity | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [config, setConfig] = useState<{ factory: string | null; registrationAvailable: boolean } | null>(null), [configError, setConfigError] = useState(false);
  const [mode, setMode] = useState<'login' | 'register' | 'sent'>('login');
  const [state, setState] = useState<BuyerWorkspace | null>(null), [open, setOpen] = useState(''), [notice, setNotice] = useState(''), [ended, setEnded] = useState(false);
  // The starting password just typed at sign-in, while the portal waits for the company's own (memory only).
  const [starting, setStarting] = useState<string | null>(null);
  const signedIn = useRef(false);
  const signedOut = useCallback((why: 'ended' | 'left') => {
    signedIn.current = false; setIdentity(null); setState(null); setOpen(''); setNotice(''); setMode('login'); setStarting(null); setEnded(why === 'ended');
  }, []);
  useEffect(() => { sessionEnded = () => { if (signedIn.current) signedOut('ended'); }; return () => { sessionEnded = () => {}; }; }, [signedOut]);
  const load = useCallback(async () => {
    try {
      const me = await call<BuyerIdentity>('/me');
      // Another company's records never stay on screen: a different account clears what was shown before.
      setIdentity(previous => { if (previous && previous.buyer.id !== me.buyer.id) setState(null); return me; });
      signedIn.current = true; setEnded(false);
      if (me.buyer.status === 'active') setState(await call<BuyerWorkspace>('/workspace')); else setState(null);
      setError('');
    } catch (e) {
      if (e instanceof InventoryError && e.status === 401) { if (!signedIn.current) { setIdentity(null); setState(null); } }
      else setError(e instanceof Error ? e.message : t('This could not be loaded. Try again.', 'یہ لوڈ نہیں ہو سکا۔ دوبارہ کوشش کریں۔'));
    } finally { setLoading(false); }
  }, [t]);
  const loadConfig = useCallback(() => { setConfigError(false); void call<typeof config>('/config').then(setConfig).catch(() => setConfigError(true)); }, []);
  useEffect(() => { loadConfig(); void load(); }, [load, loadConfig]);
  useEffect(() => {
    const focus = () => { if (!document.hidden && signedIn.current) void load(); };
    const timer = setInterval(focus, 30000); window.addEventListener('focus', focus);
    return () => { clearInterval(timer); window.removeEventListener('focus', focus); };
  }, [load]);
  const saved = async (message?: string) => { setOpen(''); setNotice(message ?? t('Saved.', 'محفوظ ہو گیا۔')); await load(); };
  const signOut = async () => { try { await call('/logout', {}); signedOut('left'); setNotice(t('You are signed out.', 'آپ سائن آؤٹ ہو گئے ہیں۔')); } catch (e) { setError(e instanceof Error ? e.message : ''); } };
  const factory = config?.factory ?? null;

  return <div className="erp-portal yf-buyer">
    <PortalHeader kind="buyer" factory={factory} company={identity?.buyer.name} person={identity?.user.name} onSignOut={identity ? () => void signOut() : undefined} />
    <main className={`erp-portal-main${!identity ? ' is-auth' : ''}`}>
      {error && <p className="live-error" role="alert"><CircleAlert aria-hidden="true" />{fromServer(error)}<button className="live-text-button" onClick={() => void load()}>{t('Try again', 'دوبارہ کوشش کریں')}</button></p>}
      {notice && <p className="live-success" role="status">{t(notice)}</p>}
      {loading ? <p role="status">{t('Opening your portal…', 'آپ کا پورٹل کھل رہا ہے…')}</p> : !identity ? <PortalAuth kind="buyer" factory={factory} points={[
        ['Ask for a quote and approve it when it arrives', 'کوٹیشن مانگیں اور آنے پر منظور کریں'],
        ['Follow each order from confirmation to delivery', 'ہر آرڈر کو تصدیق سے ترسیل تک دیکھیں'],
        ['Download or print your invoices and see what is still due', 'اپنی انوائسز ڈاؤن لوڈ یا پرنٹ کریں اور بقایا دیکھیں'],
      ]}>
        {ended && <p className="live-warning portal-ended" role="alert"><CircleAlert size={20} aria-hidden="true" />{t(SESSION_ENDED)}</p>}
        {starting !== null ? <ChooseOwnPassword current={starting} send={body => call('/password', body)}
          onDone={async () => { setStarting(null); setNotice(t('Your own password is saved. Use it from now on.', 'آپ کا اپنا پاس ورڈ محفوظ ہو گیا۔ آئندہ یہی استعمال کریں۔')); await load(); }}
          onSignOut={() => { setStarting(null); void call('/logout', {}).catch(() => {}); }} /> : <>
        <div className="live-segments" role="group" aria-label={t('Buyer account', 'خریدار اکاؤنٹ')}>
          <button type="button" aria-pressed={mode !== 'register'} onClick={() => setMode('login')}>{t('Buyer sign in', 'خریدار سائن اِن')}</button>
          <button type="button" aria-pressed={mode === 'register'} onClick={() => setMode('register')}>{t('Register company', 'کمپنی رجسٹر کریں')}</button></div>
        {mode === 'sent' && <p className="live-success" role="status">{t('Registration saved. The sales team checks your company, usually within one working day. Sign in any time to see whether it is active.', 'رجسٹریشن محفوظ ہو گئی۔ فروخت ٹیم آپ کی کمپنی کی جانچ کرتی ہے، عام طور پر ایک کاروباری دن میں۔ فعال ہونے کی حالت دیکھنے کے لیے کسی بھی وقت سائن اِن کریں۔')}</p>}
        {mode === 'register' ? config?.registrationAvailable ? <BuyerRegistration onSent={() => setMode('sent')} />
          : config ? <p className="live-panel">{t('Registration is not available for this factory. Contact the factory sales team.', 'اس فیکٹری کے لیے رجسٹریشن دستیاب نہیں۔ فیکٹری کی فروخت ٹیم سے رابطہ کریں۔')}</p>
          : configError ? <p className="live-error" role="alert">{t('Could not load. Try again.', 'لوڈ نہیں ہو سکا۔ دوبارہ کوشش کریں۔')}<button className="live-text-button" onClick={loadConfig}>{t('Retry', 'دوبارہ کوشش کریں')}</button></p> : null
          : <BuyerLogin onSignedIn={load} onMustChange={setStarting} />}
        </>}
        <a href="#/overview" className="portal-staff-link">{t('Factory staff? Sign in here', 'فیکٹری کا عملہ؟ یہاں سائن اِن کریں')}</a>
      </PortalAuth> : identity.buyer.status !== 'active' ? <section className="portal-record erp-approval">
        <ShieldCheck size={36} aria-hidden="true" />
        <h1>{t(identity.buyer.status === 'pending' ? 'Waiting for the sales team to activate your company' : 'Your company access is not active',
          identity.buyer.status === 'pending' ? 'فروخت ٹیم کی جانب سے آپ کی کمپنی کے فعال ہونے کا انتظار' : 'آپ کی کمپنی کی رسائی فعال نہیں')}</h1>
        <p>{identity.buyer.status === 'pending' ? t('The factory sales team checks your company details, usually within one working day. Quotes, orders and invoices appear here once your company is active. You can sign out and come back any time.',
          'فیکٹری کی فروخت ٹیم آپ کی کمپنی کی تفصیلات جانچتی ہے، عام طور پر ایک کاروباری دن میں۔ فعال ہونے کے بعد کوٹیشنز، آرڈرز اور انوائسز یہاں نظر آئیں گے۔ آپ سائن آؤٹ کر کے کسی بھی وقت واپس آ سکتے ہیں۔')
          : t('Contact the factory sales team to ask why, or to have your access opened again.', 'وجہ جاننے یا رسائی دوبارہ کھلوانے کے لیے فیکٹری کی فروخت ٹیم سے رابطہ کریں۔')}</p>
      </section> : state && <BuyerWorkspaceView state={state} identity={identity} open={open} setOpen={setOpen} saved={saved} reload={load} />}
    </main>
  </div>;
}

type BuyerTab = 'approve' | 'orders' | 'purchase' | 'account';

/** What the buyer sees next for one record, in a sentence: the one thing to do, or that nothing is needed. */
function NextLine({ tone, title, text }: { tone: 'ok' | 'warn' | 'info'; title: string; text?: string }) {
  const Icon = tone === 'ok' ? CheckCircle2 : CircleAlert;
  return <div className={`portal-next is-${tone}`}><Icon size={20} aria-hidden="true" /><div><strong>{title}</strong>{text && <span>{text}</span>}</div></div>;
}

/** The signed-in buyer's work in the staff app's split view: lists on the left, the chosen record and its next step on the right. */
function BuyerWorkspaceView({ state, identity, open, setOpen, saved, reload }: { state: BuyerWorkspace; identity: BuyerIdentity; open: string; setOpen: (v: string) => void; saved: (message?: string) => Promise<void>; reload: () => Promise<void> }) {
  const { t, language } = useLanguage();
  const code = (value: string) => isolateIn(value, language);
  // Dates keep their order inside Urdu sentences.
  const factoryDate = (time: number) => isolateIn(dateOf(time), language);
  // A quote waits for approval while it is the newest sent revision and no revision of its purchase order is approved yet.
  const approvable = state.revisions.filter(r => {
    if (r.status !== 'sent') return false;
    const approved = state.revisions.some(x => x.status === 'approved' && x.buyer_po_id === r.buyer_po_id);
    const stale = state.revisions.some(x => x.buyer_po_id === r.buyer_po_id && x.version > r.version);
    return !approved && !stale;
  });
  const [tab, setTab] = useState<BuyerTab>(() => approvable.length ? 'approve' : 'orders'), [picked, setPicked] = useState(''), [refreshing, setRefreshing] = useState(false);
  const now = state.serverTime || Date.now();
  const dispatchesOf = (orderId: string) => state.dispatches.filter(d => d.sales_order_id === orderId);
  const deliveredDispatch = (id: string) => state.deliveries.some(y => y.dispatch_id === id);
  const orderStage = (o: BuyerWorkspace['orders'][number]): { tone: StatusTone; label: string } => {
    const sent = dispatchesOf(o.id);
    if (o.status === 'cancelled') return { tone: 'bad', label: t('Cancelled', 'منسوخ') };
    if (sent.some(d => !deliveredDispatch(d.id))) return { tone: 'warn', label: t('On the way: confirm when it arrives', 'راستے میں: پہنچنے پر تصدیق کریں') };
    if (o.status === 'dispatched' && sent.length) return { tone: 'done', label: t('Delivered', 'پہنچ گیا') };
    if (sent.length) return { tone: 'progress', label: t('Part delivered, rest being prepared', 'کچھ پہنچ گیا، باقی تیار ہو رہا ہے') };
    return { tone: 'progress', label: t('Confirmed, being prepared', 'تصدیق شدہ، تیار ہو رہا ہے') };
  };
  const balance = (i: BuyerWorkspace['invoices'][number]) => i.outstanding_minor ?? i.total_minor;
  const invoiceStage = (i: BuyerWorkspace['invoices'][number]): { tone: StatusTone; label: string } => {
    if (balance(i) === 0) return { tone: 'ok', label: t('Paid', 'ادا شدہ') };
    if (i.due_at && i.due_at < now) return { tone: 'bad', label: t('Overdue', 'مدت گزر گئی') };
    return (i.paid_minor ?? 0) > 0 ? { tone: 'warn', label: t('Part paid', 'جزوی ادا') } : { tone: 'warn', label: t('Not paid yet', 'ابھی ادا نہیں') };
  };
  const poStage = (status: string): { tone: StatusTone; label: string } => ({
    entered: { tone: 'progress' as StatusTone, label: t('With the factory for a price', 'قیمت کے لیے فیکٹری کے پاس') },
    quoted: { tone: 'warn' as StatusTone, label: t('Quote ready for you', 'کوٹیشن آپ کے لیے تیار') },
    confirmed: { tone: 'ok' as StatusTone, label: t('Confirmed order', 'تصدیق شدہ آرڈر') },
    cancelled: { tone: 'bad' as StatusTone, label: t('Cancelled', 'منسوخ') },
  }[status] ?? { tone: 'neutral' as StatusTone, label: t('In progress', 'جاری') });
  const due = state.invoices.reduce((sum, i) => sum + balance(i), 0);
  // An order's price is before GST; GST is added on its invoice. Once the invoice is issued the order shows the invoice's
  // own figures (before GST, GST and the total with GST), so the two pages agree to the paisa.
  const invoiceOf = (orderId: string) => state.invoices.find(i => i.sales_order_id === orderId);
  const withGst = (i: BuyerWorkspace['invoices'][number] | undefined) => i && i.subtotal_minor != null && i.tax_minor != null ? i : null;
  const gstLabel = (i: { tax_rate_bp?: number | null }) => i.tax_rate_bp != null ? t(`GST ${i.tax_rate_bp / 100}%`, `جی ایس ٹی ${code(`${i.tax_rate_bp / 100}%`)}`) : t('GST', 'جی ایس ٹی');
  const tag = ({ tone, label }: { tone: StatusTone; label: string }) => <StatusTag tone={tone} label={label} />;

  const tabs = [
    { id: 'approve', label: t('Quotes to approve', 'منظوری کے لیے کوٹیشن'), count: approvable.length },
    { id: 'orders', label: t('Orders', 'آرڈرز'), count: state.orders.length },
    { id: 'purchase', label: t('Your purchase orders', 'آپ کے پرچیز آرڈرز'), count: state.pos.length },
    { id: 'account', label: t('Invoices', 'انوائسز'), count: state.invoices.length },
  ];
  const items: Record<BuyerTab, SplitItem[]> = {
    approve: approvable.map(r => {
      const po = state.pos.find(p => p.id === r.buyer_po_id);
      return { id: r.id, title: t(`Quote for ${po?.reference ?? ''}`, `${code(po?.reference ?? '')} کی کوٹیشن`), meta: `${amount(r.quantity_milli, r.unit, t)}, ${t('delivery', 'ترسیل')} ${factoryDate(r.requested_delivery_at)}`,
        figure: rate(r.price_minor * r.quantity_milli / 1000, r.currency), status: tag({ tone: 'warn', label: t('Waiting for your approval', 'آپ کی منظوری کا انتظار') }), text: po?.specifications };
    }),
    orders: state.orders.map(o => {
      const invoiced = withGst(invoiceOf(o.id));
      return { id: o.id, title: o.reference, meta: [o.terms.po_reference && t(`Your PO ${o.terms.po_reference}`, `آپ کا آرڈر ${code(o.terms.po_reference)}`), amount(o.terms.quantity_milli, o.terms.unit, t)].filter(Boolean).join(', '),
        figure: invoiced ? <>{rate(invoiced.total_minor, invoiced.currency)}<small>{t('with GST', 'جی ایس ٹی سمیت')}</small></>
          : <>{rate(o.terms.price_minor * o.terms.quantity_milli / 1000, o.terms.currency)}<small>{t('before GST', 'جی ایس ٹی سے پہلے')}</small></>,
        status: tag(orderStage(o)), text: o.terms.specifications };
    }),
    purchase: state.pos.map(p => ({ id: p.id, title: p.reference, meta: `${amount(p.quantity_milli, p.unit, t)}, ${t('wanted by', 'مطلوبہ تاریخ')} ${factoryDate(p.requested_delivery_at)}`, status: tag(poStage(p.status)), text: p.specifications })),
    account: state.invoices.map(i => ({ id: i.id, title: i.number, meta: `${t('Issued', 'جاری')} ${factoryDate(i.issued_at)}${i.due_at ? `, ${t('due', 'آخری تاریخ')} ${factoryDate(i.due_at)}` : ''}`,
      figure: <>{rate(balance(i), i.currency)}<small>{balance(i) === i.total_minor ? t('due', 'واجب') : t(`of ${rate(i.total_minor, i.currency)}`, `${rate(i.total_minor, i.currency)} میں سے`)}</small></>, status: tag(invoiceStage(i)) })),
  };
  const emptyLists: Record<BuyerTab, string> = {
    approve: t('Nothing to approve right now. When the factory prices one of your purchase orders, the quote appears here.', 'ابھی منظوری کے لیے کچھ نہیں۔ جب فیکٹری آپ کے کسی آرڈر کی قیمت دے گی تو کوٹیشن یہاں آئے گی۔'),
    orders: t('No orders yet. An order appears here once you approve a quote.', 'ابھی کوئی آرڈر نہیں۔ کوٹیشن منظور کرنے کے بعد آرڈر یہاں آئے گا۔'),
    purchase: t('No purchase orders yet. Ask for a quote to send your first one.', 'ابھی کوئی پرچیز آرڈر نہیں۔ پہلا آرڈر بھیجنے کے لیے کوٹیشن مانگیں۔'),
    account: t('No invoices yet. Each confirmed order gets one invoice, shown here with what is paid and what is due.', 'ابھی کوئی انوائس نہیں۔ ہر تصدیق شدہ آرڈر کی ایک انوائس یہاں ادا شدہ اور بقایا رقم کے ساتھ نظر آئے گی۔'),
  };
  const chooseTab = (next: string) => { setTab(next as BuyerTab); setPicked(''); setOpen(''); };
  const ask = <button type="button" className="button primary" onClick={() => setOpen('po:new')}><Plus size={18} aria-hidden="true" />{t('Ask for a quote', 'کوٹیشن مانگیں')}</button>;

  // The new purchase order form replaces the lists while it is open.
  if (open === 'po:new') return <BuyerPoForm onSaved={async message => { setTab('purchase'); setPicked(''); await saved(message); }} onCancel={() => setOpen('')} />;

  const approveDetail = (id: string) => {
    const r = approvable.find(item => item.id === id);
    if (!r) return null;
    const po = state.pos.find(p => p.id === r.buyer_po_id);
    return <article className="portal-record">
      <div><h2>{t(`Quote for ${po?.reference ?? ''}`, `${code(po?.reference ?? '')} کی کوٹیشن`)}</h2><p className="live-muted">{t(`Revision ${r.version}, sent ${factoryDate(r.created_at)}`, `ترمیم ${r.version}، بھیجی گئی ${factoryDate(r.created_at)}`)}</p></div>
      <NextLine tone="warn" title={t('Your approval is needed', 'آپ کی منظوری درکار ہے')} text={t('Check the price, quantity and delivery date. Once you approve, the factory confirms the order and sends its invoice here.', 'قیمت، مقدار اور ترسیل کی تاریخ جانچیں۔ آپ کی منظوری کے بعد فیکٹری آرڈر کی تصدیق کر کے اس کی انوائس یہاں بھیجے گی۔')} />
      <StepFlow label={t('Quote steps', 'کوٹیشن کے مراحل')} current={1} steps={[{ icon: 'rfq', label: t('Quoted', 'کوٹیشن') }, { icon: 'approve', label: t('Your approval', 'آپ کی منظوری') }, { icon: 'deliver', label: t('Confirmed order', 'تصدیق شدہ آرڈر') }]} />
      <KeyFacts items={[
        { label: t('Total before GST', 'جی ایس ٹی سے پہلے کل'), value: <><b>{rate(r.price_minor * r.quantity_milli / 1000, r.currency)}</b> <small className="live-muted">{t('GST is added on the invoice.', 'جی ایس ٹی انوائس پر شامل ہوگا۔')}</small></> },
        { label: t('Price', 'قیمت'), value: `${rate(r.price_minor, r.currency)} / ${unitWord(r.unit, t)}` },
        { label: t('Quantity', 'مقدار'), value: amount(r.quantity_milli, r.unit, t) },
        { label: t('Delivery by', 'ترسیل کی تاریخ'), value: factoryDate(r.requested_delivery_at) },
        { label: t('Payment terms', 'ادائیگی کی شرائط'), value: <bdi>{r.payment_terms}</bdi> },
      ]} />
      <p className="erp-multiline" dir="auto">{r.specifications}</p>
      {r.note && <p className="live-muted">{t('Note from the factory:', 'فیکٹری کا نوٹ:')} <bdi>{r.note}</bdi></p>}
      {open === 'approve:' + r.id ? <ApproveForm revision={r} onSaved={async message => { setTab('orders'); setPicked(''); await saved(message); }} onCancel={() => setOpen('')} />
        : <div className="live-actions"><button className="button primary" onClick={() => setOpen('approve:' + r.id)}><CheckCircle2 size={18} aria-hidden="true" />{t('Review and approve', 'جائزہ لیں اور منظور کریں')}</button></div>}
    </article>;
  };

  const orderDetail = (id: string) => {
    const o = state.orders.find(item => item.id === id);
    if (!o) return null;
    const dispatches = dispatchesOf(o.id), waiting = dispatches.filter(d => !deliveredDispatch(d.id));
    const delivered = dispatches.length > 0 && !waiting.length && o.status === 'dispatched';
    const invoice = invoiceOf(o.id), invoiced = withGst(invoice);
    return <article className="portal-record">
      <div><h2><bdi>{o.reference}</bdi></h2><p className="live-muted">{t(`Confirmed ${factoryDate(o.terms.approved_at)}`, `تصدیق ${factoryDate(o.terms.approved_at)}`)}{o.terms.po_reference ? <>, {t('your PO', 'آپ کا آرڈر')} <bdi>{o.terms.po_reference}</bdi></> : null}</p></div>
      {waiting.length ? <NextLine tone="warn" title={t('Confirm delivery when the goods arrive', 'مال پہنچنے پر ترسیل کی تصدیق کریں')} text={t('The factory has sent goods on this order. Confirm below once they reach you.', 'فیکٹری نے اس آرڈر کا مال بھیج دیا ہے۔ آپ تک پہنچنے پر نیچے تصدیق کریں۔')} />
        : delivered ? <NextLine tone="ok" title={t('Delivered. Nothing to do on this order.', 'پہنچ گیا۔ اس آرڈر پر کچھ کرنا باقی نہیں۔')} />
        : dispatches.length ? <NextLine tone="info" title={t('Part delivered. The factory is preparing the rest.', 'کچھ پہنچ گیا۔ فیکٹری باقی تیار کر رہی ہے۔')} />
        : <NextLine tone="info" title={t('The factory is preparing this order', 'فیکٹری یہ آرڈر تیار کر رہی ہے')} text={t('You will see each delivery here when it leaves the factory.', 'ہر ترسیل فیکٹری سے نکلتے ہی یہاں نظر آئے گی۔')} />}
      <StepFlow label={t('Order progress', 'آرڈر کی پیش رفت')} current={delivered ? 3 : dispatches.length ? 2 : 1}
        steps={[{ icon: 'approve', label: t('Confirmed', 'تصدیق شدہ') }, { icon: 'dispatch', label: t('Sent', 'روانہ') }, { icon: 'deliver', label: t('Delivered', 'پہنچ گیا') }]} />
      <KeyFacts items={[
        ...(invoiced ? [
          { label: t('Before GST', 'جی ایس ٹی سے پہلے'), value: rate(invoiced.subtotal_minor!, invoiced.currency) },
          { label: gstLabel(invoiced), value: rate(invoiced.tax_minor!, invoiced.currency) },
          { label: t('Total with GST', 'جی ایس ٹی سمیت کل'), value: <b>{rate(invoiced.total_minor, invoiced.currency)}</b> },
        ] : [{ label: t('Order total before GST', 'جی ایس ٹی سے پہلے آرڈر کی کل رقم'), value: <><b>{rate(o.terms.price_minor * o.terms.quantity_milli / 1000, o.terms.currency)}</b> <small className="live-muted">{t('GST is added on the invoice.', 'جی ایس ٹی انوائس پر شامل ہوگا۔')}</small></> }]),
        { label: t('Quantity', 'مقدار'), value: `${amount(o.terms.quantity_milli, o.terms.unit, t)} × ${rate(o.terms.price_minor, o.terms.currency)}` },
        { label: t('Wanted by', 'مطلوبہ تاریخ'), value: factoryDate(o.terms.requested_delivery_at) },
        { label: t('Payment terms', 'ادائیگی کی شرائط'), value: <bdi>{o.terms.payment_terms}</bdi> },
      ]} />
      {dispatches.length > 0 && <section aria-label={t('Deliveries', 'ترسیلات')}><h3>{t('Deliveries', 'ترسیلات')}</h3><ul className="portal-lines">{dispatches.map(d => {
        const receipt = state.deliveries.find(y => y.dispatch_id === d.id);
        return <li key={d.id}><span><Truck size={18} aria-hidden="true" /> <b>{amount(d.quantity_milli, d.unit, t)}</b>{d.carrier ? <>, <bdi>{d.carrier}</bdi></> : null}<br />
          <small className="live-muted">{t('Sent', 'روانہ')} {factoryDate(d.dispatched_at)}{receipt ? `, ${t('received', 'وصول')} ${factoryDate(receipt.delivery_date)}` : ''}</small></span>
          {receipt ? <StatusTag tone="done" label={t('Received', 'وصول ہو گیا')} /> : open === `delivery:${d.id}`
            ? <BuyerDeliveryForm dispatch={d} onCancel={() => setOpen('')} onSaved={saved} />
            : <button className="button primary" onClick={() => setOpen(`delivery:${d.id}`)}><CheckCircle2 size={18} aria-hidden="true" />{t('Confirm delivery received', 'ترسیل موصول ہونے کی تصدیق')}</button>}
        </li>;
      })}</ul></section>}
      {invoice && <div className="live-actions"><button type="button" className="button" onClick={() => { setTab('account'); setPicked(invoice.id); }}><FileText size={18} aria-hidden="true" />{t(`Open invoice ${invoice.number}`, `انوائس ${code(invoice.number)} کھولیں`)}</button></div>}
    </article>;
  };

  const purchaseDetail = (id: string) => {
    const p = state.pos.find(item => item.id === id);
    if (!p) return null;
    const stage: Record<string, number> = { entered: 1, quoted: 2, confirmed: 3 };
    const quote = approvable.find(r => r.buyer_po_id === p.id);
    const order = state.orders.find(o => o.buyer_po_id === p.id);
    return <article className="portal-record">
      <div><h2><bdi>{p.reference}</bdi></h2><p className="live-muted">{t(`Sent ${factoryDate(p.created_at)}`, `بھیجا گیا ${factoryDate(p.created_at)}`)}</p></div>
      {p.status === 'entered' ? <NextLine tone="info" title={t('With the factory for a price', 'قیمت کے لیے فیکٹری کے پاس')} text={t('The sales team prices it and sends you a quote here. Nothing to do until then.', 'فروخت ٹیم قیمت لگا کر یہاں کوٹیشن بھیجے گی۔ تب تک کچھ کرنا نہیں۔')} />
        : quote ? <NextLine tone="warn" title={t('A quote is waiting for your approval', 'ایک کوٹیشن آپ کی منظوری کی منتظر ہے')} />
        : p.status === 'confirmed' ? <NextLine tone="ok" title={t('Confirmed as an order', 'آرڈر کے طور پر تصدیق شدہ')} />
        : p.status === 'cancelled' ? <NextLine tone="info" title={t('Cancelled', 'منسوخ')} text={t('Contact the sales team if this is not expected.', 'اگر یہ غیر متوقع ہے تو فروخت ٹیم سے رابطہ کریں۔')} /> : null}
      {p.status !== 'cancelled' && <StepFlow label={t('Purchase order steps', 'پرچیز آرڈر کے مراحل')} current={stage[p.status] ?? 0}
        steps={[{ icon: 'po', label: t('Sent', 'بھیجا') }, { icon: 'rfq', label: t('Quoted', 'کوٹیشن') }, { icon: 'deliver', label: t('Confirmed', 'تصدیق شدہ') }]} />}
      <KeyFacts items={[{ label: t('Quantity', 'مقدار'), value: amount(p.quantity_milli, p.unit, t) }, { label: t('Wanted by', 'مطلوبہ تاریخ'), value: factoryDate(p.requested_delivery_at) }, { label: t('Your payment terms', 'آپ کی ادائیگی کی شرائط'), value: <bdi>{p.payment_terms}</bdi> }]} />
      <p className="erp-multiline" dir="auto">{p.specifications}</p>
      {(quote || order) && <div className="live-actions">
        {quote && <button type="button" className="button primary" onClick={() => { setTab('approve'); setPicked(quote.id); }}>{t('Open the quote', 'کوٹیشن کھولیں')}</button>}
        {order && <button type="button" className="button" onClick={() => { setTab('orders'); setPicked(order.id); }}>{t('Open the order', 'آرڈر کھولیں')}</button>}
      </div>}
    </article>;
  };

  const invoiceDetail = (id: string) => {
    const invoice = state.invoices.find(item => item.id === id);
    if (!invoice) return null;
    const left = balance(invoice), stageOf = invoiceStage(invoice);
    return <article className="portal-record">
      <div className="split-title"><h2><bdi>{invoice.number}</bdi></h2>{tag(stageOf)}</div>
      {left === 0 ? <NextLine tone="ok" title={t('Paid in full. Thank you.', 'مکمل ادا ہو گئی۔ شکریہ۔')} />
        : <NextLine tone="warn" title={t(`${rate(left, invoice.currency)} still to pay`, `${rate(left, invoice.currency)} ادا کرنا باقی`)}
          text={invoice.due_at ? t(`Pay by ${factoryDate(invoice.due_at)}, as agreed with the sales team.`, `${factoryDate(invoice.due_at)} تک ادا کریں، جیسا فروخت ٹیم سے طے ہے۔`) : t('Pay as agreed with the sales team.', 'فروخت ٹیم سے طے شدہ طریقے سے ادا کریں۔')} />}
      <KeyFacts items={[
        { label: t('Invoice total', 'انوائس کی کل رقم'), value: rate(invoice.total_minor, invoice.currency) },
        { label: t('Paid', 'ادا شدہ'), value: rate(invoice.paid_minor ?? 0, invoice.currency) },
        ...((invoice.credited_minor ?? 0) > 0 ? [{ label: t('Credit notes', 'کریڈٹ نوٹس'), value: rate(invoice.credited_minor ?? 0, invoice.currency) }] : []),
        { label: t('Balance', 'بقایا'), value: <b>{rate(left, invoice.currency)}</b> },
        { label: t('Issued', 'جاری'), value: factoryDate(invoice.issued_at) },
        ...(invoice.due_at ? [{ label: t('Due date', 'آخری تاریخ'), value: factoryDate(invoice.due_at) }] : []),
      ]} />
      {(() => {
        const paid = state.payments.filter(p => p.invoice_id === invoice.id);
        return paid.length ? <section className="portal-payments" aria-label={t('Payments received', 'موصول ادائیگیاں')}>
          <h3>{t('Payments received', 'موصول ادائیگیاں')}</h3>
          <ul className="ui-rows">{paid.map(p => <li key={p.id} className="ui-row"><span>{factoryDate(p.created_at)}</span><b>{rate(p.amount_minor, p.currency || invoice.currency)}</b></li>)}</ul>
        </section> : null;
      })()}
      <InvoicePaper invoiceId={invoice.id} />
    </article>;
  };

  const renderDetail = (id: string) => (tab === 'approve' ? approveDetail(id) : tab === 'orders' ? orderDetail(id) : tab === 'purchase' ? purchaseDetail(id) : invoiceDetail(id))
    ?? <p className="split-none">{t('This item is no longer in the list.', 'یہ آئٹم اب فہرست میں نہیں۔')}</p>;

  return <>
    <div className="portal-head">
      <div><h1><bdi>{identity.buyer.name}</bdi></h1>
        <p>{due > 0 ? t(`${rate(due, state.invoices[0]?.currency ?? 'PKR')} due on your invoices`, `آپ کی انوائسز پر ${rate(due, state.invoices[0]?.currency ?? 'PKR')} واجب`) : t('Nothing due on your invoices.', 'آپ کی انوائسز پر کچھ واجب نہیں۔')}
          {identity.buyer.manager_name ? <> {t('Your contact at the factory:', 'فیکٹری میں آپ کا رابطہ:')} <bdi>{identity.buyer.manager_name}</bdi>.</> : null}</p></div>
      {ask}
    </div>
    <SplitView label={tabs.find(item => item.id === tab)?.label ?? ''} tabsLabel={t('Your records', 'آپ کے ریکارڈ')} tabs={tabs} tab={tab} onTab={chooseTab}
      items={items[tab]} selectedId={picked} onSelect={id => { setPicked(id); setOpen(''); }} renderDetail={renderDetail}
      onRefresh={() => { setRefreshing(true); void reload().finally(() => setRefreshing(false)); }} refreshing={refreshing}
      empty={emptyLists[tab]} emptyAction={tab === 'purchase' || tab === 'approve' ? ask : undefined} emptyDetail={t('Choose a record to see it here.', 'یہاں دیکھنے کے لیے کوئی ریکارڈ چنیں۔')} />
  </>;
}

/** PDF and Print for the buyer's own invoice, both from the buyer invoice route. Print reuses the staff app's A4 sheet. */
function InvoicePaper({ invoiceId }: { invoiceId: string }) {
  const { t } = useLanguage();
  const { print, sheet } = usePrintSheet();
  const [doc, setDoc] = useState<InvoiceDocData | null>(null), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const printIt = async () => {
    setBusy(true); setFailed(false);
    try { const made = doc ?? await buyerInvoiceDocument(invoiceId); flushSync(() => setDoc(made)); await print(); }
    catch { setFailed(true); } finally { setBusy(false); }
  };
  return <div className="live-actions">
    <PdfDownloadButton build={() => buyerInvoiceDocument(invoiceId)} primary />
    <PrintButton onPrint={() => void printIt()} disabled={busy} label={t('Print invoice', 'انوائس پرنٹ کریں')} />
    {failed && <p role="alert" className="live-error">{t('The invoice could not be opened for printing. Try again.', 'انوائس پرنٹ کے لیے نہیں کھل سکی۔ دوبارہ کوشش کریں۔')}</p>}
    {doc && sheet(<InvoicePrint doc={doc} />)}
  </div>;
}

function BuyerDeliveryForm({ dispatch, onCancel, onSaved }: { dispatch: SalesDispatch; onCancel: () => void; onSaved: (message?: string) => Promise<void> }) {
  const { t } = useLanguage();
  const [id] = useState(() => crypto.randomUUID()), [note, setNote] = useState('');
  const receiptAt = useRef(0);
  return <AsyncForm title={t('Confirm delivery received', 'ترسیل موصول ہونے کی تصدیق')} submit={t('Confirm receipt', 'وصولی کی تصدیق')} onCancel={onCancel}
    note={t('Confirm only after this shipment has arrived. This records your receipt permanently; it does not change the invoice amount or agreed payment terms.', 'صرف یہ کھیپ پہنچنے کے بعد تصدیق کریں۔ وصولی مستقل محفوظ ہوگی؛ انوائس کی رقم اور متفقہ ادائیگی کی شرائط تبدیل نہیں ہوں گی۔')}
    onSubmit={async () => {
      // Keep the receipt timestamp with this request so a retry after a lost response is identical.
      receiptAt.current ||= Date.now();
      await call('/deliveries/confirm', { id, dispatchId: dispatch.id, deliveryDate: receiptAt.current, note });
      await onSaved(t('Delivery receipt saved.', 'ترسیل کی وصولی محفوظ ہو گئی۔'));
    }}>
    <p>{quantity(dispatch.quantity_milli)} {dispatch.unit}</p>
    <Field>{t('Receipt note (optional)', 'وصولی کا نوٹ (اختیاری)')}<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={500} /></Field>
    <Field><input type="checkbox" required />{t('I have received this shipment.', 'مجھے یہ کھیپ موصول ہو گئی ہے۔')}</Field>
  </AsyncForm>;
}

function ApproveForm({ revision, onSaved, onCancel }: { revision: QuoteRevision; onSaved: (message?: string) => Promise<void>; onCancel: () => void }) {
  const { t } = useLanguage(); const [note, setNote] = useState('');
  const total = revision.price_minor * revision.quantity_milli / 1000;
  return <AsyncForm title={t('Approve this quote revision', 'اس کوٹیشن ترمیم کی منظوری دیں')} detail={`${t('Revision', 'ترمیم')} ${revision.version}, ${rate(total, revision.currency)}`}
    submit={t('Approve and confirm the order', 'منظور کریں اور آرڈر مستقل کریں')} onCancel={onCancel}
    note={t('Approval is final and cannot be undone: the factory then confirms the order at these terms and issues its invoice. Only the newest revision can be approved.', 'منظوری حتمی ہے اور واپس نہیں ہو سکتی: اس کے بعد فیکٹری انہی شرائط پر آرڈر کی تصدیق کر کے اس کی انوائس جاری کرے گی۔ صرف تازہ ترین ترمیم منظور ہو سکتی ہے۔')}
    onSubmit={async () => {
      const result = await call<{ already: boolean }>('/approve', { revisionId: revision.id, version: revision.version, note });
      await onSaved(result.already ? t('This revision was already approved. Nothing changed.', 'یہ ترمیم پہلے ہی منظور ہو چکی ہے۔ کچھ نہیں بدلا۔')
        : t('Approved. The factory confirms the order and sends its invoice here.', 'منظور۔ فیکٹری آرڈر کی تصدیق کر کے اس کی انوائس یہاں بھیجے گی۔'));
    }}>
    <p>{quantity(revision.quantity_milli)} {revision.unit} × {rate(revision.price_minor, revision.currency)} = <b>{rate(total, revision.currency)}</b></p>
    <label className="erp-confirm"><input type="checkbox" required />{t('I accept these specifications, quantity, price and delivery date for our company.', 'میں ان تفصیلات، مقدار، قیمت اور ترسیل کی تاریخ کو اپنی کمپنی کی جانب سے قبول کرتا ہوں۔')}</label>
    <Field>{t('Approval note (optional)', 'منظوری نوٹ (اختیاری)')}<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={1000} /></Field>
  </AsyncForm>;
}

function BuyerPoForm({ onSaved, onCancel }: { onSaved: (message?: string) => Promise<void>; onCancel: () => void }) {
  const { t } = useLanguage(); const [id] = useState(crypto.randomUUID());
  const [reference, setReference] = useState(''), [specifications, setSpecifications] = useState('');
  const [qty, setQty] = useState(''), [unit, setUnit] = useState<'kg' | 'metre' | 'piece'>('kg');
  const [delivery, setDelivery] = useState(localFactoryInput(Date.now() + 21 * 86400000)), [terms, setTerms] = useState('');
  return <AsyncForm title={t('Submit a purchase order', 'پرچیز آرڈر جمع کروائیں')} submit={t('Send to the factory', 'فیکٹری کو بھیجیں')} onCancel={onCancel}
    note={t('The factory enters this order and quotes it. Submitted details cannot be edited; contact the sales team for changes.', 'فیکٹری یہ آرڈر درج کرکے کوٹیشن دے گی۔ جمع کروائی گئی تفصیلات تبدیل نہیں ہو سکتیں؛ تبدیلی کے لیے فروخت ٹیم سے رابطہ کریں۔')}
    onSubmit={async () => {
      await call('/pos', { id, reference, specifications, quantityMilli: fixedInput(qty, 3, 'Quantity'), unit, requestedDeliveryAt: factoryInput(delivery), paymentTerms: terms });
      await onSaved(t('Purchase order submitted to the factory.', 'پرچیز آرڈر فیکٹری کو بھیج دیا گیا۔'));
    }}>
    <Field>{t('Your PO reference', 'آپ کا آرڈر نمبر')}<input value={reference} onChange={e => setReference(e.target.value)} required minLength={2} maxLength={100} dir="ltr" /></Field>
    <Field>{t('Specifications', 'تفصیلات')}<textarea value={specifications} onChange={e => setSpecifications(e.target.value)} required minLength={5} maxLength={4000} /></Field>
    <div className="live-fields"><Field>{t('Quantity', 'مقدار')}<input inputMode="decimal" value={qty} onChange={e => setQty(e.target.value)} required /></Field>
      <Field>{t('Unit', 'اکائی')}<select value={unit} onChange={e => setUnit(e.target.value as 'kg' | 'metre' | 'piece')}><option value="kg">{t('kg', 'کلو')}</option><option value="metre">{t('metres', 'میٹر')}</option><option value="piece">{t('pieces', 'عدد')}</option></select></Field></div>
    <Field>{t('Requested delivery (PKT)', 'مطلوبہ ترسیل (پاکستان)')}<input type="datetime-local" value={delivery} onChange={e => setDelivery(e.target.value)} required /></Field>
    <Field>{t('Your payment terms', 'آپ کی ادائیگی کی شرائط')}<textarea value={terms} onChange={e => setTerms(e.target.value)} required minLength={3} maxLength={1000} placeholder={t('Net 30 days after delivery', 'ڈیلیوری کے 30 دن بعد')} /></Field>
  </AsyncForm>;
}

function BuyerLogin({ onSignedIn, onMustChange }: { onSignedIn: () => Promise<void>; onMustChange: (starting: string) => void }) {
  const { t } = useLanguage(); const [email, setEmail] = useState(''), [password, setPassword] = useState('');
  return <AsyncForm title={t('Sign in with your company email', 'اپنی کمپنی کی ای میل سے سائن اِن کریں')} submit={t('Sign in', 'سائن اِن')} note={t('New here? Register your company; the sales team activates it after a check. Forgot your password? Ask the factory sales team to reset it.', 'پہلی بار؟ اپنی کمپنی رجسٹر کریں؛ فروخت ٹیم جانچ کے بعد اسے فعال کرتی ہے۔ پاس ورڈ بھول گئے؟ فیکٹری کی فروخت ٹیم سے ری سیٹ کروائیں۔')}
    onSubmit={async () => { const answer = await call<{ mustChangePassword?: boolean }>('/login', { email, password }); const typed = password; setPassword(''); if (answer.mustChangePassword) onMustChange(typed); else await onSignedIn(); }}>
    <Field>{t('Email', 'ای میل')}<input type="email" autoComplete="username" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} required maxLength={254} /></Field>
    <PasswordField label={t('Password', 'پاس ورڈ')} value={password} onChange={setPassword} />
  </AsyncForm>;
}

function BuyerRegistration({ onSent }: { onSent: () => void }) {
  const { t } = useLanguage();
  const [step, setStep] = useState(0);
  const [company, setCompany] = useState(''), [contactName, setContactName] = useState(''), [email, setEmail] = useState(''), [phone, setPhone] = useState(''), [city, setCity] = useState('');
  const [password, setPassword] = useState(''), [again, setAgain] = useState('');
  // One request id per opening of the form: a resend after a lost answer is answered as saved, not "already registered".
  const [requestId] = useKeptRequestId(null);
  return <section className="yf-registration"><h2>{t('Register your company', 'اپنی کمپنی رجسٹر کریں')}</h2>
    <Steps label={t('Registration steps', 'رجسٹریشن کے مراحل')}>
      {(['Company', 'Contact', 'Review'] as const).map((name, index) => <Step key={name} title={t(name, ['کمپنی', 'رابطہ', 'جائزہ'][index])} state={index < step ? 'done' : index === step ? 'current' : 'later'} />)}
    </Steps>
    {step === 0 && <div className="yf-registration-fields"><Field>{t('Company name', 'کمپنی کا نام')}<input value={company} onChange={e => setCompany(e.target.value)} required minLength={2} maxLength={120} autoComplete="organization" /></Field><Field>{t('City (optional)', 'شہر (اختیاری)')}<input value={city} onChange={e => setCity(e.target.value)} maxLength={100} autoComplete="address-level2" /></Field><ActionBar primary={{ label: t('Next', 'اگلا'), onClick: () => setStep(1), disabled: company.trim().length < 2 }} /> </div>}
    {step === 1 && <div className="yf-registration-fields"><Field>{t('Contact name', 'رابطے کا نام')}<input value={contactName} onChange={e => setContactName(e.target.value)} required minLength={2} maxLength={80} autoComplete="name" /></Field><Field>{t('Email', 'ای میل')}<input type="email" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} required maxLength={254} autoComplete="username" /></Field><Field>{t('Phone with country code', 'ملکی کوڈ کے ساتھ فون')}<input type="tel" dir="ltr" value={phone} onChange={e => setPhone(e.target.value)} required maxLength={30} placeholder="+923001234567" autoComplete="tel" /></Field><ActionBar secondary={{ label: t('Back', 'واپس'), onClick: () => setStep(0) }} primary={{ label: t('Next', 'اگلا'), onClick: () => setStep(2), disabled: contactName.trim().length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !phone.trim() }} /></div>}
    {step === 2 && <AsyncForm title={t('Review and create account', 'جائزہ لیں اور اکاؤنٹ بنائیں')} submit={t('Request approval', 'منظوری کی درخواست کریں')} note={t('The factory sales team verifies your company details before activating the portal.', 'فیکٹری کی فروخت ٹیم پورٹل فعال کرنے سے پہلے آپ کی کمپنی کی تفصیلات کی تصدیق کرتی ہے۔')}
    onSubmit={async () => {
      if (password !== again) throw Error(t('The passwords do not match.', 'پاس ورڈ ایک جیسے نہیں ہیں۔'));
      await call('/register', { id: requestId, company, contactName, email, phone, city, password }); setPassword(''); setAgain(''); onSent();
    }}>
    <p>{t('Company', 'کمپنی')}: <strong>{company}</strong>{city ? `, ${city}` : ''}</p><p>{t('Contact', 'رابطہ')}: <strong>{contactName}</strong></p><p dir="ltr">{email}, {phone}</p>
    <PasswordField label={t('Choose password', 'پاس ورڈ منتخب کریں')} value={password} onChange={setPassword} isNew />
    <PasswordField label={t('Repeat password', 'پاس ورڈ دوبارہ درج کریں')} value={again} onChange={setAgain} isNew rule={false} />
    <button type="button" className="yf-registration-back" onClick={() => setStep(1)}>{t('Back', 'واپس')}</button>
  </AsyncForm>}</section>;
}
