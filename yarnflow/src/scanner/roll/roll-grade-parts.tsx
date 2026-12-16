import type { CSSProperties } from 'react';
import { CloudOff, Cog, LoaderCircle, RotateCcw, Ruler, Sparkles, Smartphone } from 'lucide-react';
import type { RollDefectWire, RollFinding, RollReportWire } from '../scanner-client';
import type { MapItem } from './RollMap';
import { ticks } from './roll-report-pdf';
import { GradeDisc } from './roll-parts';
import type { GradeLimits } from './roll-score';
import type { ServerGrade } from './roll-store';
import { fmtM, TYPE_EN, TYPE_UR } from './roll-summary';
import {
  findingText, lettersFor, machineFindings, pct, scatteredCount, span, verdictWord,
  type Coverage, type GradeState,
} from './roll-grade';

type T = (en: string, ur?: string) => string;
export type Source = 'server' | 'phone';

/** Which count the screen shows: TexPilot's grade from the server, or the inspector's count on this phone. */
export function SourceSwitch({ t, source, onSource }: { t: T; source: Source; onSource: (s: Source) => void }) {
  return (
    <div className="rl-source" role="group" aria-label={t('Which grade to show', 'کون سا گریڈ دکھائیں')}>
      <button type="button" aria-pressed={source === 'server'} onClick={() => onSource('server')}>
        <Sparkles size={16} aria-hidden="true" />{t('Graded by TexPilot', 'ٹیکس پائلٹ کا گریڈ')}
      </button>
      <button type="button" aria-pressed={source === 'phone'} onClick={() => onSource('phone')}>
        <Smartphone size={16} aria-hidden="true" />{t('Counted on this phone', 'اس فون پر گنا گیا')}
      </button>
    </div>
  );
}

/** One quiet line under the phone's count saying why TexPilot's grade is not showing. */
export function GradeNote({ t, state, grade, retry }: { t: T; state: GradeState; grade: ServerGrade | null; retry?: () => void }) {
  if (state === 'grading') return <p className="rl-source-note" role="status"><LoaderCircle size={15} className="spin" aria-hidden="true" />{t('TexPilot is grading the roll…', 'ٹیکس پائلٹ رول کو گریڈ کر رہا ہے…')}</p>;
  if (state === 'offline') return (
    <p className="rl-source-note" role="status"><CloudOff size={15} aria-hidden="true" />
      {t('Counted on this phone. TexPilot could not be reached for its grade.', 'اس فون پر گنا گیا۔ گریڈ کے لیے ٹیکس پائلٹ سے رابطہ نہیں ہو سکا۔')}
      {retry && <button type="button" className="rl-source-retry" onClick={retry}>{t('Try again', 'دوبارہ کوشش')}</button>}
    </p>
  );
  if (grade?.report.grade.verdict === 'INSUFFICIENT_COVERAGE') return null;
  if (!grade) return <p className="rl-source-note"><Smartphone size={15} aria-hidden="true" />{t('Counted on this phone', 'اس فون پر گنا گیا')}</p>;
  return null;
}

