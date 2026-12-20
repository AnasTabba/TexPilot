import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import screenStyles from "./vite-screen-styles";
import urduStart from "./vite-urdu-start";
// The chunk of code both apps share holds Vite's preload helper; Rollup would name it after whichever module it
// picks (it was "preload-helper"), so call it and its CSS "shared".
const isShared = (chunk: { moduleIds: readonly string[] }) => chunk.moduleIds.some(id => id.includes('vite/preload-helper'));
let sharedChunkName = '';
export default defineConfig(({ mode }) => {
  // Vite does not copy .env into process.env, so read it the way Vite itself does.
  const env = loadEnv(mode, process.cwd(), "");
  return { plugins: [screenStyles(), react(), urduStart(), {
    name: 'shared-chunk-name', enforce: 'pre',
    renderChunk(_code, chunk) { if (isShared(chunk)) sharedChunkName = chunk.name; return null; },
  }, {
    name: 'scanner-entry',
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        if (/^\/scan\/?(?:\?|$)/.test(request.url || '')) request.url = request.url!.replace(/^\/scan\/?/, '/scan.html');
        next();
      });
    },
  }], build: { rollupOptions: { input: { factory: 'index.html', scanner: 'scan.html' }, output: {
    // React changes only when the package is upgraded, so it gets a file of its own: after an app update a phone
    // downloads the changed app code again, not React. Rollup splits the rest: code both apps use goes in one shared
    // file, and screens loaded with import() get files of their own.
    manualChunks: (id: string) => /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id) ? 'react' : undefined,
    chunkFileNames: chunk => isShared(chunk) ? 'assets/shared-[hash].js' : 'assets/[name]-[hash].js',
    assetFileNames: asset => sharedChunkName && (asset.names?.[0] ?? asset.name) === `${sharedChunkName}.css` ? 'assets/shared-[hash][extname]' : 'assets/[name]-[hash][extname]',
  } } }, server: { proxy: {
    // TexPilot's scanner API first (it alone uses /api/v1), so the app reaches the model at its
    // own address and needs no cross-origin call; everything else under /api is the inventory API.
    '/api/v1': env.TEXPILOT_API_URL || 'http://127.0.0.1:8000',
    // Keep the browser's Host: the inventory API only saves when Origin matches its own URL,
    // and the string shorthand would rewrite Host to 127.0.0.1:8788 (every save -> 403).
    '/api': { target: 'http://127.0.0.1:8788', changeOrigin: false },
  } } };
});
