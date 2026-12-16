// Security controls: PIN hashing and its upgrade, the lockout, forced change of starting PINs,
// maker-checker on decisions, and the deploy headers. See SECURITY.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { HARD_LOCKED, PIN_ITERATIONS, countAttempt, hashPin, sameText, staleHash, verifyPin, weakPin } from '../server/auth.mjs';
import { inventoryApi } from '../server/inventory.mjs';
import { portalFixture } from './portal-fixture.mjs';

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
  const own = await f.call('/erp/qc/reports/decide', { inspectionId, decision: 'accept', ...why }, 'Anas');
  assert.equal(own.status, 403);
  assert.equal(own.data.error, 'You worked on this inspection, so another person must decide it.');
  assert.equal(f.sql.prepare('SELECT report_status FROM qc_inspections WHERE id=?').get(inspectionId).report_status, 'pending');
  assert.equal((await f.call('/erp/qc/reports/decide', { inspectionId, decision: 'reject', reason: 'Checking my own work', ...why }, 'Anas')).status, 403);
  // Another admin, or the supervisor, may decide it.
  assert.equal((await f.call('/erp/qc/reports/decide', { inspectionId, decision: 'accept', ...why }, 'Fahad')).status, 200);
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
  const own = await f.call('/erp/approvals/decide', { id: request.id, decision: 'approve', interventionReason: 'Approving my own request' }, 'Anas');
  assert.equal(own.status, 403);
  assert.equal(own.data.error, 'You raised this request, so another admin must approve it.');
  assert.equal((await f.call('/erp/approvals/decide', { id: request.id, decision: 'approve' }, 'Fahad')).status, 200);
  const withdrawn = await adjust();
  assert.equal((await f.call('/erp/approvals/decide', { id: withdrawn.id, decision: 'reject', reason: 'Raised by mistake' }, 'Anas')).status, 200);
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