/** TexPilot's grade in the score card's place: the verdict, points as a range and where it sits in the bands. */
export function ServerScoreCard({ t, grade, limits }: { t: T; grade: ServerGrade; limits: GradeLimits }) {
  const g = grade.report.grade;
  const waiting = g.verdict === 'INSUFFICIENT_COVERAGE';
  const [lo, hi] = g.points_per_100;
  const letters = lettersFor(g.points_per_100, limits);
  const top = Math.max(limits.c * 1.25, hi * 1.05);
  const pos = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  const bands: [string, number, number][] = [['A', 0, limits.a], ['B', limits.a, limits.b], ['C', limits.b, limits.c], ['R', limits.c, top]];
  return (
    <section className="rl-score is-server" data-verdict={g.verdict} aria-label={t('TexPilot grade', 'ٹیکس پائلٹ کا گریڈ')}>
      <div className="rl-score-main">
        <div className="rl-score-figure" aria-live="polite">
          <p className="rl-score-label">{grade.sampleFrames ? t('Graded by TexPilot · sample', 'ٹیکس پائلٹ کا گریڈ · نمونہ') : t('Graded by TexPilot', 'ٹیکس پائلٹ کا گریڈ')}</p>
          <p className="rl-verdict-word">{verdictWord(g.verdict, t)}</p>
          {waiting ? (
            <p className="rl-score-unit">{t(`${pct(g.coverage)} of the roll photographed. TexPilot grades once 95% is photographed.`, `رول کا ${pct(g.coverage)} تصویر میں۔ 95% ہونے پر ٹیکس پائلٹ گریڈ دیتا ہے۔`)}</p>
          ) : (
            <>
              <p className="rl-verdict-points"><bdi dir="ltr">{span(g.points)}</bdi> {t('points', 'پوائنٹس')}</p>
              <p className="rl-score-unit"><bdi dir="ltr">{span([lo, hi], 1)}</bdi> {t('/ 100 yd²', '/ 100 مربع گز')} · {t(`${pct(g.coverage)} photographed`, `${pct(g.coverage)} تصویر میں`)}</p>
            </>
          )}
        </div>
        {!waiting && (
          <div className="rl-score-grade">
            <GradeDisc grade={letters[1]} t={t} />
            <small>{letters[0] === letters[1] ? t('Grade', 'گریڈ') : t(`Grade ${letters[0]} or ${letters[1]}`, `گریڈ ${letters[0]} یا ${letters[1]}`)}</small>
          </div>
        )}
      </div>
      {!waiting && (
        <div className="rl-bands" dir="ltr" aria-hidden="true">
          {bands.map(([b, from, to]) => (
            <span key={b} data-band={b} data-on={letters.includes(b as never) || undefined} style={{ left: pos(from), width: `calc(${pos(to)} - ${pos(from)})` } as CSSProperties}>
              <em>{b === 'R' ? '' : b}</em>
            </span>
          ))}
          <b className="rl-bands-range" style={{ left: pos(lo), width: `max(20px, calc(${pos(hi)} - ${pos(lo)}))` }} />
        </div>
      )}
      <p className="rl-score-foot">
        <span>{t(`Pass up to ${fmtM(g.acceptance_points)} points / 100 yd² (buyer’s limit C)`, `${fmtM(g.acceptance_points)} پوائنٹس / 100 مربع گز تک پاس (خریدار کی حد C)`)}</span>
        {!waiting && g.verdict === 'BORDERLINE' && <span>{t('The limit falls inside the range: measure the marked faults with a tape.', 'حد اس رینج کے اندر ہے: نشان زد خرابیاں فیتے سے ناپیں۔')}</span>}
      </p>
    </section>
  );
}

