// Buyer and supplier portal sign-in lock (security review, 22 Dec 2026; SECURITY.md 3.2a). Each attempt is counted in one
// atomic statement before the password is compared, as staff sign-in does (countAttempt, 3.1), so a burst of guesses sent
// at the same moment gets no more tries than the same guesses sent one by one: 5 wrong passwords, then 15 minutes locked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalFixture } from './portal-fixture.mjs';

const password = 'correct horse battery';
const portals = {
  buyer: {
    table: 'buyer_users', login: '/buyer/login',
    register: email => ({ path: '/buyer/register', body: { company: 'Hina Fabrics', contactName: 'Hina Khan', email, phone: '+923331234567', city: 'Lahore', password } }),
  },
  supplier: {
    table: 'supplier_users', login: '/portal/login',
    register: email => ({ path: '/portal/register', body: { company: 'Karim Mills', contactName: 'Karim', email, phone: '+923001234567', city: 'Karachi', password, categories: ['cotton'] } }),
  },
};

async function registered(kind) {
  const f = await portalFixture(), p = portals[kind], email = `${kind}-${crypto.randomUUID().slice(0, 6)}@lock.test`;
  const { path, body } = p.register(email);
  const saved = await f.call(path, body, null);
  assert.equal(saved.status, 201, saved.text);
  const attempt = pw => f.call(p.login, { email, password: pw }, null);
  const row = () => f.sql.prepare(`SELECT failed_attempts,locked_until FROM ${p.table} WHERE email=?`).get(email);
  return { f, attempt, row };
}

for (const kind of Object.keys(portals)) {
  test(`${kind} portal: 29 wrong passwords and the right one sent at once get at most 5 tries, and the right one is refused`, async () => {
    const { attempt, row } = await registered(kind);
    const guesses = [...Array.from({ length: 29 }, (_, i) => `wrong password ${i}`), password];
    const answers = await Promise.all(guesses.map(attempt));
    const statuses = answers.map(a => a.status);
    // Only the attempts that won their count reached the password check; the rest were refused as locked.
    assert.ok(statuses.filter(s => s === 401).length <= 5, `wrong-password answers: ${statuses.join(',')}`);
    assert.equal(statuses.at(-1), 429, 'the right password, sent after five wrong ones in the same burst, is refused while locked');
    assert.ok(statuses.every(s => s === 401 || s === 429), statuses.join(','));
    assert.ok(row().locked_until > Date.now());
    // Still locked afterwards, for the right password too.
    assert.equal((await attempt(password)).status, 429);
  });

  test(`${kind} portal: the right password works when not locked and clears the count; five wrong ones in a row lock`, async () => {
    const { attempt, row } = await registered(kind);
    for (let i = 0; i < 4; i++) assert.equal((await attempt(`wrong password ${i}`)).status, 401);
    assert.equal(row().failed_attempts, 4);
    const signedIn = await attempt(password);
    assert.equal(signedIn.status, 200, signedIn.text);
    assert.deepEqual({ ...row() }, { failed_attempts: 0, locked_until: 0 });
    for (let i = 0; i < 5; i++) assert.equal((await attempt(`wrong password ${i}`)).status, 401);
    assert.equal((await attempt(password)).status, 429);
  });
}
