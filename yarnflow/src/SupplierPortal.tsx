import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ClipboardList, LogOut, PackageCheck, RefreshCw, Send, ShieldCheck } from 'lucide-react';
import { AsyncForm, Field, errorMessage } from './shared/forms';
import { useKeptRequestId } from './shared/kept-draft';
import { inventoryRequest as api, InventoryError } from './inventory-client';
import { LanguageSelect, useLanguage } from './shared/i18n';
import { Cone } from './Cone';
import { CategoryPicker, DispatchNotice } from './ErpCommon';
import { StatusTag } from './PortalCommon';
import { EmptyState, JobTile, LoadingLines, RowCard } from './shared/ui';
import { type ProcurementState, type SupplierCategory, type SupplierIdentity, quantity, rate, fixedInput, factoryInput, localFactoryInput } from './erp-client';
import './erp.css';

type View = 'home' | 'prices' | 'orders' | 'send';
export default function SupplierPortal() {
 const { t } = useLanguage(); const [identity, setIdentity] = useState<SupplierIdentity | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
 const [config, setConfig] = useState<{ categories: SupplierCategory[]; factory: string; registrationAvailable: boolean } | null>(null);
 const [mode, setMode] = useState<'login' | 'register' | 'sent'>('login'); const [state, setState] = useState<ProcurementState | null>(null);
 const [open, setOpen] = useState(''), [notice, setNotice] = useState(''), [view, setView] = useState<View>('home'), [query, setQuery] = useState(''), [selectedOrder, setSelectedOrder] = useState('');
 const load = useCallback(async () => {
  try { const me = await api<SupplierIdentity>('/portal/me'); setIdentity(me); if (me.supplier.status === 'approved') setState(await api<ProcurementState>('/portal/workspace')); else setState(null); setError(''); }
  catch (e) { if (e instanceof InventoryError && e.status === 401) { setIdentity(null); setState(null); } else setError(errorMessage(e)); }
  finally { setLoading(false); }
 }, []);
 useEffect(() => { void api<typeof config>('/portal/config').then(setConfig).catch(e => setError(errorMessage(e))); void load(); }, [load]);
 useEffect(() => { const focus = () => { if (!document.hidden) void load(); }; const timer = setInterval(focus, 30000); window.addEventListener('focus', focus); return () => { clearInterval(timer); window.removeEventListener('focus', focus); }; }, [load]);
 const saved = async () => { setOpen(''); setNotice(t('Saved.', 'محفوظ ہو گیا۔')); await load(); };
 const eligibleRequests = useMemo(() => (state?.rfqs || []).map(rfq => ({ rfq, bid: state?.bids.find(b => b.rfq_id === rfq.id) })).filter(({ rfq }) => rfq.status === 'open' && rfq.deadline_at > Date.now()), [state]);
 const requests = eligibleRequests.filter(({ bid }) => !bid);
 const orders = state?.orders || [];
 const dispatchable = orders.filter(o => ['accepted', 'dispatched'].includes(o.status) && o.terms.quantity_milli > (state?.shipments || []).filter(s => s.purchase_order_id === o.id).reduce((n, s) => n + s.quantity_milli, 0));
 const filteredRequests = eligibleRequests.filter(({ rfq }) => `${rfq.title} ${rfq.reference} ${rfq.specifications}`.toLowerCase().includes(query.toLowerCase()));
 const filteredOrders = orders.filter(o => `${o.terms.title} ${o.reference}`.toLowerCase().includes(query.toLowerCase()));
 const filteredDispatch = dispatchable.filter(o => `${o.terms.title} ${o.reference}`.toLowerCase().includes(query.toLowerCase()));
 return <div className="erp-portal"><style>{`.supplier-home-tiles{gap:16px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}@media(max-width:640px){.supplier-home-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:360px){.supplier-home-tiles{grid-template-columns:1fr}}`}</style><header className="erp-portal-header"><a href="#/overview" className="live-brand"><Cone hue="var(--brand)" size={28} />TexPilot</a><span>{t('Supplier portal', 'سپلائر پورٹل')}</span><LanguageSelect />{identity && <button className="button" onClick={async () => { try { await api('/portal/logout', {}); setIdentity(null); setState(null); setView('home'); setNotice(''); } catch (e) { setError(errorMessage(e)); } }}><LogOut size={18} />{t('Sign out', 'سائن آؤٹ')}</button>}</header>
  <main className={`erp-portal-main${!identity ? ' is-auth' : ''}`}>
   <div className="live-page-heading"><div><h1>{identity ? identity.supplier.name : t('Work with our factory', 'ہماری فیکٹری کے ساتھ کام کریں')}</h1><p>{config?.factory || 'TexPilot'}</p></div>{identity && <button className="button" onClick={() => void load()}><RefreshCw size={18} />{t('Refresh', 'تازہ کریں')}</button>}</div>
   {error && <p className="live-error" role="alert">{t(error)}<button className="live-text-button" onClick={() => void load()}>{t('Retry', 'دوبارہ کوشش کریں')}</button></p>}{notice && <p className="live-success" role="status">{notice}</p>}
   {loading ? <LoadingLines lines={3} /> : !identity ? <>
    <div className="live-segments" aria-label={t('Supplier account', 'سپلائر اکاؤنٹ')}><button aria-pressed={mode !== 'register'} onClick={() => setMode('login')}>{t('Supplier sign in', 'سپلائر سائن اِن')}</button><button aria-pressed={mode === 'register'} onClick={() => setMode('register')}>{t('Register company', 'کمپنی رجسٹر کریں')}</button></div>
    {mode === 'sent' && <p className="live-success" role="status">{t('Registration saved. Sign in to check your approval status.', 'رجسٹریشن محفوظ ہو گئی۔ منظوری کی حالت دیکھنے کے لیے سائن اِن کریں۔')}</p>}
    {mode === 'register' ? config?.registrationAvailable ? <SupplierRegistration categories={config.categories} onSent={() => setMode('sent')} /> : <p>{t('Registration is not available. Contact the factory admin.', 'رجسٹریشن دستیاب نہیں ہے۔ فیکٹری ایڈمن سے رابطہ کریں۔')}</p> : <SupplierLogin onSignedIn={load} />}
    <a href="#/overview" className="button">{t('Factory team sign in', 'فیکٹری ٹیم سائن اِن')}</a>
   </> : identity.supplier.status !== 'approved' ? <section className="live-panel erp-approval"><ShieldCheck size={36} /><h2>{t(identity.supplier.status === 'pending' ? 'Waiting for admin approval' : identity.supplier.status === 'suspended' ? 'Supplier access suspended' : 'Registration not approved', identity.supplier.status === 'pending' ? 'ایڈمن کی منظوری کا انتظار' : identity.supplier.status === 'suspended' ? 'سپلائر رسائی معطل ہے' : 'رجسٹریشن منظور نہیں ہوئی')}</h2><p>{t('The factory admin reviews your company and contact details. RFQs, bids and orders become available after approval. Contact the factory if your details need correcting.', 'فیکٹری ایڈمن آپ کی کمپنی اور رابطے کی تفصیلات کی جانچ کرتا ہے۔ منظوری کے بعد درخواستیں، بولیاں اور آرڈر دستیاب ہوں گے۔ تفصیلات درست کروانے کے لیے فیکٹری سے رابطہ کریں۔')}</p></section> : state && <>
    {view === 'home' ? <div className="supplier-home-tiles"><JobTile icon={<ClipboardList />} label={t('Give a price', 'قیمت دیں')} count={requests.length} onClick={() => { setQuery(''); setView('prices'); }} /><JobTile icon={<PackageCheck />} label={t('My orders', 'میرے آرڈر')} count={orders.length} onClick={() => { setQuery(''); setView('orders'); }} /><JobTile icon={<Send />} label={t('Send goods', 'مال بھیجیں')} count={dispatchable.length} onClick={() => { setQuery(''); setView('send'); }} /></div> : <>
     <button className="button" onClick={() => { setView('home'); setOpen(''); setQuery(''); setSelectedOrder(''); }}><ArrowLeft size={18} />{t('Home', 'گھر')}</button>
     <h2>{t(view === 'prices' ? 'Give a price' : view === 'orders' ? 'My orders' : 'Send goods', view === 'prices' ? 'قیمت دیں' : view === 'orders' ? 'میرے آرڈر' : 'مال بھیجیں')}</h2>
     <Field>{t('Search', 'تلاش')}<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></Field>
     {open.startsWith('bid:') && view === 'prices' ? (() => { const item = eligibleRequests.find(x => x.rfq.id === open.slice(4)); return item ? <SupplierPriceForm key={item.rfq.id} rfq={item.rfq} previous={item.bid} onSaved={saved} onCancel={() => setOpen('')} /> : null; })() : null}
     {open.startsWith('dispatch:') && view === 'send' ? (() => { const order = orders.find(o => o.id === open.slice(9)); return order && state ? <DispatchNotice order={order} shipments={state.shipments} onSaved={saved} onCancel={() => setOpen('')} /> : null; })() : null}
     {view === 'prices' && !open && (filteredRequests.length ? filteredRequests.map(({ rfq, bid }) => <RowCard key={rfq.id} title={rfq.title} detail={`${quantity(rfq.quantity_milli)} ${rfq.unit}, ${t('Delivery', 'ترسیل')} ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(rfq.requested_delivery_at)}`} leading={<ClipboardList />} status={<StatusTag status={bid?.status || rfq.status} />} action={<button className="button primary" onClick={() => setOpen('bid:' + rfq.id)}><Send size={18} />{t(bid ? 'Change price' : 'Give price', bid ? 'قیمت بدلیں' : 'قیمت دیں')}</button>} />) : <EmptyState emptyIso="inbox" message={t('No price requests are waiting.', 'قیمت کی کوئی درخواست باقی نہیں۔')} />)}
     {view === 'orders' && !open ? filteredOrders.length ? filteredOrders.map(o => <RowCard key={o.id} title={o.terms.title} detail={`${t('Order', 'آرڈر')} ${o.reference}, ${quantity(o.terms.quantity_milli)} ${o.terms.unit}`} leading={<PackageCheck />} status={<StatusTag status={o.status} />} value={o.terms.currency} action={<button className="button" onClick={() => setSelectedOrder(selectedOrder === o.id ? '' : o.id)}>{t(selectedOrder === o.id ? 'Close' : 'View', selectedOrder === o.id ? 'بند' : 'دیکھیں')}</button>} />) : <EmptyState emptyIso="orders" message={t('No orders yet.', 'ابھی کوئی آرڈر نہیں۔')} /> : null}
     {view === 'orders' && selectedOrder && (() => { const order = orders.find(o => o.id === selectedOrder); return order ? <section className="live-panel"><h3>{order.terms.title}</h3><p>{t('Quantity', 'مقدار')}: {quantity(order.terms.quantity_milli)} {order.terms.unit}</p><p>{t('Price per unit', 'فی یونٹ قیمت')}: {rate(order.terms.price_minor, order.terms.currency)} / {order.terms.unit}</p><StatusTag status={order.status} /></section> : null; })()}
     {view === 'send' && !open ? filteredDispatch.length ? filteredDispatch.map(o => <RowCard key={o.id} title={o.terms.title} detail={`${t('Still to send', 'بھیجنا باقی')} ${quantity(o.terms.quantity_milli - state.shipments.filter(s => s.purchase_order_id === o.id).reduce((n, s) => n + s.quantity_milli, 0))} ${o.terms.unit}`} leading={<Send />} status={<StatusTag status={o.status} />} action={<button className="button primary" onClick={() => setOpen('dispatch:' + o.id)}><Send size={18} />{t('Send goods', 'مال بھیجیں')}</button>} />) : <EmptyState emptyIso="shipments" message={t('No goods are waiting to be sent.', 'ابھی کوئی مال بھیجنا باقی نہیں۔')} /> : null}
    </>}
   </>}
  </main>
 </div>;
}
function SupplierPriceForm({ rfq, previous, onSaved, onCancel }: { rfq: import('./erp-client').ProcurementRfq; previous?: import('./erp-client').SupplierBid; onSaved: () => Promise<void>; onCancel: () => void }) {
 const { t } = useLanguage(); const [id] = useState(() => previous?.id || crypto.randomUUID()), [price, setPrice] = useState(previous ? String(previous.price_minor / 100) : ''), [delivery, setDelivery] = useState(() => localFactoryInput(previous?.delivery_at || rfq.requested_delivery_at)), [note, setNote] = useState(previous?.note || '');
 const version = previous?.version || 0, currency = 'PKR', validUntil = localFactoryInput(previous?.valid_until || rfq.deadline_at + 86400000);
 return <AsyncForm title={t('Give a price', 'قیمت دیں')} detail={`${rfq.title}, ${quantity(rfq.quantity_milli)} ${rfq.unit}`} submit={t('Send price', 'قیمت بھیجیں')} onCancel={onCancel} onSubmit={async () => { await api('/portal/bids', { id, rfqId: rfq.id, version, quantityMilli: previous?.quantity_milli || rfq.quantity_milli, priceMinor: fixedInput(price, 2, 'Rate'), currency: previous?.currency || currency, paymentTerms: previous?.payment_terms || 'As per agreed terms', deliveryAt: factoryInput(delivery), validUntil: factoryInput(validUntil), note }); await onSaved(); }}>
  <Field>{t(`Price per ${rfq.unit} (PKR)`, `فی ${rfq.unit} قیمت (روپے)`)}<input type="number" inputMode="decimal" min="0.01" step="0.01" value={price} onChange={e => setPrice(e.target.value)} required /></Field>
  <Field>{t('Delivery date', 'ترسیل کی تاریخ')}<input type="datetime-local" value={delivery} onChange={e => setDelivery(e.target.value)} required /></Field>
  <Field>{t('Note (optional)', 'نوٹ (اختیاری)')}<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={2000} /></Field>
  <p>{t('Review', 'جائزہ')}: {price ? rate(Math.round(Number(price) * 100), currency) : '—'} / {rfq.unit}, {new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(delivery))}</p>
 </AsyncForm>;
}
function SupplierLogin({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
 const { t } = useLanguage(); const [email, setEmail] = useState(''), [password, setPassword] = useState('');
 return <AsyncForm title={t('Supplier sign in', 'سپلائر سائن اِن')} submit={t('Sign in', 'سائن اِن')} note={t('An admin approves new supplier registrations.', 'ایڈمن نئے سپلائر کی رجسٹریشن منظور کرتا ہے۔')} onSubmit={async () => { await api('/portal/login', { email, password }); setPassword(''); await onSignedIn(); }}>
  <Field>{t('Email', 'ای میل')}<input type="email" autoComplete="username" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} required maxLength={254} /></Field><Field>{t('Password', 'پاس ورڈ')}<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required minLength={12} maxLength={128} /></Field>
 </AsyncForm>;
}
function SupplierRegistration({ categories, onSent }: { categories: SupplierCategory[]; onSent: () => void }) {
 const { t } = useLanguage(); const [company, setCompany] = useState(''), [contactName, setContactName] = useState(''), [email, setEmail] = useState(''), [phone, setPhone] = useState(''), [city, setCity] = useState(''), [password, setPassword] = useState(''), [again, setAgain] = useState(''), [selected, setSelected] = useState<string[]>([]);
 // One request id per opening of the form: a resend after a lost answer is answered as saved, not "already registered".
 const [requestId] = useKeptRequestId(null);
 return <AsyncForm title={t('Register your company', 'اپنی کمپنی رجسٹر کریں')} submit={t('Request approval', 'منظوری کی درخواست کریں')} note={t('The factory admin verifies your company and contact details before approving access.', 'فیکٹری ایڈمن رسائی کی منظوری سے پہلے آپ کی کمپنی اور رابطے کی تصدیق کرتا ہے۔')} onSubmit={async () => { if (password !== again) throw Error(t('The passwords do not match.', 'پاس ورڈ ایک جیسے نہیں ہیں۔')); await api('/portal/register', { id: requestId, company, contactName, email, phone, city, password, categories: selected }); setPassword(''); setAgain(''); onSent(); }}>
  <Field>{t('Company name', 'کمپنی کا نام')}<input value={company} onChange={e => setCompany(e.target.value)} required minLength={2} maxLength={120} autoComplete="organization" /></Field><Field>{t('Contact name', 'رابطے کا نام')}<input value={contactName} onChange={e => setContactName(e.target.value)} required minLength={2} maxLength={80} autoComplete="name" /></Field><div className="live-fields"><Field>{t('Email', 'ای میل')}<input type="email" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} required maxLength={254} autoComplete="username" /></Field><Field>{t('Phone with country code', 'ملکی کوڈ کے ساتھ فون')}<input type="tel" dir="ltr" value={phone} onChange={e => setPhone(e.target.value)} required maxLength={30} autoComplete="tel" placeholder="+923001234567" /></Field></div><Field>{t('City', 'شہر')}<input value={city} onChange={e => setCity(e.target.value)} maxLength={100} autoComplete="address-level2" /></Field><CategoryPicker categories={categories} value={selected} onChange={setSelected} /><Field>{t('Choose password (12–128 characters)', 'پاس ورڈ منتخب کریں (۱۲ تا ۱۲۸ حروف)')}<input type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} minLength={12} maxLength={128} required /></Field><Field>{t('Repeat password', 'پاس ورڈ دوبارہ درج کریں')}<input type="password" autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} minLength={12} maxLength={128} required /></Field>
 </AsyncForm>;
}
