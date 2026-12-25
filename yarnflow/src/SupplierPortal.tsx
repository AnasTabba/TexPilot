import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, CircleAlert, Send, ShieldCheck } from 'lucide-react';
import { AsyncForm, Field } from './shared/forms';
import { useKeptRequestId } from './shared/kept-draft';
import { inventoryRequest, InventoryError } from './inventory-client';
import { useLanguage } from './shared/i18n';
import { isolateIn } from './shared/bidi';
import { CategoryPicker, DispatchNotice } from './ErpCommon';
import { SplitView, type SplitItem } from './SplitView';
import { KeyFacts, StatusTag, type StatusTone } from './shared/ui';
import { PrintButton, usePrintSheet } from './shared/print-sheet';
import { PurchaseOrderPrint, purchaseOrderPrintable } from './purchase-order-print';
import { ChooseOwnPassword, PasswordField, PortalAuth, PortalHeader, SESSION_ENDED, guarded } from './portal-shell';
import { type ProcurementRfq, type ProcurementState, type PurchaseOrder, type Supplier, type SupplierBid, type SupplierCategory, type SupplierIdentity, quantity, rate, fixedInput, factoryInput, localFactoryInput } from './erp-client';
import { factoryDate as dateOf } from './sales-client';
import './erp.css';

// Every call goes through `api`: a refusal reads as a plain sentence, and a session that ended while signed in sends
// the supplier back to sign-in with a message saying so.
let sessionEnded = () => {};
const api = guarded(inventoryRequest, ['/portal/login', '/portal/register', '/portal/config', '/portal/logout'], () => sessionEnded());

type Translate = (english: string, urdu?: string) => string;
// The container list is stored as JSON text; a bad value must not break the record.
const containersOf = (json: string): string[] => { try { const value = JSON.parse(json); return Array.isArray(value) ? value.map(String) : []; } catch { return []; } };
const unitWord = (unit: string, t: Translate) => unit === 'tonne' ? t('tonnes', 'ٹن') : unit === 'kg' ? t('kg', 'کلو') : unit;
const amount = (milli: number, unit: string, t: Translate) => `${quantity(milli)} ${unitWord(unit, t)}`;
type Tab = 'prices' | 'orders' | 'shipments';

