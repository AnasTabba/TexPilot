import { useEffect, useState, type FormEvent } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardCopy, LoaderCircle, RefreshCw, Ruler, ScanLine, Settings2, TriangleAlert, Upload } from "lucide-react";
import yarnPhoto from "./assets/yarn-hero.webp";
import { analyzeSpec, ScanError, type SpecResult } from "./scanner-client";
import { translate, useLanguage } from "../shared/i18n";
import { ScanProgress, useSlowScanner } from "./scan-status";
import { structureText } from "./scan-fault-text";
import "./scan.css";
import "./spec-scan.css";

/** The model server: the one the fabric scanner connected to, else this page's own origin
 * (the dev proxy serves /api/v1 there). */
function endpoint(): string {
  try {
    return localStorage.getItem("yf-scanner-endpoint") || location.origin;
  } catch {
    return location.origin;
  }
}

/** Urdu for the server's fixed flag texts, by code. Other flags keep the server's English. */
const FLAG_URDU: Record<string, string> = {
  NO_WEIGHT: "10 × 10 cm کے ٹکڑے کا وزن کریں (گرام × 100 = g/m²)، یا GSM کٹر استعمال کریں، تاکہ دھاگے کا کاؤنٹ مل سکے۔",
  WEFT_ASSUMED: "تانے اور بانے کے دھاگے کا کاؤنٹ ایک جیسا سمجھا گیا ہے؛ تصدیق کے لیے ایک پک کا دھاگہ کھول کر وزن کریں۔",
  SMALL_SCAN: "پکا کاؤنٹ کے لیے کم از کم 1 × 1 انچ کپڑے کا اسکین کریں۔",
};

function message(e: unknown, language: 'en' | 'ur'): string {
  if (!(e instanceof ScanError)) return translate(language, "Something went wrong. Your inputs are still here; try again.", "کچھ غلط ہو گیا۔ آپ کی درج کردہ معلومات موجود ہیں؛ دوبارہ کوشش کریں۔");
  if (e.code === "invalid-image")
    return translate(language, "This scan cannot be measured. Check the dpi and the weight.", "اس اسکین سے پیمائش نہیں ہو سکی۔ dpi اور وزن جانچیں۔");
  if (e.code === "too-large" && e.detail === "label") return translate(language, "The care label photo is over 10 MB. Send a smaller photo.", "کیئر لیبل کی تصویر 10 MB سے بڑی ہے۔ چھوٹی تصویر بھیجیں۔");
  if (e.code === "too-large") return translate(language, "The scan is over 60 MB: crop it to the swatch and save again.", "اسکین 60 MB سے بڑا ہے۔ صرف کپڑے کا نمونہ کراپ کرکے دوبارہ محفوظ کریں۔");
  if (e.code === "unsupported") return translate(language, "Use a PNG, JPEG or TIFF scan (not HEIC).", "PNG، JPEG یا TIFF اسکین استعمال کریں؛ HEIC نہیں۔");
  if (e.code === "unreachable" || e.code === "timeout")
    return translate(language, "Could not reach the TexPilot server. Check that it is running.", "TexPilot سرور سے رابطہ نہیں ہو سکا۔ دیکھیں کہ سرور چل رہا ہے۔");
  return translate(language, "The server could not analyse this scan. Your inputs are still here; try again.", "سرور اس اسکین کا تجزیہ نہیں کر سکا۔ آپ کی درج کردہ معلومات موجود ہیں؛ دوبارہ کوشش کریں۔");
}

/** Copy, with a fallback: the clipboard API needs HTTPS, phones on the LAN use plain HTTP. */
async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = Object.assign(document.createElement("textarea"), { value: text });
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

