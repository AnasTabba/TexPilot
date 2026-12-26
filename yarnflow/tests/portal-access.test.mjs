// "Give portal access" (server/portal-access.mjs, SECURITY.md 3.2b): the factory gives a buyer or supplier it already
// works with a portal login with a one-time starting password, which must be changed at the first sign-in. And a
// self-registration under a company the factory already approved is refused, so no second record appears.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inventoryApi } from '../server/inventory.mjs';
import { makeStartingPassword, GIVE_LIMIT } from '../server/portal-access.mjs';
import { STARTING_VALID_MS } from '../server/supplier-portal.mjs';
import { portalFixture, PIN } from './portal-fixture.mjs';

const uuid = () => crypto.randomUUID();
const KINDS = [
  { kind: 'buyer', plural: 'buyers', field: 'buyerId', owner: ['Sana', 'sales_manager'], other: ['Pervaiz', 'purchase_manager'], users: 'buyer_users', column: 'buyer_id',
    login: '/buyer/login', me: '/buyer/me', work: '/buyer/workspace', password: '/buyer/password', table: 'buyers', ok: 'active', register: '/buyer/register',
    insert: (f, status) => f.insertBuyer({ status }) },
  { kind: 'supplier', plural: 'suppliers', field: 'supplierId', owner: ['Pervaiz', 'purchase_manager'], other: ['Sana', 'sales_manager'], users: 'supplier_users', column: 'supplier_id',
    login: '/portal/login', me: '/portal/me', work: '/portal/workspace', password: '/portal/password', table: 'suppliers', ok: 'approved', register: '/portal/register',
    insert: (f, status) => f.insertSupplier({ status }) },
];

