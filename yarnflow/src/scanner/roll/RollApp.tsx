import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronRight, LoaderCircle, Plus, Sparkles } from 'lucide-react';
import { useLanguage } from '../../shared/i18n';
import RollSession from './RollSession';
import RollReport from './RollReport';
import { GradeDisc, limitsText, SamplePill, SubHeader } from './roll-parts';
import { validLimits, type GradeLimits } from './roll-score';
import { deleteRoll, getRoll, listRolls, newId, rememberLimits, saveRoll, savedLimits, type Roll } from './roll-store';
import { fmt, fmtM, summarize } from './roll-summary';
import { SAMPLE_ROLL } from './sample-roll';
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
      id: newId(), sample: true, ...SAMPLE_ROLL, limits: savedLimits(), inspectedM: null, status: 'open',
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
  useEffect(() => {
    let live = true;
    setMissing(false);
    if (!id) { setRoll(null); return; }
    if (roll?.id === id) return;
    void getRoll(id).then(r => { if (!live) return; setRoll(r); setMissing(!r); });
    return () => { live = false; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useCallback((next: Roll) => { setRoll(next); void saveRoll(next); }, []);

  let body;
  if (parts[0] === 'new') body = <RollSetup t={t} inspector={inspector} go={go} />;
  else if (parts[0] === 'sample') body = <p className="rl-loading"><LoaderCircle className="spin" size={20} aria-hidden="true" />{t('Opening the sample roll…', 'نمونے کا رول کھل رہا ہے…')}</p>;
  else if (id) {
    if (missing) body = <div className="rl-list"><SubHeader t={t} back={() => go('#rolls')} title={t('Roll not found', 'رول نہیں ملا')} /><p className="rl-empty">{t('This roll is not on this phone.', 'یہ رول اس فون پر نہیں۔')}</p></div>;
    else if (!roll || roll.id !== id) body = <p className="rl-loading"><LoaderCircle className="spin" size={20} aria-hidden="true" />{t('Opening the roll…', 'رول کھل رہا ہے…')}</p>;
    else if (parts[1] === 'report') body = <RollReport t={t} roll={roll} go={go} onDelete={() => { void deleteRoll(roll.id).then(() => go('#rolls', true)); }} />;
    else body = <RollSession key={roll.id} t={t} roll={roll} save={save} go={go} onSample={() => go('#rolls/sample')} />;
  } else body = <RollList t={t} go={go} language={language} />;
  return <div className="rl-app">{body}</div>;
}

function RollList({ t, go, language }: { t: T; go: (hash: string) => void; language: string }) {
  const [rolls, setRolls] = useState<Roll[] | null>(null);
  useEffect(() => { void listRolls().then(setRolls); }, []);
  const day = (time: number) => new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(time);
  return (
    <div className="rl-list">
      <SubHeader t={t} back={() => go('')} backLabel={t('Back to the scanner', 'اسکینر پر واپس')} title={t('Rolls', 'رول')} />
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
                    <span className="rl-roll-photo" style={photo ? { backgroundImage: `url("${photo}")` } : undefined} aria-hidden="true" />
                    <span className="rl-roll-text">
                      <strong><bdi>{t(`Roll ${r.rollNo}`, `رول ${r.rollNo}`)}</bdi>{r.fabric ? <> · <bdi>{r.fabric}</bdi></> : null}</strong>
                      <small>{day(r.updatedAt)} · {r.status === 'open' ? t('In progress', 'جاری') : t('Finished', 'مکمل')}</small>
                      <span className="rl-roll-facts">
                        <span><bdi dir="ltr">{fmtM(r.lengthM)} m</bdi></span>
                        <span>{t(`${s.confirmed.length} defects`, `${s.confirmed.length} خرابیاں`)}</span>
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
          <span className="sc-row-icon" aria-hidden="true"><Sparkles size={19} /></span>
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
  const [length, setLength] = useState('');
  const [width, setWidth] = useState('');
  const [unit, setUnit] = useState<'in' | 'cm'>('in');
  const [field, setField] = useState('30');
  const start = savedLimits();
  const [limits, setLimits] = useState({ a: String(start.a), b: String(start.b), c: String(start.c) });
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const num = (v: string) => Number(v.replace(',', '.'));
  const lim: GradeLimits = { a: num(limits.a), b: num(limits.b), c: num(limits.c) };
  const errors = {
    rollNo: !rollNo.trim(),
    length: !(num(length) > 0 && num(length) <= 5000),
    width: !(num(width) > 0 && num(width) <= (unit === 'in' ? 200 : 500)),
    field: !(num(field) >= 5 && num(field) <= 300),
    limits: !validLimits(lim),
  };
  const bad = Object.values(errors).some(Boolean);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (bad || busy) {
      requestAnimationFrame(() => (document.querySelector('.rl-setup [aria-invalid="true"]') as HTMLElement | null)?.focus());
      return;
    }
    setBusy(true);
    rememberLimits(lim);
    const now = Date.now();
    const roll: Roll = {
      id: newId(), sample: false, rollNo: rollNo.trim(), fabric: fabric.trim(), lengthM: num(length), width: num(width), widthUnit: unit,
      fieldCm: num(field), limits: lim, inspectedM: null, status: 'open', inspector, createdAt: now, updatedAt: now, finishedAt: null, stops: [], defects: [],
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
        {field_('field', t('One photo covers about (cm across)', 'ایک تصویر میں تقریباً کتنا کپڑا (سینٹی میٹر چوڑائی)'), field, setField, {
          decimal: true, hint: t('Used to estimate each fault’s size from its box. You still confirm the points.', 'اس سے ہر خرابی کا سائز اندازاً نکلتا ہے۔ پوائنٹس کی تصدیق آپ ہی کرتے ہیں۔'),
          error: t('Between 5 and 300 cm.', '5 سے 300 سینٹی میٹر کے درمیان۔'),
        })}
      </section>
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
