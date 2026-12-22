import type { APIRequestContext } from '@playwright/test';

// The dispatch clerk's morning (22 Dec), entered through the app's own routes on the in-memory test database (no table
// written directly). Danish is the dispatch clerk, Sana the sales manager. All the yarn is the seeded LOT-1024 cotton
// (1,500 kg finished).
// - Alpha Knits: sale A (100 kg). Last week 20 kg went to them on truck LES-4521 with Daewoo Cargo and was delivered;
//   today 40 kg is approved and ready to load, with no truck named yet. Sale B (50 kg) is new: nothing asked for yet.
// - Zeenat Garments: sale Z (80 kg). 30 kg left this morning on LEB-1188 (TCS Freight) and is on the way.
export const ALPHA = { company: 'Alpha Knits', email: 'alpha@example.com', password: 'Str0ng-pass-1234', phone: '+923001234567' };
export const ZEENAT = { company: 'Zeenat Garments', email: 'zeenat@example.com', password: 'Zeenat-pass-2026', phone: '+923217654321' };
const day = 86_400_000;

export interface DispatchSeed {
  lotId: string; productId: string;
  saleA: { id: string; reference: string }; saleB: { id: string; reference: string }; saleZ: { id: string; reference: string };
  delivered: string; ready: string; onTheWay: string;
}

export async function seedDispatchDay(request: APIRequestContext, origin: string): Promise<DispatchSeed> {
  const headers = { Origin: origin };
  const post = async <T = Record<string, unknown>>(path: string, data: object): Promise<T> => {
    const response = await request.post('/api' + path, { data, headers });
    if (!response.ok()) throw new Error(`${path}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const get = async <T = Record<string, unknown>>(path: string): Promise<T> => (await request.get('/api' + path)).json();
  const as = (name: string) => post('/auth/login', { name, pin: '2468' });
  const now = Date.now();
  await as('Sana');
  const yarn = (await get<{ lots: { id: string; batch: string; product_id: string }[] }>('/workspace')).lots.find(lot => lot.batch === 'LOT-1024')!;

  const ids: Record<string, string> = {};
  for (const [buyer, contact] of [[ALPHA, 'Ali Raza'], [ZEENAT, 'Zeenat Bibi']] as const) {
    await post('/buyer/register', { id: crypto.randomUUID(), company: buyer.company, contactName: contact, email: buyer.email, phone: buyer.phone, city: 'Lahore', password: buyer.password });
    await as('Sana');
    const row = (await get<{ buyers: { id: string; name: string; version: number }[] }>('/erp/sales/buyers/summary')).buyers.find(b => b.name === buyer.company)!;
    await post('/erp/sales/buyers/review', { id: row.id, status: 'active', version: row.version });
    ids[buyer.company] = row.id;
  }
  type Sale = { order: { id: string; reference: string } };
  const sale = (buyer: string, quantity: number) => post<Sale>('/erp/sales/invoices/generate', { id: crypto.randomUUID(), buyerId: ids[buyer], productId: yarn.product_id, quantity, unit: 'kg', rateMinor: 118_000, currency: 'PKR', paymentTerms: 'Net 30 days', creditDays: 30, deliveryAt: now + 5 * day });
  const saleA = await sale(ALPHA.company, 100), saleZ = await sale(ZEENAT.company, 80);

  type Requested = { dispatch: { id: string }; requestId: string };
  const ask = async (orderId: string, kg: number) => { await as('Danish'); return post<Requested>('/erp/dispatch', { id: crypto.randomUUID(), orderId, lotId: yarn.id, quantityMilli: kg * 1000, grams: kg * 1000 }); };
  const approve = async (asked: Requested) => { await as('Sana'); await post('/erp/dispatch/requests/decide', { requestId: asked.requestId, decision: 'approve', pin: '2468' }); };
  const leave = async (asked: Requested, vehicle: string, transporter: string) => { await as('Danish'); await post('/erp/dispatch/dispatched', { dispatchId: asked.dispatch.id, vehicle, transporter }); };

  const earlier = await ask(saleA.order.id, 20);
  await approve(earlier);
  await leave(earlier, 'LES-4521', 'Daewoo Cargo');
  await post('/erp/dispatch/delivered', { dispatchId: earlier.dispatch.id, deliveryProof: 'Signed challan back' });
  const out = await ask(saleZ.order.id, 30);
  await approve(out);
  await leave(out, 'LEB-1188', 'TCS Freight');
  const ready = await ask(saleA.order.id, 40);
  await approve(ready);
  // Sale B comes last, so it is the newest sale on the list.
  await as('Sana');
  const saleB = await sale(ALPHA.company, 50);
  await request.post('/api/auth/logout', { headers });
  return {
    lotId: yarn.id, productId: yarn.product_id, saleA: saleA.order, saleB: saleB.order, saleZ: saleZ.order,
    delivered: earlier.dispatch.id, ready: ready.dispatch.id, onTheWay: out.dispatch.id,
  };
}
