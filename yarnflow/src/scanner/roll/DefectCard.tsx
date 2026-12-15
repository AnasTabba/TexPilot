import { useState, type CSSProperties } from 'react';
import { Check, Pencil, Undo2, X } from 'lucide-react';
import { CM_PER_INCH, DEFECT_TYPES, pointsFor, type DefectType, type Points } from './roll-score';
import type { Box, Defect, Stop } from './roll-store';
import { fmtM, TYPE_EN, TYPE_UR } from './roll-summary';

type T = (en: string, ur?: string) => string;

/** A round crop of the photo around one box (ratio is the photo's width / height). */
export function cropStyle(url: string, box: Box, ratio: number): CSSProperties {
  const side = Math.min(Math.max((box[2] - box[0]) * ratio, box[3] - box[1]) * 2.2, Math.min(ratio, 1));
  const w = Math.max(side / ratio, 0.04), h = Math.max(side, 0.04);
  const left = Math.min(Math.max((box[0] + box[2]) / 2 - w / 2, 0), 1 - w);
  const top = Math.min(Math.max((box[1] + box[3]) / 2 - h / 2, 0), 1 - h);
  return {
    backgroundImage: `url("${url}")`,
    backgroundSize: `${100 / w}% ${100 / h}%`,
    backgroundPosition: `${w >= 1 ? 50 : (left / (1 - w)) * 100}% ${h >= 1 ? 50 : (top / (1 - h)) * 100}%`,
  };
}

export const typeName = (type: DefectType | null, t: T) => type ? t(TYPE_EN[type], TYPE_UR[type]) : t('Unnamed', 'بے نام');

/** The suggestion for a size (cm, an estimate from the photo) and a type; 1 point when nothing is known. */
export function suggest(sizeCm: number | undefined, type: DefectType | null): Points {
  return sizeCm ? pointsFor(sizeCm / CM_PER_INCH, type) : type === 'hole' ? 2 : 1;
}

/** One defect to confirm: the inspector taps its type and confirms the points. Confirmed and dismissed defects
 * fold into a short row with Edit or Undo. */
