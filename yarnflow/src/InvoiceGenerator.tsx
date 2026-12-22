import { useEffect, useRef } from 'react';
import { useKeptDraft, useKeptRequestId } from './shared/kept-draft';
import { AsyncForm, Field } from './shared/forms';
import { useLanguage } from './shared/i18n';
import { InterventionField, money } from './PortalCommon';
import { fixedInput } from './erp-client';
import { factoryDateValue } from './sales-client';
import type { Member } from './inventory-client';
import { Summary, dateWords, lastSale, rateText } from './sales-day';
import { isolate } from './shared/bidi';
import './invoice.css';

type Buyer = { id: string; name: string; status: string };
type Product = { id: string; sku: string; name: string; product_type?: string | null };
/** Values a corrected invoice starts from: the voided invoice's buyer, material and terms. Everything stays editable. */
export type InvoicePrefill = { buyerId: string; productId: string; quantity: string; unit: string; rate: string; currency: string;
  paymentTerms: string; creditDays: string; specifications: string; delivery: string; voidedNumber: string };
/** Material types the sales team picks from; "Other" takes free text. */
const typePresets = ['Cotton yarn', 'Polyester yarn', 'Blended yarn', 'Viscose yarn', 'Fabric'] as const;
const typeFor = (product?: Product) => {
  const value = product?.product_type ?? '';
  if (!value) return { choice: '', text: '' };
  return (typePresets as readonly string[]).includes(value) ? { choice: value, text: '' } : { choice: 'other', text: value };
};
const currencies = ['PKR', 'USD', 'EUR', 'GBP'] as const;
/** Payment-term presets fill the terms text and credit days; both stay editable. */
const termPresets = [
  { id: 'advance', en: 'Advance', ur: 'پیشگی', terms: 'Advance payment', days: 0 },
  { id: 'net15', en: 'Net 15', ur: 'نیٹ 15', terms: 'Net 15 days', days: 15 },
  { id: 'net30', en: 'Net 30', ur: 'نیٹ 30', terms: 'Net 30 days', days: 30 },
  { id: 'net60', en: 'Net 60', ur: 'نیٹ 60', terms: 'Net 60 days', days: 60 },
  { id: 'other', en: 'Other terms', ur: 'دیگر شرائط', terms: '', days: 30 },
] as const;
const owner = ['sales_manager'] as const;

/** Whole amount in minor units from a quantity (up to three decimals for kg, whole numbers otherwise) and a rate, or null when either is not usable. */
function previewOf(quantity: string, rate: string, taxRateBp: number, unit: string) {
  const quantityPattern = unit === 'kg' ? /^\d+(\.\d{1,3})?$/ : /^\d+$/;
  const quantityMilli = quantityPattern.test(quantity.trim()) ? Math.round(Number(quantity) * 1000) : 0;
  let rateMinor = 0;
  try { rateMinor = fixedInput(rate, 2, 'Rate'); } catch { rateMinor = 0; }
  if (!quantityMilli || !rateMinor) return null;
  const amountMilli = rateMinor * quantityMilli;
  if (amountMilli % 1000 !== 0) return { quantityMilli, rateMinor, error: true as const };
  const subtotal = amountMilli / 1000, tax = Math.floor((subtotal * taxRateBp + 5000) / 10000);
  return { quantityMilli, rateMinor, subtotal, tax, total: subtotal + tax, error: false as const };
}

