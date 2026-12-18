import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIdleLock, HOLD_LIMIT_MS, IDLE_LOCK_MINUTES, IDLE_WARNING_SECONDS, listenForUse, trackWrites, type IdleLockOptions } from '../src/shared/idle-lock.ts';
import { createQCClient } from '../src/qc-client.ts';
import { QCDraftStore } from '../src/qc-drafts.ts';

const MINUTE = 60_000, TIMEOUT = 15 * MINUTE, WARNING = 60_000;

function setup(context: { mock: { timers: { enable: (options: { apis: ('setTimeout' | 'Date')[]; now?: number }) => void } } }, extra: Partial<IdleLockOptions> = {}) {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const seen = { locks: 0, warnings: [] as (number | null)[], busy: false, shared: [] as number[] };
  const lock = createIdleLock({
    timeoutMs: TIMEOUT, warningMs: WARNING, isBusy: () => seen.busy,
    onWarn: seconds => seen.warnings.push(seconds), onLock: () => { seen.locks++; },
    shareLastActive: at => seen.shared.push(at), ...extra,
  });
  return { lock, seen };
}

test('the default is 15 minutes with a one-minute warning', () => {
  assert.equal(IDLE_LOCK_MINUTES, 15);
  assert.equal(IDLE_WARNING_SECONDS, 60);
});

test('locks once after the idle time, with a countdown in the last minute', context => {
  const { seen } = setup(context);
  context.mock.timers.tick(TIMEOUT - WARNING - 1);
  assert.deepEqual(seen.warnings, []);
  context.mock.timers.tick(1);
  assert.deepEqual(seen.warnings, [60]);
  context.mock.timers.tick(30_000);
  assert.equal(seen.warnings.at(-1), 30);
  assert.equal(seen.locks, 0);
  context.mock.timers.tick(30_000);
  assert.equal(seen.locks, 1);
  assert.equal(seen.warnings.at(-1), null, 'the warning goes away when it locks');
  context.mock.timers.tick(TIMEOUT * 2);
  assert.equal(seen.locks, 1, 'it locks only once');
});

test('a touch, key or scroll starts the idle time again and clears the warning', context => {
  const { lock, seen } = setup(context);
  context.mock.timers.tick(10 * MINUTE);
  lock.activity();
  context.mock.timers.tick(10 * MINUTE);
  assert.equal(seen.locks, 0);
  context.mock.timers.tick(4 * MINUTE + 30_000); // in the warning minute now
  assert.equal(seen.warnings.at(-1), 30);
  lock.activity();
  assert.equal(seen.warnings.at(-1), null);
  context.mock.timers.tick(TIMEOUT - 1);
  assert.equal(seen.locks, 0);
  context.mock.timers.tick(1);
  assert.equal(seen.locks, 1);
});

test('never locks while a scan or upload runs; the idle time restarts after it', context => {
  const { seen } = setup(context);
  seen.busy = true;
  // A clock that runs: node's tick() moves Date to the end before it fires the timers, which looks like a phone
  // that slept through the whole scan (that case is tested below). Here the timers fire on time.
  for (let second = 0; second < 3 * TIMEOUT / 1000; second++) context.mock.timers.tick(1000);
  assert.equal(seen.locks, 0);
  seen.busy = false;
  context.mock.timers.tick(TIMEOUT - 1);
  assert.equal(seen.locks, 0);
  context.mock.timers.tick(TIMEOUT);
  assert.equal(seen.locks, 1);
});

test('an upload seen at the check: the whole idle time counts from when it ends, not from when it was seen', context => {
  const { seen } = setup(context);
  const run = (ms: number) => { for (let t = 0; t < ms; t += 1000) context.mock.timers.tick(1000); };
  run(13 * MINUTE + 30_000);
  seen.busy = true; // a long upload, still running at the 14-minute check
  run(3 * MINUTE + 30_000); // ends at 17:00
  seen.busy = false;
  run(TIMEOUT - WARNING - 2000);
  assert.deepEqual(seen.warnings.filter(w => w !== null), [], 'no warning 13 minutes after the upload ended');
  assert.equal(seen.locks, 0);
  run(WARNING + 3000);
  assert.equal(seen.locks, 1);
});

test('a scan that starts during the warning minute holds the lock off', context => {
  const { seen } = setup(context);
  context.mock.timers.tick(TIMEOUT - 10_000);
  assert.equal(seen.warnings.at(-1), 10);
  seen.busy = true;
  context.mock.timers.tick(1000);
  assert.equal(seen.warnings.at(-1), null);
  context.mock.timers.tick(5 * MINUTE);
  assert.equal(seen.locks, 0);
});

test('check() locks at once when the phone wakes after the idle time', context => {
  const { lock, seen } = setup(context);
  lock.stop(); // a sleeping phone may never run the timer
  const fresh = createIdleLock({ timeoutMs: TIMEOUT, warningMs: WARNING, isBusy: () => false, onWarn: () => {}, onLock: () => { seen.locks++; } });
  context.mock.timers.setTime(Date.now() + 2 * TIMEOUT);
  fresh.check();
  assert.equal(seen.locks, 1);
});

