import { useEffect, useState } from 'react';
import { useKeptDraft } from './shared/kept-draft';
import { LoadingCards } from './shared/ui';
import { Check, ChevronDown, CircleAlert, CircleDot, RefreshCw, Ship } from 'lucide-react';
import { InventoryError, type Member } from './inventory-client';
import { portal } from './PortalCommon';
import { errorMessage, Field } from './shared/forms';
import { Correction } from './CorrectionForm';
import { useLanguage } from './shared/i18n';
import { factoryTime } from './erp-client';
import { trackingView, type Shipment, type TrackingStage, type TrackingStatus } from './tracking';
import { TrackingSettings } from './TrackingSettings';
import './shipment-tracking.css';

interface ShipmentsResponse { shipments: Shipment[]; tracking: TrackingStatus }
interface TrackResponse { shipment?: Shipment; error?: string; stageChanged?: { from: TrackingStage; to: TrackingStage } }

const STAGE: Record<TrackingStage, { en: string; ur: string }> = {
  not_checked: { en: 'Not checked yet', ur: 'ابھی چیک نہیں کیا گیا' },
  booked: { en: 'Packed', ur: 'تیار' },
  departed: { en: 'On the way', ur: 'راستے میں' },
  in_transit: { en: 'On the way', ur: 'راستے میں' },
  arrived: { en: 'Arrived', ur: 'پہنچ گیا' },
  delivered: { en: 'Delivered', ur: 'پہنچایا گیا' },
  error: { en: 'Could not check', ur: 'چیک نہیں ہو سکا' },
};
const STEPS: [TrackingStage, string, string][] = [['booked', 'Booked', 'بک ہوا'], ['departed', 'Departed', 'روانہ'], ['in_transit', 'In transit', 'راستے میں'], ['arrived', 'Arrived', 'پہنچ گیا'], ['delivered', 'Delivered', 'ڈیلیور']];
const FILTERS: { id: string; en: string; ur: string; match: (stage: TrackingStage) => boolean }[] = [
  { id: 'all', en: 'All', ur: 'سب', match: () => true },
  { id: 'route', en: 'On route', ur: 'راستے میں', match: stage => stage === 'departed' || stage === 'in_transit' },
  { id: 'arrived', en: 'Arrived', ur: 'پہنچ گئے', match: stage => stage === 'arrived' },
  { id: 'delivered', en: 'Delivered', ur: 'ڈیلیور ہوئے', match: stage => stage === 'delivered' },
];

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function useShipments() {
  const [data, setData] = useState<ShipmentsResponse | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    portal<ShipmentsResponse>('/shipments')
      .then(result => { if (alive) setData(result); })
      .catch(failure => {
        if (!alive) return;
        if (failure instanceof InventoryError && failure.status === 403) setForbidden(true);
        else setError(errorMessage(failure));
      });
    return () => { alive = false; };
  }, [attempt]);
  const retry = () => { setError(''); setAttempt(n => n + 1); };
  return { data, setData, forbidden, error, retry };
}

function StagePill({ stage }: { stage: TrackingStage }) {
  const { t } = useLanguage(); const s = STAGE[stage];
  const Icon = stage === 'error' ? CircleAlert : stage === 'delivered' ? Check : CircleDot;
  return <span className={`trk-pill trk-stage trk-stage-${stage}`}><Icon size={18} aria-hidden="true" />{t(s.en, s.ur)}</span>;
}

