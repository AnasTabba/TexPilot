// Reset a portal password the company chose and forgot (server/portal-access.mjs `resetLogin`, SECURITY.md 3.2c): an
// admin with a reason and the decision PIN gives the login a new starting password, exactly like a first one. The
// company's password stops working, every portal session of that login ends, the lock count is cleared, the company
// must choose a password again at its next sign-in within 7 days, the hourly limit counts it, a resend of the same
// request is safe, and the audit row names who reset whom without the password.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inventoryApi } from '../server/inventory.mjs';
import { GIVE_LIMIT } from '../server/portal-access.mjs';
import { STARTING_VALID_MS } from '../server/supplier-portal.mjs';
import { portalFixture, PIN } from './portal-fixture.mjs';

const uuid = () => crypto.randomUUID();
const EMAIL = 'owner@company.test', OWN = 'our own long password', REASON = 'The company called; it forgot its password';
const KINDS = [
  { kind: 'buyer', plural: 'buyers', field: 'buyerId', owner: ['Sana', 'sales_manager'], users: 'buyer_users', sessions: 'buyer_sessions', column: 'buyer_id',
    login: '/buyer/login', me: '/buyer/me', password: '/buyer/password', register: '/buyer/register', table: 'buyers', ok: 'active', extra: {},
    insert: (f, status) => f.insertBuyer({ status }) },
  { kind: 'supplier', plural: 'suppliers', field: 'supplierId', owner: ['Pervaiz', 'purchase_manager'], users: 'supplier_users', sessions: 'supplier_sessions', column: 'supplier_id',
    login: '/portal/login', me: '/portal/me', password: '/portal/password', register: '/portal/register', table: 'suppliers', ok: 'approved', extra: { categories: ['cotton'] },
    insert: (f, status) => f.insertSupplier({ status }) },
];

