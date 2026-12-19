import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useForgetKept, useKeptDraft, usePeekKept } from './shared/kept-draft';
import { ArrowLeft, BarChart3, Check, ChevronDown, ChevronRight, ClipboardCheck, Cog, FileText, Filter as FilterIcon, History, RotateCw, Save, UsersRound, X } from 'lucide-react';
import { AdminAnalytics } from './AnalyticsKit';
import SecurityView from './SecurityView';
import { Field, errorMessage } from './shared/forms';
import { useLanguage } from './shared/i18n';
import { inventoryRequest as api, type Member, type WorkspaceState } from './inventory-client';
import { InterventionField, ReasonField, SectionTabs, StatusTag, kg, money, portal } from './PortalCommon';
import { Correction } from './CorrectionForm';
import { when } from './WorkspaceDashboard';
import { ActionBar, EmptyState, KeyFacts, RowCard, Sheet, Step, Steps, Tabs, LoadingCards } from './shared/ui';
import { AUDIT_KINDS, NO_AUDIT_FILTER, auditDestination, auditFilterFromHash, auditFilterToHash, auditQueries, mergeAuditPages, auditReason, auditSentence, isSystemActor, type AuditEvent, type AuditFilter, type AuditPage } from './audit-text';
import './admin-screens.css';
import './approvals-ui.css';
import './sales-screens.css';

type Props = { member: Member; section: string; tab: string; id: string; navigate: (to: string, id?: string) => void; state?: WorkspaceState; onInventoryChanged?: () => Promise<void> };
type Navigate = Props['navigate'];
type Settings = { currency: string; tax_rate_bp: number; invoice_format: string; reminder_hours: number; credit_alert_days: number[] };
type Threshold = { type: string; value: number; currency: string | null; updated_by_name: string; updated_at: number };
type ThresholdHistory = { type: string; old_value: number | null; new_value: number; old_currency: string | null; new_currency: string | null; changed_by_name: string; changed_at: number };

/** Sections this screen serves. User management lives in Team; role modules are not ported. */
import { ADMIN_SECTIONS } from './screen-sections';
import { factoryClock } from './shared/clock';
import { joinParts } from './shared/bidi';
export { ADMIN_SECTIONS };

const types = ['purchase', 'inventory_adjustment', 'claim', 'dispatch_stock_issue'];
const thresholdName: Record<string, [string, string]> = { purchase: ['Purchase threshold', 'خریداری کی حد'], inventory_adjustment: ['Inventory adjustment', 'اسٹاک کی تبدیلی'], claim: ['Claim threshold', 'دعوے کی حد'], dispatch_stock_issue: ['Dispatch stock issue', 'ڈسپیچ اسٹاک مسئلہ'] };
// Money thresholds are stored in minor units, stock thresholds in grams.
const isAmount = (type: string) => ['purchase', 'claim'].includes(type);
const scaleOf = (type: string) => (isAmount(type) ? 100 : 1000);
const groups = [{ id: 'purchase', en: 'Purchase awards', ur: 'خریداری ایوارڈ', types: ['purchase_award', 'po_change'] }, { id: 'inventory', en: 'Inventory adjustments', ur: 'اسٹاک کی تبدیلی', types: ['inventory_adjustment'] }, { id: 'claims', en: 'Claims', ur: 'دعوے', types: ['claim'] }, { id: 'dispatch', en: 'Dispatch issues', ur: 'ڈسپیچ مسائل', types: ['dispatch_stock_issue'] }, { id: 'escalation', en: 'Escalations', ur: 'اضافہ شدہ معاملات', types: ['escalation'] }];
const words: Record<string, [string, string]> = { purchase_award: ['Purchase award', 'خریداری ایوارڈ'], po_change: ['PO change', 'پی او تبدیلی'], inventory_adjustment: ['Inventory adjustment', 'اسٹاک کی تبدیلی'], claim: ['Claim', 'دعویٰ'], dispatch_stock_issue: ['Dispatch stock issue', 'ڈسپیچ اسٹاک مسئلہ'], escalation: ['Escalation', 'اضافہ شدہ معاملہ'] };
const named = (type: string): [string, string] => words[type] || [type, type];
const outcomes: [string, string, string][] = [['return', 'Return', 'واپسی'], ['replacement', 'Replacement', 'تبدیلی'], ['claim', 'Claim', 'دعویٰ']];
const amountOf = (row: any, value: number, currency: string) => (row.unit === 'minor' ? money(value, row.currency || currency) : kg(value));
const dateOnly = (value: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium' }).format(value);
// Evidence and proposed changes arrive as nested objects (an escalated rejection carries its inspection, issues and
// photos; a claim its claim row). React cannot draw an object, and the whole app went blank on such an approval, so
// known fields read as words and figures, lists as a count, and ids and unknown nested fields are left out.
const FACT_NAMES: Record<string, [string, string]> = {
  accepted_milli: ['Accepted', 'منظور'], rejected_milli: ['Rejected', 'مسترد'], quantity_milli: ['Quantity', 'مقدار'],
  product: ['Material', 'مال'], product_name: ['Material', 'مال'], supplier: ['Supplier', 'سپلائر'], supplier_name: ['Supplier', 'سپلائر'],
  note: ['Note', 'نوٹ'], rejection_reason: ['Reason', 'وجہ'], lot_reference: ['Batch', 'بیچ'], order_reference: ['Order', 'آرڈر'],
  calculated_minor: ['Worked-out claim', 'حساب شدہ دعویٰ'], adjusted_minor: ['Adjusted claim', 'ترمیم شدہ دعویٰ'], claimMinor: ['Claim', 'دعویٰ'],
  issues: ['Issues', 'مسائل'], photos: ['Photos', 'تصاویر'], outcome: ['Outcome', 'نتیجہ'], status: ['Status', 'حالت'],
};
type Fact = [string, string | number];
function factRows(value: unknown, t: (en: string, ur?: string) => string, currency: string, depth = 0): Fact[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const rows: Fact[] = [];
  for (const [key, item] of Object.entries(value)) {
    const name = FACT_NAMES[key];
    const label = name ? t(...name) : key;
    if (item == null || item === '') continue;
    if (Array.isArray(item)) { if (name) rows.push([label, item.length]); continue; }
    if (typeof item === 'object') { if (depth < 2) rows.push(...factRows(item, t, currency, depth + 1)); continue; }
    if (depth > 0 && !name) continue;
    if (typeof item === 'number' && key.endsWith('_milli')) rows.push([label, kg(item)]);
    else if (typeof item === 'number' && (key.endsWith('Minor') || key.endsWith('_minor'))) rows.push([label, money(Number(item), currency)]);
    else if (typeof item === 'string' || typeof item === 'number') rows.push([label, item]);
    else rows.push([label, String(item)]);
  }
  return rows;
}

// The audit log filtered to one record: the place every record without its own admin screen opens.
const recordHistory = (recordId: string) => auditFilterToHash({ ...NO_AUDIT_FILTER, record: recordId });

function useLoad<T>(path: string) {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    api<T>(path).then(next => { if (active) { setValue(next); setError(''); } }).catch(e => { if (active) setError(errorMessage(e)); });
    return () => { active = false; };
  }, [path, revision]);
  return { value, error, reload: () => { setError(''); setRevision(x => x + 1); } };
}

