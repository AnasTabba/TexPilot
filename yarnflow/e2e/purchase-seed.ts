import type { APIRequestContext, Page } from '@playwright/test';
import { seedInspections, type QcSeed } from './qc-seed';

// The purchase manager's morning (22 Dec), entered through the app's own routes on the in-memory test database (no table
// written directly). Pervaiz is the purchase manager. On top of e2e/qc-seed.ts (Al-Noor Spinning Mills' 2,500 kg order of
// combed cotton is on its way, five arrivals RCV-2041..2045 registered, one accepted, one waiting for the supervisor,
// one rejected and sent to the admin, one inspection still a draft, one not inspected):
// - Lahore Cotton Mills and Faisalabad Spinning Co register for cotton and are approved, so three suppliers get a cotton
//   price request.
// - "Combed cotton Ne 30/1, January" (1,000 kg) is taking bids: Al-Noor PKR 1,240.00, Lahore PKR 1,215.50 and Faisalabad
//   PKR 1,262.00 a kg.
// - "Carded cotton Ne 20/1 for towels" (600 kg) was ordered from Faisalabad and is not sent yet. The server stamps every
//   date in the future, so a test that needs it late rewrites the browser's copy of the list (lateInBrowser).
// - "Combed cotton Ne 30/1, top-up" (800 kg) was ordered from Al-Noor, who sent it on bill of lading KHI-BL-20577: it
//   waits at the gate to be registered. It is the newest price request.
// - Pervaiz rated Al-Noor once before: delivery 4, quality 4, terms 5.
export const ALNOOR = { company: 'Al-Noor Spinning Mills', contact: 'Imran Siddiqui', phone: '+923001112233' };
export const LAHORE = { company: 'Lahore Cotton Mills', contact: 'Bilal Ahmed', email: 'sales@lahorecotton.test', phone: '+923004445566' };
export const FAISALABAD = { company: 'Faisalabad Spinning Co', contact: 'Nadia Karim', email: 'orders@fsc.test', phone: '+923217778899' };
const password = 'Spinning mills 2026';
const day = 86_400_000;

export interface PurchaseSeed extends QcSeed {
  alnoorId: string; faisalabadId: string; firstOrder: string;
  january: { id: string; reference: string; bids: Record<'alnoor' | 'lahore' | 'faisalabad', string> };
  late: { id: string; reference: string }; topUp: { id: string; reference: string; shipment: string };
}