/** One portal request with its own cookie (the fixture's call() carries staff cookies only). */
async function portal(f, path, body, cookie) {
  const response = await inventoryApi(new Request('https://yarnflow.test/api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Origin: 'https://yarnflow.test', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), f.env);
  const text = await response.text();
  return { status: response.status, data: text.startsWith('{') ? JSON.parse(text) : null, text, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
/** Every text value in every table, to show a password is stored nowhere. */
function everyText(sql) {
  const out = [];
  for (const { name } of sql.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
    for (const row of sql.prepare(`SELECT * FROM "${name}"`).all()) for (const value of Object.values(row)) if (typeof value === 'string') out.push(value);
  }
  return out.join('\n');
}
/** A record whose login the company already moved to its own password (given by the owner role, changed at first sign-in). */
async function setup(k) {
  const f = await portalFixture();
  await f.person(...k.owner); await f.person('Qasim', 'quality_inspector'); await f.person('Bilal', 'admin');
  const recordId = await k.insert(f, k.ok);
  const given = await f.call(`/erp/portal-access/${k.plural}`, { id: uuid(), [k.field]: recordId, email: EMAIL, pin: PIN }, k.owner[0]);
  assert.equal(given.status, 201, given.text);
  const half = (await portal(f, k.login, { email: EMAIL, password: given.data.startingPassword })).cookie;
  assert.equal((await portal(f, k.password, { currentPassword: given.data.startingPassword, newPassword: OWN }, half)).status, 200);
  const loginId = f.sql.prepare(`SELECT id FROM ${k.users} WHERE ${k.column}=?`).get(recordId).id;
  return { f, recordId, loginId };
}
const reset = (f, k, recordId, extra = {}, as = 'Anas') => f.call(`/erp/portal-access/${k.plural}/reset`, { id: uuid(), [k.field]: recordId, pin: PIN, interventionReason: REASON, ...extra }, as);
const row = (f, k, id) => f.sql.prepare(`SELECT * FROM ${k.users} WHERE id=?`).get(id);
const resets = (f, k) => f.sql.prepare('SELECT * FROM erp_audit_events WHERE action=? ORDER BY created_at').all(`${k.kind}.portal_access_reset`);

for (const k of KINDS) {
  test(`${k.kind}: only an admin with a reason may reset, with the right decision PIN; nothing changes otherwise`, async () => {
    const { f, recordId, loginId } = await setup(k);
    const before = row(f, k, loginId);
    // The owner role that may give the login cannot take the company's password away; nor can any other role.
    for (const name of [k.owner[0], 'Qasim']) {
      const refused = await reset(f, k, recordId, {}, name);
      assert.equal(refused.status, 403, name); assert.equal(refused.data.startingPassword, undefined);
    }
    // An admin must say why.
    assert.equal((await reset(f, k, recordId, { interventionReason: undefined })).status, 422);
    // The decision PIN: missing and wrong refuse; a wrong one is counted toward the admin's lock (SECURITY.md 3.4).
    const missing = await f.call(`/erp/portal-access/${k.plural}/reset`, { id: uuid(), [k.field]: recordId, interventionReason: REASON }, 'Anas');
    assert.equal(missing.data.code, 'PIN_REQUIRED');
    const wrong = await reset(f, k, recordId, { pin: '9999' });
    assert.equal(wrong.status, 403); assert.equal(wrong.data.code, 'PIN_WRONG'); assert.equal(wrong.data.startingPassword, undefined);
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM erp_audit_events WHERE action='user.pin_failed'").get().n, 1);
    // Unexpected fields (a password or an email chosen by staff): 422. Another Origin: 403.
    assert.equal((await reset(f, k, recordId, { password: 'chosen by staff 123' })).status, 422);
    assert.equal((await reset(f, k, recordId, { email: 'new@company.test' })).status, 422);
    assert.equal((await f.call(`/erp/portal-access/${k.plural}/reset`, { id: uuid(), [k.field]: recordId, pin: PIN, interventionReason: REASON }, 'Anas', { Origin: 'https://evil.test' })).status, 403);
    // Nothing changed: the company's own password still signs in, straight into the portal.
    assert.deepEqual(row(f, k, loginId), before);
    assert.equal(resets(f, k).length, 0);
    const own = await portal(f, k.login, { email: EMAIL, password: OWN });
    assert.equal(own.status, 200); assert.equal(own.data.mustChangePassword, undefined);
  });

  test(`${k.kind}: a reset ends every session, the old password stops working, and the new one forces a change within 7 days`, async () => {
    const { f, recordId, loginId } = await setup(k);
    // Two devices signed in with the company's own password, and a lock count from wrong guesses (now locked).
    const phone = (await portal(f, k.login, { email: EMAIL, password: OWN })).cookie;
    const laptop = (await portal(f, k.login, { email: EMAIL, password: OWN })).cookie;
    assert.equal((await portal(f, k.me, undefined, phone)).status, 200);
    for (let i = 0; i < 5; i++) assert.equal((await portal(f, k.login, { email: EMAIL, password: 'a wrong guess ' + i })).status, 401);
    assert.equal((await portal(f, k.login, { email: EMAIL, password: OWN })).status, 429);

    const done = await reset(f, k, recordId);
    assert.equal(done.status, 200, done.text);
    assert.deepEqual(Object.keys(done.data).sort(), ['login', 'renewed', 'reset', 'startingPassword']);
    assert.equal(done.data.renewed, false); assert.equal(done.data.reset, true);
    const starting = done.data.startingPassword;
    assert.match(starting, /^[a-hj-km-np-z2-9]{4}(-[a-hj-km-np-z2-9]{4}){3}$/);
    // The email is kept; the login is marked starting, unlocked, with a fresh 7 days.
    assert.equal(done.data.login.email, EMAIL); assert.equal(done.data.login.starting, true);
    const after = row(f, k, loginId);
    assert.equal(after.email, EMAIL); assert.ok(after.password_salt.startsWith('temp$'));
    assert.equal(after.failed_attempts, 0); assert.equal(after.locked_until, 0);
    assert.ok(Math.abs(done.data.login.validUntil - (after.created_at + STARTING_VALID_MS)) < 1000);
    // Every portal session of that login ended.
    assert.equal(f.sql.prepare(`SELECT COUNT(*) AS n FROM ${k.sessions} WHERE user_id=?`).get(loginId).n, 0);
    for (const cookie of [phone, laptop]) assert.equal((await portal(f, k.me, undefined, cookie)).status, 401);
    // The company's old password no longer signs in.
    assert.equal((await portal(f, k.login, { email: EMAIL, password: OWN })).status, 401);
    // The new one gives a half-session that can only choose a password, as a first starting password does.
    const signedIn = await portal(f, k.login, { email: EMAIL, password: starting });
    assert.equal(signedIn.status, 200, signedIn.text); assert.equal(signedIn.data.mustChangePassword, true);
    assert.equal((await portal(f, k.me, undefined, signedIn.cookie)).status, 401);
    // The staff view shows the login waiting for its first sign-in again.
    const view = await f.call(`/erp/portal-access/${k.plural}/${recordId}`, undefined, 'Anas');
    assert.equal(view.data.login.starting, true); assert.equal(view.data.login.expired, false);
    // After 7 days it expires like any starting password.
    f.sql.prepare(`UPDATE ${k.users} SET created_at=? WHERE id=?`).run(Date.now() - STARTING_VALID_MS - 1000, loginId);
    const expired = await portal(f, k.login, { email: EMAIL, password: starting });
    assert.equal(expired.status, 403); assert.equal(expired.cookie, undefined);
    f.sql.prepare(`UPDATE ${k.users} SET created_at=? WHERE id=?`).run(Date.now(), loginId);
    // The company chooses a new password of its own (not the starting one), and is back in.
    const half = (await portal(f, k.login, { email: EMAIL, password: starting })).cookie;
    assert.equal((await portal(f, k.password, { currentPassword: starting, newPassword: starting.toUpperCase() }, half)).status, 422);
    assert.equal((await portal(f, k.password, { currentPassword: starting, newPassword: 'our second own password' }, half)).status, 200);
    assert.equal((await portal(f, k.me, undefined, half)).status, 200);
    assert.ok(!row(f, k, loginId).password_salt.startsWith('temp$'));
  });

  test(`${k.kind}: the audit row names who reset whom, with the reason, and the password is stored nowhere`, async () => {
    const { f, recordId, loginId } = await setup(k);
    const done = await reset(f, k, recordId, {}, 'Bilal');
    assert.equal(done.status, 200, done.text);
    const [entry] = resets(f, k);
    const bilal = f.sql.prepare("SELECT id FROM users WHERE name='Bilal'").get().id;
    assert.equal(entry.actor_id, bilal); assert.equal(entry.actor_role, 'admin');
    assert.equal(entry.record_id, recordId); assert.equal(entry.object_type, k.kind);
    assert.equal(entry.intervention_reason, REASON);
    const name = f.sql.prepare(`SELECT name FROM ${k.table} WHERE id=?`).get(recordId).name;
    const detail = JSON.parse(entry.detail_json);
    assert.deepEqual(Object.keys(detail).sort(), ['email', 'loginId', 'name', 'requestId']);
    assert.equal(detail.name, name); assert.equal(detail.email, EMAIL); assert.equal(detail.loginId, loginId);
    // Not in the audit trail, not in the login row, not in any table.
    assert.ok(!everyText(f.sql).includes(done.data.startingPassword), 'the starting password is stored nowhere');
    assert.ok(!entry.detail_json.includes(done.data.startingPassword));
  });

  test(`${k.kind}: a resend of the same request gets a new starting password; any other use of the id is 409`, async () => {
    const { f, recordId, loginId } = await setup(k);
    const body = { id: uuid(), [k.field]: recordId, pin: PIN, interventionReason: REASON };
    const path = `/erp/portal-access/${k.plural}/reset`;
    const first = await f.call(path, body, 'Anas');
    assert.equal(first.status, 200, first.text);
    // The answer was lost: the same request again from the same admin gets a new password; the lost one stops working.
    const resend = await f.call(path, body, 'Anas');
    assert.equal(resend.status, 200, resend.text); assert.equal(resend.data.renewed, true);
    assert.notEqual(resend.data.startingPassword, first.data.startingPassword);
    assert.equal((await portal(f, k.login, { email: EMAIL, password: first.data.startingPassword })).status, 401);
    assert.equal((await portal(f, k.login, { email: EMAIL, password: resend.data.startingPassword })).data.mustChangePassword, true);
    assert.equal(f.sql.prepare(`SELECT COUNT(*) AS n FROM ${k.users}`).get().n, 1);
    // Another admin, or another record, with the same id: 409, nothing returned or changed.
    const hash = row(f, k, loginId).password_hash;
    const byOther = await f.call(path, body, 'Bilal');
    assert.equal(byOther.status, 409); assert.equal(byOther.data.startingPassword, undefined);
    const otherRecord = await k.insert(f, k.ok);
    assert.equal((await f.call(path, { ...body, [k.field]: otherRecord }, 'Anas')).status, 409);
    assert.equal(row(f, k, loginId).password_hash, hash);
    // Once the company chose its own password again, the old request can never reset it.
    const half = (await portal(f, k.login, { email: EMAIL, password: resend.data.startingPassword })).cookie;
    assert.equal((await portal(f, k.password, { currentPassword: resend.data.startingPassword, newPassword: 'our second own password' }, half)).status, 200);
    const chosen = row(f, k, loginId).password_hash;
    const late = await f.call(path, body, 'Anas');
    assert.equal(late.status, 409, late.text); assert.equal(late.data.startingPassword, undefined);
    assert.equal(row(f, k, loginId).password_hash, chosen);
    assert.equal((await portal(f, k.me, undefined, half)).status, 200, 'the company stays signed in');
    // A new request (new id) is a new reset and works.
    assert.equal((await reset(f, k, recordId)).status, 200);
  });

  test(`${k.kind}: resets count toward the hourly limit of ${GIVE_LIMIT} with given and renewed logins`, async () => {
    const { f, recordId, loginId } = await setup(k);
    const anas = f.sql.prepare("SELECT id FROM users WHERE name='Anas'").get().id;
    const fill = (n, action) => { for (let i = 0; i < n; i++) f.sql.prepare("INSERT INTO erp_audit_events(id,workspace_id,actor_id,actor_type,action,record_id,detail_json,created_at) VALUES(?,?,?,'staff',?,?,'{}',?)").run(uuid(), f.workspaceId, anas, action, uuid(), Date.now()); };
    // 29 logins given in the last hour: the reset is the 30th and goes through, and is counted.
    fill(GIVE_LIMIT - 1, `${k.kind}.portal_access_given`);
    assert.equal((await reset(f, k, recordId)).status, 200);
    // So the next give (by the same admin, for another record) is over the limit.
    const other = await k.insert(f, k.ok);
    const give = await f.call(`/erp/portal-access/${k.plural}`, { id: uuid(), [k.field]: other, email: 'next@company.test', pin: PIN, interventionReason: 'Covering the desk today' }, 'Anas');
    assert.equal(give.status, 429); assert.match(give.data.error, /gave or reset 30 portal logins in the last hour/);
    // And with 30 already, a reset is refused before the PIN is checked, with nothing changed. (The company chooses its
    // own password again first, which drops the starting marker, so the login can be reset at all.)
    f.sql.prepare(`UPDATE ${k.users} SET password_salt=substr(password_salt,6) WHERE id=?`).run(loginId);
    const hash = row(f, k, loginId).password_hash;
    const limited = await reset(f, k, recordId, { pin: '9999' });
    assert.equal(limited.status, 429); assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM erp_audit_events WHERE action='user.pin_failed'").get().n, 0);
    assert.equal(row(f, k, loginId).password_hash, hash);
  });

  test(`${k.kind}: a login still on a starting password, no login, a record not ${k.ok} or of another factory: refused`, async () => {
    const f = await portalFixture();
    await f.person(...k.owner);
    const recordId = await k.insert(f, k.ok);
    // No login yet.
    const none = await reset(f, k, recordId);
    assert.equal(none.status, 409); assert.equal(none.data.error, `This ${k.kind} has no portal login yet. Give portal access instead.`);
    // A login still on its starting password: the owner's "New starting password" is the way, not a reset.
    assert.equal((await f.call(`/erp/portal-access/${k.plural}`, { id: uuid(), [k.field]: recordId, email: EMAIL, pin: PIN }, k.owner[0])).status, 201);
    const starting = await reset(f, k, recordId);
    assert.equal(starting.status, 409); assert.equal(starting.data.error, 'This login is still on a starting password. Use New starting password instead.');
    // Not there, or of another factory: 404. Suspended: 409.
    assert.equal((await reset(f, k, uuid())).status, 404);
    const workspaceB = uuid();
    f.sql.prepare('INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)').run(workspaceB, 'Second factory', Date.now());
    const elsewhere = await k.insert(f, k.ok);
    f.sql.prepare(`UPDATE ${k.table} SET workspace_id=? WHERE id=?`).run(workspaceB, elsewhere);
    assert.equal((await reset(f, k, elsewhere)).status, 404);
    f.sql.prepare(`UPDATE ${k.table} SET status='suspended' WHERE id=?`).run(recordId);
    assert.equal((await reset(f, k, recordId)).status, 409);
    assert.equal(resets(f, k).length, 0);
  });

  test(`${k.kind}: after a reset of a self-registered company, its sign-up resend cannot test the starting password`, async () => {
    const f = await portalFixture();
    const body = { id: uuid(), company: 'Hina Fabrics', contactName: 'Hina Khan', email: `hina@${k.kind}.test`, phone: '+923331234567', city: 'Lahore', password: 'A strong test password 2026', ...k.extra };
    assert.equal((await portal(f, k.register, body)).status, 201);
    f.sql.prepare(`UPDATE ${k.table} SET status=? WHERE id=?`).run(k.ok, body.id);
    const done = await reset(f, k, body.id);
    assert.equal(done.status, 200, done.text);
    // Within the sign-up's 15-minute replay window (created_at moved to now, no session, no wrong password): still 409
    // before any password check, for the starting password and for the old one.
    for (const password of [done.data.startingPassword, body.password]) assert.equal((await portal(f, k.register, { ...body, password })).status, 409);
    assert.equal((await portal(f, k.login, { email: body.email, password: done.data.startingPassword })).data.mustChangePassword, true);
  });
}

// Review 26 Dec: findings with their own tests.
for (const k of KINDS) {
  test(`${k.kind}: an old reset request id cannot undo a newer reset by another admin`, async () => {
    const { f, recordId, loginId } = await setup(k);
    const path = `/erp/portal-access/${k.plural}/reset`;
    const old = { id: uuid(), [k.field]: recordId, pin: PIN, interventionReason: REASON };
    const first = await f.call(path, old, 'Anas');
    assert.equal(first.status, 200, first.text);
    // The company chose its own password again, then forgot it again: Bilal resets it and gives the new password out.
    const half = (await portal(f, k.login, { email: EMAIL, password: first.data.startingPassword })).cookie;
    assert.equal((await portal(f, k.password, { currentPassword: first.data.startingPassword, newPassword: 'our second own password' }, half)).status, 200);
    const newer = await reset(f, k, recordId, {}, 'Bilal');
    assert.equal(newer.status, 200, newer.text);
    const hash = row(f, k, loginId).password_hash;
    // Anas's old request, sent again late (an old phone coming back online), is not the lost answer of anything now.
    const late = await f.call(path, old, 'Anas');
    assert.equal(late.status, 409, late.text); assert.equal(late.data.startingPassword, undefined);
    assert.equal(row(f, k, loginId).password_hash, hash, 'the password Bilal gave out still works');
    assert.equal((await portal(f, k.login, { email: EMAIL, password: newer.data.startingPassword })).data.mustChangePassword, true);
  });
  test(`${k.kind}: after a reset, the sign-up resend is no uncounted check of the password the company chooses next`, async () => {
    const f = await portalFixture();
    const body = { id: uuid(), company: 'Hina Fabrics', contactName: 'Hina Khan', email: `hina@${k.kind}.test`, phone: '+923331234567', city: 'Lahore', password: 'A strong test password 2026', ...k.extra };
    assert.equal((await portal(f, k.register, body)).status, 201);
    // Approved later (the sign-up's own 15 minutes are long gone), then the company forgets its password.
    f.sql.prepare(`UPDATE ${k.table} SET status=?,created_at=? WHERE id=?`).run(k.ok, Date.now() - 86400_000, body.id);
    f.sql.prepare(`UPDATE ${k.users} SET created_at=? WHERE ${k.column}=?`).run(Date.now() - 86400_000, body.id);
    const done = await reset(f, k, body.id);
    assert.equal(done.status, 200, done.text);
    // Within minutes it signs in with the starting password, chooses a new one and signs out (no session left).
    const chosen = 'our brand new own password';
    const half = (await portal(f, k.login, { email: body.email, password: done.data.startingPassword })).cookie;
    assert.equal((await portal(f, k.password, { currentPassword: done.data.startingPassword, newPassword: chosen }, half)).status, 200);
    assert.equal((await portal(f, k.login.replace('login', 'logout'), {}, half)).status, 200);
    // The old sign-up's resend must refuse before any password check: the right and a wrong guess get the same 409.
    for (const password of [chosen, 'a wrong guess at it 1']) {
      const resend = await portal(f, k.register, { ...body, password });
      assert.equal(resend.status, 409, `${password}: ${resend.text}`);
    }
  });
}