export default function SupplierPortal() {
  const { t, fromServer } = useLanguage();
  const [identity, setIdentity] = useState<SupplierIdentity | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [config, setConfig] = useState<{ categories: SupplierCategory[]; factory: string | null; registrationAvailable: boolean } | null>(null);
  const [mode, setMode] = useState<'login' | 'register' | 'sent'>('login'); const [state, setState] = useState<ProcurementState | null>(null);
  const [notice, setNotice] = useState(''), [ended, setEnded] = useState(false);
  // The starting password just typed at sign-in, while the portal waits for the company's own (memory only).
  const [starting, setStarting] = useState<string | null>(null);
  const signedIn = useRef(false);
  const signedOut = useCallback((why: 'ended' | 'left') => { signedIn.current = false; setIdentity(null); setState(null); setNotice(''); setMode('login'); setStarting(null); setEnded(why === 'ended'); }, []);
  useEffect(() => { sessionEnded = () => { if (signedIn.current) signedOut('ended'); }; return () => { sessionEnded = () => {}; }; }, [signedOut]);
  const load = useCallback(async () => {
    try {
      const me = await api<SupplierIdentity>('/portal/me');
      // Another company's records never stay on screen: a different account clears what was shown before.
      setIdentity(previous => { if (previous && previous.supplier.id !== me.supplier.id) setState(null); return me; });
      signedIn.current = true; setEnded(false);
      if (me.supplier.status === 'approved') setState(await api<ProcurementState>('/portal/workspace')); else setState(null);
      setError('');
    } catch (e) {
      if (e instanceof InventoryError && e.status === 401) { if (!signedIn.current) { setIdentity(null); setState(null); } }
      else setError(e instanceof Error ? e.message : t('This could not be loaded. Try again.', 'یہ لوڈ نہیں ہو سکا۔ دوبارہ کوشش کریں۔'));
    } finally { setLoading(false); }
  }, [t]);
  useEffect(() => { void api<typeof config>('/portal/config').then(setConfig).catch(e => setError(e instanceof Error ? e.message : '')); void load(); }, [load]);
  useEffect(() => { const focus = () => { if (!document.hidden && signedIn.current) void load(); }; const timer = setInterval(focus, 30000); window.addEventListener('focus', focus); return () => { clearInterval(timer); window.removeEventListener('focus', focus); }; }, [load]);
  const saved = async (message?: string) => { setNotice(message ?? t('Saved.', 'محفوظ ہو گیا۔')); await load(); };
  const signOut = async () => { try { await api('/portal/logout', {}); signedOut('left'); setNotice(t('You are signed out.', 'آپ سائن آؤٹ ہو گئے ہیں۔')); } catch (e) { setError(e instanceof Error ? e.message : ''); } };
  const factory = config?.factory ?? null;
  const status = identity?.supplier.status;

  return <div className="erp-portal yf-supplier">
    <PortalHeader kind="supplier" factory={factory} company={identity?.supplier.name} person={identity?.user.name} onSignOut={identity ? () => void signOut() : undefined} />
    <main className={`erp-portal-main${!identity ? ' is-auth' : ''}`}>
      {error && <p className="live-error" role="alert"><CircleAlert aria-hidden="true" />{fromServer(error)}<button className="live-text-button" onClick={() => void load()}>{t('Retry', 'دوبارہ کوشش کریں')}</button></p>}
      {notice && <p className="live-success" role="status">{t(notice)}</p>}
      {loading ? <p role="status">{t('Opening your portal…', 'آپ کا پورٹل کھل رہا ہے…')}</p> : !identity ? <PortalAuth kind="supplier" factory={factory} points={[
        ['See the factory’s price requests for your yarn types', 'اپنی دھاگے کی اقسام کے لیے فیکٹری کی قیمت کی درخواستیں دیکھیں'],
        ['Send or change your price before the deadline', 'آخری تاریخ سے پہلے اپنی قیمت بھیجیں یا بدلیں'],
        ['Print your purchase orders and record each shipment you send', 'اپنے پرچیز آرڈر پرنٹ کریں اور ہر بھیجی گئی کھیپ درج کریں'],
      ]}>
        {ended && <p className="live-warning portal-ended" role="alert"><CircleAlert size={20} aria-hidden="true" />{t(SESSION_ENDED)}</p>}
        {starting !== null ? <ChooseOwnPassword current={starting} send={body => api('/portal/password', body)}
          onDone={async () => { setStarting(null); setNotice(t('Your own password is saved. Use it from now on.', 'آپ کا اپنا پاس ورڈ محفوظ ہو گیا۔ آئندہ یہی استعمال کریں۔')); await load(); }}
          onSignOut={() => { setStarting(null); void api('/portal/logout', {}).catch(() => {}); }} /> : <>
        <div className="live-segments" role="group" aria-label={t('Supplier account', 'سپلائر اکاؤنٹ')}><button type="button" aria-pressed={mode !== 'register'} onClick={() => setMode('login')}>{t('Supplier sign in', 'سپلائر سائن اِن')}</button><button type="button" aria-pressed={mode === 'register'} onClick={() => setMode('register')}>{t('Register company', 'کمپنی رجسٹر کریں')}</button></div>
        {mode === 'sent' && <p className="live-success" role="status">{t('Registration saved. The factory checks your company before you can give prices. Sign in any time to see whether it is approved.', 'رجسٹریشن محفوظ ہو گئی۔ قیمت دینے سے پہلے فیکٹری آپ کی کمپنی کی جانچ کرتی ہے۔ منظوری کی حالت دیکھنے کے لیے کسی بھی وقت سائن اِن کریں۔')}</p>}
        {mode === 'register' ? config?.registrationAvailable ? <SupplierRegistration categories={config.categories} onSent={() => setMode('sent')} /> : <p className="live-panel">{t('Registration is not available. Contact the factory admin.', 'رجسٹریشن دستیاب نہیں ہے۔ فیکٹری ایڈمن سے رابطہ کریں۔')}</p> : <SupplierLogin onSignedIn={load} onMustChange={setStarting} />}
        </>}
        <a href="#/overview" className="portal-staff-link">{t('Factory staff? Sign in here', 'فیکٹری کا عملہ؟ یہاں سائن اِن کریں')}</a>
      </PortalAuth> : status !== 'approved' ? <section className="portal-record erp-approval">
        <ShieldCheck size={36} aria-hidden="true" />
        <h1>{status === 'pending' ? t('Waiting for admin approval', 'ایڈمن کی منظوری کا انتظار') : status === 'suspended' ? t('Supplier access suspended', 'سپلائر رسائی معطل ہے') : t('Registration not approved', 'رجسٹریشن منظور نہیں ہوئی')}</h1>
        <p>{status === 'pending' ? t('The factory checks your company and contact details. Price requests and orders appear here once you are approved. You can sign out and come back any time.', 'فیکٹری آپ کی کمپنی اور رابطے کی تفصیلات جانچتی ہے۔ منظوری کے بعد قیمت کی درخواستیں اور آرڈر یہاں نظر آئیں گے۔ آپ سائن آؤٹ کر کے کسی بھی وقت واپس آ سکتے ہیں۔')
          : t('Contact the factory if your details need correcting or to ask why.', 'تفصیلات درست کروانے یا وجہ جاننے کے لیے فیکٹری سے رابطہ کریں۔')}</p>
      </section> : state && <SupplierWork state={state} supplier={identity.supplier} factory={factory ?? ''} saved={saved} reload={load} />}
    </main>
  </div>;
}

