import { useEffect, useMemo, useState } from 'react';
import { Check, CloudUpload, Download, LoaderCircle, Pencil, QrCode, RefreshCw, Share2, Trash2 } from 'lucide-react';
import type { RollFinding } from '../scanner-client';
import RollMap, { defectItems } from './RollMap';
import { RollListen } from './RollListen';
import { RollLabelBox, type LabelGrade } from './RollLabel';
import { cropStyle, typeName } from './DefectCard';
import { count, GradeDisc, gradeWord, limitsText, SamplePill, SubHeader } from './roll-parts';
import type { Roll } from './roll-store';
import type { SaveRoll } from './roll-keeper';
import { fmt, fmtM, karachiDateTime, summarize } from './roll-summary';
import { rollPdfFile, shareRollFile } from './roll-share';
import { useRollSave } from './roll-sync';
import { coverageOf, findingText, lettersFor, pct, span, useServerGrade, verdictWord } from './roll-grade';
import { CoverageCard, FindingCards, GradeNote, LetterDisc, RepeatZoom, ServerDefectRow, serverItems, SourceSwitch, type Source } from './roll-grade-parts';

type T = (en: string, ur?: string) => string;

/** The finished roll: grade first, then the map, the defects and the report to share. `readOnly`: a roll saved to the
 * factory from another phone, opened here; it cannot be edited, reopened or deleted on this device. */
