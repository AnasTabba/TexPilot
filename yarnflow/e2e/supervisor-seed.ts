import type { APIRequestContext } from '@playwright/test';
import { seedInspections, type QcSeed } from './qc-seed';

// The floor supervisor's morning, entered through the app's own routes on the in-memory test database (no table
// written directly): the inspection data of e2e/qc-seed.ts (so RCV-2042's accepted 500 kg is a new raw batch,
// ready for production, and RCV-2041's report waits), plus a stock question from the sales manager and a
// shortage the dispatch clerk found on the loading bay. The test database's own LOT-1023 has 2,100 kg in production.
export interface SupervisorSeed extends QcSeed { queryId: string; issueId: string; readyBatch: string; readyLot: string }

export async function seedSupervisorDay(request: APIRequestContext, origin: string): Promise<SupervisorSeed> {
  const seed = await seedInspections(request, origin);
  const headers = { Origin: origin };
  const post = async <T = Record<string, unknown>>(path: string, data: object): Promise<T> => {
    const response = await request.post('/api' + path, { data, headers });
    if (!response.ok()) throw new Error(`${path}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const as = (name: string) => post('/auth/login', { name, pin: '2468' });
  const state = async () => (await (await request.get('/api/workspace')).json()) as { lots: { id: string; batch: string; product_id: string }[]; balances: { lot_id: string; stage: string; grams: number }[] };

  await as('Sana');
  const lots = (await state()).lots;
  const cotton = lots.find(lot => lot.batch === 'LOT-1024')!;
  const queryId = crypto.randomUUID();
  await post('/erp/stock/queries', { id: queryId, productId: cotton.product_id, quantityMilli: 1_200_000, question: 'Can we ship 1,200 kg of combed cotton by 10 January for Alpha Knits?' });

  await as('Danish');
  const issueId = crypto.randomUUID();
  await post('/erp/dispatch/stock-issues', { id: issueId, lotId: cotton.id, stage: 'finished', kind: 'shortage', differenceGrams: 12_500, description: 'Two cartons short on the loading bay: the scale reads 12.5 kg less than the ledger' });

  // The batch made from RCV-2042's accepted report: approved raw stock, nothing in production yet.
  await as('Saima');
  const now = await state();
  const fresh = now.lots.find(lot => lot.id !== cotton.id && now.balances.some(b => b.lot_id === lot.id && b.stage === 'raw' && b.grams > 0) && !now.balances.some(b => b.lot_id === lot.id && b.stage !== 'raw' && b.grams > 0) && lot.batch !== 'LOT-1022' && lot.batch !== 'LOT-1021')!;
  await request.post('/api/auth/logout', { headers });
  return { ...seed, queryId, issueId, readyBatch: fresh.batch, readyLot: fresh.id };
}
