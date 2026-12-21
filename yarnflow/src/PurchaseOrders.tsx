import type { ReactNode } from 'react';
import { Truck } from 'lucide-react';
import { useLanguage } from './shared/i18n';
import { factoryTime, quantity, type ProcurementState, type PurchaseOrder } from './erp-client';
import './purchase-orders.css';

// The server row carries the order's bill of lading; the shared client type does not declare it yet.
export type OrderRecord = PurchaseOrder & { bill_of_lading?: string };
// The container list is stored as JSON text; a bad value must not break the screen.
export function containersOf(json: string): string[] {
 try { const value = JSON.parse(json); return Array.isArray(value) ? value.map(String) : []; } catch { return []; }
}

/** The specification and terms of one purchase order and its shipments, under the order's header on its record page. */
export function OrderShipments({ order, shipments, terms }: { order: OrderRecord; shipments: ProcurementState['shipments']; terms?: ReactNode }) {
 const { t } = useLanguage(); const ships = shipments.filter(s => s.purchase_order_id === order.id);
 return <section className="live-panel po-block">
  <h3>{t('Specification', 'تفصیل')}</h3>
  <p className="po-specs">{order.terms.specifications}</p>
  {terms}
  <h3>{t('Shipments', 'ترسیلات')}</h3>
  {ships.length ? ships.map(s => <div className="po-ship" key={s.id}><strong><Truck size={16} aria-hidden /><span>{t('Bill of lading', 'بل آف لیڈنگ')}: <bdi className="po-mono">{s.bill_of_lading}</bdi></span></strong><span>{s.carrier}</span><span><bdi>{quantity(s.quantity_milli)} {order.terms.unit}</bdi>{t(', ', '، ')}<bdi>{factoryTime(s.dispatched_at)}</bdi></span><span className="po-muted">{t('Containers:', 'کنٹینر:')} <bdi>{containersOf(s.containers_json).join(', ') || t('Not supplied', 'درج نہیں کیے گئے')}</bdi></span></div>) : <p className="po-muted">{t('No shipments yet', 'ابھی کوئی ترسیل نہیں')}</p>}
 </section>;
}