/** What to do next on one record, in a sentence. */
function NextLine({ tone, title, text }: { tone: 'ok' | 'warn' | 'info'; title: string; text?: string }) {
  const Icon = tone === 'ok' ? CheckCircle2 : CircleAlert;
  return <div className={`portal-next is-${tone}`}><Icon size={20} aria-hidden="true" /><div><strong>{title}</strong>{text && <span>{text}</span>}</div></div>;
}

/** The approved supplier's work in the staff app's split view: price requests, orders and shipments. */
function SupplierWork({ state, supplier, factory, saved, reload }: { state: ProcurementState; supplier: Supplier; factory: string; saved: (message?: string) => Promise<void>; reload: () => Promise<void> }) {
  const { t, language } = useLanguage();
  const code = (value: string) => isolateIn(value, language);
  // Dates keep their order inside Urdu sentences.
  const factoryDate = (time: number) => isolateIn(dateOf(time), language);
  const now = Date.now();
  const sentOf = useCallback((orderId: string) => state.shipments.filter(s => s.purchase_order_id === orderId).reduce((n, s) => n + s.quantity_milli, 0), [state.shipments]);
  const requests = useMemo(() => state.rfqs.map(rfq => ({ rfq, bid: state.bids.find(b => b.rfq_id === rfq.id), order: state.orders.find(o => o.rfq_id === rfq.id) }))
    .filter(({ rfq, bid }) => (rfq.status === 'open' && rfq.deadline_at > now) || bid), [state, now]);
  const waiting = requests.filter(({ rfq, bid }) => !bid && rfq.status === 'open' && rfq.deadline_at > now);
  const toSend = state.orders.filter(o => o.approval_status === 'approved' && ['accepted', 'dispatched'].includes(o.status) && o.terms.quantity_milli > sentOf(o.id));
  const [tab, setTab] = useState<Tab>(() => waiting.length ? 'prices' : toSend.length ? 'orders' : 'prices'), [picked, setPicked] = useState(''), [open, setOpen] = useState(''), [refreshing, setRefreshing] = useState(false);
  const tag = (tone: StatusTone, label: string) => <StatusTag tone={tone} label={label} />;

  const requestStage = ({ rfq, bid, order }: typeof requests[number]): [StatusTone, string] =>
    order ? ['ok', t('Your price won: see Orders', 'آپ کی قیمت منظور: آرڈر دیکھیں')]
    : bid?.status === 'rejected' ? ['bad', t('Not chosen', 'منتخب نہیں ہوئی')]
    : rfq.status !== 'open' ? ['neutral', t('Closed', 'بند')]
    : bid ? ['progress', t('Price sent, the factory is comparing', 'قیمت بھیج دی، فیکٹری موازنہ کر رہی ہے')]
    : ['warn', t('Waiting for your price', 'آپ کی قیمت کا انتظار')];
  const orderStage = (o: PurchaseOrder): [StatusTone, string] => {
    const sent = sentOf(o.id);
    if (o.status === 'cancelled') return ['bad', t('Cancelled', 'منسوخ')];
    if (o.approval_status !== 'approved') return ['progress', t('Being approved at the factory', 'فیکٹری میں منظوری جاری')];
    if (o.status === 'received') return ['done', t('Received by the factory', 'فیکٹری کو موصول')];
    if (sent >= o.terms.quantity_milli) return ['progress', t('All sent, on the way', 'سب بھیج دیا، راستے میں')];
    return sent > 0 ? ['warn', t('Part sent: send the rest', 'کچھ بھیجا: باقی بھیجیں')] : ['warn', t('Ready to send', 'بھیجنے کے لیے تیار')];
  };
  const orderOf = (id: string) => state.orders.find(o => o.id === id);

  const tabs = [
    { id: 'prices', label: t('Price requests', 'قیمت کی درخواستیں'), count: requests.length },
    { id: 'orders', label: t('Orders', 'آرڈرز'), count: state.orders.length },
    { id: 'shipments', label: t('Shipments', 'روانگیاں'), count: state.shipments.length },
  ];
  const items: Record<Tab, SplitItem[]> = {
    prices: requests.map(r => ({ id: r.rfq.id, title: r.rfq.title, meta: `${r.rfq.reference}, ${amount(r.rfq.quantity_milli, r.rfq.unit, t)}, ${t('reply by', 'جواب کی آخری تاریخ')} ${factoryDate(r.rfq.deadline_at)}`,
      figure: r.bid ? <>{rate(r.bid.price_minor, r.bid.currency)}<small>/ {unitWord(r.rfq.unit, t)}</small></> : undefined, status: tag(...requestStage(r)), text: r.rfq.specifications })),
    orders: state.orders.map(o => ({ id: o.id, title: o.terms.title, meta: `${o.reference}, ${amount(o.terms.quantity_milli, o.terms.unit, t)}`, figure: rate(o.total_minor, o.terms.currency), status: tag(...orderStage(o)) })),
    shipments: state.shipments.map(s => { const o = orderOf(s.purchase_order_id); return { id: s.id, title: s.bill_of_lading, meta: [o?.reference, s.carrier, `${t('sent', 'روانہ')} ${factoryDate(s.dispatched_at)}`].filter(Boolean).join(', '),
      figure: amount(s.quantity_milli, o?.terms.unit ?? 'kg', t), status: o?.status === 'received' ? tag('done', t('Received by the factory', 'فیکٹری کو موصول')) : tag('progress', t('On the way', 'راستے میں')) }; }),
  };
  const empty: Record<Tab, string> = {
    prices: t('No price requests are waiting. When the factory asks for prices on your yarn types, they appear here.', 'قیمت کی کوئی درخواست باقی نہیں۔ جب فیکٹری آپ کی دھاگے کی اقسام کی قیمت مانگے گی تو درخواست یہاں آئے گی۔'),
    orders: t('No orders yet. When the factory accepts your price, the purchase order appears here.', 'ابھی کوئی آرڈر نہیں۔ فیکٹری آپ کی قیمت قبول کرے گی تو پرچیز آرڈر یہاں آئے گا۔'),
    shipments: t('No shipments yet. Record each shipment from its order once the goods leave.', 'ابھی کوئی روانگی نہیں۔ مال روانہ ہونے پر ہر کھیپ اس کے آرڈر سے درج کریں۔'),
  };
  const chooseTab = (next: string) => { setTab(next as Tab); setPicked(''); setOpen(''); };
  const done = async (message: string) => { setOpen(''); await saved(message); };

  const priceDetail = (id: string) => {
    const r = requests.find(x => x.rfq.id === id);
    if (!r) return null;
    const { rfq, bid, order } = r, canBid = rfq.status === 'open' && rfq.deadline_at > now && bid?.status !== 'rejected';
    return <article className="portal-record">
      <div><h2><bdi>{rfq.title}</bdi></h2><p className="live-muted"><bdi>{rfq.reference}</bdi></p></div>
      {order ? <NextLine tone="ok" title={t('The factory accepted your price', 'فیکٹری نے آپ کی قیمت قبول کر لی')} text={t(`Purchase order ${order.reference} is in Orders.`, `پرچیز آرڈر ${code(order.reference)} آرڈرز میں ہے۔`)} />
        : !bid && canBid ? <NextLine tone="warn" title={t(`Send your price by ${factoryDate(rfq.deadline_at)}`, `${factoryDate(rfq.deadline_at)} تک اپنی قیمت بھیجیں`)} text={t('You can change it until then.', 'تب تک آپ اسے بدل سکتے ہیں۔')} />
        : bid?.status === 'rejected' ? <NextLine tone="info" title={t('Your price was not chosen this time', 'اس بار آپ کی قیمت منتخب نہیں ہوئی')} text={bid.rejection_reason ? bid.rejection_reason : undefined} />
        : bid && canBid ? <NextLine tone="info" title={t('Price sent. The factory compares prices after the deadline.', 'قیمت بھیج دی۔ فیکٹری آخری تاریخ کے بعد قیمتوں کا موازنہ کرتی ہے۔')} text={t(`You can change it until ${factoryDate(rfq.deadline_at)}.`, `آپ ${factoryDate(rfq.deadline_at)} تک اسے بدل سکتے ہیں۔`)} />
        : <NextLine tone="info" title={t('This request is closed', 'یہ درخواست بند ہے')} />}
      <KeyFacts items={[
        { label: t('Quantity', 'مقدار'), value: amount(rfq.quantity_milli, rfq.unit, t) },
        { label: t('Deliver to', 'ترسیل کا پتہ'), value: <bdi>{rfq.delivery_location}</bdi> },
        { label: t('Wanted by', 'مطلوبہ تاریخ'), value: factoryDate(rfq.requested_delivery_at) },
        { label: t('Reply by', 'جواب کی آخری تاریخ'), value: factoryDate(rfq.deadline_at) },
        ...(bid ? [{ label: t('Your price', 'آپ کی قیمت'), value: <b>{rate(bid.price_minor, bid.currency)} / {unitWord(rfq.unit, t)}</b> }, { label: t('Your delivery date', 'آپ کی ترسیل کی تاریخ'), value: factoryDate(bid.delivery_at) }] : []),
      ]} />
      <p className="erp-multiline" dir="auto">{rfq.specifications}</p>
      {canBid && (open === 'bid:' + rfq.id ? <SupplierPriceForm key={rfq.id} rfq={rfq} previous={bid} onSaved={() => done(t('Price sent to the factory.', 'قیمت فیکٹری کو بھیج دی گئی۔'))} onCancel={() => setOpen('')} />
        : <div className="live-actions"><button className="button primary" onClick={() => setOpen('bid:' + rfq.id)}><Send size={18} aria-hidden="true" />{bid ? t('Change price', 'قیمت بدلیں') : t('Give price', 'قیمت دیں')}</button></div>)}
      {order && <div className="live-actions"><button type="button" className="button" onClick={() => { setTab('orders'); setPicked(order.id); }}>{t('Open the order', 'آرڈر کھولیں')}</button></div>}
    </article>;
  };

  const orderDetail = (id: string) => {
    const o = orderOf(id);
    if (!o) return null;
    const sent = sentOf(o.id), left = Math.max(0, o.terms.quantity_milli - sent), [tone] = orderStage(o);
    const ships = state.shipments.filter(s => s.purchase_order_id === o.id), rfq = state.rfqs.find(r => r.id === o.rfq_id);
    const sendable = o.approval_status === 'approved' && ['accepted', 'dispatched'].includes(o.status) && left > 0;
    return <article className="portal-record">
      <div className="split-title"><div><h2><bdi>{o.terms.title}</bdi></h2><p className="live-muted">{t('Purchase order', 'پرچیز آرڈر')} <bdi>{o.reference}</bdi></p></div>{tag(...orderStage(o))}</div>
      {sendable ? <NextLine tone="warn" title={t(`Send ${amount(left, o.terms.unit, t)} by ${factoryDate(o.terms.delivery_at)}`, `${factoryDate(o.terms.delivery_at)} تک ${amount(left, o.terms.unit, t)} بھیجیں`)} text={t('When the goods leave, record the shipment here with its bill of lading.', 'مال روانہ ہونے پر بل آف لیڈنگ کے ساتھ کھیپ یہاں درج کریں۔')} />
        : o.approval_status !== 'approved' ? <NextLine tone="info" title={t('The factory is approving this order. Do not send goods yet.', 'فیکٹری یہ آرڈر منظور کر رہی ہے۔ ابھی مال نہ بھیجیں۔')} />
        : tone === 'done' ? <NextLine tone="ok" title={t('The factory received this order. Nothing more to do.', 'فیکٹری کو یہ آرڈر موصول ہو گیا۔ مزید کچھ کرنا نہیں۔')} />
        : o.status === 'cancelled' ? <NextLine tone="info" title={t('This order is cancelled. Do not send goods.', 'یہ آرڈر منسوخ ہے۔ مال نہ بھیجیں۔')} />
        : <NextLine tone="ok" title={t('Everything is sent. The factory checks the goods when they arrive.', 'سب بھیج دیا گیا۔ پہنچنے پر فیکٹری مال کی جانچ کرے گی۔')} />}
      <KeyFacts items={[
        { label: t('Order total', 'آرڈر کی کل رقم'), value: <b>{rate(o.total_minor, o.terms.currency)}</b> },
        { label: t('Price', 'قیمت'), value: `${rate(o.terms.price_minor, o.terms.currency)} / ${unitWord(o.terms.unit, t)}` },
        { label: t('Quantity', 'مقدار'), value: amount(o.terms.quantity_milli, o.terms.unit, t) },
        { label: t('Sent so far', 'اب تک بھیجا'), value: amount(sent, o.terms.unit, t) },
        { label: t('Deliver by', 'ترسیل کی آخری تاریخ'), value: factoryDate(o.terms.delivery_at) },
        { label: t('Payment terms', 'ادائیگی کی شرائط'), value: <bdi>{o.terms.payment_terms}</bdi> },
        ...(rfq?.delivery_location ? [{ label: t('Deliver to', 'ترسیل کا پتہ'), value: <bdi>{rfq.delivery_location}</bdi> }] : []),
      ]} />
      <p className="erp-multiline" dir="auto">{o.terms.specifications}</p>
      {open === 'dispatch:' + o.id ? <DispatchNotice order={o} shipments={state.shipments} onSaved={() => done(t('Shipment recorded. The factory can see it now.', 'کھیپ درج ہو گئی۔ فیکٹری اب اسے دیکھ سکتی ہے۔'))} onCancel={() => setOpen('')} />
        : <div className="live-actions">
          {sendable && <button className="button primary" onClick={() => setOpen('dispatch:' + o.id)}><Send size={18} aria-hidden="true" />{t('Send goods', 'مال بھیجیں')}</button>}
          <OrderPaper order={o} rfq={rfq} supplier={supplier} factory={factory} />
        </div>}
      {ships.length > 0 && <section aria-label={t('Shipments on this order', 'اس آرڈر کی روانگیاں')}><h3>{t('Shipments on this order', 'اس آرڈر کی روانگیاں')}</h3><ul className="portal-lines">{ships.map(s =>
        <li key={s.id}><span><bdi className="split-code">{s.bill_of_lading}</bdi>, <bdi>{s.carrier}</bdi><br /><small className="live-muted">{t('Sent', 'روانہ')} {factoryDate(s.dispatched_at)}</small></span><span><b>{amount(s.quantity_milli, o.terms.unit, t)}</b></span></li>)}</ul></section>}
    </article>;
  };

  const shipmentDetail = (id: string) => {
    const s = state.shipments.find(x => x.id === id);
    if (!s) return null;
    const o = orderOf(s.purchase_order_id), containers = containersOf(s.containers_json);
    return <article className="portal-record">
      <div><h2><bdi>{s.bill_of_lading}</bdi></h2><p className="live-muted">{t('Bill of lading', 'بل آف لیڈنگ')}{o ? <>, {t('order', 'آرڈر')} <bdi>{o.reference}</bdi></> : null}</p></div>
      {o?.status === 'received' ? <NextLine tone="ok" title={t('The factory received this shipment', 'فیکٹری کو یہ کھیپ موصول ہو گئی')} />
        : <NextLine tone="info" title={t('On the way to the factory', 'فیکٹری کی طرف راستے میں')} text={t('The factory checks the goods when they arrive. Nothing to do now.', 'پہنچنے پر فیکٹری مال کی جانچ کرے گی۔ ابھی کچھ کرنا نہیں۔')} />}
      <KeyFacts items={[
        { label: t('Quantity', 'مقدار'), value: amount(s.quantity_milli, o?.terms.unit ?? 'kg', t) },
        { label: t('Carrier', 'شپنگ کمپنی'), value: <bdi>{s.carrier}</bdi> },
        { label: t('Sent', 'روانہ'), value: factoryDate(s.dispatched_at) },
        ...(containers.length ? [{ label: t('Containers', 'کنٹینر'), value: <bdi dir="ltr">{containers.join(', ')}</bdi> }] : []),
      ]} />
      {s.note && <p className="erp-multiline" dir="auto">{s.note}</p>}
      {o && <div className="live-actions"><button type="button" className="button" onClick={() => { setTab('orders'); setPicked(o.id); }}>{t('Open the order', 'آرڈر کھولیں')}</button></div>}
    </article>;
  };

  const renderDetail = (id: string) => (tab === 'prices' ? priceDetail(id) : tab === 'orders' ? orderDetail(id) : shipmentDetail(id))
    ?? <p className="split-none">{t('This item is no longer in the list.', 'یہ آئٹم اب فہرست میں نہیں۔')}</p>;
  const summary = [waiting.length ? t(`${waiting.length} price ${waiting.length === 1 ? 'request needs' : 'requests need'} your price`, `${waiting.length} درخواستوں پر آپ کی قیمت درکار ہے`) : '',
    toSend.length ? t(`${toSend.length} ${toSend.length === 1 ? 'order is' : 'orders are'} ready to send`, `${toSend.length} آرڈر بھیجنے کے لیے تیار`) : ''].filter(Boolean);

  return <>
    <div className="portal-head"><div><h1><bdi>{supplier.name}</bdi></h1><p>{summary.length ? summary.join(language === 'ur' ? '، ' : '. ') + (language === 'ur' ? '۔' : '.') : t('Nothing needs you right now.', 'ابھی آپ کے لیے کچھ باقی نہیں۔')}</p></div></div>
    <SplitView label={tabs.find(x => x.id === tab)?.label ?? ''} tabsLabel={t('Your work', 'آپ کا کام')} tabs={tabs} tab={tab} onTab={chooseTab}
      items={items[tab]} selectedId={picked} onSelect={id => { setPicked(id); setOpen(''); }} renderDetail={renderDetail}
      onRefresh={() => { setRefreshing(true); void reload().finally(() => setRefreshing(false)); }} refreshing={refreshing}
      empty={empty[tab]} emptyDetail={t('Choose a record to see it here.', 'یہاں دیکھنے کے لیے کوئی ریکارڈ چنیں۔')} />
  </>;
}

