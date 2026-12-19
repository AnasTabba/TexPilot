// The security events added for the admin's Security view (SECURITY.md 3.12, server/security-events.mjs): a successful
// sign-in with a coarse device hint, other devices signed out, forced or chosen PIN changes, refused own-work decisions
// (maker-checker), and a timed lock running out (worked out at read time, not written). Each is written to the existing
// audit table only, shown to the admin of its own factory only, and never holds a network address or a full user agent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture, PIN } from './portal-fixture.mjs';
import { userRow } from '../server/auth.mjs';
import { deviceHint, ownWorkRefused, pinChangeWhy, REPEAT_WINDOW_MS } from '../server/security-events.mjs';
import { securityLog } from '../server/security-log.mjs';

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36';
const SAMSUNG = 'Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
const IP = '198.51.100.23';
const uuid = () => crypto.randomUUID();
const signIn = (f, name, agent, pin = PIN) => f.call('/auth/login', { name, pin }, null, { ...(agent ? { 'User-Agent': agent } : {}), 'CF-Connecting-IP': IP });
const cookieOf = r => r.headers.get('set-cookie')?.split(';')[0];
const rowsOf = (f, action, workspaceId = f.workspaceId) => f.sql.prepare('SELECT * FROM erp_audit_events WHERE workspace_id=? AND action=? ORDER BY rowid').all(workspaceId, action)
  .map(row => ({ ...row, detail: JSON.parse(row.detail_json) }));
const view = async (f, query = '', as = 'Anas') => { const r = await f.call(`/erp/admin/security${query}`, undefined, as); assert.equal(r.status, 200, r.text); return r.data; };
async function factoryB(f) {
  const workspaceB = uuid();
  f.sql.prepare('INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)').run(workspaceB, 'Second factory', Date.now());
  for (const [name, role] of [['Bea Admin', 'admin'], ['Bilal', 'purchase_manager']]) {
    const row = await userRow({ workspaceId: workspaceB, name, role, pin: PIN }); f.sql.prepare(row.sql).run(...row.args);
  }
  return workspaceB;
}

test('the device hint is only the kind of device and the browser family', () => {
  const hint = agent => deviceHint(new Request('https://yarnflow.test/', { headers: agent ? { 'User-Agent': agent } : {} }));
  assert.deepEqual(hint(ANDROID), { device: 'phone', browser: 'chrome' });
  assert.deepEqual(hint(SAMSUNG), { device: 'phone', browser: 'samsung' });
  assert.deepEqual(hint(IPHONE), { device: 'phone', browser: 'safari' });
  assert.deepEqual(hint(WINDOWS), { device: 'computer', browser: 'edge' });
  assert.deepEqual(hint('Mozilla/5.0 (Linux; Android 13; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'), { device: 'tablet', browser: 'chrome' });
  assert.deepEqual(hint('curl/8.5.0'), { device: 'computer', browser: 'other' });
  assert.deepEqual(hint(''), {});
  assert.deepEqual(hint(null), {});
});

test('a successful sign-in is recorded with who, when and the device kind, never the address or the user agent', async () => {
  const f = await portalFixture();
  const tariqId = await f.person('Tariq', 'supervisor');
  const before = Date.now();
  assert.equal((await signIn(f, 'Tariq', ANDROID)).status, 200);
  const [row] = rowsOf(f, 'user.signed_in').filter(r => r.record_id === tariqId);
  assert.ok(row.created_at >= before);
  assert.equal(row.actor_id, 'system:sign-in'); assert.equal(row.object_type, 'user');
  assert.deepEqual(row.detail, { name: 'Tariq', device: 'phone', browser: 'chrome' });
  assert.ok(!row.detail_json.includes(IP) && !row.detail_json.includes('SM-A146B') && !row.detail_json.includes('131.0'), 'no address, model or version kept');
  const event = (await view(f, '?kind=sign-in')).events.find(e => e.action === 'user.signed_in' && e.personId === tariqId);
  assert.deepEqual([event.personName, event.actorName, event.system, event.device, event.browser, event.mustChangePin], ['Tariq', 'Tariq', false, 'phone', 'chrome', false]);
  // A sign-in is never counted as the person's own work (Analytics, a supervisor's own history).
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM erp_audit_events WHERE actor_id=?').get(tariqId).n, 0);
  // A wrong PIN at sign-in carries the device kind too.
  assert.equal((await signIn(f, 'Tariq', IPHONE, '9753')).status, 401);
  const failed = rowsOf(f, 'user.pin_failed').at(-1);
  assert.deepEqual([failed.detail.where, failed.detail.device, failed.detail.browser], ['sign-in', 'phone', 'safari']);
  assert.ok(!failed.detail_json.includes(IP));
  const wrong = (await view(f, '?kind=sign-in')).events.find(e => e.action === 'user.pin_failed');
  assert.deepEqual([wrong.device, wrong.browser], ['phone', 'safari']);
});

