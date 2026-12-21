/** Loopback-only development server: the same API and PIN sign-in as Cloudflare, on SQLite. */
import { Readable } from 'node:stream';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import { inventoryApi } from '../server/inventory.mjs';
// The published Worker's own entry: /api/v1/* goes to the scanner exactly as it does in production.
import worker from '../server/cloudflare.mjs';
import { sqliteBinding } from '../server/sqlite.mjs';
import { SEED_ADMINS, hashPin, seedRows, userRow } from '../server/auth.mjs';
import { notifyRole } from '../server/notify.mjs';
import { seedDemoStock } from './demo-stock.mjs';

if (process.env.YARNFLOW_LOCAL_DEV !== '1') throw new Error('Local preview requires YARNFLOW_LOCAL_DEV=1. Hosted production runs on Cloudflare D1.');
const root = resolve(import.meta.dirname, '..');
const dbPath = process.env.YARNFLOW_SQLITE_PATH || resolve(root, '.local/inventory.sqlite');
if (dbPath !== ':memory:') mkdirSync(resolve(dbPath, '..'), { recursive: true });
// A new database gets the shared workspace and the three admins (PIN: YARNFLOW_SEED_PIN), and no stock.
// Test mode (in-memory only) adds the test fixture stock, and POST /__test/reset starts it over.
// POST /__test/reset?fresh=1 starts over as a brand-new factory: only what the seed script gives a real one
// (the workspace and its three admins), with no other people and no stock, to test day one.
async function open({ fresh = false } = {}) {
  const database = new DatabaseSync(dbPath);
  database.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  database.exec('CREATE TABLE IF NOT EXISTS local_migrations(name TEXT PRIMARY KEY)');
  for (const file of readdirSync(resolve(root, 'drizzle')).filter(name => name.endsWith('.sql')).sort()) {
    const name = file.slice(0, -4);
    if (database.prepare('SELECT name FROM local_migrations WHERE name=?').get(name)) continue;
    database.exec('BEGIN IMMEDIATE');
    try { database.exec(readFileSync(resolve(root, 'drizzle', file), 'utf8')); database.prepare('INSERT INTO local_migrations VALUES(?)').run(name); database.exec('COMMIT'); }
    catch (error) { database.exec('ROLLBACK'); throw error; }
  }
  const DB = sqliteBinding(database);
  if (!database.prepare('SELECT id FROM workspaces LIMIT 1').get()) {
    const pin = process.env.YARNFLOW_SEED_PIN;
    if (!pin) throw new Error('New local database: set YARNFLOW_SEED_PIN (4 digits) for the admins Anas, Fahad and Zuhair.');
    for (const { sql, args } of await seedRows(pin)) database.prepare(sql).run(...args);
    // As in production, the shared starting PIN is temporary: each admin chooses their own at first
    // sign-in. YARNFLOW_KEEP_SEED_PIN=1 keeps it (end-to-end tests and screenshot scripts sign in with it).
    // The demo stock below is entered first, while the PIN still opens the workspace.
    const temporary = async () => {
      if (process.env.YARNFLOW_KEEP_SEED_PIN === '1') return;
      for (const name of SEED_ADMINS) { const { salt, hash } = await hashPin(pin, { temporary: true }); database.prepare('UPDATE users SET pin_salt=?,pin_hash=? WHERE name=?').run(salt, hash, name); }
    };
    if (fresh || process.env.YARNFLOW_TEST_MODE !== '1' || dbPath !== ':memory:') { await temporary(); return { database, DB }; }
    // Test mode also has one person for each other role.
    const workspaceId = database.prepare('SELECT id FROM workspaces').get().id;
    for (const [name, role] of [['Pervaiz', 'purchase_manager'], ['Qasim', 'quality_inspector'], ['Saima', 'supervisor'], ['Sana', 'sales_manager'], ['Danish', 'dispatch']]) {
      const { sql, args } = await userRow({ workspaceId, name, pin, role, createdBy: 'system:seed' }); database.prepare(sql).run(...args);
    }
    const call = (path, body, cookie) => inventoryApi(new Request('http://local/api' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://local', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) }), { DB });
    const cookie = (await call('/auth/login', { name: 'Anas', pin })).headers.get('Set-Cookie').split(';')[0];
    await seedDemoStock({ sql: database, post: async (path, body) => { const response = await call(path, body, cookie); if (!response.ok) throw new Error(`Demo stock ${path}: ${response.status}`); return response.json(); } });
    database.exec('DELETE FROM sessions');
    await temporary();
  }
  return { database, DB };
}
let { database, DB } = await open();
const bucketRoot = resolve(root, '.local/photos');
function objectPath(key) { const path = resolve(bucketRoot, key); if (!path.startsWith(bucketRoot + '/')) throw new Error('Invalid object key'); return path; }
const bucket = {
  async put(key, value) { const path = objectPath(key); mkdirSync(resolve(path, '..'), { recursive: true }); writeFileSync(path, value); },
  async get(key) { const path = objectPath(key); return existsSync(path) ? { body: readFileSync(path) } : null; },
  async delete(key) { rmSync(objectPath(key), { force: true }); },
};
const env = { QC_SERVICE_KEY: process.env.QC_SERVICE_KEY, QC_SERVICE_KID: process.env.QC_SERVICE_KID, QC_AUTOMATION_GATES: process.env.QC_AUTOMATION_GATES, TEXPILOT_API_TOKEN: process.env.TEXPILOT_API_TOKEN, SUPPLIER_PORTAL_TOKEN: process.env.SUPPLIER_PORTAL_TOKEN, BUYER_PORTAL_TOKEN: process.env.BUYER_PORTAL_TOKEN, DB, BUCKET: bucket, TEXPILOT_API_URL: process.env.TEXPILOT_API_URL, INVENTREE_URL: process.env.INVENTREE_URL, INVENTREE_TOKEN: process.env.INVENTREE_TOKEN, DATALOOPLABS_API_KEY: process.env.DATALOOPLABS_API_KEY, DATALOOPLABS_CONTRACT: process.env.DATALOOPLABS_CONTRACT };
const port = Number(process.env.PORT || 8788);
const server = createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url || '/', `http://${incoming.headers.host || `127.0.0.1:${port}`}`);
    if (url.pathname === '/__test/reset' && incoming.method === 'POST' && process.env.YARNFLOW_TEST_MODE === '1' && dbPath === ':memory:') {
      // Open the new database before closing the old one, so a request during the swap never meets a closed handle.
      const previous = database; ({ database, DB } = await open({ fresh: url.searchParams.get('fresh') === '1' })); env.DB = DB; previous.close();
      outgoing.writeHead(204); outgoing.end(); return;
    }
    // Tests raise a notification the way a later intake route will: for every active person of a role.
    if (url.pathname === '/__test/notify' && incoming.method === 'POST' && process.env.YARNFLOW_TEST_MODE === '1' && dbPath === ':memory:') {
      let text = ''; for await (const chunk of incoming) text += chunk;
      const { role, event, objectType, objectId, label } = JSON.parse(text);
      await notifyRole(DB, database.prepare('SELECT id FROM workspaces').get().id, role, event, objectType, objectId, label).run();
      outgoing.writeHead(204); outgoing.end(); return;
    }
    if (url.pathname.startsWith('/api/')) {
      const headers = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(',') : value);
      let body;
      if (url.pathname === '/api/qc/v2' || url.pathname.startsWith('/api/qc/v2/')) {
        const stream = incoming.method === 'GET' || incoming.method === 'HEAD' ? null : Readable.toWeb(incoming);
        const response = await inventoryApi(new Request(url, { method: incoming.method, headers, ...(stream ? { body: stream, duplex: 'half' } : {}) }), env);
        outgoing.writeHead(response.status, Object.fromEntries(response.headers)); outgoing.end(Buffer.from(await response.arrayBuffer())); return;
      }
      if (incoming.method !== 'GET' && incoming.method !== 'HEAD') {
        const chunks = []; let size = 0;
        const limit = url.pathname.startsWith('/api/v1/') ? 61 * 1024 * 1024 : ['/api/photos', '/api/erp/qc/photos'].includes(url.pathname) ? 11 * 1024 * 1024 : 65536;
        for await (const chunk of incoming) { size += chunk.length; if (size > limit) { outgoing.writeHead(413, { 'Content-Type': 'application/json' }); outgoing.end(JSON.stringify({ error: 'Request too large' })); return; } chunks.push(chunk); }
        body = Buffer.concat(chunks);
      }
      const response = await worker.fetch(new Request(url, { method: incoming.method, headers, ...(body ? { body } : {}) }), env);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers)); outgoing.end(Buffer.from(await response.arrayBuffer())); return;
    }
    const dist = resolve(root, 'dist');
    const pathname = /^\/scan\/?$/.test(url.pathname) ? '/scan.html' : url.pathname;
    const target = resolve(dist, '.' + decodeURIComponent(pathname));
    const file = target.startsWith(dist + '/') && existsSync(target) && extname(target) ? target : resolve(dist, 'index.html');
    if (!existsSync(file)) { outgoing.writeHead(503, { 'Content-Type': 'text/plain' }); outgoing.end('Run npm run build first, or use the Vite dev server on port 5174.'); return; }
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
    // The same security headers Cloudflare adds from dist/_headers, so the CSP is tried locally too.
    const rules = existsSync(resolve(dist, '_headers')) ? readFileSync(resolve(dist, '_headers'), 'utf8').split('\n').filter(line => /^\s+[\w-]+:/.test(line)).map(line => line.trim().split(/:\s*(.*)/s).slice(0, 2)) : [];
    outgoing.writeHead(200, { ...Object.fromEntries(rules.filter(([name]) => name !== 'Strict-Transport-Security')), 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); outgoing.end(readFileSync(file));
  } catch (error) { console.error('Local preview request failed:', error.message); outgoing.writeHead(500); outgoing.end('Local preview error'); }
});
server.listen(port, '127.0.0.1', () => console.log(`Yarnflow LOCAL DEVELOPMENT: http://127.0.0.1:${port} (PIN sign-in, SQLite; not a production server)`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => { database.close(); process.exit(0); }));
