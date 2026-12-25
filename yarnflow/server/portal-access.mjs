import { one, query, json, fail, keys, recordId, email, role, viewer, audit } from './erp-utils.mjs';
import { randomHex } from './auth.mjs';
import { passwordHash, startingPassword, startingExpired, STARTING, STARTING_VALID_MS } from './supplier-portal.mjs';
import { decisionPin } from './pin-check.mjs';

/**
 * "Give portal access" (src/PortalAccess.tsx): a buyer or supplier that the factory already works with (brought in from
 * a list, or approved) gets a portal login from the factory, instead of registering and making a second record.
 * SECURITY.md 3.2b. No schema change: the login is an ordinary buyer_users / supplier_users row whose password_salt
 * carries the STARTING marker, as staff temporary PINs do.
 *
 * - Who: the sales manager for an active buyer, the purchase manager for an approved supplier, or an admin with an
 *   intervention reason (role()). Every other role 403. The workspace comes from the session; another factory's record
 *   is 404. The decision PIN is asked again (decisionPin, the same counted check and lock as sign-in), after the request
 *   is validated and just before anything is written.
 * - What: one login per company, with the email the staff member types (by default the record's). The app makes the
 *   starting password here: 16 letters and digits from a 31-character alphabet with no look-alikes (about 79 bits),
 *   drawn with crypto.getRandomValues by rejection sampling, so no character is likelier than another. It is returned
 *   ONCE in the answer and stored only as its PBKDF2 hash. It is never written to the audit trail, a notification or a
 *   log, and the app keeps it in memory only (never in a kept draft). The company must choose its own password at its
 *   first sign-in (a half-session until then), within STARTING_VALID_MS.
 * - A login already there: if the company chose its own password, 409, and nothing changes. If it is still on a
 *   starting password (never changed), the same route gives a NEW starting password for the same email (the old one
 *   stops working; any half-session ends). That is also how a lost answer is recovered: the password cannot be shown
 *   again, so a resend gets a new one. The staff member who gave the starting password knows it anyway, so replacing
 *   one the company never used gives nobody anything new; a password the company chose is never touched.
 * - Request id (SECURITY.md 3.11): the id becomes the login row's id. The same id from the same person, factory, record
 *   and email is the resend described above; anything else is 409 and never returns anything.
 * - At most GIVE_LIMIT logins given or renewed per person per hour, counted from the audit rows (no new table).
 * - Audit: `buyer.portal_access_given` / `supplier.portal_access_given` (a new login) and `…portal_access_renewed`
 *   (a new starting password), with the email and login id, never the password.
 * POST goes through the Origin check in inventory.mjs like every other save; the body is capped at 64 KB there.
 */
export const GIVE_LIMIT = 30;
const HOUR = 3_600_000;
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const KINDS = {
  buyers: { kind: 'buyer', table: 'buyers', users: 'buyer_users', sessions: 'buyer_sessions', column: 'buyer_id', field: 'buyerId', status: 'active', owner: 'sales_manager' },
  suppliers: { kind: 'supplier', table: 'suppliers', users: 'supplier_users', sessions: 'supplier_sessions', column: 'supplier_id', field: 'supplierId', status: 'approved', owner: 'purchase_manager' },
};

/** Four groups of four (k7mq-3hxp-r9tw-v2cn): 19 characters, so it meets the portal's 12-character rule. */
export function makeStartingPassword() {
  const out = [];
  while (out.length < 16) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      // 248 = 8 × 31: bytes at or above it are dropped so every character is equally likely.
      if (byte < 248 && out.length < 16) out.push(ALPHABET[byte % 31]);
    }
  }
  return [0, 4, 8, 12].map(at => out.slice(at, at + 4).join('')).join('-');
}

const loginView = (u, now) => u ? { email: u.email, starting: startingPassword(u), expired: startingExpired(u, now), validUntil: startingPassword(u) ? u.created_at + STARTING_VALID_MS : null } : null;