/** One portal request with its own cookie (the fixture's call() carries staff cookies only). */
async function portal(f, path, body, cookie, headers = {}) {
  const response = await inventoryApi(new Request('https://yarnflow.test/api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Origin: 'https://yarnflow.test', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), f.env);
  const text = await response.text();
  return { status: response.status, data: text.startsWith('{') ? JSON.parse(text) : null, text, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
async function setup(k) {
  const f = await portalFixture();
  await f.person(...k.owner); await f.person(...k.other); await f.person('Qasim', 'quality_inspector');
  const recordId = await k.insert(f, k.ok);
  return { f, recordId };
}
const give = (f, k, recordId, extra = {}, as = k.owner[0]) => f.call(`/erp/portal-access/${k.plural}`, { id: uuid(), [k.field]: recordId, email: 'owner@company.test', pin: PIN, ...extra }, as);
/** Every text value in every table, to show a password is stored nowhere. */
function everyText(sql) {
  const out = [];
  for (const { name } of sql.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
    for (const row of sql.prepare(`SELECT * FROM "${name}"`).all()) for (const value of Object.values(row)) if (typeof value === 'string') out.push(value);
  }
  return out.join('\n');
}

test('the starting password is 16 random letters and digits in four groups, with no look-alikes', () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const value = makeStartingPassword();
    assert.match(value, /^[a-hj-km-np-z2-9]{4}(-[a-hj-km-np-z2-9]{4}){3}$/);
    assert.doesNotMatch(value, /[il1o0]/);
    seen.add(value);
  }
  assert.equal(seen.size, 2000);
});

for (const k of KINDS) {
  test(`${k.kind}: the owner gives a login; the starting password is shown once, stored only hashed, and must be changed first`, async () => {
    const { f, recordId } = await setup(k);
    const given = await give(f, k, recordId);
    assert.equal(given.status, 201, given.text);
    const starting = given.data.startingPassword;
    assert.match(starting, /^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
    assert.deepEqual(Object.keys(given.data).sort(), ['login', 'renewed', 'startingPassword']);
    assert.equal(given.data.login.email, 'owner@company.test');
    const row = f.sql.prepare(`SELECT * FROM ${k.users} WHERE ${k.column}=?`).get(recordId);
    assert.ok(row.password_salt.startsWith('temp$'));
    assert.notEqual(row.password_hash, starting);
    // Nowhere in the database: not the users table, not the audit trail, not a notification.
    assert.ok(!everyText(f.sql).includes(starting), 'the starting password is stored nowhere');
    const audit = f.sql.prepare('SELECT * FROM erp_audit_events WHERE action=? AND record_id=?').get(`${k.kind}.portal_access_given`, recordId);
    assert.deepEqual(JSON.parse(audit.detail_json), { email: 'owner@company.test', loginId: row.id });
    // The GET shows staff the login, never a password.
    const view = await f.call(`/erp/portal-access/${k.plural}/${recordId}`, undefined, k.owner[0]);
    assert.equal(view.status, 200);
    assert.deepEqual(Object.keys(view.data.login).sort(), ['email', 'expired', 'starting', 'validUntil']);
    assert.equal(view.data.login.starting, true);

    // First sign-in: a half-session that can only choose a password.
    const signedIn = await portal(f, k.login, { email: 'owner@company.test', password: starting });
    assert.equal(signedIn.status, 200, signedIn.text);
    assert.equal(signedIn.data.mustChangePassword, true);
    const half = signedIn.cookie;
    assert.equal((await portal(f, k.me, undefined, half)).status, 401);
    assert.equal((await portal(f, k.work, undefined, half)).status, 401);
    // A wrong current password is refused and counted toward the lock; the same password again is refused.
    const wrong = await portal(f, k.password, { currentPassword: 'not-the-start-1', newPassword: 'our own long password' }, half);
    assert.equal(wrong.status, 403); assert.equal(wrong.data.error, 'Your current password is not right.');
    assert.equal(f.sql.prepare(`SELECT failed_attempts FROM ${k.users} WHERE id=?`).get(row.id).failed_attempts, 1);
    assert.equal((await portal(f, k.password, { currentPassword: starting, newPassword: starting }, half)).status, 422);
    assert.equal((await portal(f, k.password, { currentPassword: starting, newPassword: 'short' }, half)).status, 422);
    // A second device that signed in with the starting password is signed out by the change.
    const other = (await portal(f, k.login, { email: 'owner@company.test', password: starting })).cookie;
    const changed = await portal(f, k.password, { currentPassword: starting, newPassword: 'our own long password' }, half);
    assert.equal(changed.status, 200, changed.text);
    assert.equal((await portal(f, k.me, undefined, half)).status, 200);
    assert.equal((await portal(f, k.password, { currentPassword: 'our own long password', newPassword: 'another long password' }, other)).status, 401);
    const after = f.sql.prepare(`SELECT * FROM ${k.users} WHERE id=?`).get(row.id);
    assert.ok(!after.password_salt.startsWith('temp$')); assert.equal(after.failed_attempts, 0);
    const changeAudit = f.sql.prepare('SELECT * FROM erp_audit_events WHERE action=?').get(`${k.kind}.password_changed`);
    assert.deepEqual(JSON.parse(changeAudit.detail_json), { why: 'starting' });
    assert.equal(changeAudit.actor_type, k.kind);
    assert.ok(!everyText(f.sql).includes('our own long password'));
    // The starting password no longer works; the company's own does, with no forced change.
    assert.equal((await portal(f, k.login, { email: 'owner@company.test', password: starting })).status, 401);
    const own = await portal(f, k.login, { email: 'owner@company.test', password: 'our own long password' });
    assert.equal(own.status, 200); assert.equal(own.data.mustChangePassword, undefined);
    // A login the company chose its own password for is never replaced: 409 and nothing changes.
    const again = await give(f, k, recordId);
    assert.equal(again.status, 409); assert.match(again.data.error, /already has a portal login and signs in with its own password/);
    assert.equal(f.sql.prepare(`SELECT password_hash FROM ${k.users} WHERE id=?`).get(row.id).password_hash, after.password_hash);
  });

  test(`${k.kind}: only the owner role or an admin with a reason, with the decision PIN, on an ${k.ok} record of this factory`, async () => {
    const { f, recordId } = await setup(k);
    const count = () => f.sql.prepare(`SELECT COUNT(*) AS n FROM ${k.users}`).get().n;
    for (const name of [k.other[0], 'Qasim']) assert.equal((await give(f, k, recordId, {}, name)).status, 403, name);
    // An admin must give an intervention reason.
    assert.equal((await give(f, k, recordId, {}, 'Anas')).status, 422);
    // The decision PIN: missing, malformed and wrong refuse with nothing written; a wrong one is counted (SECURITY.md 3.4).
    assert.equal((await f.call(`/erp/portal-access/${k.plural}`, { id: uuid(), [k.field]: recordId, email: 'owner@company.test' }, k.owner[0])).data.code, 'PIN_REQUIRED');
    assert.equal((await give(f, k, recordId, { pin: '12' })).data.code, 'PIN_REQUIRED');
    const wrong = await give(f, k, recordId, { pin: '9999' });
    assert.equal(wrong.status, 403); assert.equal(wrong.data.code, 'PIN_WRONG');
    assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM erp_audit_events WHERE action='user.pin_failed'").get().n, 1);
    assert.equal(count(), 0);
    // A record that is not active/approved, and one that is not there: refused.
    const pending = await k.insert(f, 'pending');
    assert.equal((await give(f, k, pending)).status, 409);
    const suspended = await k.insert(f, 'suspended');
    assert.equal((await give(f, k, suspended)).status, 409);
    assert.equal((await give(f, k, uuid())).status, 404);
    // Unexpected fields, a bad email: 422. The Origin check holds as on every save.
    assert.equal((await give(f, k, recordId, { password: 'chosen by staff 123' })).status, 422);
    assert.equal((await give(f, k, recordId, { email: 'not an email' })).status, 422);
    assert.equal((await f.call(`/erp/portal-access/${k.plural}`, { id: uuid(), [k.field]: recordId, email: 'owner@company.test', pin: PIN }, k.owner[0], { Origin: 'https://evil.test' })).status, 403);
    assert.equal(count(), 0);
    // The admin with a reason may; the audit row carries it.
    const byAdmin = await give(f, k, recordId, { interventionReason: 'Sales manager is on leave today' }, 'Anas');
    assert.equal(byAdmin.status, 201, byAdmin.text);
    assert.equal(f.sql.prepare('SELECT intervention_reason FROM erp_audit_events WHERE action=?').get(`${k.kind}.portal_access_given`).intervention_reason, 'Sales manager is on leave today');
    // The GET is for the owner role and admins only.
    assert.equal((await f.call(`/erp/portal-access/${k.plural}/${recordId}`, undefined, 'Qasim')).status, 403);
  });

  test(`${k.kind}: a lost answer sent again gets a new starting password; another person's or another record's use of the id is 409`, async () => {
    const { f, recordId } = await setup(k);
    const body = { id: uuid(), [k.field]: recordId, email: 'owner@company.test', pin: PIN };
    const first = await f.call(`/erp/portal-access/${k.plural}`, body, k.owner[0]);
    assert.equal(first.status, 201);
    const resend = await f.call(`/erp/portal-access/${k.plural}`, body, k.owner[0]);
    assert.equal(resend.status, 200, resend.text);
    assert.equal(resend.data.renewed, true);
    assert.notEqual(resend.data.startingPassword, first.data.startingPassword);
    assert.equal(f.sql.prepare(`SELECT COUNT(*) AS n FROM ${k.users}`).get().n, 1);
    // The lost one no longer signs in; the new one does.
    assert.equal((await portal(f, k.login, { email: 'owner@company.test', password: first.data.startingPassword })).status, 401);
    assert.equal((await portal(f, k.login, { email: 'owner@company.test', password: resend.data.startingPassword })).status, 200);
    // Another person, or another record, with the same id: 409, nothing returned or changed.
    const before = f.sql.prepare(`SELECT password_hash FROM ${k.users}`).get().password_hash;
    const byAdmin = await f.call(`/erp/portal-access/${k.plural}`, { ...body, interventionReason: 'Covering the desk today' }, 'Anas');
    assert.equal(byAdmin.status, 409); assert.equal(byAdmin.data.startingPassword, undefined);
    const otherRecord = await k.insert(f, k.ok);
    assert.equal((await f.call(`/erp/portal-access/${k.plural}`, { ...body, [k.field]: otherRecord }, k.owner[0])).status, 409);
    assert.equal((await f.call(`/erp/portal-access/${k.plural}`, { ...body, email: 'other@company.test' }, k.owner[0])).status, 409);
    assert.equal(f.sql.prepare(`SELECT password_hash FROM ${k.users}`).get().password_hash, before);
    // A new request for the same unused login (new id) also renews it, with the same email only.
    assert.equal((await give(f, k, recordId, { email: 'else@company.test' })).status, 409);
    const renewed = await give(f, k, recordId);
    assert.equal(renewed.status, 200); assert.equal(renewed.data.renewed, true);
    assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM erp_audit_events WHERE action=?').get(`${k.kind}.portal_access_renewed`).n, 2);
    // A renewal ends a half-session made with the older password.
    const half = (await portal(f, k.login, { email: 'owner@company.test', password: renewed.data.startingPassword })).cookie;
    const last = await give(f, k, recordId);
    assert.equal((await portal(f, k.password, { currentPassword: renewed.data.startingPassword, newPassword: 'our own long password' }, half)).status, 401);
    assert.ok(!everyText(f.sql).includes(last.data.startingPassword));
  });

  test(`${k.kind}: a starting password expires after 7 days, the sign-in lock applies to it, and an email in use is refused`, async () => {
    const { f, recordId } = await setup(k);
    const given = await give(f, k, recordId);
    const starting = given.data.startingPassword, login = { email: 'owner@company.test', password: starting };
    // Five wrong passwords lock it: then even the right starting password is 429.
    for (let i = 0; i < 5; i++) assert.equal((await portal(f, k.login, { ...login, password: 'wrong password ' + i })).status, 401);
    assert.equal((await portal(f, k.login, login)).status, 429);
    f.sql.prepare(`UPDATE ${k.users} SET locked_until=0,failed_attempts=0`).run();
    // Older than 7 days: the right password is refused with no session, and says what to do.
    f.sql.prepare(`UPDATE ${k.users} SET created_at=?`).run(Date.now() - STARTING_VALID_MS - 1000);
    const expired = await portal(f, k.login, login);
    assert.equal(expired.status, 403); assert.equal(expired.cookie, undefined);
    assert.equal(expired.data.error, 'This starting password has expired. Ask the factory for a new one.');
    assert.equal((await f.call(`/erp/portal-access/${k.plural}/${recordId}`, undefined, k.owner[0])).data.login.expired, true);
    // The factory gives a new one, which works.
    const renewed = await give(f, k, recordId);
    assert.equal(renewed.status, 200);
    assert.equal((await portal(f, k.login, { ...login, password: renewed.data.startingPassword })).data.mustChangePassword, true);
    // Another company with an email that already has a login: 409.
    const second = await k.insert(f, k.ok);
    const taken = await give(f, k, second);
    assert.equal(taken.status, 409); assert.match(taken.data.error, /This email already has a (buyer|supplier) portal login/);
  });

  test(`${k.kind}: at most ${GIVE_LIMIT} logins given per person per hour`, async () => {
    const { f, recordId } = await setup(k);
    const actor = f.sql.prepare('SELECT id FROM users WHERE name=?').get(k.owner[0]).id;
    for (let i = 0; i < GIVE_LIMIT; i++) f.sql.prepare("INSERT INTO erp_audit_events(id,workspace_id,actor_id,actor_type,action,record_id,detail_json,created_at) VALUES(?,?,?,'staff',?,?,'{}',?)").run(uuid(), f.workspaceId, actor, `${k.kind}.portal_access_given`, uuid(), Date.now());
    const refused = await give(f, k, recordId);
    assert.equal(refused.status, 429); assert.match(refused.data.error, /gave or reset 30 portal logins in the last hour/);
    assert.equal(f.sql.prepare(`SELECT COUNT(*) AS n FROM ${k.users}`).get().n, 0);
  });

  test(`${k.kind}: self-registration under a company name the factory already approved is 409, so no second record`, async () => {
    const f = await portalFixture();
    const name = 'Noor Textiles';
    f.sql.prepare(`UPDATE ${k.table} SET name=? WHERE id=?`).run(name, await k.insert(f, k.ok));
    const body = { company: '  NOOR   textiles ', contactName: 'Noor Khan', email: 'noor@noor.test', phone: '+923001234567', city: 'Lahore', password: 'a long password 123', ...(k.kind === 'supplier' ? { categories: ['cotton'] } : {}) };
    const refused = await portal(f, k.register, body);
    assert.equal(refused.status, 409);
    assert.equal(refused.data.error, `This company is already set up with the factory. Ask the factory ${k.kind === 'buyer' ? 'sales' : 'purchase'} team for your portal login.`);
    assert.equal(f.sql.prepare(`SELECT COUNT(*) AS n FROM ${k.table}`).get().n, 1);
    assert.equal(f.sql.prepare(`SELECT COUNT(*) AS n FROM ${k.users}`).get().n, 0);
    // A different name still registers, as pending.
    assert.equal((await portal(f, k.register, { ...body, company: 'Another Mill' })).status, 201);
  });
}

test('another factory\'s buyer or supplier is 404 on both routes, and nothing is written', async () => {
  const f = await portalFixture();
  await f.person('Sana', 'sales_manager');
  const workspaceB = uuid();
  f.sql.prepare('INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)').run(workspaceB, 'Second factory', Date.now());
  const buyerB = await f.insertBuyer({ status: 'active' });
  f.sql.prepare('UPDATE buyers SET workspace_id=? WHERE id=?').run(workspaceB, buyerB);
  const supplierB = await f.insertSupplier({ status: 'approved' });
  f.sql.prepare('UPDATE suppliers SET workspace_id=? WHERE id=?').run(workspaceB, supplierB);
  assert.equal((await give(f, KINDS[0], buyerB)).status, 404);
  assert.equal((await f.call(`/erp/portal-access/buyers/${buyerB}`, undefined, 'Sana')).status, 404);
  assert.equal((await give(f, KINDS[1], supplierB, { interventionReason: 'Covering purchase today' }, 'Anas')).status, 404);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM buyer_users').get().n + f.sql.prepare('SELECT COUNT(*) AS n FROM supplier_users').get().n, 0);
});
