/** Dispatch cancellations (migration 0036, plan .orca/DISPATCH_CANCEL_PLAN.md). A cancelled dispatch keeps its row and
 * status; a row in dispatch_cancellations is what says it is cancelled, so every query that counts open dispatches adds
 * `liveDispatch(alias, ready)`. A live database that has not had 0036 yet has no such table: then `ready` is false, the
 * fragments are empty and every route behaves exactly as before; only the cancel route answers 503 CANCEL_NOT_READY. */
import { one } from './erp-utils.mjs';

// Once a database has the table it keeps it (the file is additive and never dropped), so only a yes is remembered.
const known = new WeakSet();
/** Whether this database has the dispatch_cancellations table. */
export async function cancellationsReady(db) {
  if (known.has(db)) return true;
  const found = !!(await one(db, "SELECT 1 AS n FROM sqlite_master WHERE type='table' AND name='dispatch_cancellations'"));
  if (found) known.add(db);
  return found;
}
/** SQL: the dispatch row `alias` has a cancellation. Use only when ready. */
export const cancelledDispatch = alias => `EXISTS(SELECT 1 FROM dispatch_cancellations dc WHERE dc.dispatch_id=${alias}.id)`;
/** SQL to append to a WHERE: " AND <not cancelled>", or nothing on a database without the table. */
export const liveDispatch = (alias, ready) => (ready ? ` AND NOT ${cancelledDispatch(alias)}` : '');