function RetryError({ error, reload }: { error: string; reload: () => void }) {
  const { t } = useLanguage();
  return <p className="live-error" role="alert">{t(error)} <button className="live-text-button" onClick={reload}><RotateCw size={16} aria-hidden="true" />{t('Retry', 'دوبارہ کوشش کریں')}</button></p>;
}

/** Loading, error (with retry) and then the loaded content. */
function Loaded<T>({ res, children }: { res: { value: T | null; error: string; reload: () => void }; children: (value: T) => ReactNode }) {
  const { t } = useLanguage();
  if (res.error) return <RetryError error={res.error} reload={res.reload} />;
  if (res.value === null) return <LoadingCards label={t('Loading…', 'لوڈ ہو رہا ہے…')} />;
  return <>{children(res.value)}</>;
}

export default function AdminScreens({ member, section, tab, id, navigate }: Props) {
  const { t } = useLanguage();
  // Currency comes from settings; the screens that show money need it, the rest do not.
  const settings = useLoad<{ settings: Settings }>('/erp/admin/settings');
  const currency = settings.value?.settings.currency || 'PKR';
  if (!ADMIN_SECTIONS.includes(section)) return null;
  const activeTab = tab === 'audit' ? 'audit' : 'monitor';
  return <div className="yf-admin">
    {['approvals', 'claims', 'thresholds'].includes(section) && settings.error && <RetryError error={settings.error} reload={settings.reload} />}
    {section === 'approvals' && <Approvals member={member} currency={currency} id={id} />}
    {section === 'thresholds' && <details className="yf-factory-limits ad-fold"><summary><span><strong>{t('Factory default limits', 'فیکٹری کی بنیادی حدیں')}</strong><small>{t('Used for anyone who has no approval limit of their own. Set a supervisor’s own limits by opening them above.', 'ان سب کے لیے جن کی اپنی منظوری کی حد نہیں۔ کسی سپروائزر کی اپنی حدیں اوپر ان کو کھول کر مقرر کریں۔')}</small></span></summary><Thresholds currency={currency} /></details>}
    {section === 'claims' && <Claims member={member} id={id} currency={currency} navigate={navigate} />}
    {section === 'admin-activity' && <>
      <SectionTabs tabs={[{ id: 'monitor', en: 'Monitor', ur: 'نگرانی' }, { id: 'audit', en: 'Audit log', ur: 'آڈٹ لاگ' }]} value={activeTab} onChange={v => navigate('admin-activity', v)} />
      {activeTab === 'monitor' ? <AuditMonitor navigate={navigate} /> : <AuditLog filterHash={tab === 'audit' ? id : ''} navigate={navigate} />}
    </>}
    {section === 'security' && <SecurityView tab={tab} id={id} navigate={navigate} />}
    {section === 'reports' && <Reports id={id} navigate={navigate} />}
    {section === 'analytics' && <AdminAnalytics member={member} />}
    {section === 'settings' && <InvoiceSettings settings={settings.value?.settings ?? null} loadError={settings.error} reload={settings.reload} />}
  </div>;
}

/** Approvals as a split view: groups filter the list, the chosen request sits beside it with one Approve action. */
function Approvals({ member, currency, id }: { member: Member; currency: string; id: string }) {
  const { t } = useLanguage();
  const list = useLoad<{ approvals: any[] }>('/erp/approvals');
  const [group, setGroup] = useState('all');
  // A link to one request (from a notification) shows every kind, so that request is in the list to scroll to.
  useEffect(() => { if (id) setGroup('all'); }, [id]);
  return <Loaded res={list}>{data => {
    const rows = (data.approvals || []).filter((row: any) => row.status === 'pending');
    const tabs = [{ id: 'all', label: t('All', 'سب'), count: rows.length }, ...groups.map(g => ({ id: g.id, label: t(g.en, g.ur), count: rows.filter((row: any) => g.types.includes(row.type)).length }))];
    const visible = rows.filter((row: any) => group === 'all' || !!groups.find(g => g.id === group)?.types.includes(row.type));
    const gone = !!id && !rows.some((row: any) => row.id === id);
    return <section className="yf-approval-queue">
      {gone && <GoneNotice text={t('This request is no longer waiting: it was decided or withdrawn.', 'یہ درخواست اب منتظر نہیں: اس کا فیصلہ ہو چکا یا واپس لی گئی۔')} recordId={id} />}
      <Tabs items={tabs} value={group} onChange={setGroup} label={t('Request kind', 'درخواست کی قسم')} className="yf-kind-tabs" />
      {visible.length ? visible.map((row: any) => <ApprovalDetail key={row.id} member={member} row={row} currency={currency} reload={list.reload} target={row.id === id} />) : <EmptyState emptyIso="inbox" message={t('Nothing to approve', 'منظوری کے لیے کچھ نہیں')} action={<button className="button" type="button" onClick={list.reload}><RotateCw size={18} aria-hidden="true" />{t('Refresh', 'تازہ کریں')}</button>} />}
    </section>;
  }}</Loaded>;
}