export default function DefectCard({ t, defect, number, stop, lengthM, onChange, onRemove, highlight }: {
  t: T;
  defect: Defect;
  number: number;
  stop?: Stop;
  lengthM: number;
  onChange: (next: Defect) => void;
  /** Hand-added defects can be removed outright. */
  onRemove?: () => void;
  highlight?: boolean;
}) {
  const [type, setType] = useState<DefectType | null>(defect.type);
  const [points, setPoints] = useState<Points | null>(defect.status === 'confirmed' ? defect.points : null);
  const [metre, setMetre] = useState(String(defect.metre));
  const [size, setSize] = useState(defect.sizeCm ? fmtM(defect.sizeCm) : '');
  const hand = defect.source === 'hand';
  const sizeCm = hand ? (Number(size) > 0 ? Number(size) : undefined) : defect.sizeCm;
  const suggested = suggest(sizeCm, type);
  const chosen = points ?? suggested;
  const region = stop && defect.region !== undefined ? stop.regions[defect.region] : undefined;
  const metreNumber = Number(metre);
  const metreOk = metre.trim() !== '' && Number.isFinite(metreNumber) && metreNumber >= 0 && metreNumber <= lengthM;
  const id = `df-${defect.id}`;

  const thumb = region && stop
    ? <span className="sc-thumb" style={cropStyle(stop.photo, region.box, stop.ratio)} aria-hidden="true"><b>{number}</b></span>
    : <span className="sc-thumb is-hand" aria-hidden="true"><Pencil size={18} /><b>{number}</b></span>;

  if (defect.status !== 'open') {
    const dismissed = defect.status === 'dismissed';
    return (
      <div className={`rl-defect is-folded${dismissed ? ' is-dismissed' : ''}`} id={id} data-highlight={highlight || undefined}>
        {thumb}
        <span className="sc-card-text">
          <strong>{dismissed ? t('Not a fault', 'خرابی نہیں') : typeName(defect.type, t)}</strong>
          <small>
            {t(`At ${fmtM(defect.metre)} m`, `${fmtM(defect.metre)} میٹر پر`)}
            {!dismissed && defect.sizeCm ? <> · <bdi dir="ltr">~{fmtM(defect.sizeCm)} cm</bdi></> : ''}
            {!dismissed && <> · {defect.source === 'ai' ? t('AI mark', 'اے آئی نشان') : t('By hand', 'ہاتھ سے')}</>}
          </small>
        </span>
        {!dismissed && <span className="sc-card-side"><strong dir="ltr">{defect.points}</strong><small>{t('points', 'پوائنٹس')}</small></span>}
        <button type="button" className="sc-icon is-small" onClick={() => onChange({ ...defect, status: 'open' })}
          aria-label={dismissed ? t(`Undo: mark ${number} is a fault after all`, `واپس: نشان ${number} خرابی ہے`) : t(`Edit defect ${number}`, `خرابی ${number} میں ترمیم`)}>
          {dismissed ? <Undo2 size={18} aria-hidden="true" /> : <Pencil size={17} aria-hidden="true" />}
        </button>
      </div>
    );
  }

  return (
    <div className="rl-defect" id={id} data-highlight={highlight || undefined} role="group" aria-labelledby={`${id}-title`}>
      <div className="rl-defect-top">
        {thumb}
        <span className="sc-card-text">
          <strong id={`${id}-title`}>
            {hand ? t(`Defect ${number}, by hand`, `خرابی ${number}، ہاتھ سے`) : t(`Mark ${number}`, `نشان ${number}`)}
          </strong>
          <small>
            {hand
              ? t('No photo. Enter where it is and its size.', 'کوئی تصویر نہیں۔ جگہ اور سائز لکھیں۔')
              : <>{t(`At ${fmtM(defect.metre)} m`, `${fmtM(defect.metre)} میٹر پر`)}{sizeCm ? <> · {t(`about ${fmtM(sizeCm)} cm (estimate)`, `تقریباً ${fmtM(sizeCm)} سینٹی میٹر (اندازہ)`)}</> : null}</>}
          </small>
        </span>
        {hand && onRemove && (
          <button type="button" className="sc-icon is-small" onClick={onRemove} aria-label={t(`Remove defect ${number}`, `خرابی ${number} ہٹائیں`)}>
            <X size={18} aria-hidden="true" />
          </button>
        )}
      </div>

      {hand && (
        <div className="rl-defect-fields">
          <label className="rl-field">
            <span>{t('At (m)', 'مقام (میٹر)')}</span>
            <input inputMode="decimal" dir="ltr" value={metre} onChange={e => setMetre(e.target.value)} aria-invalid={!metreOk} />
          </label>
          <label className="rl-field">
            <span>{t('Size (cm)', 'سائز (سینٹی میٹر)')}</span>
            <input inputMode="decimal" dir="ltr" value={size} placeholder={t('Measured', 'ناپا ہوا')} onChange={e => setSize(e.target.value)} />
          </label>
        </div>
      )}

      <fieldset className="rl-types">
        <legend>{t('What is it?', 'یہ کیا ہے؟')}</legend>
        {DEFECT_TYPES.map(k => (
          <button key={k} type="button" aria-pressed={type === k} onClick={() => setType(k)}>{typeName(k, t)}</button>
        ))}
      </fieldset>

      <fieldset className="rl-points">
        <legend>{t('Points', 'پوائنٹس')}<small>{t(`Suggested ${suggested}`, `تجویز ${suggested}`)}</small></legend>
        <div dir="ltr">
          {([1, 2, 3, 4] as Points[]).map(p => (
            <button key={p} type="button" aria-pressed={chosen === p} data-suggested={p === suggested || undefined}
              aria-label={p === suggested ? t(`${p} points, suggested`, `${p} پوائنٹس، تجویز کردہ`) : t(`${p} points`, `${p} پوائنٹس`)}
              onClick={() => setPoints(p)}>{p}</button>
          ))}
        </div>
      </fieldset>

      <div className="rl-defect-actions">
        <button type="button" className="sc-pill is-ink is-small" disabled={!type || !metreOk}
          onClick={() => onChange({
            ...defect, type, points: chosen, suggested, sizeCm, status: 'confirmed',
            metre: hand ? metreNumber : defect.metre,
          })}>
          <Check size={17} aria-hidden="true" />
          {type ? t(`Confirm ${chosen} ${chosen === 1 ? 'point' : 'points'}`, `${chosen} پوائنٹس کی تصدیق`) : t('Pick the type first', 'پہلے قسم چنیں')}
        </button>
        {!hand && (
          <button type="button" className="sc-pill is-pale is-small" onClick={() => onChange({ ...defect, status: 'dismissed' })}>
            {t('Not a fault', 'خرابی نہیں')}
          </button>
        )}
      </div>
    </div>
  );
}
