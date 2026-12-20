// The service worker's offline copy on a slow phone: what it saves, in which order, and what it never downloads twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

const source = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');

/** The worker with caches that are real enough: named caches holding responses by path. */
function worker(text, stored = {}) {
  const handlers = {}, fetched = [];
  const caches = new Map(Object.entries(stored).map(([name, files]) => [name, new Map(Object.entries(files))]));
  const open = async name => {
    if (!caches.has(name)) caches.set(name, new Map());
    const files = caches.get(name), key = request => typeof request === 'string' ? request : new URL(request.url).pathname;
    return { put: async (request, response) => { files.set(key(request), response); }, match: async request => files.get(key(request))?.clone() };
  };
  const scope = { addEventListener: (name, handler) => handlers[name] = handler, location: { origin: 'https://app.test' }, clients: { claim: async () => {} }, skipWaiting: async () => {} };
  const network = async request => { const path = typeof request === 'string' ? request : new URL(request.url).pathname; fetched.push(path); return new Response('network ' + path, { headers: { 'Content-Type': 'text/javascript' } }); };
  vm.runInNewContext(text, { self: scope, caches: { open, keys: async () => [...caches.keys()], delete: async name => caches.delete(name) }, URL, Request, Response, fetch: network });
  const run = async (name, event = {}) => { let wait; handlers[name]({ ...event, waitUntil: promise => wait = promise }); await wait; };
  return { handlers, fetched, caches, run };
}

async function build(files) {
  const dir = await mkdtemp(join(tmpdir(), 'offline-shell-'));
  await mkdir(join(dir, 'public')); await mkdir(join(dir, 'dist/assets'), { recursive: true }); await mkdir(join(dir, 'artwork/scanner-outcomes/still'), { recursive: true });
  await writeFile(join(dir, 'public/sw.js'), source);
  for (const [path, body] of Object.entries(files)) await writeFile(join(dir, path), body);
  execFileSync(process.execPath, [resolve('scripts/prepare-offline.mjs')], { cwd: dir, stdio: 'ignore' });
  const output = await readFile(join(dir, 'dist/sw.js'), 'utf8');
  await rm(dir, { recursive: true, force: true });
  return { output, list: JSON.parse(output.match(/const PUBLIC_SHELL=(\[.*?\]);/)[1]) };
}

test('the offline copy saves the first-load files first, then styles and screen code, then pictures; never the scanner result pictures', async () => {
  const { list } = await build({
    'dist/index.html': '<script type="module" src="/assets/factory-AAAAAAAA.js"></script><link rel="stylesheet" href="/assets/factory-BBBBBBBB.css">',
    'dist/scan.html': '<script type="module" src="/assets/scanner-CCCCCCCC.js"></script>',
    'dist/assets/factory-AAAAAAAA.js': '', 'dist/assets/factory-BBBBBBBB.css': '', 'dist/assets/scanner-CCCCCCCC.js': '',
    'dist/assets/Chat-DDDDDDDD.js': '', 'dist/assets/print-EEEEEEEE.css': '', 'dist/assets/dm-sans-FFFFFFFF.woff2': '',
    'dist/assets/sample-roll-1-GGGGGGGG.webp': '', 'dist/assets/denim-HHHHHHHH.webp': '', 'artwork/scanner-outcomes/still/denim.webp': '',
  });
  assert.deepEqual(list.filter(path => path.startsWith('/assets/')), [
    '/assets/factory-AAAAAAAA.js', '/assets/factory-BBBBBBBB.css', '/assets/scanner-CCCCCCCC.js',
    '/assets/dm-sans-FFFFFFFF.woff2', '/assets/print-EEEEEEEE.css', '/assets/Chat-DDDDDDDD.js', '/assets/sample-roll-1-GGGGGGGG.webp',
  ]);
});

test('after an update, files the last version saved are copied, not downloaded again', async () => {
  const { output } = await build({ 'dist/assets/same-AAAAAAAA.js': '', 'dist/assets/changed-BBBBBBBB.js': '' });
  const old = new Response('saved earlier', { headers: { 'Content-Type': 'text/javascript' } });
  const sw = worker(output, { 'yarnflow-previous': { '/assets/same-AAAAAAAA.js': old, '/': new Response('old page') } });
  await sw.run('install');
  assert.ok(!sw.fetched.includes('/assets/same-AAAAAAAA.js'), 'an unchanged file is not downloaded again');
  assert.ok(sw.fetched.includes('/assets/changed-BBBBBBBB.js'));
  assert.ok(sw.fetched.includes('/'), 'the page itself is always fetched fresh');
  const current = [...sw.caches.keys()].find(name => name !== 'yarnflow-previous');
  assert.equal(await sw.caches.get(current).get('/assets/same-AAAAAAAA.js').text(), 'saved earlier');
  await sw.run('activate');
  assert.deepEqual([...sw.caches.keys()], [current], 'the previous copy is removed once the new one is active');
});

test('a saved file under /assets/ is answered from the copy without waiting for the network; the page still asks the network first', async () => {
  const { output } = await build({ 'dist/assets/Chat-DDDDDDDD.js': '' });
  const sw = worker(output);
  await sw.run('install');
  sw.fetched.length = 0;
  const answer = async path => { let promise; sw.handlers.fetch({ request: new Request('https://app.test' + path), respondWith: p => promise = p }); return promise; };
  assert.equal(await (await answer('/assets/Chat-DDDDDDDD.js')).text(), 'network /assets/Chat-DDDDDDDD.js');
  assert.deepEqual(sw.fetched, [], 'served from the saved copy');
  await answer('/');
  assert.deepEqual(sw.fetched, ['/']);
});