/** The lane is the full route width, so translateX(100%) moves the ship along the whole line. */
function Route({ stage, progress, origin, destination }: { stage: TrackingStage; progress: number; origin: string | null; destination: string | null }) {
  const { t } = useLanguage();
  const current = STEPS.findIndex(([id]) => id === stage);
  // Starts at the origin; the CSS transition carries it to `progress` once the first frame is painted.
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (prefersReducedMotion()) { setShown(progress); return; }
    let inner = 0;
    const outer = requestAnimationFrame(() => { inner = requestAnimationFrame(() => setShown(progress)); });
    return () => { cancelAnimationFrame(outer); cancelAnimationFrame(inner); };
  }, [progress]);
  return <div className="trk-route">
    <div className="trk-ends"><span>{origin || t('Origin not given', 'روانگی کی جگہ درج نہیں')}</span><span>{destination || t('Destination not given', 'منزل درج نہیں')}</span></div>
    <div className={`trk-track${stage === 'in_transit' ? ' is-moving' : ''}`} role="img" aria-label={t(`${STAGE[stage].en}, ${Math.round(progress * 100)}% of the route`, `${STAGE[stage].ur}، راستے کا ${Math.round(progress * 100)}%`)}>
      <span className="trk-dot is-origin" aria-hidden="true" /><span className="trk-line" aria-hidden="true" /><span className="trk-dot is-dest" aria-hidden="true" />
      <div className="trk-lane" style={{ transform: `translateX(${shown * 100}%)` }}><Ship className="trk-ship" size={22} aria-hidden="true" /></div>
    </div>
    <ol className="trk-steps">{STEPS.map(([id, en, ur], i) => <li key={id} className={current >= 0 && i <= current ? 'is-done' : ''}>{t(en, ur)}</li>)}</ol>
  </div>;
}