export default function SpecScan() {
  const { language, t } = useLanguage();
  const [scan, setScan] = useState<File | null>(null);
  const [dpi, setDpi] = useState("");
  const [cardMm, setCardMm] = useState("");
  const [construction, setConstruction] = useState<"woven" | "knit">("woven");
  const [weight, setWeight] = useState("");
  const [unit, setUnit] = useState<"gsm" | "oz">("gsm");
  const [labelText, setLabelText] = useState("");
  const [label, setLabel] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const slow = useSlowScanner(busy);
  const [error, setError] = useState<{ cause: unknown } | null>(null);
  const [result, setResult] = useState<SpecResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [step, setStep] = useState(1);
  // A preview of the swatch where the browser can draw it (not TIFF).
  const [scanUrl, setScanUrl] = useState("");
  useEffect(() => {
    if (!scan || !/^image\/(jpeg|png|webp)$/.test(scan.type)) { setScanUrl(""); return; }
    const url = URL.createObjectURL(scan);
    setScanUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [scan]);

  async function run(e: FormEvent) {
    e.preventDefault();
    if (!scan) return;
    setBusy(true);
    setError(null);
    setResult(null);
    setCopied(false);
    setCopyFailed(false);
    try {
      setResult(
        await analyzeSpec(endpoint(), scan, {
          dpi: Number(dpi) || undefined,
          cardMm: Number(cardMm) || undefined,
          construction,
          weight: Number(weight) || undefined,
          unit,
          labelText,
          label,
        }),
      );
    } catch (err) {
      setError({ cause: err });
    } finally {
      setBusy(false);
    }
  }

  const knit = result?.construction === "knit";
  const ne = (r: [number, number]) => `Ne ${r[0].toFixed(1)}–${r[1].toFixed(1)}`;
  const next = () => setStep(step + 1);
  const submit = () => document.querySelector<HTMLFormElement>('.spec-form')?.requestSubmit();
  const heads = [
    [t('Photo of the swatch', 'نمونے کی تصویر'), t('Lay the printed card beside the cloth and photograph both from above.', 'پرنٹ شدہ کارڈ کپڑے کے ساتھ رکھیں اور دونوں کی اوپر سے تصویر لیں۔')],
    [t('Weight and type', 'وزن اور قسم'), t('Weigh a 10 × 10 cm piece; its grams × 100 gives g/m².', '10 × 10 cm کا ٹکڑا تولیں؛ گرام × 100 سے g/m² ملتا ہے۔')],
    [t('Ready to measure', 'پیمائش کے لیے تیار'), t('Review your swatch and calculate its yarn count.', 'نمونے کی تصدیق کریں اور دھاگے کا کاؤنٹ معلوم کریں۔')],
  ];
  return (
    <div className="spec-scan">
      {result && (
        <section className="sc-result spec-result" aria-live="polite">
          <header className="sc-result-head">
            <p className="sc-meta">{[knit ? t('Knit', 'نِٹ') : t('Woven', 'وون'), result.weave && t(result.weave)].filter(Boolean).join(' · ')}</p>
            {result.yarn ? (
              <h2>{knit ? t('Yarn', 'دھاگا') : t('Warp', 'تانا')} <em><bdi dir="ltr">{ne(result.yarn.warp_ne)}</bdi></em>
                {result.yarn.weft_ne && <>{t(', weft ', '، بانا ')}<em><bdi dir="ltr">{ne(result.yarn.weft_ne)}</bdi></em></>}.</h2>
            ) : (
              <h2>{t('Weight needed', 'وزن درکار ہے')}</h2>
            )}
            <p>{result.yarn
              ? t('Measured from your scan. Verify the thread count with a pick glass.', 'یہ پیمائش آپ کے اسکین سے ہے۔ دھاگوں کی تعداد پک گلاس سے تصدیق کریں۔')
              : t('Enter the weight to get the yarn count.', 'دھاگے کا کاؤنٹ جاننے کے لیے وزن درج کریں۔')}</p>
          </header>
          <div className="sc-result-body">
            <dl className="sc-tiles">
              <div><dt>{knit ? t('Wales / in', 'ویلز فی انچ') : t('Ends / in', 'تانا فی انچ')}</dt><dd dir="ltr">{result.density.ends_per_inch.toFixed(0)}</dd></div>
              <div><dt>{knit ? t('Courses / in', 'کورسز فی انچ') : t('Picks / in', 'بانا فی انچ')}</dt><dd dir="ltr">{result.density.picks_per_inch.toFixed(0)}</dd></div>
              <div><dt>{t('Weight', 'وزن')}</dt><dd dir="ltr" className={result.weight_gsm ? undefined : 'is-word'}>{result.weight_gsm ? <>{result.weight_gsm.toFixed(0)}<small> g/m²</small></> : '—'}</dd></div>
            </dl>
            {result.yarn && <>
              <ul className="sc-cards" aria-label={t('Yarn specification', 'دھاگے کی تفصیل')}>
                {result.yarn_order.map((line, i) => (
                  <li key={line}>
                    <div className="sc-card">
                      <span className="sc-thumb is-art" aria-hidden="true"><Ruler size={22} /></span>
                      <span className="sc-card-text"><small>{t(`Order line ${i + 1}`, `آرڈر لائن ${i + 1}`)}</small><strong>{t(line)}</strong></span>
                    </div>
                  </li>
                ))}
              </ul>
              {copyFailed && (
                <p className="sc-note" role="alert">
                  <TriangleAlert size={18} aria-hidden="true" /><span>{t('Copy did not work. Select the lines and copy them.', 'کاپی نہیں ہو سکا۔ لائنیں منتخب کر کے خود کاپی کریں۔')}</span>
                </p>
              )}
            </>}
            <div className="sc-actions sc-result-actions">
              <button className="sc-pill is-pale" type="button" onClick={() => { setResult(null); setStep(1); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                <RefreshCw size={18} aria-hidden="true" />{t('Measure again', 'دوبارہ ناپیں')}
              </button>
              {result.yarn && (
                <button className="sc-pill is-ink" type="button" onClick={async () => {
                  const ok = await copy(result.yarn_order.join("\n"));
                  setCopied(ok);
                  setCopyFailed(!ok);
                }}>
                  {copied ? <Check size={18} aria-hidden="true" /> : <ClipboardCopy size={18} aria-hidden="true" />}
                  {copied ? t('Copied', 'کاپی ہو گیا') : t('Copy order', 'آرڈر کاپی کریں')}
                </button>
              )}
            </div>
            <div className="sc-options">
              <details className="sc-row-details">
                <summary className="sc-row">
                  <span className="sc-row-icon" aria-hidden="true"><ScanLine size={19} /></span>
                  <span className="sc-row-text"><strong>{t('Details', 'تفصیل')}</strong><small>{t('Density, scale and agreement', 'کثافت، پیمانہ اور یکسانیت')}</small></span>
                  <ChevronDown size={20} className="sc-row-chevron" aria-hidden="true" />
                </summary>
                <div className="sc-row-body sc-details">
                  <dl>
                    {result.weave && <div><dt>{t('Weave', 'بُنائی')}</dt><dd>{t(result.weave)}</dd></div>}
                    <div>
                      <dt>{knit ? t('Wales per inch', 'فی انچ ویلز') : t('Ends per inch (warp)', 'فی انچ تانے کے دھاگے')}</dt>
                      <dd dir="ltr">{result.density.ends_per_inch.toFixed(1)} per inch</dd>
                    </div>
                    <div>
                      <dt>{knit ? t('Courses per inch', 'فی انچ کورسز') : t('Picks per inch (weft)', 'فی انچ بانے کے دھاگے')}</dt>
                      <dd dir="ltr">{result.density.picks_per_inch.toFixed(1)} per inch</dd>
                    </div>
                    <div>
                      <dt>{t('Scale', 'پیمائش کا حوالہ')}</dt>
                      <dd>{result.scale_source === "card" ? t('card', 'کارڈ') : t('scan', 'اسکین')}, <span dir="ltr">{result.dpi.toFixed(0)} ppi</span></dd>
                    </div>
                    <div>
                      <dt>{t('Agreement', 'پیمائش کی یکسانیت')}</dt>
                      <dd>{t(`${result.density.tiles} areas within ${result.density.spread_pct.toFixed(1)}%`, `${result.density.tiles} حصوں میں ${result.density.spread_pct.toFixed(1)}% کے اندر فرق`)}</dd>
                    </div>
                    <div>
                      <dt>{t('Weight', 'وزن')}</dt>
                      <dd>{result.weight_gsm ? <span dir="ltr">{result.weight_gsm.toFixed(0)} g/m²</span> : t('not given', 'درج نہیں')}</dd>
                    </div>
                    {result.yarn && <div><dt>{knit ? t('Yarn count', 'دھاگے کا کاؤنٹ') : t('Warp count', 'تانے کا کاؤنٹ')}</dt><dd dir="ltr">{ne(result.yarn.warp_ne)}</dd></div>}
                    {result.yarn?.weft_ne && <div><dt>{t('Weft count', 'بانے کا کاؤنٹ')}</dt><dd dir="ltr">{ne(result.yarn.weft_ne)}</dd></div>}
                  </dl>
                  {result.yarn && <p className="sc-hint">{t('Assumes:', 'بنیاد:')} {t(result.yarn.basis)}.</p>}
                </div>
              </details>
              {result.flags.map((f) => (
                <p key={f.code} className="sc-note" data-severity={f.severity}>
                  <TriangleAlert size={18} aria-hidden="true" /><span>{t(f.message, FLAG_URDU[f.code])}</span>
                </p>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="sc-capture spec-capture" hidden={!!result} aria-label={t('Yarn count', 'دھاگے کا کاؤنٹ')}>
        <div className="sc-hero spec-hero">
          {scanUrl
            ? <img src={scanUrl} alt={t('Your swatch photo', 'آپ کے نمونے کی تصویر')} />
            : <div className="sc-art" dir="ltr" role="img" aria-label={t('A twill swatch: TexPilot counts the warp and weft threads per inch', 'ٹوئل کا نمونہ: ٹیکس پائلٹ فی انچ تانے اور بانے کے دھاگے گنتا ہے')}>
                <img src={yarnPhoto} alt="" width={700} height={280} decoding="async" />
                <span className="spec-axis is-warp" aria-hidden="true"><b>{t('Warp ↕', 'تانا ↕')}</b></span>
                <span className="spec-axis is-weft" aria-hidden="true"><b>{t('Weft ↔', 'بانا ↔')}</b></span>
              </div>}
          {scanUrl && <span className="sc-corners" aria-hidden="true"><i /><i /><i /><i /></span>}
        </div>
        <div className="sc-copy">
          <span className="sc-dots" role="img" aria-label={t(`Step ${step} of 3`, `مرحلہ ${step} از 3`)}>
            {[1, 2, 3].map((i) => <i key={i} data-on={i === step || undefined} />)}
          </span>
          <h2>{heads[step - 1][0]}</h2>
          <p>{heads[step - 1][1]}</p>
        </div>
        <form className="spec-form" onSubmit={run}>
          <div className="spec-step" hidden={step !== 1}>
            <label className={`sc-pill ${scan ? 'is-pale' : 'is-ink'} sc-file spec-file`}>
              <Upload size={18} aria-hidden="true" />
              {scan ? t('Change photo', 'تصویر بدلیں') : t('Choose swatch photo', 'نمونے کی تصویر منتخب کریں')}
              <input
                type="file"
                accept="image/png,image/jpeg,image/tiff,.tif,.tiff"
                required
                aria-label={t('Photo of the swatch with the printed card', 'پرنٹ شدہ کارڈ کے ساتھ نمونے کی تصویر')}
                onChange={(e) => setScan(e.target.files?.[0] ?? null)}
              />
            </label>
            {scan && <p className="sc-hint"><bdi>{scan.name}</bdi></p>}
          </div>
          <div className="spec-step" hidden={step !== 2}>
            <label className="sc-row spec-weight">
              <span className="sc-row-text">
                <strong>{t('Weight', 'وزن')}</strong>
                <small>{unit === "gsm" ? t('g/m²', 'g/m²') : "oz/yd²"}</small>
              </span>
              <input
                type="number"
                dir="ltr"
                inputMode="decimal"
                min={0}
                step="any"
                placeholder={unit === "gsm" ? t('e.g. 180', 'مثلاً 180') : t('e.g. 11.5', 'مثلاً 11.5')}
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
              />
            </label>
            <fieldset className="spec-choice">
              <legend>{t('Fabric type', 'کپڑے کی قسم')}</legend>
              {(["woven", "knit"] as const).map((c) => (
                <label key={c} className="sc-row">
                  <span className="sc-row-text">
                    <strong>{t(structureText(c)!.name.en, structureText(c)!.name.ur)}</strong>
                    <small>{c === "woven" ? t('Threads cross over and under. Denim, twill, poplin.', 'دھاگے اوپر نیچے سے گزرتے ہیں۔ ڈینم، ٹوئل، پاپلن۔') : t('Made of loops, so it stretches. Jersey, pique.', 'پھندوں سے بنتا ہے، اس لیے کھنچتا ہے۔ جرسی، پیکے۔')}</small>
                  </span>
                  <input type="radio" name="construction" className="spec-radio" checked={construction === c} onChange={() => setConstruction(c)} />
                </label>
              ))}
            </fieldset>
          </div>
          <div className="spec-step" hidden={step !== 3}>
            <div className="sc-cards">
              <div className="sc-card">
                <span className="sc-thumb" style={scanUrl ? { backgroundImage: `url("${scanUrl}")`, backgroundSize: 'cover', backgroundPosition: 'center' } : undefined} aria-hidden="true" />
                <span className="sc-card-text">
                  <small>{t('Swatch', 'نمونہ')}</small>
                  <strong><bdi>{scan?.name ?? '—'}</bdi></strong>
                </span>
                <span className="sc-card-side">
                  <strong dir="ltr">{weight ? `${weight}` : '—'}</strong>
                  <small>{unit === "gsm" ? 'g/m²' : 'oz/yd²'} · {construction === "woven" ? t('Woven', 'وون') : t('Knit', 'نِٹ')}</small>
                </span>
              </div>
            </div>
          </div>

          {busy && <div className="sc-status"><ScanProgress slow={slow} /></div>}
          <div className="sc-actions">
            {step > 1 && (
              <button type="button" className="sc-pill is-pale" onClick={() => setStep(step - 1)} disabled={busy}>
                <ChevronLeft size={18} className="sc-flip" aria-hidden="true" />{t('Back', 'واپس')}
              </button>
            )}
            {step < 3 ? (
              <button type="button" className="sc-pill is-ink" onClick={next} disabled={step === 1 && !scan}>
                {t('Next', 'اگلا')}<ChevronRight size={18} className="sc-flip" aria-hidden="true" />
              </button>
            ) : (
              <button type="button" className="sc-pill is-ink" onClick={submit} disabled={!scan || busy}>
                {busy ? <LoaderCircle className="spin" size={18} aria-hidden="true" /> : <Ruler size={18} aria-hidden="true" />}
                {busy ? t('Measuring…', 'پیمائش جاری ہے…') : t('Work out yarn count', 'دھاگے کا کاؤنٹ معلوم کریں')}
              </button>
            )}
          </div>
          {error && (
            <p className="sc-note" role="alert">
              <TriangleAlert size={18} aria-hidden="true" /><span>{message(error.cause, language)}</span>
            </p>
          )}

          <div className="sc-options">
            <details className="sc-row-details spec-more">
              <summary className="sc-row">
                <span className="sc-row-icon" aria-hidden="true"><Settings2 size={19} /></span>
                <span className="sc-row-text"><strong>{t('More options', 'مزید اختیارات')}</strong><small>{t('Unit, scanner dpi, card size, care label', 'اکائی، اسکینر dpi، کارڈ کا سائز، کیئر لیبل')}</small></span>
                <ChevronDown size={20} className="sc-row-chevron" aria-hidden="true" />
              </summary>
              <div className="sc-row-body">
                <label className="sc-field">
                  {t('Weight unit', 'وزن کی اکائی')}
                  <select dir="ltr" value={unit} onChange={(e) => setUnit(e.target.value as "gsm" | "oz")}>
                    <option value="gsm">g/m²</option>
                    <option value="oz">oz/yd²</option>
                  </select>
                </label>
                <label className="sc-field">
                  {t('Flatbed scan resolution (dpi), if you scanned instead of using the card', 'اگر کارڈ کے بجائے فلیٹ بیڈ اسکینر استعمال کیا ہے تو اسکین کی ریزولوشن (dpi)')}
                  <input type="number" dir="ltr" inputMode="numeric" min={300} max={4800}
                    placeholder={t('Read from the scan or the card', 'اسکین یا کارڈ سے پڑھ کر درج کریں')}
                    value={dpi} onChange={(e) => setDpi(e.target.value)} />
                </label>
                <label className="sc-field">
                  {t("Card's black square, if your print is not 30 mm", 'اگر پرنٹ میں کارڈ کا سیاہ مربع 30 mm نہیں تو اس کا سائز')}
                  <input type="number" dir="ltr" inputMode="decimal" min={10} max={100} step="any" placeholder="30"
                    value={cardMm} onChange={(e) => setCardMm(e.target.value)} />
                </label>
                <label className="sc-field">
                  {t('Care label text', 'کیئر لیبل کی عبارت')}
                  <input type="text" placeholder={t('e.g. 98% cotton, 2% elastane', 'مثلاً 98% کاٹن، 2% الاسٹین')}
                    value={labelText} onChange={(e) => setLabelText(e.target.value)} />
                </label>
                <label className="sc-field">
                  {t('Or a photo of the care label', 'یا کیئر لیبل کی تصویر')}
                  <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setLabel(e.target.files?.[0] ?? null)} />
                </label>
              </div>
            </details>
          </div>
        </form>
      </section>
    </div>
  );
}
