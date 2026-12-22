import { useCallback, useEffect, useRef, useState } from 'react';
import { isolate } from './shared/bidi';
import { useKeptDraft, useKeptRequestId } from './shared/kept-draft';
import { LoadingCards, StatusTag as KitStatusTag, type StatusTone } from './shared/ui';
import { Ban, CheckCircle2, ChevronDown, Clock3, PackageCheck, Plus, RefreshCw, TriangleAlert, Truck, type LucideIcon } from 'lucide-react';
import { AsyncForm, Field } from './shared/forms';
import { useLanguage } from './shared/i18n';
import { inventoryRequest, type Member, type StockBalance, type WorkspaceState } from './inventory-client';
import { DeliveredForm, GatePassMessage, LoadForm, NewDispatchForm, type Call, type Dispatch, type Order } from './dispatch-day';
import { ReverseControl } from './ToProduction';
import { InterventionField, NextStep, ReasonField, kg } from './PortalCommon';
import { type StageIconName } from './iso/StageIcons';
import { SplitView, StepFlow } from './SplitView';
import './sales-screens.css';
import './sales-ui.css';
import './dispatch-screens.css';
import { DispatchGatePass, gatePassReady } from './dispatch-print';
import { PrintButton, usePrintSheet } from './shared/print-sheet';

// The app's own workspace snapshot (LiveApp keeps it fresh) and its refresh: given, the screen reads only its dispatch
// list instead of downloading the whole workspace again on every visit.
type Props = { member: Member; section: string; tab: string; id: string; navigate: (to: string) => void; workspace?: WorkspaceState; refreshWorkspace?: () => Promise<void> };