/** A typed bill of lading can be fixed by purchase managers and admins, but only before tracking has any events. */
function BillCorrection({ member, shipment, onSaved }: { member: Member; shipment: Shipment; onSaved: () => void }) {
  const { t } = useLanguage(); const [bl, setBl] = useKeptDraft(`shipment.bill:${shipment.id}/bl`, shipment.bill_of_lading);
  return <Correction member={member} keepAs={`shipment.bill:${shipment.id}`} label={t('Correct bill of lading', 'بل آف لیڈنگ درست کریں')} title={t('Correct bill of lading', 'بل آف لیڈنگ درست کریں')} effect={t('The number changes on this shipment and its order. The old number stays in the audit log.', 'اس شپمنٹ اور اس کے آرڈر پر نیا نمبر لگے گا۔ پرانا نمبر آڈٹ لاگ میں رہے گا۔')} submit={t('Save bill of lading', 'بل آف لیڈنگ محفوظ کریں')} owners={['purchase_manager']} path="/erp/shipments/correct" payload={() => ({ shipmentId: shipment.id, billOfLading: bl })} onSaved={async () => onSaved()}>
    <Field>{t('Bill of lading', 'بل آف لیڈنگ')}<input dir="ltr" value={bl} onChange={e => setBl(e.target.value)} minLength={3} maxLength={100} required /></Field>
  </Correction>;
}
function ShipmentCard({ shipment, error, busy, moved, onCheck, member, onChanged, target = false }: { shipment: Shipment; error: string; busy: boolean; moved: TrackingStage | null; onCheck: () => void; member?: Member; onChanged: () => void; target?: boolean }) {
  const { t, fromServer } = useLanguage(); const [open, setOpen] = useState(false);
  const view = trackingView(shipment);
  const note = error || shipment.last_error || '';
  // Provider returned nothing for this bill of lading: the stage stays unknown (see trackingView).
  return <article id={`trk-${shipment.id}`} tabIndex={target ? -1 : undefined} aria-current={target ? 'true' : undefined} className={`trk-card${moved ? ' is-flash' : ''}${target ? ' is-target' : ''}`}>
    <header className="trk-head">
      <div><code className="trk-bl">{shipment.bill_of_lading}</code><p className="trk-muted">{[shipment.reference ?? t('Unknown order', 'نامعلوم آرڈر'), shipment.supplier_name ?? t('Unknown supplier', 'نامعلوم سپلائر')].join(', ')}</p></div>
      <StagePill stage={view.stage} />
    </header>
    {moved && <p className="trk-moved" role="status">{t(`Moved to ${STAGE[moved].en}`, `${STAGE[moved].ur} میں منتقل`)}</p>}
    <Route stage={view.stage} progress={view.progress} origin={view.origin} destination={view.destination} />
    <ul className="trk-chips">
      {view.eta !== null && <li className="trk-chip">{t('ETA', 'متوقع')}: {factoryTime(view.eta)}</li>}
      {view.vessel && <li className="trk-chip">{t('Vessel', 'جہاز')}: {view.vessel}</li>}
      {view.containers.map(c => <li className="trk-chip trk-mono" key={c}>{c}</li>)}
    </ul>
    <p className="trk-updated">{view.lastEvent?.at ? t('Last update', 'آخری اطلاع') + ': ' + factoryTime(view.lastEvent.at) : shipment.last_checked_at ? t('Last checked', 'آخری بار چیک کیا گیا') + ': ' + factoryTime(shipment.last_checked_at) : t('No update time yet', 'اطلاع کا وقت موجود نہیں')}</p>
    {note && <p className="trk-error" role="alert">{t('Tracking check failed.', 'ٹریکنگ چیک ناکام رہی۔')} {fromServer(note)}</p>}
    {!error && shipment.last_error && <p className="trk-muted">{t('Last check failed. Showing the last known status.', 'آخری چیک ناکام رہا۔ آخری معلوم حیثیت دکھائی جا رہی ہے۔')}</p>}
    <div className="trk-actions">
      <button type="button" className="trk-btn" disabled={busy} onClick={onCheck}><RefreshCw size={16} aria-hidden="true" className={busy ? 'trk-spin' : undefined} />{t('Check tracking', 'ٹریکنگ چیک کریں')}</button>
      {member && (member.role === 'purchase_manager' || member.admin) && view.events.length === 0 && <BillCorrection member={member} shipment={shipment} onSaved={onChanged} />}
      {view.events.length > 0 && <button type="button" className="trk-btn is-ghost" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown size={16} aria-hidden="true" className={open ? 'is-open' : undefined} />{open ? t('Hide timeline', 'ٹائم لائن چھپائیں') : t('Show timeline', 'ٹائم لائن دکھائیں')} ({view.events.length})</button>}
    </div>
    {open && <ol className="trk-events" aria-label={t('Tracking timeline', 'ٹریکنگ کی ٹائم لائن')}>{view.events.map((e, i) => <li key={i} className={i === 0 ? 'is-latest' : undefined}><span className="trk-event-dot" aria-hidden="true" /><div><strong>{e.title || e.code || t('Update', 'اپ ڈیٹ')}</strong><span className="trk-muted">{[e.location, e.at ? factoryTime(e.at) : t('Time not given', 'وقت درج نہیں')].filter(Boolean).join(', ')}</span></div></li>)}</ol>}
  </article>;
}

