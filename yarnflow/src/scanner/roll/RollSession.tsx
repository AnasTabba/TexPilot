import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Camera, Check, FileText, Minus, Pencil, Plus, ScanLine, Upload, WifiOff, X } from 'lucide-react';
import { analyzeMaterial, normalizeEndpoint, noFabricFound, ScanError, validateImage } from '../scanner-client';
import FaultView from '../FaultView';
import DefectCard, { cropStyle, suggest } from './DefectCard';
import RollMap from './RollMap';
import { ScoreCard, SamplePill, SubHeader } from './roll-parts';
import { boxLengthCm } from './roll-score';
import { newId, thumbnail, type Defect, type Roll, type Stop } from './roll-store';
import { fmtM, summarize, TYPE_EN, TYPE_UR } from './roll-summary';
import { SAMPLE_MODEL, SAMPLE_SHOTS } from './sample-roll';

type T = (en: string, ur?: string) => string;

function scannerEndpoint() {
  try { return localStorage.getItem('yf-scanner-endpoint') || import.meta.env.VITE_SCANNER_API_URL || location.origin; }
  catch { return import.meta.env.VITE_SCANNER_API_URL || location.origin; }
}

/** The next photo's metre: the last one plus a step. The inspector changes it to match the machine's counter. */
const STEP_M = 10;
function nextMetre(roll: Roll): number {
  const ms = roll.stops.map(s => s.metre).sort((a, b) => a - b);
  if (!ms.length) return Math.min(roll.lengthM, roll.sample ? SAMPLE_SHOTS[0].metre : 0);
  if (roll.sample) return SAMPLE_SHOTS[Math.min(roll.stops.length, SAMPLE_SHOTS.length - 1)].metre;
  return Math.min(roll.lengthM, Math.round((ms[ms.length - 1] + STEP_M) * 10) / 10);
}