/** One dispatch: its steps and the actions for its status. Mounted with `key={row.id}`, so its drafts start empty for each dispatch. */
function DispatchDetail({ row, rows, balances, member, factory, call }: { row: Dispatch; rows: Dispatch[]; balances: StockBalance[]; member: Member; factory: string; call: Call }) {
  const { t } = useLanguage();
  const gatePass = usePrintSheet();
  // Each form keeps its own draft under `dispatch.row:<id>/<form>`, so saving one (a stock issue, say) never deletes another's.
  const kept = (form: string) => `dispatch.row:${row.id}/${form}`;
  const [requestIntervention, setRequestIntervention] = useKeptDraft(`${kept('request')}/intervention`, '');
  const [holdReason, setHoldReason] = useKeptDraft(`${kept('hold')}/reason`, ''), [holdIntervention, setHoldIntervention] = useKeptDraft(`${kept('hold')}/intervention`, '');
  const [issueDescription, setIssueDescription] = useKeptDraft(`${kept('issue')}/description`, ''), [issueGrams, setIssueGrams] = useKeptDraft(`${kept('issue')}/grams`, ''), [issueKind, setIssueKind] = useKeptDraft<'shortage' | 'mismatch'>(`${kept('issue')}/kind`, 'shortage');
  const [issueIntervention, setIssueIntervention] = useKeptDraft(`${kept('issue')}/intervention`, '');
  // One request id per stock issue until it is saved, kept with its draft once something is typed: a send whose answer
  // was lost, sent again (after an idle lock too), raises the issue once. A saved issue makes the next one a new request.
  const [issueRequestId, renewIssueRequestId] = useKeptRequestId(issueDescription || issueGrams ? `${kept('issue')}/requestId` : null);
  const adminIntervention = (value: string) => member.role === 'admin' && value ? { interventionReason: value } : {};
  // A stock issue typed before an idle lock opens its section again.
  const [issueOpen] = useState(() => !!(issueDescription || issueGrams));
  // Steps up to the current one are reached. A held dispatch shows only its request time; the later steps wait.
  const current = row.status === 'on_hold' || row.status === 'cancelled' ? 0 : steps.indexOf(row.status as typeof steps[number]);
  const stepTimes = [row.created_at, null, row.dispatched_at, row.delivered_at];
  const stepNote = (i: number) => row.status === 'on_hold' && i === 1 ? t('On hold', 'روکی گئی') : row.status === 'cancelled' && i === 1 ? t('Cancelled', 'منسوخ')
    : i > current ? t('Waiting', 'منتظر') : stepTimes[i] != null ? shortWhen(stepTimes[i]) : t('Done', 'مکمل');
  const open = ['pending_approval', 'approved', 'on_hold'].includes(row.status);
  // The thing to do comes first: the weight and the form for this status, then the steps, then the rarer actions.
  return <article className="split-record yf-dispatch-detail">
    <header className="live-panel yf-dispatch-head">
      <div className="split-title"><h2>{row.buyer_name}</h2><DispatchStatus status={row.status} /></div>
      <p className="split-ref">{t('Sale', 'فروخت')} <bdi className="split-code">{row.order_reference}</bdi></p>
      <dl className="split-facts">
        <div className="is-key"><dt>{t('Weight', 'وزن')}</dt><dd><bdi>{kg(row.grams)}</bdi></dd></div>
        <div><dt>{t('Material', 'مٹیریل')}</dt><dd><bdi>{row.product_name}</bdi></dd></div>
        <div><dt>{t('Batch', 'بیچ')}</dt><dd><bdi className="split-code">{row.lot_batch}</bdi></dd></div>
        {row.vehicle && <div><dt>{t('Vehicle', 'گاڑی')}</dt><dd><bdi>{row.vehicle}</bdi></dd></div>}
        {row.transporter && <div><dt>{t('Transporter', 'ٹرانسپورٹر')}</dt><dd>{row.transporter}</dd></div>}
        {row.status === 'delivered' && row.delivery_proof && <div><dt>{t('Delivery proof', 'ترسیل کا ثبوت')}</dt><dd>{row.delivery_proof}</dd></div>}
      </dl>
      {/* On a phone with no printer near, the same gate pass goes to the guard or driver on WhatsApp. */}
      {gatePassReady(row.status) && <div className="yf-dispatch-print"><PrintButton primary={row.status === 'dispatched'} onPrint={() => void gatePass.print()} label={t('Print gate pass', 'گیٹ پاس پرنٹ کریں')} /><GatePassMessage row={row} factory={factory} /></div>}
      {gatePassReady(row.status) && gatePass.sheet(<DispatchGatePass row={row} factory={factory} status={t(statusWords[row.status].en, statusWords[row.status].ur)} />)}
    </header>
    {row.status === 'cancelled' && <p className="split-note"><Ban size={20} aria-hidden="true" /><span><strong>{t('Cancelled by the sales manager', 'سیلز مینیجر نے منسوخ کر دی')}:</strong> <span dir="auto">{row.cancel_reason}</span> {t('Do not load it.', 'اسے لوڈ نہ کریں۔')}</span></p>}
    {row.status === 'on_hold' && <p className="live-warning split-note"><TriangleAlert size={20} aria-hidden="true" /><span><strong>{t('On hold', 'روکی گئی')}:</strong> {row.hold_reason}</span></p>}
    {row.status === 'pending_approval' && row.hold_notice_id && <p className="live-warning split-note"><TriangleAlert size={20} aria-hidden="true" /><span>{t('The sales manager sent a hold notice. Review it before proceeding.', 'سیلز مینیجر نے روکنے کا نوٹس بھیجا ہے۔ پہلے اسے دیکھیں۔')}</span></p>}
    {row.status === 'pending_approval' && <p className="split-note"><Clock3 size={20} aria-hidden="true" /><span>{t('Waiting for the sales manager to approve this request.', 'سیلز مینیجر کی منظوری کا انتظار ہے۔')}</span></p>}
    {row.status === 'on_hold' && <AsyncForm title={t('Re-request dispatch approval', 'ڈسپیچ کی منظوری دوبارہ مانگیں')} submit={t('Re-request approval', 'دوبارہ منظوری مانگیں')} kept={kept('request')}
      onSubmit={() => call('/request', { dispatchId: row.id, ...adminIntervention(requestIntervention) }, ['Approval requested again.', 'دوبارہ منظوری مانگ لی گئی۔'])}>
      <InterventionField member={member} owners={['dispatch']} value={requestIntervention} onChange={setRequestIntervention} />
    </AsyncForm>}
    {row.status === 'approved' && row.hold_notice_id && <AsyncForm title={t('A sales manager sent a hold notice', 'سیلز مینیجر نے روکنے کا نوٹس بھیجا')} submit={t('Place dispatch on hold', 'ڈسپیچ روکیں')} kept={kept('hold')}
      onSubmit={() => call('/hold', { dispatchId: row.id, noticeId: row.hold_notice_id, reason: holdReason, ...adminIntervention(holdIntervention) }, ['Dispatch placed on hold.', 'ڈسپیچ روک دی گئی۔'])}>
      <ReasonField label={t('Reason', 'وجہ')} value={holdReason} onChange={setHoldReason} />
      <InterventionField member={member} owners={['dispatch']} value={holdIntervention} onChange={setHoldIntervention} />
    </AsyncForm>}
    {row.status === 'approved' && !row.hold_notice_id && <LoadForm row={row} rows={rows} balances={balances} member={member} call={call} />}
    {row.status === 'dispatched' && <DeliveredForm row={row} member={member} call={call} />}
    <section className="live-panel yf-dispatch-progress">
      <h3>{t('Progress', 'پیش رفت')}</h3>
      <StepFlow label={t('Dispatch status history', 'ڈسپیچ کی حالت کی تاریخ')} current={current}
        steps={stepWords.map(([en, ur], i) => ({ icon: stepIcons[i], label: t(en, ur), note: stepNote(i) }))} />
    </section>
    {row.status === 'dispatched' && <ReverseControl keepAs={`dispatch.undo:${row.id}`} label={t('Undo dispatch', 'ڈسپیچ واپس لیں')} confirm={t('Undo dispatch', 'ڈسپیچ واپس لیں')} isAdmin={member.role === 'admin'}
      impact={t(`Puts ${kg(row.grams)} back into Finished stock, batch ${row.lot_batch}, and returns this dispatch to approved.`, `بیچ ${isolate(row.lot_batch)} کا ${weight(row.grams)} واپس تیار اسٹاک میں جائے گا، اور یہ ڈسپیچ منظور شدہ ہو جائے گی۔`)}
      run={async ({ id, reason, interventionReason }) => { await call('/dispatched/reverse', { id, dispatchId: row.id, reason, ...(interventionReason ? { interventionReason } : {}) }, ['Dispatch undone. Its stock is back in finished goods.', 'ڈسپیچ واپس لے لی گئی۔ اس کا اسٹاک دوبارہ تیار مال میں ہے۔']); }} />}
    {open && <details className="yf-dispatch-issue" open={issueOpen}>
      <summary><TriangleAlert size={20} aria-hidden="true" /><span>{t('Raise a stock issue', 'اسٹاک کا مسئلہ درج کریں')}</span><ChevronDown className="yf-dispatch-chevron" size={20} aria-hidden="true" /></summary>
      <AsyncForm title={t('Stock shortage or mismatch', 'اسٹاک کی کمی یا فرق')} submit={t('Send issue to supervisor', 'سپروائزر کو بھیجیں')} kept={kept('issue')}
        onSubmit={async () => {
          await call('/stock-issues', { id: issueRequestId, dispatchId: row.id, lotId: row.lot_id, stage: 'finished', kind: issueKind, differenceGrams: Math.round(Number(issueGrams) * 1000), description: issueDescription, ...(member.role === 'admin' && issueIntervention ? { interventionReason: issueIntervention } : {}) }, ['Stock issue sent to the supervisor.', 'اسٹاک کا مسئلہ سپروائزر کو بھیج دیا گیا۔']);
          // Emptied once sent: pressing Send again with the same words would raise the same issue twice.
          setIssueGrams(''); setIssueDescription(''); setIssueKind('shortage'); renewIssueRequestId();
        }}>
        <fieldset className="yf-dispatch-choice"><legend>{t('Issue type', 'مسئلے کی قسم')}</legend>
          {issueKinds.map(([value, en, ur]) => <label key={value}><input type="radio" name={`issue-kind-${row.id}`} value={value} checked={issueKind === value} onChange={() => setIssueKind(value)} />{t(en, ur)}</label>)}
        </fieldset>
        <Field>{t('Difference (kg)', 'فرق (کلوگرام)')}<input type="number" inputMode="decimal" min="0.001" step="0.001" value={issueGrams} onChange={event => setIssueGrams(event.target.value)} required /></Field>
        <Field>{t('Describe the mismatch', 'فرق کی تفصیل')}<textarea minLength={5} maxLength={2000} value={issueDescription} onChange={event => setIssueDescription(event.target.value)} required /></Field>
        <InterventionField member={member} owners={['dispatch']} value={issueIntervention} onChange={setIssueIntervention} />
      </AsyncForm>
    </details>}
  </article>;
}

