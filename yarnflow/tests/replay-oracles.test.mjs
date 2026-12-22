// Safe retries must not become a way to test secrets (security review, 22 Dec 2026; SECURITY.md 3.1, 3.4, 3.11).
// A resend of "add a person" or of a portal sign-up is answered 200 only while it can still be the lost-answer retry of
// that request: once the secret it would check has moved on (a PIN chosen or reset, a portal account signed in to,
// locked, or older than the retry window), every resend is 409, right or wrong, so it says nothing about the secret.
// And an admin cannot set their own PIN through the Team route, which asks for no current PIN.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture, PIN } from './portal-fixture.mjs';

const uuid = () => crypto.randomUUID();
const userOf = (f, id) => f.sql.prepare('SELECT failed_attempts,locked_until,pin_salt FROM users WHERE id=?').get(id);
const failedPins = (f, id) => f.sql.prepare("SELECT COUNT(*) AS n FROM erp_audit_events WHERE action IN ('user.pin_failed','user.locked') AND record_id=?").get(id).n;

test('add person: after the person chooses their own PIN, a resend is 409 for that PIN and any other', async () => {
  const f = await portalFixture();
  const body = { id: uuid(), name: 'Nadia Khan', pin: '5821', role: 'supervisor' };
  assert.equal((await f.call('/erp/admin/users', body, 'Anas')).status, 201);
  // Still the starting PIN: the genuine lost-answer retry is the person back.
  assert.equal((await f.call('/erp/admin/users', body, 'Anas')).status, 200);
  // Nadia signs in with the starting PIN and chooses her own.
  assert.equal((await f.login('Nadia Khan', '5821')).status, 200);
  const changed = await f.call('/auth/pin', { currentPin: '5821', newPin: '7392' }, 'Nadia Khan');
  assert.equal(changed.status, 200, changed.text);
  // Her new PIN, a wrong guess and the old starting PIN all get the same 409: the route is no PIN oracle.
  for (const pin of ['7392', '7391', '5821']) {
    const replay = await f.call('/erp/admin/users', { ...body, pin }, 'Anas');
    assert.equal(replay.status, 409, `resend with ${pin}: ${replay.text}`);
    assert.match(replay.data.error, /already used/);
  }
  // Nothing was counted against her, because no PIN was checked.
  assert.equal(userOf(f, body.id).failed_attempts, 0);
  assert.equal(failedPins(f, body.id), 0);
});

test('add person: an admin reset, even back to the starting PIN, ends the resend for good', async () => {
  const f = await portalFixture();
  const body = { id: uuid(), name: 'Nadia Khan', pin: '5821', role: 'supervisor' };
  assert.equal((await f.call('/erp/admin/users', body, 'Anas')).status, 201);
  // The same admin resets the PIN to the very same starting PIN: still temporary, but no longer the one set at creation.
  assert.equal((await f.call('/erp/admin/users/update', { id: body.id, pin: '5821' }, 'Anas')).status, 200);
  assert.equal((await f.call('/erp/admin/users', body, 'Anas')).status, 409);
  // A reset to another PIN: that PIN is refused as well.
  assert.equal((await f.call('/erp/admin/users/update', { id: body.id, pin: '6173' }, 'Anas')).status, 200);
  assert.equal((await f.call('/erp/admin/users', { ...body, pin: '6173' }, 'Anas')).status, 409);
});

test('add person: a reset after the person chose their own PIN does not reopen the resend', async () => {
  const f = await portalFixture();
  const body = { id: uuid(), name: 'Nadia Khan', pin: '5821', role: 'supervisor' };
  assert.equal((await f.call('/erp/admin/users', body, 'Anas')).status, 201);
  assert.equal((await f.login('Nadia Khan', '5821')).status, 200);
  assert.equal((await f.call('/auth/pin', { currentPin: '5821', newPin: '7392' }, 'Nadia Khan')).status, 200);
  assert.equal((await f.call('/erp/admin/users/update', { id: body.id, pin: '5821' }, 'Anas')).status, 200);
  assert.equal((await f.call('/erp/admin/users', body, 'Anas')).status, 409);
});

