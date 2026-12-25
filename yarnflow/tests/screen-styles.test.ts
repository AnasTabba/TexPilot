import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { staticImports } from '../vite-screen-styles.ts';

test('the styles-only twin follows the imports that run, in source order', () => {
  const source = [
    "import { useState } from 'react';",
    "import type { Member } from './inventory-client';",
    "import { type Arrival, type Notice } from './InspectArrival';",
    "import Chat, { type Props } from './Chat';",
    "import {",
    "  Camera,",
    "  Ruler,",
    "} from 'lucide-react';",
    "// import './not-this.css';",
    "/* import './nor-this.css'; */",
    "import './chat.css';",
    "export { SALES_SECTIONS } from './screen-sections';",
    "export type { Role } from './roles';",
    "export default function Screen() { return null; }",
    "const later = () => import('./Later');",
  ].join('\n');
  assert.deepEqual(staticImports(source), ['react', './Chat', 'lucide-react', './chat.css', './screen-sections']);
});

// A screen loaded with lazyScreen(() => import('./X')) brings its CSS after the override layers unless the same
// file imports './X?styles' where `import X from './X'` used to stand (see vite-screen-styles.ts).
test('every lazily loaded screen keeps its CSS in the first download', () => {
  for (const file of ['src/LiveApp.tsx', 'src/main.tsx', 'src/scanner/ScannerApp.tsx', 'src/Notifications.tsx', 'src/AdminScreens.tsx']) {
    const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    // `lazyScreen(() => import('./X'))`, or a loader that starts the screen's first read: `lazyScreen(() => { …; return import('./X'); })`.
    const lazy = [...source.matchAll(/lazyScreen\(\(\) => (?:\{[^}]*?return )?import\(['"]([^'"]+)['"]\)/g)].map(match => match[1]);
    assert.ok(lazy.length > 0, file);
    const styles = staticImports(source).filter(specifier => specifier.endsWith('?styles')).map(specifier => specifier.slice(0, -'?styles'.length));
    assert.deepEqual([...lazy].sort(), [...styles].sort(), file);
  }
});