/** `member` comes from LiveApp (`workspace.member`); without it the page is read-only for settings. */
/** `focusId` (from #/procurement/tracking/<shipment id>) scrolls to and marks that shipment; `onMissing` runs when it is not in the list. */
export function ShipmentTracking({ member, focusId = '', onMissing }: { member?: Member; focusId?: string; onMissing?: () => void } = {}) {
  const { language, t, fromServer } = useLanguage();
  const { data, setData, forbidden, error: loadError, retry } = useShipments();
  const [filter, setFilter] = useState('all'), [busy, setBusy] = useState(''), [errors, setErrors] = useState<Record<string, string>>({});
  const [moved, setMoved] = useState<{ id: string; stage: TrackingStage } | null>(null);
  useEffect(() => {
    if (!moved) return;
    const timer = setTimeout(() => setMoved(null), 3200);
    return () => clearTimeout(timer);
  }, [moved]);
  const [target, setTarget] = useState(''), loaded = data !== null;
  useEffect(() => {
    if (!focusId || !data) return;
    if (!data.shipments.some(s => s.id === focusId)) { setTarget(''); onMissing?.(); return; }
    setFilter('all'); setTarget(focusId);
    const frame = requestAnimationFrame(() => { const card = document.getElementById(`trk-${focusId}`); card?.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' }); card?.focus({ preventScroll: true }); });
    return () => cancelAnimationFrame(frame);
  // Only on a new link or the first load; later tracking checks update `data` and must not jump the page.
  }, [focusId, loaded]);
  if (forbidden) return null;

  const check = async (id: string) => {
    setBusy(id); setErrors(prev => ({ ...prev, [id]: '' }));
    try {
      const result = await portal<TrackResponse>('/shipments/track', { id });
      if (result.shipment) setData(prev => prev && { ...prev, shipments: prev.shipments.map(s => s.id === id ? result.shipment! : s) });
      if (result.stageChanged && Object.hasOwn(STAGE, result.stageChanged.to)) setMoved({ id, stage: result.stageChanged.to });
      if (result.error) setErrors(prev => ({ ...prev, [id]: result.error! }));
    } catch (failure) {
      setErrors(prev => ({ ...prev, [id]: errorMessage(failure, language) }));
    } finally { setBusy(''); }
  };

  const active = FILTERS.find(f => f.id === filter) ?? FILTERS[0];
  const shown = (data?.shipments ?? []).filter(s => active.match(trackingView(s).stage));
  return <section className="trk-wrap" aria-label={t('Shipment tracking', 'شپمنٹ ٹریکنگ')}>
    <div className="yf-head"><div><h2>{t('Shipment tracking', 'شپمنٹ ٹریکنگ')}</h2><p>{t('Where each bill of lading is on its route, from the carrier’s latest update.', 'کیریئر کی تازہ ترین اطلاع کے مطابق ہر بل آف لیڈنگ کی راستے میں موجودہ حالت۔')}{data?.tracking.enabled && <span className="trk-auto">, {t(`Updates every ${data.tracking.refreshHours} hours`,`ہر ${data.tracking.refreshHours} گھنٹے میں خودکار تازہ کاری`)}</span>}</p></div></div>
    <TrackingSettings isAdmin={member?.admin === true} onStatus={status => setData(prev => prev && { ...prev, tracking: status })} />
    {data && !data.tracking.configured && <p className="trk-banner" role="status">{t('Tracking is off. Ask an admin to add the tracking key.', 'ٹریکنگ بند ہے۔ ایڈمن سے ٹریکنگ کی چابی درج کرنے کو کہیں۔')}</p>}
    {loadError && <p className="live-error" role="alert">{t('Shipments could not load.', 'شپمنٹس لوڈ نہیں ہو سکیں۔')} {fromServer(loadError)} <button type="button" className="trk-btn" onClick={retry}><RefreshCw size={16} aria-hidden="true" />{t('Retry', 'دوبارہ کوشش کریں')}</button></p>}
    {!data && !loadError && <LoadingCards label={t('Loading shipments…', 'شپمنٹس لوڈ ہو رہی ہیں…')} />}
    {data && data.shipments.length > 0 && <div className="trk-filters live-segments" role="group" aria-label={t('Filter shipments', 'شپمنٹس فلٹر کریں')}>
      {FILTERS.map(f => <button type="button" key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{t(f.en, f.ur)}</button>)}
    </div>}
    {data && !data.shipments.length && <div className="trk-empty"><Ship size={32} aria-hidden="true" /><h3>{t('No shipments yet', 'ابھی کوئی شپمنٹ نہیں')}</h3></div>}
    {data && data.shipments.length > 0 && !shown.length && <p className="live-muted">{t('Nothing in this view yet.', 'اس فلٹر میں ابھی کچھ نہیں۔')}</p>}
    <div className="trk-list">{shown.map(s => <ShipmentCard key={s.id} shipment={s} error={errors[s.id] || ''} busy={busy === s.id} moved={moved?.id === s.id ? moved.stage : null} onCheck={() => void check(s.id)} member={member} onChanged={retry} target={target === s.id} />)}</div>
  </section>;
}