test('a last use stored long ago (a reopened tab) locks straight away; one in another tab keeps it open', context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10 * TIMEOUT });
  let locks = 0, stored = 10 * TIMEOUT - TIMEOUT - 1;
  createIdleLock({ timeoutMs: TIMEOUT, warningMs: WARNING, isBusy: () => false, onWarn: () => {}, onLock: () => { locks++; }, sharedLastActive: () => stored });
  assert.equal(locks, 1, 'stale stored use');

  stored = Date.now();
  createIdleLock({ timeoutMs: TIMEOUT, warningMs: WARNING, isBusy: () => false, onWarn: () => {}, onLock: () => { locks++; }, sharedLastActive: () => stored });
  context.mock.timers.tick(TIMEOUT - 2 * MINUTE);
  stored = Date.now(); // someone used the app in another tab
  context.mock.timers.tick(5 * MINUTE);
  assert.equal(locks, 1);
  context.mock.timers.tick(TIMEOUT);
  assert.equal(locks, 2);
});

test('a stored time in the future (a changed clock) counts as used now, not as never idle', context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  let locks = 0;
  createIdleLock({ timeoutMs: TIMEOUT, warningMs: WARNING, isBusy: () => false, onWarn: () => {}, onLock: () => { locks++; }, sharedLastActive: () => Date.now() + 365 * 24 * 60 * MINUTE });
  context.mock.timers.tick(TIMEOUT);
  assert.equal(locks, 1);
});

test('activity is shared at most every few seconds', context => {
  const { lock, seen } = setup(context);
  for (let i = 0; i < 50; i++) { lock.activity(); context.mock.timers.tick(100); }
  assert.ok(seen.shared.length <= 2, `shared ${seen.shared.length} times`);
});

test('stop() ends the timer without locking', context => {
  const { lock, seen } = setup(context);
  lock.stop();
  context.mock.timers.tick(TIMEOUT * 2);
  assert.equal(seen.locks, 0);
});

test('trackWrites counts running writes, not reads, and forgets a hung request', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const pending: (() => void)[] = [];
  const target = { fetch: ((_input: RequestInfo | URL, _init?: RequestInit) => new Promise<Response>(resolve => { pending.push(() => resolve(new Response('{}'))); })) as typeof fetch };
  const busy = trackWrites(target);
  assert.equal(trackWrites(target), busy, 'wraps only once');
  const read = target.fetch('/api/workspace');
  assert.equal(busy(), false);
  const upload = target.fetch('/api/erp/qc/photos', { method: 'POST', body: 'x' });
  assert.equal(busy(), true);
  pending[1](); await upload;
  assert.equal(busy(), false);
  pending[0](); await read;
  void target.fetch('/api/v1/scan', { method: 'POST' });
  assert.equal(busy(), true);
  context.mock.timers.setTime(Date.now() + HOLD_LIMIT_MS);
  assert.equal(busy(), false, 'a request open for 5 minutes no longer holds the lock');
});

test('a failed write still ends its hold', async () => {
  const target = { fetch: (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch };
  const busy = trackWrites(target);
  await assert.rejects(target.fetch('/api/x', { method: 'POST' }));
  await Promise.resolve();
  assert.equal(busy(), false);
});

test('a phone that slept through a scan locks when it wakes; the stale scan does not hold it open', context => {
  const { lock, seen } = setup(context);
  seen.busy = true; // the scan screen still marks itself busy: its answer has not been handled yet
  context.mock.timers.setTime(Date.now() + 2 * 60 * MINUTE); // asleep for two hours, no timer ran
  lock.check();
  assert.equal(seen.locks, 1);
});

test('a scan seen within the warning minute after the lock was due still holds it (a late timer, not a sleep)', context => {
  const { lock, seen } = setup(context);
  lock.stop();
  let locks = 0;
  const late = createIdleLock({ timeoutMs: TIMEOUT, warningMs: WARNING, isBusy: () => true, onWarn: () => {}, onLock: () => { locks++; } });
  context.mock.timers.setTime(Date.now() + TIMEOUT + 30_000);
  late.check();
  assert.equal(locks, 0);
});

test('the page scrolling itself is not use; touch, keys and the wheel are', () => {
  const page = new EventTarget();
  let uses = 0;
  const stop = listenForUse(page, () => { uses++; });
  page.dispatchEvent(new Event('scroll')); // a chat moving to its newest message, a refreshed list
  assert.equal(uses, 0, 'a scroll on its own keeps nothing open');
  for (const name of ['pointerdown', 'keydown', 'wheel', 'touchstart']) page.dispatchEvent(new Event(name));
  assert.equal(uses, 4);
  stop();
  page.dispatchEvent(new Event('pointerdown'));
  assert.equal(uses, 4, 'the remover takes every listener off');
});

test('a QC client made before the idle lock wrapped fetch still has its uploads counted', async () => {
  const original = globalThis.fetch;
  const pending: (() => void)[] = [];
  globalThis.fetch = (() => new Promise<Response>(resolve => { pending.push(() => resolve(new Response('{}', { status: 500 }))); })) as typeof fetch;
  try {
    const store = new QCDraftStore({ now: Date.now, createObjectURL: () => '', revokeObjectURL: () => {}, setTimeout: () => 0, clearTimeout: () => {}, channel: null });
    store.begin({ actorId: 'actor', workspaceId: 'workspace' });
    // The QC screen can create its client in the same render that signs in, before the lock's effect runs.
    const client = createQCClient({ store, sleep: async () => {} });
    const busy = trackWrites(globalThis);
    const analysis = client.analyzeSample('sample', 'set', 0, '11111111-1111-4111-8111-111111111111').catch(() => {});
    await Promise.resolve();
    assert.equal(busy(), true, 'the analysis request holds the lock off');
    pending.forEach(finish => finish());
    await analysis;
  } finally { globalThis.fetch = original; }
});
