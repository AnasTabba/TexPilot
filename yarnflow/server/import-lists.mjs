import { one, all, query, json, fail, keys, recordId, text, multiline, email, phone, website, viewer, audit } from './erp-utils.mjs';
import { sha256 } from './auth.mjs';
import { categoryIds, categoryQueries } from './procurement.mjs';
import { openingReferences, openingStockApi } from './opening-stock.mjs';

/**
 * "Bring in your lists" (src/ImportLists.tsx): an admin adds the factory's existing buyers or suppliers from its own
 * spreadsheet. The app sends ONE record per request, with its own request id, so a lost answer sent again is saved once
 * (SECURITY.md 3.11). Materials need no route here: the app sends them to the existing POST /api/products.
 *
 * - Admin only (viewer() with no other role). The record is added as approved, because the admin is saying "these are
 *   the people we already trade with"; the sales or purchase manager can suspend any of them as before. The audit row
 *   (`buyer.imported`, `supplier.imported`) says who added it, when, and from a list.
 * - Always the caller's own factory (workspace from the session). A request id already used anywhere is a replay only
 *   for the same admin, the same factory and the same values; anything else is 409 and never returns the record.
 * - A name already in the factory (not archived) is 409. Names are compared by nameKey (case, spacing, Unicode form and
 *   Arabic or Urdu letter variants ignored, as the preview does); two sends of one name at the same moment are caught
 *   inside the batch by the exact (case-insensitive) check. Any other failed save is a 5xx, so the app offers Try again.
 * - Text is data: direction overrides and a leading =, +, - or @ (a spreadsheet formula) are removed before it is checked
 *   and saved. The phone keeps its + because phone() accepts only + and digits.
 * - At most IMPORT_LIMIT records per person and kind in an hour, counted from the audit rows (no new table).
 * POST goes through the Origin check in inventory.mjs like every other save; the body is capped at 64 KB there.
 */
export const IMPORT_LIMIT = 500;
const HOUR = 3_600_000;
const FORMULA = /^[\s=+\-@]+/;
// Direction overrides and isolates make a name read differently from what is stored.
const DIRECTION = /[\u202a-\u202e\u2066-\u2069\u200e\u200f]/g;
/** Cell text without direction overrides and without the characters a spreadsheet reads as the start of a formula. */
export const plain = value => typeof value === 'string' ? value.replace(DIRECTION, '').replace(FORMULA, '') : value;
/** A name as compared, never as stored: the same key as nameKey in src/import-lists-parse.ts (tests check both agree). */
export const nameKey = value => plain(String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim())
  .normalize('NFKC').toLowerCase()
  .replace(/[\p{Cf}\u0640]/gu, '').replace(/[\u0622\u0623\u0625]/g, '\u0627')
  .replace(/[\u064b-\u065f\u0670]/g, '').replace(/\u064a/g, '\u06cc').replace(/\u0643/g, '\u06a9').replace(/\u0647/g, '\u06c1')
  .replace(/\s+/g, ' ').trim();
/** Whether the factory already has this company as an active buyer or an approved supplier, by nameKey. The portal
 * sign-ups refuse such a name (409), so a company brought in from a list, or approved before, does not get a second,
 * pending record; the factory gives it a login instead (server/portal-access.mjs). */
export async function companyOnFile(db, workspaceId, kind, name) {
  const table = kind === 'buyer' ? 'buyers' : 'suppliers', status = kind === 'buyer' ? 'active' : 'approved', key = nameKey(name);
  return (await all(db, `SELECT name FROM ${table} WHERE workspace_id=? AND status=?`, workspaceId, status)).some(row => nameKey(row.name) === key);
}
const optional = (value, check) => value === undefined || value === null || (typeof value === 'string' && !value.trim()) ? '' : check(value);

function buyerRow(data) {
  keys(data, ['id', 'name', 'contactName', 'email', 'phone', 'city', 'notes']);
  return { name: text(plain(data.name), 'Buyer name', 2, 120), contact: text(plain(data.contactName ?? ''), 'Contact name', 0, 80),
    email: optional(plain(data.email), email), phone: optional(data.phone, phone), city: text(plain(data.city ?? ''), 'City', 0, 100),
    notes: multiline(plain(data.notes ?? ''), 'Notes', 0, 2000) };
}
async function supplierRow(db, data) {
  keys(data, ['id', 'name', 'contactName', 'email', 'phone', 'city', 'website', 'categories']);
  return { name: text(plain(data.name), 'Company', 2, 120), contact: text(plain(data.contactName ?? ''), 'Contact name', 0, 80),
    email: optional(plain(data.email), email), phone: optional(data.phone, phone), city: text(plain(data.city ?? ''), 'City', 0, 100),
    website: optional(plain(data.website), website), categories: (await categoryIds(db, data.categories)).sort() };
}

