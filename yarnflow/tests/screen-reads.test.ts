// The reads a screen starts beside its code (src/screen-reads.ts) must be the ones its own code asks for, with the
// same conditions: a wrong path would be a wasted download on a slow link, a read for the wrong role a refused one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { screenReads } from '../src/screen-reads.ts';
import type { Member } from '../src/inventory-client.ts';

const member = (role: Member['role'], permissions: Member['permissions'] = []): Member => ({ user_id: 'u1', name: 'A', role, admin: role === 'admin', permissions });
const source = (file: string) => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');

test('every early read is a path the screen itself asks for', () => {
  const screens = { admin: ['AdminScreens.tsx'], inspections: ['Inspections.tsx'], review: ['Review.tsx'] } as const;
  for (const [screen, files] of Object.entries(screens)) {
    const code = files.map(source).join('\n');
    for (const path of screenReads(screen as keyof typeof screens, member('admin'), '#/approvals')) {
      assert.ok(code.includes(`'${path}'`), `${screen}: ${files.join(', ')} asks for '${path}'`);
    }
  }
});

test('nobody signed in starts nothing; the admin screens read only for an admin, Approvals only on Approvals', () => {
  for (const screen of ['admin', 'inspections', 'review'] as const) assert.deepEqual(screenReads(screen, null, '#/approvals'), []);
  assert.deepEqual(screenReads('admin', member('sales_manager'), '#/approvals'), []);
  assert.deepEqual(screenReads('admin', member('admin'), '#/claims'), ['/erp/admin/settings']);
  assert.deepEqual(screenReads('admin', member('admin'), '#/approvals/abc'), ['/erp/admin/settings', '/erp/approvals', '/erp/admin/users', '/erp/admin/users?removed=1']);
});