test('Team route: an admin cannot set their own PIN there; another admin still can, and so can they for others', async () => {
  const f = await portalFixture();
  const own = await f.call('/erp/admin/users/update', { id: f.adminId, pin: '5821' }, 'Anas');
  assert.equal(own.status, 403, own.text);
  assert.match(own.data.error, /My profile > Change PIN/);
  // Nothing changed: no reset row, the old PIN still signs in and the new one does not.
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM erp_audit_events WHERE action='user.pin_reset' AND record_id=?").get(f.adminId).n, 0);
  assert.equal((await f.login('Anas', '5821')).status, 401);
  assert.equal((await f.login('Anas', PIN)).status, 200);
  // A PIN with other changes in the same request is refused as a whole.
  const mixed = await f.call('/erp/admin/users/update', { id: f.adminId, name: 'Anas T', pin: '5821' }, 'Anas');
  assert.equal(mixed.status, 403, mixed.text);
  assert.equal(f.sql.prepare('SELECT name FROM users WHERE id=?').get(f.adminId).name, 'Anas');
  // My profile > Change PIN, which asks for the current PIN, is the way.
  assert.equal((await f.call('/auth/pin', { currentPin: PIN, newPin: '5821' }, 'Anas')).status, 200);
  // Another admin may still reset this admin's PIN, and this admin may still reset someone else's.
  const zuhairId = f.sql.prepare("SELECT id FROM users WHERE name='Zuhair'").get().id;
  assert.equal((await f.call('/erp/admin/users/update', { id: zuhairId, pin: '6173' }, 'Anas')).status, 200);
  assert.equal((await f.call('/erp/admin/users/update', { id: f.adminId, pin: '6173' }, 'Fahad')).status, 200);
  const reset = await f.login('Anas', '6173');
  assert.equal(reset.status, 200);
  assert.equal(reset.data.mustChangePin, true);
});

// The portal sign-ups: the resend checks the password, so it may only do so while it can still be the lost-answer retry.
for (const [portal, path, login, extra, users, owner] of [
  ['buyer', '/buyer/register', '/buyer/login', {}, 'buyer_users', 'buyer_id'],
  ['supplier', '/portal/register', '/portal/login', { categories: ['cotton'] }, 'supplier_users', 'supplier_id'],
]) {
  const signUp = () => ({ id: uuid(), company: 'Hina Fabrics', contactName: 'Hina Khan', email: `hina@${portal}.test`, phone: '+923331234567', city: 'Lahore', password: 'A strong test password 2026', ...extra });
  const wrong = 'Not the right password 2026';

  test(`${path}: a resend is 409 once the account is locked, for the right password too`, async () => {
    const f = await portalFixture(), body = signUp();
    assert.equal((await f.call(path, body, null)).status, 201);
    for (let i = 0; i < 5; i++) assert.equal((await f.call(login, { email: body.email, password: wrong }, null)).status, 401);
    assert.equal((await f.call(login, { email: body.email, password: body.password }, null)).status, 429);
    for (const password of [body.password, wrong]) {
      const replay = await f.call(path, { ...body, password }, null);
      assert.equal(replay.status, 409, `${password === wrong ? 'wrong' : 'right'} password: ${replay.text}`);
    }
  });

  test(`${path}: a resend is 409 after a wrong password or a sign-in`, async () => {
    const f = await portalFixture(), body = signUp();
    assert.equal((await f.call(path, body, null)).status, 201);
    assert.equal((await f.call(login, { email: body.email, password: wrong }, null)).status, 401);
    assert.equal((await f.call(path, body, null)).status, 409);
    const other = signUp(); other.email = `hina2@${portal}.test`;
    assert.equal((await f.call(path, other, null)).status, 201);
    assert.equal((await f.call(login, { email: other.email, password: other.password }, null)).status, 200);
    assert.equal((await f.call(path, other, null)).status, 409);
  });

  test(`${path}: a resend is 200 right after signing up and 409 once the retry window has passed`, async () => {
    const f = await portalFixture(), body = signUp();
    assert.equal((await f.call(path, body, null)).status, 201);
    assert.equal((await f.call(path, body, null)).status, 200);
    f.sql.prepare(`UPDATE ${users} SET created_at=created_at-16*60000 WHERE ${owner}=?`).run(body.id);
    assert.equal((await f.call(path, body, null)).status, 409);
  });
}
