// A removed person comes back only through Restore (security review, 22 Dec 2026; SECURITY.md 3.2). Restore clears
// the PIN, needs a reason and writes a reversal row. The Team update route must not bring a removed person back with
// their old PIN, and sign-in and any session still open refuse a person whose row is marked removed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture, PIN } from './portal-fixture.mjs';

const uuid = () => crypto.randomUUID();

test('the update route refuses to reactivate a removed person; Restore still works', async () => {
  const f = await portalFixture();
  const rafiq = await f.person('Rafiq', 'supervisor');
  assert.equal((await f.call('/erp/admin/users/remove', { userId: rafiq }, 'Anas')).status, 200);
  assert.equal((await f.login('Rafiq')).status, 403);
  const before = f.sql.prepare('SELECT * FROM users WHERE id=?').get(rafiq);

  for (const body of [{ id: rafiq, active: true }, { id: rafiq, active: true, role: 'admin' }]) {
    const back = await f.call('/erp/admin/users/update', body, 'Anas');
    assert.equal(back.status, 409, back.text);
    assert.match(back.data.error, /Restore/);
  }
  // Nothing changed: still removed and deactivated, same role, same PIN, nothing audited.
  const after = f.sql.prepare('SELECT * FROM users WHERE id=?').get(rafiq);
  assert.deepEqual({ ...after }, { ...before });
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS n FROM erp_audit_events WHERE record_id=? AND action IN ('user.reactivated','user.role_changed')").get(rafiq).n, 0);
  assert.equal((await f.login('Rafiq')).status, 403);

  // Restore: back, PIN cleared, so he cannot sign in until an admin sets a new one.
  const restored = await f.call('/erp/admin/users/restore', { id: uuid(), userId: rafiq, reason: 'Removed by mistake, he still works here' }, 'Anas');
  assert.equal(restored.status, 200, restored.text);
  assert.equal(f.sql.prepare('SELECT removed_at FROM users WHERE id=?').get(rafiq).removed_at, null);
  assert.notEqual((await f.login('Rafiq')).status, 200);
  assert.equal((await f.call('/erp/admin/users/update', { id: rafiq, pin: '5821' }, 'Anas')).status, 200);
  assert.equal((await f.login('Rafiq', '5821')).status, 200);
});

test('sign-in and an open session refuse a person whose row is marked removed', async () => {
  const f = await portalFixture();
  const rafiq = await f.person('Rafiq', 'supervisor');
  const session = await f.login('Rafiq');
  assert.equal(session.status, 200);
  // A row left active but marked removed (older code's update route did this): the mark alone must keep them out.
  f.sql.prepare('UPDATE users SET removed_at=? WHERE id=?').run(Date.now(), rafiq);
  const open = await f.call('/auth/session', undefined, 'Rafiq');
  assert.equal(open.status, 401, open.text);
  assert.equal((await f.call('/workspace', undefined, 'Rafiq')).status, 401);
  const again = await f.login('Rafiq', PIN);
  assert.equal(again.status, 403, again.text);
  assert.match(again.data.error, /removed/);
  // Not offered on the sign-in screen's name list either.
  const people = await f.call('/auth/people', undefined, null);
  assert.ok(!people.data.people.some(p => p.name === 'Rafiq'));
});
