import { useState, type ReactNode } from 'react';
import { keepCodes } from './shared/codes';
import { Ban, Banknote, Check, ChevronDown, ClipboardCheck, LoaderCircle, PackageX, RefreshCw, TriangleAlert, X } from 'lucide-react';
import { useForgetKept, useKeptDraft } from './shared/kept-draft';
import { errorMessage } from './shared/forms';
import { useLanguage } from './shared/i18n';
import { ChoiceTiles, KeyFacts } from './shared/ui';
import { inventoryRequest as api } from './inventory-client';
import { money } from './PortalCommon';
import { Summary } from './sales-day';
import { approvalBrief, claimBrief, type ClaimOutcome } from './admin-day-rules';
import { approvalFacts } from './approval-text';
import { displayText } from './shared/display-text';
import { factoryClock } from './shared/clock';
import { isolate } from './shared/bidi';
import './inspect-delivery.css';
import './admin-day.css';

// The factory admin's day (22 Dec): each approval request and each claim on one screen, with what the decision means
// above the one button that makes it, and a plain line once it is made. The server still asks for the PIN on every
// decision (PinConfirmHost), still refuses the admin's own work (maker-checker) and still decides each record once.

const DECIDED = 'This request was already decided. Reload.';
const CLAIM_DECIDED = 'This claim was already decided.';
const Busy = ({ busy, icon }: { busy: boolean; icon: ReactNode }) => busy ? <LoaderCircle className="live-spinning" size={20} aria-hidden="true" /> : <>{icon}</>;
function Problem({ cause }: { cause: unknown }) {
  const { language } = useLanguage();
  return <p className="live-error" role="alert"><TriangleAlert size={20} aria-hidden="true" />{errorMessage(cause, language)}</p>;
}
const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

type ApprovalRow = { id: string; type: string; amount: number; threshold: number | null; unit: string; currency?: string | null; requested_by: string; created_at: number; decided_by?: string | null; decided_at?: number | null; status: string };

/** Pressed again after a lost answer, or decided by another admin meanwhile: say how it was decided, and by whom. */
async function howDecided(id: string, names: Record<string, string>, language: 'en' | 'ur') {
  for (const status of ['approved', 'rejected'] as const) {
    const rows = (await api<{ approvals: ApprovalRow[] }>(`/erp/approvals?status=${status}`)).approvals || [];
    const row = rows.find(item => item.id === id);
    if (!row) continue;
    const who = (row.decided_by && names[row.decided_by]) || '';
    const at = row.decided_at ? factoryClock(row.decided_at, language) : '';
    if (language === 'ur') return `اس کا فیصلہ پہلے ہو چکا تھا: ${status === 'approved' ? 'منظور' : 'مسترد'}${who ? `، ${isolate(who)} نے` : ''}${at ? ` ${isolate(at)} پر` : ''}۔ دوبارہ کچھ نہیں کیا گیا۔`;
    return `This was already ${status}${who ? ` by ${who}` : ''}${at ? ` at ${at}` : ''}. Nothing was done twice.`;
  }
  return language === 'ur' ? 'اس کا فیصلہ پہلے ہو چکا تھا۔ دوبارہ کچھ نہیں کیا گیا۔' : 'This was already decided. Nothing was done twice.';
}

/** One approval request: what it is, what approving or rejecting does, and the decision. Rejecting asks for a reason
 * (tappable reasons, or typed) and shows what rejecting does before its own button. */