export async function seedPurchaseDay(request: APIRequestContext, origin: string): Promise<PurchaseSeed> {
  const seed = await seedInspections(request, origin);
  const headers = { Origin: origin };
  const post = async <T = Record<string, unknown>>(path: string, data: object): Promise<T> => {
    const response = await request.post('/api' + path, { data, headers });
    if (!response.ok()) throw new Error(`${path}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const get = async <T = Record<string, unknown>>(path: string): Promise<T> => (await request.get('/api' + path)).json();
  const as = (name: string) => post('/auth/login', { name, pin: '2468' });
  const now = Date.now();

  for (const supplier of [LAHORE, FAISALABAD]) await post('/portal/register', { company: supplier.company, contactName: supplier.contact, email: supplier.email, phone: supplier.phone, city: 'Faisalabad', password, categories: ['cotton'] });
  await as('Pervaiz');
  const suppliers = (await get<{ suppliers: { id: string; name: string; version: number; status: string }[] }>('/erp/suppliers')).suppliers;
  for (const row of suppliers.filter(s => s.status === 'pending')) await post('/erp/suppliers/review', { id: row.id, status: 'approved', version: row.version, reason: 'Company and contact checked by phone' });
  const id = (name: string) => suppliers.find(s => s.name === name)!.id;
  const alnoorEmail = 'sales@alnoor.test';
  const emails = { alnoor: alnoorEmail, lahore: LAHORE.email, faisalabad: FAISALABAD.email } as const;

  const rfq = async (title: string, kg: number, specifications: string) => {
    const made = (await post<{ rfq: { id: string; reference: string } }>('/erp/rfqs', { id: crypto.randomUUID(), title, categoryId: 'cotton', specifications, quantityMilli: kg * 1000, unit: 'kg', deliveryLocation: 'FAZ Textile, Karachi', deadlineAt: now + day, requestedDeliveryAt: now + 7 * day })).rfq;
    await post('/erp/rfqs/publish', { id: made.id });
    return made;
  };
  const bid = async (who: keyof typeof emails, rfqId: string, kg: number, priceMinor: number, deliveryDays: number) => {
    await post('/portal/login', { email: emails[who], password });
    const answer = (await post<{ bid: { id: string } }>('/portal/bids', { id: crypto.randomUUID(), rfqId, version: 0, quantityMilli: kg * 1000, priceMinor, currency: 'PKR', paymentTerms: '30 days after delivery', deliveryAt: now + deliveryDays * day, validUntil: now + 3 * day, note: '' })).bid;
    await as('Pervaiz');
    return answer.id;
  };

  const january = await rfq('Combed cotton Ne 30/1, January', 1000, 'Combed ring-spun cotton, count 30/1, weaving grade, on paper cones');
  const bids = { alnoor: await bid('alnoor', january.id, 1000, 124_000, 6), lahore: await bid('lahore', january.id, 1000, 121_550, 8), faisalabad: await bid('faisalabad', january.id, 1000, 126_200, 5) };

  const towels = await rfq('Carded cotton Ne 20/1 for towels', 600, 'Carded cotton, count 20/1, for terry towels');
  const lateBid = await bid('faisalabad', towels.id, 600, 98_000, 4);
  const late = (await post<{ order: { id: string; reference: string } }>('/erp/bids/award', { id: lateBid, version: 1 })).order;

  const topUp = await rfq('Combed cotton Ne 30/1, top-up', 800, 'Combed ring-spun cotton, count 30/1, 2% moisture at most');
  const topUpBid = await bid('alnoor', topUp.id, 800, 125_050, 6);
  const topUpOrder = (await post<{ order: { id: string; reference: string } }>('/erp/bids/award', { id: topUpBid, version: 1 })).order;
  await post('/portal/login', { email: alnoorEmail, password });
  await post('/portal/dispatches', { id: crypto.randomUUID(), orderId: topUpOrder.id, billOfLading: 'KHI-BL-20577', carrier: 'TCS Cargo', containers: [], quantityMilli: 800_000, dispatchedAt: now - 3_600_000, note: '' });
  await as('Pervaiz');
  const shipment = (await get<{ shipments: { id: string; purchase_order_id: string }[] }>('/erp/inbound')).shipments.find(row => row.purchase_order_id === topUpOrder.id)!;
  await post('/erp/suppliers/ratings', { id: crypto.randomUUID(), supplierId: id(ALNOOR.company), delivery: 4, quality: 4, terms: 5, comment: '' });
  const firstOrder = (await get<{ orders: { id: string; supplier_name: string; quantity_milli: number }[] }>('/erp/procurement')).orders.find(o => o.supplier_name === ALNOOR.company && o.quantity_milli === 2_500_000)!.id;
  await request.post('/api/auth/logout', { headers });
  return { ...seed, alnoorId: id(ALNOOR.company), faisalabadId: id(FAISALABAD.company), firstOrder, january: { ...january, bids }, late, topUp: { ...topUpOrder, shipment: shipment.id } };
}

/** The browser's copy of the purchasing records with one order's delivery date three days gone, as the server would
 * report it three days on (the in-memory server has no clock to move). Nothing is written: only what the page reads. */
export async function lateInBrowser(page: Page, orderId: string) {
  await page.route(/\/api\/erp\/procurement(\?.*)?$/, async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    for (const order of body.orders ?? []) if (order.id === orderId) order.terms.delivery_at = Date.now() - 3 * day;
    await route.fulfill({ response, json: body });
  });
}
