import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { useKeptDraft } from './shared/kept-draft';
import { AlertCircle, BellRing, Check, CheckCircle2, ClipboardCheck, Factory, LoaderCircle, PackageCheck, RotateCcw } from 'lucide-react';
import { errorMessage } from './shared/forms';
import { useLanguage } from './shared/i18n';
import { portal } from './PortalCommon';
import { InventoryError, weight, type Member, type WorkspaceState } from './inventory-client';
import ToProduction, { lastMove, type ProductionJob } from './ToProduction';
import { when } from './WorkspaceDashboard';
import { isolate, joinParts } from './shared/bidi';
import { INSTALLED_MODULES, objectRoute } from './roles';
import './attention-widget.css';

interface Report { inspectionId: string; lotReference: string; supplierName: string; acceptedMilli: number; unit: 'kg' | 'tonne'; submittedAt: number }
interface Attention { reports: Report[]; readyForProduction: ProductionJob[] }

const REFRESH_MS = 30000;
// Arrivals store milli-units of kg or tonne; the same conversion as the Stock page.
const kgOf = (milli: number, unit: 'kg' | 'tonne') => weight(milli * (unit === 'tonne' ? 1000 : 1));

/** The supervisor or admin queue: QC reports to accept and batches ready for production. Refreshes every 30s while the tab is visible. */
export function useAttentionQueue(member: Member) {
  const { language } = useLanguage();
  const canAct = member.role === 'supervisor' || member.role === 'admin';
  const [data, setData] = useState<Attention | null>(null);
  const [hidden, setHidden] = useState(false);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    try { setData(await portal<Attention>('/stock/attention')); setLoadError(''); }
    catch (caught) {
      // Roles without access, or a server that has not shipped the route yet, get no card at all.
      if (caught instanceof InventoryError && (caught.status === 403 || caught.status === 404)) { setHidden(true); return; }
      setLoadError(errorMessage(caught, language));
    }
  }, [language]);

  useEffect(() => {
    if (!canAct) return;
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [canAct, load]);

  const total = (data?.reports.length ?? 0) + (data?.readyForProduction.length ?? 0);
  return { canAct, hidden, data, loadError, load, total };
}

export type AttentionQueue = ReturnType<typeof useAttentionQueue>;

/** Batches with yarn in production (work in progress) that the supervisor finishes from Home: QC-approved, newest
 * production first, from the workspace the app already holds. Not counted as waiting work: production takes days. */
export function inProduction(state: WorkspaceState | undefined): ProductionJob[] {
  if (!state) return [];
  const wip = new Map<string, number>();
  for (const b of state.balances) if (b.stage === 'wip' && b.grams > 0) wip.set(b.lot_id, (wip.get(b.lot_id) ?? 0) + b.grams);
  const names = new Map(state.products.map(p => [p.id, p.name]));
  const started = (lotId: string) => Math.max(0, ...state.movements.filter(m => m.lot_id === lotId && m.to_stage === 'wip').map(m => m.created_at));
  return state.lots.filter(lot => lot.quality === 'approved' && (wip.get(lot.id) ?? 0) > 0)
    .sort((a, b) => started(b.id) - started(a.id))
    .map(lot => ({ lotId: lot.id, batch: lot.batch, productName: names.get(lot.product_id) ?? '', rawGrams: wip.get(lot.id)!, mode: 'finish' as const,
      last: lastMove(state.movements, lot.id, id => state.lots.find(other => other.id === id)?.product_id === lot.product_id, 'finish') }));
}
/** "Same as last time" for a batch about to start production, from the same movements. */
function withLast(job: ProductionJob, state: WorkspaceState | undefined): ProductionJob {
  if (!state) return job;
  const product = state.lots.find(lot => lot.id === job.lotId)?.product_id;
  return { ...job, last: lastMove(state.movements, job.lotId, id => !!product && state.lots.find(other => other.id === id)?.product_id === product, 'start') };
}

/** Needs attention, prioritised: QC reports first (they block stock), then batches ready for production. Each row opens its item. */
/** onProduce: the app's own production sheet (LiveApp), which is reopened for the same person after an idle lock. Without
 * it the card opens its own sheet. */
