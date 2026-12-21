import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { ArrowDown, Camera, Check, FileText, Hourglass, Minus, Pencil, Plus, RotateCcw, Ruler, ScanLine, Upload, WifiOff, X } from 'lucide-react';
import { calibrateWeave, fabricRefused, noFabricFound, roughScaleMissing, ScanError, scanTimedOut, validateImage, type RollFinding, type ScanResult } from '../scanner-client';
import { fabricLabel, rememberFabric, savedFabric } from '../fault-fabric';
import { scanRollPhoto } from './roll-scan';
import FaultView from '../FaultView';
import DefectCard, { cropStyle, suggest } from './DefectCard';
import RollMap, { defectItems } from './RollMap';
import { bringIntoView, count, ScoreCard, SamplePill, SubHeader } from './roll-parts';
import { LotPicker } from './LotPicker';
import { boxLengthCm } from './roll-score';
import { newId, thumbnail, type Defect, type Roll, type Stop } from './roll-store';
import type { SaveRoll } from './roll-keeper';
import { fmtM, summarize, TYPE_EN, TYPE_UR } from './roll-summary';
import { SAMPLE_MODEL, SAMPLE_SHOTS, sampleGrade } from './sample-roll';
import { coverageOf, findingText, frameOf, useServerGrade, withScanner } from './roll-grade';
import { CoverageCard, FindingCards, GradeNote, RepeatZoom, ServerDefectRow, ServerScoreCard, serverItems, SourceSwitch, type Source } from './roll-grade-parts';