export function ApprovalCard({ row, object, objectError, requester, names, currency, onDone, target, cardRef }: {
  row: ApprovalRow; object: unknown; objectError: string; requester: string; names: Record<string, string>; currency: string;
  onDone: (line: string) => void; target: boolean; cardRef?: React.Ref<HTMLElement>;
}) {
  const { t, language } = useLanguage();
  const keep = `admin.approval:${row.id}`;
  const forget = useForgetKept();
  const [reason, setReason] = useKeptDraft(`${keep}/reason`, ''), [rejecting, setRejecting] = useKeptDraft(`${keep}/showReject`, false);
  const [busy, setBusy] = useState(''), [problem, setProblem] = useState<{ cause: unknown } | null>(null);
  const brief = object ? approvalBrief(row, object, currency, language) : null;
  const facts = object && typeof object === 'object' ? [...approvalFacts((object as { evidence?: unknown }).evidence, t, currency), ...approvalFacts((object as { proposed?: unknown }).proposed, t, currency)] : [];
  async function decide(decision: 'approve' | 'reject') {
    if (busy) return;
    if (decision === 'reject' && reason.trim().length < 5) { setProblem({ cause: new Error(t('Choose a reason, or write one of at least 5 letters.', 'کوئی وجہ چنیں، یا کم از کم 5 حروف کی وجہ لکھیں۔')) }); return; }
    setBusy(decision); setProblem(null);
    try {
      await api('/erp/approvals/decide', { id: row.id, decision, ...(decision === 'reject' ? { reason: reason.trim() } : {}) });
      forget(keep);
      onDone(brief ? brief[decision === 'approve' ? 'approved' : 'rejected'] : decision === 'approve' ? t('Approved.', 'منظور۔') : t('Rejected.', 'مسترد۔'));
    } catch (cause) {
      if (messageOf(cause) === DECIDED) { forget(keep); onDone(await howDecided(row.id, names, language).catch(() => t('This was already decided.', 'اس کا فیصلہ پہلے ہو چکا تھا۔'))); }
      else setProblem({ cause });
    } finally { setBusy(''); }
  }
  const when = factoryClock(row.created_at, language);
  return <article className={`yf-approval-card ad-card${target ? ' is-target' : ''}`} ref={cardRef} tabIndex={target ? -1 : undefined} aria-labelledby={`ad-head-${row.id}`}>
    <div className="yf-request-head"><span className="yf-icon-chip" aria-hidden="true"><ClipboardCheck /></span>
      <div className="yf-request-copy"><h3 className="ad-headline" id={`ad-head-${row.id}`}>{brief?.headline ?? t('Approval request', 'منظوری کی درخواست')}</h3>
      <p className="yf-request-meta">{requester ? t(`${requester} asks, ${when}`, `${isolate(requester)} کی درخواست، ${isolate(when)}`) : when}</p></div></div>
    {objectError ? <p className="live-error" role="alert">{objectError}</p> : !brief ? <p className="live-muted">{t('Loading the details…', 'تفصیل لوڈ ہو رہی ہے…')}</p> : <>
      {!rejecting && <Summary title={t('If you approve', 'اگر آپ منظور کریں')} rows={brief.rows} note={brief.ifApproved} />}
      {rejecting && <div className="ad-reject">
        <div className="sd-chips" role="group" aria-label={t('Why reject it?', 'کیوں مسترد کریں؟')}>
          <span className="id-label">{t('Why reject it?', 'کیوں مسترد کریں؟')}</span>
          <div className="id-chips">{brief.reasons.map(text => <button key={text} type="button" className="id-chip" aria-pressed={reason === text} onClick={() => setReason(text)}>{text}</button>)}</div>
        </div>
        <div className="live-field"><label htmlFor={`ad-reason-${row.id}`}>{t('Reason for rejection', 'مسترد کرنے کی وجہ')}</label>
          <textarea id={`ad-reason-${row.id}`} dir="auto" rows={2} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></div>
        <Summary title={t('You are rejecting', 'آپ مسترد کر رہے ہیں')} rows={[[t('Reason', 'وجہ'), reason.trim() || t('Not chosen yet', 'ابھی نہیں چنی')]]} note={brief.ifRejected} />
      </div>}
      {facts.length > 0 && <details className="id-more ad-facts"><summary>{t('All the details', 'تمام تفصیل')}</summary><KeyFacts items={facts} /></details>}
    </>}
    {problem && <Problem cause={problem.cause} />}
    {!objectError && <div className="id-actions ad-actions">{rejecting ? <>
      <button type="button" className="button primary id-send" disabled={!!busy} onClick={() => void decide('reject')}><Busy busy={busy === 'reject'} icon={<Ban size={20} aria-hidden="true" />} />{t('Reject request', 'درخواست مسترد کریں')}</button>
      <button type="button" className="button id-again" disabled={!!busy} onClick={() => { setRejecting(false); setProblem(null); }}>{t('Back, keep it waiting', 'واپس، منتظر رہنے دیں')}</button>
    </> : <>
      <button type="button" className="button primary id-send" disabled={!!busy || !brief} onClick={() => void decide('approve')}><Busy busy={busy === 'approve'} icon={<Check size={20} aria-hidden="true" />} />{t('Approve', 'منظور کریں')}</button>
      <button type="button" className="button id-again" disabled={!!busy || !brief} onClick={() => { setRejecting(true); setProblem(null); }}><X size={20} aria-hidden="true" />{t('Reject', 'مسترد کریں')}</button>
    </>}</div>}
  </article>;
}

