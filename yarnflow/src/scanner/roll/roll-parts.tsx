import type { CSSProperties, ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import type { Grade, GradeLimits } from './roll-score';
import type { RollSummary } from './roll-summary';
import { fmt, fmtM } from './roll-summary';

type T = (en: string, ur?: string) => string;

/** "1 defect", "3 defects": a count with its noun, singular for one, in both languages. */
export function count(t: T, n: number, en: [string, string], ur: [string, string]) {
  return t(`${n} ${n === 1 ? en[0] : en[1]}`, `${n} ${n === 1 ? ur[0] : ur[1]}`);
}

/** Bring a card into view: a smooth glide, or a jump when the phone asks for less motion. */
export function bringIntoView(el: Element | null | undefined, block: ScrollLogicalPosition = 'start') {
  if (!el) return;
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block });
}

export function gradeWord(grade: Grade, t: T) {
  return grade === 'R' ? t('Reject', 'مسترد') : grade;
}

/** Back button, a centred title and an optional right-hand slot: the roll screens' own small header. */
export function SubHeader({ t, title, back, backLabel, end }: { t: T; title: ReactNode; back: () => void; backLabel?: string; end?: ReactNode }) {
  return (
    <div className="rl-head">
      <button type="button" className="sc-icon" onClick={back} aria-label={backLabel ?? t('Back', 'واپس')}>
        <ChevronLeft size={22} className="sc-flip" aria-hidden="true" />
      </button>
      <h2 className="rl-head-title">{title}</h2>
      <span className="rl-head-end">{end}</span>
    </div>
  );
}

export function SamplePill({ t }: { t: T }) {
  return <span className="rl-sample" title={t('Made from bundled sample photos. Not an actual inspection.', 'نمونے کی تصاویر سے بنا۔ اصل جانچ نہیں۔')}>{t('Sample', 'نمونہ')}</span>;
}

export function GradeDisc({ grade, t, size = 'big' }: { grade: Grade; t: T; size?: 'big' | 'small' }) {
  return (
    <span className="rl-grade" data-grade={grade} data-size={size}>
      <b>{gradeWord(grade, t)}</b>
    </span>
  );
}

export function limitsText(l: GradeLimits, t: T) {
  return t(`A ≤ ${fmtM(l.a)}, B ≤ ${fmtM(l.b)}, C ≤ ${fmtM(l.c)}`, `A ≤ ${fmtM(l.a)}, B ≤ ${fmtM(l.b)}, C ≤ ${fmtM(l.c)}`);
}

/** The live score in the draft style: one big number, the grade in a peach disc, and the buyer's bands as a strip
 * with a marker where the roll sits. */
export function ScoreCard({ t, s, limits, lengthM, open }: { t: T; s: RollSummary; limits: GradeLimits; lengthM: number; open: boolean }) {
  const top = Math.max(limits.c * 1.25, s.per100yd2 * 1.05);
  const pos = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  const bands: [string, number, number][] = [['A', 0, limits.a], ['B', limits.a, limits.b], ['C', limits.b, limits.c], ['R', limits.c, top]];
  return (
    <section className="rl-score" aria-label={t('Roll score', 'رول کا اسکور')}>
      <div className="rl-score-main">
        <div className="rl-score-figure" aria-live="polite">
          <p className="rl-score-label">{open ? t('Counted on this phone, so far', 'اس فون پر گنا گیا، اب تک') : t('Counted on this phone', 'اس فون پر گنا گیا')}</p>
          <p className="rl-score-number"><bdi dir="ltr">{fmt(s.per100yd2)}</bdi></p>
          <p className="rl-score-unit">{t('points / 100 yd²', 'پوائنٹس / 100 مربع گز')}{t(', ', '، ')}<bdi dir="ltr">{fmt(s.per100m2)}</bdi> {t('/ 100 m²', '/ 100 مربع میٹر')}</p>
        </div>
        <div className="rl-score-grade">
          <GradeDisc grade={s.grade} t={t} />
          <small>{t('Grade', 'گریڈ')}</small>
        </div>
      </div>
      <div className="rl-bands" dir="ltr" aria-hidden="true">
        {bands.map(([g, from, to]) => (
          <span key={g} data-band={g} data-on={g === s.grade || undefined} style={{ left: pos(from), width: `calc(${pos(to)} - ${pos(from)})` } as CSSProperties}>
            <em>{g === 'R' ? '' : g}</em>
          </span>
        ))}
        <i style={{ left: pos(s.per100yd2) }} />
      </div>
      <p className="rl-score-foot">
        <span>{t("Buyer's limit", 'خریدار کی حد')} <bdi dir="ltr">{limitsText(limits, t)}</bdi></span>
        <span>
          {t(`${s.points} ${s.points === 1 ? 'point' : 'points'} on ${fmtM(s.inspectedM)} m`, `${fmtM(s.inspectedM)} میٹر پر ${s.points} پوائنٹس`)}
          {s.cappedYards > 0 && <>, {t(`${s.rawPoints - s.points} over the 4-per-yard cap`, `${s.rawPoints - s.points} پوائنٹس 4 فی گز کی حد سے زائد`)}</>}
        </span>
      </p>
      {open && s.confirmed.length === 0 && <p className="rl-score-note">{t(`Counted over the full ${fmtM(lengthM)} m, so the grade only falls as faults are confirmed.`, `پورے ${fmtM(lengthM)} میٹر پر گنا جاتا ہے، اس لیے خرابیاں تصدیق ہونے پر ہی گریڈ گرتا ہے۔`)}</p>}
    </section>
  );
}