/** A linked record that is no longer in this list: say so plainly, and offer its history instead of a dead end. */
function GoneNotice({ text, recordId }: { text: string; recordId: string }) {
  const { t } = useLanguage();
  return <p className="yf-gone" role="status"><span>{text}</span><a className="live-text-button" href={`#/admin-activity/audit/${recordHistory(recordId)}`}>{t('See its history', 'اس کی تاریخ دیکھیں')}</a></p>;
}

/** The card a link points at scrolls into view and takes focus once. */
function useTarget<T extends HTMLElement>(target: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!target) return;
    const frame = requestAnimationFrame(() => { ref.current?.scrollIntoView({ block: 'start' }); ref.current?.focus({ preventScroll: true }); });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return ref;
}

function ApprovalDetail({ member, row, currency, reload, target = false }: { member: Member; row: any; currency: string; reload: () => void; target?: boolean }) {
  const { t, language } = useLanguage();
  const ref = useTarget<HTMLElement>(target);
  const detail = useLoad<any>(`/erp/approvals/${row.id}`);
  const [reason, setReason] = useKeptDraft(`admin.approval:${row.id}/reason`, ''), [showReject, setShowReject] = useKeptDraft(`admin.approval:${row.id}/showReject`, false), [intervention, setIntervention] = useKeptDraft(`admin.approval:${row.id}/intervention`, ''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const forget = useForgetKept();
  async function decide(decision: 'approve' | 'reject') {
    setError(''); setBusy(true);
    try { await portal('/approvals/decide', { id: row.id, decision, ...(decision === 'reject' ? { reason } : {}), ...(member.role === 'admin' ? { interventionReason: intervention } : {}) }); forget(`admin.approval:${row.id}`); reload(); }
    catch (e) { setError(errorMessage(e)); setBusy(false); }
  }
  return <article className={`yf-approval-card${target ? ' is-target' : ''}`} ref={ref} tabIndex={target ? -1 : undefined}>
    <div className="yf-request-head"><span className="yf-icon-chip" aria-hidden="true"><ClipboardCheck /></span>
      <div className="yf-request-copy"><p className="yf-request-sentence">{row.requested_by_name} {t('asks to approve', 'منظوری کی درخواست کرتے ہیں')} {t(...named(row.type))} {t('for', 'کے لیے')} {amountOf(row, row.amount, currency)}.</p>
      <p className="yf-request-meta">{when.format(row.created_at, language)}</p></div></div>
    <Loaded res={detail}>{data => data.object ? <KeyFacts items={[
      { label: t('Item', 'آئٹم'), value: data.object.label },
      { label: t('Request limit', 'درخواست کی حد'), value: amountOf(row, row.threshold, currency) },
      ...factRows(data.object.evidence, t, data.object.currency || currency).map(([label, value]) => ({ label: label || t('Evidence', 'ثبوت'), value })),
      ...factRows(data.object.proposed, t, data.object.currency || currency).map(([label, value]) => ({ label: label || t('Proposed change', 'مجوزہ تبدیلی'), value })),
    ]} /> : <p className="live-empty">{t('Request details are unavailable.', 'درخواست کی تفصیل دستیاب نہیں۔')}</p>}</Loaded>
    <InterventionField member={member} owners={['purchase_manager', 'supervisor', 'dispatch']} value={intervention} onChange={setIntervention} />
    {showReject && <ReasonField label={t('Reason for rejection', 'مسترد کرنے کی وجہ')} value={reason} onChange={setReason} required />}
    <div className="yf-approval-buttons">
      <button className="button primary" disabled={busy} onClick={() => void decide('approve')}><Check size={20} aria-hidden="true" />{t('Approve', 'منظور کریں')}</button>
      {showReject ? <button className="button" disabled={busy || reason.trim().length < 5} onClick={() => void decide('reject')}><X size={20} aria-hidden="true" />{t('Confirm reject', 'مسترد کریں')}</button> : <button className="button" disabled={busy} onClick={() => setShowReject(true)}><X size={20} aria-hidden="true" />{t('Reject', 'مسترد کریں')}</button>}
    </div>
    {row.status === 'approved' && row.undo && <UndoApproval member={member} row={row} reload={reload} />}
    {error && <p role="alert" className="live-error">{t(error)}</p>}
  </article>;
}

/** Undo is offered only where the server can compensate (an award, undone by cancelling its order). Other decisions say they are final. */
function UndoApproval({ member, row, reload }: { member: Member; row: any; reload: () => void }) {
  const { t } = useLanguage();
  if (!row.undo.available) return <p className="live-muted" role="status">{row.undo.message}</p>;
  return <Correction member={member} keepAs={`admin.undo:${row.id}`} label={t('Undo this approval', 'یہ منظوری واپس لیں')} title={t('Undo this approval', 'یہ منظوری واپس لیں')} effect={t('The purchase order this approval created is cancelled and the RFQ reopens for awarding. Only possible before dispatch, arrival or a bill of lading.', 'اس منظوری سے بنا خریداری آرڈر منسوخ ہوگا اور درخواست دوبارہ منظوری کے لیے کھل جائے گی۔ صرف روانگی، آمد یا بل آف لیڈنگ سے پہلے ممکن ہے۔')} submit={t('Undo approval', 'منظوری واپس لیں')} owners={['admin']} path="/erp/approvals/undo" requestField="requestId" payload={() => ({ id: row.id })} onSaved={async () => reload()} />;
}

export function Thresholds({ currency }: { currency: string }) {
  const { t, language } = useLanguage();
  const data = useLoad<{ thresholds: Threshold[]; history: ThresholdHistory[] }>('/erp/admin/thresholds');
  // Typed limits are kept across an idle lock; once the saved ones load, kept ones replace them (only those still unsaved differ).
  const [saved, setSaved] = useState<Record<string, string> | null>(null), [error, setError] = useState('');
  const [values, setValues] = useKeptDraft<Record<string, string>>(saved ? 'admin.thresholds/values' : null, saved ?? {});
  const keptValues = usePeekKept<Record<string, string> | null>('admin.thresholds/values', null);
  useEffect(() => {
    if (!data.value) return;
    const next: Record<string, string> = {};
    for (const type of types) { const row = (data.value.thresholds || []).find(x => x.type === type); next[type] = row ? String(row.value / scaleOf(type)) : ''; }
    setValues(saved || !keptValues ? next : { ...next, ...keptValues }); setSaved(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.value]);
  async function save(type: string) {
    setError('');
    try {
      const parsed = Number(values[type]);
      if (!values[type]?.trim() || !Number.isFinite(parsed) || parsed < 0) throw new Error('Enter a valid non-negative threshold.');
      await portal('/admin/thresholds', { type, value: Math.round(parsed * scaleOf(type)) });
      data.reload();
    } catch (e) { setError(errorMessage(e)); }
  }
  return <div className="yf-admin-sections">
    <p className="live-muted">{t('Amounts are entered in the displayed currency; stock limits are entered in kg.', 'رقم دکھائی گئی کرنسی میں اور اسٹاک کی حد کلوگرام میں درج کریں۔')}</p>
    <Loaded res={data}>{loaded => <>{types.map(type => {
      const row = (loaded.thresholds || []).find(x => x.type === type);
      const history = (loaded.history || []).filter(h => h.type === type);
      const show = (value: number, cur: string | null) => (isAmount(type) ? money(value, cur || currency) : kg(value));
      return <section className="yf-section ad-limit" key={type}>
        <h2 className="ui-sr-only">{t(...thresholdName[type])}</h2>
        <div className="ad-limit-row">
          <Field>{t(...thresholdName[type])}{isAmount(type) ? '' : ' (kg)'}<input aria-label={t(...thresholdName[type])} inputMode="decimal" value={values[type] ?? ''} onChange={e => setValues(v => ({ ...v, [type]: e.target.value }))} placeholder={t('Not configured', 'ترتیب نہیں دی گئی')} /></Field>
          <button className="button primary ad-save" onClick={() => void save(type)}><Save size={18} aria-hidden="true" />{t('Save', 'محفوظ کریں')}</button>
        </div>
        {row ? <p className="live-muted">{t('Last changed by', 'آخری تبدیلی')}: {joinParts([row.updated_by_name, when.format(row.updated_at, language)], language)}</p> : <p className="live-muted">{t('Not set', 'مقرر نہیں')}</p>}
        {history.length > 0 && <details className="ad-history"><summary>{t('Change history', 'تبدیلی کی تاریخ')}, {history.length}</summary><ul className="yf-facts">{history.map((h, i) => <li key={`${h.changed_at}-${i}`}><span>{h.changed_by_name}, {when.format(h.changed_at, language)}</span><strong>{h.old_value === null ? '—' : show(h.old_value, h.old_currency)} → {show(h.new_value, h.new_currency)}</strong></li>)}</ul></details>}
      </section>;
    })}</>}</Loaded>
    {error && <p role="alert" className="live-error">{t(error)}</p>}
  </div>;
}

export function InvoiceSettings({ settings, loadError, reload }: { settings: Settings | null; loadError: string; reload: () => void }) {
  const { t } = useLanguage();
  // Kept across an idle lock for the same person: once the saved settings load, a kept draft replaces them.
  const [ready, setReady] = useState(false);
  const [draft, setDraft] = useKeptDraft<Settings | null>(ready ? 'admin.invoice-settings/draft' : null, settings ? { ...settings } : null), [creditText, setCreditText] = useKeptDraft(ready ? 'admin.invoice-settings/creditText' : null, settings ? settings.credit_alert_days.join(', ') : ''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [step, setStep] = useKeptDraft('admin.invoice-settings/step', 1);
  const keptDraft = usePeekKept<Settings | null>('admin.invoice-settings/draft', null), keptCredit = usePeekKept<string | null>('admin.invoice-settings/creditText', null), forget = useForgetKept();
  useEffect(() => {
    if (!settings) return;
    setDraft(ready || !keptDraft ? { ...settings } : { ...settings, ...keptDraft }); setCreditText(ready || keptCredit === null ? settings.credit_alert_days.join(', ') : keptCredit); setReady(true);
  }, [settings]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!draft) return loadError ? <RetryError error={loadError} reload={reload} /> : <LoadingCards cards={2} label={t('Loading settings…', 'ترتیبات لوڈ ہو رہی ہیں…')} />;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (step === 1) { setStep(2); return; }
    const credit = creditText.split(',').map(s => s.trim()).filter(Boolean).map(Number).filter(Number.isFinite);
    const entries = [['currency', draft!.currency], ['tax_rate_bp', draft!.tax_rate_bp], ['invoice_format', draft!.invoice_format], ['reminder_hours', draft!.reminder_hours], ['credit_alert_days', credit]] as const;
    setError(''); setBusy(true);
    try { for (const [key, value] of entries) await portal('/admin/settings', { key, value }); forget('admin.invoice-settings'); reload(); }
    catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  return <section className="yf-section">
    <h2>{t('Invoice and factory settings', 'انوائس اور فیکٹری کی ترتیبات')}</h2>
    <form onSubmit={save}>
      <Steps label={t('Settings form', 'ترتیبات کا فارم')}><Step title={t('Invoice details', 'انوائس کی تفصیل')} state={step === 1 ? 'current' : 'done'}>{step === 1 && <><Field>{t('Currency', 'کرنسی')}<select value={draft.currency} onChange={e => setDraft({ ...draft, currency: e.target.value })}>{['PKR', 'USD', 'EUR', 'GBP'].map(v => <option key={v}>{v}</option>)}</select></Field>
      <Field>{t('GST (%)', 'جی ایس ٹی (%)')}<input type="number" min="0" max="100" step="0.01" value={draft.tax_rate_bp / 100} onChange={e => setDraft({ ...draft, tax_rate_bp: Math.round(Number(e.target.value) * 100) })} /></Field>
      <Field>{t('Invoice number format', 'انوائس نمبر کی ترتیب')}<input value={draft.invoice_format} onChange={e => setDraft({ ...draft, invoice_format: e.target.value })} /></Field></>}</Step><Step title={t('Payment reminders', 'ادائیگی کی یاددہانی')} state={step === 2 ? 'current' : 'later'}>{step === 2 && <><Field>{t('Reminder hours', 'یاددہانی کے گھنٹے')}<input type="number" min="1" max="720" value={draft.reminder_hours} onChange={e => setDraft({ ...draft, reminder_hours: Number(e.target.value) })} /></Field>
      <Field>{t('Credit alert days', 'ادھار یاددہانی کے دن')}<input inputMode="numeric" value={creditText} onChange={e => setCreditText(e.target.value)} /></Field></>}</Step></Steps>
      <p>{t('This saves invoice currency, tax, number format and payment reminders.', 'اس سے انوائس کی کرنسی، ٹیکس، نمبر کی ترتیب اور ادائیگی کی یاددہانیاں محفوظ ہوں گی۔')}</p>
      <ActionBar primary={{ label: step === 1 ? t('Next', 'اگلا') : t('Save settings', 'ترتیبات محفوظ کریں'), icon: step === 2 ? <Save aria-hidden="true" /> : undefined, type: step === 1 ? 'button' : 'submit', disabled: busy, onClick: step === 1 ? () => setStep(2) : () => undefined }} secondary={step === 2 ? { label: t('Back', 'واپس'), type: 'button', onClick: () => setStep(1) } : undefined} />
    </form>
    {error && <p className="live-error" role="alert">{t(error)}</p>}
  </section>;
}

const timeOnly = (value: number, language: 'en' | 'ur') => factoryClock(value, language);
const isoTime = (value: number) => new Date(value).toISOString();

/** The stored reasons on an audit row, quoted exactly as stored; blank ones are left out, never shown as a placeholder. */
function AuditReasons({ event }: { event: AuditEvent }) {
  const { t } = useLanguage();
  const reason = auditReason(event.reason), stepIn = auditReason(event.intervention_reason);
  return <>
    {reason && <small className="yf-audit-reason">{t('Reason', 'وجہ')}: <q dir="auto">{reason}</q></small>}
    {stepIn && stepIn !== reason && <small className="yf-audit-reason">{t('Why an admin stepped in', 'ایڈمن نے مداخلت کیوں کی')}: <q dir="auto">{stepIn}</q></small>}
  </>;
}

/** The team's names by id, so team events can say who was changed. Removed people are included. */
function useTeamNames() {
  const active = useLoad<{ users: { id: string; name: string }[] }>('/erp/admin/users');
  const removed = useLoad<{ users: { id: string; name: string }[] }>('/erp/admin/users?removed=1');
  const people = useMemo(() => [...(active.value?.users || []), ...(removed.value?.users || [])], [active.value, removed.value]);
  const names = useMemo(() => Object.fromEntries(people.map(person => [person.id, person.name])), [people]);
  return { people, names };
}

function AuditMonitor({ navigate }: { navigate: Navigate }) {
  const { t, language } = useLanguage();
  const audit = useLoad<{ events: AuditEvent[] }>('/erp/admin/audit');
  const { names } = useTeamNames();
  // Each row opens its record's screen; a record with no admin screen opens its own history in the audit log.
  const open = (event: AuditEvent) => {
    const to = auditDestination(event);
    if (to) { navigate(to); return; }
    navigate('admin-activity/audit', event.record_id ? recordHistory(event.record_id) : '');
  };
  return <section className="yf-section"><h2>{t('Recent activity', 'حالیہ سرگرمی')}</h2>
    <Loaded res={audit}>{data => {
      const events = data.events || [];
      if (!events.length) return <EmptyState emptyIso="inbox" message={t('No activity recorded yet.', 'ابھی کوئی سرگرمی درج نہیں ہوئی۔')} />;
      const days = new Map<string, AuditEvent[]>();
      for (const event of events) {
        const label = new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'full' }).format(event.created_at);
        days.set(label, [...(days.get(label) || []), event]);
      }
      // The day heads each group, so a row shows its time once and nothing else.
      return [...days].map(([day, rows]) => <section key={day}><h3>{day}</h3><ul className="yf-admin-list">{rows.map(event => <li key={event.id}><button onClick={() => open(event)}>
        <span className="yf-icon-chip" aria-hidden="true">{isSystemActor(event) ? <Cog /> : <History />}</span>
        <span className="yf-row-copy"><strong>{auditSentence(event, language, names)}</strong><small><time dateTime={isoTime(event.created_at)}>{timeOnly(event.created_at, language)}</time></small><AuditReasons event={event} /></span>
        <ChevronRight aria-hidden="true" /></button></li>)}</ul></section>);
    }}</Loaded>
  </section>;
}

/** Read-only, paged view of the audit trail: entries are only ever appended, never edited here.
 * Filters live in the URL hash (#/admin-activity/audit/<filters>), so Back, Forward and refresh keep them. */
function AuditLog({ filterHash, navigate }: { filterHash: string; navigate: Navigate }) {
  const { t, language } = useLanguage();
  const { people, names } = useTeamNames();
  const filter = useMemo(() => auditFilterFromHash(filterHash), [filterHash]);
  const [draft, setDraft] = useState<AuditFilter>(filter);
  const [filterOpen, setFilterOpen] = useState(false);
  const [rows, setRows] = useState<AuditEvent[] | null>(null), [next, setNext] = useState<string | null>(null), [error, setError] = useState(''), [revision, setRevision] = useState(0), [busy, setBusy] = useState(false);
  // A kind can cover several stored object types: one read each (the server takes one), merged in server order.
  const read = (before?: string) => Promise.all(auditQueries(filter, before).map(query => api<AuditPage>(`/erp/admin/audit?${query}`))).then(pages => mergeAuditPages(pages));
  const key = auditQueries(filter).join('|');
  useEffect(() => {
    let active = true; setRows(null); setError('');
    read().then(page => { if (active) { setRows(page.events); setNext(page.next); } }).catch(e => { if (active) setError(errorMessage(e)); });
    return () => { active = false; };
  }, [key, revision]);
  async function loadOlder() {
    if (!next) return;
    setBusy(true); setError('');
    try { const page = await read(next); setRows(old => [...(old || []), ...page.events]); setNext(page.next); }
    catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }
  const retry = () => { setError(''); setRevision(x => x + 1); };
  const apply = (value: AuditFilter) => navigate('admin-activity/audit', auditFilterToHash(value));
  const kindName = (kind: string) => { const found = AUDIT_KINDS.find(([value]) => value === kind); return found ? t(found[1], found[2]) : kind; };
  const day = (value: string) => new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { timeZone: 'UTC', dateStyle: 'medium' }).format(new Date(`${value}T00:00:00Z`));
  const chips: [keyof AuditFilter, string][] = [
    ...(filter.person ? [['person', `${t('Person', 'شخص')}: ${names[filter.person] || t('Unknown person', 'نامعلوم فرد')}`]] as [keyof AuditFilter, string][] : []),
    ...(filter.kind ? [['kind', `${t('Kind', 'قسم')}: ${kindName(filter.kind)}`]] as [keyof AuditFilter, string][] : []),
    ...(filter.record ? [['record', t('One record', 'ایک ریکارڈ')]] as [keyof AuditFilter, string][] : []),
    ...(filter.from ? [['from', `${t('From', 'سے')}: ${day(filter.from)}`]] as [keyof AuditFilter, string][] : []),
    ...(filter.to ? [['to', `${t('To', 'تک')}: ${day(filter.to)}`]] as [keyof AuditFilter, string][] : []),
  ];
  return <section className="yf-section yf-audit">
    <h2>{t('Audit log', 'آڈٹ لاگ')}</h2>
    <div className="yf-audit-tools">
      <button className="button" onClick={() => { setDraft(filter); setFilterOpen(true); }}><FilterIcon size={18} aria-hidden="true" />{chips.length ? t(`Filter (${chips.length})`, `فلٹر (${chips.length})`) : t('Filter', 'فلٹر')}</button>
      {chips.length > 0 && <ul className="yf-audit-chips" aria-label={t('Active filters', 'لاگو فلٹرز')}>{chips.map(([field, label]) => <li key={field}><button type="button" className="yf-audit-chip" onClick={() => apply({ ...filter, [field]: '' })} aria-label={`${t('Remove filter', 'فلٹر ہٹائیں')}: ${label}`}><span>{label}</span><X size={16} aria-hidden="true" /></button></li>)}</ul>}
      {chips.length > 1 && <button type="button" className="live-text-button" onClick={() => apply(NO_AUDIT_FILTER)}>{t('Clear all', 'سب ہٹائیں')}</button>}
    </div>
    <Sheet open={filterOpen} title={t('Filter the audit log', 'آڈٹ لاگ چھانٹیں')} onClose={() => setFilterOpen(false)}>
      <form className="live-fields" onSubmit={event => { event.preventDefault(); setFilterOpen(false); apply(draft); }}>
        <Field>{t('Person', 'شخص')}<select value={draft.person} onChange={e => setDraft({ ...draft, person: e.target.value })}><option value="">{t('Everyone', 'سب')}</option>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></Field>
        <Field>{t('Kind of record', 'ریکارڈ کی قسم')}<select value={draft.kind} onChange={e => setDraft({ ...draft, kind: e.target.value })}><option value="">{t('All kinds', 'تمام اقسام')}</option>{AUDIT_KINDS.map(([kind, en, ur]) => <option key={kind} value={kind}>{t(en, ur)}</option>)}</select></Field>
        <Field>{t('From date', 'ابتدائی تاریخ')}<input type="date" value={draft.from} max={draft.to || undefined} onChange={e => setDraft({ ...draft, from: e.target.value })} /></Field>
        <Field>{t('To date', 'آخری تاریخ')}<input type="date" value={draft.to} min={draft.from || undefined} onChange={e => setDraft({ ...draft, to: e.target.value })} /></Field>
        {draft.record && <p className="live-muted">{t('Showing one record. Remove it to see every record.', 'ایک ریکارڈ دکھایا جا رہا ہے۔ سب دیکھنے کے لیے اسے ہٹائیں۔')} <button type="button" className="live-text-button" onClick={() => setDraft({ ...draft, record: '' })}>{t('Remove', 'ہٹائیں')}</button></p>}
        <p className="live-muted">{t('Dates are factory days (Pakistan time).', 'تاریخیں فیکٹری کے دن ہیں (پاکستانی وقت)۔')}</p>
        <ActionBar primary={{ label: t('Show results', 'نتائج دکھائیں'), type: 'submit', onClick: () => undefined }} secondary={{ label: t('Clear all', 'سب ہٹائیں'), onClick: () => setDraft(NO_AUDIT_FILTER) }} />
      </form>
    </Sheet>
    {error && <RetryError error={error} reload={retry} />}
    {!error && rows === null && <LoadingRows />}
    {rows && !rows.length && !error && <EmptyState emptyIso="inbox" message={chips.length ? t('No activity matches these filters.', 'ان فلٹرز سے کوئی سرگرمی نہیں ملی۔') : t('No activity recorded yet.', 'ابھی کوئی سرگرمی درج نہیں ہوئی۔')} action={chips.length ? <button className="button" onClick={() => apply(NO_AUDIT_FILTER)}>{t('Clear filters', 'فلٹر ہٹائیں')}</button> : undefined} />}
    {rows && rows.length > 0 && <ul className="yf-admin-list">{rows.map(event => {
      const to = auditDestination(event);
      return <li key={event.id}><div className="yf-activity-row">
        <span className="yf-icon-chip" aria-hidden="true">{isSystemActor(event) ? <Cog /> : <History />}</span>
        <span className="yf-row-copy"><strong>{auditSentence(event, language, names)}</strong>
          <small><time dateTime={isoTime(event.created_at)}>{when.format(event.created_at, language)}</time></small>
          <AuditReasons event={event} />
          {(to || (event.record_id && !filter.record)) && <span className="yf-audit-links">
            {to && <a className="live-text-button" href={`#/${to}`}>{t('Open', 'کھولیں')}</a>}
            {event.record_id && !filter.record && <button type="button" className="live-text-button" onClick={() => apply({ ...filter, record: event.record_id! })}>{t('This record’s history', 'اس ریکارڈ کی تاریخ')}</button>}
          </span>}
        </span>
      </div></li>;
    })}</ul>}
    {rows && next && <button className="button" disabled={busy} onClick={() => void loadOlder()}><ChevronDown size={18} aria-hidden="true" />{t('Load older', 'پرانے ریکارڈ')}</button>}
  </section>;
}

