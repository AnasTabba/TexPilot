// Security controls: PIN hashing and its upgrade, the lockout, forced change of starting PINs,
// maker-checker on decisions, and the deploy headers. See SECURITY.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { HARD_LOCKED, PIN_ITERATIONS, countAttempt, hashPin, sameText, staleHash, verifyPin, weakPin } from '../server/auth.mjs';
import { inventoryApi } from '../server/inventory.mjs';
import { portalFixture, PIN } from './portal-fixture.mjs';

const ORIGIN = 'https://yarnflow.test';
let address = 0;
// Each test signs in from its own network address, so the per-address limit is tested only where intended.
async function fixture() {
  const f = await portalFixture(), ip = `203.0.113.${++address}`;
  const send = async (path, body, { cookie, ip: from = ip, origin = ORIGIN } = {}) => {
    const response = await inventoryApi(new Request(ORIGIN + '/api' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': from, ...(cookie ? { Cookie: cookie } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), f.env);
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  };
  const login = (name, pin, options) => send('/auth/login', { name, pin }, options);
  const user = name => f.sql.prepare('SELECT * FROM users WHERE name=?').get(name);
  return { ...f, send, login, user };
}

test('PINs are stored as salted PBKDF2-SHA256 with a format marker; comparison ignores where strings differ', async () => {
  const { salt, hash } = await hashPin('7391');
  assert.match(salt, /^own\$[a-f\d]{32}$/);
  assert.match(hash, new RegExp(`^pbkdf2-sha256\\$${PIN_ITERATIONS}\\$[a-f\\d]{64}$`));
  assert.equal(await verifyPin('7391', { pin_salt: salt, pin_hash: hash }), true);
  assert.equal(await verifyPin('7392', { pin_salt: salt, pin_hash: hash }), false);
  // The same PIN gets a different hash for every person (random salt).
  assert.notEqual((await hashPin('7391')).hash, hash);
  // Legacy rows (SHA-256 of salt:PIN, written by older code) still verify.
  const legacy = createHash('sha256').update('legacy-salt:2468').digest('hex');
  assert.equal(await verifyPin('2468', { pin_salt: 'legacy-salt', pin_hash: legacy }), true);
  assert.equal(staleHash({ pin_hash: legacy }, {}), true);
  assert.equal(staleHash({ pin_hash: hash }, {}), false);
  // A cleared PIN, an unknown format or an absurd iteration count never matches.
  for (const stored of ['', 'plain', 'pbkdf2-sha256$999999999$' + 'a'.repeat(64), 'pbkdf2-sha256$100000$xyz']) assert.equal(await verifyPin('2468', { pin_salt: 'salt', pin_hash: stored }), false);
  assert.equal(sameText('abc', 'abc'), true); assert.equal(sameText('abc', 'abd'), false); assert.equal(sameText('abc', 'abcd'), false);
  // While the live app still runs older code, the preview writes the legacy format it can read.
  const old = await hashPin('7391', { env: { PIN_HASH_UPGRADE: 'off' } });
  assert.match(old.hash, /^[a-f\d]{64}$/);
  assert.equal(old.hash, createHash('sha256').update(`${old.salt}:7391`).digest('hex'));
});

test('weak PINs: repeated digits, straight runs and the most common PINs', () => {
  for (const pin of ['0000', '1111', '1234', '2345', '6789', '9876', '3210', '0123', '1212', '1004', '2000', '6969', '4321']) assert.equal(weakPin(pin), true, pin);
  for (const pin of ['2468', '7391', '8642', '1357', '5821', '0907']) assert.equal(weakPin(pin), false, pin);
});

test('a legacy SHA-256 PIN is upgraded to PBKDF2 at the next sign-in, unless the preview switch says off', async () => {
  const f = await fixture();
  const legacySalt = 'abcdef0123456789abcdef0123456789';
  f.sql.prepare("UPDATE users SET pin_salt=?,pin_hash=?,created_by=NULL WHERE name='Fahad'").run(legacySalt, createHash('sha256').update(`${legacySalt}:5821`).digest('hex'));
  const off = await inventoryApi(new Request(ORIGIN + '/api/auth/login', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Fahad', pin: '5821' }) }), { ...f.env, PIN_HASH_UPGRADE: 'off' });
  assert.equal(off.status, 200);
  assert.match(f.user('Fahad').pin_hash, /^[a-f\d]{64}$/, 'the preview leaves the legacy hash alone');
  const signedIn = await f.login('Fahad', '5821');
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.data.mustChangePin, false);
  const upgraded = f.user('Fahad');
  assert.match(upgraded.pin_hash, /^pbkdf2-sha256\$100000\$[a-f\d]{64}$/);
  assert.match(upgraded.pin_salt, /^own\$/);
  assert.equal((await f.login('Fahad', '5821')).status, 200, 'the same PIN still signs in after the upgrade');
  assert.equal((await f.send('/workspace', undefined, { cookie: signedIn.cookie })).status, 200);
});

test('a seed admin still on the starting PIN must choose their own PIN before anything opens', async () => {
  const f = await fixture();
  // Older seed script: bare salt, legacy hash, created_by system:seed (what the live database holds).
  const salt = '0123456789abcdef0123456789abcdef';
  f.sql.prepare("UPDATE users SET pin_salt=?,pin_hash=? WHERE name='Zuhair'").run(salt, createHash('sha256').update(`${salt}:2468`).digest('hex'));
  const other = await f.login('Zuhair', '2468');
  const first = await f.login('Zuhair', '2468');
  assert.equal(first.status, 200);
  assert.equal(first.data.mustChangePin, true);
  assert.match(f.user('Zuhair').pin_salt, /^temp\$/, 'the account is marked, so a reload cannot skip the change');
  for (const path of ['/workspace', '/auth/session', '/erp/notifications', '/erp/admin/users']) assert.equal((await f.send(path, undefined, { cookie: first.cookie })).status, 401, path);
  const qc = await inventoryApi(new Request(ORIGIN + '/api/qc/v2/consent-authorities', { headers: { Cookie: first.cookie } }), f.env);
  assert.equal(qc.status, 401, 'the QC boundary refuses a session waiting for a new PIN');
  const change = body => f.send('/auth/pin', body, { cookie: first.cookie });
  assert.equal((await change({ currentPin: '2468', newPin: '1234' })).status, 422);
  assert.equal((await change({ currentPin: '2468', newPin: '2468' })).status, 422);
  assert.equal((await change({ currentPin: '1111', newPin: '7391' })).status, 403);
  assert.equal(f.user('Zuhair').failed_attempts, 1, 'a wrong current PIN counts towards the lockout');
  assert.equal((await change({ currentPin: '2468', newPin: '7391' })).status, 200);
  const after = f.user('Zuhair');
  assert.match(after.pin_salt, /^own\$/); assert.match(after.pin_hash, /^pbkdf2-sha256\$/); assert.equal(after.failed_attempts, 0);
  assert.equal((await f.send('/workspace', undefined, { cookie: first.cookie })).status, 200, 'this device carries on');
  assert.equal((await f.send('/workspace', undefined, { cookie: other.cookie })).status, 401, 'other devices sign in again');
  assert.equal((await f.login('Zuhair', '2468')).status, 401, 'the starting PIN no longer works');
  const again = await f.login('Zuhair', '7391');
  assert.equal(again.data.mustChangePin, false);
  assert.ok(f.sql.prepare("SELECT 1 FROM erp_audit_events WHERE action='user.pin_changed' AND record_id=?").get(after.id));
  assert.ok(!JSON.stringify(f.sql.prepare('SELECT * FROM erp_audit_events').all()).includes('7391'), 'no PIN is written to the audit');
});

test('admin-set PINs are temporary, weak PINs are refused, and a weak existing PIN is replaced at sign-in', async () => {
  const f = await fixture();
  const admin = (await f.login('Anas', '2468')).cookie;
  assert.equal((await f.send('/erp/admin/users', { name: 'Nadia', pin: '1111', role: 'supervisor' }, { cookie: admin })).status, 422);
  const created = await f.send('/erp/admin/users', { name: 'Nadia', pin: '5821', role: 'supervisor' }, { cookie: admin });
  assert.equal(created.status, 201);
  assert.equal((await f.login('Nadia', '5821')).data.mustChangePin, true);
  const nadia = (await f.login('Nadia', '5821')).cookie;
  assert.equal((await f.send('/auth/pin', { currentPin: '5821', newPin: '9073' }, { cookie: nadia })).status, 200);
  assert.equal((await f.login('Nadia', '9073')).data.mustChangePin, false);
  assert.equal((await f.send('/erp/admin/users/update', { id: created.data.id, pin: '6612' }, { cookie: admin })).status, 200);
  assert.equal((await f.login('Nadia', '6612')).data.mustChangePin, true, 'a reset PIN must be replaced too');
  // Someone who already has 1234 (set by older code) is asked to replace it.
  const { salt, hash } = await hashPin('1234');
  f.sql.prepare("UPDATE users SET pin_salt=?,pin_hash=? WHERE name='Fahad'").run(salt, hash);
  assert.equal((await f.login('Fahad', '1234')).data.mustChangePin, true);
});

test('lockout: name variants share one count, parallel guesses cannot exceed it, and locks grow', async () => {
  const f = await fixture();
  const fahad = () => f.user('Fahad');
  // Four wrong tries under different spellings of one name, then the fifth locks it.
  for (const name of ['Fahad', 'FAHAD', '  fahad ', 'fAhAd']) assert.equal((await f.login(name, '9999')).status, 401);
  const locked = await f.login('fahad   ', '9999');
  assert.equal(locked.status, 429); assert.match(locked.data.error, /Try again in 5 min/);
  assert.equal((await f.login('Fahad', '2468')).status, 429, 'locked even with the right PIN');
  // Twenty guesses at once on another name: the count is taken in one statement, so at most four are checked as wrong before the lock.
  f.sql.prepare("UPDATE users SET failed_attempts=0,locked_until=0 WHERE name='Zuhair'").run();
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => f.login('Zuhair', String(5000 + i), { ip: `198.51.100.${i}` })));
  const statuses = results.map(r => r.status);
  assert.equal(statuses.filter(s => s === 401).length, 4, statuses.join());
  assert.equal(statuses.filter(s => s === 429).length, 16);
  assert.equal(f.user('Zuhair').failed_attempts, 5, 'requests refused during the lock are not even checked');
  // The next lock is longer: 10 minutes after the second five.
  f.sql.prepare("UPDATE users SET locked_until=0 WHERE name='Fahad'").run();
  for (let i = 0; i < 4; i++) assert.equal((await f.login('Fahad', '9999')).status, 401);
  const before = Date.now(), second = await f.login('Fahad', '9999');
  assert.equal(second.status, 429); assert.match(second.data.error, /Try again in 10 min/);
  assert.ok(fahad().locked_until >= before + 10 * 60_000 - 1000);
  // A correct PIN after a lock ends clears the count.
  f.sql.prepare("UPDATE users SET locked_until=0 WHERE name='Fahad'").run();
  assert.equal((await f.login('Fahad', '2468')).status, 200);
  assert.equal(fahad().failed_attempts, 0);
});

test('lockout: the lock grows to one hour and 50 wrong PINs need an admin reset', async () => {
  const f = await fixture();
  const db = f.env.DB, id = f.user('Fahad').id, now = Date.now();
  const lockAfter = async failures => { f.sql.prepare('UPDATE users SET failed_attempts=?,locked_until=0 WHERE id=?').run(failures - 1, id); return (await countAttempt(db, id, now)).locked_until - now; };
  assert.deepEqual([await lockAfter(5), await lockAfter(10), await lockAfter(15), await lockAfter(20), await lockAfter(25), await lockAfter(45)].map(ms => ms / 60_000), [5, 10, 20, 40, 60, 60]);
  assert.equal(await lockAfter(7), -now, 'no lock between multiples of five');
  f.sql.prepare('UPDATE users SET failed_attempts=49,locked_until=0 WHERE id=?').run(id);
  const hard = await f.login('Fahad', '9999');
  assert.equal(hard.status, 429); assert.match(hard.data.error, /Ask an admin to reset your PIN/);
  assert.equal(f.user('Fahad').locked_until, HARD_LOCKED);
  assert.equal((await f.login('Fahad', '2468')).status, 429);
  const admin = (await f.login('Anas', '2468')).cookie;
  assert.equal((await f.send('/erp/admin/users/update', { id, pin: '6612' }, { cookie: admin })).status, 200);
  assert.equal((await f.login('Fahad', '6612')).status, 200, 'the admin reset clears the lock');
});

test('one network address may fail 30 sign-ins in 15 minutes across all names; others are unaffected', async () => {
  const f = await fixture();
  const ip = '192.0.2.77';
  // Wrong PINs spread over several names (and one name that does not exist), so no single account locks first.
  for (let i = 0; i < 30; i++) assert.ok([401, 429].includes((await f.login(['Anas', 'Fahad', 'Zuhair', 'Nobody'][i % 4], '9' + String(i).padStart(3, '0'), { ip })).status));
  const blocked = await f.login('Anas', '2468', { ip });
  assert.equal(blocked.status, 429); assert.match(blocked.data.error, /Too many attempts/);
  f.sql.prepare("UPDATE users SET failed_attempts=0,locked_until=0").run();
  assert.equal((await f.login('Anas', '2468', { ip: '192.0.2.78' })).status, 200);
  // Successful sign-ins never count: a whole shift from one address is fine.
  for (let i = 0; i < 40; i++) assert.equal((await f.login('Anas', '2468', { ip: '192.0.2.79' })).status, 200);
});

test('maker-checker: whoever worked on an inspection cannot decide it, even as admin', async () => {
  const f = await fixture();
  const ctx = await f.submitted({ acceptedMilli: 1000 }); // people, supplier and PO
  const why = { interventionReason: 'Inspector is on leave today' };
  const lotId = crypto.randomUUID(), inspectionId = crypto.randomUUID();
  assert.equal((await f.call('/erp/qc/lots', { id: lotId, orderId: ctx.orderId, shipmentId: ctx.shipmentId, productId: ctx.productId, reference: 'LOT-MC', quantityMilli: 5000, arrivedAt: Date.now() - 1000 }, 'Pervaiz')).status, 201);
  assert.equal((await f.call('/erp/qc/inspections', { id: inspectionId, lotId, acceptedMilli: 5000, rejectedMilli: 0, ...why }, 'Anas')).status, 201);
  assert.equal((await f.upload({ id: crypto.randomUUID(), inspectionId, ...why }, 'Anas')).status, 201);
  assert.equal((await f.call('/erp/qc/inspections/submit', { id: inspectionId, ...why }, 'Anas')).status, 200);
  const own = await f.call('/erp/qc/reports/decide', { pin: PIN, inspectionId, decision: 'accept', ...why }, 'Anas');
  assert.equal(own.status, 403);
  assert.equal(own.data.error, 'You worked on this inspection, so another person must decide it.');
  assert.equal(f.sql.prepare('SELECT report_status FROM qc_inspections WHERE id=?').get(inspectionId).report_status, 'pending');
  assert.equal((await f.call('/erp/qc/reports/decide', { pin: PIN, inspectionId, decision: 'reject', reason: 'Checking my own work', ...why }, 'Anas')).status, 403);
  // Another admin, or the supervisor, may decide it.
  assert.equal((await f.call('/erp/qc/reports/decide', { pin: PIN, inspectionId, decision: 'accept', ...why }, 'Fahad')).status, 200);
});

test('maker-checker: an admin cannot approve a request they raised; another admin can, and withdrawing is allowed', async () => {
  const f = await fixture();
  f.setThreshold('inventory_adjustment', 1000);
  const lotId = await f.addFinished({ grams: 50_000 });
  const adjust = async () => {
    const id = crypto.randomUUID();
    const saved = await f.call('/erp/stock/adjustments', { id, lotId, stage: 'finished', kind: 'write_off', deltaGrams: -5000, reason: 'Water damage in store', interventionReason: 'Supervisor is off today' }, 'Anas');
    assert.ok(saved.status < 300, JSON.stringify(saved.data));
    return f.sql.prepare("SELECT id,requested_by FROM approval_requests WHERE object_id=?").get(id);
  };
  const request = await adjust();
  assert.equal(request.requested_by, f.adminId);
  const own = await f.call('/erp/approvals/decide', { pin: PIN, id: request.id, decision: 'approve', interventionReason: 'Approving my own request' }, 'Anas');
  assert.equal(own.status, 403);
  assert.equal(own.data.error, 'You raised this request, so another admin must approve it.');
  assert.equal((await f.call('/erp/approvals/decide', { pin: PIN, id: request.id, decision: 'approve' }, 'Fahad')).status, 200);
  const withdrawn = await adjust();
  assert.equal((await f.call('/erp/approvals/decide', { pin: PIN, id: withdrawn.id, decision: 'reject', reason: 'Raised by mistake' }, 'Anas')).status, 200);
});

// A decision with no PIN, a malformed one and a wrong one decides nothing; the right PIN decides (answering decidedStatus).
async function pinNeeded(f, path, body, as, undecided, decidedStatus = 200) {
  const missing = await f.call(path, body, as);
  assert.equal(missing.status, 422, path); assert.equal(missing.data.code, 'PIN_REQUIRED');
  assert.equal(missing.data.error, 'Enter your 4-digit PIN to confirm this decision.');
  assert.equal((await f.call(path, { ...body, pin: '24a8' }, as)).status, 422, 'a PIN is four digits');
  assert.ok(undecided(), `${path}: nothing decided without a PIN`);
  assert.equal(f.user(as).failed_attempts, 0, 'a missing PIN is not a guess');
  const wrong = await f.call(path, { ...body, pin: '1357' }, as);
  assert.equal(wrong.status, 403, path); assert.equal(wrong.data.code, 'PIN_WRONG');
  assert.equal(wrong.data.error, 'That PIN is not right. Nothing was decided.');
  assert.ok(undecided(), `${path}: nothing decided with a wrong PIN`);
  assert.equal(f.user(as).failed_attempts, 1, 'a wrong decision PIN counts like a wrong sign-in');
  const right = await f.call(path, { ...body, pin: PIN }, as);
  assert.equal(right.status, decidedStatus, `${path}: ${right.text}`);
  assert.ok(!undecided(), `${path}: decided with the right PIN`);
  assert.equal(f.user(as).failed_attempts, 0, 'the right PIN clears the count');
}

test('PIN re-entry: every maker-checker decision needs the PIN again; a missing or wrong PIN decides nothing', async () => {
  const f = await fixture();
  const { inspectionId } = await f.submitted({ acceptedMilli: 80000, rejectedMilli: 20000 });
  const inspection = () => f.sql.prepare('SELECT report_status,rejection_status FROM qc_inspections WHERE id=?').get(inspectionId);
  const needsPin = (path, body, as, undecided) => pinNeeded(f, path, body, as, undecided);
  await needsPin('/erp/qc/reports/decide', { inspectionId, decision: 'accept' }, 'Saima', () => inspection().report_status === 'pending');
  await needsPin('/erp/qc/rejections/decide', { inspectionId, decision: 'confirm' }, 'Saima', () => inspection().rejection_status === 'pending');
  const claim = f.sql.prepare('SELECT id FROM claims WHERE inspection_id=?').get(inspectionId);
  await needsPin('/erp/qc/claims/decide', { id: claim.id, outcome: 'return' }, 'Anas', () => f.sql.prepare('SELECT status FROM claims WHERE id=?').get(claim.id).status === 'open');
  f.setThreshold('inventory_adjustment', 1000);
  const lotId = await f.addFinished({ grams: 50_000 }), adjustment = crypto.randomUUID();
  assert.ok((await f.call('/erp/stock/adjustments', { id: adjustment, lotId, stage: 'finished', kind: 'write_off', deltaGrams: -5000, reason: 'Water damage in store', interventionReason: 'Supervisor is off today' }, 'Anas')).status < 300);
  const request = f.sql.prepare('SELECT id FROM approval_requests WHERE object_id=?').get(adjustment);
  const approval = () => f.sql.prepare('SELECT status FROM approval_requests WHERE id=?').get(request.id).status;
  await needsPin('/erp/approvals/decide', { id: request.id, decision: 'approve' }, 'Fahad', () => approval() === 'pending');
  // The PIN never reaches the audit trail.
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM erp_audit_events WHERE detail_json LIKE '%pin%' OR old_json LIKE '%pin%' OR new_json LIKE '%pin%'").get().n, 0);
});

test('PIN re-entry: approving or holding a dispatch and deciding a stock issue need the PIN again', async () => {
  const f = await fixture();
  for (const [name, role] of [['Sana', 'sales_manager'], ['Danish', 'dispatch']]) await f.person(name, role);
  const quote = await f.acceptedQuote();
  const sale = await f.call('/erp/sales/sales', { id: crypto.randomUUID(), revisionId: quote.revisionId }, 'Sana');
  assert.equal(sale.status, 201, sale.text);
  const lotId = await f.addFinished({ grams: 20_000 });
  const row = (sql, ...args) => f.sql.prepare(sql).get(...args);
  const requested = async () => {
    const made = await f.call('/erp/dispatch', { id: crypto.randomUUID(), orderId: sale.data.order.id, lotId, quantityMilli: 1000, grams: 1000, cartons: 0, cones: 0 }, 'Danish');
    assert.equal(made.status, 201, made.text);
    return made.data;
  };
  const waiting = id => () => row('SELECT status FROM dispatches WHERE id=?', id).status === 'pending_approval';
  // The sales manager approves a dispatch, and holds another with a term and a reason.
  const toApprove = await requested();
  await pinNeeded(f, '/erp/dispatch/requests/decide', { requestId: toApprove.requestId, decision: 'approve' }, 'Sana', waiting(toApprove.dispatch.id));
  assert.equal(row('SELECT status FROM dispatches WHERE id=?', toApprove.dispatch.id).status, 'approved');
  const toHold = await requested();
  await pinNeeded(f, '/erp/dispatch/requests/decide', { requestId: toHold.requestId, decision: 'hold', term: 'payment_overdue', reason: 'Invoice is overdue' }, 'Sana', waiting(toHold.dispatch.id));
  assert.equal(row('SELECT status FROM dispatches WHERE id=?', toHold.dispatch.id).status, 'on_hold');
  // The supervisor accepts a stock issue with a correction (the stock moves only with the right PIN), and rejects another.
  const issue = async () => {
    const raised = await f.call('/erp/dispatch/stock-issues', { id: crypto.randomUUID(), lotId, stage: 'finished', kind: 'shortage', differenceGrams: 500, description: 'Recount found less yarn than the ledger' }, 'Danish');
    assert.equal(raised.status, 201, raised.text);
    return raised.data.issue.id;
  };
  const open = id => () => row('SELECT status FROM stock_issues WHERE id=?', id).status === 'open';
  const grams = () => row("SELECT grams FROM balances WHERE lot_id=? AND stage='finished'", lotId).grams;
  const accepted = await issue(), before = grams();
  await pinNeeded(f, '/erp/dispatch/stock-issues/decide', { id: accepted, decision: 'accept', correctionGrams: -500, reason: 'Verified shortage after recount' }, 'Saima', () => open(accepted)() && grams() === before);
  assert.equal(grams(), before - 500);
  const rejected = await issue();
  await pinNeeded(f, '/erp/dispatch/stock-issues/decide', { id: rejected, decision: 'reject', reason: 'Recount found no discrepancy' }, 'Saima', open(rejected));
  // Above the threshold an accepted issue waits for an admin: nothing is parked for approval without the PIN.
  f.setThreshold('dispatch_stock_issue', 100);
  const gated = await issue(), approvals = () => row("SELECT COUNT(*) AS n FROM approval_requests WHERE object_id=?", gated).n;
  await pinNeeded(f, '/erp/dispatch/stock-issues/decide', { id: gated, decision: 'accept', reason: 'Verified shortage after recount' }, 'Saima', () => open(gated)() && approvals() === 0, 202);
  assert.equal(row('SELECT status FROM stock_issues WHERE id=?', gated).status, 'pending_approval');
  // A wrong PIN here counts toward the same lock as sign-in.
  const locking = await requested();
  for (let i = 1; i < 5; i++) assert.equal((await f.call('/erp/dispatch/requests/decide', { requestId: locking.requestId, decision: 'approve', pin: '1357' }, 'Sana')).status, 403);
  const locked = await f.call('/erp/dispatch/requests/decide', { requestId: locking.requestId, decision: 'approve', pin: '1357' }, 'Sana');
  assert.equal(locked.status, 429); assert.equal(locked.data.code, 'PIN_LOCKED');
  assert.equal((await f.login('Sana', PIN)).status, 429, 'the same lock stops sign-in');
  assert.ok(waiting(locking.dispatch.id)());
  // The PIN never reaches the audit trail.
  assert.equal(row("SELECT COUNT(*) AS n FROM erp_audit_events WHERE detail_json LIKE '%pin%' OR old_json LIKE '%pin%' OR new_json LIKE '%pin%'").n, 0);
});

test('PIN re-entry: wrong decision PINs lock the account exactly like wrong sign-ins', async () => {
  const f = await fixture();
  f.setThreshold('inventory_adjustment', 1000);
  const lotId = await f.addFinished({ grams: 50_000 }), adjustment = crypto.randomUUID();
  assert.ok((await f.call('/erp/stock/adjustments', { id: adjustment, lotId, stage: 'finished', kind: 'write_off', deltaGrams: -5000, reason: 'Water damage in store', interventionReason: 'Supervisor is off today' }, 'Anas')).status < 300);
  const request = f.sql.prepare('SELECT id FROM approval_requests WHERE object_id=?').get(adjustment);
  const decide = pin => f.call('/erp/approvals/decide', { id: request.id, decision: 'approve', pin }, 'Fahad');
  for (let i = 1; i < 5; i++) assert.equal((await decide('1357')).status, 403, `wrong PIN ${i}`);
  const locked = await decide('1357');
  assert.equal(locked.status, 429); assert.equal(locked.data.code, 'PIN_LOCKED'); assert.match(locked.data.error, /^Too many wrong PINs\. Try again in \d+ min\.$/);
  const stillLocked = await decide(PIN);
  assert.equal(stillLocked.status, 429, 'the right PIN does not decide while locked'); assert.equal(stillLocked.data.code, 'PIN_LOCKED');
  assert.equal(f.sql.prepare('SELECT status FROM approval_requests WHERE id=?').get(request.id).status, 'pending');
  assert.equal((await f.login('Fahad', PIN)).status, 429, 'the same lock stops sign-in');
  // Once the lock time has passed, the right PIN decides and clears the count.
  f.sql.prepare("UPDATE users SET locked_until=? WHERE name='Fahad'").run(Date.now() - 1);
  assert.equal((await decide(PIN)).status, 200);
  assert.equal(f.user('Fahad').failed_attempts, 0);
});

test('wrong PINs and locks go to the audit trail (never the PIN), and every admin is told when an account locks', async () => {
  const f = await fixture();
  await f.person('Saima', 'supervisor');
  const saima = f.user('Saima');
  const rows = action => f.sql.prepare('SELECT * FROM erp_audit_events WHERE action=? AND record_id=? ORDER BY created_at,rowid').all(action, saima.id);
  const told = () => f.sql.prepare("SELECT u.name,n.object_type,n.object_id,n.label FROM notifications n JOIN users u ON u.id=n.user_id WHERE n.event='user.locked' ORDER BY u.name").all().map(row => ({ ...row }));
  for (let i = 1; i <= 4; i++) assert.equal((await f.login('Saima', '1357')).status, 401);
  assert.equal(rows('user.pin_failed').length, 4); assert.equal(rows('user.locked').length, 0); assert.deepEqual(told(), []);
  const first = rows('user.pin_failed')[0];
  assert.deepEqual(JSON.parse(first.detail_json), { name: 'Saima', where: 'sign-in', attempts: 1 });
  assert.equal(first.actor_id, 'system:pin-check'); assert.equal(first.actor_role, 'system'); assert.equal(first.object_type, 'user');
  assert.equal((await f.login('Saima', '1357')).status, 429);
  const [lock] = rows('user.locked');
  assert.deepEqual(JSON.parse(lock.detail_json), { name: 'Saima', where: 'sign-in', attempts: 5, minutes: 5 });
  assert.deepEqual(told(), ['Anas', 'Fahad', 'Zuhair'].map(name => ({ name, object_type: 'user', object_id: saima.id, label: 'Saima' })));
  // While locked no PIN is checked, so nothing more is written.
  assert.equal((await f.login('Saima', '1357')).status, 429);
  assert.equal(rows('user.pin_failed').length, 5); assert.equal(rows('user.locked').length, 1);
  // The PIN typed is never stored.
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM erp_audit_events WHERE detail_json LIKE '%1357%' OR detail_json LIKE '%2468%'").get().n, 0);
  // A wrong PIN on the change-PIN screen or before a decision is recorded the same way, with where it was typed.
  f.sql.prepare("UPDATE users SET failed_attempts=0,locked_until=0 WHERE name='Saima'").run();
  assert.equal((await f.call('/auth/pin', { currentPin: '1357', newPin: '8642' }, 'Saima')).status, 403);
  const { inspectionId } = await f.submitted({ acceptedMilli: 1000 });
  assert.equal((await f.call('/erp/qc/reports/decide', { inspectionId, decision: 'accept', pin: '1357' }, 'Saima')).status, 403);
  assert.deepEqual(rows('user.pin_failed').slice(-2).map(row => JSON.parse(row.detail_json).where), ['pin-change', 'decision']);
  // The hard lock says that an admin must reset the PIN.
  f.sql.prepare("UPDATE users SET failed_attempts=49,locked_until=0 WHERE name='Saima'").run();
  assert.equal((await f.login('Saima', '1357')).status, 429);
  assert.deepEqual(JSON.parse(rows('user.locked').at(-1).detail_json), { name: 'Saima', where: 'sign-in', attempts: 50, untilReset: true });
});

test('API headers: every JSON answer says nosniff and no-store, whichever handler made it', async () => {
  const { default: worker } = await import('../server/cloudflare.mjs');
  const f = await fixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' } });
  try {
    const ask = (path, init = {}, env = f.env) => worker.fetch(new Request(ORIGIN + '/api' + path, { ...init, headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.7', ...init.headers } }), env);
    const login = await ask('/auth/login', { method: 'POST', body: JSON.stringify({ name: 'Anas', pin: PIN }) });
    assert.equal(login.status, 200); assert.match(login.headers.get('Set-Cookie') ?? '', /^yf_session=[a-f\d]{64}; Path=\/; HttpOnly; SameSite=Strict/, 'the sign-in cookie survives');
    const cookie = login.headers.get('Set-Cookie').split(';')[0];
    const answers = {
      'sign-in': login,
      'people (public)': await ask('/auth/people'),
      'workspace (signed in)': await ask('/workspace', { headers: { Cookie: cookie } }),
      'unknown route': await ask('/no-such-route', { headers: { Cookie: cookie } }),
      'QC v2 without a session': await ask('/qc/v2/samples'),
      'scanner, cross-site': await ask('/v1/scan', { method: 'POST', body: '{}', headers: { Origin: 'https://evil.test', Cookie: cookie } }),
      'scanner, signed out': await ask('/v1/scan', { method: 'POST', body: '{}' }),
      'scanner, not connected': await ask('/v1/scan', { method: 'POST', body: '{}', headers: { Cookie: cookie } }),
      'scanner answer (it asked for caching)': await ask('/v1/scan', { method: 'POST', body: '{}', headers: { Cookie: cookie } }, { ...f.env, TEXPILOT_API_URL: 'https://scanner.test' }),
    };
    for (const [what, answer] of Object.entries(answers)) {
      assert.match(answer.headers.get('Content-Type') ?? '', /json/, what);
      assert.equal(answer.headers.get('X-Content-Type-Options'), 'nosniff', what);
      assert.equal(answer.headers.get('Cache-Control'), 'no-store', what);
    }
    assert.deepEqual(Object.values(answers).map(answer => answer.status), [200, 200, 200, 404, 401, 403, 401, 503, 200]);
  } finally { globalThis.fetch = realFetch; }
});

test('deploy headers: the static site sends a CSP and the usual hardening headers; the scanner pass-through refuses other sites', async () => {
  const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  for (const rule of ["default-src 'self'", "script-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'", 'X-Content-Type-Options: nosniff', 'Referrer-Policy: same-origin', 'Permissions-Policy: camera=(self)', 'Strict-Transport-Security:']) assert.ok(headers.includes(rule), rule);
  assert.ok(!/script-src[^;]*'unsafe-(inline|eval)'/.test(headers), 'no inline or eval scripts');
  const { default: worker } = await import('../server/cloudflare.mjs');
  const f = await fixture();
  const cookie = (await f.login('Anas', '2468')).cookie;
  let forwarded = 0;
  const env = { ...f.env, TEXPILOT_API_URL: 'https://scanner.test' };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { forwarded++; return new Response('{}', { headers: { 'Content-Type': 'application/json', 'Set-Cookie': 'evil=1' } }); };
  try {
    const crossSite = await worker.fetch(new Request(ORIGIN + '/api/v1/scan', { method: 'POST', headers: { Origin: 'https://evil.test', Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' }), env);
    assert.equal(crossSite.status, 403); assert.equal(forwarded, 0);
    const same = await worker.fetch(new Request(ORIGIN + '/api/v1/scan', { method: 'POST', headers: { Origin: ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' }), env);
    assert.equal(same.status, 200); assert.equal(forwarded, 1);
    assert.equal(same.headers.get('Set-Cookie'), null, 'the scanner cannot set cookies on this site');
    assert.equal((await worker.fetch(new Request(ORIGIN + '/api/v1/scan', { method: 'POST', headers: { Origin: ORIGIN } }), env)).status, 401);
  } finally { globalThis.fetch = realFetch; }
});
