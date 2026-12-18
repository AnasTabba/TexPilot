// Kept records (ledger, invoices, payments, audit, inspections, rolls) stop deletes and rewrites with BEFORE DELETE and
// BEFORE UPDATE triggers. SQLite's REPLACE conflict resolution deletes the old row without firing delete triggers
// (recursive_triggers is off by default), so one `INSERT OR REPLACE` against such a table would rewrite a kept record.
// No server code or migration may use it. Upserts (`ON CONFLICT ... DO UPDATE`) fire the update triggers and stay allowed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const REPLACE = /\b(?:INSERT\s+OR\s+REPLACE|REPLACE\s+INTO|ON\s+CONFLICT\s+REPLACE|UPDATE\s+OR\s+REPLACE)\b/i;
const sources = dir => readdirSync(new URL(`../${dir}/`, import.meta.url)).filter(name => /\.(mjs|sql)$/.test(name)).map(name => `${dir}/${name}`);

test('no server code or migration uses REPLACE conflict resolution, which would bypass the kept-record triggers', () => {
  const found = [];
  for (const file of [...sources('server'), ...sources('drizzle')]) {
    readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').split('\n').forEach((line, index) => {
      const code = line.replace(/--.*$/, '').replace(/\/\/.*$/, '');
      if (REPLACE.test(code)) found.push(`${file}:${index + 1}`);
    });
  }
  assert.deepEqual(found, []);
});

test('the check catches each REPLACE form', () => {
  for (const sql of ['INSERT OR REPLACE INTO invoices VALUES(1)', 'replace into movements values(1)', 'id TEXT PRIMARY KEY ON CONFLICT REPLACE', 'UPDATE OR REPLACE invoices SET id=1'])
    assert.ok(REPLACE.test(sql), sql);
  assert.ok(!REPLACE.test("INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v"));
  assert.ok(!REPLACE.test("SELECT replace(name,'_',' ') FROM lots"));
});