/** Loading: calm rows in the shape of the list, replaced as soon as it loads. */
function LoadingRows() {
  const { t } = useLanguage();
  return <div className="yf-audit-skeleton" role="status" aria-label={t('Loading…', 'لوڈ ہو رہا ہے…')}>{[0, 1, 2].map(i => <span key={i} />)}</div>;
}

function Reports({ id, navigate }: { id: string; navigate: Navigate }) {
  const { t, language } = useLanguage();
  const list = useLoad<{ reports: any[] }>('/erp/stock/reports');
  return <section className="yf-section"><h2>{t('Supervisor reports', 'سپروائزر رپورٹیں')}</h2>
    <p className="live-muted">{t('A supervisor sends a report for chosen dates from their Report page. Each one you receive is listed here.', 'سپروائزر اپنے رپورٹ صفحے سے منتخب تاریخوں کی رپورٹ بھیجتا ہے۔ آپ کو ملنے والی ہر رپورٹ یہاں درج ہوتی ہے۔')}</p>
    <Loaded res={list}>{data => {
    const rows = data.reports || [];
    const report = id ? rows.find((item: any) => item.id === id) : undefined;
    if (report) return <div className="yf-report-detail"><button className="live-text-button" onClick={() => navigate('reports')}><ArrowLeft size={18} aria-hidden="true" />{t('All reports', 'تمام رپورٹیں')}</button>
      <h3>{dateOnly(report.period_from)} – {dateOnly(report.period_to)}</h3>
      <KeyFacts items={[
        { label: t('Created by', 'تیار کردہ'), value: report.created_by_name },
        { label: t('Created', 'تاریخ'), value: when.format(report.created_at, language) },
        { label: t('Confirmed rejections', 'تصدیق شدہ مسترد مقداریں'), value: report.content?.confirmedRejections?.length ?? 0 },
        { label: t('Escalations', 'ایڈمن کو بھیجی گئی'), value: report.content?.escalations?.length ?? 0 },
        { label: t('Adjustments', 'درستگیاں'), value: report.content?.adjustments?.length ?? 0 },
        { label: t('Flagged items', 'نشان زد آئٹمز'), value: (report.flagged || []).length ? (report.flagged as any[]).map((item: any) => item.note).join(', ') : t('None', 'کوئی نہیں') },
      ]} />
    </div>;
    const missing = id ? <GoneNotice text={t('This report is not in the list. It may have been voided and replaced.', 'یہ رپورٹ فہرست میں نہیں۔ ممکن ہے منسوخ کر کے بدل دی گئی ہو۔')} recordId={id} /> : null;
    if (!rows.length) return <>{missing}<ReportsEmpty /></>;
    return <>{missing}<div className="yf-admin-rows">{rows.map((r: any) => <RowCard key={r.id} title={`${dateOnly(r.period_from)} – ${dateOnly(r.period_to)}`} detail={joinParts([r.created_by_name, when.format(r.created_at, language)], language)} leading={<FileText aria-hidden="true" />} onClick={() => navigate('reports', r.id)} />)}</div></>;
  }}</Loaded></section>;
}

