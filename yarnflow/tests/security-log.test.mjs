// The admin's Security view (SECURITY.md 3.12): GET /api/erp/admin/security lists the security events the server
// already records, for admins only, for their own factory only, a page at a time, and never a PIN, hash or salt.
// The second factory follows tests/idor.test.mjs: one more `workspaces` row and its people, no schema change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture, PIN } from './portal-fixture.mjs';
import { userRow } from '../server/auth.mjs';
import { checkStaffPin } from '../server/pin-check.mjs';
import { factoryDayStart } from '../server/security-log.mjs';

const WRONG = '9753';
const uuid = () => crypto.randomUUID();
const get = (f, query = '', as = 'Anas') => f.call(`/erp/admin/security${query}`, undefined, as);
const userOf = (f, name) => f.sql.prepare('SELECT * FROM users WHERE name=?').get(name);

async function factoryB(f) {
  const workspaceB = uuid();
  f.sql.prepare('INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)').run(workspaceB, 'Second factory', Date.now());
  for (const [name, role] of [['Bea Admin', 'admin'], ['Bilal', 'purchase_manager']]) {
    const row = await userRow({ workspaceId: workspaceB, name, role, pin: PIN }); f.sql.prepare(row.sql).run(...row.args);
  }
  return workspaceB;
}
// A raw audit row, for paging tests and for rows a route cannot make (a record id that points into another factory).
function auditRow(f, { workspaceId = f.workspaceId, action = 'user.pin_failed', recordId, detail = {}, at = Date.now(), objectType = 'user', actorId = 'system:pin-check', role = 'system', reason = null }) {
  const id = uuid();
  f.sql.prepare(`INSERT INTO erp_audit_events(id,workspace_id,actor_id,actor_type,action,record_id,detail_json,created_at,actor_role,object_type,created_by,status,updated_at,reason)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, workspaceId, actorId, 'staff', action, recordId, JSON.stringify(detail), at, role, objectType, actorId, 'recorded', at, reason);
  return id;
}

test('an admin sees wrong sign-in PINs, the lock they caused and who is locked now, in plain fields', async () => {
  const f = await portalFixture();
  const tariqId = await f.person('Tariq', 'supervisor');
  for (let i = 0; i < 5; i++) assert.notEqual((await f.login('Tariq', WRONG)).status, 200);
  const r = await get(f);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const failed = r.data.events.filter(e => e.action === 'user.pin_failed');
  assert.equal(failed.length, 5);
  assert.deepEqual(failed.map(e => e.attempts).sort(), [1, 2, 3, 4, 5]);
  for (const e of failed) {
    assert.equal(e.where, 'sign-in'); assert.equal(e.personId, tariqId); assert.equal(e.personName, 'Tariq');
    assert.equal(e.system, true); assert.equal(e.lockedNow, true);
  }
  const lock = r.data.events.find(e => e.action === 'user.locked');
  assert.equal(lock.minutes, 5); assert.equal(lock.untilReset, false);
  assert.equal(r.data.summary.failedSignIns, 5);
  assert.equal(r.data.summary.locks, 1);
  assert.equal(r.data.summary.dayStart, factoryDayStart(Date.now()));
  assert.deepEqual(r.data.summary.lockedNow.map(p => [p.name, p.untilReset]), [['Tariq', false]]);
  assert.ok(r.data.summary.lockedNow[0].minutesLeft >= 1 && r.data.summary.lockedNow[0].minutesLeft <= 5);

  // The admin's existing reset unlocks; the view then shows the reset and nobody locked.
  assert.equal((await f.call('/erp/admin/users/update', { id: tariqId, pin: '5813' })).status, 200);
  const after = await get(f);
  assert.deepEqual(after.data.summary.lockedNow, []);
  assert.equal(after.data.summary.pinResets, 1);
  const reset = after.data.events.find(e => e.action === 'user.pin_reset');
  assert.equal(reset.actorName, 'Anas'); assert.equal(reset.personName, 'Tariq'); assert.equal(reset.lockedNow, false);
  assert.ok(after.data.events.filter(e => e.personId === tariqId).every(e => e.lockedNow === false));
});

test('no PIN, hash, salt, session or raw detail ever leaves the route', async () => {
  const f = await portalFixture();
  const tariqId = await f.person('Tariq', 'supervisor');
  for (let i = 0; i < 5; i++) await f.login('Tariq', WRONG);
  assert.equal((await f.call('/erp/admin/users/update', { id: tariqId, pin: '5813' })).status, 200);
  await f.person('Saima', 'supervisor');
  assert.equal((await f.call('/auth/pin', { currentPin: WRONG, newPin: '7391' }, 'Saima')).status, 403);
  assert.equal((await f.call('/auth/pin', { currentPin: PIN, newPin: '7391' }, 'Saima')).status, 200);
  const r = await get(f);
  assert.equal(r.status, 200, r.text);
  for (const user of f.sql.prepare('SELECT pin_hash,pin_salt FROM users').all()) {
    for (const secret of [user.pin_hash, user.pin_salt.replace(/^(temp|own)\$/, '')].filter(value => value.length > 8)) assert.ok(!r.text.includes(secret), 'a PIN hash or salt leaked');
  }
  for (const session of f.sql.prepare('SELECT token_hash FROM sessions').all()) assert.ok(!r.text.includes(session.token_hash));
  // A PIN must not appear in any value a person could read. Ids (UUIDs) and millisecond times are random digits and can
  // hold "5813" by chance, which made this flaky on CI; they are checked to be ids and times, then left out of the search.
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const readable = [];
  (function walk(value, key) {
    if (Array.isArray(value)) value.forEach(item => walk(item, key));
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, k);
    else if (typeof value === 'string' && (UUID.test(value) || (key === 'next' && /^\d{13}:[0-9a-f-]{36}$/i.test(value)))) return;
    else if (typeof value === 'number' && /^(at|cursor|untilReset|.*At)$/.test(key ?? '') && value > 1e12) return;
    else readable.push(String(value));
  })(JSON.parse(r.text));
  for (const pin of [WRONG, '5813', '7391', PIN]) assert.ok(!readable.some(text => text.includes(pin)), `PIN ${pin} appears in the answer`);
  assert.doesNotMatch(r.text, /pin_hash|pin_salt|detail_json|token|old_json|new_json/);
  const allowed = new Set(['id', 'action', 'at', 'actorName', 'actorRole', 'system', 'personId', 'personName', 'lockedNow', 'lockedUntilReset', 'where', 'attempts', 'minutes', 'untilReset', 'fromRole', 'toRole', 'fromName', 'toName', 'limit', 'requestType', 'reason', 'interventionReason',
    'device', 'browser', 'mustChangePin', 'pinWhy', 'devices', 'cause', 'workKind', 'workWhy', 'lockEnded', 'lockEndedAt']);
  for (const event of r.data.events) for (const key of Object.keys(event)) assert.ok(allowed.has(key), `unexpected field ${key}`);
  assert.ok(r.data.events.some(e => e.action === 'user.pin_changed' && e.actorName === 'Saima'));
  assert.ok(r.data.events.some(e => e.action === 'user.pin_failed' && e.where === 'pin-change'));
});

test('every role but admin gets 403, for every filter, and a half-signed-in admin gets 401', async () => {
  const f = await portalFixture();
  for (const [name, role] of [['Pervaiz', 'purchase_manager'], ['Qasim', 'quality_inspector'], ['Saima', 'supervisor'], ['Sana', 'sales_manager'], ['Danish', 'dispatch']]) {
    await f.person(name, role);
    for (const query of ['', '?kind=sign-in', '?kind=locks', '?kind=approvals', '?kind=pins', '?limit=1']) {
      const r = await get(f, query, name);
      assert.equal(r.status, 403, `${role} ${query}: ${r.text}`);
      assert.deepEqual(Object.keys(r.data), ['error']);
    }
  }
  assert.equal((await get(f, '', null)).status, 401);
  // An admin whose PIN was set by another admin has a half-session until they choose their own PIN.
  const row = await userRow({ workspaceId: f.workspaceId, name: 'Nadia', role: 'admin', pin: '5813', createdBy: f.adminId, temporary: true });
  f.sql.prepare(row.sql).run(...row.args);
  const half = await f.login('Nadia', '5813');
  assert.equal(half.data.mustChangePin, true);
  assert.equal((await get(f, '', 'Nadia')).status, 401);
});

test('another factory’s events, names and locks never appear, and neither factory sees the other’s', async () => {
  const f = await portalFixture();
  const tariqId = await f.person('Tariq', 'supervisor');
  const workspaceB = await factoryB(f);
  for (let i = 0; i < 5; i++) await f.login('Tariq', WRONG); // factory A: 5 wrong PINs and a lock
  for (let i = 0; i < 5; i++) await f.login('Bilal', WRONG); // factory B: the same
  const bilal = userOf(f, 'Bilal');
  // A row filed under factory B that names factory A's person: B must not get Tariq's name or lock state from it.
  const trap = auditRow(f, { workspaceId: workspaceB, recordId: tariqId, detail: { where: 'sign-in', attempts: 1 } });
  const a = await get(f), b = await get(f, '', 'Bea Admin');
  assert.equal(a.status, 200, a.text); assert.equal(b.status, 200, b.text);
  const idsA = new Set(f.sql.prepare('SELECT id FROM erp_audit_events WHERE workspace_id=?').all(f.workspaceId).map(row => row.id));
  const idsB = new Set(f.sql.prepare('SELECT id FROM erp_audit_events WHERE workspace_id=?').all(workspaceB).map(row => row.id));
  assert.ok(a.data.events.length >= 6 && b.data.events.length >= 7);
  assert.ok(a.data.events.every(e => idsA.has(e.id)), 'factory A sees only its own rows');
  assert.ok(b.data.events.every(e => idsB.has(e.id)), 'factory B sees only its own rows');
  assert.ok(!a.text.includes(bilal.id) && !a.text.includes('Bilal') && !a.text.includes('Bea Admin'));
  assert.ok(!b.text.includes('Tariq'));
  const leaked = b.data.events.find(e => e.id === trap);
  assert.equal(leaked.personName, null); assert.equal(leaked.lockedNow, false);
  assert.deepEqual(a.data.summary.lockedNow.map(p => p.name), ['Tariq']);
  assert.deepEqual(b.data.summary.lockedNow.map(p => p.name), ['Bilal']);
  assert.equal(a.data.summary.failedSignIns, 5); assert.equal(b.data.summary.failedSignIns, 6);
  // Every filter and every page stays inside the factory.
  for (const kind of ['sign-in', 'locks', 'approvals', 'pins']) {
    let cursor = null, seen = 0;
    do {
      const page = await get(f, `?kind=${kind}&limit=2${cursor ? `&before=${encodeURIComponent(cursor)}` : ''}`, 'Bea Admin');
      assert.equal(page.status, 200, page.text);
      assert.ok(page.data.events.every(e => idsB.has(e.id)), `${kind} page leaked factory A`);
      seen += page.data.events.length; cursor = page.data.next;
    } while (cursor && seen < 100);
  }
  // A cursor made from factory A's newest row does not open factory A's rows to factory B.
  const newestA = f.sql.prepare('SELECT id,created_at FROM erp_audit_events WHERE workspace_id=? ORDER BY created_at DESC,id DESC LIMIT 1').get(f.workspaceId);
  const crafted = await get(f, `?before=${newestA.created_at + 1}:${newestA.id}`, 'Bea Admin');
  assert.ok(crafted.data.events.every(e => idsB.has(e.id)));
});

test('filters pick their events: sign-in, locks, approvals (decision PINs, limits, stepping in), PIN changes', async () => {
  const f = await portalFixture();
  const tariqId = await f.person('Tariq', 'supervisor');
  await f.person('Saima', 'supervisor');
  await f.login('Tariq', WRONG);
  await checkStaffPin(f.env.DB, userOf(f, 'Saima'), WRONG, Date.now(), 'decision');
  assert.equal((await f.call('/auth/pin', { currentPin: PIN, newPin: '7391' }, 'Saima')).status, 200);
  assert.equal((await f.call('/erp/admin/users/update', { id: tariqId, pin: '5813' })).status, 200);
  assert.equal((await f.call('/erp/admin/users/update', { id: tariqId, role: 'dispatch' })).status, 200);
  assert.equal((await f.call('/erp/admin/thresholds', { type: 'claim', value: 500000 })).status, 200);
  // A checker's refusal and an undone approval (written by governance.mjs) are approval matters; an approval is not.
  for (const action of ['approval.rejected', 'approval.undone', 'approval.approved']) auditRow(f, { action, recordId: uuid(), objectType: 'approval', detail: { type: 'claim' }, actorId: f.adminId, role: 'admin', reason: 'Wrong supplier on the claim' });
  const kinds = async kind => (await get(f, `?kind=${kind}`)).data.events.map(e => `${e.action}${e.where ? `:${e.where}` : ''}`).sort();
  // Anas and Saima signed in (the fixture's first call); Tariq's wrong PIN did not.
  assert.deepEqual(await kinds('sign-in'), ['user.pin_failed:sign-in', 'user.signed_in', 'user.signed_in']);
  assert.deepEqual(await kinds('locks'), ['user.pin_reset']);
  assert.deepEqual(await kinds('approvals'), ['approval.rejected', 'approval.undone', 'threshold.changed', 'user.pin_failed:decision']);
  assert.deepEqual(await kinds('pins'), ['user.pin_changed', 'user.pin_reset']);
  const every = (await get(f)).data.events;
  const role = every.find(e => e.action === 'user.role_changed');
  assert.deepEqual([role.fromRole, role.toRole, role.personName], ['supervisor', 'dispatch', 'Tariq']);
  assert.equal(every.find(e => e.action === 'threshold.changed').limit, 'claim');
  const refused = every.find(e => e.action === 'approval.rejected');
  assert.deepEqual([refused.requestType, refused.actorName, refused.personId, refused.reason], ['claim', 'Anas', null, 'Wrong supplier on the claim']);
  assert.ok(!every.some(e => e.action === 'approval.approved'), 'an approval is ordinary work, not a security event');
  assert.equal((await get(f)).data.summary.wrongDecisionPins, 1);
  // Ordinary business events are not security events.
  assert.ok(every.every(e => e.action.startsWith('user') || e.action.endsWith('threshold.changed') || ['tracking.settings_changed', 'approval.rejected', 'approval.undone'].includes(e.action) || e.interventionReason));
});

test('pages: newest first, no overlap, nothing skipped, and the limit and cursor are checked', async () => {
  const f = await portalFixture();
  const tariqId = await f.person('Tariq', 'supervisor');
  const base = Date.now() - 3600_000;
  // 30 rows, three sharing each timestamp, so the id breaks ties across a page edge.
  const made = Array.from({ length: 30 }, (_, i) => auditRow(f, { recordId: tariqId, detail: { name: 'Tariq', where: 'sign-in', attempts: 1 }, at: base + Math.floor(i / 3) }));
  // The admin's own sign-in (the first call signs in) is the newest row; the 30 above follow it.
  assert.equal((await get(f, '?limit=1')).data.events[0].action, 'user.signed_in');
  made.push(f.sql.prepare("SELECT id FROM erp_audit_events WHERE action='user.signed_in'").get().id);
  const pages = [];
  let cursor = null;
  do {
    const r = await get(f, `?limit=7${cursor ? `&before=${encodeURIComponent(cursor)}` : ''}`);
    assert.equal(r.status, 200, r.text);
    assert.ok(r.data.events.length <= 7);
    pages.push(r.data.events); cursor = r.data.next;
  } while (cursor);
  assert.deepEqual(pages.map(page => page.length), [7, 7, 7, 7, 3]);
  const ids = pages.flat().map(e => e.id);
  assert.equal(new Set(ids).size, 31);
  assert.deepEqual(new Set(ids), new Set(made));
  const order = pages.flat().map(e => [e.at, e.id]);
  for (let i = 1; i < order.length; i++) assert.ok(order[i - 1][0] > order[i][0] || (order[i - 1][0] === order[i][0] && order[i - 1][1] > order[i][1]), 'newest first, id breaks ties');
  // Default page is 50; the largest is 100.
  assert.equal((await get(f)).data.events.length, 31);
  assert.equal((await get(f)).data.next, null);
  assert.equal((await get(f, '?limit=100')).status, 200);
  assert.equal((await get(f, '?limit=1')).data.events.length, 1);
  for (const bad of ['?limit=0', '?limit=101', '?limit=-1', '?limit=abc', '?limit=1.5', '?limit=', '?limit=1000000', '?before=yesterday', '?before=12:', '?before=:abc', '?before=1:2:3', '?kind=everything', '?kind=']) {
    const r = await get(f, bad);
    assert.equal(r.status, 422, `${bad}: ${r.status} ${r.text}`);
  }
});
