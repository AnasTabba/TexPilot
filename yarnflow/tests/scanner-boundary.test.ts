import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { preProcessFile } from 'typescript';

const src = resolve('src');
const scanner = join(src, 'scanner') + sep;
const shared = join(src, 'shared') + sep;
const artwork = resolve('artwork/scanner-outcomes') + sep;
const under = (path: string, directory: string) => path.startsWith(directory);

test('scanner and shared modules stay independent of the factory; factory uses the inspection entry', () => {
  for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    const source = join(src, file);
    for (const { fileName } of preProcessFile(readFileSync(source, 'utf8'), true, true).importedFiles) {
      if (!fileName.startsWith('.')) continue;
      const target = resolve(dirname(source), fileName);
      const message = `${file} imports ${fileName}`;
      if (under(source, scanner)) {
        assert.ok([scanner, shared, artwork].some(dir => under(target, dir)), message);
      } else if (under(source, shared)) {
        assert.ok(under(target, shared), message);
      } else if (under(target, scanner)) {
        // `?styles` is the same entry's CSS only (vite-screen-styles.ts), kept in place while its code loads later.
        assert.equal(target.replace(/\?styles$/, '').replace(/\.[jt]sx?$/, ''), join(src, 'scanner', 'inspection'), message);
      }
    }
  }
});