/** Print button for an approved purchase order: the staff app's A4 purchase order, with the supplier's own details. */
function OrderPaper({ order, rfq, supplier, factory }: { order: PurchaseOrder; rfq?: ProcurementRfq; supplier: Supplier; factory: string }) {
  const { t } = useLanguage();
  const { print, sheet } = usePrintSheet();
  if (!purchaseOrderPrintable(order)) return null;
  return <><PrintButton onPrint={() => void print()} label={t('Print purchase order', 'پرچیز آرڈر پرنٹ کریں')} />{sheet(<PurchaseOrderPrint order={order} rfq={rfq} supplier={supplier} factory={factory} />)}</>;
}

function SupplierPriceForm({ rfq, previous, onSaved, onCancel }: { rfq: ProcurementRfq; previous?: SupplierBid; onSaved: () => Promise<void>; onCancel: () => void }) {
  const { t, language } = useLanguage(); const factoryDate = (time: number) => isolateIn(dateOf(time), language); const [id] = useState(() => previous?.id || crypto.randomUUID()), [price, setPrice] = useState(previous ? String(previous.price_minor / 100) : ''), [delivery, setDelivery] = useState(() => localFactoryInput(previous?.delivery_at || rfq.requested_delivery_at)), [note, setNote] = useState(previous?.note || '');
  const version = previous?.version || 0, currency = 'PKR', validUntil = localFactoryInput(previous?.valid_until || rfq.deadline_at + 86400000);
  const unit = unitWord(rfq.unit, t), total = Number(price) > 0 ? Math.round(Number(price) * 100) * rfq.quantity_milli / 1000 : 0;
  return <AsyncForm title={previous ? t('Change your price', 'اپنی قیمت بدلیں') : t('Give a price', 'قیمت دیں')} detail={`${rfq.title}, ${amount(rfq.quantity_milli, rfq.unit, t)}`} submit={t('Send price', 'قیمت بھیجیں')} onCancel={onCancel}
    note={t(`The factory sees your price at once. You can change it until ${factoryDate(rfq.deadline_at)}.`, `فیکٹری آپ کی قیمت فوراً دیکھتی ہے۔ آپ ${factoryDate(rfq.deadline_at)} تک اسے بدل سکتے ہیں۔`)}
    onSubmit={async () => { await api('/portal/bids', { id, rfqId: rfq.id, version, quantityMilli: previous?.quantity_milli || rfq.quantity_milli, priceMinor: fixedInput(price, 2, 'Rate'), currency: previous?.currency || currency, paymentTerms: previous?.payment_terms || 'As per agreed terms', deliveryAt: factoryInput(delivery), validUntil: factoryInput(validUntil), note }); await onSaved(); }}>
    <Field>{t(`Price per ${rfq.unit} (PKR)`, `فی ${unit} قیمت (روپے)`)}<input type="number" inputMode="decimal" min="0.01" step="0.01" value={price} onChange={e => setPrice(e.target.value)} required dir="ltr" /></Field>
    <Field>{t('Delivery date (Pakistan time)', 'ترسیل کی تاریخ (پاکستانی وقت)')}<input type="datetime-local" value={delivery} onChange={e => setDelivery(e.target.value)} required /></Field>
    <Field>{t('Note (optional)', 'نوٹ (اختیاری)')}<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={2000} placeholder={t('Payment terms, freight, taxes', 'ادائیگی کی شرائط، کرایہ، ٹیکس')} /></Field>
    {total > 0 && <p className="portal-next is-info"><span>{t('Order total at this price', 'اس قیمت پر آرڈر کی کل رقم')}: <b>{rate(total, currency)}</b></span></p>}
  </AsyncForm>;
}

