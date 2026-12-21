import type { APIRequestContext } from '@playwright/test';

// Records for the two outside portals, made through the app's own routes on the in-memory test database:
// - Alpha Knits (buyer): one invoice part paid with 40 kg on the way, one quote to approve, one purchase order waiting for a quote.
// - Zeenat Garments (second buyer): one invoice of its own, so a test can check that Alpha never sees it.
// - Al-Noor Spinning Mills (supplier): one price request to answer, one order to send, one order already sent.
export const BUYER = { company: 'Alpha Knits', email: 'alpha@example.com', password: 'Str0ng-pass-1234' };
export const OTHER_BUYER = { company: 'Zeenat Garments', email: 'zeenat@example.com', password: 'Zeenat-pass-2026' };
export const SUPPLIER = { company: 'Al-Noor Spinning Mills', email: 'sales@alnoor.test', password: 'Spinning mills 2026' };
const day = 86_400_000;

export interface PortalSeed { alphaInvoice: string; alphaInvoiceId: string; zeenatInvoice: string; zeenatReference: string; quoteReference: string; sentBill: string }

export async function seedPortals(request: APIRequestContext, origin: string): Promise<PortalSeed> {
  const headers = { Origin: origin };
  const post = async <T = Record<string, unknown>>(path: string, data: object): Promise<T> => {
    const response = await request.post('/api' + path, { data, headers });
    if (!response.ok()) throw new Error(`${path}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const get = async <T = Record<string, unknown>>(path: string): Promise<T> => {
    const response = await request.get('/api' + path);
    if (!response.ok()) throw new Error(`${path}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const as = (name: string) => post('/auth/login', { name, pin: '2468' });
  const now = Date.now();
  await as('Anas');
  const yarn = (await get<{ lots: { id: string; batch: string; product_id: string }[] }>('/workspace')).lots.find(lot => lot.batch === 'LOT-1024')!;

  // Buyers register on the portal; the sales manager activates them.
  const buyerIds: Record<string, string> = {};
  for (const [buyer, contact] of [[BUYER, 'Ali Raza'], [OTHER_BUYER, 'Zeenat Bibi']] as const) {
    await post('/buyer/register', { id: crypto.randomUUID(), company: buyer.company, contactName: contact, email: buyer.email, phone: '+923001234567', city: 'Lahore', password: buyer.password });
    await as('Sana');
    const row = (await get<{ buyers: { id: string; name: string; version: number }[] }>('/erp/sales/buyers/summary')).buyers.find(b => b.name === buyer.company)!;
    await post('/erp/sales/buyers/review', { id: row.id, status: 'active', version: row.version });
    buyerIds[buyer.company] = row.id;
  }
  const sale = (buyerId: string, kg: number) => post<{ order: { id: string; reference: string }; invoice: { id: string; number: string; total_minor: number } }>('/erp/sales/invoices/generate', {
    id: crypto.randomUUID(), buyerId, productId: yarn.product_id, quantity: kg, unit: 'kg', rateMinor: 120000, currency: 'PKR', paymentTerms: 'Net 30 days', creditDays: 30, deliveryAt: now + 5 * day,
  });
  const alpha = await sale(buyerIds[BUYER.company], 50);
  await post('/erp/sales/payments', { id: crypto.randomUUID(), invoiceId: alpha.invoice.id, amountMinor: 2_000_000, receivedAt: now, note: '' });
  const zeenat = await sale(buyerIds[OTHER_BUYER.company], 80);

  // 40 kg of Alpha's order goes out: asked by dispatch, approved by sales, sent.
  await as('Danish');
  const out = await post<{ dispatch: { id: string }; requestId: string }>('/erp/dispatch', { id: crypto.randomUUID(), orderId: alpha.order.id, lotId: yarn.id, quantityMilli: 40_000, grams: 40_000 });
  await as('Sana');
  await post('/erp/dispatch/requests/decide', { requestId: out.requestId, decision: 'approve', pin: '2468' });
  await as('Danish');
  await post('/erp/dispatch/dispatched', { dispatchId: out.dispatch.id, vehicle: 'LES-4471', transporter: 'Daewoo Cargo' });

  // Alpha sends two purchase orders; the factory quotes the first.
  await post('/buyer/login', { email: BUYER.email, password: BUYER.password });
  const quoted = await post<{ po: { id: string; reference: string } }>('/buyer/pos', { id: crypto.randomUUID(), reference: 'AK-PO-77', specifications: 'Combed cotton Ne 30/1, raw white, on paper cones', quantityMilli: 200_000, unit: 'kg', requestedDeliveryAt: now + 21 * day, paymentTerms: 'Net 30 days after delivery' });
  await post('/buyer/pos', { id: crypto.randomUUID(), reference: 'AK-PO-78', specifications: 'Carded cotton Ne 20/1 for knitting', quantityMilli: 500_000, unit: 'kg', requestedDeliveryAt: now + 35 * day, paymentTerms: 'Net 45 days' });
  await post('/buyer/logout', {});
  await as('Sana');
  const revision = await post<{ revision: { id: string } }>('/erp/sales/quotes', { id: crypto.randomUUID(), poId: quoted.po.id, priceMinor: 118_000, specifications: 'Combed cotton Ne 30/1, raw white, 1.89 kg paper cones', requestedDeliveryAt: now + 20 * day, paymentTerms: 'Net 30 days after delivery', creditDays: 30, note: 'Price holds for 7 days.' });
  await post('/erp/sales/quotes/send', { id: revision.revision.id });

  // The supplier registers and is approved; three price requests reach it.
  await post('/portal/register', { id: crypto.randomUUID(), company: SUPPLIER.company, contactName: 'Imran Qureshi', email: SUPPLIER.email, phone: '+923001112233', city: 'Faisalabad', password: SUPPLIER.password, categories: ['cotton'] });
  await as('Pervaiz');
  const supplier = (await get<{ suppliers: { id: string; name: string; version: number }[] }>('/erp/suppliers')).suppliers.find(row => row.name === SUPPLIER.company)!;
  await post('/erp/suppliers/review', { id: supplier.id, status: 'approved', version: supplier.version, reason: 'Company and contact checked by phone' });
  const rfq = async (title: string, kg: number) => {
    const made = (await post<{ rfq: { id: string; quantity_milli: number } }>('/erp/rfqs', { id: crypto.randomUUID(), title, categoryId: 'cotton', specifications: `${title}. Moisture under 8.5%, CSP above 2400.`, quantityMilli: kg * 1000, unit: 'kg', deliveryLocation: 'FAZ Textile, Karachi', deadlineAt: now + 2 * day, requestedDeliveryAt: now + 9 * day })).rfq;
    await post('/erp/rfqs/publish', { id: made.id });
    return made;
  };
  const won = [await rfq('Combed cotton Ne 30/1, weaving grade', 3000), await rfq('Polyester cotton 52/48, Ne 24/1', 1200)];
  await rfq('Carded cotton Ne 16/1, open end', 2500);
  await post('/portal/login', { email: SUPPLIER.email, password: SUPPLIER.password });
  const bids = [];
  for (const r of won) bids.push((await post<{ bid: { id: string } }>('/portal/bids', { id: crypto.randomUUID(), rfqId: r.id, version: 0, quantityMilli: r.quantity_milli, priceMinor: 125_000, currency: 'PKR', paymentTerms: '30 days after delivery', deliveryAt: now + 6 * day, validUntil: now + 3 * day, note: '' })).bid);
  await as('Pervaiz');
  const orders = [];
  for (const bid of bids) orders.push((await post<{ order: { id: string } }>('/erp/bids/award', { id: bid.id, version: 1 })).order);
  await post('/portal/login', { email: SUPPLIER.email, password: SUPPLIER.password });
  await post('/portal/dispatches', { id: crypto.randomUUID(), orderId: orders[0].id, billOfLading: 'MSKU-BL-40211', carrier: 'TCS Cargo', containers: [], quantityMilli: won[0].quantity_milli, dispatchedAt: now - 2 * day, note: 'Two trucks' });
  await post('/portal/logout', {});
  await request.post('/api/auth/logout', { headers });
  return { alphaInvoice: alpha.invoice.number, alphaInvoiceId: alpha.invoice.id, zeenatInvoice: zeenat.invoice.number, zeenatReference: zeenat.order.reference, quoteReference: 'AK-PO-77', sentBill: 'MSKU-BL-40211' };
}
