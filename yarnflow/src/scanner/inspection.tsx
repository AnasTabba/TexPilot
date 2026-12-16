import { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, ImagePlus, ScanLine, TriangleAlert, X } from 'lucide-react';
import { useLanguage } from '../shared/i18n';
import { analyzeMaterial, noFabricFound, ScanError, validateImage, type ScanResult } from './scanner-client';
import { ScanProgress, useSlowScanner } from './scan-status';
import './inspection.css';

export type { ScanResult } from './scanner-client';
/** Home's read-only tally of the rolls inspected on this phone. */
export { CUT_PER_FAULT_M, readRollTally, type RollTally } from './roll/roll-tally';
/** The batch page's read-only list of the rolls on this phone linked to that stock batch. */
export { readLotRolls, type LotRoll } from './roll/roll-lot';

export function AttachScan({ labelText, result, onResult, onBusy }: {
  labelText: string;
  result: ScanResult | null;
  onResult: (result: ScanResult | null) => void;
  onBusy: (busy: boolean) => void;
}) {
  const { t } = useLanguage();
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const slow = useSlowScanner(busy);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);
  useEffect(() => {
    if (!photo) { setPreview(''); return; }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  function choose(file: File) {
    setError('');
    onResult(null);
    try {
      validateImage(file);
      setPhoto(file);
    } catch {
      setPhoto(null);
      setError(t('Choose a supported photo under 10 MB.', '10 ایم بی سے چھوٹی موزوں تصویر منتخب کریں۔'));
    }
  }

  function cancel() {
    request.current?.abort();
    request.current = null;
    setBusy(false);
    onBusy(false);
  }

  async function run() {
    if (!photo || request.current) return;
    setError('');
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    onBusy(true);
    try {
      const scan = await analyzeMaterial(location.origin, photo, null, labelText, controller.signal);
      if (request.current !== controller) return;
      if (noFabricFound(scan)) {
        setError(t('No fabric found. Take a close-up of the fabric and try again.', 'کپڑا نہیں ملا۔ کپڑے کی قریب سے تصویر لے کر دوبارہ کوشش کریں۔'));
        return;
      }
      // Inspection records store the findings. The heat-map image is too large for the existing JSON write limit.
      onResult(scan.fault ? { ...scan, fault: { ...scan.fault, heatmap_png_b64: null } } : scan);
    } catch (error) {
      if (request.current !== controller) return;
      const message = error instanceof ScanError && error.code === 'invalid-image'
        ? t('The scanner could not read this photo. Choose another photo.', 'اسکینر یہ تصویر نہیں پڑھ سکا۔ دوسری تصویر منتخب کریں۔')
        : t('The scanner did not respond. Try again or save a manual inspection.', 'اسکینر نے جواب نہیں دیا۔ دوبارہ کوشش کریں یا معائنہ دستی درج کریں۔');
      setError(message);
    } finally {
      if (request.current === controller) cancel();
    }
  }

  return <section className="attach-scan" aria-label={t('TexPilot evidence', 'ٹیکس پائلٹ شواہد')}>
    <h3>{t('Attach a fabric scan', 'کپڑے کا اسکین منسلک کریں')}</h3>
    <p>{t('Optional. The result is saved with the inspection and batch approval remains a separate step.', 'اختیاری۔ نتیجہ معائنے کے ساتھ محفوظ ہوتا ہے اور بیچ کی منظوری الگ مرحلہ ہے۔')}</p>
    {preview && <img src={preview} alt={t('Selected fabric photo', 'کپڑے کی منتخب تصویر')} />}
    {result && <p className="attach-scan-ready" role="status"><CheckCircle2 size={18} aria-hidden="true" />{t('Scan ready to attach', 'اسکین منسلک کرنے کے لیے تیار ہے')}</p>}
    {error && <p className="live-error" role="alert"><TriangleAlert size={18} aria-hidden="true" />{error}</p>}
    {busy && <ScanProgress slow={slow} />}
    <div className="attach-scan-actions">
      {busy
        ? <button className="button" type="button" onClick={cancel}><X size={18} aria-hidden="true" />{t('Cancel scan', 'اسکین منسوخ کریں')}</button>
        : <>
          <label className="button"><Camera size={18} aria-hidden="true" />{t('Take a photo', 'تصویر لیں')}<input type="file" accept="image/*" capture="environment" aria-label={t('Take a photo', 'تصویر لیں')} onChange={event => { const file = event.target.files?.[0]; if (file) choose(file); event.target.value = ''; }} /></label>
          <label className="button"><ImagePlus size={18} aria-hidden="true" />{t('Choose a photo', 'تصویر منتخب کریں')}<input type="file" accept="image/jpeg,image/png,image/webp" aria-label={t('Choose a photo', 'تصویر منتخب کریں')} onChange={event => { const file = event.target.files?.[0]; if (file) choose(file); event.target.value = ''; }} /></label>
          {photo && (result
            ? <button className="live-text-button" type="button" onClick={() => { setPhoto(null); setError(''); onResult(null); }}><X size={18} aria-hidden="true" />{t('Remove scan', 'اسکین ہٹائیں')}</button>
            : <button className="button" type="button" onClick={() => void run()}><ScanLine size={18} aria-hidden="true" />{t('Analyze photo', 'تصویر کا تجزیہ کریں')}</button>)}
        </>}
    </div>
  </section>;
}
