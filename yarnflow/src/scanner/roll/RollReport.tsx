import { useEffect, useMemo, useState } from 'react';
import { Download, LoaderCircle, Pencil, Share2, Trash2 } from 'lucide-react';
import RollMap from './RollMap';
import { cropStyle, typeName } from './DefectCard';
import { GradeDisc, gradeWord, limitsText, SamplePill, SubHeader } from './roll-parts';
import type { Roll } from './roll-store';
import { fmt, fmtM, karachiDateTime, summarize } from './roll-summary';
import { rollPdfFile, shareRollFile } from './roll-share';

type T = (en: string, ur?: string) => string;

/** The finished roll: grade first, then the map, the defects and the report to share. */
export default function RollReport({ t, roll, go, onDelete }: { t: T; roll: Roll; go: (hash: string) => void; onDelete: () => void }) {
  const s = useMemo(() => summarize(roll), [roll]);
  const [file, setFile] = useState<File | null>(null);
  const [pdfError, setPdfError] = useState(false);
  const [status, setStatus] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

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
  const time = karachiDateTime(roll.finishedAt ?? roll.updatedAt);
  return (
    <div className="rl-report">
      <SubHeader t={t} back={() => go(`#rolls/${roll.id}`)} backLabel={t('Back to the roll', 'رول پر واپس')}
        title={t('Roll report', 'رول رپورٹ')} end={roll.sample ? <SamplePill t={t} /> : null} />

      <div className="rl-report-grid">
        <header className="rl-report-head">
          <p className="sc-meta">{t(`Roll ${roll.rollNo}`, `رول ${roll.rollNo}`)}{roll.fabric ? ` · ${roll.fabric}` : ''} · <bdi dir="ltr">{time}</bdi></p>
          <div className="rl-report-hero">
            <h2>
              {s.grade === 'R'
                ? t('Rejected. Over the buyer’s limit.', 'مسترد۔ خریدار کی حد سے زیادہ۔')
                : <>{t('Grade', 'گریڈ')} <em>{gradeWord(s.grade, t)}</em>{t(`. Score ${fmt(s.per100yd2)}.`, `۔ اسکور ${fmt(s.per100yd2)}۔`)}</>}
            </h2>
            <GradeDisc grade={s.grade} t={t} />
          </div>
          <dl className="rl-facts">
            <div><dt>{t('Length', 'لمبائی')}</dt><dd><bdi dir="ltr">{fmtM(roll.lengthM)} m</bdi></dd></div>
            <div><dt>{t('Width', 'چوڑائی')}</dt><dd><bdi dir="ltr">{fmtM(roll.width)} {roll.widthUnit}</bdi></dd></div>
            <div><dt>{t('Inspected', 'جانچا گیا')}</dt><dd><bdi dir="ltr">{fmtM(s.inspectedM)} m</bdi></dd></div>
            <div><dt>{t('Photos', 'تصاویر')}</dt><dd>{roll.stops.length}</dd></div>
            <div><dt>{t('Inspector', 'انسپکٹر')}</dt><dd><bdi>{roll.inspector || '—'}</bdi></dd></div>
          </dl>
          {roll.sample && <p className="rl-warn">{t('This is the sample roll. Its photos and marks were made in advance; it is not a real inspection.', 'یہ نمونے کا رول ہے۔ اس کی تصاویر اور نشان پہلے سے بنے ہیں؛ یہ اصل جانچ نہیں۔')}</p>}
        </header>

        <div className="rl-report-body">
          <dl className="sc-tiles">
            <div><dt>{t('Per 100 yd²', 'فی 100 مربع گز')}</dt><dd dir="ltr">{fmt(s.per100yd2)}</dd></div>
            <div><dt>{t('Per 100 m²', 'فی 100 مربع میٹر')}</dt><dd dir="ltr">{fmt(s.per100m2)}</dd></div>
            <div><dt>{t('Points', 'پوائنٹس')}</dt><dd dir="ltr">{s.points}</dd></div>
          </dl>
          <p className="rl-hint is-start">{t("Buyer's limit", 'خریدار کی حد')} <bdi dir="ltr">{limitsText(roll.limits, t)}</bdi> · <bdi dir="ltr">{fmtM(s.inspectedM)} m × {fmtM(roll.width)} {roll.widthUnit}</bdi> {t('inspected', 'جانچا گیا')}</p>

          <section className="rl-card" aria-labelledby="rl-rep-map">
            <div className="rl-card-head"><h3 id="rl-rep-map">{t('Along the roll', 'رول کے ساتھ ساتھ')}</h3><small>{t(`${s.confirmed.length} defects`, `${s.confirmed.length} خرابیاں`)}</small></div>
            <RollMap t={t} lengthM={roll.lengthM} defects={s.confirmed} active={active} onActive={setActive} />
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
                        <small>{t(`At ${fmtM(d.metre)} m`, `${fmtM(d.metre)} میٹر پر`)}{d.sizeCm ? <> · <bdi dir="ltr">~{fmtM(d.sizeCm)} cm</bdi></> : ''} · {d.source === 'ai' ? t('AI mark', 'اے آئی نشان') : t('By hand', 'ہاتھ سے')}</small>
                      </span>
                      <span className="sc-card-side"><strong dir="ltr">{d.points}</strong><small>{t('points', 'پوائنٹس')}</small></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {s.open.length > 0 && <p className="rl-warn">{t(`${s.open.length} AI marks were not confirmed and are not scored.`, `${s.open.length} اے آئی نشانوں کی تصدیق نہیں ہوئی، ان کے پوائنٹس نہیں گنے گئے۔`)}</p>}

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
          <p className="rl-honest">{t('Points confirmed by the inspector. AI marks are suggestions.', 'پوائنٹس کی تصدیق انسپکٹر نے کی۔ اے آئی کے نشان صرف تجاویز ہیں۔')}{' '}
            {t('The PDF is in English.', 'پی ڈی ایف انگریزی میں ہے۔')}</p>

          <div className="sc-options">
            <button type="button" className="sc-row" onClick={() => go(`#rolls/${roll.id}`)}>
              <span className="sc-row-icon" aria-hidden="true"><Pencil size={19} /></span>
              <span className="sc-row-text"><strong>{roll.status === 'open' ? t('Back to inspecting', 'جانچ پر واپس') : t('Open the roll', 'رول کھولیں')}</strong><small>{t(`${roll.stops.length} photos`, `${roll.stops.length} تصاویر`)}</small></span>
            </button>
            {confirmDelete ? (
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