/** New invoice for an approved buyer. The server records the RFQ, quotation and acceptance as entered by the sales team, then issues the invoice. */
export function InvoiceGenerator({ member, buyers, products, currency, taxRateBp, prefill, orders = [], lines = [], onCancel, onSave, onSaveProductType }: {
  member: Member; buyers: Buyer[]; products: Product[]; currency: string; taxRateBp: number; prefill?: InvoicePrefill; onCancel: () => void;
  /** The sales orders and their lines, so a chosen buyer's last order fills in the rate, unit, material and terms (22 Dec). */
  orders?: Parameters<typeof lastSale>[0]; lines?: Parameters<typeof lastSale>[1];
  onSave: (body: unknown) => Promise<void>; onSaveProductType: (productId: string, productType: string | null, intervention: string) => Promise<void>;
}) {
  const { t, language } = useLanguage();
  const approved = buyers.filter(buyer => buyer.status === 'active');
  // Kept with the draft (22 Dec): an issue whose answer was lost, pressed again after an idle lock, issues one invoice.
  const [id] = useKeptRequestId('sales.new-invoice/requestId');
  // A prefilled buyer or material that is no longer selectable falls back to the first option, so the controlled selects stay valid.
  // The same holds for one kept across an idle lock (a buyer suspended meanwhile): the select would show another buyer than the one sent.
  const [buyerId, setBuyerId] = useKeptDraft(`sales.new-invoice/buyerId`, approved.some(buyer => buyer.id === prefill?.buyerId) ? prefill!.buyerId : approved[0]?.id ?? '', id => approved.some(buyer => buyer.id === id)),
    [productId, setProductId] = useKeptDraft(`sales.new-invoice/productId`, products.some(product => product.id === prefill?.productId) ? prefill!.productId : products[0]?.id ?? '', id => products.some(product => product.id === id));
  const [quantity, setQuantity] = useKeptDraft(`sales.new-invoice/quantity`, prefill?.quantity ?? ''), [unit, setUnit] = useKeptDraft(`sales.new-invoice/unit`, prefill?.unit ?? 'kg'), [rate, setRate] = useKeptDraft(`sales.new-invoice/rate`, prefill?.rate ?? '');
  const [invoiceCurrency, setInvoiceCurrency] = useKeptDraft(`sales.new-invoice/invoiceCurrency`, prefill?.currency ?? currency);
  const [preset, setPreset] = useKeptDraft<typeof termPresets[number]['id']>(`sales.new-invoice/preset`, prefill ? (termPresets.find(item => item.terms === prefill.paymentTerms)?.id ?? 'other') : 'net30');
  const [terms, setTerms] = useKeptDraft(`sales.new-invoice/terms`, prefill?.paymentTerms ?? 'Net 30 days'), [creditDays, setCreditDays] = useKeptDraft(`sales.new-invoice/creditDays`, prefill?.creditDays ?? '30');
  const [specifications, setSpecifications] = useKeptDraft(`sales.new-invoice/specifications`, prefill?.specifications ?? ''), [delivery, setDelivery] = useKeptDraft(`sales.new-invoice/delivery`, prefill?.delivery ?? ''), [intervention, setIntervention] = useKeptDraft(`sales.new-invoice/intervention`, '');
  const initialType = typeFor(products.find(product => product.id === productId));
  const [typeChoice, setTypeChoice] = useKeptDraft(`sales.new-invoice/typeChoice`, initialType.choice), [typeText, setTypeText] = useKeptDraft(`sales.new-invoice/typeText`, initialType.text);

  const choosePreset = (value: string) => {
    const found = termPresets.find(item => item.id === value) ?? termPresets[2];
    setPreset(found.id); setTerms(found.terms); setCreditDays(String(found.days));
  };
  const chooseProduct = (value: string) => {
    setProductId(value);
    const next = typeFor(products.find(product => product.id === value));
    setTypeChoice(next.choice); setTypeText(next.text);
  };
  // The chosen buyer's last order fills in what usually repeats: rate, unit, material and terms. Everything stays editable.
  const last = lastSale(orders, lines, buyerId);
  const useLast = (next: ReturnType<typeof lastSale>) => {
    if (!next || next.currency !== invoiceCurrency) return false;
    setRate(rateText(next.priceMinor)); setUnit(next.unit);
    if (next.productId && products.some(product => product.id === next.productId)) chooseProduct(next.productId);
    const known = termPresets.find(item => item.terms === next.paymentTerms && item.days === next.creditDays);
    setPreset(known?.id ?? 'other'); setTerms(next.paymentTerms); setCreditDays(String(next.creditDays));
    return true;
  };
  // A buyer with no usable last order starts from the form's own defaults: the previous buyer's rate, material and terms
  // would otherwise stay, with no "start from" line, and look like the form's own.
  const useDefaults = () => {
    setRate(''); setUnit('kg'); setPreset('net30'); setTerms('Net 30 days'); setCreditDays('30');
    if (products[0]) chooseProduct(products[0].id);
  };
  const chooseBuyer = (value: string) => { setBuyerId(value); if (!prefill && !useLast(lastSale(orders, lines, value))) useDefaults(); };
  // A new invoice for the buyer already chosen starts from their last order too, unless something was typed.
  const started = useRef(false);
  useEffect(() => { if (started.current) return; started.current = true; if (!prefill && !rate && !quantity) useLast(last); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const selectedProduct = products.find(product => product.id === productId);
  const nextType = (typeChoice === 'other' ? typeText.trim() : typeChoice) || null;
  const line = previewOf(quantity, rate, taxRateBp, unit);
  const days = Number(creditDays) || 0;
  const buyerName = approved.find(buyer => buyer.id === buyerId)?.name ?? '';
  const preview = line && !line.error && selectedProduct ? <Summary title={t('You are issuing', 'آپ جاری کر رہے ہیں')} rows={[
    [t('Invoice to', 'انوائس بنام'), buyerName],
    [t('Goods', 'مال'), `${quantity} ${unit}`, t(`${selectedProduct.name} at ${money(line.rateMinor, invoiceCurrency)} / ${unit}`, `${isolate(selectedProduct.name)}، ${isolate(money(line.rateMinor, invoiceCurrency))} فی ${unit}`)],
    [t('Total', 'کل'), money(line.total, invoiceCurrency), t(`${money(line.subtotal, invoiceCurrency)} + GST ${money(line.tax, invoiceCurrency)} (${taxRateBp / 100}%)`, `${isolate(money(line.subtotal, invoiceCurrency))} + جی ایس ٹی ${isolate(money(line.tax, invoiceCurrency))} (${isolate(`${taxRateBp / 100}%`)})`)],
    [t('Due', 'آخری تاریخ'), dateWords(Date.now() + days * 86400000, language), t(`${days} days credit`, `${days} دن ادھار`)],
  ]} /> : <section className="invoice-preview" aria-label={t('Invoice preview', 'انوائس کا پیش نظارہ')}>
    {line?.error ? <p className="live-warning">{t('Choose a quantity and rate that give a whole amount in the smallest currency unit.', 'ایسی مقدار اور شرح منتخب کریں جو سب سے چھوٹی کرنسی اکائی میں مکمل رقم دے۔')}</p>
      : <p className="invoice-preview-empty">{t('Enter a product, quantity and rate to see the invoice.', 'انوائس دیکھنے کے لیے مصنوعات، مقدار اور شرح درج کریں۔')}</p>}
  </section>;

  return <AsyncForm title={t('New invoice', 'نئی انوائس')} detail={t('Creates a locked invoice for an approved buyer. Numbering and GST follow the sales settings.', 'کسی منظور شدہ خریدار کے لیے مقفل انوائس بناتا ہے۔ نمبر اور جی ایس ٹی سیلز سیٹنگز کے مطابق ہوں گے۔')}
    submit={t('Issue invoice', 'انوائس جاری کریں')} kept="sales.new-invoice" onCancel={onCancel} note={t('An issued invoice is locked. Corrections are made with credit notes.', 'جاری انوائس مقفل ہوتی ہے۔ اصلاح کریڈٹ نوٹ سے ہوتی ہے۔')}
    onSubmit={async () => {
      if (typeChoice === 'other' && !typeText.trim()) throw new Error(t('Enter the material type, or choose a preset.', 'مواد کی قسم درج کریں، یا کوئی پری سیٹ چنیں۔'));
      // The type is saved to the material first, so the invoice line takes it at issue time. Changing it is audited.
      if (selectedProduct && nextType !== (selectedProduct.product_type || null)) await onSaveProductType(productId, nextType, intervention);
      try {
        await onSave({
          id, buyerId, productId, quantity: Number(quantity), unit, rateMinor: fixedInput(rate, 2, 'Rate'), currency: invoiceCurrency,
          paymentTerms: terms, creditDays: Number(creditDays), ...(specifications.trim() ? { specifications: specifications.trim() } : {}),
          ...(delivery ? { deliveryAt: factoryDateValue(delivery) } : {}), ...(intervention ? { interventionReason: intervention } : {}),
        });
      } catch (error) {
        // The answer to an earlier press was lost but the invoice was issued; the values were changed since. Saying so,
        // not issuing a second invoice under a new id: the person checks Invoices, and Cancel starts a fresh one.
        if (error instanceof Error && /used for different invoice values/.test(error.message)) throw new Error(t(
          'An invoice from this form was already issued when the connection dropped, with the values from before your change. Check it under Invoices; to issue another, press Cancel and start a new one.',
          'رابطہ ٹوٹنے پر اس فارم سے ایک انوائس پہلے ہی جاری ہو چکی ہے، آپ کی تبدیلی سے پہلے والی قدروں کے ساتھ۔ اسے انوائسز میں دیکھیں؛ دوسری جاری کرنے کے لیے منسوخ دبائیں اور نئی شروع کریں۔'));
        throw error;
      }
    }}>
    {prefill && <p className="invoice-prefill-note">{t(`Corrected invoice: values start from the voided invoice ${prefill.voidedNumber}. Check each one before issuing.`, `درست شدہ انوائس: قدریں منسوخ انوائس ${prefill.voidedNumber} سے شروع ہوئیں۔ جاری کرنے سے پہلے ہر ایک چیک کریں۔`)}</p>}
    {!approved.length && <p className="live-warning">{t('No approved buyers yet. Approve a buyer before issuing an invoice.', 'ابھی کوئی منظور شدہ خریدار نہیں۔ انوائس جاری کرنے سے پہلے خریدار منظور کریں۔')}</p>}
    <Field>{t('Buyer', 'خریدار')}<select value={buyerId} onChange={event => chooseBuyer(event.target.value)} required>{approved.map(buyer => <option key={buyer.id} value={buyer.id}>{buyer.name}</option>)}</select></Field>
    {last && !prefill && <p className="sd-hint">{t(`Rate, material and terms start from ${buyerName}'s last order ${last.reference} (${money(last.priceMinor, last.currency)} a ${last.unit}, ${last.paymentTerms}). Change them if this order differs.`,
      `شرح، مواد اور شرائط ${isolate(buyerName)} کے پچھلے آرڈر ${isolate(last.reference)} سے لی گئی ہیں (${isolate(money(last.priceMinor, last.currency))} فی ${last.unit}، ${isolate(last.paymentTerms)})۔ یہ آرڈر مختلف ہو تو بدل دیں۔`)}</p>}
    <Field>{t('Product', 'مصنوعات')}<select value={productId} onChange={event => chooseProduct(event.target.value)} required>{products.map(product => <option key={product.id} value={product.id}>{product.name}, {product.product_type || t('type not set', 'قسم درج نہیں')}</option>)}</select></Field>
    <div className="invoice-form-row">
      <Field>{t('Quantity', 'مقدار')}<input type="number" inputMode="decimal" min={unit === 'kg' ? '0.001' : '1'} step={unit === 'kg' ? '0.001' : '1'} value={quantity} onChange={event => setQuantity(event.target.value)} required /></Field>
      <Field>{t('Unit', 'اکائی')}<select value={unit} onChange={event => setUnit(event.target.value)}><option value="kg">kg</option><option value="metre">{t('metre', 'میٹر')}</option><option value="piece">{t('piece', 'نگ')}</option></select></Field>
      <Field>{t('Rate per unit', 'فی اکائی شرح')}<input inputMode="decimal" value={rate} onChange={event => setRate(event.target.value)} required /></Field>
      <Field>{t('Currency', 'کرنسی')}<select value={invoiceCurrency} onChange={event => setInvoiceCurrency(event.target.value)}>{currencies.map(code => <option key={code} value={code} disabled={code !== currency}>{code}{code !== currency ? ` (${t('factory currency is ' + currency, 'فیکٹری کی کرنسی ' + currency)})` : ''}</option>)}</select></Field>
    </div>
    {preview}
    <details className="invoice-more">
      <summary>{t('More invoice details', 'انوائس کی مزید تفصیلات')}</summary>
      <div className="invoice-more-content">
        <div className="invoice-form-row">
          <Field>{t('Type', 'قسم')}<select value={typeChoice} onChange={event => setTypeChoice(event.target.value)}>
            <option value="">{t('Not set', 'درج نہیں')}</option>{typePresets.map(item => <option key={item} value={item}>{item}</option>)}<option value="other">{t('Other', 'دیگر')}</option>
          </select></Field>
          {typeChoice === 'other' && <Field>{t('Type name', 'قسم کا نام')}<input value={typeText} onChange={event => setTypeText(event.target.value)} maxLength={60} required /></Field>}
          <Field>{t('Payment terms', 'ادائیگی کی شرائط')}<select value={preset} onChange={event => choosePreset(event.target.value)}>{termPresets.map(item => <option key={item.id} value={item.id}>{t(item.en, item.ur)}</option>)}</select></Field>
          <Field>{t('Terms text', 'شرائط کا متن')}<input value={terms} onChange={event => setTerms(event.target.value)} minLength={3} maxLength={1000} required /></Field>
          <Field>{t('Credit days', 'ادھار کے دن')}<input type="number" min="0" max="365" value={creditDays} onChange={event => setCreditDays(event.target.value)} required /></Field>
          <Field>{t('Delivery date (optional)', 'ترسیل کی تاریخ (اختیاری)')}<input type="date" value={delivery} onChange={event => setDelivery(event.target.value)} /></Field>
        </div>
        {selectedProduct && nextType !== (selectedProduct.product_type || null) && <p className="invoice-type-hint">{t('Saving this invoice also changes the material’s type for future invoices. Invoices already issued keep their type.', 'یہ انوائس محفوظ کرنے سے مواد کی قسم آئندہ انوائسز کے لیے بھی بدل جائے گی۔ جاری شدہ انوائسز اپنی قسم برقرار رکھیں گی۔')}</p>}
        <Field>{t('Specifications (optional)', 'تفصیلات (اختیاری)')}<textarea value={specifications} onChange={event => setSpecifications(event.target.value)} maxLength={4000} placeholder={t('Type or quality of the material, for example combed cotton 30/1', 'مواد کی قسم یا معیار، مثلاً کومبڈ کاٹن 30/1')} /></Field>
        <InterventionField member={member} owners={[...owner]} value={intervention} onChange={setIntervention} />
      </div>
    </details>
  </AsyncForm>;
}
