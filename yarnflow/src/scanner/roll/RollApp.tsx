import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Camera, Check, ChevronDown, ChevronRight, Cog, ImageOff, LoaderCircle, Plus, ScanQrCode, Images, X } from 'lucide-react';
import { calibrateCard, listFabrics, ScanError, type CardCalibration, type FaultFabrics } from '../scanner-client';
import FabricChoice from '../FabricChoice';
import { chosenFabric, fabricChoices, rememberFabric, savedFabric } from '../fault-fabric';
import { useLanguage } from '../../shared/i18n';
import RollSession from './RollSession';
import RollReport from './RollReport';
import { RollLabelScan } from './RollLabel';
import { LotPicker } from './LotPicker';
import { count, GradeDisc, limitsText, SamplePill, SubHeader } from './roll-parts';
import { validLimits, type GradeLimits } from './roll-score';
import { deleteRoll, getRoll, listRolls, newId, rememberLimits, rememberMachines, saveRoll, savedLimits, savedMachines, type Machine, type Roll, type RollLot, type RollScale } from './roll-store';
import { withScanner } from './roll-grade';
import { createRollKeeper, type SaveRoll } from './roll-keeper';
import { syncRolls } from './roll-sync';
import { readFactoryRoll } from './roll-factory';
import { fmt, fmtM, summarize } from './roll-summary';
import { SAMPLE_MACHINES, SAMPLE_ROLL } from './sample-roll';
import './roll.css';

type T = (en: string, ur?: string) => string;

/** Routes live in the address hash, so the phone's back button and a reload both land in the right place:
 * #rolls (list), #rolls/new, #rolls/sample (makes a sample roll), #rolls/<id>, #rolls/<id>/report. */