export async function portalAccessApi(request, env, member, path, data) {
  const db = env.DB, w = member.workspace_id, now = Date.now();
  const [, , , , plural, recordPart] = path.split('/');
  const k = Object.hasOwn(KINDS, plural) ? KINDS[plural] : null;
  if (!k) fail(404, 'Not found.');
  const loginOf = recordIdValue => one(db, `SELECT * FROM ${k.users} WHERE ${k.column}=? ORDER BY created_at LIMIT 1`, recordIdValue);

  if (!data) {
    if (request.method !== 'GET' || !recordPart || path.split('/').length !== 6) fail(404, 'Not found.');
    viewer(member, k.owner);
    const record = await one(db, `SELECT id,status FROM ${k.table} WHERE id=? AND workspace_id=?`, recordId(recordPart), w);
    if (!record) fail(404, k.kind === 'buyer' ? 'Buyer not found.' : 'Supplier not found.');
    return json({ login: loginView(await loginOf(record.id), now) });
  }

  if (recordPart !== undefined) fail(404, 'Not found.');
  const intervention = role(member, data, k.owner);
  keys(data, ['id', k.field, 'email', 'pin', 'interventionReason']);
  const id = recordId(data.id), address = email(data.email);
  const record = await one(db, `SELECT id,name,contact_name,status FROM ${k.table} WHERE id=? AND workspace_id=?`, recordId(data[k.field]), w);
  if (!record) fail(404, k.kind === 'buyer' ? 'Buyer not found.' : 'Supplier not found.');

  // The request id names a login row. Used before: only the same person's resend for the same record and email.
  const used = await one(db, `SELECT * FROM ${k.users} WHERE id=?`, id);
  if (used) {
    const given = used[k.column] === record.id && used.email === address && await one(db,
      'SELECT 1 FROM erp_audit_events WHERE workspace_id=? AND actor_id=? AND action=? AND record_id=? AND json_extract(detail_json,\'$.loginId\')=? LIMIT 1',
      w, member.user_id, `${k.kind}.portal_access_given`, record.id, id);
    if (!given) fail(409, 'This request ID was already used for different values.');
  }
  if (record.status !== k.status) fail(409, k.kind === 'buyer' ? 'Only an active buyer can have a portal login. Approve this buyer first.' : 'Only an approved supplier can have a portal login. Approve this supplier first.');
  const login = await loginOf(record.id);
  if (login && !startingPassword(login)) fail(409, k.kind === 'buyer' ? 'This buyer already has a portal login and signs in with its own password.' : 'This supplier already has a portal login and signs in with its own password.');
  if (login && login.email !== address) fail(409, 'This company already has a portal login with another email. A new starting password keeps that email.');
  if (!login && await one(db, `SELECT 1 FROM ${k.users} WHERE email=?`, address)) fail(409, k.kind === 'buyer' ? 'This email already has a buyer portal login. Use another email.' : 'This email already has a supplier portal login. Use another email.');

  const recent = await one(db, "SELECT COUNT(*) AS n FROM erp_audit_events WHERE workspace_id=? AND actor_id=? AND action IN (?,?) AND created_at>?",
    w, member.user_id, `${k.kind}.portal_access_given`, `${k.kind}.portal_access_renewed`, now - HOUR);
  if (recent.n >= GIVE_LIMIT) fail(429, 'You gave 30 portal logins in the last hour. Wait an hour, then give the rest.');

  await decisionPin(db, member, data, now);
  const starting = makeStartingPassword(), salt = STARTING + randomHex(16), hash = await passwordHash(starting, salt);
  const answer = (status, renewed) => json({ login: { email: address, starting: true, expired: false, validUntil: now + STARTING_VALID_MS }, startingPassword: starting, renewed }, status);
  if (login) {
    // A new starting password for a login the company never used: guarded by the old hash, so two at once change it once.
    try {
      await db.batch([
        query(db, `UPDATE ${k.users} SET password_hash=?,password_salt=?,failed_attempts=0,locked_until=0,created_at=? WHERE id=? AND password_hash=? AND substr(password_salt,1,${STARTING.length})='${STARTING}'`, hash, salt, now, login.id, login.password_hash),
        query(db, "SELECT json('!') WHERE changes()=0"),
        query(db, `DELETE FROM ${k.sessions} WHERE user_id=?`, login.id),
        audit(db, member, `${k.kind}.portal_access_renewed`, record.id, { email: address, loginId: login.id }, 'staff', { objectType: k.kind, intervention }),
      ]);
    } catch { fail(409, 'This portal login changed at the same moment. Reload and try again.'); }
    return answer(200, true);
  }
  try {
    await db.batch([
      query(db, `INSERT INTO ${k.users}(id,${k.column},email,name,password_hash,password_salt,created_at) SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM ${k.users} WHERE ${k.column}=?)`,
        id, record.id, address, record.contact_name || record.name, hash, salt, now, record.id),
      query(db, "SELECT json('!') WHERE changes()=0"),
      audit(db, member, `${k.kind}.portal_access_given`, record.id, { email: address, loginId: id }, 'staff', { objectType: k.kind, intervention }),
    ]);
  } catch (error) {
    if (await loginOf(record.id)) fail(409, 'This company got a portal login at the same moment. Reload to see it.');
    if (await one(db, `SELECT 1 FROM ${k.users} WHERE email=?`, address)) fail(409, k.kind === 'buyer' ? 'This email already has a buyer portal login. Use another email.' : 'This email already has a supplier portal login. Use another email.');
    throw error;
  }
  return answer(201, false);
}