type T = (en: string, ur?: string) => string;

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
  save: SaveRoll;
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
  /** A scan that ran out of time: the photo is kept so the same spot can be tried again with one tap. */
  const [unsure, setUnsure] = useState<{ file: File; metre: number; preview: string } | null>(null);
  const [chosen, setChosen] = useState<Source | null>(null);
  const [finding, setFinding] = useState<RollFinding | null>(null);
  /** Thread counts with no rough photo width: the scanner asked for one. The photo is kept to measure again. */
  const [needWidth, setNeedWidth] = useState<{ file: File; stopId: string } | null>(null);
  const [widthCm, setWidthCm] = useState('');
  const [widthTried, setWidthTried] = useState(false);
  const widthAsk = useRef<HTMLFormElement>(null);
  // The new photo scrolls itself into view first; then bring the question up so it is not missed.
  useEffect(() => {
    if (!needWidth) return;
    let inner = 0;
    const outer = requestAnimationFrame(() => { inner = requestAnimationFrame(() => widthAsk.current?.scrollIntoView({ block: 'center' })); });
    return () => { cancelAnimationFrame(outer); cancelAnimationFrame(inner); };
  }, [needWidth]);
  const { current: graded, state: gradeState, retry: regrade } = useServerGrade(roll, save);
  const coverage = useMemo(() => coverageOf(roll, graded), [roll, graded]);
  const serverReady = !!graded && graded.report.grade.verdict !== 'INSUFFICIENT_COVERAGE';
  const source: Source = graded ? (chosen ?? (serverReady ? 'server' : 'phone')) : 'phone';
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => () => { if (unsure) URL.revokeObjectURL(unsure.preview); }, [unsure]);
  useEffect(() => { setMetre(String(nextMetre(roll))); }, [roll.stops.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const metreNumber = Number(metre);
  const metreOk = metre.trim() !== '' && Number.isFinite(metreNumber) && metreNumber >= 0 && metreNumber <= roll.lengthM;
  const sampleLeft = roll.sample ? SAMPLE_SHOTS.length - roll.stops.length : 0;
  const open = roll.status === 'open';

  function addStop(stop: Stop, extra: Partial<Roll> = {}) {
    // Onto the roll as it is now, not as it was when the scan started: marks confirmed and grades saved meanwhile stay.
    save(base => {
      // The photo's own width on the cloth when the card or the weave gave it; else the roll's estimate.
      const acrossCm = frameOf(base, stop).mm[0] / 10;
      const defects: Defect[] = stop.regions.map((r, i) => {
        const sizeCm = Math.round(boxLengthCm(r.box, acrossCm, stop.ratio) * 10) / 10;
        return { id: newId(), stopId: stop.id, region: i, metre: stop.metre, type: null, points: null, suggested: suggest(sizeCm, null), sizeCm, source: 'ai', status: 'open' };
      });
      return { ...base, ...extra, stops: [...base.stops, stop], defects: [...base.defects, ...defects], updatedAt: Date.now() };
    });
    requestAnimationFrame(() => bringIntoView(latest.current));
  }

  async function scanFile(file: File, at = metreNumber) {
    if (!(at >= 0 && at <= roll.lengthM) || scanning) return;
    setError(null); setNote(''); setUnsure(null);
    try { validateImage(file); } catch { setError({ text: t('Use a JPEG, PNG or WebP photo under 10 MB.', '10 ایم بی سے چھوٹی JPEG، PNG یا WebP تصویر استعمال کریں۔'), offline: false }); return; }
    const preview = URL.createObjectURL(file);
    setScanning(preview);
    const controller = new AbortController();
    request.current = controller;
    const keepForRetry = () => setUnsure({ file, metre: at, preview: URL.createObjectURL(file) });
    try {
      const thumb = await thumbnail(file);
      const scale = roll.scale;
      // Thread counts from the spec sheet: each photo measures its own scale while it is being scanned.
      const weave = scale?.mode === 'weave'
        ? withScanner(endpoint => calibrateWeave(endpoint, file, { ends: scale.endsPerInch, picks: scale.picksPerInch, approxWidthMm: scale.approxWidthMm }, controller.signal))
          .catch(e => roughScaleMissing(e) ? 'need-width' as const : null)
        : Promise.resolve(null);
      const fabric = roll.faultFabric ?? null;
      const check = (name: string | null) => withScanner(endpoint => scanRollPhoto(endpoint, file, name, controller.signal));
      let result: ScanResult;
      let fabricGone = false;
      try {
        result = await check(fabric);
      } catch (e) {
        if (!fabric || !fabricRefused(e) || controller.signal.aborted) throw e;
        // The scanner no longer knows the fabric picked at setup: this roll goes back to Auto, and the photo is
        // checked again straight away so nothing is lost.
        save(now => {
          if (now.faultFabric !== fabric) return now;
          const { faultFabric: _gone, ...rest } = now;
          return { ...rest, updatedAt: Date.now() };
        });
        if (savedFabric() === fabric) rememberFabric(null);
        fabricGone = true;
        result = await check(null);
      }
      if (controller.signal.aborted) return;
      if (scanTimedOut(result)) { keepForRetry(); return; }
      const measured = await weave;
      const woven = measured === 'need-width' ? null : measured;
      const fault = result.fault && !result.fault.skipped_reason ? result.fault : null;
      if (noFabricFound(result)) setNote(t('No fabric found in that photo. Add defects by hand if you see any.', 'اس تصویر میں کپڑا نہیں ملا۔ کوئی خرابی دیکھیں تو ہاتھ سے شامل کریں۔'));
      else if (!fault) setNote(t('The fault check did not run on this photo. Add defects by hand if you see any.', 'اس تصویر پر خرابی کی جانچ نہیں ہوئی۔ کوئی خرابی دیکھیں تو ہاتھ سے شامل کریں۔'));
      else if (scale?.mode === 'weave' && !woven && measured !== 'need-width') setNote(t('The threads could not be counted in this photo, so its size is the estimate.', 'اس تصویر میں دھاگے نہیں گنے جا سکے، اس لیے اس کا سائز اندازہ ہے۔'));
      else if (fabricGone) setNote(t('That fabric type is no longer on the scanner, so this photo and the rest of the roll use Auto.', 'یہ کپڑے کی قسم اب اسکینر میں نہیں، اس لیے یہ تصویر اور باقی رول خودکار سے جانچے جائیں گے۔'));
      const regions = [...(fault?.regions ?? [])].sort((a, b) => b.score - a.score);
      const stopId = newId();
      setNeedWidth(measured === 'need-width' ? { file, stopId } : null);
      addStop({
        id: stopId, metre: at, photo: thumb.url, ratio: thumb.ratio, regions, scanId: result.scan_id, at: Date.now(),
        modelVersion: fault?.model_version ?? result.model_version, faultChecked: !!fault, reference: fault?.reference ?? null,
        ...(woven ? { frameMm: woven.frame_mm, relUncertainty: woven.rel_uncertainty, scaleSource: 'weave' as const } : {}),
      });
    } catch (e) {
      if (controller.signal.aborted) return;
      const code = e instanceof ScanError ? e.code : 'server';
      // A scan that ran past the app's own limit is a "not sure" too: the photo stays for another try.
      if (code === 'timeout') { keepForRetry(); return; }
      const offline = ['unreachable', 'offline', 'server', 'stub', 'response', 'insecure', 'endpoint'].includes(code);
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

  /** The rough width the scanner asked for: kept for the next photos, and the photo that asked is measured again. */
  async function applyWidth(e: FormEvent) {
    e.preventDefault();
    setWidthTried(true);
    const cm = Number(widthCm.replace(',', '.'));
    const scale = roll.scale;
    if (!(cm >= 1 && cm <= 1000) || scale?.mode !== 'weave') return;
    const pending = needWidth;
    const next = { ...scale, approxWidthMm: cm * 10 };
    save(now => now.scale?.mode === 'weave' ? { ...now, scale: { ...now.scale, approxWidthMm: next.approxWidthMm }, updatedAt: Date.now() } : now);
    setNeedWidth(null); setWidthTried(false);
    if (!pending) return;
    setNote(t('Counting the threads in that photo again…', 'اس تصویر میں دھاگے دوبارہ گنے جا رہے ہیں…'));
    try {
      const woven = await withScanner(endpoint => calibrateWeave(endpoint, pending.file, { ends: next.endsPerInch, picks: next.picksPerInch, approxWidthMm: next.approxWidthMm }));
      const acrossCm = woven.frame_mm[0] / 10;
      save(now => {
        const stop = now.stops.find(s => s.id === pending.stopId);
        if (!stop) return now;
        const measuredStop: Stop = { ...stop, frameMm: woven.frame_mm, relUncertainty: woven.rel_uncertainty, scaleSource: 'weave' };
        // Sizes of the marks the inspector has not touched yet follow the measured scale.
        const defects = now.defects.map(d => {
          const r = d.region != null ? stop.regions[d.region] : undefined;
          if (d.stopId !== stop.id || d.source !== 'ai' || d.status !== 'open' || d.points != null || !r) return d;
          const sizeCm = Math.round(boxLengthCm(r.box, acrossCm, stop.ratio) * 10) / 10;
          return { ...d, sizeCm, suggested: suggest(sizeCm, d.type) };
        });
        return { ...now, stops: now.stops.map(s => s.id === stop.id ? measuredStop : s), defects, updatedAt: Date.now() };
      });
      setNote(t('Measured from the threads. The next photos will be too.', 'دھاگوں سے ناپ لیا گیا۔ اگلی تصاویر بھی ایسے ہی ناپی جائیں گی۔'));
    } catch {
      setNote(t('Width saved. The threads could not be counted in that photo, so its size is the estimate.', 'چوڑائی محفوظ ہو گئی۔ اس تصویر میں دھاگے نہیں گنے جا سکے، اس لیے اس کا سائز اندازہ ہے۔'));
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
      const step = roll.stops.length + 1;
      const [thumb, graded] = await Promise.all([thumbnail(shot.photo), sampleGrade(step), new Promise(r => setTimeout(r, 1600))]);
      if (controller.signal.aborted) return;
      addStop({ id: newId(), metre: metreNumber, photo: thumb.url, ratio: thumb.ratio, regions: shot.regions, scanId: `sample-${step}`, at: Date.now(), modelVersion: SAMPLE_MODEL, faultChecked: true, reference: 'trained' }, { graded });
    } finally {
      if (request.current === controller) { request.current = null; setScanning(null); }
    }
  }

  function updateDefect(next: Defect) {
    const was = roll.defects.find(d => d.id === next.id);
    save(now => ({ ...now, defects: now.defects.map(d => d.id === next.id ? next : d), updatedAt: Date.now() }));
    // A mark just settled: go on to the next one still open, so the inspector never hunts for it. With none left,
    // back to the camera for the next photo.
    if (was?.status === 'open' && next.status !== 'open') {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const here = document.getElementById(`df-${next.id}`);
        const left = [...document.querySelectorAll<HTMLElement>('.rl-session .rl-defect:not(.is-folded)')];
        const after = here ? left.find(el => here.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) : undefined;
        const target = after ?? left[0];
        // On another photo, show that photo first: the mark is read on it.
        const stop = target?.closest('.rl-stop');
        bringIntoView(target ? (stop && stop !== here?.closest('.rl-stop') ? stop : target) : document.querySelector('.rl-capture'), target ? 'start' : 'center');
      }));
    }
  }
  function nextOpen() {
    bringIntoView(document.querySelector('.rl-session .rl-defect:not(.is-folded)'));
  }
  function addByHand() {
    const d: Defect = { id: newId(), metre: metreOk ? metreNumber : 0, type: null, points: null, suggested: 1, source: 'hand', status: 'open' };
    save(now => ({ ...now, defects: [...now.defects, d], updatedAt: Date.now() }));
    requestAnimationFrame(() => bringIntoView(document.getElementById(`df-${d.id}`), 'center'));
  }
  function finish() {
    const m = Number(inspected);
    if (!(m > 0 && m <= roll.lengthM)) return;
    save(now => ({ ...now, status: 'done', inspectedM: m, finishedAt: Date.now(), updatedAt: Date.now() }));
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
  const comma = t(', ', '، ');

  return (
    <div className="rl-session">
      <SubHeader t={t} back={() => go('#rolls')} backLabel={t('All rolls', 'تمام رول')}
        title={<>{t(`Roll ${roll.rollNo}`, `رول ${roll.rollNo}`)}</>}
        end={roll.sample ? <SamplePill t={t} /> : null} />
      <p className="rl-meta">
        {roll.fabric && <><bdi>{roll.fabric}</bdi>{comma}</>}<bdi dir="ltr">{fmtM(roll.lengthM)} m × {fmtM(roll.width)} {roll.widthUnit}</bdi>
        {roll.lot && <>{comma}{t('Batch', 'بیچ')} <bdi>{roll.lot.code}</bdi></>}
        {!open && <>{comma}{t('Finished', 'مکمل')}</>}
      </p>
      {roll.faultFabric && <p className="rl-meta">{t('Fault check: ', 'خرابی کی جانچ: ')}<bdi dir="ltr">{fabricLabel(roll.faultFabric)}</bdi></p>}

      <div className="rl-session-grid" data-open={open || undefined}>
        <div className="rl-side">
          {graded && <SourceSwitch t={t} source={source} onSource={v => { setChosen(v); setActive(null); setFinding(null); }} />}
          {source === 'server' && graded
            ? <ServerScoreCard t={t} grade={graded} limits={roll.limits} />
            : <ScoreCard t={t} s={s} limits={roll.limits} lengthM={roll.lengthM} open={open} />}
          {source === 'phone' && <GradeNote t={t} state={gradeState} grade={graded} retry={regrade} />}
          {(roll.stops.length > 0 || graded) && (
            <CoverageCard t={t} coverage={coverage} state={gradeState}
              onGo={open && !roll.sample ? m => { setMetre(String(m)); requestAnimationFrame(() => document.getElementById('rl-metre-input')?.focus()); } : undefined} />
          )}
          <section className="rl-card rl-map-card" aria-labelledby="rl-map-title">
            {source === 'server' && graded ? (() => {
              const report = graded.report;
              const picked = report.defects.find(d => d.defect_id === active) ?? null;
              return (
                <>
                  <div className="rl-card-head">
                    <h3 id="rl-map-title">{t('Along the roll', 'رول کے ساتھ ساتھ')}</h3>
                    <small>{report.defects.length === 1 ? t('1 fault found by TexPilot', 'ٹیکس پائلٹ کو 1 خرابی ملی') : t(`${report.defects.length} faults found by TexPilot`, `ٹیکس پائلٹ کو ${report.defects.length} خرابیاں ملیں`)}</small>
                  </div>
                  <RollMap t={t} lengthM={roll.lengthM} items={serverItems(report, t)} active={active} onActive={setActive}
                    highlight={finding?.defect_ids} highlightLabel={finding ? findingText(finding, t, report).title : undefined} />
                  {finding && <RepeatZoom t={t} report={report} finding={finding} />}
                  {picked ? <ServerDefectRow t={t} d={picked} borderline={report.borderline_defects.includes(picked.defect_id)} />
                    : <p className="rl-hint">{t('Tap a dot to see that fault.', 'خرابی دیکھنے کے لیے نقطے پر ٹیپ کریں۔')}</p>}
                  <FindingCards t={t} report={report} active={finding} onActive={f => { setFinding(f); setActive(null); }} />
                </>
              );
            })() : (
              <>
                <div className="rl-card-head">
                  <h3 id="rl-map-title">{t('Along the roll', 'رول کے ساتھ ساتھ')}</h3>
                  <small>{t(`${s.confirmed.length} confirmed`, `${s.confirmed.length} تصدیق شدہ`)}{openCount ? `, ${t(`${openCount} to check`, `${openCount} جانچنے ہیں`)}` : ''}</small>
                </div>
                <RollMap t={t} lengthM={roll.lengthM} items={defectItems(s.confirmed, t)} active={active} onActive={setActive} photoMetres={roll.stops.map(x => x.metre)} />
                {activeDefect ? (
                  <button type="button" className="rl-map-detail" onClick={() => bringIntoView(document.getElementById(`df-${activeDefect.id}`), 'center')}>
                    {activeStop && activeDefect.region !== undefined && activeStop.regions[activeDefect.region]
                      ? <span className="sc-thumb" style={cropStyle(activeStop.photo, activeStop.regions[activeDefect.region].box, activeStop.ratio)} aria-hidden="true" />
                      : <span className="sc-thumb is-hand" aria-hidden="true"><Pencil size={18} /></span>}
                    <span className="sc-card-text">
                      <strong>{activeDefect.type ? t(TYPE_EN[activeDefect.type], TYPE_UR[activeDefect.type]) : ''}</strong>
                      <small>{t(`At ${fmtM(activeDefect.metre)} m`, `${fmtM(activeDefect.metre)} میٹر پر`)}{activeDefect.sizeCm ? <>, <bdi dir="ltr">~{fmtM(activeDefect.sizeCm)} cm</bdi></> : ''}</small>
                    </span>
                    <span className="sc-card-side"><strong dir="ltr">{activeDefect.points}</strong><small>{t('points', 'پوائنٹس')}</small></span>
                  </button>
                ) : (
                  <p className="rl-hint">{s.confirmed.length ? t('Tap a dot to see that defect.', 'خرابی دیکھنے کے لیے نقطے پر ٹیپ کریں۔') : t('Confirmed defects appear here, at their metre.', 'تصدیق شدہ خرابیاں یہاں اپنے میٹر پر نظر آئیں گی۔')}</p>
                )}
              </>
            )}
          </section>
          <div className="rl-finish-wrap">
          {open ? (
            finishing ? (
              <section className="rl-card rl-finish" aria-labelledby="rl-finish-title">
                <h3 id="rl-finish-title">{t('Finish this roll?', 'یہ رول مکمل کریں؟')}</h3>
                {openCount > 0 && <p className="rl-warn">{openCount === 1
                  ? t('1 mark is not confirmed. It will not be scored.', '1 نشان کی تصدیق نہیں ہوئی۔ اس کے پوائنٹس نہیں گنے جائیں گے۔')
                  : t(`${openCount} marks are not confirmed. They will not be scored.`, `${openCount} نشانوں کی تصدیق نہیں ہوئی۔ ان کے پوائنٹس نہیں گنے جائیں گے۔`)}</p>}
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
              <button type="button" className="sc-pill is-pale" onClick={() => save(now => ({ ...now, status: 'open', inspectedM: null, finishedAt: null, updatedAt: Date.now() }))}>
                {t('Reopen', 'دوبارہ کھولیں')}
              </button>
              <button type="button" className="sc-pill is-ink" onClick={() => go(`#rolls/${roll.id}/report`)}>
                <FileText size={18} aria-hidden="true" />{t('Report', 'رپورٹ')}
              </button>
            </div>
          )}
          </div>
          <LotPicker t={t} value={roll.lot ?? null} onChange={lot => {
            save(now => {
              const { lot: _old, ...rest } = now;
              return { ...rest, ...(lot ? { lot } : {}), updatedAt: Date.now() };
            });
          }} />
        </div>

        <div className="rl-flow">
          {open && (
            <section className="rl-card rl-capture" aria-labelledby="rl-capture-title" aria-busy={!!scanning} data-idle-hold={scanning ? '' : undefined}>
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
                  <div className="rl-capture-links">
                    {openCount > 0 && (
                      <button type="button" className="rl-link is-strong" onClick={nextOpen}>
                        <ArrowDown size={16} aria-hidden="true" />{count(t, openCount, ['mark to confirm', 'marks to confirm'], ['نشان کی تصدیق باقی', 'نشانوں کی تصدیق باقی'])}
                      </button>
                    )}
                    <button type="button" className="rl-link" onClick={addByHand}>
                      <Pencil size={16} aria-hidden="true" />{t('Add a defect by hand', 'خرابی ہاتھ سے شامل کریں')}
                    </button>
                  </div>
                </>
              )}
              {unsure && !scanning && (
                <div className="rl-unsure" role="status">
                  <img src={unsure.preview} alt="" />
                  <span className="rl-unsure-text">
                    <strong><Hourglass size={17} aria-hidden="true" />{t('Not sure, try this spot again', 'یقین نہیں، یہ جگہ دوبارہ آزمائیں')}</strong>
                    <small>{t(`The check at ${fmtM(unsure.metre)} m took too long to be sure. Nothing was saved for this photo.`, `${fmtM(unsure.metre)} میٹر پر جانچ میں بہت دیر لگی، اس لیے یقین نہیں۔ اس تصویر کا کچھ محفوظ نہیں ہوا۔`)}</small>
                    <span className="rl-note-btns">
                      <button type="button" className="sc-pill is-ink is-small" onClick={() => void scanFile(unsure.file, unsure.metre)}>
                        <RotateCcw size={16} aria-hidden="true" />{t('Try again', 'دوبارہ کوشش')}
                      </button>
                      <button type="button" className="sc-pill is-pale is-small" onClick={() => setUnsure(null)}>{t('Skip', 'چھوڑیں')}</button>
                    </span>
                  </span>
                </div>
              )}
              {error && (
                <div className="sc-note" role="alert">
                  {error.offline ? <WifiOff size={18} aria-hidden="true" /> : <X size={18} aria-hidden="true" />}
                  <span>{error.text}
                    {error.offline && !roll.sample && <button type="button" className="sc-pill is-pale is-small rl-note-btn" onClick={onSample}>{t('Try a sample roll', 'نمونے کا رول آزمائیں')}</button>}
                  </span>
                </div>
              )}
              {needWidth && !scanning && (
                <form ref={widthAsk} className="rl-width-ask" onSubmit={e => void applyWidth(e)} noValidate>
                  <strong><Ruler size={17} aria-hidden="true" />{t('How wide is each photo, roughly?', 'ہر تصویر تقریباً کتنی چوڑی ہے؟')}</strong>
                  <small>{t('To count the threads, TexPilot needs a rough idea of how much cloth one photo covers across. The defects are saved either way.', 'دھاگے گننے کے لیے ٹیکس پائلٹ کو اندازہ چاہیے کہ ایک تصویر میں کپڑا کتنا چوڑا آتا ہے۔ خرابیاں ہر حال میں محفوظ ہیں۔')}</small>
                  <label className="rl-field">
                    <span>{t('Rough photo width (cm)', 'تصویر کی اندازاً چوڑائی (سینٹی میٹر)')}</span>
                    <input inputMode="decimal" dir="ltr" value={widthCm} onChange={e => setWidthCm(e.target.value)} placeholder="60" autoComplete="off"
                      aria-describedby="rl-width-ask-hint" aria-invalid={widthTried && !(Number(widthCm.replace(',', '.')) >= 1 && Number(widthCm.replace(',', '.')) <= 1000) ? true : undefined} />
                    <small id="rl-width-ask-hint">{t('A tape-measure guess is fine.', 'فیتے سے لگایا اندازہ کافی ہے۔')}</small>
                  </label>
                  {widthTried && !(Number(widthCm.replace(',', '.')) >= 1 && Number(widthCm.replace(',', '.')) <= 1000) &&
                    <small className="rl-error" role="alert">{t('Enter a width between 1 and 1000 cm.', '1 سے 1000 سینٹی میٹر کے درمیان چوڑائی لکھیں۔')}</small>}
                  <span className="rl-note-btns">
                    <button type="submit" className="sc-pill is-ink is-small">{t('Use this width', 'یہ چوڑائی استعمال کریں')}</button>
                    <button type="button" className="sc-pill is-pale is-small" onClick={() => { setNeedWidth(null); setWidthTried(false); }}>{t('Not now', 'ابھی نہیں')}</button>
                  </span>
                </form>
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
                  onRemove={() => save(now => ({ ...now, defects: now.defects.filter(x => x.id !== d.id), updatedAt: Date.now() }))} />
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
                    {stop.scanId.startsWith('sample-') && <>, {t('Sample', 'نمونہ')}</>}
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
