import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';

// A phone left in Urdu waits for the Urdu dictionary before it draws (src/shared/i18n.tsx). The dictionary loads with
// import(), which the app's code can only start once all of its own first-load files are here and running, so on a
// first visit the dictionary used to come after them, one round trip and 29 KB later.
//
// This puts the dictionary's files in the pages (index.html, scan.html) as <meta name="yf-urdu"> and adds a tiny
// classic script, run as soon as it arrives (async, so it never holds up an English phone), that reads 'yf-language'
// and, for Urdu only, starts those files as modulepreloads beside the app's own. An English phone downloads nothing
// more than this script (about 0.3 KB). The pages carry no inline script because the CSP (public/_headers) allows
// none. scripts/prepare-offline.mjs reads the same <meta> paths, so the service worker saves the dictionary first.
const DICTIONARY = /[\\/]src[\\/]shared[\\/]urdu-dictionary\.ts$/;
const START = `// Opened in Urdu: start the Urdu dictionary now, beside the app's own files (vite-urdu-start.ts).
try{if(localStorage.getItem('yf-language')==='ur'){var d=document.documentElement;d.lang='ur';d.dir='rtl';document.querySelectorAll('meta[name="yf-urdu"]').forEach(function(m){var l=document.createElement('link');l.rel='modulepreload';l.crossOrigin='';l.href=m.content;document.head.appendChild(l)})}}catch(e){}
`;

export default function urduStart(): Plugin {
  return {
    name: 'urdu-start', apply: 'build', enforce: 'post',
    generateBundle: { order: 'post', handler(_options, bundle) {
      const chunks = Object.values(bundle).flatMap(file => file.type === 'chunk' ? [file] : []);
      const dictionary = chunks.find(chunk => DICTIONARY.test(chunk.facadeModuleId || ''));
      const pages = Object.values(bundle).flatMap(file => file.type === 'asset' && file.fileName.endsWith('.html') ? [file] : []);
      if (!pages.length) return;
      if (!dictionary) return this.error('urdu-start: no chunk for src/shared/urdu-dictionary.ts (is it still loaded with import()?)');
      // The dictionary and every file it imports.
      const files: string[] = [];
      const visit = (name: string) => {
        const chunk = bundle[name];
        if (files.includes(name) || chunk?.type !== 'chunk') return;
        files.push(name); chunk.imports.forEach(visit);
      };
      visit(dictionary.fileName);
      const script = `assets/urdu-start-${createHash('sha256').update(START).digest('base64url').slice(0, 8)}.js`;
      this.emitFile({ type: 'asset', fileName: script, source: START });
      for (const page of pages) {
        const html = String(page.source);
        // Files the page already loads at once (the scanner's copy) need no second mention.
        const metas = files.filter(file => !html.includes(`"/${file}"`)).map(file => `<meta name="yf-urdu" content="/${file}">`).join('\n  ');
        const added = `${metas}\n  <script async src="/${script}"></script>`;
        if (!/<meta charset[^>]*>/i.test(html)) return this.error(`urdu-start: ${page.fileName} has no <meta charset>`);
        page.source = html.replace(/<meta charset[^>]*>/i, match => `${match}\n  ${added}`);
      }
    } },
  };
}