test('a plain repeat sign-in within 10 minutes writes one row; a new device, an account change or a later time writes another', async () => {
  const f = await portalFixture();
  const tariqId = await f.person('Tariq', 'supervisor');
  const count = () => rowsOf(f, 'user.signed_in').filter(r => r.record_id === tariqId).length;
  for (let i = 0; i < 5; i++) assert.equal((await signIn(f, 'Tariq', ANDROID)).status, 200);
  assert.equal(count(), 1, 'five sign-ins from the same kind of phone in a row are one row');
  assert.equal((await signIn(f, 'Tariq', WINDOWS)).status, 200);
  assert.equal(count(), 2, 'another kind of device is news');
  assert.equal((await signIn(f, 'Tariq', ANDROID, '9753')).status, 401);
  assert.equal((await signIn(f, 'Tariq', ANDROID)).status, 200);
  assert.equal(count(), 3, 'a sign-in after a wrong PIN is news');
  // Outside the window it is written again: move the earlier rows back past the window (a test-only edit of the
  // table, which is otherwise immutable: the trigger is dropped and put back).
  const trigger = f.sql.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND tbl_name='erp_audit_events' AND sql LIKE '%BEFORE UPDATE%'").all();
  for (const { sql } of trigger) f.sql.exec(`DROP TRIGGER ${/TRIGGER\s+(?:IF NOT EXISTS\s+)?(\w+)/i.exec(sql)[1]}`);
  f.sql.prepare('UPDATE erp_audit_events SET created_at=created_at-? WHERE record_id=?').run(REPEAT_WINDOW_MS + 1000, tariqId);
  for (const { sql } of trigger) f.sql.exec(sql);
  assert.equal((await signIn(f, 'Tariq', ANDROID)).status, 200);
  assert.equal(count(), 4);
});

test('a sign-in with a PIN that must be replaced says so', async () => {
  const f = await portalFixture();
  const row = await userRow({ workspaceId: f.workspaceId, name: 'Nadia', role: 'supervisor', pin: '5813', createdBy: f.adminId, temporary: true });
  f.sql.prepare(row.sql).run(...row.args);
  const r = await signIn(f, 'Nadia', ANDROID, '5813');
  assert.equal(r.data.mustChangePin, true);
  const event = (await view(f)).events.find(e => e.action === 'user.signed_in' && e.personName === 'Nadia');
  assert.equal(event.mustChangePin, true);
});

