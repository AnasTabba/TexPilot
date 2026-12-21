// Roll labels: a small printable sticker (QR, roll number, fabric, grade, points per 100 yd², date) so the grade
// travels with the roll to the store and the cutting room; and reading that QR back to open the roll on this phone.
import { useEffect, useRef, useState } from 'react';
import { Camera, ImageUp, LoaderCircle, Printer, Square, TriangleAlert, X } from 'lucide-react';
import type { IScannerControls } from '@zxing/browser';
import { getRoll, type Roll } from './roll-store';
import { usePrintSheet } from '../../shared/print-sheet';

type T = (en: string, ur?: string) => string;

/** The address a label's QR holds: this roll on the scanner, on the origin that printed it. */
export const rollLabelUrl = (id: string) => `${location.origin}/scan#rolls/${encodeURIComponent(id)}`;

/** The roll id in a label's QR: any origin's /scan#rolls/<id>. Null for anything else (a batch label, a web page). */
export function rollIdFromLabel(text: string): string | null {
  try {
    const url = new URL(text.trim());
    if (!/^\/scan(?:\.html)?\/?$/.test(url.pathname)) return null;
    const m = url.hash.match(/^#rolls\/([^/?#]+)\/?(?:report)?$/);
    const id = m ? decodeURIComponent(m[1]) : '';
    return id && id !== 'new' && id !== 'sample' ? id : null;
  } catch { return null; }
}

export type LabelGrade = { grade: string; note: string; per100: string };

const labelDate = (time: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric' }).format(time);

function Label({ t, roll, grade, qr }: { t: T; roll: Roll; grade: LabelGrade; qr: string }) {
  return (
    <div className="rl-label">
      <img className="rl-label-qr" src={qr} alt="" />
      <div className="rl-label-text">
        <span className="rl-label-kicker">{roll.sample ? t('TexPilot, SAMPLE', 'ٹیکس پائلٹ، نمونہ') : t('TexPilot roll', 'ٹیکس پائلٹ رول')}</span>
        <strong className="rl-label-no"><bdi>{roll.rollNo}</bdi></strong>
        {roll.fabric && <span className="rl-label-fabric"><bdi>{roll.fabric}</bdi></span>}
        {roll.lot && <span className="rl-label-fabric">{t('Batch', 'بیچ')} <bdi>{roll.lot.code}</bdi></span>}
        <span className="rl-label-grade">
          <b><bdi dir="ltr">{grade.grade}</bdi></b>
          {grade.note && <em>{grade.note}</em>}
        </span>
        <span className="rl-label-small"><bdi dir="ltr">{grade.per100}</bdi> {t('pts / 100 yd²', 'پوائنٹس / 100 مربع گز')}</span>
        <span className="rl-label-small"><bdi dir="ltr">{labelDate(roll.finishedAt ?? roll.updatedAt)}</bdi></span>
      </div>
    </div>
  );
}

/** The label's preview on the report, with Print and Close. Printing shows only the label, on a 70 x 40 mm page
 * (shared/print.css, `@page label`). */
export function RollLabelBox({ t, roll, grade, onClose }: { t: T; roll: Roll; grade: LabelGrade; onClose: () => void }) {
  const [qr, setQr] = useState('');
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLElement>(null);
  const { print, sheet } = usePrintSheet('label');
  useEffect(() => {
    let live = true;
    setQr(''); setFailed(false);
    import('qrcode')
      .then(({ default: QRCode }) => QRCode.toString(rollLabelUrl(roll.id), { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }))
      .then(svg => { if (live) setQr(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [roll.id]);
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, []);
  return (
    <section ref={box} className="rl-card rl-label-box" aria-labelledby="rl-label-title">
      <div className="rl-card-head">
        <h3 id="rl-label-title">{t('Roll label', 'رول لیبل')}</h3>
        <button type="button" className="sc-icon is-small" onClick={onClose} aria-label={t('Close the label', 'لیبل بند کریں')}><X size={18} aria-hidden="true" /></button>
      </div>
      {failed ? <p className="rl-error" role="alert">{t('The QR code could not be made. Try again.', 'QR کوڈ نہیں بن سکا۔ دوبارہ کوشش کریں۔')}</p>
        : qr ? <div className="rl-label-preview"><Label t={t} roll={roll} grade={grade} qr={qr} /></div>
        : <p className="rl-loading"><LoaderCircle className="spin" size={20} aria-hidden="true" /></p>}
      <p className="rl-hint is-start">{t('70 × 40 mm. Stick it on the roll end: scanning the QR opens this roll on this phone.', '70 × 40 ملی میٹر۔ رول کے سرے پر لگائیں: QR اسکین کرنے سے یہ رول اس فون پر کھلتا ہے۔')}</p>
      <div className="sc-actions">
        <button type="button" className="sc-pill is-ink" disabled={!qr} onClick={() => void print()}><Printer size={18} aria-hidden="true" />{t('Print', 'پرنٹ کریں')}</button>
        <button type="button" className="sc-pill is-pale" onClick={onClose}>{t('Done', 'ہو گیا')}</button>
      </div>
      {qr && sheet(<Label t={t} roll={roll} grade={grade} qr={qr} />)}
    </section>
  );
}

/** Phone photos can be larger than the reader needs: draw them at most 1600 px on the long side first. */
async function downscale(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/png');
}

type Problem = 'camera-https' | 'camera-denied' | 'camera-failed' | 'unreadable' | 'not-roll' | 'not-here';

/** "Scan roll label" in the roll list: the camera reads a label's QR (the same reader as the stock labels, zxing) and
 * opens that roll. A photo of the label works too, for a camera that will not start. */
export function RollLabelScan({ t, onClose, onOpen }: { t: T; onClose: () => void; onOpen: (roll: Roll) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const controls = useRef<IScannerControls | null>(null);
  const generation = useRef(0);
  const reading = useRef(false);
  const [active, setActive] = useState(false);
  const [opening, setOpening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  function stop() {
    generation.current++;
    controls.current?.stop(); controls.current = null;
    const stream = video.current?.srcObject;
    if (stream instanceof MediaStream) stream.getTracks().forEach(track => track.stop());
    if (video.current) video.current.srcObject = null;
    setActive(false); setOpening(false);
  }

  async function found(text: string) {
    if (reading.current) return;
    reading.current = true;
    stop();
    try {
      const id = rollIdFromLabel(text);
      if (!id) { setProblem('not-roll'); return; }
      const roll = await getRoll(id);
      if (!roll) { setProblem('not-here'); return; }
      onOpen(roll);
    } finally { reading.current = false; }
  }

  async function start() {
    setProblem(null);
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) { setProblem('camera-https'); return; }
    stop();
    const attempt = ++generation.current;
    setOpening(true); setActive(true);
    try {
      const { BrowserQRCodeReader } = await import('@zxing/browser');
      if (attempt !== generation.current || !video.current) return;
      const session = await new BrowserQRCodeReader().decodeFromConstraints({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false }, video.current,
        (result, _error, s) => { if (result && attempt === generation.current && !reading.current) { s.stop(); void found(result.getText()); } });
      if (attempt !== generation.current) { session.stop(); return; }
      controls.current = session; setOpening(false);
    } catch (error) {
      if (attempt !== generation.current) return;
      stop();
      setProblem(error instanceof DOMException && error.name === 'NotAllowedError' ? 'camera-denied' : 'camera-failed');
    }
  }

  async function photo(file: File | undefined) {
    if (!file) return;
    stop(); setProblem(null); setBusy(true);
    try {
      const { BrowserQRCodeReader } = await import('@zxing/browser');
      const result = await new BrowserQRCodeReader().decodeFromImageUrl(await downscale(file));
      setBusy(false);
      await found(result.getText());
    } catch { setProblem('unreadable'); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    void start();
    const hidden = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hidden);
    return () => { generation.current++; controls.current?.stop(); document.removeEventListener('visibilitychange', hidden); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const message: Record<Problem, string> = {
    'camera-https': t('The camera needs the app’s HTTPS address. You can read a photo of the label instead.', 'کیمرے کے لیے ایپ کا HTTPS پتہ چاہیے۔ اس کی جگہ لیبل کی تصویر پڑھ سکتے ہیں۔'),
    'camera-denied': t('Camera permission was turned down. Allow the camera for this site, or read a photo of the label.', 'کیمرے کی اجازت نہیں ملی۔ اس سائٹ کو کیمرے کی اجازت دیں، یا لیبل کی تصویر پڑھیں۔'),
    'camera-failed': t('The camera could not start. Close other camera apps and try again, or read a photo of the label.', 'کیمرہ شروع نہیں ہو سکا۔ دوسری کیمرہ ایپس بند کر کے دوبارہ کوشش کریں، یا لیبل کی تصویر پڑھیں۔'),
    unreadable: t('No QR code could be read in that photo. Take it closer, sharp and in good light.', 'اس تصویر میں QR کوڈ نہیں پڑھا جا سکا۔ قریب سے، صاف اور اچھی روشنی میں لیں۔'),
    'not-roll': t('That QR is not a TexPilot roll label.', 'یہ QR ٹیکس پائلٹ کا رول لیبل نہیں۔'),
    'not-here': t('This roll is not on this phone. Rolls stay on the phone that inspected them.', 'یہ رول اس فون پر نہیں۔ رول اسی فون پر رہتے ہیں جس پر جانچے گئے۔'),
  };
  return (
    <section className="rl-card rl-scan" aria-labelledby="rl-scan-title">
      <div className="rl-card-head">
        <h3 id="rl-scan-title">{t('Scan roll label', 'رول لیبل اسکین کریں')}</h3>
        <button type="button" className="sc-icon is-small" onClick={() => { stop(); onClose(); }} aria-label={t('Close the scanner', 'اسکینر بند کریں')}><X size={18} aria-hidden="true" /></button>
      </div>
      <div className="rl-scan-view" data-active={active || undefined}>
        <video ref={video} autoPlay muted playsInline aria-label={t('Camera view for the roll label', 'رول لیبل کے لیے کیمرے کا منظر')} hidden={!active} />
        {active && <span className="rl-scan-frame" aria-hidden="true" />}
        {!active && <p>{busy ? <LoaderCircle className="spin" size={22} aria-hidden="true" /> : <Camera size={26} aria-hidden="true" />}<span>{busy ? t('Reading the photo…', 'تصویر پڑھی جا رہی ہے…') : t('Camera off', 'کیمرہ بند')}</span></p>}
        {opening && <span className="rl-scan-status" role="status">{t('Opening the camera…', 'کیمرہ کھل رہا ہے…')}</span>}
      </div>
      {active && !opening && <p className="rl-hint">{t('Point the camera at the QR on the roll label.', 'کیمرہ رول لیبل کے QR کی طرف کریں۔')}</p>}
      {problem && <p className="rl-scan-problem" role="alert"><TriangleAlert size={17} aria-hidden="true" /><span>{message[problem]}</span></p>}
      <div className="sc-actions">
        {active
          ? <button type="button" className="sc-pill is-pale" onClick={stop}><Square size={15} fill="currentColor" aria-hidden="true" />{t('Stop camera', 'کیمرہ بند کریں')}</button>
          : <button type="button" className="sc-pill is-ink" onClick={() => void start()} disabled={busy}><Camera size={18} aria-hidden="true" />{t('Start camera', 'کیمرہ چلائیں')}</button>}
        <label className={`sc-pill is-pale sc-file${busy ? ' is-disabled' : ''}`}>
          <ImageUp size={18} aria-hidden="true" />{t('Read a photo', 'تصویر پڑھیں')}
          <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} aria-label={t('Read a photo of the roll label', 'رول لیبل کی تصویر پڑھیں')}
            onChange={e => { void photo(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
      </div>
    </section>
  );
}