export async function importApi(request, env, member, path, data) {
  const db = env.DB, w = member.workspace_id, now = Date.now();
  // Opening stock: the whole list in one request, all or nothing (server/opening-stock.mjs).
  if (path === '/api/erp/import/opening-stock') return data ? openingStockApi(request, env, member, data) : openingReferences(env, member);
  const kind = path === '/api/erp/import/buyers' ? 'buyer' : path === '/api/erp/import/suppliers' ? 'supplier' : null;
  if (!kind || !data) fail(404, 'Not found.');
  viewer(member);
  const buyer = kind === 'buyer', table = buyer ? 'buyers' : 'suppliers';
  const value = buyer ? buyerRow(data) : await supplierRow(db, data);
  const id = recordId(data.id), hash = await sha256(JSON.stringify(['import', kind, value]));
  const view = async replayed => json({ [kind]: await one(db, `SELECT id,name,status FROM ${table} WHERE id=? AND workspace_id=?`, id, w), replayed }, replayed ? 200 : 201);
  const replay = async () => {
    const previous = await one(db, `SELECT workspace_id,request_hash,created_by FROM ${table} WHERE id=?`, id);
    if (!previous) return null;
    if (previous.workspace_id !== w || previous.created_by !== member.user_id || previous.request_hash !== hash) fail(409, 'This request ID was already used for different values.');
    return view(true);
  };
  const done = await replay(); if (done) return done;
  const action = buyer ? 'buyer.imported' : 'supplier.imported';
  const recent = await one(db, 'SELECT COUNT(*) AS n FROM erp_audit_events WHERE workspace_id=? AND actor_id=? AND action=? AND created_at>?', w, member.user_id, action, now - HOUR);
  if (recent.n >= IMPORT_LIMIT) fail(429, buyer ? 'You added 500 buyers from lists in the last hour. Wait an hour, then bring in the rest.' : 'You added 500 suppliers from lists in the last hour. Wait an hour, then bring in the rest.');
  const taken = `SELECT 1 FROM ${table} WHERE workspace_id=? AND status!='archived' AND name=? COLLATE NOCASE`;
  const refuseTaken = () => fail(409, buyer ? 'A buyer with this name is already in TexPilot.' : 'A supplier with this name is already in TexPilot.');
  const nameTaken = async () => {
    const key = nameKey(value.name);
    return (await all(db, `SELECT name FROM ${table} WHERE workspace_id=? AND status!='archived'`, w)).some(row => nameKey(row.name) === key);
  };
  if (await nameTaken()) refuseTaken();
  const insert = buyer
    ? query(db, `INSERT INTO buyers(id,workspace_id,name,contact_name,email,phone,city,notes,status,version,request_hash,created_by,created_at,updated_at)
        SELECT ?,?,?,?,?,?,?,?,'active',1,?,?,?,? WHERE NOT EXISTS(${taken})`, id, w, value.name, value.contact, value.email, value.phone, value.city, value.notes, hash, member.user_id, now, now, w, value.name)
    : query(db, `INSERT INTO suppliers(id,workspace_id,name,contact_name,email,phone,city,website,source_url,status,version,request_hash,created_by,created_at,updated_at)
        SELECT ?,?,?,?,?,?,?,?,'','approved',1,?,?,?,? WHERE NOT EXISTS(${taken})`, id, w, value.name, value.contact, value.email, value.phone, value.city, value.website, hash, member.user_id, now, now, w, value.name);
  const after = { name: value.name, status: buyer ? 'active' : 'approved', ...(buyer ? {} : { categories: value.categories }) };
  try {
    await db.batch([insert,
      // The name was taken between the check and the insert: this malformed-JSON error rolls the whole batch back.
      query(db, "SELECT json('!') WHERE changes()=0"),
      ...(buyer ? [] : categoryQueries(db, id, value.categories)),
      buyer ? audit(db, member, 'buyer.imported', id, { name: value.name, source: 'list' }, 'staff', { objectType: 'buyer', after })
        : audit(db, member, 'supplier.imported', id, { name: value.name, source: 'list' }, 'staff', { objectType: 'supplier', after })]);
  } catch (error) {
    const raced = await replay(); if (raced) return raced;
    // Only a name that is really there now is "already in TexPilot"; anything else (a lost connection, a failed
    // category or audit row) is a 5xx, and the same request id sent again is saved once.
    if (await nameTaken()) refuseTaken();
    throw error;
  }
  return view(false);
}