test('a PIN change says whether it was forced (given by an admin, or weak) or chosen', async () => {
  const f = await portalFixture();
  // Given: an admin added Nadia with a starting PIN.
  const given = await userRow({ workspaceId: f.workspaceId, name: 'Nadia', role: 'supervisor', pin: '5813', createdBy: f.adminId, temporary: true });
  f.sql.prepare(given.sql).run(...given.args);
  const nadia = await signIn(f, 'Nadia', ANDROID, '5813');
  assert.equal((await f.call('/auth/pin', { currentPin: '5813', newPin: '7391' }, null, { Cookie: cookieOf(nadia) })).status, 200);
  // Weak: Omar's own PIN is on the weak list, so sign-in makes him replace it.
  const weak = await userRow({ workspaceId: f.workspaceId, name: 'Omar', role: 'dispatch', pin: '1111', createdBy: f.adminId });
  f.sql.prepare(weak.sql).run(...weak.args);
  const omar = await signIn(f, 'Omar', ANDROID, '1111');
  assert.equal(omar.data.mustChangePin, true);
  assert.equal((await f.call('/auth/pin', { currentPin: '1111', newPin: '7391' }, null, { Cookie: cookieOf(omar) })).status, 200);
  // Chosen: Saima's PIN is her own and fine; she changes it anyway.
  await f.person('Saima', 'supervisor');
  assert.equal((await f.call('/auth/pin', { currentPin: PIN, newPin: '7391' }, 'Saima')).status, 200);
  const why = Object.fromEntries(rowsOf(f, 'user.pin_changed').map(r => [f.sql.prepare('SELECT name FROM users WHERE id=?').get(r.record_id).name, r.detail.why]));
  assert.deepEqual(why, { Nadia: 'given', Omar: 'weak', Saima: 'own' });
  const shown = Object.fromEntries((await view(f, '?kind=pins')).events.filter(e => e.action === 'user.pin_changed').map(e => [e.actorName, e.pinWhy]));
  assert.deepEqual(shown, { Nadia: 'given', Omar: 'weak', Saima: 'own' });
  // The seed's starting PIN (a bare salt from older code) counts as given; the PIN typed is never stored.
  assert.equal(pinChangeWhy({ created_by: 'system:seed', pin_salt: 'abc' }, '5813'), 'given');
  assert.equal(pinChangeWhy({ created_by: 'x', pin_salt: 'own$abc' }, '1111'), 'own');
  for (const r of rowsOf(f, 'user.pin_changed')) for (const pin of ['5813', '1111', '7391', PIN]) assert.ok(!r.detail_json.includes(pin));
  // An older row without a reason reads as unknown, not as chosen.
  const tariqId = await f.person('Tariq', 'supervisor');
  f.sql.prepare(`INSERT INTO erp_audit_events(id,workspace_id,actor_id,actor_type,action,record_id,detail_json,created_at,actor_role,object_type,created_by,status,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(uuid(), f.workspaceId, tariqId, 'staff', 'user.pin_changed', tariqId, '{}', Date.now() + 5, 'supervisor', 'user', tariqId, 'recorded', Date.now() + 5);
  assert.equal((await view(f, '?kind=pins')).events[0].pinWhy, null);
});

test('other devices signed out are their own event: how many and why, and nothing when there were none', async () => {
  const f = await portalFixture();
  const tariqId = await f.person('Tariq', 'supervisor');
  const ended = () => rowsOf(f, 'user.signed_out_elsewhere').filter(r => r.record_id === tariqId).map(r => [r.detail.cause, r.detail.devices]);
  // Three phones signed in; Tariq changes his PIN on one: two others are signed out.
  const phones = [];
  for (const agent of [ANDROID, IPHONE, WINDOWS]) phones.push(cookieOf(await signIn(f, 'Tariq', agent)));
  assert.equal((await f.call('/auth/pin', { currentPin: PIN, newPin: '7391' }, null, { Cookie: phones[0] })).status, 200);
  assert.deepEqual(ended(), [['pin-change', 2]]);
  // Only his own device is left: changing again signs nobody out, so nothing is written.
  assert.equal((await f.call('/auth/pin', { currentPin: '7391', newPin: '8642' }, null, { Cookie: phones[0] })).status, 200);
  assert.deepEqual(ended(), [['pin-change', 2]]);
  // An admin's new PIN signs out every device (here the one left).
  assert.equal((await f.call('/erp/admin/users/update', { id: tariqId, pin: '5813' })).status, 200);
  assert.deepEqual(ended(), [['pin-change', 2], ['pin-reset', 1]]);
  // Deactivation and removal, each with one session open.
  const saimaId = await f.person('Saima', 'supervisor'), qasimId = await f.person('Qasim', 'quality_inspector');
  await signIn(f, 'Saima', ANDROID); await signIn(f, 'Qasim', ANDROID);
  assert.equal((await f.call('/erp/admin/users/update', { id: saimaId, active: false })).status, 200);
  assert.equal((await f.call('/erp/admin/users/remove', { userId: qasimId })).status, 200);
  const causes = rowsOf(f, 'user.signed_out_elsewhere').map(r => [r.record_id, r.detail.cause, r.detail.devices, r.actor_id]);
  assert.deepEqual(causes.slice(2), [[saimaId, 'deactivated', 1, 'system:sessions'], [qasimId, 'removed', 1, 'system:sessions']]);
  // The view lists them under Sign-in with the count and the cause; the sessions really are gone.
  const shown = (await view(f, '?kind=sign-in')).events.filter(e => e.action === 'user.signed_out_elsewhere');
  assert.deepEqual(shown.map(e => `${e.personName}:${e.cause}:${e.devices}`).sort(), ['Qasim:removed:1', 'Saima:deactivated:1', 'Tariq:pin-change:2', 'Tariq:pin-reset:1']);
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM sessions WHERE user_id IN (?,?,?)').get(tariqId, saimaId, qasimId).n, 0);
});

test('maker-checker refusals are recorded: approving one’s own request and deciding one’s own inspection', async () => {
  const f = await portalFixture();
  // An adjustment over the limit makes an approval request raised by Anas.
  f.setThreshold('inventory_adjustment', 1000);
  const lotId = await f.addFinished({ grams: 50_000 }), adjustmentId = uuid();
  assert.ok((await f.call('/erp/stock/adjustments', { id: adjustmentId, lotId, stage: 'finished', kind: 'write_off', deltaGrams: -5000, reason: 'Water damage in store', interventionReason: 'Supervisor is off today' })).status < 300);
  const request = f.sql.prepare('SELECT id FROM approval_requests WHERE object_id=?').get(adjustmentId);
  for (let i = 0; i < 3; i++) {
    const own = await f.call('/erp/approvals/decide', { pin: PIN, id: request.id, decision: 'approve', interventionReason: 'Approving my own request' });
    assert.equal(own.status, 403); assert.equal(own.data.error, 'You raised this request, so another admin must approve it.');
  }
  const refused = rowsOf(f, 'approval.own_work_refused');
  assert.equal(refused.length, 1, 'three tries on the same request in a row are one row');
  assert.deepEqual([refused[0].record_id, refused[0].actor_id, refused[0].detail.kind, refused[0].detail.why, refused[0].detail.type, refused[0].detail.record], [f.adminId, 'system:maker-checker', 'approval', 'raised', 'inventory_adjustment', request.id]);
  // Not counted as the admin's work, and nothing was decided.
  assert.equal(f.sql.prepare("SELECT status FROM approval_requests WHERE id=?").get(request.id).status, 'pending');
  assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM erp_audit_events WHERE actor_id=? AND action='approval.own_work_refused'").get(f.adminId).n, 0);

  // An inspection Anas worked on.
  const ctx = await f.submitted({ acceptedMilli: 1000 }), why = { interventionReason: 'Inspector is on leave today' };
  const lot = uuid(), inspectionId = uuid();
  assert.equal((await f.call('/erp/qc/lots', { id: lot, orderId: ctx.orderId, shipmentId: ctx.shipmentId, productId: ctx.productId, reference: 'LOT-SEC', quantityMilli: 5000, arrivedAt: Date.now() - 1000 }, 'Pervaiz')).status, 201);
  assert.equal((await f.call('/erp/qc/inspections', { id: inspectionId, lotId: lot, acceptedMilli: 5000, rejectedMilli: 0, ...why })).status, 201);
  assert.equal((await f.upload({ id: uuid(), inspectionId, ...why })).status, 201);
  assert.equal((await f.call('/erp/qc/inspections/submit', { id: inspectionId, ...why })).status, 200);
  assert.equal((await f.call('/erp/qc/reports/decide', { pin: PIN, inspectionId, decision: 'accept', ...why })).status, 403);
  const inspection = rowsOf(f, 'approval.own_work_refused').at(-1);
  assert.deepEqual([inspection.detail.kind, inspection.detail.why, inspection.detail.record], ['inspection', 'worked', inspectionId]);

  // The view lists both under Approvals, names Anas as the one who tried, never shows the record id, and counts today.
  const page = await view(f, '?kind=approvals');
  const shown = page.events.filter(e => e.action === 'approval.own_work_refused');
  assert.deepEqual(shown.map(e => [e.workKind, e.workWhy, e.actorName, e.personName, e.requestType ?? null]), [['inspection', 'worked', 'Anas', 'Anas', null], ['approval', 'raised', 'Anas', 'Anas', 'inventory_adjustment']]);
  const text = JSON.stringify(page);
  assert.ok(!text.includes(request.id) && !text.includes(inspectionId), 'record ids stay on the server');
  assert.equal(page.summary.ownWorkRefused, 2);
});

test('the claim and QC sample refusals share the same record: one row per record in the window, and a failed write never throws', async () => {
  const f = await portalFixture();
  const qasimId = await f.person('Qasim', 'quality_inspector');
  const member = { workspace_id: f.workspaceId, user_id: qasimId, role: 'quality_inspector' };
  const [claimA, claimB, sample] = [uuid(), uuid(), uuid()];
  await ownWorkRefused(f.env.DB, member, { kind: 'claim', record: claimA, why: 'raised' });
  await ownWorkRefused(f.env.DB, member, { kind: 'claim', record: claimA, why: 'raised' });
  await ownWorkRefused(f.env.DB, member, { kind: 'claim', record: claimB, why: 'raised' });
  await ownWorkRefused(f.env.DB, member, { kind: 'sample', record: sample, why: 'worked' });
  assert.deepEqual(rowsOf(f, 'approval.own_work_refused').map(r => [r.detail.kind, r.detail.record, r.record_id]), [['claim', claimA, qasimId], ['claim', claimB, qasimId], ['sample', sample, qasimId]]);
  // Rows written in the same millisecond list by id, so the order is not asserted here.
  const shown = (await view(f, '?kind=approvals')).events.filter(e => e.action === 'approval.own_work_refused').map(e => `${e.workKind}:${e.actorName}`).sort();
  assert.deepEqual(shown, ['claim:Qasim', 'claim:Qasim', 'sample:Qasim']);
  // If the audit table refuses the write, the refusal itself still happens (the caller fails with its 403).
  f.sql.exec("CREATE TRIGGER reject_test_audit BEFORE INSERT ON erp_audit_events BEGIN SELECT RAISE(ABORT,'test audit unavailable'); END");
  const quiet = console.error; console.error = () => {};
  try { await ownWorkRefused(f.env.DB, member, { kind: 'claim', record: uuid(), why: 'raised' }); } finally { console.error = quiet; }
});

test('a timed lock running out is worked out when the page loads, and an admin’s new PIN ends it early', async () => {
  const f = await portalFixture();
  const tariqId = await f.person('Tariq', 'supervisor'), saimaId = await f.person('Saima', 'supervisor');
  for (let i = 0; i < 5; i++) await signIn(f, 'Tariq', ANDROID, '9753');
  for (let i = 0; i < 5; i++) await signIn(f, 'Saima', ANDROID, '9753');
  assert.equal((await f.call('/erp/admin/users/update', { id: saimaId, pin: '5813' })).status, 200);
  const lockOf = async (person, now) => {
    const r = await securityLog(new Request('https://yarnflow.test/api/erp/admin/security?kind=locks'), f.env.DB, f.workspaceId, now);
    return (await r.json()).events.find(e => e.action === 'user.locked' && e.personId === person);
  };
  const lock = rowsOf(f, 'user.locked').find(r => r.record_id === tariqId);
  assert.equal(lock.detail.minutes, 5);
  assert.deepEqual([(await lockOf(tariqId, Date.now())).lockEnded, (await lockOf(tariqId, Date.now())).lockEndedAt], [null, null], 'still running');
  const later = await lockOf(tariqId, lock.created_at + 6 * 60_000);
  assert.deepEqual([later.lockEnded, later.lockEndedAt], ['time', lock.created_at + 5 * 60_000]);
  const reset = rowsOf(f, 'user.pin_reset').find(r => r.record_id === saimaId);
  const early = await lockOf(saimaId, Date.now() + 3600_000);
  assert.deepEqual([early.lockEnded, early.lockEndedAt], ['admin', reset.created_at]);
  // Nothing new is written for it.
  assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM erp_audit_events WHERE action LIKE '%unlock%' OR action LIKE '%expired%'").get().n, 0);
});

test('another factory never sees these events, and its own stay its own', async () => {
  const f = await portalFixture();
  const tariqId = await f.person('Tariq', 'supervisor');
  const workspaceB = await factoryB(f);
  // Factory A: a sign-in, other devices signed out, a refused own approval.
  const a1 = cookieOf(await signIn(f, 'Tariq', ANDROID)); await signIn(f, 'Tariq', WINDOWS);
  assert.equal((await f.call('/auth/pin', { currentPin: PIN, newPin: '7391' }, null, { Cookie: a1 })).status, 200);
  f.setThreshold('inventory_adjustment', 1000);
  const lotId = await f.addFinished({ grams: 50_000 }), adjustmentId = uuid();
  assert.ok((await f.call('/erp/stock/adjustments', { id: adjustmentId, lotId, stage: 'finished', kind: 'write_off', deltaGrams: -5000, reason: 'Water damage in store', interventionReason: 'Supervisor is off today' })).status < 300);
  const request = f.sql.prepare('SELECT id FROM approval_requests WHERE object_id=?').get(adjustmentId);
  assert.equal((await f.call('/erp/approvals/decide', { pin: PIN, id: request.id, decision: 'approve', interventionReason: 'Approving my own request' })).status, 403);
  // Factory B: its own people sign in.
  await signIn(f, 'Bilal', IPHONE);
  const a = await view(f), b = await view(f, '', 'Bea Admin');
  for (const action of ['user.signed_in', 'user.signed_out_elsewhere', 'approval.own_work_refused']) assert.ok(a.events.some(e => e.action === action), `factory A sees its ${action}`);
  const idsB = new Set(f.sql.prepare('SELECT id FROM erp_audit_events WHERE workspace_id=?').all(workspaceB).map(r => r.id));
  assert.ok(b.events.every(e => idsB.has(e.id)), 'factory B sees only its own rows');
  assert.ok(!b.events.some(e => ['user.signed_out_elsewhere', 'approval.own_work_refused'].includes(e.action)));
  assert.deepEqual(b.events.filter(e => e.action === 'user.signed_in').map(e => e.personName).sort(), ['Bea Admin', 'Bilal']);
  assert.ok(!JSON.stringify(b).includes('Tariq') && !JSON.stringify(b).includes(tariqId) && !JSON.stringify(b).includes('Anas'));
  assert.ok(!JSON.stringify(a).includes('Bilal') && !JSON.stringify(a).includes('Bea Admin'));
  // Every row was filed under the factory of the person it is about.
  for (const action of ['user.signed_in', 'user.signed_out_elsewhere', 'approval.own_work_refused']) {
    for (const row of f.sql.prepare('SELECT e.workspace_id AS w, u.workspace_id AS uw FROM erp_audit_events e JOIN users u ON u.id=e.record_id WHERE e.action=?').all(action)) assert.equal(row.w, row.uw, action);
  }
  assert.equal(b.summary.ownWorkRefused, 0); assert.equal(b.summary.signIns, 2);
  assert.ok(a.summary.signIns >= 2); assert.equal(a.summary.ownWorkRefused, 1);
});
