import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { urdu } from '../src/shared/translations.ts';
import { serverUrdu, serverUrduFor, fieldUrdu } from '../src/shared/server-urdu.ts';

// Every sentence the server can send back as an error has Urdu, so an Urdu reader never gets raw English (21 Dec).
// Read from the server's own code: fail(...) arguments (literals, both sides of a ternary, named constants),
// { error: '...' } bodies, undo notes (available: false, message: ...) and the purchase-order cancel checks.
const root = new URL('../', import.meta.url);
const LITERAL = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
function serverSentences() {
  const dir = new URL('server/', root), files = readdirSync(dir).filter(name => name.endsWith('.mjs'));
  const source = new Map(files.map(name => [name, readFileSync(new URL(name, dir), 'utf8')]));
  const constants = new Map<string, string>();
  for (const text of source.values()) for (const m of text.matchAll(/\b([A-Z][A-Z0-9_]{2,})\s*=\s*(['"`])((?:\\.|(?!\2)[^\\])*)\2/g)) constants.set(m[1], m[3]);
  const found = new Map<string, string>(), labels = new Set<string>();
  const keep = (text: string, file: string) => {
    // A sentence: starts with a capital or a value, ends with a full stop. SQL inside a ternary is not one.
    if (/^[A-Z$]/.test(text) && /[.?!)]$/.test(text.trim()) && !/^(SELECT|UPDATE|INSERT|DELETE) /.test(text)) found.set(text.replace(/\\'/g, "'"), file);
  };
  const argument = (text: string, start: number) => {
    let depth = 1, j = start, quote: string | null = null;
    for (; j < text.length && depth; j++) {
      const c = text[j];
      if (quote) { if (c === '\\') j++; else if (c === quote) quote = null; continue; }
      if (c === "'" || c === '"' || c === '`') quote = c; else if (c === '(') depth++; else if (c === ')') depth--;
    }
    return text.slice(start, j - 1);
  };
  for (const [file, text] of source) {
    for (const m of text.matchAll(/\bfail\(\s*\d{3}\s*,/g)) {
      const arg = argument(text, m.index! + m[0].length);
      for (const l of arg.matchAll(LITERAL)) keep(l[2], file);
      for (const id of arg.matchAll(/\b[A-Z][A-Z0-9_]{2,}\b/g)) if (constants.has(id[0])) keep(constants.get(id[0])!, file);
    }
    for (const m of text.matchAll(/\{\s*error:\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) keep(m[2], file);
    for (const m of text.matchAll(/available:\s*false,\s*message:\s*(?:(['"`])((?:\\.|(?!\1)[^\\])*)\1|([A-Z][A-Z0-9_]{2,}))/g)) keep(m[2] ?? constants.get(m[3]) ?? '', file);
    const block = text.indexOf('function cancelBlock(');
    if (block >= 0) for (const m of text.slice(block, text.indexOf('\n}', block)).matchAll(/return (['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) keep(m[2], file);
    // Field names the checks put into their sentences: text(value, 'Reason', ...), integer(value, 'Quantity', ...).
    for (const m of text.matchAll(/\b(?:text|multiline|integer|reasonOf|reason|future)\([^;()]*?,\s*'([A-Z][^']*)'/g)) labels.add(m[1]);
  }
  return { found, labels };
}
// Values that stand in for each ${...} of a sentence with values in it.
function sample(template: string) {
  return template.replace(/\$\{([^}]*)\}/g, (_, expression: string) =>
    /label/.test(expression) ? 'Reason' : /\b(min|max)\b|MAX_PAGE|LIMITS/.test(expression) ? '5' : /kg\(/.test(expression) ? '12.5'
      : /currency/.test(expression) ? 'USD' : /stage/.test(expression) ? 'raw' : /status/.test(expression) ? 'pending' : /kind/.test(expression) ? 'supplier'
      : /table/.test(expression) ? 'Supplier' : /statuses/.test(expression) ? 'draft, submitted' : 'photos');
}
const isUrdu = (text: string | undefined) => !!text && /[\u0600-\u06ff]/.test(text);

test('every error sentence the server can send has Urdu (exact, or by a pattern for sentences with values)', () => {
  const { found } = serverSentences();
  assert.ok(found.size > 400, `read ${found.size} sentences: the reader still finds the server's errors`);
  const missing: string[] = [];
  for (const [sentence, file] of found) {
    const shown = sentence.includes('${') ? sample(sentence) : sentence;
    if (!isUrdu(serverUrduFor(shown, urdu))) missing.push(`${file}: ${sentence}`);
  }
  assert.deepEqual(missing, [], 'add these to src/shared/server-urdu.ts (serverUrdu, or a pattern in serverPatterns)');
});

test('every field name in a server check has Urdu, so "Reason must contain..." reads whole in Urdu', () => {
  const { labels } = serverSentences();
  const missing = [...labels].filter(label => !fieldUrdu[label] && !urdu[label]);
  assert.deepEqual(missing, []);
  assert.equal(serverUrduFor('Reason must contain 5–1000 characters.', urdu), 'وجہ میں 5 سے 1000 حروف ہوں۔');
  assert.equal(serverUrduFor('Only 12.5 kg remain on this order.', urdu), 'اس آرڈر پر صرف \u206812.5 kg\u2069 باقی ہے۔');
});

test('the app\'s own failure sentences and the portals\' plain sentences have Urdu too', () => {
  const session = readFileSync(new URL('src/shared/session.ts', root), 'utf8'), portal = readFileSync(new URL('src/portal-shell.tsx', root), 'utf8');
  const sentences = [...session.matchAll(/new InventoryError\([^'\n]*'([^']+)'/g)].map(m => m[1])
    .concat([...portal.matchAll(/\/, '([^']+)'\]/g)].map(m => m[1]), [...portal.matchAll(/new Error\('([^']+)'\)/g)].map(m => m[1]));
  assert.ok(sentences.length >= 10);
  for (const lists of ['src/DispatchScreens.tsx', 'src/SalesScreens.tsx'])
    for (const m of readFileSync(new URL(lists, root), 'utf8').matchAll(/caught\.message : '([^']+)'/g)) sentences.push(m[1]);
  assert.deepEqual(sentences.filter(sentence => !isUrdu(serverUrduFor(sentence, urdu))), []);
});

test('the list holds only sentences the server or the app still sends, each with Urdu', () => {
  const { found } = serverSentences();
  const app = ['src/shared/session.ts', 'src/DispatchScreens.tsx', 'src/SalesScreens.tsx', 'src/PortalCommon.tsx', 'src/BuyerPortal.tsx', 'src/SupplierPortal.tsx']
    .map(name => readFileSync(new URL(name, root), 'utf8')).join('\n');
  for (const [english, text] of Object.entries(serverUrdu)) {
    assert.ok(isUrdu(text), english);
    assert.ok(found.has(english) || app.includes(english), `no longer sent, remove it: ${english}`);
  }
});