/** The roll as a bar: what has been photographed edge to edge, gaps in between, and photos to take again. */
export function CoverageCard({ t, coverage, onGo, state }: { t: T; coverage: Coverage; onGo?: (metre: number) => void; state?: GradeState }) {
  const { lengthM, frames, gaps } = coverage;
  const at = (m: number) => `${(Math.min(Math.max(m, 0), lengthM) / Math.max(0.001, lengthM)) * 100}%`;
  const wide = (a: number, b: number) => `calc(${at(b)} - ${at(a)})`;
  const furthest = frames.reduce((m, f) => Math.max(m, f.end), 0);
  // A gap before the furthest photo is a hole to fill; the stretch after it is simply not done yet.
  const holes = gaps.filter(g => g.start < furthest - 0.01).map(g => ({ start: g.start, end: Math.min(g.end, furthest) }));
  const reshoot = frames.filter(f => f.state === 'reshoot');
  const todo: { kind: 'reshoot' | 'gap'; start: number; end: number }[] = [
    ...reshoot.map(f => ({ kind: 'reshoot' as const, start: f.start, end: f.end })),
    ...holes.filter(h => !reshoot.some(r => r.start <= h.start + 0.05 && r.end >= h.end - 0.05)).map(h => ({ kind: 'gap' as const, ...h })),
  ].sort((a, b) => a.start - b.start);
  const mid = (a: number, b: number) => Math.round(((a + b) / 2) * 10) / 10;
  return (
    <section className="rl-card rl-cover" aria-labelledby="rl-cover-title">
      <div className="rl-card-head">
        <h3 id="rl-cover-title">{t('Photographed', 'تصویر میں')}</h3>
        <small>
          {state === 'grading' && <LoaderCircle size={13} className="spin" aria-hidden="true" />}
          <bdi dir="ltr">{pct(coverage.share)}</bdi> {t('of the roll', 'رول کا')}
          {todo.length > 0 && <> · {t(`${todo.length} to fill`, `${todo.length} بھرنے ہیں`)}</>}
        </small>
      </div>
      <div className="rl-cover-strip" dir="ltr" role="img"
        aria-label={t(`${pct(coverage.share)} of ${fmtM(lengthM)} m photographed edge to edge; ${holes.length} gaps; ${reshoot.length} photos to take again`,
          `${fmtM(lengthM)} میٹر میں سے ${pct(coverage.share)} کنارے سے کنارے تک تصویر میں؛ ${holes.length} خالی جگہیں؛ ${reshoot.length} تصاویر دوبارہ لینی ہیں`)}>
        <span className="rl-cover-track" />
        {holes.map((h, i) => <span key={`h${i}`} className="rl-cover-gap" style={{ left: at(h.start), width: wide(h.start, h.end) }} />)}
        {frames.map(f => <span key={f.id} className="rl-cover-frame" data-state={f.state} style={{ left: at(f.start), width: wide(f.start, f.end) }} />)}
        {reshoot.map(f => <span key={`r${f.id}`} className="rl-cover-pin" style={{ left: at((f.start + f.end) / 2) }}><RotateCcw size={11} strokeWidth={3} /></span>)}
      </div>
      <div className="rl-map-ticks" aria-hidden="true" dir="ltr">
        {ticks(lengthM).map(m => <span key={m} style={{ left: at(m) }}>{fmtM(m)} m</span>)}
      </div>
      <ul className="rl-cover-key" aria-hidden="true">
        <li data-k="ok">{t('Photographed', 'تصویر میں')}</li>
        <li data-k="gap">{t('Gap', 'خالی')}</li>
        <li data-k="reshoot">{t('Take again', 'دوبارہ لیں')}</li>
      </ul>
      {coverage.narrow && (
        <p className="rl-cover-note"><Ruler size={15} aria-hidden="true" />
          <span>{t(`Each photo shows about ${fmtM(coverage.narrow.acrossCm)} of ${fmtM(coverage.narrow.widthCm)} cm across. For TexPilot to grade the roll, each photo should show the full width, edge to edge.`,
            `ہر تصویر میں ${fmtM(coverage.narrow.widthCm)} میں سے تقریباً ${fmtM(coverage.narrow.acrossCm)} سینٹی میٹر چوڑائی ہے۔ ٹیکس پائلٹ کے گریڈ کے لیے ہر تصویر میں پوری چوڑائی، کنارے سے کنارے تک، ہونی چاہیے۔`)}</span>
        </p>
      )}
      {todo.length > 0 && (
        <ul className="rl-cover-todo" aria-label={t('Stretches to photograph again', 'دوبارہ تصویر لینے کی جگہیں')}>
          {todo.slice(0, 4).map((x, i) => {
            const text = x.kind === 'reshoot'
              ? t(`Take again at ${fmtM(mid(x.start, x.end))} m`, `${fmtM(mid(x.start, x.end))} میٹر پر دوبارہ لیں`)
              : t(`Gap ${fmtM(x.start)}–${fmtM(x.end)} m`, `خالی ${fmtM(x.start)}–${fmtM(x.end)} میٹر`);
            return (
              <li key={i}>
                {onGo ? (
                  <button type="button" className="rl-cover-go" data-kind={x.kind} onClick={() => onGo(mid(x.start, x.end))}
                    aria-label={t(`${text}. Set the next photo to ${fmtM(mid(x.start, x.end))} m`, `${text}۔ اگلی تصویر ${fmtM(mid(x.start, x.end))} میٹر پر رکھیں`)}>
                    {x.kind === 'reshoot' ? <RotateCcw size={15} aria-hidden="true" /> : <span className="rl-cover-dot" aria-hidden="true" />}<bdi>{text}</bdi>
                  </button>
                ) : <span className="rl-cover-go is-static" data-kind={x.kind}>{x.kind === 'reshoot' ? <RotateCcw size={15} aria-hidden="true" /> : <span className="rl-cover-dot" aria-hidden="true" />}<bdi>{text}</bdi></span>}
              </li>
            );
          })}
          {todo.length > 4 && <li className="rl-cover-more">{t(`+ ${todo.length - 4} more`, `+ ${todo.length - 4} مزید`)}</li>}
        </ul>
      )}
    </section>
  );
}