export type Claim = { id: string; supplier_name: string; product_name: string; lot_reference: string; order_reference?: string; rejected_milli: number; unit?: string; po_rate_minor: number; calculated_minor: number; adjusted_minor: number | null; outcome: string | null; status: string; created_at: number; decided_at?: number | null };

/** Settle an open claim on one screen: money back (the worked-out amount, which can be changed with a reason), the
 * goods sent back, or a replacement. The summary says what happens before the one Settle button; the PIN comes next. */
export function ClaimCard({ claim, currency, onDone }: { claim: Claim; currency: string; onDone: (line: string) => void }) {
  const { t, language } = useLanguage();
  const keep = `admin.claim:${claim.id}`;
  const forget = useForgetKept();
  const [outcome, setOutcome] = useKeptDraft<ClaimOutcome>(`${keep}/outcome`, 'claim');
  const [amount, setAmount] = useKeptDraft(`${keep}/amount`, ''), [reason, setReason] = useKeptDraft(`${keep}/reason`, '');
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ cause: unknown } | null>(null);
  const typed = amount.trim().replace(/,/g, '');
  const adjusted = typed && /^\d+(\.\d{1,2})?$/.test(typed) ? Math.round(Number(typed) * 100) : null;
  // A changed amount is sent only when it differs from the worked-out one (the server takes a reason only with a change).
  const changed = outcome === 'claim' && adjusted !== null && adjusted !== claim.calculated_minor;
  const claimed = changed ? adjusted! : claim.calculated_minor;
  const brief = claimBrief(claim, outcome, claimed, currency, language);
  const rate = money(claim.po_rate_minor, currency);
  async function settle() {
    if (busy) return;
    if (outcome === 'claim' && typed && adjusted === null) { setProblem({ cause: new Error(t('Type the amount in rupees, like 60000 or 60000.50.', 'رقم روپوں میں لکھیں، جیسے 60000 یا 60000.50۔')) }); return; }
    if (changed && reason.trim().length < 5) { setProblem({ cause: new Error(t('Say why the amount changed (at least 5 letters).', 'رقم کیوں بدلی، بتائیں (کم از کم 5 حروف)۔')) }); return; }
    setBusy(true); setProblem(null);
    try {
      await api('/erp/qc/claims/decide', { id: claim.id, outcome, ...(changed ? { adjustedMinor: adjusted, reason: reason.trim() } : {}) });
      forget(keep); onDone(brief.done);
    } catch (cause) {
      if (messageOf(cause) === CLAIM_DECIDED) { forget(keep); onDone(t('This claim was already settled. Nothing was done twice.', 'یہ دعویٰ پہلے ہی طے ہو چکا تھا۔ دوبارہ کچھ نہیں کیا گیا۔')); }
      else setProblem({ cause });
    } finally { setBusy(false); }
  }
  const goods = `${Number(claim.rejected_milli / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 })} ${claim.unit || 'kg'}`;
  const v = (text: string) => (language === 'ur' ? isolate(text.replace(/-/g, '\u2011')) : text);
  return <article className="yf-approval-card ad-card" aria-labelledby={`ad-claim-${claim.id}`}>
    <div className="yf-request-head"><span className="yf-icon-chip" aria-hidden="true"><PackageX /></span>
      <div className="yf-request-copy"><h3 className="ad-headline" id={`ad-claim-${claim.id}`}>{t(`${goods} of ${claim.product_name} rejected from ${claim.supplier_name}`, `${v(claim.supplier_name)} کا ${v(goods)} ${v(claim.product_name)} مسترد`)}</h3>
      <p className="yf-request-meta">{keepCodes(t(`Batch ${claim.lot_reference}${claim.order_reference ? `, order ${claim.order_reference}` : ''}`, `بیچ ${v(claim.lot_reference)}${claim.order_reference ? `، آرڈر ${v(claim.order_reference)}` : ''}`))}</p></div></div>
    <div className="id-outcome"><ChoiceTiles name={`ad-outcome-${claim.id}`} label={t('How is it settled?', 'یہ کیسے طے ہو؟')} value={outcome} onChange={value => setOutcome(value as ClaimOutcome)} options={[
      { value: 'claim', title: t(`Money back: ${money(claim.calculated_minor, currency)}`, `رقم واپس: ${v(money(claim.calculated_minor, currency))}`), hint: t(`${goods} at the order’s ${rate} a ${claim.unit || 'kg'}`, `${v(goods)}، آرڈر کے ریٹ ${v(rate)} پر`), icon: <Banknote aria-hidden="true" /> },
      { value: 'return', title: t('Send the goods back', 'مال واپس بھیجیں'), hint: t(`${goods} goes back to the supplier`, `${v(goods)} سپلائر کو واپس`), icon: <PackageX aria-hidden="true" /> },
      { value: 'replacement', title: t('Ask for a replacement', 'بدلے میں نیا مال منگوائیں'), hint: t(`The supplier sends ${goods} again`, `سپلائر دوبارہ ${v(goods)} بھیجے`), icon: <RefreshCw aria-hidden="true" /> },
    ]} /></div>
    {outcome === 'claim' && <details className="id-more" open={!!amount || undefined}><summary>{t('Claim a different amount', 'کوئی اور رقم کا دعویٰ')}<ChevronDown size={18} aria-hidden="true" className="ad-fold" /></summary>
      <div className="id-fields">
        <div className="live-field id-count"><label htmlFor={`ad-amount-${claim.id}`}>{t(`Amount, ${currency}`, `رقم، ${currency}`)}</label>
          <input id={`ad-amount-${claim.id}`} value={amount} onChange={event => setAmount(event.target.value)} inputMode="decimal" dir="ltr" autoComplete="off" placeholder={(claim.calculated_minor / 100).toFixed(2)} /></div>
        <div className="live-field"><label htmlFor={`ad-why-${claim.id}`}>{t('Why the amount changed', 'رقم کیوں بدلی')}</label>
          <textarea id={`ad-why-${claim.id}`} dir="auto" rows={2} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} placeholder={t('Supplier credited part in advance', 'سپلائر نے کچھ رقم پہلے ہی واپس کر دی')} /></div>
      </div>
    </details>}
    <Summary title={t('You are settling', 'آپ طے کر رہے ہیں')} rows={[
      [t('Outcome', 'نتیجہ'), outcome === 'claim' ? money(claimed, currency) : outcome === 'return' ? t('Return', 'واپسی') : t('Replacement', 'تبدیلی'), brief.what, changed ? 'bad' : undefined],
      [t('Batch', 'بیچ'), claim.lot_reference, v(claim.supplier_name)],
    ]} note={brief.note} />
    {problem && <Problem cause={problem.cause} />}
    <div className="id-actions"><button type="button" className="button primary id-send" disabled={busy} onClick={() => void settle()}><Busy busy={busy} icon={<Check size={20} aria-hidden="true" />} />{t('Settle claim', 'دعویٰ طے کریں')}</button></div>
  </article>;
}

/** A decided, waiting or refused claim: one line, no buttons. */
export function ClaimLine({ claim, currency }: { claim: Claim; currency: string }) {
  const { t, language } = useLanguage();
  const amount = money(claim.adjusted_minor ?? claim.calculated_minor, currency);
  const v = (text: string) => (language === 'ur' ? isolate(text.replace(/-/g, '\u2011')) : text);
  const status = claim.status === 'pending_approval' ? t('Waiting for approval under Approvals', 'منظوریوں میں منظوری کی منتظر')
    : claim.status === 'rejected' ? t('Not claimed (rejected under Approvals)', 'دعویٰ نہیں کیا گیا (منظوریوں میں مسترد)')
    : claim.outcome === 'claim' ? t(`Money back: ${amount}`, `رقم واپس: ${v(amount)}`) : claim.outcome === 'return' ? t('Goods sent back', 'مال واپس') : claim.outcome === 'replacement' ? t('Replacement asked for', 'نیا مال منگوایا') : displayText(claim.status);
  return <li className="ad-claim-line"><strong>{claim.supplier_name}</strong><span>{t(`Batch ${claim.lot_reference}`, `بیچ ${v(claim.lot_reference)}`)}</span><small>{status}</small></li>;
}
