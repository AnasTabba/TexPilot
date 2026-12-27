import { one, all, query, json, fail, keys, recordId, text, integer, viewer, audit } from './erp-utils.mjs';
import { sha256 } from './auth.mjs';
import { decisionPin } from './pin-check.mjs';
import { settingsOf } from './governance.mjs';
import { openingQueries } from './stock-ledger.mjs';
import { plain } from './import-lists.mjs';

/**
 * Opening stock (src/OpeningStock.tsx, SECURITY.md 3.13): on its first day an admin brings in what is already in the
 * store, from the factory's own spreadsheet, so stock is right from day one. POST /api/erp/import/opening-stock.
 *
 * - Admin only (viewer() with no other role), with the decision PIN typed again (decisionPin: the same counted check
 *   and lock as sign-in), like the other sensitive admin steps. The workspace comes from the session.
 * - ALL OR NOTHING: the whole list is one request and one database batch. A batch that fails for any reason saves
 *   nothing; a failure that is not one of the refusals below is a 5xx, and the same request id sent again saves it once.
 * - One request id per import (the app keeps it with the draft across an idle lock). It is the audit row's record id:
 *   the same admin, factory and rows sent again get the first answer back (200) and nothing is written; anything else
 *   with that id is 409 and never returns what was saved. A guard inside the batch catches two sends at the same moment.
 * - One opening per material, ever: a material that already has any batch in the factory is refused (409 HAS_STOCK),
 *   checked before and again inside the batch. A batch exists only together with its first movement in every flow, so
 *   this is "the material already has stock history"; it also means opening batches never clash with an older empty
 *   batch. Stock that changes after the opening goes through a reasoned stock adjustment, like any other correction.
 * - Marked, not mixed: each row is a receive movement whose request_hash starts `source:opening:` (stock-ledger.mjs
 *   openingQueries). It writes no purchase receipt, QC arrival, sale, dispatch or inventory adjustment, so it is not a
 *   delivery, a sale or a write-off, and the 24-hour adjustment total, Analytics' adjustments and the supplier figures
 *   never count it. Analytics' stock on hand does include it: it is stock on hand.
 * - Location and unit cost are kept as the movement's note ("Godown 2 · PKR 450.00/kg") and in the audit row; TexPilot
 *   has no column for them and does not value stock by them.
 * - At most OPENING_ROWS rows in one import and OPENING_HOURLY rows per admin in an hour, counted from the audit rows
 *   before the batch and again inside it.
 * - Audited once per import: `stock.opening_imported` with who, how many rows and materials, kg raw and finished,
 *   cartons, cones and the kg per material.
 */
export const OPENING_ROWS = 500, OPENING_HOURLY = 500;
const HOUR = 3_600_000, MAX_GRAMS = 9_000_000_000_000;
export const HAS_STOCK = 'A material in this list already has stock in TexPilot. Opening stock is only for materials with no stock yet; change existing stock with a stock adjustment.';
const REUSED = 'This request ID was already used for different values.';
export const LOT_REFERENCE = 'A batch in this list has the same lot reference as a delivery of that material registered for inspection. Give the batch another name.';

// A delivery registered for inspection that is not yet stock: waiting, in a draft, rejected or anything else, until its
// accepted quantity is received (quality.mjs receiptQueries makes the lot with the qc_lot's own id). The import refuses
// a batch named like one of these, and the preview reads the same list (openingReferences), so they always agree.
const NOT_RECEIVED = 'NOT EXISTS(SELECT 1 FROM lots l WHERE l.id=q.id)';

/**
 * GET /api/erp/import/opening-stock (admin only, like the import): the lot references of every delivery not yet received
 * of a material that has no stock yet, so the preview flags exactly the batches the import would refuse (LOT_REFERENCE)
 * and names a batch without one around them (review fix 27 Dec 2026: it knew only the deliveries still waiting, so a
 * rejected delivery's reference passed the preview and was refused on Add). A material with stock takes no opening
 * stock, so its deliveries are left out, which also keeps the list short.
 */