export default function RollReport({ t, roll, go, save, onDelete, inspector, readOnly = false }: {
  t: T; roll: Roll; go: (hash: string) => void; save: SaveRoll; onDelete: () => void; inspector: string; readOnly?: boolean;
}) {
  const s = useMemo(() => summarize(roll), [roll]);
  const { current: graded, state: gradeState, retry: regrade } = useServerGrade(roll, save, !readOnly);
  const [chosen, setChosen] = useState<Source | null>(null);
  const [finding, setFinding] = useState<RollFinding | null>(null);
  const serverReady = !!graded && graded.report.grade.verdict !== 'INSUFFICIENT_COVERAGE';
  const source: Source = graded ? (chosen ?? (serverReady ? 'server' : 'phone')) : 'phone';
  const coverage = useMemo(() => coverageOf(roll, graded), [roll, graded]);
  const report = graded?.report;
  const g = report?.grade;
  const letters = g ? lettersFor(g.points_per_100, roll.limits) : null;
  const [file, setFile] = useState<File | null>(null);
  const [pdfError, setPdfError] = useState(false);
  const [status, setStatus] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [labelOpen, setLabelOpen] = useState(false);

  // Build the PDF ahead of the tap: the share sheet needs the tap's user activation.
  useEffect(() => {
    let live = true;
    setFile(null); setPdfError(false);
    rollPdfFile(roll).then(f => { if (live) setFile(f); }).catch(() => { if (live) setPdfError(true); });
    return () => { live = false; };
  }, [roll]);

  async function share(download: boolean) {
    if (!file) return;
    const outcome = await shareRollFile(roll, file, download);
    setStatus(outcome === 'shared' ? t('Report shared.', 'رپورٹ شیئر ہو گئی۔')
      : outcome === 'downloaded' ? (download
        ? t(`Saved as ${file.name}.`, `${file.name} کے نام سے محفوظ ہو گئی۔`)
        : t(`This browser cannot share files, so the report was saved as ${file.name}.`, `یہ براؤزر فائل شیئر نہیں کر سکتا، اس لیے رپورٹ ${file.name} کے نام سے محفوظ ہو گئی۔`))
      : '');
  }

  const stopOf = (id?: string) => roll.stops.find(x => x.id === id);
  // The label carries the grade the report shows: TexPilot's range when that is on screen, the phone's count otherwise.
  const labelGrade: LabelGrade = source === 'server' && g && letters
    ? g.verdict === 'INSUFFICIENT_COVERAGE'
      ? { grade: '—', note: t('Not graded yet', 'ابھی گریڈ نہیں'), per100: span(g.points_per_100, 1) }
      : { grade: letters[0] === letters[1] ? gradeWord(letters[0], t) : `${gradeWord(letters[0], t)}/${gradeWord(letters[1], t)}`, note: g.verdict === 'PASS' ? '' : verdictWord(g.verdict, t), per100: span(g.points_per_100, 1) }
    : { grade: gradeWord(s.grade, t), note: '', per100: fmt(s.per100yd2) };
  const time = karachiDateTime(roll.finishedAt ?? roll.updatedAt);
  const comma = t(', ', '، ');
  return (
    <div className="rl-report">
      <SubHeader t={t} back={() => go(readOnly ? '#rolls' : `#rolls/${roll.id}`)} backLabel={readOnly ? t('All rolls', 'تمام رول') : t('Back to the roll', 'رول پر واپس')}
        title={t('Roll report', 'رول رپورٹ')} end={roll.sample ? <SamplePill t={t} /> : null} />

      <div className="rl-report-grid">
        <header className="rl-report-head">
          <p className="sc-meta">{t('Roll', 'رول')} <bdi>{roll.rollNo}</bdi>{roll.fabric ? <>{comma}<bdi>{roll.fabric}</bdi></> : null}{roll.lot ? <>{comma}{t('Batch', 'بیچ')} <bdi>{roll.lot.code}</bdi></> : null}{comma}<bdi dir="ltr" className="rl-nowrap">{time}</bdi>{roll.inspector ? <span className="rl-by">{comma}{t('inspected by', 'انسپکٹر')} <bdi>{roll.inspector}</bdi></span> : null}</p>
          {readOnly
            ? <p className="rl-save" data-state="saved"><Check size={16} aria-hidden="true" /><span>{t('Saved to the factory. Read-only on this device.', 'فیکٹری میں محفوظ۔ اس ڈیوائس پر صرف دیکھنے کے لیے۔')}</span></p>
            : <SaveLine t={t} roll={roll} inspector={inspector} />}
          {graded && <SourceSwitch t={t} source={source} onSource={v => { setChosen(v); setActive(null); setFinding(null); }} />}
          {source === 'server' && g && letters ? (
            <div className="rl-report-hero is-server" data-verdict={g.verdict}>
              <div className="rl-hero-text">
                <p className="rl-hero-source">{graded?.sampleFrames ? t('Graded by TexPilot, sample', 'ٹیکس پائلٹ کا گریڈ، نمونہ') : t('Graded by TexPilot', 'ٹیکس پائلٹ کا گریڈ')}</p>
                <h2 className="rl-hero-verdict">{verdictWord(g.verdict, t)}</h2>
                {g.verdict === 'INSUFFICIENT_COVERAGE'
                  ? <p className="rl-hero-line">{t(`${pct(g.coverage)} of the roll photographed. TexPilot grades once 95% is photographed.`, `رول کا ${pct(g.coverage)} تصویر میں۔ 95% ہونے پر ٹیکس پائلٹ گریڈ دیتا ہے۔`)}</p>
                  : <p className="rl-hero-line">
                      {letters[0] === letters[1] ? t(`Grade ${gradeWord(letters[0], t)}`, `گریڈ ${gradeWord(letters[0], t)}`) : t(`Grade ${gradeWord(letters[0], t)} or ${letters[1] === 'R' ? gradeWord(letters[1], t).toLowerCase() : letters[1]}`, `گریڈ ${gradeWord(letters[0], t)} یا ${gradeWord(letters[1], t)}`)}
                      {comma}<bdi dir="ltr">{span(g.points_per_100, 1)}</bdi> <span className="rl-nowrap">{t('points / 100 yd²', 'پوائنٹس / 100 مربع گز')}</span>
                    </p>}
              </div>
              {g.verdict !== 'INSUFFICIENT_COVERAGE' && <LetterDisc t={t} letters={letters} />}
            </div>
          ) : (
            <div className="rl-report-hero">
              <div className="rl-hero-text">
                <h2>
                  {s.grade === 'R'
                    ? t('Rejected. Over the buyer’s limit.', 'مسترد۔ خریدار کی حد سے زیادہ۔')
                    : <>{t('Grade', 'گریڈ')} <em>{gradeWord(s.grade, t)}</em></>}
                </h2>
                <p className="rl-hero-line"><bdi dir="ltr">{fmt(s.per100yd2)}</bdi> <span className="rl-nowrap">{t('points / 100 yd²', 'پوائنٹس / 100 مربع گز')}</span></p>
              </div>
              <GradeDisc grade={s.grade} t={t} />
            </div>
          )}
          {source === 'phone' && <GradeNote t={t} state={gradeState} grade={graded} retry={regrade} />}
          <RollListen roll={roll} report={source === 'server' && report ? report : null} />
          <dl className="rl-facts">
            <div><dt>{t('Length', 'لمبائی')}</dt><dd><bdi dir="ltr">{fmtM(roll.lengthM)} m</bdi></dd></div>
            <div><dt>{t('Width', 'چوڑائی')}</dt><dd><bdi dir="ltr">{fmtM(roll.width)} {roll.widthUnit}</bdi></dd></div>
            <div><dt>{t('Inspected', 'جانچا گیا')}</dt><dd><bdi dir="ltr">{fmtM(s.inspectedM)} m</bdi></dd></div>
            <div><dt>{t('Photos', 'تصاویر')}</dt><dd>{roll.stops.length}</dd></div>
            <div><dt>{t('Inspector', 'انسپکٹر')}</dt><dd><bdi>{roll.inspector || '—'}</bdi></dd></div>
            {roll.lot && <div><dt>{t('Stock batch', 'اسٹاک بیچ')}</dt><dd><bdi>{roll.lot.code}</bdi>{roll.lot.product ? <small>, <bdi>{roll.lot.product}</bdi></small> : null}</dd></div>}
          </dl>
          {roll.sample && <p className="rl-warn">{t('This is the sample roll. Its photos and marks were made in advance; it is not an actual inspection.', 'یہ نمونے کا رول ہے۔ اس کی تصاویر اور نشان پہلے سے بنے ہیں؛ یہ اصل جانچ نہیں۔')}</p>}
        </header>

        <div className="rl-report-body">
          {source === 'server' && report && g ? (
            <>
              <dl className="sc-tiles rl-range-tiles">
                <div><dt>{t('Per 100 yd²', 'فی 100 مربع گز')}</dt><dd dir="ltr">{span(g.points_per_100, 1)}</dd></div>
                <div><dt>{t('Points', 'پوائنٹس')}</dt><dd dir="ltr">{span(g.points)}</dd></div>
                <div><dt>{t('Photographed', 'تصویر میں')}</dt><dd dir="ltr">{pct(g.coverage)}</dd></div>
              </dl>
              <p className="rl-hint is-start">{t(`Pass up to ${fmtM(g.acceptance_points)} points / 100 yd²`, `${fmtM(g.acceptance_points)} پوائنٹس / 100 مربع گز تک پاس`)}{comma}<bdi dir="ltr">{fmtM(g.inspected_length_mm / 1000)} m</bdi> {t('inspected', 'جانچا گیا')}</p>
              <CoverageCard t={t} coverage={coverage} />
              <section className="rl-card" aria-labelledby="rl-rep-map">
                <div className="rl-card-head"><h3 id="rl-rep-map">{t('Along the roll', 'رول کے ساتھ ساتھ')}</h3><small>{count(t, report.defects.length, ['fault', 'faults'], ['خرابی', 'خرابیاں'])}</small></div>
                <RollMap t={t} lengthM={roll.lengthM} items={serverItems(report, t)} active={active} onActive={setActive}
                  highlight={finding?.defect_ids} highlightLabel={finding ? findingText(finding, t, report).title : undefined} />
                  {finding && <RepeatZoom t={t} report={report} finding={finding} />}
                <FindingCards t={t} report={report} active={finding} onActive={f => { setFinding(f); setActive(null); }} />
              </section>
              {report.defects.length > 0 && (
                <ul className="sc-cards" aria-label={t('Faults found by TexPilot', 'ٹیکس پائلٹ کو ملنے والی خرابیاں')}>
                  {[...report.defects].sort((a, b) => a.box_mm[1] - b.box_mm[1]).map((d, i) => (
                    <li key={d.defect_id}>
                      <ServerDefectRow t={t} d={d} number={i + 1} borderline={report.borderline_defects.includes(d.defect_id)}
                        pressed={active === d.defect_id || !!finding?.defect_ids.includes(d.defect_id)} onClick={() => { setFinding(null); setActive(active === d.defect_id ? null : d.defect_id); }} />
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
            <dl className="sc-tiles">
              <div><dt>{t('Per 100 yd²', 'فی 100 مربع گز')}</dt><dd dir="ltr">{fmt(s.per100yd2)}</dd></div>
              <div><dt>{t('Per 100 m²', 'فی 100 مربع میٹر')}</dt><dd dir="ltr">{fmt(s.per100m2)}</dd></div>
              <div><dt>{t('Points', 'پوائنٹس')}</dt><dd dir="ltr">{s.points}</dd></div>
            </dl>
            <p className="rl-hint is-start">{t("Buyer's limit", 'خریدار کی حد')} <bdi dir="ltr">{limitsText(roll.limits, t)}</bdi>, <bdi dir="ltr">{fmtM(s.inspectedM)} m × {fmtM(roll.width)} {roll.widthUnit}</bdi> {t('inspected', 'جانچا گیا')}</p>

            <section className="rl-card" aria-labelledby="rl-rep-map">
              <div className="rl-card-head"><h3 id="rl-rep-map">{t('Along the roll', 'رول کے ساتھ ساتھ')}</h3><small>{count(t, s.confirmed.length, ['defect', 'defects'], ['خرابی', 'خرابیاں'])}</small></div>
              <RollMap t={t} lengthM={roll.lengthM} items={defectItems(s.confirmed, t)} active={active} onActive={setActive} />
            </section>

            {s.confirmed.length > 0 && (
              <ul className="sc-cards" aria-label={t('Confirmed defects', 'تصدیق شدہ خرابیاں')}>
                {s.confirmed.map((d, i) => {
                  const stop = stopOf(d.stopId);
                  const region = stop && d.region !== undefined ? stop.regions[d.region] : undefined;
                  return (
                    <li key={d.id}>
                      <button type="button" className="sc-card" aria-pressed={active === d.id} onClick={() => setActive(active === d.id ? null : d.id)}>
                        {region && stop
                          ? <span className="sc-thumb" style={cropStyle(stop.photo, region.box, stop.ratio)} aria-hidden="true"><b>{i + 1}</b></span>
                          : <span className="sc-thumb is-hand" aria-hidden="true"><Pencil size={18} /><b>{i + 1}</b></span>}
                        <span className="sc-card-text">
                          <strong>{typeName(d.type, t)}</strong>
                          <small>{t(`At ${fmtM(d.metre)} m`, `${fmtM(d.metre)} میٹر پر`)}{d.sizeCm ? <>, <bdi dir="ltr">~{fmtM(d.sizeCm)} cm</bdi></> : ''}, {d.source === 'ai' ? t('AI mark', 'اے آئی نشان') : t('By hand', 'ہاتھ سے')}</small>
                        </span>
                        <span className="sc-card-side"><strong dir="ltr">{d.points}</strong><small>{t('points', 'پوائنٹس')}</small></span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {s.open.length > 0 && <p className="rl-warn">{s.open.length === 1
              ? t('1 AI mark was not confirmed and is not scored.', '1 اے آئی نشان کی تصدیق نہیں ہوئی، اس کے پوائنٹس نہیں گنے گئے۔')
              : t(`${s.open.length} AI marks were not confirmed and are not scored.`, `${s.open.length} اے آئی نشانوں کی تصدیق نہیں ہوئی، ان کے پوائنٹس نہیں گنے گئے۔`)}</p>}
            </>
          )}

          <div className="sc-actions">
            <button type="button" className="sc-pill is-ink" disabled={!file} onClick={() => void share(false)}>
              {file ? <Share2 size={18} aria-hidden="true" /> : <LoaderCircle size={18} className="spin" aria-hidden="true" />}
              {t('Share report', 'رپورٹ شیئر کریں')}
            </button>
            <button type="button" className="sc-pill is-pale" disabled={!file} onClick={() => void share(true)}>
              <Download size={18} aria-hidden="true" />{t('Download PDF', 'پی ڈی ایف ڈاؤن لوڈ')}
            </button>
          </div>
          {pdfError && <p className="rl-warn" role="alert">{t('The PDF could not be made on this phone.', 'اس فون پر پی ڈی ایف نہیں بن سکی۔')}</p>}
          <p className="rl-hint" role="status">{status}</p>
          <p className="rl-honest">{source === 'server'
            ? t('Graded by TexPilot from the AI marks and each photo’s size on the cloth. Points are a range because sizes come from photos.', 'ٹیکس پائلٹ نے اے آئی نشانوں اور ہر تصویر کے کپڑے پر سائز سے گریڈ دیا۔ پوائنٹس رینج میں ہیں کیونکہ سائز تصاویر سے لیے گئے۔')
            : t('Points confirmed by the inspector. AI marks are suggestions.', 'پوائنٹس کی تصدیق انسپکٹر نے کی۔ اے آئی کے نشان صرف تجاویز ہیں۔')}{' '}
            {t('The PDF is in English.', 'پی ڈی ایف انگریزی میں ہے۔')}</p>

          {labelOpen && <RollLabelBox t={t} roll={roll} grade={labelGrade} onClose={() => setLabelOpen(false)} />}
          <div className="sc-options">
            {!labelOpen && <button type="button" className="sc-row rl-label-open" onClick={() => setLabelOpen(true)}>
              <span className="sc-row-icon" aria-hidden="true"><QrCode size={19} /></span>
              <span className="sc-row-text"><strong>{t('Print roll label', 'رول لیبل پرنٹ کریں')}</strong><small>{t('QR, grade and score, to stick on the roll', 'QR، گریڈ اور اسکور، رول پر لگانے کے لیے')}</small></span>
            </button>}
            {!readOnly && <button type="button" className="sc-row" onClick={() => go(`#rolls/${roll.id}`)}>
              <span className="sc-row-icon" aria-hidden="true"><Pencil size={19} /></span>
              <span className="sc-row-text"><strong>{roll.status === 'open' ? t('Back to inspecting', 'جانچ پر واپس') : t('Open the roll', 'رول کھولیں')}</strong><small>{count(t, roll.stops.length, ['photo', 'photos'], ['تصویر', 'تصاویر'])}</small></span>
            </button>}
            {readOnly ? null : confirmDelete ? (
              <div className="sc-note">
                <Trash2 size={18} aria-hidden="true" />
                <span>{t('Delete this roll from the phone? This cannot be undone.', 'یہ رول فون سے حذف کریں؟ یہ واپس نہیں ہو سکتا۔')}
                  <span className="rl-note-btns">
                    <button type="button" className="sc-pill is-pale is-small" onClick={() => setConfirmDelete(false)}>{t('Keep', 'رکھیں')}</button>
                    <button type="button" className="sc-pill is-ink is-small" onClick={onDelete}>{t('Delete', 'حذف کریں')}</button>
                  </span>
                </span>
              </div>
            ) : (
              <button type="button" className="sc-row" onClick={() => setConfirmDelete(true)}>
                <span className="sc-row-icon" aria-hidden="true"><Trash2 size={19} /></span>
                <span className="sc-row-text"><strong>{t('Delete roll', 'رول حذف کریں')}</strong></span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** One quiet line under the title: saved to the factory, or waiting. Never a banner: the roll is safe on the phone. */
function SaveLine({ t, roll, inspector }: { t: T; roll: Roll; inspector: string }) {
  const { state, retry } = useRollSave(roll, inspector);
  if (state.kind === 'none') return roll.sample && roll.status === 'done'
    ? <p className="rl-save"><span>{t('Sample rolls stay on this phone.', 'نمونے کے رول اسی فون پر رہتے ہیں۔')}</span></p> : null;
  if (state.kind === 'saved') return <p className="rl-save" data-state="saved"><Check size={16} aria-hidden="true" /><span>{t('Saved to the factory', 'فیکٹری میں محفوظ')}</span></p>;
  if (state.kind === 'saving') return <p className="rl-save"><LoaderCircle size={16} className="spin" aria-hidden="true" /><span>{t('Saving to the factory…', 'فیکٹری میں محفوظ ہو رہا ہے…')}</span></p>;
  if (state.kind === 'waiting') return <p className="rl-save"><CloudUpload size={16} aria-hidden="true" /><span>{state.pause === 'not-ready'
    ? t('Waiting to save to the factory. The roll is safe on this phone.', 'فیکٹری میں محفوظ ہونے کا انتظار۔ رول اس فون پر محفوظ ہے۔')
    : state.pause === 'signed-out' ? t('Waiting to save: sign in again to send it.', 'محفوظ ہونے کا انتظار: بھیجنے کے لیے دوبارہ سائن اِن کریں۔')
    : t('Waiting for signal to save', 'محفوظ کرنے کے لیے سگنل کا انتظار')}</span></p>;
  const why = state.code === 'ROLL_NOT_YOURS' ? t('only the person who saved it can correct it.', 'اسے صرف وہی درست کر سکتا ہے جس نے اسے محفوظ کیا تھا۔')
    : state.status === 403 ? t('your role cannot save rolls to the factory.', 'آپ کا کردار رول فیکٹری میں محفوظ نہیں کر سکتا۔')
    : state.status === 404 ? t('its stock batch or earlier copy is not in this factory.', 'اس کا اسٹاک بیچ یا پچھلی کاپی اس فیکٹری میں نہیں۔')
    : state.code === 'ROLL_REPLACED' ? t('it was already corrected from another phone.', 'اسے پہلے ہی کسی اور فون سے درست کیا جا چکا ہے۔')
    : state.status === 409 ? t('the factory already has a different roll under this roll’s code.', 'فیکٹری میں اس رول کے کوڈ پر پہلے سے کوئی اور رول محفوظ ہے۔')
    : state.code === 'ROLL_TOO_LARGE' ? t('it has too many photos or marks.', 'اس میں بہت زیادہ تصاویر یا نشان ہیں۔')
    : t('the factory did not accept it.', 'فیکٹری نے اسے قبول نہیں کیا۔');
  return <p className="rl-save" data-state="refused">
    <CloudUpload size={16} aria-hidden="true" />
    <span>{t('Not saved to the factory:', 'فیکٹری میں محفوظ نہیں ہوا:')} {why} {t('It stays on this phone.', 'یہ اس فون پر رہے گا۔')}</span>
    <button type="button" className="sc-pill is-pale is-small" onClick={retry}><RefreshCw size={16} aria-hidden="true" />{t('Try again', 'دوبارہ کوشش کریں')}</button>
  </p>;
}