function SupplierLogin({ onSignedIn, onMustChange }: { onSignedIn: () => Promise<void>; onMustChange: (starting: string) => void }) {
  const { t } = useLanguage(); const [email, setEmail] = useState(''), [password, setPassword] = useState('');
  return <AsyncForm title={t('Sign in with your company email', 'اپنی کمپنی کی ای میل سے سائن اِن کریں')} submit={t('Sign in', 'سائن اِن')} note={t('New here? Register your company; the factory approves it after a check. Forgot your password? Ask the factory admin to reset it.', 'پہلی بار؟ اپنی کمپنی رجسٹر کریں؛ فیکٹری جانچ کے بعد اسے منظور کرتی ہے۔ پاس ورڈ بھول گئے؟ فیکٹری ایڈمن سے ری سیٹ کروائیں۔')} onSubmit={async () => { const answer = await api<{ mustChangePassword?: boolean }>('/portal/login', { email, password }); const typed = password; setPassword(''); if (answer.mustChangePassword) onMustChange(typed); else await onSignedIn(); }}>
    <Field>{t('Email', 'ای میل')}<input type="email" autoComplete="username" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} required maxLength={254} /></Field>
    <PasswordField label={t('Password', 'پاس ورڈ')} value={password} onChange={setPassword} />
  </AsyncForm>;
}