const issueKinds = [['shortage', 'Shortage', 'کمی'], ['mismatch', 'Mismatch', 'فرق']] as const;

/** Dispatch statuses in the words of the loading bay, each with its own icon. */
const statusWords: Record<string, { en: string; ur: string; tone: StatusTone; icon: LucideIcon }> = {
  approved: { en: 'Ready to load', ur: 'لوڈ کے لیے تیار', tone: 'ok', icon: PackageCheck },
  on_hold: { en: 'On hold', ur: 'روکی گئی', tone: 'bad', icon: TriangleAlert },
  pending_approval: { en: 'Waiting for approval', ur: 'منظوری کا انتظار', tone: 'warn', icon: Clock3 },
  dispatched: { en: 'On the way', ur: 'راستے میں', tone: 'neutral', icon: Truck },
  delivered: { en: 'Delivered', ur: 'پہنچ گئی', tone: 'done', icon: CheckCircle2 },
  cancelled: { en: 'Cancelled', ur: 'منسوخ', tone: 'neutral', icon: Ban },
};
function DispatchStatus({ status }: { status: string }) {
  const { t } = useLanguage();
  const word = statusWords[status];
  return word ? <KitStatusTag tone={word.tone} label={t(word.en, word.ur)} icon={word.icon} /> : <KitStatusTag tone="neutral" label={status.replace(/_/g, ' ')} />;
}
/** What needs doing first: ready to load, then held, then waiting; trucks on the road and deliveries last. */
const statusOrder = ['approved', 'on_hold', 'pending_approval', 'dispatched', 'delivered'];
const rank = (status: string) => { const at = statusOrder.indexOf(status); return at < 0 ? statusOrder.length : at; };

