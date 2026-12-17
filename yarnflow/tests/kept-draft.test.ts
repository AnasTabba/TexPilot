import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { fitsShape, forgetAllKept, forgetKept, isSecretName, keepOnly, KeptDrafts, keptKey, readKept, stripSecrets, useKeptDraft, useKeptRequestId, writeKept, type DraftOwner } from '../src/shared/kept-draft.ts';

// A Storage with the methods the module uses, backed by a Map.
function memoryStorage() {
  const items = new Map<string, string>();
  return {
    items,
    get length() { return items.size; },
    key: (i: number) => [...items.keys()][i] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, String(value)); },
    removeItem: (key: string) => { items.delete(key); },
    clear: () => items.clear(),
  };
}

const anas: DraftOwner = { workspaceId: 'ws-1', userId: 'user-anas' };
const bilal: DraftOwner = { workspaceId: 'ws-1', userId: 'user-bilal' };
const anasElsewhere: DraftOwner = { workspaceId: 'ws-2', userId: 'user-anas' };

test('the same person in the same workspace gets the kept value back', () => {
  const storage = memoryStorage();
  writeKept(storage, anas, 'supervisor.report', { note: 'Two cones wet', flags: { a: true } }, { note: '', flags: {} });
  assert.deepEqual(readKept(storage, anas, 'supervisor.report', { note: '', flags: {} }), { note: 'Two cones wet', flags: { a: true } });
});

test('another person, or the same person in another workspace, never reads it', () => {
  const storage = memoryStorage();
  writeKept(storage, anas, 'supervisor.report/note', 'Two cones wet', '');
  assert.equal(readKept(storage, bilal, 'supervisor.report/note', ''), '');
  assert.equal(readKept(storage, anasElsewhere, 'supervisor.report/note', ''), '');
});

test('a sign-in deletes every other person\'s drafts and keeps the signed-in person\'s', () => {
  const storage = memoryStorage();
  writeKept(storage, anas, 'a', 'mine', '');
  writeKept(storage, bilal, 'a', 'theirs', '');
  writeKept(storage, anasElsewhere, 'a', 'other factory', '');
  storage.setItem('yarnflow.lastActive', '123');
  keepOnly(storage, anas);
  assert.deepEqual([...storage.items.keys()].sort(), [keptKey(anas, 'a'), 'yarnflow.lastActive'].sort());
});

test('saving or cancelling forgets the form and its fields, nothing else', () => {
  const storage = memoryStorage();
  writeKept(storage, anas, 'sales.quote:r1/price', '120', '');
  writeKept(storage, anas, 'sales.quote:r1/terms', 'Net 30', '');
  writeKept(storage, anas, 'sales.quote:r10/price', '99', '');
  writeKept(storage, bilal, 'sales.quote:r1/price', '7', '');
  forgetKept(storage, anas, 'sales.quote:r1');
  assert.equal(readKept(storage, anas, 'sales.quote:r1/price', ''), '');
  assert.equal(readKept(storage, anas, 'sales.quote:r1/terms', ''), '');
  assert.equal(readKept(storage, anas, 'sales.quote:r10/price', ''), '99');
  assert.equal(readKept(storage, bilal, 'sales.quote:r1/price', ''), '7');
});

test('an explicit sign-out forgets every kept draft', () => {
  const storage = memoryStorage();
  writeKept(storage, anas, 'a', 'x', ''); writeKept(storage, bilal, 'b', 'y', '');
  storage.setItem('other', '1');
  forgetAllKept(storage);
  assert.deepEqual([...storage.items.keys()], ['other']);
});

test('a value equal to the starting value is removed, not kept', () => {
  const storage = memoryStorage();
  writeKept(storage, anas, 'a', 'typed', '');
  writeKept(storage, anas, 'a', '', '');
  assert.equal(storage.items.size, 0);
});