export default function RollApp({ route, inspector }: { route: string; inspector: string }) {
  const { t, language } = useLanguage();
  const go = useCallback((hash: string, replace = false) => {
    if (replace) { history.replaceState(null, '', hash); window.dispatchEvent(new HashChangeEvent('hashchange')); }
    else location.hash = hash;
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);
  const parts = route.replace(/^\/?/, '').split('/').filter(Boolean);
  const [roll, setRoll] = useState<Roll | null>(null);
  const [missing, setMissing] = useState(false);
  const creating = useRef(false);

  const makeSample = useCallback(async () => {
    if (creating.current) return;
    creating.current = true;
    const now = Date.now();
    const sample: Roll = {
      id: newId(), sample: true, ...SAMPLE_ROLL, machines: SAMPLE_MACHINES, limits: savedLimits(), inspectedM: null, status: 'open',
      inspector, createdAt: now, updatedAt: now, finishedAt: null, stops: [], defects: [],
    };
    await saveRoll(sample);
    creating.current = false;
    go(`#rolls/${sample.id}`, true);
  }, [go, inspector]);

  const id = parts[0] && parts[0] !== 'new' && parts[0] !== 'sample' ? parts[0] : null;
  useEffect(() => {
    if (parts[0] === 'sample') void makeSample();
  }, [parts[0], makeSample]); // eslint-disable-line react-hooks/exhaustive-deps
  // Every change goes through the keeper, against the latest roll, so changes that land together all stay.
  const keeper = useMemo(() => createRollKeeper({ show: setRoll, store: saveRoll }), []);
  useEffect(() => {
    let live = true;
    setMissing(false);
    if (!id) { keeper.load(null); return; }
    if (keeper.current()?.id === id) return;
    // Read after this phone's own writes are in, so a roll opened again shows its latest change.
    void keeper.stored().then(() => getRoll(id)).then(r => { if (!live) return; keeper.load(r); setMissing(!r); });
    return () => { live = false; };
  }, [id, keeper]);

  // Bound to the roll on screen when the change was asked for, so a late answer never lands on another roll.
  const save = useCallback<SaveRoll>(update => { if (id) keeper.update(id, update); }, [keeper, id]);

  // A roll just finished (or finished again after a correction): send it to the factory once it is stored here.
  const finishedAt = roll && roll.id === id && roll.status === 'done' && !roll.sample ? roll.finishedAt : null;
  useEffect(() => {
    if (!finishedAt) return;
    void keeper.stored().then(() => syncRolls(inspector));
  }, [finishedAt, keeper, inspector]);

  // Not on this phone: the factory may have it (saved from another phone). Shown read-only.
  const [remote, setRemote] = useState<Roll | null | 'loading'>(null);
  useEffect(() => {
    if (!missing || !id) { setRemote(null); return; }
    let live = true;
    setRemote('loading');
    void readFactoryRoll(id).then(r => { if (live) setRemote(r && r.id === id ? r : null); });
    return () => { live = false; };
  }, [missing, id]);
  const noSave = useCallback<SaveRoll>(() => { /* a roll from the factory is read-only here */ }, []);

  let body;
  if (parts[0] === 'new') body = <RollSetup t={t} inspector={inspector} go={go} />;
  else if (parts[0] === 'sample') body = <p className="rl-loading"><LoaderCircle className="spin" size={20} aria-hidden="true" />{t('Opening the sample roll…', 'نمونے کا رول کھل رہا ہے…')}</p>;
  else if (id) {
    if (missing && remote === 'loading') body = <p className="rl-loading"><LoaderCircle className="spin" size={20} aria-hidden="true" />{t('Opening the roll from the factory…', 'رول فیکٹری سے کھل رہا ہے…')}</p>;
    else if (missing && remote && remote !== 'loading') body = <RollReport t={t} roll={remote} go={go} save={noSave} readOnly inspector={inspector} onDelete={() => { /* not on this phone */ }} />;
    else if (missing) body = <div className="rl-list"><SubHeader t={t} back={() => go('#rolls')} title={t('Roll not found', 'رول نہیں ملا')} /><p className="rl-empty">{t('This roll is not on this phone or saved to the factory.', 'یہ رول نہ اس فون پر ہے نہ فیکٹری میں محفوظ۔')}</p></div>;
    else if (!roll || roll.id !== id) body = <p className="rl-loading"><LoaderCircle className="spin" size={20} aria-hidden="true" />{t('Opening the roll…', 'رول کھل رہا ہے…')}</p>;
    else if (parts[1] === 'report') body = <RollReport t={t} roll={roll} go={go} save={save} inspector={inspector} onDelete={() => { void deleteRoll(roll.id).then(() => go('#rolls', true)); }} />;
    else body = <RollSession key={roll.id} t={t} roll={roll} save={save} go={go} onSample={() => go('#rolls/sample')} />;
  } else body = <RollList t={t} go={go} language={language} />;
  return <div className="rl-app">{body}</div>;
}

function RollList({ t, go, language }: { t: T; go: (hash: string) => void; language: string }) {
  const [rolls, setRolls] = useState<Roll[] | null>(null);
  const [scanning, setScanning] = useState(false);
  useEffect(() => { void listRolls().then(setRolls); }, []);
  const comma = t(', ', '، ');
  const day = (time: number) => new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(time);
  return (
    <div className="rl-list">
      <SubHeader t={t} back={() => go('')} backLabel={t('Back to the scanner', 'اسکینر پر واپس')} title={t('Rolls', 'رول')}
        end={<button type="button" className="sc-icon rl-scan-btn" aria-pressed={scanning} onClick={() => setScanning(v => !v)} aria-label={t('Scan roll label', 'رول لیبل اسکین کریں')}>
          <ScanQrCode size={21} aria-hidden="true" />
        </button>} />
      {scanning && <RollLabelScan t={t} onClose={() => setScanning(false)} onOpen={r => go(r.status === 'done' ? `#rolls/${r.id}/report` : `#rolls/${r.id}`)} />}
      <button type="button" className="sc-pill is-ink rl-new" onClick={() => go('#rolls/new')}>
        <Plus size={19} aria-hidden="true" />{t('Inspect a roll', 'رول جانچیں')}
      </button>
      {rolls === null ? <p className="rl-loading"><LoaderCircle className="spin" size={20} aria-hidden="true" /></p>
        : rolls.length === 0 ? <p className="rl-empty">{t('No rolls on this phone yet. Rolls you inspect are kept here, even offline.', 'اس فون پر ابھی کوئی رول نہیں۔ جانچے گئے رول یہاں محفوظ رہتے ہیں، آف لائن بھی۔')}</p>
        : (
          <ul className="rl-rolls" aria-label={t('Rolls on this phone', 'اس فون پر رول')}>
            {rolls.map(r => {
              const s = summarize(r);
              const photo = r.stops[0]?.photo;
              return (
                <li key={r.id}>
                  <button type="button" className="rl-roll" onClick={() => go(r.status === 'done' ? `#rolls/${r.id}/report` : `#rolls/${r.id}`)}>
                    {photo
                      ? <span className="rl-roll-photo" style={{ backgroundImage: `url("${photo}")` }} aria-hidden="true" />
                      : <span className="rl-roll-photo is-empty" aria-hidden="true"><ImageOff size={20} /></span>}
                    <span className="rl-roll-text">
                      <strong>{t('Roll', 'رول')} <bdi>{r.rollNo}</bdi>{r.fabric ? <>{comma}<bdi>{r.fabric}</bdi></> : null}</strong>
                      <small><bdi>{day(r.updatedAt)}</bdi>{comma}{r.status === 'open' ? t('In progress', 'جاری') : t('Finished', 'مکمل')}{r.lot ? <>{comma}{t('Batch', 'بیچ')} <bdi className="rl-nowrap">{r.lot.code}</bdi></> : null}</small>
                      <span className="rl-roll-facts">
                        <span><bdi dir="ltr">{fmtM(r.lengthM)} m</bdi></span>
                        <span>{count(t, s.confirmed.length, ['defect', 'defects'], ['خرابی', 'خرابیاں'])}</span>
                        <span><bdi dir="ltr">{fmt(s.per100yd2)}</bdi> {t('pts', 'پوائنٹس')}</span>
                        {r.sample && <SamplePill t={t} />}
                      </span>
                    </span>
                    <GradeDisc grade={s.grade} t={t} size="small" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      <div className="sc-options">
        <button type="button" className="sc-row" onClick={() => go('#rolls/sample')}>
          <span className="sc-row-icon" aria-hidden="true"><Images size={19} /></span>
          <span className="sc-row-text"><strong>{t('Try a sample roll', 'نمونے کا رول آزمائیں')}</strong><small>{t('Four bundled photos. Works without the scanner, marked Sample.', 'چار تیار تصاویر۔ اسکینر کے بغیر چلتا ہے، نمونہ لکھا ہوتا ہے۔')}</small></span>
          <ChevronRight size={20} className="sc-row-chevron sc-flip" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function RollSetup({ t, inspector, go }: { t: T; inspector: string; go: (hash: string, replace?: boolean) => void }) {
  const [rollNo, setRollNo] = useState('');
  const [fabric, setFabric] = useState('');
  const [lot, setLot] = useState<RollLot | null>(null);
  const [length, setLength] = useState('');
  const [width, setWidth] = useState('');
  const [unit, setUnit] = useState<'in' | 'cm'>('in');
  const [field, setField] = useState('30');
  const start = savedLimits();
  const [limits, setLimits] = useState({ a: String(start.a), b: String(start.b), c: String(start.c) });
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<RollScale['mode']>('estimate');
  const [card, setCard] = useState<CardCalibration | null>(null);
  const [cardState, setCardState] = useState<'idle' | 'busy' | 'failed' | 'offline'>('idle');
  const [ends, setEnds] = useState('');
  const [picks, setPicks] = useState('');
  const [rough, setRough] = useState('');
  const [machines, setMachines] = useState(() => savedMachines().map(m => ({ name: m.name, mm: String(m.circumferenceMm) })));
  // The fault check's fabric: the same choice as a single-photo scan, offered when the scanner lists two or more.
  const [fabrics, setFabrics] = useState<FaultFabrics | null>(null);
  const [faultPick, setFaultPick] = useState<string | null>(savedFabric);
  useEffect(() => {
    const controller = new AbortController();
    withScanner(endpoint => listFabrics(endpoint, controller.signal))
      .then(list => { if (!controller.signal.aborted) setFabrics(list); })
      .catch(() => { /* An older or unreachable scanner: no choice, the roll uses Auto. */ });
    return () => controller.abort();
  }, []);
  const faultChoices = fabricChoices(fabrics);
  const faultFabric = chosenFabric(faultChoices, faultPick);
  const pickFault = (name: string | null) => { setFaultPick(name); rememberFabric(name); };
  const num = (v: string) => Number(v.replace(',', '.'));
  const lim: GradeLimits = { a: num(limits.a), b: num(limits.b), c: num(limits.c) };
  const count = (v: string) => v.trim() === '' || (num(v) >= 10 && num(v) <= 400);
  const machineList: Machine[] = machines.filter(m => m.name.trim() && num(m.mm) > 0).map(m => ({ name: m.name.trim(), circumferenceMm: num(m.mm) }));
  const errors = {
    rollNo: !rollNo.trim(),
    length: !(num(length) > 0 && num(length) <= 5000),
    width: !(num(width) > 0 && num(width) <= (unit === 'in' ? 200 : 500)),
    field: !(num(field) >= 5 && num(field) <= 300),
    limits: !validLimits(lim),
    card: mode === 'card' && !card,
    weave: mode === 'weave' && (!(ends.trim() || picks.trim()) || !count(ends) || !count(picks)),
    rough: mode === 'weave' && rough.trim() !== '' && !(num(rough) >= 1 && num(rough) <= 1000),
    machines: machines.some(m => (m.name.trim() !== '') !== (m.mm.trim() !== '') || (m.mm.trim() !== '' && !(num(m.mm) >= 20 && num(m.mm) <= 20000))),
  };

  async function takeCard(file: File) {
    setCardState('busy');
    try {
      const result = await withScanner(endpoint => calibrateCard(endpoint, file));
      setCard(result); setCardState('idle');
    } catch (e) {
      setCard(null);
      setCardState(e instanceof ScanError && ['invalid-image', 'too-large', 'unsupported'].includes(e.code) ? 'failed' : 'offline');
    }
  }
  const bad = Object.entries(errors).some(([k, v]) => v && (k !== 'field' || mode === 'estimate'));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (bad || busy) {
      requestAnimationFrame(() => (document.querySelector('.rl-setup [aria-invalid="true"]') as HTMLElement | null)?.focus());
      return;
    }
    setBusy(true);
    rememberLimits(lim);
    rememberMachines(machineList);
    const now = Date.now();
    const scale: RollScale = mode === 'card' && card
      ? { mode: 'card', frameMm: card.frame_mm, relUncertainty: card.rel_uncertainty, calibratedAt: now }
      : mode === 'weave' ? {
        mode: 'weave', endsPerInch: ends.trim() ? num(ends) : undefined, picksPerInch: picks.trim() ? num(picks) : undefined,
        ...(rough.trim() ? { approxWidthMm: num(rough) * 10 } : {}),
      }
      : { mode: 'estimate' };
    const roll: Roll = {
      id: newId(), sample: false, rollNo: rollNo.trim(), fabric: fabric.trim(), lengthM: num(length), width: num(width), widthUnit: unit,
      // The estimate stays as the fallback for a photo whose threads cannot be counted.
      fieldCm: errors.field ? 30 : num(field), limits: lim, inspectedM: null, status: 'open', inspector, createdAt: now, updatedAt: now, finishedAt: null,
      stops: [], defects: [], scale, machines: machineList, ...(lot ? { lot } : {}), ...(faultFabric ? { faultFabric } : {}),
    };
    await saveRoll(roll);
    go(`#rolls/${roll.id}`, true);
  }
  const err = (k: keyof typeof errors) => tried && errors[k];
  const field_ = (k: 'rollNo' | 'fabric' | 'length' | 'width' | 'field', label: string, value: string, set: (v: string) => void, opts: { decimal?: boolean; placeholder?: string; hint?: string; error?: string } = {}) => (
    <label className="rl-field">
      <span>{label}</span>
      <input value={value} onChange={e => set(e.target.value)} inputMode={opts.decimal ? 'decimal' : undefined} dir={opts.decimal ? 'ltr' : 'auto'}
        placeholder={opts.placeholder} aria-invalid={k !== 'fabric' && err(k) ? true : undefined} autoComplete="off"
        aria-describedby={opts.hint ? `rl-${k}-hint` : undefined} />
      {opts.hint && <small id={`rl-${k}-hint`}>{opts.hint}</small>}
      {k !== 'fabric' && err(k) && opts.error && <small className="rl-error">{opts.error}</small>}
    </label>
  );
  return (
    <form className="rl-setup" onSubmit={e => void submit(e)} noValidate>
      <SubHeader t={t} back={() => go('#rolls')} backLabel={t('All rolls', 'تمام رول')} title={t('New roll', 'نیا رول')} />
      <div className="rl-setup-intro">
        <h2>{t('Score a whole roll', 'پورے رول کا اسکور')}</h2>
        <p>{t('The AI marks each spot. You name the fault and confirm the points. TexPilot does the sums and the grade.', 'اے آئی ہر جگہ نشان لگاتا ہے۔ آپ خرابی کا نام اور پوائنٹس کی تصدیق کرتے ہیں۔ حساب اور گریڈ ٹیکس پائلٹ کرتا ہے۔')}</p>
      </div>
      <section className="rl-card rl-form">
        {field_('rollNo', t('Roll number', 'رول نمبر'), rollNo, setRollNo, { placeholder: '1042', error: t('Enter the roll number.', 'رول نمبر لکھیں۔') })}
        {field_('fabric', t('Fabric', 'کپڑا'), fabric, setFabric, { placeholder: t('Denim 3/1', 'ڈینم 3/1') })}
        <div className="rl-form-row">
          {field_('length', t('Length (m)', 'لمبائی (میٹر)'), length, setLength, { decimal: true, placeholder: '212', error: t('Enter the length in metres.', 'لمبائی میٹر میں لکھیں۔') })}
          <div className="rl-field">
            <label htmlFor="rl-width">{t('Cuttable width', 'قابلِ کٹائی چوڑائی')}</label>
            <div className="rl-width" dir="ltr">
              <input id="rl-width" value={width} onChange={e => setWidth(e.target.value)} inputMode="decimal" placeholder={unit === 'in' ? '58' : '147'}
                aria-invalid={err('width') ? true : undefined} autoComplete="off" />
              <span className="rl-seg" role="group" aria-label={t('Width unit', 'چوڑائی کی اکائی')}>
                <button type="button" aria-pressed={unit === 'in'} onClick={() => setUnit('in')}>{t('in', 'انچ')}</button>
                <button type="button" aria-pressed={unit === 'cm'} onClick={() => setUnit('cm')}>{t('cm', 'سم')}</button>
              </span>
            </div>
            {err('width') && <small className="rl-error">{t('Enter the width.', 'چوڑائی لکھیں۔')}</small>}
          </div>
        </div>
      </section>
      {faultChoices.length > 0 && (
        <FabricChoice t={t} id="rl-fault-fabric" choices={faultChoices} chosen={faultFabric} onPick={pickFault}
          note={t('Auto lets the scanner choose. Pick the one that matches this roll.', 'خودکار میں اسکینر خود چنتا ہے۔ اس رول سے ملتا ہوا چنیں۔')} />
      )}
      <LotPicker t={t} value={lot} onChange={setLot} />
      <fieldset className="rl-card rl-scale">
        <legend className="rl-scale-title">{t('How photos get their size', 'تصاویر کا سائز کیسے ملے')}</legend>
        <p className="rl-scale-sub">{t('TexPilot turns each mark into centimetres with this. You can skip it and estimate.', 'ٹیکس پائلٹ اسی سے ہر نشان کو سینٹی میٹر میں بدلتا ہے۔ چاہیں تو اندازہ لگا لیں۔')}</p>
        {([
          ['card', t('Printed card', 'پرنٹ شدہ کارڈ'), t('One photo of the card on the cloth. Most exact.', 'کپڑے پر کارڈ کی ایک تصویر۔ سب سے درست۔')],
          ['weave', t('Thread counts', 'دھاگوں کی گنتی'), t('Ends and picks per inch from the spec sheet. No card.', 'اسپیک شیٹ سے فی انچ تانا اور بانا۔ کارڈ کے بغیر۔')],
          ['estimate', t('Estimate', 'اندازہ'), t('How much cloth one photo shows.', 'ایک تصویر میں کتنا کپڑا آتا ہے۔')],
        ] as const).map(([k, label, hint]) => (
          <label key={k} className="rl-scale-opt" data-on={mode === k || undefined}>
            <input type="radio" name="rl-scale" value={k} checked={mode === k} onChange={() => setMode(k)} />
            <span className="rl-scale-text"><strong>{label}</strong><small>{hint}</small></span>
          </label>
        ))}
        {mode === 'card' && (
          <div className="rl-scale-body">
            {card ? (
              <p className="rl-scale-done"><Check size={17} aria-hidden="true" />
                <span>{t('Calibrated. One photo covers', 'کیلیبریٹ ہو گیا۔ ایک تصویر میں')} <bdi dir="ltr">{fmtM(card.frame_mm[0] / 10)} × {fmtM(card.frame_mm[1] / 10)} cm</bdi>{t('.', '۔')} {t('Keep the phone at this height.', 'فون اسی اونچائی پر رکھیں۔')}</span>
              </p>
            ) : <p className="sc-hint">{t('Lay the TexPilot card flat on the cloth, hold the phone where you will take every photo, and take one picture.', 'ٹیکس پائلٹ کارڈ کپڑے پر سیدھا رکھیں، فون اسی جگہ رکھیں جہاں سے ہر تصویر لیں گے، اور ایک تصویر لیں۔')}</p>}
            <label className={`sc-pill ${card ? 'is-pale' : 'is-ink'} sc-file${cardState === 'busy' ? ' is-disabled' : ''}`}>
              {cardState === 'busy' ? <LoaderCircle size={18} className="spin" aria-hidden="true" /> : <Camera size={18} aria-hidden="true" />}
              {cardState === 'busy' ? t('Measuring the card…', 'کارڈ ناپا جا رہا ہے…') : card ? t('Take the card photo again', 'کارڈ کی تصویر دوبارہ لیں') : t('Take the card photo', 'کارڈ کی تصویر لیں')}
              <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={cardState === 'busy'}
                aria-label={t('Photo of the printed card on the cloth', 'کپڑے پر پرنٹ شدہ کارڈ کی تصویر')}
                onChange={e => { const f = e.target.files?.[0]; if (f) void takeCard(f); e.target.value = ''; }} />
            </label>
            {cardState === 'failed' && <p className="rl-error" role="alert">{t('The card was not found in that photo. Lay it flat in good light, square to the camera, and try again.', 'اس تصویر میں کارڈ نہیں ملا۔ اسے اچھی روشنی میں سیدھا، کیمرے کے سامنے رکھ کر دوبارہ کوشش کریں۔')}</p>}
            {cardState === 'offline' && <p className="rl-error" role="alert">{t('TexPilot could not be reached to measure the card. Use thread counts or the estimate for now.', 'کارڈ ناپنے کے لیے ٹیکس پائلٹ سے رابطہ نہیں ہو سکا۔ ابھی دھاگوں کی گنتی یا اندازہ استعمال کریں۔')}</p>}
            {err('card') && cardState === 'idle' && <p className="rl-error">{t('Take the card photo first.', 'پہلے کارڈ کی تصویر لیں۔')}</p>}
          </div>
        )}
        {mode === 'weave' && (
          <div className="rl-scale-body">
            <div className="rl-form-row is-even" dir="ltr">
              <label className="rl-field">
                <span>{t('Ends per inch', 'فی انچ تانا')}</span>
                <input inputMode="decimal" value={ends} onChange={e => setEnds(e.target.value)} placeholder="72" aria-invalid={err('weave') ? true : undefined} />
              </label>
              <label className="rl-field">
                <span>{t('Picks per inch', 'فی انچ بانا')}</span>
                <input inputMode="decimal" value={picks} onChange={e => setPicks(e.target.value)} placeholder="48" aria-invalid={err('weave') ? true : undefined} />
              </label>
            </div>
            {err('weave') && <p className="rl-error">{t('Enter the ends or picks per inch, between 10 and 400.', 'فی انچ تانا یا بانا لکھیں، 10 سے 400 کے درمیان۔')}</p>}
            <label className="rl-field">
              <span>{t('Rough photo width (cm)', 'تصویر کی اندازاً چوڑائی (سینٹی میٹر)')}</span>
              <input inputMode="decimal" dir="ltr" value={rough} onChange={e => setRough(e.target.value)} placeholder="60" autoComplete="off"
                aria-invalid={err('rough') ? true : undefined} aria-describedby="rl-rough-hint" />
              <small id="rl-rough-hint">{t('How wide the photo covers on the cloth, roughly. A tape-measure guess is fine.', 'تصویر میں کپڑا تقریباً کتنا چوڑا آتا ہے۔ فیتے سے لگایا اندازہ کافی ہے۔')}</small>
              {err('rough') && <small className="rl-error">{t('Between 1 and 1000 cm, or leave it empty.', '1 سے 1000 سینٹی میٹر کے درمیان، یا خالی چھوڑ دیں۔')}</small>}
            </label>
            <p className="sc-hint">{t('Each photo measures its own size from the threads. Give both for a checked answer. Woven cloth only.', 'ہر تصویر دھاگوں سے اپنا سائز خود ناپتی ہے۔ پکے جواب کے لیے دونوں لکھیں۔ صرف بُنا ہوا کپڑا۔')}</p>
          </div>
        )}
        {mode === 'estimate' && <div className="rl-scale-body">
        {field_('field', t('One photo covers about (cm across)', 'ایک تصویر میں تقریباً کتنا کپڑا (سینٹی میٹر چوڑائی)'), field, setField, {
            decimal: true, hint: t('Used to estimate each fault’s size from its box. You still confirm the points.', 'اس سے ہر خرابی کا سائز اندازاً نکلتا ہے۔ پوائنٹس کی تصدیق آپ ہی کرتے ہیں۔'),
            error: t('Between 5 and 300 cm.', '5 سے 300 سینٹی میٹر کے درمیان۔'),
          })}
        </div>}
        <p className="rl-scale-sub">{t('For TexPilot’s grade, each photo should show the full width, edge to edge.', 'ٹیکس پائلٹ کے گریڈ کے لیے ہر تصویر میں پوری چوڑائی، کنارے سے کنارے تک، ہونی چاہیے۔')}</p>
      </fieldset>
      <details className="sc-row-details rl-machines-box" open={err('machines') || undefined}>
        <summary className="sc-row">
          <span className="sc-row-icon" aria-hidden="true"><Cog size={19} /></span>
          <span className="sc-row-text">
            <strong>{t('Rollers on the line', 'لائن کے رولر')}</strong>
            <small>{machineList.length ? machineList.map(m => m.name).join(', ') : t('Optional. Names a roller when a fault repeats.', 'اختیاری۔ خرابی دہرائے تو رولر کا نام بتاتا ہے۔')}</small>
          </span>
          <ChevronDown size={20} className="sc-row-chevron" aria-hidden="true" />
        </summary>
        <div className="sc-row-body rl-machines">
          {machines.map((m, i) => (
            <div key={i} className="rl-machine">
              <label className="rl-field">
                <span>{t('Name', 'نام')}</span>
                <input value={m.name} placeholder={t('Roller 3', 'رولر 3')} onChange={e => setMachines(machines.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
              </label>
              <label className="rl-field">
                <span>{t('Round (mm)', 'گولائی (ملی میٹر)')}</span>
                <input inputMode="decimal" dir="ltr" value={m.mm} placeholder="314" aria-invalid={err('machines') && m.mm.trim() !== '' && !(num(m.mm) >= 20) ? true : undefined}
                  onChange={e => setMachines(machines.map((x, j) => j === i ? { ...x, mm: e.target.value } : x))} />
              </label>
              <button type="button" className="sc-icon is-small" onClick={() => setMachines(machines.filter((_, j) => j !== i))} aria-label={t(`Remove ${m.name || 'this roller'}`, `${m.name || 'یہ رولر'} ہٹائیں`)}>
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          ))}
          <button type="button" className="rl-link" onClick={() => setMachines([...machines, { name: '', mm: '' }])}>
            <Plus size={16} aria-hidden="true" />{t('Add a roller', 'رولر شامل کریں')}
          </button>
          <p className="sc-hint">{t('The distance round each roller, drum or cylinder. A fault that repeats at that distance is traced to it.', 'ہر رولر، ڈرم یا سلنڈر کی گولائی کا فاصلہ۔ جو خرابی اسی فاصلے پر دہرائے، اسی سے جوڑی جاتی ہے۔')}</p>
          {err('machines') && <p className="rl-error">{t('Give each roller a name and its distance round, 20 to 20,000 mm.', 'ہر رولر کا نام اور گولائی لکھیں، 20 سے 20,000 ملی میٹر۔')}</p>}
        </div>
      </details>
      <details className="sc-row-details rl-limits" open={err('limits') || undefined}>
        <summary className="sc-row">
          <span className="sc-row-icon rl-grade-icon" aria-hidden="true">A</span>
          <span className="sc-row-text">
            <strong>{t("Buyer's limit", 'خریدار کی حد')}</strong>
            <small><bdi dir="ltr">{validLimits(lim) ? limitsText(lim, t) : '—'}</bdi> {t('points / 100 yd²', 'پوائنٹس / 100 مربع گز')}</small>
          </span>
          <ChevronDown size={20} className="sc-row-chevron" aria-hidden="true" />
        </summary>
        <div className="sc-row-body">
          <div className="rl-limit-row" dir="ltr">
            {(['a', 'b', 'c'] as const).map(k => (
              <label key={k} className="rl-field">
                <span>{k.toUpperCase()} ≤</span>
                <input inputMode="decimal" value={limits[k]} onChange={e => setLimits({ ...limits, [k]: e.target.value })} aria-invalid={err('limits') ? true : undefined} />
              </label>
            ))}
          </div>
          <p className="sc-hint">{t('The buyer sets the pass mark. Above C the roll is rejected. A should be below B, and B below C.', 'پاس کی حد خریدار طے کرتا ہے۔ C سے اوپر رول مسترد ہے۔ A کو B سے کم اور B کو C سے کم ہونا چاہیے۔')}</p>
        </div>
      </details>
      <div className="sc-actions">
        <button type="submit" className="sc-pill is-ink is-wide" disabled={busy}>{t('Start inspecting', 'جانچ شروع کریں')}</button>
      </div>
      {tried && bad && <p className="rl-error is-center" role="alert">{t('Check the marked fields.', 'نشان زد خانے چیک کریں۔')}</p>}
    </form>
  );
}