/** Sections this screen renders; LiveApp routes these to DispatchScreens for the dispatch role and admin. */
export { DISPATCH_SECTIONS } from './screen-sections';

// Same order as the list: what needs doing first.
const statusTabs = [{ id: 'all', en: 'All', ur: 'سب' }, ...statusOrder.map(id => ({ id, en: statusWords[id].en, ur: statusWords[id].ur }))];
const emptyWords: Record<string, [string, string]> = {
  all: ['No dispatches yet. Start one from a confirmed sale.', 'ابھی کوئی ڈسپیچ نہیں۔ تصدیق شدہ فروخت سے نئی ڈسپیچ شروع کریں۔'],
  approved: ['Nothing is ready to load. A dispatch appears here once the sales manager approves it.', 'لوڈ کے لیے کچھ تیار نہیں۔ سیلز مینیجر کی منظوری کے بعد ڈسپیچ یہاں آئے گی۔'],
  on_hold: ['No dispatch is on hold.', 'کوئی ڈسپیچ روکی ہوئی نہیں۔'],
  pending_approval: ['Nothing is waiting for approval.', 'کوئی ڈسپیچ منظوری کی منتظر نہیں۔'],
  dispatched: ['No truck is on the way.', 'کوئی ٹرک راستے میں نہیں۔'],
  delivered: ['No delivery is confirmed yet.', 'ابھی کوئی ترسیل تصدیق شدہ نہیں۔'],
};
const weight = (grams: number) => isolate(kg(grams));
// "18 Dec, 08:25", kept on one line.
const shortWhen = (time: number | null) => time == null ? '—' : isolate(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(time).replace(/ /g, '\u00a0'));
const steps = ['pending_approval', 'approved', 'dispatched', 'delivered'] as const;
const stepIcons: StageIconName[] = ['request', 'approve', 'dispatch', 'deliver'];
const stepWords: [string, string][] = [['Requested', 'درخواست'], ['Approved', 'منظور'], ['On the way', 'راستے میں'], ['Delivered', 'پہنچ گئی']];

/** The outcome line of a save that opens another page (a new load opens itself), shown once there. */
let carried = '';