export default function RollSession({ t, roll, save, go, onSample }: {
  t: T;
  roll: Roll;
  save: (next: Roll) => void;
  go: (hash: string) => void;
  onSample: () => void;
}) {
  const s = useMemo(() => summarize(roll), [roll]);
  const [metre, setMetre] = useState(() => String(nextMetre(roll)));
  const [scanning, setScanning] = useState<string | null>(null);
  const [error, setError] = useState<{ text: string; offline: boolean } | null>(null);
  const [note, setNote] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [inspected, setInspected] = useState(String(roll.lengthM));
  const request = useRef<AbortController | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const latest = useRef<HTMLElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => { setMetre(String(nextMetre(roll))); }, [roll.stops.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const metreNumber = Number(metre);
  const metreOk = metre.trim() !== '' && Number.isFinite(metreNumber) && metreNumber >= 0 && metreNumber <= roll.lengthM;
  const sampleLeft = roll.sample ? SAMPLE_SHOTS.length - roll.stops.length : 0;
  const open = roll.status === 'open';

  function addStop(stop: Stop) {
    const defects: Defect[] = stop.regions.map((r, i) => {
      const sizeCm = Math.round(boxLengthCm(r.box, roll.fieldCm, stop.ratio) * 10) / 10;
      return { id: newId(), stopId: stop.id, region: i, metre: stop.metre, type: null, points: null, suggested: suggest(sizeCm, null), sizeCm, source: 'ai', status: 'open' };
    });
    save({ ...roll, stops: [...roll.stops, stop], defects: [...roll.defects, ...defects], updatedAt: Date.now() });
    requestAnimationFrame(() => latest.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  async function scanFile(file: File) {
    if (!metreOk || scanning) return;
    setError(null); setNote('');
    try { validateImage(file); } catch { setError({ text: t('Use a JPEG, PNG or WebP photo under 10 MB.', '10 ایم بی سے چھوٹی JPEG، PNG یا WebP تصویر استعمال کریں۔'), offline: false }); return; }
    const preview = URL.createObjectURL(file);
    setScanning(preview);
    const controller = new AbortController();
    request.current = controller;
    try {
      const thumb = await thumbnail(file);
      const secure = location.protocol === 'https:';
      let endpoint = normalizeEndpoint(scannerEndpoint(), secure);
      let result;
      try {
        result = await analyzeMaterial(endpoint, file, null, '', controller.signal, true);
      } catch (e) {
        // A saved address goes stale when the host changes wifi; this page's own server is the usual model host.
        if (e instanceof ScanError && e.code === 'unreachable' && endpoint !== location.origin) {
          endpoint = location.origin;
          result = await analyzeMaterial(endpoint, file, null, '', controller.signal, true);
        } else throw e;
      }
      if (controller.signal.aborted) return;
      const fault = result.fault && !result.fault.skipped_reason ? result.fault : null;
      if (noFabricFound(result)) setNote(t('No fabric found in that photo. Add defects by hand if you see any.', 'اس تصویر میں کپڑا نہیں ملا۔ کوئی خرابی دیکھیں تو ہاتھ سے شامل کریں۔'));
      else if (!fault) setNote(t('The fault check did not run on this photo. Add defects by hand if you see any.', 'اس تصویر پر خرابی کی جانچ نہیں ہوئی۔ کوئی خرابی دیکھیں تو ہاتھ سے شامل کریں۔'));
      const regions = [...(fault?.regions ?? [])].sort((a, b) => b.score - a.score);
      addStop({ id: newId(), metre: metreNumber, photo: thumb.url, ratio: thumb.ratio, regions, scanId: result.scan_id, at: Date.now(), modelVersion: fault?.model_version ?? result.model_version });
    } catch (e) {
      if (controller.signal.aborted) return;
      const code = e instanceof ScanError ? e.code : 'server';
      const offline = ['unreachable', 'offline', 'timeout', 'server', 'stub', 'response', 'insecure', 'endpoint'].includes(code);
      setError({
        text: offline
          ? t('The scanner could not be reached. Add defects by hand, or try the sample roll.', 'اسکینر سے رابطہ نہیں ہو سکا۔ خرابیاں ہاتھ سے شامل کریں یا نمونے کا رول آزمائیں۔')
          : code === 'too-large' ? t('This photo is larger than 10 MB.', 'یہ تصویر 10 ایم بی سے بڑی ہے۔')
          : t('This photo could not be checked. Try another photo.', 'یہ تصویر جانچی نہیں جا سکی۔ دوسری تصویر آزمائیں۔'),
        offline,
      });
    } finally {
      URL.revokeObjectURL(preview);
      if (request.current === controller) { request.current = null; setScanning(null); }
    }
  }

  async function scanSample() {
    if (!roll.sample || sampleLeft <= 0 || scanning || !metreOk) return;
    const shot = SAMPLE_SHOTS[roll.stops.length];
    setError(null); setNote('');
    setScanning(shot.photo);
    const controller = new AbortController();
    request.current = controller;
    try {
      const [thumb] = await Promise.all([thumbnail(shot.photo), new Promise(r => setTimeout(r, 1600))]);
      if (controller.signal.aborted) return;
      addStop({ id: newId(), metre: metreNumber, photo: thumb.url, ratio: thumb.ratio, regions: shot.regions, scanId: `sample-${roll.stops.length + 1}`, at: Date.now(), modelVersion: SAMPLE_MODEL });
    } finally {
      if (request.current === controller) { request.current = null; setScanning(null); }
    }
  }

  function updateDefect(next: Defect) {
    save({ ...roll, defects: roll.defects.map(d => d.id === next.id ? next : d), updatedAt: Date.now() });
  }
  function addByHand() {
    const d: Defect = { id: newId(), metre: metreOk ? metreNumber : 0, type: null, points: null, suggested: 1, source: 'hand', status: 'open' };
    save({ ...roll, defects: [...roll.defects, d], updatedAt: Date.now() });
    requestAnimationFrame(() => document.getElementById(`df-${d.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }
  function finish() {
    const m = Number(inspected);
    if (!(m > 0 && m <= roll.lengthM)) return;
    save({ ...roll, status: 'done', inspectedM: m, finishedAt: Date.now(), updatedAt: Date.now() });
    go(`#rolls/${roll.id}/report`);
  }
  function step(by: number) {
    const v = Math.min(roll.lengthM, Math.max(0, (Number.isFinite(metreNumber) ? metreNumber : 0) + by));
    setMetre(String(Math.round(v * 10) / 10));
  }

  const activeDefect = s.confirmed.find(d => d.id === active) ?? null;
  const activeStop = activeDefect?.stopId ? roll.stops.find(x => x.id === activeDefect.stopId) : undefined;
  const stopsNewest = [...roll.stops].reverse();
  const hand = roll.defects.filter(d => d.source === 'hand');
  const openCount = s.open.length;

  return (
    <div className="rl-session">
      <SubHeader t={t} back={() => go('#rolls')} backLabel={t('All rolls', 'تمام رول')}
        title={<>{t(`Roll ${roll.rollNo}`, `رول ${roll.rollNo}`)}</>}
        end={roll.sample ? <SamplePill t={t} /> : null} />
      <p className="rl-meta">
        {roll.fabric && <><bdi>{roll.fabric}</bdi> · </>}<bdi dir="ltr">{fmtM(roll.lengthM)} m × {fmtM(roll.width)} {roll.widthUnit}</bdi>
        {!open && <> · {t('Finished', 'مکمل')}</>}
      </p>

      <div className="rl-session-grid">
        <div className="rl-side">
          <ScoreCard t={t} s={s} limits={roll.limits} lengthM={roll.lengthM} open={open} />
          <section className="rl-card rl-map-card" aria-labelledby="rl-map-title">
            <div className="rl-card-head">
              <h3 id="rl-map-title">{t('Along the roll', 'رول کے ساتھ ساتھ')}</h3>
              <small>{t(`${s.confirmed.length} confirmed`, `${s.confirmed.length} تصدیق شدہ`)}{openCount ? ` · ${t(`${openCount} to check`, `${openCount} جانچنے ہیں`)}` : ''}</small>
            </div>
            <RollMap t={t} lengthM={roll.lengthM} defects={s.confirmed} active={active} onActive={setActive} photoMetres={roll.stops.map(x => x.metre)} />
            {activeDefect ? (
              <button type="button" className="rl-map-detail" onClick={() => document.getElementById(`df-${activeDefect.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
                {activeStop && activeDefect.region !== undefined && activeStop.regions[activeDefect.region]
                  ? <span className="sc-thumb" style={cropStyle(activeStop.photo, activeStop.regions[activeDefect.region].box, activeStop.ratio)} aria-hidden="true" />
                  : <span className="sc-thumb is-hand" aria-hidden="true"><Pencil size={18} /></span>}
                <span className="sc-card-text">
                  <strong>{activeDefect.type ? t(TYPE_EN[activeDefect.type], TYPE_UR[activeDefect.type]) : ''}</strong>
                  <small>{t(`At ${fmtM(activeDefect.metre)} m`, `${fmtM(activeDefect.metre)} میٹر پر`)}{activeDefect.sizeCm ? <> · <bdi dir="ltr">~{fmtM(activeDefect.sizeCm)} cm</bdi></> : ''}</small>
                </span>
                <span className="sc-card-side"><strong dir="ltr">{activeDefect.points}</strong><small>{t('points', 'پوائنٹس')}</small></span>
              </button>
            ) : (
              <p className="rl-hint">{s.confirmed.length ? t('Tap a dot to see that defect.', 'خرابی دیکھنے کے لیے نقطے پر ٹیپ کریں۔') : t('Confirmed defects appear here, at their metre.', 'تصدیق شدہ خرابیاں یہاں اپنے میٹر پر نظر آئیں گی۔')}</p>
            )}
          </section>
          <div className="rl-finish-wrap">
          {open ? (
            finishing ? (
              <section className="rl-card rl-finish" aria-labelledby="rl-finish-title">
                <h3 id="rl-finish-title">{t('Finish this roll?', 'یہ رول مکمل کریں؟')}</h3>
                {openCount > 0 && <p className="rl-warn">{t(`${openCount} marks are not confirmed. They will not be scored.`, `${openCount} نشانوں کی تصدیق نہیں ہوئی۔ ان کے پوائنٹس نہیں گنے جائیں گے۔`)}</p>}
                <label className="rl-field">
                  <span>{t('Length inspected (m)', 'جانچی گئی لمبائی (میٹر)')}</span>
                  <input inputMode="decimal" dir="ltr" value={inspected} onChange={e => setInspected(e.target.value)}
                    aria-invalid={!(Number(inspected) > 0 && Number(inspected) <= roll.lengthM)} />
                </label>
                <div className="sc-actions">
                  <button type="button" className="sc-pill is-pale" onClick={() => setFinishing(false)}>{t('Not yet', 'ابھی نہیں')}</button>
                  <button type="button" className="sc-pill is-ink" onClick={finish} disabled={!(Number(inspected) > 0 && Number(inspected) <= roll.lengthM)}>
                    <Check size={18} aria-hidden="true" />{t('Finish and grade', 'مکمل کریں اور گریڈ دیں')}
                  </button>
                </div>
              </section>
            ) : (
              <button type="button" className="sc-pill is-ink rl-finish-btn" onClick={() => setFinishing(true)} disabled={!!scanning}>
                <Check size={18} aria-hidden="true" />{t('Finish roll', 'رول مکمل کریں')}
              </button>
            )
          ) : (
            <div className="sc-actions">
              <button type="button" className="sc-pill is-pale" onClick={() => save({ ...roll, status: 'open', inspectedM: null, finishedAt: null, updatedAt: Date.now() })}>
                {t('Reopen', 'دوبارہ کھولیں')}
              </button>
              <button type="button" className="sc-pill is-ink" onClick={() => go(`#rolls/${roll.id}/report`)}>
                <FileText size={18} aria-hidden="true" />{t('Report', 'رپورٹ')}
              </button>
            </div>
          )}
          </div>
        </div>

        <div className="rl-flow">
          {open && (
            <section className="rl-card rl-capture" aria-labelledby="rl-capture-title" aria-busy={!!scanning}>
              {scanning ? (
                <div className="rl-scanning">
                  <div className="rl-scanning-photo">
                    <img src={scanning} alt="" />
                    <div className="sc-sweep" aria-hidden="true">
                      {Array.from({ length: 24 }, (_, i) => <i key={i} style={{ '--row': Math.floor(i / 6) } as CSSProperties} />)}
                      <b />
                    </div>
                  </div>
                  <p role="status"><span className="sc-loom" aria-hidden="true"><i /><i /><i /><i /><i /><i /><b /></span>
                    {roll.sample ? t('Checking the sample photo', 'نمونے کی تصویر جانچی جا رہی ہے') : t('Checking the cloth', 'کپڑا جانچا جا رہا ہے')}</p>
                  {!roll.sample && <button type="button" className="sc-pill is-pale is-small" onClick={() => request.current?.abort()}><X size={16} aria-hidden="true" />{t('Cancel', 'منسوخ')}</button>}
                </div>
              ) : (
                <>
                  <h3 id="rl-capture-title">
                    {roll.sample
                      ? sampleLeft > 0 ? t(`Sample photo ${roll.stops.length + 1} of ${SAMPLE_SHOTS.length}`, `نمونے کی تصویر ${roll.stops.length + 1} از ${SAMPLE_SHOTS.length}`) : t('All sample photos checked', 'نمونے کی تمام تصاویر جانچی گئیں')
                      : roll.stops.length ? t('Next photo', 'اگلی تصویر') : t('First photo', 'پہلی تصویر')}
                  </h3>
                  {(!roll.sample || sampleLeft > 0) && <div className="rl-metre">
                    <label htmlFor="rl-metre-input">{t('At metre', 'میٹر پر')}</label>
                    <div className="rl-stepper" dir="ltr">
                      <button type="button" onClick={() => step(-1)} aria-label={t('One metre back', 'ایک میٹر پیچھے')}><Minus size={18} aria-hidden="true" /></button>
                      <input id="rl-metre-input" inputMode="decimal" value={metre} onChange={e => setMetre(e.target.value)} aria-invalid={!metreOk}
                        aria-describedby="rl-metre-of" />
                      <button type="button" onClick={() => step(1)} aria-label={t('One metre on', 'ایک میٹر آگے')}><Plus size={18} aria-hidden="true" /></button>
                    </div>
                    <small id="rl-metre-of">{t(`of ${fmtM(roll.lengthM)} m`, `${fmtM(roll.lengthM)} میٹر میں سے`)}</small>
                  </div>}
                  {(!roll.sample || sampleLeft > 0) && <div className="sc-actions">
                    {roll.sample ? (
                      <button type="button" className="sc-pill is-ink" disabled={sampleLeft <= 0 || !metreOk} onClick={() => void scanSample()}>
                        <ScanLine size={19} aria-hidden="true" />{t('Check sample photo', 'نمونے کی تصویر جانچیں')}
                      </button>
                    ) : (
                      <>
                        <button type="button" className="sc-pill is-ink" disabled={!metreOk} onClick={() => camera.current?.click()}>
                          <Camera size={19} aria-hidden="true" />{t('Take photo', 'تصویر لیں')}
                        </button>
                        <label className={`sc-pill is-pale sc-file${metreOk ? '' : ' is-disabled'}`}>
                          <Upload size={18} aria-hidden="true" />{t('Choose', 'منتخب کریں')}
                          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/bmp" disabled={!metreOk}
                            aria-label={t('Choose a photo of the roll at this metre', 'اس میٹر پر رول کی تصویر منتخب کریں')}
                            onChange={e => { const f = e.target.files?.[0]; if (f) void scanFile(f); e.target.value = ''; }} />
                        </label>
                        <input ref={camera} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/bmp" capture="environment" hidden
                          onChange={e => { const f = e.target.files?.[0]; if (f) void scanFile(f); e.target.value = ''; }} />
                      </>
                    )}
                  </div>}
                  <button type="button" className="rl-link" onClick={addByHand}>
                    <Pencil size={16} aria-hidden="true" />{t('Add a defect by hand', 'خرابی ہاتھ سے شامل کریں')}
                  </button>
                </>
              )}
              {error && (
                <div className="sc-note" role="alert">
                  {error.offline ? <WifiOff size={18} aria-hidden="true" /> : <X size={18} aria-hidden="true" />}
                  <span>{error.text}
                    {error.offline && !roll.sample && <button type="button" className="sc-pill is-pale is-small rl-note-btn" onClick={onSample}>{t('Try a sample roll', 'نمونے کا رول آزمائیں')}</button>}
                  </span>
                </div>
              )}
              {note && <p className="rl-hint" role="status">{note}</p>}
            </section>
          )}

          {hand.length > 0 && (
            <section className="rl-stop is-hand" aria-label={t('Defects added by hand', 'ہاتھ سے شامل خرابیاں')}>
              <div className="rl-card-head"><h3>{t('By hand', 'ہاتھ سے')}</h3><small>{t('No photo', 'بغیر تصویر')}</small></div>
              {hand.map((d, i) => (
                <DefectCard key={`${d.id}-${d.status}`} t={t} defect={d} number={i + 1} lengthM={roll.lengthM}
                  highlight={active === d.id} onChange={updateDefect}
                  onRemove={() => save({ ...roll, defects: roll.defects.filter(x => x.id !== d.id), updatedAt: Date.now() })} />
              ))}
            </section>
          )}

          {stopsNewest.map((stop, i) => {
            const defects = roll.defects.filter(d => d.stopId === stop.id).sort((a, b) => (a.region ?? 0) - (b.region ?? 0));
            const left = defects.filter(d => d.status === 'open').length;
            return (
              <section key={stop.id} className="rl-stop" data-done={(defects.length > 0 && left === 0) || undefined} ref={i === 0 ? latest : undefined} aria-labelledby={`rl-stop-${stop.id}`}>
                <div className="rl-card-head">
                  <h3 id={`rl-stop-${stop.id}`}>{t(`At ${fmtM(stop.metre)} m`, `${fmtM(stop.metre)} میٹر پر`)}</h3>
                  <small>
                    {defects.length === 0 ? t('No marks', 'کوئی نشان نہیں')
                      : left ? t(`${left} to confirm`, `${left} کی تصدیق باقی`) : t('All checked', 'سب جانچے گئے')}
                    {stop.scanId.startsWith('sample-') && <> · {t('Sample', 'نمونہ')}</>}
                  </small>
                </div>
                <FaultView t={t} photoUrl={stop.photo} heatmapB64={null} regions={stop.regions} tone={defects.length ? 'flag' : 'pass'} />
                {defects.map(d => (
                  <DefectCard key={`${d.id}-${d.status}`} t={t} defect={d} number={(d.region ?? 0) + 1} stop={stop} lengthM={roll.lengthM}
                    highlight={active === d.id} onChange={updateDefect} />
                ))}
              </section>
            );
          })}
          {!roll.stops.length && !hand.length && (
            <p className="rl-empty">{roll.sample
              ? t('Check the four sample photos one by one. The marks are made in advance, so this works without the scanner.', 'نمونے کی چاروں تصاویر ایک ایک کر کے جانچیں۔ نشان پہلے سے بنے ہیں، اس لیے یہ اسکینر کے بغیر چلتا ہے۔')
              : t('Run the roll on the table. At each fault, enter the metre from the counter and take a photo.', 'رول ٹیبل پر چلائیں۔ ہر خرابی پر کاؤنٹر سے میٹر لکھیں اور تصویر لیں۔')}</p>
          )}
        </div>
      </div>
    </div>
  );
}
