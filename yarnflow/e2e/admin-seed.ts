import type { APIRequestContext } from '@playwright/test';
import { seedInspections, type QcSeed } from './qc-seed';

// The factory admin's (owner's) morning (22 Dec), entered through the app's own routes on the in-memory test database
// (no table written directly). Anas is the admin; Fahad and Zuhair are the other admins. On top of e2e/qc-seed.ts:
// - Approvals waiting for Anas: the under-count lot RCV-2044 sent up by Saima (an escalation, 200 kg, PKR 2,50,100.00 if
//   claimed); Saima's write-off of 25 kg of wet cartons from LOT-1024 (over the 10 kg stock limit); Pervaiz's award of
//   1,000 kg of "Combed cotton Ne 30/1, February" to Al-Noor at PKR 1,240.00 a kg (PKR 12,40,000.00, over the
//   PKR 5,00,000.00 purchase limit).
// - A claim to settle: Saima confirmed the 50 kg rejection on RCV-2041, so PKR 62,525.00 is claimable from Al-Noor.
// - Saima sent today's report with a note for the admin and the wet-carton write-off flagged.
// Anas set the two limits; setting a limit makes nobody a maker of the requests it gates.
const day = 86_400_000;
export const STOCK_LIMIT_KG = 10;
export const PURCHASE_LIMIT_MINOR = 50_000_000;

export interface AdminSeed extends QcSeed {
  escalation: string; adjustment: string; award: string; claim: string; report: string;
  adjustmentId: string; awardRfq: { id: string; reference: string };
}

export async function seedAdminDay(request: APIRequestContext, origin: string): Promise<AdminSeed> {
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

  await as('Anas');
  await post('/erp/admin/thresholds', { type: 'inventory_adjustment', value: STOCK_LIMIT_KG * 1000 });
  await post('/erp/admin/thresholds', { type: 'purchase', value: PURCHASE_LIMIT_MINOR });

  // The supervisor confirms the 50 kg rejection (a claim to settle), writes off wet cartons and sends today's report.
  await as('Saima');
  await post('/erp/qc/rejections/decide', { inspectionId: seed.inspections['RCV-2041'], decision: 'confirm', pin: '2468' });
  const lot = (await get<{ lots: { id: string; batch: string }[] }>('/workspace')).lots.find(row => row.batch === 'LOT-1024')!;
  const adjustmentId = crypto.randomUUID();
  await post('/erp/stock/adjustments', { id: adjustmentId, lotId: lot.id, stage: 'raw', kind: 'write_off', deltaGrams: -25_000, reason: 'Wet cartons found in store room 2, 25 kg damaged' });
  const start = new Date(now); start.setUTCHours(0, 0, 0, 0);
  const report = crypto.randomUUID();
  await post('/erp/stock/reports', { id: report, from: start.getTime() - 5 * 3_600_000, to: Date.now(), flagged: [{ objectType: 'adjustment', objectId: adjustmentId, note: 'Roof leak over store room 2 again' }], note: 'Please approve the write-off today; the roof needs fixing before the rain.' });

  // The purchase manager awards a big order: it waits for an admin.
  await as('Pervaiz');
  const rfq = (await post<{ rfq: { id: string; reference: string } }>('/erp/rfqs', { id: crypto.randomUUID(), title: 'Combed cotton Ne 30/1, February', categoryId: 'cotton', specifications: 'Combed ring-spun cotton, count 30/1, weaving grade, on paper cones', quantityMilli: 1_000_000, unit: 'kg', deliveryLocation: 'FAZ Textile, Karachi', deadlineAt: now + day, requestedDeliveryAt: now + 14 * day })).rfq;
  await post('/erp/rfqs/publish', { id: rfq.id });
  await post('/portal/login', { email: 'sales@alnoor.test', password: 'Spinning mills 2026' });
  const bid = (await post<{ bid: { id: string } }>('/portal/bids', { id: crypto.randomUUID(), rfqId: rfq.id, version: 0, quantityMilli: 1_000_000, priceMinor: 124_000, currency: 'PKR', paymentTerms: '30 days after delivery', deliveryAt: now + 12 * day, validUntil: now + 3 * day, note: '' })).bid;
  await as('Pervaiz');
  await post('/erp/bids/award', { id: bid.id, version: 1 });

  await as('Anas');
  const approvals = (await get<{ approvals: { id: string; type: string; object_id: string }[] }>('/erp/approvals')).approvals;
  const claims = (await get<{ claims: { id: string; lot_reference: string }[] }>('/erp/qc/claims')).claims;
  await request.post('/api/auth/logout', { headers });
  return {
    ...seed, adjustmentId, report, awardRfq: rfq,
    escalation: approvals.find(row => row.type === 'escalation')!.id,
    adjustment: approvals.find(row => row.type === 'inventory_adjustment')!.id,
    award: approvals.find(row => row.type === 'purchase_award')!.id,
    claim: claims.find(row => row.lot_reference === 'RCV-2041')!.id,
  };
}
