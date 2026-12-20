import { useLanguage } from './shared/i18n';
import { PrintButton, PrintDoc, printDate, usePrintSheet } from './shared/print-sheet';
import { money } from './figures';
import { quantity, type ProcurementRfq, type Supplier } from './erp-client';
import type { OrderRecord } from './PurchaseOrders';

/** A purchase order can go on paper once it stands: approved, not cancelled. */
export const purchaseOrderPrintable = (order: OrderRecord) => order.approval_status === 'approved' && order.status !== 'cancelled';

/** The purchase order on A4, from the accepted bid's terms as they were frozen on the order. */
export function PurchaseOrderPrint({ order, rfq, supplier, factory }: { order: OrderRecord; rfq?: ProcurementRfq; supplier?: Supplier; factory: string }) {
  const { t } = useLanguage();
  const terms = order.terms;
  // The server sends the order row whole; its creation time is not in the shared client type.
  const made = (order as OrderRecord & { created_at?: number }).created_at ?? Date.now();
  const status = order.status === 'accepted' ? t('Waiting for the supplier to send', 'سپلائر کی روانگی کا انتظار')
    : order.status === 'dispatched' ? t('On the way', 'راستے میں') : order.status === 'received' ? t('Received', 'وصول ہو گیا') : order.status;
  const supplierLines = [supplier?.contact_name, supplier?.city, supplier?.email].filter(Boolean) as string[];
  return <PrintDoc factory={factory} title={t('Purchase order', 'خریداری آرڈر')} numberLabel={t('Order no.', 'آرڈر نمبر')} number={order.reference}
    date={made} status={status} className="pd-po"
    signatures={[t('Prepared by (purchasing)', 'تیار کنندہ (خریداری)'), t('Approved by', 'منظور کنندہ'), t('Accepted by supplier', 'سپلائر کی قبولیت')]}>
    <section className="pd-block pd-two">
      <div>
        <h2 className="pd-h2">{t('Supplier', 'سپلائر')}</h2>
        <p className="pd-lines"><strong><bdi>{order.supplier_name ?? supplier?.name ?? '—'}</bdi></strong>{supplierLines.map(line => <span key={line}><bdi>{line}</bdi></span>)}
          {supplier?.phone && <span><bdi dir="ltr">{supplier.phone}</bdi></span>}</p>
      </div>
      <dl className="pd-totals pd-terms">
        {rfq && <div><dt>{t('Price request', 'قیمت کی درخواست')}</dt><dd><bdi className="pd-code">{rfq.reference}</bdi></dd></div>}
        <div><dt>{t('Deliver by', 'ترسیل کی آخری تاریخ')}</dt><dd><bdi>{printDate(terms.delivery_at)}</bdi></dd></div>
        <div><dt>{t('Payment terms', 'ادائیگی کی شرائط')}</dt><dd><bdi>{terms.payment_terms || '—'}</bdi></dd></div>
      </dl>
    </section>
    {rfq?.delivery_location && <section className="pd-block"><h2 className="pd-h2">{t('Deliver to', 'ترسیل کا پتہ')}</h2><p className="pd-text"><bdi>{rfq.delivery_location}</bdi></p></section>}
    <table className="pd-table">
      <thead><tr><th>{t('Item', 'آئٹم')}</th><th className="num">{t('Quantity', 'مقدار')}</th><th className="num">{t('Rate', 'شرح')}</th><th className="num">{t('Amount', 'رقم')}</th></tr></thead>
      <tbody><tr>
        <td><strong><bdi>{terms.title}</bdi></strong>{terms.specifications && <p className="pd-text"><bdi>{terms.specifications}</bdi></p>}</td>
        <td className="num"><bdi>{quantity(order.quantity_milli)} {terms.unit}</bdi></td>
        <td className="num"><bdi>{money(terms.price_minor, terms.currency)} / {terms.unit}</bdi></td>
        <td className="num"><bdi>{money(order.total_minor, terms.currency)}</bdi></td>
      </tr></tbody>
    </table>
    <dl className="pd-totals"><div className="is-total"><dt>{t('Order total', 'آرڈر کی کل رقم')}</dt><dd><bdi>{money(order.total_minor, terms.currency)}</bdi></dd></div></dl>
    {terms.note && <p className="pd-note"><strong>{t('Supplier note', 'سپلائر کا نوٹ')}:</strong> <bdi>{terms.note}</bdi></p>}
    {order.bill_of_lading && <p className="pd-note"><strong>{t('Bill of lading', 'بل آف لیڈنگ')}:</strong> <bdi className="pd-code">{order.bill_of_lading}</bdi></p>}
  </PrintDoc>;
}

/** Print button and sheet for one purchase order record. */
export function PurchaseOrderPrintAction(props: { order: OrderRecord; rfq?: ProcurementRfq; supplier?: Supplier; factory: string }) {
  const { t } = useLanguage();
  const { print, sheet } = usePrintSheet();
  if (!purchaseOrderPrintable(props.order)) return null;
  return <div className="pb-print"><PrintButton onPrint={() => void print()} label={t('Print purchase order', 'خریداری آرڈر پرنٹ کریں')} />{sheet(<PurchaseOrderPrint {...props} />)}</div>;
}
