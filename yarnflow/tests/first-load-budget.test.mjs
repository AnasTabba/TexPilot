// First-load budget: what a phone downloads before the first screen of / or /scan can show, gzip, as Cloudflare sends it.
// Measured on 20 Dec 2026 after the slow-phone work (.orca/FYP_UPGRADE_PLAN.md UI log). The test builds the app into a
// temporary folder and fails if a page's first-load JS or CSS grows more than 10% past these numbers.
//
// Over budget? Something a later screen needs has landed in the first download. Load the screen with lazyScreen
// (src/shared/lazy-screen.tsx, AGENTS.md), a library with import() where it is used, or a dictionary only for the
// language that needs it (src/shared/i18n.tsx). Raise a number here only for something the first screen really needs,
// and say why in the commit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';

const BUDGET = {
  '/ (factory app)': { html: 'index.html', js: 162_400, css: 53_900 },
  '/scan (scanner)': { html: 'scan.html', js: 148_900, css: 26_300 },
};
const HEADROOM = 1.10;

test('first-load JS and CSS (gzip) of / and /scan stay within 10% of the budget', { timeout: 180_000 }, async () => {
  const out = await mkdtemp(join(tmpdir(), 'first-load-'));
  try {
    await build({ configFile: resolve('vite.config.ts'), logLevel: 'silent', build: { outDir: out, emptyOutDir: true } });
    const problems = [], report = [];
    for (const [page, budget] of Object.entries(BUDGET)) {
      const html = await readFile(join(out, budget.html), 'utf8');
      // The entry script, its modulepreloads (every chunk it imports statically) and its stylesheets.
      const files = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map(match => match[1]))];
      const size = { js: 0, css: 0 };
      for (const file of files) size[file.endsWith('.css') ? 'css' : 'js'] += gzipSync(await readFile(join(out, file))).length;
      for (const kind of ['js', 'css']) {
        const limit = Math.round(budget[kind] * HEADROOM);
        report.push(`${page} ${kind}: ${size[kind]} bytes (budget ${budget[kind]}, fails above ${limit})`);
        if (size[kind] > limit) problems.push(`${page}: first-load ${kind.toUpperCase()} is ${size[kind]} bytes gzip, over ${limit} (budget ${budget[kind]} + 10%). Files: ${files.join(', ')}`);
      }
    }
    assert.deepEqual(problems, [], report.join('\n'));
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
