import type { APIRequestContext } from '@playwright/test';

// The sales manager's morning (22 Dec), entered through the app's own routes on the in-memory test database (no table
// written directly). Sana is the sales manager; Danish asks for dispatches.
// - Alpha Knits (active): bought 50 kg of LOT-1024's cotton at PKR 1,180.00 a kg on "Net 45 days" (part paid), has a
//   new request AK-PO-91 for 200 kg waiting for a quote, and accepted the quote on AK-PO-77 (ready to invoice).
// - Zeenat Garments (active): one invoice of 80 kg on "Advance payment", 0 credit days, so it falls due today. The server
//   stamps everything "now", so a test that needs it overdue rewrites the browser's copy of the list (overdueInBrowser).
// - Dispatch: Danish asks to send 40 kg on Zeenat's order and 30 kg on Alpha's; both wait for Sana's approval.
export const ALPHA = { company: 'Alpha Knits', email: 'alpha@example.com', password: 'Str0ng-pass-1234', phone: '+923001234567' };
export const ZEENAT = { company: 'Zeenat Garments', email: 'zeenat@example.com', password: 'Zeenat-pass-2026', phone: '+923217654321' };
const day = 86_400_000;

export interface SalesSeed {
  alphaId: string; zeenatId: string; productId: string; lotId: string;
  newRequest: { id: string; reference: string }; accepted: { id: string; reference: string; revisionId: string };
  alphaInvoice: { id: string; number: string; total: number; owed: number }; zeenatInvoice: { id: string; number: string; total: number };
  zeenatDispatch: string; alphaDispatch: string; zeenatOrder: string; alphaOrder: string;
}

export async function seedSalesDay(request: APIRequestContext, origin: string): Promise<SalesSeed> {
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
  type Sale = { order: { id: string; reference: string }; invoice: { id: string; number: string; total_minor: number } };
  const alphaSale = await post<Sale>('/erp/sales/invoices/generate', { id: crypto.randomUUID(), buyerId: ids[ALPHA.company], productId: yarn.product_id, quantity: 50, unit: 'kg', rateMinor: 118_000, currency: 'PKR', paymentTerms: 'Net 45 days', creditDays: 45, deliveryAt: now + 5 * day });
  await post('/erp/sales/payments', { id: crypto.randomUUID(), invoiceId: alphaSale.invoice.id, amountMinor: 2_000_000, receivedAt: now, note: '' });
  const zeenatSale = await post<Sale>('/erp/sales/invoices/generate', { id: crypto.randomUUID(), buyerId: ids[ZEENAT.company], productId: yarn.product_id, quantity: 80, unit: 'kg', rateMinor: 121_050, currency: 'PKR', paymentTerms: 'Advance payment', creditDays: 0 });

  // Alpha's two requests from the buyer portal: AK-PO-77 is quoted and accepted, AK-PO-91 waits for a quote.
  await post('/buyer/login', { email: ALPHA.email, password: ALPHA.password });
  const first = await post<{ po: { id: string; reference: string } }>('/buyer/pos', { id: crypto.randomUUID(), reference: 'AK-PO-77', specifications: 'Combed cotton Ne 30/1, raw white, on paper cones', quantityMilli: 100_000, unit: 'kg', requestedDeliveryAt: now + 21 * day, paymentTerms: 'Net 45 days' });
  const second = await post<{ po: { id: string; reference: string } }>('/buyer/pos', { id: crypto.randomUUID(), reference: 'AK-PO-91', specifications: 'Combed cotton Ne 30/1 for knitting, on paper cones', quantityMilli: 200_000, unit: 'kg', requestedDeliveryAt: now + 30 * day, paymentTerms: 'Net 45 days after delivery' });
  await post('/buyer/logout', {});
  await as('Sana');
  const revision = await post<{ revision: { id: string; version: number } }>('/erp/sales/quotes', { id: crypto.randomUUID(), poId: first.po.id, priceMinor: 118_000, specifications: 'Combed cotton Ne 30/1, raw white, 1.89 kg paper cones', requestedDeliveryAt: now + 20 * day, paymentTerms: 'Net 45 days', creditDays: 45, productId: yarn.product_id });
  await post('/erp/sales/quotes/send', { id: revision.revision.id });
  await post('/buyer/login', { email: ALPHA.email, password: ALPHA.password });
  await post('/buyer/approve', { revisionId: revision.revision.id, version: revision.revision.version });
  await post('/buyer/logout', {});

  await as('Danish');
  const zeenatOut = await post<{ dispatch: { id: string } }>('/erp/dispatch', { id: crypto.randomUUID(), orderId: zeenatSale.order.id, lotId: yarn.id, quantityMilli: 40_000, grams: 40_000 });
  const alphaOut = await post<{ dispatch: { id: string } }>('/erp/dispatch', { id: crypto.randomUUID(), orderId: alphaSale.order.id, lotId: yarn.id, quantityMilli: 30_000, grams: 30_000 });
  await request.post('/api/auth/logout', { headers });
  return {
    alphaId: ids[ALPHA.company], zeenatId: ids[ZEENAT.company], productId: yarn.product_id, lotId: yarn.id,
    newRequest: second.po, accepted: { ...first.po, revisionId: revision.revision.id },
    alphaInvoice: { id: alphaSale.invoice.id, number: alphaSale.invoice.number, total: alphaSale.invoice.total_minor, owed: alphaSale.invoice.total_minor - 2_000_000 },
    zeenatInvoice: { id: zeenatSale.invoice.id, number: zeenatSale.invoice.number, total: zeenatSale.invoice.total_minor },
    zeenatDispatch: zeenatOut.dispatch.id, alphaDispatch: alphaOut.dispatch.id, zeenatOrder: zeenatSale.order.reference, alphaOrder: alphaSale.order.reference,
  };
}

/** The browser's copy of the sales records with one invoice three days overdue, as the server would report it three
 * days on (the in-memory server has no clock to move). Nothing is written: only what the page reads changes. */
export async function overdueInBrowser(page: import('@playwright/test').Page, invoiceId: string) {
  await page.route(/\/api\/erp\/sales(\?.*)?$/, async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    for (const invoice of body.invoices ?? []) if (invoice.id === invoiceId && invoice.outstanding_minor > 0) Object.assign(invoice, { status: 'overdue', days_to_due: -3, due_at: invoice.due_at - 3 * day });
    await route.fulfill({ response, json: body });
  });
}