/** No report yet: what a report is, how one is made today, and where to look in the meantime. */
function ReportsEmpty() {
  const { t } = useLanguage();
  const links: [string, string, string, ReactNode][] = [
    ['#/admin-activity/audit', 'Audit log: everything recorded, by person and date', 'آڈٹ لاگ: ہر درج کام، فرد اور تاریخ کے لحاظ سے', <History aria-hidden="true" />],
    ['#/analytics', 'Analytics: sales, stock, quality and people figures', 'تجزیات: فروخت، اسٹاک، معیار اور عملے کے اعداد', <BarChart3 aria-hidden="true" />],
    ['#/team', 'Team: who is a supervisor', 'ٹیم: سپروائزر کون ہے', <UsersRound aria-hidden="true" />],
  ];
  return <div className="yf-reports-empty">
    <EmptyState emptyIso="inbox" message={t('No supervisor reports yet.', 'ابھی کوئی سپروائزر رپورٹ نہیں۔')} />
    <details className="yf-reports-how qc-how">
      <summary>{t('How a report gets here', 'رپورٹ یہاں کیسے آتی ہے')}</summary>
      <ol>
        <li>{t('A supervisor opens Report, chooses the dates and checks the items.', 'سپروائزر رپورٹ کھولتا ہے، تاریخیں چنتا ہے اور آئٹمز دیکھتا ہے۔')}</li>
        <li>{t('The report gathers that period’s confirmed rejections, items sent to admins and stock corrections. The supervisor can flag items and add a note for you.', 'رپورٹ میں اس مدت کے تصدیق شدہ مسترد مال، ایڈمن کو بھیجے گئے معاملات اور اسٹاک کی درستگیاں شامل ہوتی ہیں۔ سپروائزر آئٹمز پر نشان لگا کر آپ کے لیے نوٹ لکھ سکتا ہے۔')}</li>
        <li>{t('When they send it, it appears here and stays on record.', 'بھیجنے پر یہ یہاں نظر آتی ہے اور ریکارڈ میں رہتی ہے۔')}</li>
      </ol>
    </details>
    <nav aria-label={t('Where to look meanwhile', 'اس دوران کہاں دیکھیں')}><ul className="yf-reports-links">{links.map(([href, en, ur, icon]) => <li key={href}><a href={href}>{icon}<span>{t(en, ur)}</span><ChevronRight className="yf-flip" aria-hidden="true" /></a></li>)}</ul></nav>
  </div>;
}

