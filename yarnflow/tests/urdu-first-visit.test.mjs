// A phone left in Urdu, first visit: the Urdu dictionary starts downloading beside the app's own files (not after
// them), an English phone downloads none of it, and the service worker saves it with the first-load files, so a
// returning Urdu phone opens at once offline. See vite-urdu-start.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { build } from 'vite';

/** Runs the page's urdu-start script against a page with these <meta name="yf-urdu"> paths; returns what it added. */
function runStart(source, language, paths) {
  const added = [], root = { lang: 'en', dir: 'ltr' };
  const document = {
    documentElement: root,
    querySelectorAll: selector => selector === 'meta[name="yf-urdu"]' ? paths.map(content => ({ content })) : [],
    createElement: () => ({}),
    head: { appendChild: link => added.push(link) },
  };
  vm.runInNewContext(source, { document, localStorage: { getItem: key => key === 'yf-language' ? language : null } });
  return { added, root };
}

test('Urdu dictionary: named in both pages, started early only for Urdu, saved first by the service worker', { timeout: 180_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'urdu-first-visit-'));
  try {
    await build({ configFile: resolve('vite.config.ts'), logLevel: 'silent', build: { outDir: join(dir, 'dist'), emptyOutDir: true } });
    const dictionary = (await import('node:fs')).readdirSync(join(dir, 'dist/assets')).filter(name => /^(urdu-dictionary|translations|ui-copy|scanner-copy)-.*\.js$/.test(name)).map(name => '/assets/' + name);
    // translations.ts sits inside the dictionary's own file since 21 Dec: only the dictionary imports it (Procurement
    // used to, which put the whole Urdu list into an English phone's Procurement download).
    // Since 26 Dec the shared copy (ui-copy.ts) sits inside the dictionary's file too, and only the scanner's own copy
    // (scanner-copy.ts, which the scanner loads first) is a file of its own.
    assert.equal(dictionary.length, 2, 'the dictionary (with its translations, the server sentences and the shared copy) and the scanner copy it reuses');
    const assets = (await import('node:fs')).readdirSync(join(dir, 'dist/assets')).filter(name => name.endsWith('.js') && !/^(urdu-dictionary|ui-copy|scanner-copy)-/.test(name));
    for (const name of assets) assert.ok(!(await readFile(join(dir, 'dist/assets', name), 'utf8')).includes('کیئر لیبل پر لکھی اصل عبارت درج کریں'), `${name} carries no copy of the Urdu list`);
    let script = '';
    for (const page of ['index.html', 'scan.html']) {
      const html = await readFile(join(dir, 'dist', page), 'utf8');
      const named = [...html.matchAll(/<meta name="yf-urdu" content="([^"]+)">/g)].map(match => match[1]);
      const preloaded = [...html.matchAll(/href="(\/assets\/[^"]+\.js)"/g)].map(match => match[1]);
      for (const file of dictionary) assert.ok(named.includes(file) || preloaded.includes(file), `${page} names ${file} for an Urdu phone`);
      for (const file of named) assert.ok(!preloaded.includes(file), `${page} does not load ${file} for an English phone`);
      const start = html.match(/<script async src="(\/assets\/urdu-start-[^"]+\.js)"><\/script>/);
      assert.ok(start, `${page} loads the urdu-start script, async, as a classic script (no inline script: the CSP allows none)`);
      assert.ok(html.indexOf(start[0]) < html.indexOf('<script type="module"'), `${page}: it comes before the app's own script`);
      assert.match(html, /<div id="root"><div class="tp-boot" aria-busy="true">/, `${page} draws a loading state until the app's first screen`);
      script = start[1];
      const source = await readFile(join(dir, 'dist', script), 'utf8');
      const urdu = runStart(source, 'ur', named);
      assert.deepEqual(urdu.added.map(link => [link.rel, link.href]), named.map(path => ['modulepreload', path]));
      assert.deepEqual(urdu.root, { lang: 'ur', dir: 'rtl' });
      const english = runStart(source, null, named);
      assert.deepEqual(english.added, [], 'an English phone starts nothing');
      assert.deepEqual(english.root, { lang: 'en', dir: 'ltr' });
    }
    // The service worker's offline copy: the dictionary and the start script are among the files it saves first.
    await mkdir(join(dir, 'public'));
    await copyFile(resolve('public/sw.js'), join(dir, 'public/sw.js'));
    execFileSync(process.execPath, [resolve('scripts/prepare-offline.mjs')], { cwd: dir, stdio: 'ignore' });
    const list = JSON.parse((await readFile(join(dir, 'dist/sw.js'), 'utf8')).match(/const PUBLIC_SHELL=(\[.*?\]);/)[1]).filter(path => path.startsWith('/assets/'));
    const firstFont = list.findIndex(path => path.endsWith('.woff2'));
    assert.ok(firstFont > 0, 'fonts come after the first-load files');
    for (const file of [...dictionary, script]) {
      const at = list.indexOf(file);
      assert.ok(at >= 0 && at < firstFont, `${file} is saved with the first-load files (at ${at}, fonts start at ${firstFont})`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