export async function openingReferences(env, member) {
  viewer(member);
  const references = await all(env.DB, `SELECT q.product_id,q.reference FROM qc_lots q WHERE q.workspace_id=? AND ${NOT_RECEIVED}
    AND NOT EXISTS(SELECT 1 FROM lots s WHERE s.workspace_id=q.workspace_id AND s.product_id=q.product_id) ORDER BY q.product_id,q.reference LIMIT 5000`, member.workspace_id);
  return json({ references });
}

function rowOf(row) {
  if (!Array.isArray(row) || row.length !== 8) fail(422, 'Each opening stock row needs its eight values. Refresh the app and try again.');
  const [productId, batch, stage, grams, cartons, cones, location, cost] = row;
  if (stage !== 'raw' && stage !== 'finished') fail(422, 'Choose raw or finished stock.');
  return { productId: recordId(productId), batch: text(plain(batch), 'Batch', 1, 100), stage, grams: integer(grams, 'Weight in grams', 1, MAX_GRAMS),
    cartons: integer(cartons, 'Cartons', 0, 1_000_000_000), cones: integer(cones, 'Cones', 0, 1_000_000_000),
    location: text(plain(location ?? ''), 'Location', 0, 100), cost: cost === null ? null : integer(cost, 'Cost per kg', 0, 1_000_000_000_000) };
}
const money = minor => `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;

export async function openingStockApi(request, env, member, data) {
  const db = env.DB, w = member.workspace_id, now = Date.now();
  viewer(member);
  keys(data, ['id', 'pin', 'rows']);
  // A UUID in capitals is the same id: compared and stored in small letters, so the guards inside the batch (which match
  // the movements' request_hash) and the replay check agree on it.
  const id = recordId(data.id).toLowerCase();
  if (!Array.isArray(data.rows) || !data.rows.length || data.rows.length > OPENING_ROWS) fail(422, 'Send between 1 and 500 opening stock rows.');
  const rows = data.rows.map(rowOf);
  const seen = new Set();
  for (const row of rows) {
    const key = `${row.productId}|${row.batch.toLowerCase()}`;
    if (seen.has(key)) fail(422, 'The same material and batch appear twice in this list.');
    seen.add(key);
  }
  await decisionPin(db, member, data, now);
  const products = [...new Set(rows.map(row => row.productId))];
  const hash = await sha256(JSON.stringify(['opening', rows]));
  const totals = { rows: rows.length, materials: products.length, grams: 0, rawGrams: 0, finishedGrams: 0, cartons: 0, cones: 0, withCost: 0 };
  const byMaterial = new Map();
  for (const row of rows) {
    totals.grams += row.grams; totals[row.stage === 'raw' ? 'rawGrams' : 'finishedGrams'] += row.grams;
    totals.cartons += row.cartons; totals.cones += row.cones; if (row.cost !== null) totals.withCost++;
    const sum = byMaterial.get(row.productId) ?? { product: row.productId, rows: 0, grams: 0 };
    sum.rows++; sum.grams += row.grams; byMaterial.set(row.productId, sum);
  }
  const answer = (summary, replayed) => json({ import: { id, rows: summary.rows, materials: summary.materials, grams: summary.grams, rawGrams: summary.rawGrams, finishedGrams: summary.finishedGrams }, replayed }, replayed ? 200 : 201);
  const replay = async () => {
    const previous = await one(db, "SELECT workspace_id,actor_id,detail_json FROM erp_audit_events WHERE action='stock.opening_imported' AND record_id=?", id);
    if (!previous) return null;
    const detail = JSON.parse(previous.detail_json);
    if (previous.workspace_id !== w || previous.actor_id !== member.user_id || detail.hash !== hash) fail(409, REUSED);
    return answer(detail, true);
  };
  const done = await replay(); if (done) return done;
  // Rows this admin brought in during the last hour, counted from the audit rows: before the batch and again inside it,
  // so two imports sent at the same moment cannot pass the limit together.
  const recentRows = "SELECT COALESCE(SUM(json_extract(detail_json,'$.rows')),0) FROM erp_audit_events WHERE workspace_id=? AND actor_id=? AND action='stock.opening_imported' AND created_at>?";
  const overLimit = async () => (await one(db, `SELECT (${recentRows}) AS n`, w, member.user_id, now - HOUR)).n + rows.length > OPENING_HOURLY;
  const LIMIT = 'You brought in 500 rows of opening stock in the last hour. Wait an hour, then bring in the rest.';
  if (await overLimit()) fail(429, LIMIT);
  const list = JSON.stringify(products);
  const found = await all(db, 'SELECT id FROM products WHERE workspace_id=? AND id IN (SELECT value FROM json_each(?))', w, list);
  if (found.length !== products.length) fail(404, 'Material not found.');
  const hasStock = async () => !!await one(db, 'SELECT 1 AS n FROM lots WHERE workspace_id=? AND product_id IN (SELECT value FROM json_each(?)) LIMIT 1', w, list);
  if (await hasStock()) fail(409, HAS_STOCK, 'HAS_STOCK');
  // A delivery registered for inspection becomes a batch named by its lot reference when it is accepted (quality.mjs
  // receiptQueries). An opening batch with that name would leave the delivery unreceivable, so it is refused here.
  const pairs = JSON.stringify(rows.map(row => [row.productId, row.batch]));
  const sameReference = `SELECT 1 AS n FROM qc_lots q JOIN json_each(?) j ON q.product_id=json_extract(j.value,'$[0]') AND q.reference=json_extract(j.value,'$[1]') WHERE q.workspace_id=? AND ${NOT_RECEIVED}`;
  const clashes = async () => !!await one(db, `${sameReference} LIMIT 1`, pairs, w);
  if (await clashes()) fail(409, LOT_REFERENCE, 'LOT_REFERENCE');
  const currency = (await settingsOf(db, w)).currency;
  const entries = rows.map(row => [crypto.randomUUID(), row.productId, row.batch, row.stage, crypto.randomUUID(), row.grams, row.cartons, row.cones,
    [row.location, row.cost === null ? '' : `${currency} ${money(row.cost)}/kg`].filter(Boolean).join(' · '), crypto.randomUUID()]);
  try {
    await db.batch([
      // Sent twice at the same moment, or a material given stock meanwhile: the malformed JSON rolls the whole batch back.
      query(db, "SELECT json('!') WHERE EXISTS(SELECT 1 FROM erp_audit_events WHERE action='stock.opening_imported' AND record_id=?)", id),
      query(db, "SELECT json('!') WHERE EXISTS(SELECT 1 FROM lots WHERE workspace_id=? AND product_id IN (SELECT value FROM json_each(?)))", w, list),
      query(db, `SELECT json('!') WHERE EXISTS(${sameReference})`, pairs, w),
      query(db, `SELECT json('!') WHERE (${recentRows})+?>?`, w, member.user_id, now - HOUR, rows.length, OPENING_HOURLY),
      ...openingQueries(db, member, id, entries, now),
      audit(db, member, 'stock.opening_imported', id, { hash, ...totals, currency, byMaterial: [...byMaterial.values()] }, 'staff', { objectType: 'inventory', after: totals }),
    ]);
  } catch (error) {
    const raced = await replay(); if (raced) return raced;
    if (await hasStock()) fail(409, HAS_STOCK, 'HAS_STOCK');
    if (await clashes()) fail(409, LOT_REFERENCE, 'LOT_REFERENCE');
    if (await overLimit()) fail(429, LIMIT);
    // Anything else (a lost connection, a failed row) saved nothing: a 5xx, and the same request id saves it once.
    throw error;
  }
  return answer(totals, false);
}