function Claims({ member, id, currency, navigate }: { member: Member; id: string; currency: string; navigate: Navigate }) {
  const { t } = useLanguage();
  const list = useLoad<{ claims: any[] }>('/erp/qc/claims');
  return <section className="yf-section"><h2>{t('Claims', 'دعوے')}</h2>
    <Loaded res={list}>{data => {
      const rows = data.claims || [];
      const claim = id ? rows.find(c => c.id === id) : undefined;
      const missing = id && !claim ? <GoneNotice text={t('This claim is not in the list any more.', 'یہ دعویٰ اب فہرست میں نہیں۔')} recordId={id} /> : null;
      if (!rows.length) return <>{missing}<EmptyState emptyIso="inbox" message={t('Nothing to approve', 'منظوری کے لیے کچھ نہیں')} /></>;
      const visible = claim ? [claim] : rows;
      return <>{missing}<div className="yf-claim-queue">{visible.map((c: any) => <ClaimDetail key={c.id} member={member} claim={c} currency={currency} navigate={id ? navigate : undefined} reload={list.reload} />)}</div></>;
    }}</Loaded>
  </section>;
}

function ClaimDetail({ member, claim, currency, navigate, reload }: { member: Member; claim: any; currency: string; navigate?: Navigate; reload: () => void }) {
  const { t } = useLanguage();
  const [outcome, setOutcome] = useKeptDraft(`admin.claim:${claim.id}/outcome`, 'claim'), [amount, setAmount] = useKeptDraft(`admin.claim:${claim.id}/amount`, ''), [reason, setReason] = useKeptDraft(`admin.claim:${claim.id}/reason`, ''), [intervention, setIntervention] = useKeptDraft(`admin.claim:${claim.id}/intervention`, ''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const forget = useForgetKept();
  const facts: [string, string, ReactNode][] = [
    ['Supplier', 'سپلائر', claim.supplier_name], ['Product', 'پروڈکٹ', claim.product_name], ['Rejected', 'رد شدہ', kg(claim.rejected_milli)],
    ['Rate', 'ریٹ', money(claim.po_rate_minor, currency)], ['Calculated', 'حسابی رقم', money(claim.calculated_minor, currency)], ['Status', 'حالت', <StatusTag status={claim.status} />],
  ];
  async function decide(nextOutcome = outcome) {
    setError('');
    const adjusted = amount.trim();
    if (adjusted && (!Number.isFinite(Number(adjusted)) || Number(adjusted) < 0)) { setError('Enter a valid adjusted amount.'); return; }
    if (adjusted && reason.trim().length < 5) { setError('Give a reason of at least 5 characters for an adjusted amount.'); return; }
    setBusy(true);
    try {
      await portal('/qc/claims/decide', { id: claim.id, outcome: nextOutcome, ...(adjusted ? { adjustedMinor: Math.round(Number(adjusted) * 100), reason } : {}), ...(member.role === 'admin' ? { interventionReason: intervention } : {}) });
      forget(`admin.claim:${claim.id}`); reload();
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  return <article className="yf-approval-card yf-claim-card">
    {navigate && <button className="live-text-button" onClick={() => navigate('claims')}><ArrowLeft size={18} aria-hidden="true" />{t('All claims', 'تمام دعوے')}</button>}
    <div className="yf-request-head"><span className="yf-icon-chip" aria-hidden="true"><ClipboardCheck /></span>
      <div className="yf-request-copy"><p className="yf-request-sentence">{claim.supplier_name} {t('asks for a claim for', 'کا دعویٰ')} {claim.product_name}, {kg(claim.rejected_milli)} {t('rejected', 'رد شدہ')}, {money(claim.calculated_minor, currency)}.</p></div></div>
    <dl className="yf-facts">{facts.map(([en, ur, value]) => <div key={en}><dt>{t(en, ur)}</dt><dd>{value}</dd></div>)}</dl>
    {claim.status !== 'decided' && <>
      <Field>{t('Outcome', 'نتیجہ')}<select value={outcome} onChange={e => setOutcome(e.target.value)}>{outcomes.map(([v, en, ur]) => <option key={v} value={v}>{t(en, ur)}</option>)}</select></Field>
      <Field>{t('Adjusted amount (optional)', 'تبدیل شدہ رقم (اختیاری)')}<input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" /></Field>
      <ReasonField label={t('Decision reason', 'فیصلے کی وجہ')} value={reason} onChange={setReason} required={!!amount.trim()} />
      <InterventionField member={member} owners={['admin']} value={intervention} onChange={setIntervention} />
      <div className="yf-approval-buttons"><button className="button primary" disabled={busy} onClick={() => void decide()}><Check size={20} aria-hidden="true" />{t('Approve', 'منظور کریں')}</button><button className="button" disabled={busy} onClick={() => void decide('return')}><X size={20} aria-hidden="true" />{t('Reject', 'مسترد کریں')}</button></div>
    </>}
    {error && <p role="alert" className="live-error">{t(error)}</p>}
  </article>;
}
