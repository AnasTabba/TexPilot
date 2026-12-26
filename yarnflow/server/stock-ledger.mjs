/** The one builder of a single-stage ledger entry: exactly one movement and its matching delta, in the caller's batch. Callers own authorization, thresholds and disposition. */
import { query, role } from './erp-utils.mjs';

const SIGN = { receive: 1, dispatch: -1, waste: -1 };
const STAGES = ['raw', 'wip', 'finished', 'cops'];
/** The ledger is immutable and balances cannot go negative (database CHECKs), so an oversized withdrawal aborts the whole batch. */
export function movementQueries(db, member, { id = crypto.randomUUID(), lotId, action, stage, deltaGrams, cartons = 0, cones = 0, note = '', sourceId = id }, now) {
  if (!Object.hasOwn(SIGN, action) || !STAGES.includes(stage) || !Number.isSafeInteger(deltaGrams) || deltaGrams === 0 || Math.sign(deltaGrams) !== SIGN[action] || !Number.isSafeInteger(cartons) || !Number.isSafeInteger(cones) || cartons < 0 || cones < 0) throw new Error('movement and delta disagree');
  const grams = Math.abs(deltaGrams);
  return [
    query(db, 'INSERT INTO movements(id,workspace_id,lot_id,action,from_stage,to_stage,grams,cartons,cones,note,actor,actor_name,reverses,request_hash,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?)',
      id, member.workspace_id, lotId, action, deltaGrams < 0 ? stage : null, deltaGrams > 0 ? stage : null, grams, cartons, cones, note, member.user_id, member.name ?? member.role, `source:${sourceId}`, now),
    query(db, 'INSERT INTO stock_deltas(id,movement_id,lot_id,stage,grams,cartons,cones) VALUES(?,?,?,?,?,?,?)', crypto.randomUUID(), id, lotId, stage, deltaGrams, Math.sign(deltaGrams) * cartons, Math.sign(deltaGrams) * cones)];
}

/** A compensating entry: the opposite of `reverses`, with its own movement and one delta per stage. Only reversal routes call it; the original stays untouched. */
export function reversalQueries(db, member, { id = crypto.randomUUID(), lotId, reverses, fromStage = null, toStage = null, grams, cartons = 0, cones = 0, note, deltas, requestHash }, now) {
  return [
    query(db, "INSERT INTO movements(id,workspace_id,lot_id,action,from_stage,to_stage,grams,cartons,cones,note,actor,actor_name,reverses,request_hash,created_at) VALUES(?,?,?,'reverse',?,?,?,?,?,?,?,?,?,?,?)",
      id, member.workspace_id, lotId, fromStage, toStage, grams, cartons, cones, note, member.user_id, member.name ?? member.role, reverses, requestHash, now),
    ...deltas.map(d => query(db, 'INSERT INTO stock_deltas(id,movement_id,lot_id,stage,grams,cartons,cones) VALUES(?,?,?,?,?,?,?)', crypto.randomUUID(), id, lotId, d.stage, d.grams, d.cartons, d.cones)),
  ];
}
/** Reversals belong to the role that made the entry, to anyone holding the reverse permission, and to admin (who must give an intervention reason). */
export function reversalIntervention(member, data, roleName) {
  return member.permissions?.includes('reverse') && !member.admin ? null : role(member, data, roleName);
}

/**
 * Opening stock (server/opening-stock.mjs): one batch (lot), one receive movement and its delta per row, set-based through
 * json_each so any number of rows takes the same few statements (D1 counts statements, and allows 100 bound values per
 * statement). `entries` is [[lotId, productId, batch, stage, movementId, grams, cartons, cones, note, deltaId], ...].
 * Each movement's request_hash is `source:opening:<import id>:<row>`: that prefix is how the history, Home and every
 * later reader tell opening stock from a delivery, a finished batch or an adjustment. No inventory_adjustments row is
 * written, so the 24-hour adjustment total, the write-off count and Analytics' adjustments never see it.
 * The lots are 'approved' (the admin vouches for stock already in the store) with no source, like lots from before the
 * QC flow. The caller guards the batch (no stock yet for these materials) and owns authorization and audit.
 */
export function openingQueries(db, member, importId, entries, now) {
  const rows = JSON.stringify(entries), w = member.workspace_id;
  const at = index => `json_extract(value,'$[${index}]')`;
  return [
    query(db, `INSERT INTO lots(id,workspace_id,product_id,batch,supplier,quality,created_at,inventory_type,source)
      SELECT ${at(0)},?,${at(1)},${at(2)},'','approved',?,${at(3)},NULL FROM json_each(?)`, w, now, rows),
    query(db, `INSERT INTO movements(id,workspace_id,lot_id,action,from_stage,to_stage,grams,cartons,cones,note,actor,actor_name,reverses,request_hash,created_at)
      SELECT ${at(4)},?,${at(0)},'receive',NULL,${at(3)},${at(5)},${at(6)},${at(7)},${at(8)},?,?,NULL,'source:opening:'||?||':'||key,? FROM json_each(?)`,
      w, member.user_id, member.name ?? member.role, importId, now, rows),
    query(db, `INSERT INTO stock_deltas(id,movement_id,lot_id,stage,grams,cartons,cones)
      SELECT ${at(9)},${at(4)},${at(0)},${at(3)},${at(5)},${at(6)},${at(7)} FROM json_each(?)`, rows),
    // Every row became exactly one movement, or the whole batch rolls back.
    query(db, "SELECT json('!') WHERE (SELECT COUNT(*) FROM movements WHERE workspace_id=? AND request_hash LIKE 'source:opening:'||?||':%')!=?", w, importId, entries.length),
  ];
}
/** The request_hash prefix every opening-stock movement carries. */
export const OPENING_SOURCE = 'source:opening:';