function SupplierRegistration({ categories, onSent }: { categories: SupplierCategory[]; onSent: () => void }) {
  const { t } = useLanguage(); const [company, setCompany] = useState(''), [contactName, setContactName] = useState(''), [email, setEmail] = useState(''), [phone, setPhone] = useState(''), [city, setCity] = useState(''), [password, setPassword] = useState(''), [again, setAgain] = useState(''), [selected, setSelected] = useState<string[]>([]);
  // One request id per opening of the form: a resend after a lost answer is answered as saved, not "already registered".
  const [requestId] = useKeptRequestId(null);
  return <AsyncForm title={t('Register your company', 'اپنی کمپنی رجسٹر کریں')} submit={t('Request approval', 'منظوری کی درخواست کریں')} note={t('The factory admin checks your company and contact details before approving access.', 'فیکٹری ایڈمن رسائی کی منظوری سے پہلے آپ کی کمپنی اور رابطے کی تصدیق کرتا ہے۔')} onSubmit={async () => { if (password !== again) throw Error(t('The passwords do not match.', 'پاس ورڈ ایک جیسے نہیں ہیں۔')); await api('/portal/register', { id: requestId, company, contactName, email, phone, city, password, categories: selected }); setPassword(''); setAgain(''); onSent(); }}>
    <Field>{t('Company name', 'کمپنی کا نام')}<input value={company} onChange={e => setCompany(e.target.value)} required minLength={2} maxLength={120} autoComplete="organization" /></Field>
    <div className="live-fields"><Field>{t('Contact name', 'رابطے کا نام')}<input value={contactName} onChange={e => setContactName(e.target.value)} required minLength={2} maxLength={80} autoComplete="name" /></Field><Field>{t('City (optional)', 'شہر (اختیاری)')}<input value={city} onChange={e => setCity(e.target.value)} maxLength={100} autoComplete="address-level2" /></Field></div>
    <div className="live-fields"><Field>{t('Email', 'ای میل')}<input type="email" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} required maxLength={254} autoComplete="username" /></Field><Field>{t('Phone with country code', 'ملکی کوڈ کے ساتھ فون')}<input type="tel" dir="ltr" value={phone} onChange={e => setPhone(e.target.value)} required maxLength={30} autoComplete="tel" placeholder="+923001234567" /></Field></div>
    <CategoryPicker categories={categories} value={selected} onChange={setSelected} />
    <PasswordField label={t('Choose password', 'پاس ورڈ منتخب کریں')} value={password} onChange={setPassword} isNew />
    <PasswordField label={t('Repeat password', 'پاس ورڈ دوبارہ درج کریں')} value={again} onChange={setAgain} isNew rule={false} />
  </AsyncForm>;
}