test('PINs and other secrets are never written', () => {
  const storage = memoryStorage();
  writeKept(storage, anas, 'team.add/pin', '2468', '');
  writeKept(storage, anas, 'team.add', { name: 'Sana', pin: '2468', newPin: '1357', again: '', role: 'supervisor' }, { name: '', pin: '', newPin: '', again: '', role: 'supervisor' });
  assert.equal(storage.getItem(keptKey(anas, 'team.add/pin')), null);
  const kept = storage.getItem(keptKey(anas, 'team.add'))!;
  assert.doesNotMatch(kept, /2468|1357/);
  assert.deepEqual(JSON.parse(kept), { name: 'Sana', again: '', role: 'supervisor' });
  for (const name of ['pin', 'PIN', 'newPin', 'currentPin', 'pinAgain', 'new_pin', 'password', 'token', 'secret']) assert.ok(isSecretName(name), name);
  for (const name of ['shipping', 'opinion', 'pinned', 'spin', 'note', 'reason', 'stopping']) assert.ok(!isSecretName(name), name);
  assert.deepEqual(stripSecrets({ a: [{ pin: '1', b: 2 }] }), { a: [{ b: 2 }] });
});

test('a kept value that no longer fits the form is ignored', () => {
  const storage = memoryStorage();
  storage.setItem(keptKey(anas, 'f'), JSON.stringify({ note: 5 }));
  assert.deepEqual(readKept(storage, anas, 'f', { note: '' }), { note: '' });
  storage.setItem(keptKey(anas, 'g'), '{not json');
  assert.equal(readKept(storage, anas, 'g', 'start'), 'start');
  assert.ok(fitsShape({ x: 1, extra: true }, { x: 0 }));
  assert.ok(!fitsShape([], {}));
  assert.ok(fitsShape({ id: 'r1' }, null));
});

// The hook itself, rendered on the server: its first render reads the kept value for the owner above it.
function renderNote(owner: DraftOwner | null) {
  function Note() { const [note] = useKeptDraft('supervisor.report/note', ''); return createElement('p', null, note || '(empty)'); }
  return renderToString(createElement(KeptDrafts, { owner }, createElement(Note)));
}

test('the hook restores the draft for the same person only', () => {
  const storage = memoryStorage();
  const global = globalThis as { sessionStorage?: unknown };
  const before = global.sessionStorage;
  global.sessionStorage = storage;
  try {
    writeKept(storage, anas, 'supervisor.report/note', 'Lot 24-118 short by 3 kg', '');
    assert.match(renderNote(anas), /Lot 24-118 short by 3 kg/);
    assert.match(renderNote(bilal), /\(empty\)/);
    assert.match(renderNote(anasElsewhere), /\(empty\)/);
    assert.match(renderNote(null), /\(empty\)/, 'no owner, nothing kept');
    // Saved: the form forgets its draft, and the next render starts empty.
    forgetKept(storage, anas, 'supervisor.report');
    assert.match(renderNote(anas), /\(empty\)/);
  } finally { global.sessionStorage = before; }
});

test('the hook ignores values its keep rule refuses', () => {
  const storage = memoryStorage();
  const global = globalThis as { sessionStorage?: unknown };
  const before = global.sessionStorage;
  global.sessionStorage = storage;
  try {
    writeKept(storage, anas, 'sales.open', 'more:b1', '');
    function Open() { const [open] = useKeptDraft('sales.open', '', value => value.startsWith('quote:')); return createElement('p', null, open || '(closed)'); }
    assert.match(renderToString(createElement(KeptDrafts, { owner: anas }, createElement(Open))), /\(closed\)/);
    writeKept(storage, anas, 'sales.open', 'quote:r1', '');
    assert.match(renderToString(createElement(KeptDrafts, { owner: anas }, createElement(Open))), /quote:r1/);
  } finally { global.sessionStorage = before; }
});

test('a form\'s request id comes back for the same person, and a saved form starts a new one', () => {
  const storage = memoryStorage();
  const global = globalThis as { sessionStorage?: unknown };
  const before = global.sessionStorage;
  global.sessionStorage = storage;
  try {
    function Rate() { const [id] = useKeptRequestId('rating.new:b1/requestId'); return createElement('p', null, id); }
    const render = (owner: DraftOwner | null) => renderToString(createElement(KeptDrafts, { owner }, createElement(Rate)));
    writeKept(storage, anas, 'rating.new:b1/requestId', 'sent-before-the-lock', '');
    assert.match(render(anas), /sent-before-the-lock/);
    assert.doesNotMatch(render(bilal), /sent-before-the-lock/);
    // Saved: the form forgets its draft and its id together, and the next opening draws a new id.
    forgetKept(storage, anas, 'rating.new:b1');
    const fresh = render(anas);
    assert.doesNotMatch(fresh, /sent-before-the-lock/);
    assert.match(fresh, /[0-9a-f]{8}-[0-9a-f]{4}-/);
  } finally { global.sessionStorage = before; }
});