export function DispatchScreens({ member, section, tab, id, navigate, workspace, refreshWorkspace }: Props) {
  const { t, fromServer } = useLanguage();
  const [rows, setRows] = useState<Dispatch[]>([]), [orders, setOrders] = useState<Order[]>([]), [ownStock, setStock] = useState<WorkspaceState | null>(null);
  const stock = workspace ?? ownStock;
  const sharedStock = useRef(!!workspace); sharedStock.current = !!workspace;
  const [loaded, setLoaded] = useState(false); // the dispatch list has been read once (until then, loading cards, not an empty list)
  const [busy, setBusy] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState(() => carried);
  useEffect(() => { carried = ''; }, []);
  const allowed = member.role === 'dispatch' || member.role === 'admin';

  const load = useCallback(async () => {
    if (!allowed) return;
    setBusy(true);
    try {
      const [data, fresh] = await Promise.all([inventoryRequest<{ dispatches: Dispatch[]; orders: Order[] }>('/erp/dispatch'), sharedStock.current ? null : inventoryRequest<WorkspaceState>('/workspace')]);
      setRows(data.dispatches); setOrders(data.orders); if (fresh) setStock(fresh); setLoaded(true); setError('');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load dispatch records.'); }
    finally { setBusy(false); }
  }, [allowed]);
  const reload = () => Promise.all([load(), refreshWorkspace?.()]);
  // The tabs only filter the rows already here, so changing tab asks for nothing.
  useEffect(() => { void load(); }, [load, section]);
  // On a phone an opened record starts at the top of the page (SplitView).

  // Throws on failure so AsyncForm shows the reason next to the form.
  // The outcome line says what happened in words, in the reader's language; after a truck is sent the page goes back
  // to its top, where that line and Print gate pass are.
  const call: Call = async (path, data, done, next) => {
    setError(''); setNotice('');
    const answer = await inventoryRequest<{ dispatch?: { id: string } }>('/erp/dispatch' + path, data);
    setNotice(t(done[0], done[1]));
    // Opening another page starts this screen afresh: the outcome line goes with it.
    if (next) { carried = t(done[0], done[1]); navigate(next.replace('{id}', answer.dispatch?.id ?? '')); }
    if (path === '/dispatched') window.scrollTo({ top: 0 });
    await reload();
  };

  if (!allowed) return <section className="live-panel" role="alert"><h2>{t('Dispatch access required', 'ڈسپیچ کی رسائی درکار ہے')}</h2><p>{t('Ask an admin to open this screen for your role.', 'ایڈمن سے اپنے کردار کے لیے یہ صفحہ کھولنے کو کہیں۔')}</p></section>;
  if (busy && (!stock || !loaded)) return <LoadingCards label={t('Loading dispatch records…', 'ڈسپیچ ریکارڈ لوڈ ہو رہا ہے…')} />;
  if (!stock || !loaded) return <section className="live-panel"><p className="live-error" role="alert">{t(error || 'Could not load dispatch records.', 'ڈسپیچ ریکارڈ لوڈ نہیں ہو سکا۔')}</p><button className="button" onClick={() => void load()}><RefreshCw size={18} aria-hidden="true" />{t('Retry', 'دوبارہ کوشش کریں')}</button></section>;

  const currentTab = tab || 'all';
  const filtered = rows.filter(row => section === 'history' ? row.status === 'delivered' : currentTab === 'all' || row.status === currentTab)
    .sort((a, b) => rank(a.status) - rank(b.status));
  const products = stock.products, lots = stock.lots, balances = stock.balances;

  const dashboardView = () => {
    const approved = rows.find(row => row.status === 'approved');
    return <>
      <NextStep tone={approved ? 'ok' : 'warn'} title={t('Next dispatch action', 'اگلا ڈسپیچ کام')}
        reason={approved ? t('An approved dispatch is ready to leave the factory.', 'منظور شدہ ڈسپیچ روانگی کے لیے تیار ہے۔')
          : rows.some(row => row.status === 'on_hold') ? t('A dispatch is on hold. Re-request sales approval after the issue is resolved.', 'ڈسپیچ رکی ہوئی ہے۔ مسئلہ حل ہونے پر دوبارہ منظوری مانگیں۔')
          : t('Choose a confirmed sale to request dispatch approval.', 'ڈسپیچ کی منظوری کے لیے تصدیق شدہ فروخت منتخب کریں۔')}
        action={<button className="button primary" onClick={() => navigate('new-dispatch')}><Plus size={18} aria-hidden="true" />{t('New dispatch', 'نئی ڈسپیچ')}</button>} />
      <section className="live-panel"><h2>{t('Dispatch status', 'ڈسپیچ کی حالت')}</h2><p>{rows.length}, {t('saved requests', 'محفوظ درخواستیں')}</p>
        <ul className="erp-facts">{statusTabs.filter(item => item.id !== 'all').map(item => <li key={item.id}><span>{t(item.en, item.ur)}</span><strong>{rows.filter(row => row.status === item.id).length}</strong></li>)}</ul></section>
    </>;
  };

  // One card: the sale as big choices, then the batch, weight and truck filled in, a summary and one button.
  const newDispatchView = () => orders.some(order => order.remaining_milli > 0)
    ? <NewDispatchForm orders={orders} lots={lots} balances={balances} products={products} rows={rows} member={member}
      onRequest={(payload, done) => call('', payload, done, 'dispatches/all/{id}')} />
    : <section className="live-panel yf-dispatch-empty"><h2>{t('No confirmed sales are open for dispatch.', 'ڈسپیچ کے لیے کوئی تصدیق شدہ فروخت موجود نہیں۔')}</h2>
      <p>{t('A sale appears here once the sales manager confirms it and some of it is still to send.', 'سیلز مینیجر کی تصدیق کے بعد، جس فروخت کا مال ابھی بھیجنا باقی ہو، وہ یہاں آئے گی۔')}</p>
      <button className="button" onClick={() => navigate('dispatches')}>{t('See dispatches', 'ڈسپیچز دیکھیں')}</button></section>;

  // Dispatches are a split view: the list filters by status and the chosen dispatch's steps and actions sit beside it.
  const splitView = () => {
    const history = section === 'history';
    const basePath = history ? 'history' : 'dispatches/' + currentTab;
    return <SplitView onRefresh={() => void reload()} refreshing={busy} label={history ? t('Delivered', 'پہنچائی گئی') : t('Dispatches', 'ڈسپیچز')}
      tabs={history ? undefined : statusTabs.map(item => ({ id: item.id, label: t(item.en, item.ur), count: item.id === 'all' ? rows.length : rows.filter(row => row.status === item.id).length }))}
      tab={currentTab} onTab={next => navigate('dispatches/' + next)}
      items={filtered.map(row => ({ id: row.id, title: row.buyer_name, meta: [isolate(row.lot_batch), isolate(row.product_name), shortWhen(row.created_at)].join('\u00a0· '), text: row.order_reference, figure: <bdi>{kg(row.grams)}</bdi>, status: <DispatchStatus status={row.status} /> }))}
      selectedId={id} onSelect={next => navigate(next ? `${basePath}/${next}` : basePath)}
      renderDetail={rowId => { const row = rows.find(item => item.id === rowId); return row ? <DispatchDetail key={row.id} row={row} rows={rows} balances={balances} member={member} factory={stock.workspace.name} call={call} /> : <p className="split-none">{t('This dispatch is not in the list.', 'یہ ڈسپیچ فہرست میں نہیں۔')}</p>; }}
      empty={t(...(emptyWords[history ? 'delivered' : currentTab] ?? emptyWords.all))}
      emptyAction={<button className="button primary" onClick={() => navigate('new-dispatch')}><Plus size={18} aria-hidden="true" />{t('New dispatch', 'نئی ڈسپیچ')}</button>} emptyDetail={t('Choose a dispatch to see its steps and next action.', 'مراحل اور اگلا کام دیکھنے کے لیے ڈسپیچ منتخب کریں۔')} />;
  };

  return <div className="erp-workspace yf-dispatch-screens">
    {error && <p className="live-error" role="alert">{fromServer(error)} <button className="live-text-button" onClick={() => void load()}>{t('Retry', 'دوبارہ کوشش')}</button></p>}
    {notice && <p role="status" className="live-success">{notice}</p>}
    {section === 'dashboard' && <div className="erp-toolbar"><span>{t('Dispatch changes are saved to the shared factory records.', 'ڈسپیچ کی تبدیلیاں مشترکہ فیکٹری ریکارڈ میں محفوظ ہوتی ہیں۔')}</span>
      <button className="button" onClick={() => void reload()} disabled={busy}><RefreshCw size={18} aria-hidden="true" />{t('Refresh', 'تازہ کریں')}</button></div>}
    {busy && <p role="status">{t('Refreshing dispatch records…', 'ڈسپیچ ریکارڈ تازہ ہو رہا ہے…')}</p>}
    {section === 'dashboard' && dashboardView()}
    {section === 'new-dispatch' && newDispatchView()}
    {(section === 'dispatches' || section === 'history') && splitView()}
  </div>;
}

export default DispatchScreens;
