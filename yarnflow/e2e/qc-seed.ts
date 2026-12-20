import type { APIRequestContext } from '@playwright/test';

// Realistic inspection data for the Inspections (inspector) and Review (supervisor) screens, entered through the
// app's own routes on the in-memory test database: a supplier registers and is approved, bids on a price request,
// is awarded the order and sends the goods; the purchase manager registers four arrivals; the inspector records
// and submits three inspections and keeps one as a draft; the supervisor accepts one report and escalates one
// rejection. Nothing is written to tables directly. Used by e2e/review-inspect-phone.spec.ts and the screenshots.

const day = 86400000;
// The smallest valid JPEG (the photo route checks the type, not the picture).
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

export interface QcSeed { lots: Record<string, string>; inspections: Record<string, string>; product: string }

export async function seedInspections(request: APIRequestContext, origin: string): Promise<QcSeed> {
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

  // The supplier registers; the purchase manager approves it.
  await post('/portal/register', { company: 'Al-Noor Spinning Mills', contactName: 'Imran Siddiqui', email: 'sales@alnoor.test', phone: '+923001112233', city: 'Faisalabad', password, categories: ['cotton'] });
  await as('Pervaiz');
  const suppliers = (await get<{ suppliers: { id: string; name: string; version: number }[] }>('/erp/suppliers')).suppliers;
  const supplier = suppliers.find(row => row.name === 'Al-Noor Spinning Mills')!;
  await post('/erp/suppliers/review', { id: supplier.id, status: 'approved', version: supplier.version, reason: 'Company and contact checked by phone' });

  // A price request, the supplier's bid, the award and the supplier's dispatch notice.
  const now = Date.now();
  const rfq = (await post<{ rfq: { id: string; quantity_milli: number } }>('/erp/rfqs', { id: crypto.randomUUID(), title: 'Combed cotton Ne 30/1, weaving grade', categoryId: 'cotton', specifications: 'Combed ring-spun cotton, count 30/1, 2% moisture at most', quantityMilli: 2_500_000, unit: 'kg', deliveryLocation: 'FAZ Textile, Karachi', deadlineAt: now + day, requestedDeliveryAt: now + 7 * day })).rfq;
  await post('/erp/rfqs/publish', { id: rfq.id });
  await post('/portal/login', { email: 'sales@alnoor.test', password });
  const bid = (await post<{ bid: { id: string } }>('/portal/bids', { id: crypto.randomUUID(), rfqId: rfq.id, version: 0, quantityMilli: rfq.quantity_milli, priceMinor: 125050, currency: 'PKR', paymentTerms: '30 days after delivery', deliveryAt: now + 6 * day, validUntil: now + 3 * day, note: 'Freight included' })).bid;
  await as('Pervaiz');
  const order = (await post<{ order: { id: string } }>('/erp/bids/award', { id: bid.id, version: 1 })).order;
  await post('/portal/dispatches', { id: crypto.randomUUID(), orderId: order.id, billOfLading: 'KHI-BL-20412', carrier: 'TCS Cargo', containers: [], quantityMilli: rfq.quantity_milli, dispatchedAt: now - 2 * day, note: '' });
  await as('Pervaiz');
  const shipments = (await get<{ shipments: { id: string; purchase_order_id: string }[] }>('/erp/inbound')).shipments;
  const shipment = shipments.find(row => row.purchase_order_id === order.id)!;

  // Four arrivals of the seeded combed cotton yarn.
  const state = await get<{ lots: { batch: string; product_id: string }[] }>('/workspace');
  const product = state.lots.find(lot => lot.batch === 'LOT-1024')!.product_id;
  const lots: Record<string, string> = {};
  for (const [reference, kg, hoursAgo] of [['RCV-2041', 1200, 30], ['RCV-2042', 500, 26], ['RCV-2043', 300, 6], ['RCV-2044', 200, 20]] as const) {
    lots[reference] = crypto.randomUUID();
    await post('/erp/qc/lots', { id: lots[reference], orderId: order.id, shipmentId: shipment.id, productId: product, reference, quantityMilli: kg * 1000, supplierLot: 'AN-' + reference.slice(4), arrivedAt: Date.now() - hoursAgo * 3600000 });
  }
  // One more arrival nobody has inspected yet.
  lots['RCV-2045'] = crypto.randomUUID();
  await post('/erp/qc/lots', { id: lots['RCV-2045'], orderId: order.id, shipmentId: shipment.id, productId: product, reference: 'RCV-2045', quantityMilli: 250_000, supplierLot: 'AN-2045', arrivedAt: Date.now() - 2 * 3600000 });

  // The inspector counts, photographs and describes.
  await as('Qasim');
  const photo = async (fields: Record<string, string>) => {
    const response = await request.post('/api/erp/qc/photos', { headers, multipart: { id: crypto.randomUUID(), ...fields, photo: { name: 'cones.jpg', mimeType: 'image/jpeg', buffer: jpeg } } });
    if (!response.ok()) throw new Error(`photo: ${response.status()} ${await response.text()}`);
  };
  const inspections: Record<string, string> = {};
  const inspect = async (reference: string, acceptedKg: number, rejectedKg: number, note: string, issues: [string, string, string][], submit: boolean) => {
    const id = inspections[reference] = crypto.randomUUID();
    await post('/erp/qc/inspections', { id, lotId: lots[reference], acceptedMilli: acceptedKg * 1000, rejectedMilli: rejectedKg * 1000, note });
    if (acceptedKg) await photo({ inspectionId: id });
    for (const [type, severity, description] of issues) await post('/erp/qc/issues', { id: crypto.randomUUID(), inspectionId: id, type, severity, description });
    if (submit) await post('/erp/qc/inspections/submit', { id });
  };
  await inspect('RCV-2041', 1150, 50, 'Two cartons wet at the bottom of the container.', [['Shade variation', 'major', 'Dye lot differs from the approved sample on 6 cones, carton 14'], ['Wet cartons', 'minor', 'Cartons 31 and 32 damp; cones dry inside']], true);
  await inspect('RCV-2042', 500, 0, '', [], true);
  await inspect('RCV-2044', 0, 200, 'Whole lot under count.', [['Count out of range', 'critical', 'Tested Ne 27.4 against Ne 30/1 ordered (5 samples)']], true);
  await inspect('RCV-2043', 250, 30, '', [['Weak yarn', 'major', 'Breaks under hand test on 3 cones']], false);

  // The supervisor accepts the clean report and sends the under-count lot to the admin.
  await as('Saima');
  await post('/erp/qc/reports/decide', { inspectionId: inspections['RCV-2042'], decision: 'accept', pin: '2468' });
  await post('/erp/qc/rejections/decide', { inspectionId: inspections['RCV-2044'], decision: 'escalate', pin: '2468' });
  await request.post('/api/auth/logout', { headers });
  return { lots, inspections, product };
}