const wireType = (type: string | null | undefined, t: T) => {
  const k = type as keyof typeof TYPE_EN | undefined;
  return k && k in TYPE_EN ? t(TYPE_EN[k], TYPE_UR[k]) : null;
};
export const defectMetre = (d: RollDefectWire) => (d.box_mm[1] + d.box_mm[3]) / 2000;

export function serverDefectName(d: RollDefectWire, t: T) {
  return wireType(d.type, t) ?? (d.full_width ? t('Across the full width', 'پوری چوڑائی میں') : d.continuous ? t('Running fault', 'لمبی خرابی') : t('Fault', 'خرابی'));
}

/** TexPilot's defects as dots: placed by their mm position, sized by their higher points. */
export function serverItems(report: RollReportWire, t: T): MapItem[] {
  return report.defects.map(d => ({ id: d.defect_id, metre: defectMetre(d), points: d.points[1], pointsText: span(d.points), name: serverDefectName(d, t) }));
}

/** Machine findings: the likely machine, the evidence in plain words, and what to check. Tapping one lights up
 * the defects it explains on the map. */
export function FindingCards({ t, report, active, onActive }: { t: T; report: RollReportWire; active: RollFinding | null; onActive: (f: RollFinding | null) => void }) {
  const list = machineFindings(report);
  const rest = scatteredCount(report);
  if (!list.length && !rest) return null;
  return (
    <section className="rl-findings" aria-labelledby="rl-findings-title">
      <h3 id="rl-findings-title" className="rl-findings-title">{t('What the pattern points to', 'پیٹرن کس طرف اشارہ کرتا ہے')}</h3>
      {list.map((f, i) => {
        const text = findingText(f, t, report);
        const on = active === f;
        return (
          <button key={i} type="button" className="rl-finding" aria-pressed={on} data-kind={f.kind} onClick={() => onActive(on ? null : f)}>
            <span className="rl-finding-icon" aria-hidden="true"><Cog size={22} /></span>
            <span className="rl-finding-text">
              <strong>{text.title}</strong>
              <span className="rl-finding-detail"><bdi>{text.detail}</bdi></span>
              <small>{text.cause}</small>
              <span className="rl-finding-show">{on ? t('Shown on the map', 'نقشے پر دکھایا گیا') : t(`Show ${f.defect_ids.length} on the map`, `نقشے پر ${f.defect_ids.length} دکھائیں`)}</span>
            </span>
          </button>
        );
      })}
      {rest > 0 && <p className="rl-hint is-start">{t(`${rest} other faults show no machine pattern: likely yarn faults or dirt.`, `${rest} دیگر خرابیوں میں مشین کا پیٹرن نہیں: غالباً دھاگے کی خرابی یا میل۔`)}</p>}
      <p className="rl-hint is-start">{t('A likely cause, not a certainty. Confirm it at the machine.', 'ممکنہ وجہ، یقینی نہیں۔ مشین پر تصدیق کریں۔')}</p>
    </section>
  );
}

/** One of TexPilot's defects: where, how long (a range from the photo's scale), its points, and whether the
 * buyer's limit depends on it (then it wants a tape measure). */
export function ServerDefectRow({ t, d, number, borderline, onClick, pressed }: { t: T; d: RollDefectWire; number?: number; borderline: boolean; onClick?: () => void; pressed?: boolean }) {
  const len = d.length_mm.map(v => v / 10) as [number, number];
  const inner = (
    <>
      <span className="sc-thumb is-hand rl-srv-thumb" aria-hidden="true">{number ?? <Sparkles size={17} />}</span>
      <span className="sc-card-text">
        <strong>{serverDefectName(d, t)}</strong>
        <small>
          {t(`At ${fmtM(defectMetre(d))} m`, `${fmtM(defectMetre(d))} میٹر پر`)} · <bdi dir="ltr">{span(len, 1)} cm</bdi>
          {d.frames.length > 1 && <> · {t(`seen in ${d.frames.length} photos`, `${d.frames.length} تصاویر میں`)}</>}
        </small>
        {borderline && <span className="rl-measure">{t('Measure with a tape', 'فیتے سے ناپیں')}</span>}
      </span>
      <span className="sc-card-side"><strong dir="ltr">{span(d.points)}</strong><small>{t('points', 'پوائنٹس')}</small></span>
    </>
  );
  return onClick
    ? <button type="button" className="sc-card rl-srv" aria-pressed={pressed} onClick={onClick}>{inner}</button>
    : <div className="rl-map-detail rl-srv">{inner}</div>;
}
