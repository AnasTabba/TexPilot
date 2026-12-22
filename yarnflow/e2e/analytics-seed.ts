import type { APIRequestContext } from '@playwright/test';

// A month of factory work for the owner's Analytics screen, entered through the app's own routes on the in-memory
// test database (nothing is written to tables directly):
// - two suppliers each send yarn; the inspector checks five arrivals; the supervisor accepts the reports and
//   confirms three rejections (Al-Noor: 200 kg under count and 50 kg shade; Crescent: 20 kg wet cartons), and one
//   more rejection waits for a decision;
// - two buyers buy: three invoices, one part paid; one sale was wanted by a date that has passed;
// - dispatch: 40 kg dispatched to Alpha Knits, 12.5 kg waiting for approval.
// Used by e2e/analytics.spec.ts and the before/after screenshots.

const day = 86400000;
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

export interface AnalyticsSeed {
  acceptedKg: number; rejectedKg: number; pendingRejectedKg: number;
  rejectedBySupplier: Record<string, number>;
  invoices: { buyer: string; totalMinor: number; paidMinor: number; creditDays: number }[];
  dispatchedKg: number; waitingKg: number; lateOrderBuyer: string;
}

export async function seedAnalytics(request: APIRequestContext, origin: string): Promise<AnalyticsSeed> {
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
  const password = 'Spinning mills 2026';
  const now = Date.now();
  await as('Anas');
  const state = await get<{ lots: { id: string; batch: string; product_id: string }[] }>('/workspace');
  const yarn = state.lots.find(lot => lot.batch === 'LOT-1024')!;

  // Each supplier registers, is approved, wins a price request and sends the goods.
  async function supplierOrder(company: string, email: string, title: string) {
    await post('/portal/register', { company, contactName: 'Sales desk', email, phone: '+923001112233', city: 'Faisalabad', password, categories: ['cotton'] });
    await as('Pervaiz');
    const supplier = (await get<{ suppliers: { id: string; name: string; version: number }[] }>('/erp/suppliers')).suppliers.find(row => row.name === company)!;
    await post('/erp/suppliers/review', { id: supplier.id, status: 'approved', version: supplier.version, reason: 'Company and contact checked by phone' });
    const rfq = (await post<{ rfq: { id: string; quantity_milli: number } }>('/erp/rfqs', { id: crypto.randomUUID(), title, categoryId: 'cotton', specifications: 'Combed ring-spun cotton, count 30/1', quantityMilli: 3_000_000, unit: 'kg', deliveryLocation: 'FAZ Textile, Karachi', deadlineAt: now + day, requestedDeliveryAt: now + 7 * day })).rfq;
    await post('/erp/rfqs/publish', { id: rfq.id });
    await post('/portal/login', { email, password });
    const bid = (await post<{ bid: { id: string } }>('/portal/bids', { id: crypto.randomUUID(), rfqId: rfq.id, version: 0, quantityMilli: rfq.quantity_milli, priceMinor: 125000, currency: 'PKR', paymentTerms: '30 days after delivery', deliveryAt: now + 6 * day, validUntil: now + 3 * day, note: '' })).bid;
    await as('Pervaiz');
    const order = (await post<{ order: { id: string } }>('/erp/bids/award', { id: bid.id, version: 1 })).order;
    await post('/portal/dispatches', { id: crypto.randomUUID(), orderId: order.id, billOfLading: 'BL-' + email.slice(0, 4), carrier: 'TCS Cargo', containers: [], quantityMilli: rfq.quantity_milli, dispatchedAt: now - 2 * day, note: '' });
    await as('Pervaiz');
    const shipment = (await get<{ shipments: { id: string; purchase_order_id: string }[] }>('/erp/inbound')).shipments.find(row => row.purchase_order_id === order.id)!;
    return { order: order.id, shipment: shipment.id };
  }
  const alNoor = await supplierOrder('Al-Noor Spinning Mills', 'sales@alnoor.test', 'Combed cotton Ne 30/1, weaving grade');
  const crescent = await supplierOrder('Crescent Yarns', 'desk@crescent.test', 'Combed cotton Ne 30/1, knitting grade');

  // Arrivals (reference, supplier, kg).
  const lots: Record<string, string> = {};
  for (const [reference, from, kg] of [['RCV-3001', alNoor, 1200], ['RCV-3002', alNoor, 500], ['RCV-3003', alNoor, 200], ['RCV-3101', crescent, 800], ['RCV-3102', crescent, 400], ['RCV-3103', crescent, 300]] as const) {
    lots[reference] = crypto.randomUUID();
    await post('/erp/qc/lots', { id: lots[reference], orderId: from.order, shipmentId: from.shipment, productId: yarn.product_id, reference, quantityMilli: kg * 1000, supplierLot: 'S-' + reference.slice(4), arrivedAt: now - 3600000 });
  }

  await as('Qasim');
  const inspections: Record<string, string> = {};
  for (const [reference, acceptedKg, rejectedKg, issues] of [
    ['RCV-3001', 1150, 50, [['Shade variation', 'major', 'Dye lot differs from the approved sample on 6 cones']]],
    ['RCV-3002', 500, 0, []],
    ['RCV-3003', 0, 200, [['Count out of range', 'critical', 'Tested Ne 27.4 against Ne 30/1 ordered']]],
    ['RCV-3101', 780, 20, [['Wet cartons', 'minor', 'Cartons 31 and 32 damp']]],
    ['RCV-3102', 400, 0, []],
    ['RCV-3103', 270, 30, [['Weak yarn', 'major', 'Breaks under hand test on 3 cones']]],
  ] as [string, number, number, [string, string, string][]][]) {
    const id = inspections[reference] = crypto.randomUUID();
    await post('/erp/qc/inspections', { id, lotId: lots[reference], acceptedMilli: acceptedKg * 1000, rejectedMilli: rejectedKg * 1000, note: '' });
    if (acceptedKg) {
      const response = await request.post('/api/erp/qc/photos', { headers, multipart: { id: crypto.randomUUID(), inspectionId: id, photo: { name: 'cones.jpg', mimeType: 'image/jpeg', buffer: jpeg } } });
      if (!response.ok()) throw new Error(`photo: ${response.status()} ${await response.text()}`);
    }
    for (const [type, severity, description] of issues) await post('/erp/qc/issues', { id: crypto.randomUUID(), inspectionId: id, type, severity, description });
    await post('/erp/qc/inspections/submit', { id });
  }
  // The supervisor accepts every report and confirms three rejections; RCV-3103's rejection still waits.
  await as('Saima');
  for (const reference of ['RCV-3001', 'RCV-3002', 'RCV-3101', 'RCV-3102', 'RCV-3103']) await post('/erp/qc/reports/decide', { inspectionId: inspections[reference], decision: 'accept', pin: '2468' });
  for (const reference of ['RCV-3001', 'RCV-3003', 'RCV-3101']) await post('/erp/qc/rejections/decide', { inspectionId: inspections[reference], decision: 'confirm', pin: '2468' });

  // Two buyers; three invoices; one part paid; Zeenat's sale was wanted three days ago and is still open.
  await as('Sana');
  const buyerIds: Record<string, string> = {};
  for (const [company, email] of [['Alpha Knits', 'alpha@example.com'], ['Zeenat Garments', 'zeenat@example.com']]) {
    await post('/buyer/register', { company, contactName: 'Buying desk', email, phone: '+923001234567', city: 'Lahore', password: 'Str0ng-pass-1234' });
    await as('Sana');
    const buyer = (await get<{ buyers: { id: string; name: string; version: number }[] }>('/erp/sales/buyers/summary')).buyers.find(row => row.name === company)!;
    await post('/erp/sales/buyers/review', { id: buyer.id, status: 'active', version: buyer.version });
    buyerIds[company] = buyer.id;
  }
  const invoices: AnalyticsSeed['invoices'] = [];
  const orders: Record<string, string> = {};
  for (const [key, buyer, kg, rate, creditDays, deliveryAt] of [
    ['alpha-1', 'Alpha Knits', 50, 120000, 30, now + 5 * day],
    ['alpha-2', 'Alpha Knits', 100, 115000, 3, now + 2 * day],
    ['zeenat-1', 'Zeenat Garments', 80, 125000, 5, now - 3 * day],
  ] as const) {
    const sale = await post<{ order: { id: string }; invoice: { id: string; total_minor: number } }>('/erp/sales/invoices/generate', {
      id: crypto.randomUUID(), buyerId: buyerIds[buyer], productId: yarn.product_id, quantity: kg, unit: 'kg', rateMinor: rate, currency: 'PKR', paymentTerms: `Net ${creditDays} days`, creditDays, deliveryAt,
    });
    const paidMinor = key === 'alpha-2' ? 4000000 : 0;
    if (paidMinor) await post('/erp/sales/payments', { id: crypto.randomUUID(), invoiceId: sale.invoice.id, amountMinor: paidMinor, receivedAt: Date.now(), note: '' });
    invoices.push({ buyer, totalMinor: sale.invoice.total_minor, paidMinor, creditDays });
    orders[key] = sale.order.id;
  }

  // Dispatch: 40 kg to Alpha Knits goes out; 12.5 kg for Alpha's second order waits for approval.
  await as('Danish');
  const ask = (orderId: string, kg: number) => post<{ dispatch: { id: string }; requestId: string }>('/erp/dispatch', { id: crypto.randomUUID(), orderId, lotId: yarn.id, quantityMilli: kg * 1000, grams: kg * 1000 });
  const out = await ask(orders['alpha-1'], 40);
  await ask(orders['alpha-2'], 12.5);
  await as('Sana');
  await post('/erp/dispatch/requests/decide', { requestId: out.requestId, decision: 'approve', pin: '2468' });
  await as('Danish');
  await post('/erp/dispatch/dispatched', { dispatchId: out.dispatch.id, vehicle: 'LES-4471', transporter: 'Daewoo Cargo' });
  await request.post('/api/auth/logout', { headers });
  return {
    acceptedKg: 1150 + 500 + 780 + 400, rejectedKg: 50 + 200 + 20, pendingRejectedKg: 30,
    rejectedBySupplier: { 'Al-Noor Spinning Mills': 250, 'Crescent Yarns': 20 },
    invoices, dispatchedKg: 40, waitingKg: 12.5, lateOrderBuyer: 'Zeenat Garments',
  };
}
