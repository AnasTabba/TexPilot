// `import './Chat?styles'` imports only the CSS that `import './Chat'` would bring in (its own CSS files and,
// in import order, those of every local module it imports), and none of its code.
//
// Why: screens loaded later with import() would otherwise bring their CSS later too, appended after the app's
// override layers (warm-home.css, warm-pages.css, polish.css). Same-specificity rules would then flip: the screen's
// older rule would beat the override that is meant to win. Putting `import './X?styles'` exactly where
// `import X from './X'` used to stand keeps every CSS file in the first download, in the same order as before,
// while the screen's JavaScript waits until the screen opens.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Plugin } from 'vite';

const PREFIX = '\0styles:';
const SCRIPT = ['.tsx', '.ts', '/index.tsx', '/index.ts'];

function scriptFile(base: string): string | null {
  if (/\.(tsx?|jsx?|mjs)$/.test(base) && existsSync(base)) return base;
  for (const suffix of SCRIPT) if (existsSync(base + suffix)) return base + suffix;
  return null;
}

/** Static imports and re-exports, in source order, that run at load time (type-only ones are erased). */
export function staticImports(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const found: string[] = [];
  for (const match of code.matchAll(/(?:^|[\n;])\s*(import|export)\s+(type\s+)?([^'";]*?\sfrom\s+)?['"]([^'"\n]+)['"]/g)) {
    const [, keyword, typeOnly, clause = '', specifier] = match;
    if (typeOnly) continue;
    if (keyword === 'export' && !clause) continue;
    // `import { type A, type B } from` is erased too.
    const bound = clause.replace(/\sfrom\s+$/, '').trim();
    if (/^\{[^}]*\}$/.test(bound) && bound.slice(1, -1).split(',').map(name => name.trim()).filter(Boolean).every(name => name.startsWith('type '))) continue;
    found.push(specifier);
  }
  return found;
}

export default function screenStyles(): Plugin {
  return {
    name: 'screen-styles',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!source.endsWith('?styles') || !importer) return null;
      const from = importer.startsWith(PREFIX) ? importer.slice(PREFIX.length) : importer;
      const file = scriptFile(resolve(dirname(from), source.slice(0, -'?styles'.length)));
      if (!file) throw new Error(`screen-styles: cannot find ${source} from ${from}`);
      return PREFIX + file;
    },
    load(id) {
      if (!id.startsWith(PREFIX)) return null;
      const file = id.slice(PREFIX.length);
      this.addWatchFile(file); // a new CSS import in the screen updates this list in dev too
      const lines: string[] = [];
      for (const specifier of staticImports(readFileSync(file, 'utf8'))) {
        if (!specifier.startsWith('.')) continue; // packages bring no CSS into the screens
        // A lazily loaded module inside a screen keeps its CSS where its import stood the same way: follow its twin.
        if (specifier.endsWith('?styles')) { lines.push(`import ${JSON.stringify(specifier)};`); continue; }
        const target = resolve(dirname(file), specifier);
        if (/\.css$/.test(specifier)) lines.push(`import ${JSON.stringify(target)};`);
        else if (scriptFile(target)) lines.push(`import ${JSON.stringify(specifier + '?styles')};`);
      }
      // Import cycles are fine: Rollup runs each module once, in the same order as the real modules.
      return lines.join('\n') + '\nexport {};\n';
    },
  };
}