export function AttentionWidget({ member, onChanged, queue, state, onProduce }: { member: Member; onChanged?: () => Promise<void>; queue: AttentionQueue; state?: WorkspaceState; onProduce?: (job: ProductionJob) => void }) {
  const { t, language } = useLanguage();
  const { canAct, hidden, data, loadError, load, total } = queue;
  const isAdmin = member.role === 'admin';
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [reason, setReason] = useKeptDraft(`attention/reason`, '');
  const [busyId, setBusyId] = useState('');
  const [rejecting, setRejecting] = useKeptDraft<{ id: string; text: string } | null>(`attention/rejecting`, null);
  const [producing, setProducing] = useState<ProductionJob | null>(null);
  // The decision made here can be undone from this card until another decision replaces it.
  const [last, setLast] = useKeptDraft<{ inspectionId: string; decision: 'accept' | 'reject' } | null>(`attention/last`, null), [undoing, setUndoing] = useKeptDraft(`attention/undoing`, false), [undoText, setUndoText] = useKeptDraft(`attention/undoText`, '');

  // The workspace (stock, balances) refreshes first, then this card reads the new queue.
  async function changed(message: string) {
    setNotice(message);
    await onChanged?.();
    await load();
  }

  async function decide(inspectionId: string, decision: 'accept' | 'reject', why = '') {
    const admin = isAdmin ? reason.trim() : '';
    if (isAdmin && admin.length < 5) { setError(t('Give a reason of at least 5 characters for this admin action.', 'ایڈمن کارروائی کی کم از کم 5 حروف کی وجہ لکھیں۔')); return; }
    setBusyId(inspectionId); setError(''); setNotice('');
    try {
      await portal('/qc/reports/decide', { inspectionId, decision, ...(decision === 'reject' ? { reason: why } : {}), ...(isAdmin ? { interventionReason: admin } : {}) });
      setRejecting(null); setLast({ inspectionId, decision }); setUndoing(false); setUndoText('');
      await changed(decision === 'accept'
        ? t('QC report accepted. The stock is now in raw material.', 'QC رپورٹ قبول ہو گئی۔ اسٹاک اب خام مال میں ہے۔')
        : t('QC report rejected.', 'QC رپورٹ مسترد ہو گئی۔'));
    } catch (caught) { setError(errorMessage(caught, language)); }
    finally { setBusyId(''); }
  }

  // Undo the decision just made: the report goes back to waiting for a decision. Refused by the server once its stock has moved on.
  async function undoLast() {
    if (!last) return;
    setBusyId(last.inspectionId); setError(''); setNotice('');
    try {
      await portal('/qc/reports/undo', { id: crypto.randomUUID(), inspectionId: last.inspectionId, reason: undoText.trim() });
      setLast(null); setUndoing(false); setUndoText('');
      await changed(t('Decision undone. The report is waiting for a decision again.', 'فیصلہ واپس ہو گیا۔ رپورٹ دوبارہ فیصلے کے انتظار میں ہے۔'));
    } catch (caught) { setError(errorMessage(caught, language)); }
    finally { setBusyId(''); }
  }

  if (!canAct || hidden) return null;
  const reports = data?.reports ?? [], ready = data?.readyForProduction ?? [], running = member.role === 'supervisor' ? inProduction(state) : [];
  const shownError = error || loadError;
  // Entrance stagger: 40ms per row, as the motion brief allows.
  const rowDelay = (index: number) => ({ '--d': `${index * 40}ms` }) as CSSProperties;
  // One tap opens the item where this role has a screen for it; admins without one get no link.
  const openRoute = (type: string, id: string) => objectRoute(type, id, { role: member.role, installedModules: INSTALLED_MODULES });
  // No link when there is no screen for it, or when that screen is Home itself (admins decide QC reports here).
  const openLink = (href: string, label: string) => href === '#/notifications' || href.startsWith('#/dashboard') ? null
    : <a className="button att-open" href={href} aria-label={`${t('Open', 'کھولیں')}: ${label}`}>{t('Open', 'کھولیں')}</a>;

  return <section className="att-card" aria-labelledby="att-title">
    <div className="att-head">
      <h2 id="att-title"><BellRing size={18} aria-hidden="true" />{t('Needs attention', 'توجہ طلب')}</h2>
      {total > 0 && <span className="att-count"><span aria-hidden="true">{total}</span><span className="ui-sr-only">{`${total} ${t('items', 'اشیاء')}`}</span></span>}
    </div>
    {isAdmin && total > 0 && <div className="att-reason">
      <label htmlFor="att-reason">{t('Admin reason', 'ایڈمن کی وجہ')}</label>
      <input id="att-reason" className="att-input" value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} />
      <small>{t('Admins act outside their role, so each action needs a reason of at least 5 characters.', 'ایڈمن اپنے کردار سے باہر کام کرتے ہیں، اس لیے ہر کارروائی کے لیے کم از کم 5 حروف کی وجہ ضروری ہے۔')}</small>
    </div>}
    {shownError && <p className="live-error" role="alert"><AlertCircle size={18} aria-hidden="true" />{shownError}</p>}
    {notice && <p className="live-success" role="status">{notice}</p>}
    {last && <div className="att-reason" role="group" aria-label={t('Undo the last decision', 'آخری فیصلہ واپس لیں')}>
      {!undoing
        ? <button className="button" disabled={!!busyId} onClick={() => setUndoing(true)}><RotateCcw size={18} aria-hidden="true" />{t('Undo this decision', 'یہ فیصلہ واپس لیں')}</button>
        : <form onSubmit={event => { event.preventDefault(); void undoLast(); }}>
          <label htmlFor="att-undo-reason">{t('Reason for undoing (at least 3 characters)', 'واپس لینے کی وجہ (کم از کم 3 حروف)')}</label>
          <input id="att-undo-reason" className="att-input" value={undoText} maxLength={500} onChange={e => setUndoText(e.target.value)} />
          <small className="att-muted">{t('Accepted stock goes back out of raw material. Refused if it has already moved or been used.', 'قبول شدہ اسٹاک خام مال سے واپس ہوگا۔ اگر یہ حرکت یا استعمال ہو چکا ہو تو منظور نہیں ہوگا۔')}</small>
          <div className="att-row-actions">
            <button type="submit" className="button primary" disabled={undoText.trim().length < 3 || !!busyId}>{t('Undo decision', 'فیصلہ واپس لیں')}</button>
            <button type="button" className="button" disabled={!!busyId} onClick={() => { setUndoing(false); setUndoText(''); }}>{t('Cancel', 'منسوخ کریں')}</button>
          </div>
        </form>}
    </div>}
    {!data && !shownError && <div className="att-skel-list" role="status" aria-label={t('Checking…', 'جانچ ہو رہی ہے…')}>{[0, 1].map(i => <span key={i} className="att-skel" />)}</div>}
    {data && total === 0 && !running.length && <div className="att-empty"><CheckCircle2 size={28} aria-hidden="true" /><p>{t('Nothing needs attention', 'کسی چیز کو توجہ کی ضرورت نہیں')}</p></div>}

    {reports.length > 0 && <section className="att-section" aria-labelledby="att-reports">
      <h3 id="att-reports"><span className="att-tally">{reports.length}</span>{t('QC reports to accept', 'قبول کرنے کے لیے QC رپورٹیں')}</h3>
      <ul>{reports.map((report, index) => <li key={report.inspectionId} id={`att-report-${report.inspectionId}`} tabIndex={-1} className="att-row" style={rowDelay(index)}>
        <div className="att-row-top">
          <span className="att-tile" aria-hidden="true"><ClipboardCheck size={20} /></span>
          <div className="att-row-main">
            <strong><bdi className="yf-code">{report.lotReference}</bdi></strong>
            <span>{joinParts([report.supplierName, when.format(report.submittedAt, language)], language)}</span>
          </div>
          <div className="att-row-val"><b dir="ltr">{kgOf(report.acceptedMilli, report.unit)}<small>kg</small></b><em>{t('Waiting for you', 'آپ کا منتظر')}</em></div>
        </div>
        <div className="att-row-actions">
          <button className="button primary" disabled={!!busyId} onClick={() => void decide(report.inspectionId, 'accept')} aria-label={`${t('Accept', 'قبول کریں')}: ${report.lotReference}`}>
            {busyId === report.inspectionId ? <LoaderCircle className="live-spinning" size={18} aria-hidden="true" /> : <Check size={18} aria-hidden="true" />}{t('Accept', 'قبول کریں')}
          </button>
          <button className="button" disabled={!!busyId} onClick={() => setRejecting({ id: report.inspectionId, text: '' })} aria-label={`${t('Reject', 'مسترد کریں')}: ${report.lotReference}`}>{t('Reject', 'مسترد کریں')}</button>
          {openLink(openRoute('qc_inspection', report.inspectionId), report.lotReference)}
        </div>
        {rejecting?.id === report.inspectionId && <form className="att-reject" onSubmit={event => { event.preventDefault(); void decide(report.inspectionId, 'reject', rejecting.text.trim()); }}>
          <label htmlFor="att-reject-reason">{t('Reason for rejecting', 'مسترد کرنے کی وجہ')}</label>
          <input id="att-reject-reason" className="att-input" value={rejecting.text} maxLength={1000} onChange={e => setRejecting({ id: report.inspectionId, text: e.target.value })} />
          <small className="att-muted">{t('At least 5 characters.', 'کم از کم 5 حروف۔')}</small>
          <div className="att-row-actions">
            <button type="submit" className="button primary" disabled={rejecting.text.trim().length < 5 || !!busyId}>{t('Confirm rejection', 'مسترد کرنے کی تصدیق کریں')}</button>
            <button type="button" className="button" disabled={!!busyId} onClick={() => setRejecting(null)}>{t('Cancel', 'منسوخ کریں')}</button>
          </div>
        </form>}
      </li>)}</ul>
    </section>}

    {ready.length > 0 && <section className="att-section" aria-labelledby="att-ready">
      <h3 id="att-ready"><span className="att-tally">{ready.length}</span>{t('Ready for production', 'پیداوار کے لیے تیار')}</h3>
      <ul>{ready.map((batch, index) => <li key={batch.lotId} className="att-row" style={rowDelay(index)}>
        <div className="att-row-top">
          <span className="att-tile is-go" aria-hidden="true"><Factory size={20} /></span>
          <div className="att-row-main">
            <strong>{t('Batch', 'بیچ')} <bdi className="yf-code">{batch.batch}</bdi></strong>
            <span>{batch.productName}</span>
          </div>
          <div className="att-row-val"><b dir="ltr">{weight(batch.rawGrams)}<small>kg</small></b><em data-tone="go">{t('Raw, ready to start', 'خام، شروع کے لیے تیار')}</em></div>
        </div>
        <div className="att-row-actions">
          <button className="button primary" onClick={() => (onProduce ?? setProducing)(withLast(batch, state))} aria-label={`${t('To production', 'پیداوار کے لیے')}: ${t('Batch', 'بیچ')} ${batch.batch}`}><Factory size={18} aria-hidden="true" />{t('To production', 'پیداوار کے لیے')}</button>
          {openLink(openRoute('lot', batch.lotId), `${t('Batch', 'بیچ')} ${batch.batch}`)}
        </div>
      </li>)}</ul>
    </section>}

    {running.length > 0 && <section className="att-section" aria-labelledby="att-running">
      <h3 id="att-running"><span className="att-tally">{running.length}</span>{t('In production', 'پیداوار میں')}</h3>
      <ul>{running.map((batch, index) => <li key={batch.lotId} className="att-row" style={rowDelay(index)}>
        <div className="att-row-top">
          <span className="att-tile" aria-hidden="true"><PackageCheck size={20} /></span>
          <div className="att-row-main">
            <strong>{t('Batch', 'بیچ')} <bdi className="yf-code">{batch.batch}</bdi></strong>
            <span><bdi>{batch.productName}</bdi></span>
          </div>
          <div className="att-row-val"><b dir="ltr">{weight(batch.rawGrams)}<small>kg</small></b><em>{t('In production', 'پیداوار میں')}</em></div>
        </div>
        <div className="att-row-actions">
          <button className="button primary" onClick={() => (onProduce ?? setProducing)(batch)} aria-label={`${t('Record finished', 'تیار درج کریں')}: ${t('Batch', 'بیچ')} ${language === 'ur' ? isolate(batch.batch) : batch.batch}`}><PackageCheck size={18} aria-hidden="true" />{t('Record finished', 'تیار درج کریں')}</button>
          {openLink(openRoute('lot', batch.lotId), `${t('Batch', 'بیچ')} ${batch.batch}`)}
        </div>
      </li>)}</ul>
    </section>}

    {producing && <ToProduction {...producing} isAdmin={isAdmin} onClose={() => setProducing(null)}
      onDone={async message => { setProducing(null); await changed(message); }} />}
  </section>;
}
