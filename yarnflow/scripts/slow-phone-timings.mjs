// How the app feels on a cheap phone on weak factory Wi-Fi: times and bytes for the first screens.
//
//   npx vite build && node scripts/prepare-offline.mjs && node scripts/build-worker.mjs
//   CHROMIUM=/path/to/chromium node scripts/slow-phone-timings.mjs [runs]
//
// The app is served as e2e serves it (scripts/dev-server.mjs on an in-memory test database, Anas / PIN 2468), with
// the files coming from the production Worker bundle (dist/server/index.js), as in e2e/lazy-screens.spec.ts. A small
// front server in this script gzips text the way Cloudflare does and shapes ALL traffic, the service worker's
// included, to one shared ~1.6 Mbps link with 150 ms added before each answer ("Slow 4G"). Chromium runs at
// 390 x 844 with a 4x CPU slowdown (CDP Emulation.setCPUThrottlingRate). Each run starts with an empty browser
// (no cache, no service worker), so every number is a first visit; the median of the runs is printed.
//
// SHOW_REQUESTS=1 also prints every request (ms since the run's first, who asked, bytes sent, path).
// "Usable" means the screen's own content is drawn and no loading placeholder is left on the page. "First paint" is the
// browser's first contentful paint (the first text or picture on screen; before it the page is blank).
// An Urdu phone (localStorage 'yf-language' = 'ur') is measured too: its sign-in screen must come up in Urdu.
// Since 26 Dec also: the admin's Analytics; for each role (Anas, Pervaiz, Qasim, Saima, Sana; Danish above) PIN -> its
// Home and Home -> the screen it works in most; the buyer portal's sign-in and orders; and warm visits (the next day:
// the service worker has saved the app) for reload -> Home, Stock, Approvals and /scan. A staff page counts as open
// when #live-main carries its data-page, nothing on it is loading and it holds more than its heading.
import { spawn } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const API_PORT = Number(process.env.YARNFLOW_TEST_PORT || 4771);
const FRONT_PORT = API_PORT + 1;
const DOWN_BYTES_PER_SECOND = 1.6e6 / 8;
const LATENCY_MS = 150;
const CPU_SLOWDOWN = 4;
const RUNS = Number(process.argv[2] || 3);
const front = `http://127.0.0.1:${FRONT_PORT}`;

const api = spawn('node', ['scripts/dev-server.mjs'], {
  env: { ...process.env, YARNFLOW_LOCAL_DEV: '1', YARNFLOW_TEST_MODE: '1', YARNFLOW_SEED_PIN: '2468', YARNFLOW_KEEP_SEED_PIN: '1', YARNFLOW_SQLITE_PATH: ':memory:', SUPPLIER_PORTAL_TOKEN: 'e2e-supplier-portal-token-000000000000', BUYER_PORTAL_TOKEN: 'e2e-buyer-portal-token-00000000000000000', PORT: String(API_PORT) },
  stdio: ['ignore', 'ignore', 'inherit'],
});
const production = (await import('../dist/server/index.js')).default;

// One shared link: each 8 KB slice waits for the link to be free, so parallel downloads share the bandwidth.
let linkFreeAt = 0;
const slot = (bytes) => { const start = Math.max(Date.now(), linkFreeAt); linkFreeAt = start + bytes / DOWN_BYTES_PER_SECOND * 1000; return linkFreeAt - Date.now(); };
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
let log = [];

async function send(outgoing, status, headers, body, acceptsGzip, kind, path) {
  const type = String(headers['content-type'] || '');
  if (acceptsGzip && body.length > 512 && /javascript|css|html|json|svg|text|manifest/.test(type) && !headers['content-encoding']) {
    body = gzipSync(body); headers['content-encoding'] = 'gzip'; headers['vary'] = 'Accept-Encoding';
  }
  delete headers['transfer-encoding']; headers['content-length'] = String(body.length);
  log.push({ path, bytes: body.length, kind, type, at: Date.now() });
  await sleep(LATENCY_MS);
  outgoing.writeHead(status, headers);
  for (let at = 0; at < body.length; at += 8192) { const piece = body.subarray(at, at + 8192); await sleep(slot(piece.length)); outgoing.write(piece); }
  outgoing.end();
}

const server = createServer(async (incoming, outgoing) => {
  const chunks = []; for await (const chunk of incoming) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const url = new URL(incoming.url, front);
  const gzip = /gzip/.test(String(incoming.headers['accept-encoding'] || ''));
  // The service worker's install fetches revalidate (Cache-Control: max-age=0); a first visit's own requests do not,
  // and the app's API calls send no-cache instead. The worker script itself is counted with the page.
  const kind = incoming.headers['cache-control'] === 'max-age=0' && !incoming.headers['service-worker'] && !url.pathname.startsWith('/api/') ? 'worker' : 'page';
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/__test/')) {
    const answer = await new Promise((resolve, reject) => {
      const proxied = httpRequest({ host: '127.0.0.1', port: API_PORT, path: incoming.url, method: incoming.method, headers: incoming.headers }, resolve);
      proxied.on('error', reject); proxied.end(body);
    });
    const parts = []; for await (const chunk of answer) parts.push(chunk);
    await send(outgoing, answer.statusCode, { ...answer.headers }, Buffer.concat(parts), gzip, kind, url.pathname);
    return;
  }
  const response = await production.fetch(new Request(url, { method: incoming.method, headers: incoming.headers }), {});
  await send(outgoing, response.status, Object.fromEntries(response.headers), Buffer.from(await response.arrayBuffer()), gzip, kind, url.pathname);
});
await new Promise(resolve => server.listen(FRONT_PORT, '127.0.0.1', resolve));
for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${API_PORT}/api/health`)).status) break; } catch { await sleep(200); } }

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--no-sandbox'] });
const busy = '[aria-busy="true"], .ui-skeleton-cards, .ak-skeleton, .home-figure-skeleton, .is-loading, .live-loading';

async function phone() {
  const context = await browser.newContext({ baseURL: front, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'allow', bypassCSP: true });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
  return { context, page };
}
/** Milliseconds from `start` until `ready` is true in the page and no loading placeholder is left. */
async function until(page, start, ready, arg) {
  await page.waitForFunction(([source, busySelector, value]) => !document.querySelector(busySelector) && new Function('arg', `return (${source})(arg)`)(value), [ready.toString(), busy, arg], { polling: 50, timeout: 120000 }).catch(async error => {
    console.error('Still waiting at', page.url(), 'busy:', await page.evaluate(selector => [...document.querySelectorAll(selector)].map(e => e.outerHTML.slice(0, 160)), busy), (await page.evaluate(() => document.body.innerText)).slice(0, 400));
    throw error;
  });
  return Date.now() - start;
}
function traffic(fromIndex) {
  const entries = log.slice(fromIndex), page = entries.filter(e => e.kind === 'page');
  const sum = (list, test = () => true) => list.filter(test).reduce((total, e) => total + e.bytes, 0);
  return { requests: page.length, kb: sum(page) / 1024, js: sum(page, e => /javascript/.test(e.type)) / 1024, css: sum(page, e => /css/.test(e.type)) / 1024, worker: entries.length - page.length, workerKb: sum(entries, e => e.kind === 'worker') / 1024 };
}
const heading = (needle) => [...document.querySelectorAll('h1, h2')].some(h => h.textContent.trim() === needle);

async function seedDispatches() {
  const request = await (await import('@playwright/test')).request.newContext({ baseURL: `http://127.0.0.1:${API_PORT}`, extraHTTPHeaders: { Origin: `http://127.0.0.1:${API_PORT}` } });
  await request.post('/__test/reset');
  const login = (name) => request.post('/api/auth/login', { data: { name, pin: '2468' } });
  await login('Sana');
  await request.post('/api/buyer/register', { data: { id: crypto.randomUUID(), company: 'Alpha Knits', contactName: 'Ali Raza', email: 'alpha@example.com', phone: '+923001234567', city: 'Lahore', password: 'Str0ng-pass-1234' } });
  const buyer = (await (await request.get('/api/erp/sales/buyers/summary')).json()).buyers[0];
  await request.post('/api/erp/sales/buyers/review', { data: { id: buyer.id, status: 'active', version: buyer.version } });
  const lot = (await (await request.get('/api/workspace')).json()).lots.find(l => l.batch === 'LOT-1024');
  const order = async () => (await (await request.post('/api/erp/sales/invoices/generate', { data: { id: crypto.randomUUID(), buyerId: buyer.id, productId: lot.product_id, quantity: 50, unit: 'kg', rateMinor: 120000, currency: 'PKR', paymentTerms: 'Net 30 days', creditDays: 30 } })).json()).order.id;
  const orders = [await order(), await order()];
  await login('Danish');
  for (const [orderId, kg] of [[orders[0], 40], [orders[1], 12.5]]) await request.post('/api/erp/dispatch', { data: { id: crypto.randomUUID(), orderId, lotId: lot.id, quantityMilli: kg * 1000, grams: kg * 1000 } });
  await request.dispose();
}

/** Milliseconds from `start` to the page's first contentful paint. */
const firstPaint = (page, start) => page.evaluate(() => { const paint = performance.getEntriesByName('first-contentful-paint')[0]; return paint ? performance.timeOrigin + paint.startTime : NaN; }).then(at => at - start);
// A staff page has opened when its main area names it, nothing on it is loading, and it holds more than its heading.
const pageShown = (section) => { const main = document.querySelector(`#live-main[data-page="${section}"]`); return !!main && main.innerText.trim().length > 30; };
const DAY_SCREENS = [['Anas', 'approvals'], ['Pervaiz', 'procurement'], ['Qasim', 'lots'], ['Saima', 'reviews'], ['Sana', 'buyer-rfqs']];
const peopleShown = (person) => [...document.querySelectorAll('ul.tp-people button')].some(b => b.textContent.includes(person));

async function signIn(page, name, path = '/', signedIn = heading, signedInArg = 'Home') {
  const start = Date.now(); const mark = log.length;
  await page.goto(path, { waitUntil: 'commit' });
  const signInMs = await until(page, start, peopleShown, name);
  const paintMs = await firstPaint(page, start);
  const signInTraffic = traffic(mark);
  await page.locator('ul.tp-people button').filter({ hasText: name }).first().click();
  const pinStart = Date.now(); const pinMark = log.length;
  await page.getByLabel('4-digit PIN', { exact: true }).fill('2468');
  const homeMs = await until(page, pinStart, signedIn, signedInArg);
  return { paintMs, signInMs, signInTraffic, homeMs, homeTraffic: traffic(pinMark) };
}

async function run() {
  log = []; linkFreeAt = 0;
  await seedDispatches();
  const out = {};
  { // Anas (admin): sign-in screen, PIN -> Home, Home -> Stock -> a batch.
    const { context, page } = await phone();
    Object.assign(out, await signIn(page, 'Anas'));
    let start = Date.now(), mark = log.length;
    await page.evaluate(() => { location.hash = '#/inventory'; });
    out.stockMs = await until(page, start, () => [...document.querySelectorAll('button')].some(b => /LOT-1024/.test(b.getAttribute('aria-label') || b.textContent)));
    out.stockTraffic = traffic(mark);
    start = Date.now(); mark = log.length;
    await page.getByRole('button', { name: /Batch LOT-1024/ }).first().click();
    out.batchMs = await until(page, start, heading, 'Batch details');
    out.batchTraffic = traffic(mark);
    await context.close();
  }
  { // Danish (dispatch): Home -> Dispatches list.
    const { context, page } = await phone();
    await signIn(page, 'Danish');
    const start = Date.now(), mark = log.length;
    await page.evaluate(() => { location.hash = '#/dispatches'; });
    out.dispatchMs = await until(page, start, () => (document.querySelector('[aria-label="Dispatches"]')?.querySelectorAll('button').length ?? 0) >= 2);
    out.dispatchTraffic = traffic(mark);
    await context.close();
  }
  { // The admin's Analytics, opened from Home (a lazy screen with its own reads).
    const { context, page } = await phone();
    await signIn(page, 'Anas');
    const start = Date.now(), mark = log.length;
    await page.evaluate(() => { location.hash = '#/analytics'; });
    out.analyticsMs = await until(page, start, pageShown, 'analytics');
    out.analyticsTraffic = traffic(mark);
    await context.close();
  }
  // Each role's own day: PIN -> its Home, then Home -> the screen that role works in most.
  for (const [name, section] of DAY_SCREENS) {
    const { context, page } = await phone();
    const signed = await signIn(page, name);
    out[`home:${name}`] = signed.homeMs; out[`homeTraffic:${name}`] = signed.homeTraffic;
    const start = Date.now(), mark = log.length;
    await page.evaluate(hash => { location.hash = hash; }, '#/' + section);
    out[`day:${name}`] = await until(page, start, pageShown, section);
    out[`dayTraffic:${name}`] = traffic(mark);
    await context.close();
  }
  { // The buyer portal (#/buyer), first visit: its sign-in form, then email and password -> the buyer's orders.
    const { context, page } = await phone();
    let start = Date.now(), mark = log.length;
    await page.goto('/#/buyer', { waitUntil: 'commit' });
    out.buyerMs = await until(page, start, () => !!document.querySelector('input[type="password"]'));
    out.buyerTraffic = traffic(mark);
    await page.getByLabel('Email', { exact: true }).fill('alpha@example.com');
    await page.getByLabel('Password', { exact: true }).fill('Str0ng-pass-1234');
    start = Date.now(); mark = log.length;
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    out.buyerHomeMs = await until(page, start, () => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Sign out') && !document.querySelector('input[type="password"]'));
    out.buyerHomeTraffic = traffic(mark);
    await context.close();
  }
  { // Warm: the same phone the next day. The service worker has saved the app; Home -> reload -> Home, then Stock and /scan.
    const { context, page } = await phone();
    await signIn(page, 'Anas');
    await page.evaluate(async () => { const registration = await navigator.serviceWorker.ready; return !!registration.active; });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 60000 }).catch(() => page.reload({ waitUntil: 'commit' }));
    await sleep(Math.max(0, linkFreeAt - Date.now()) + 500); // let the worker finish saving the rest of the app
    let start = Date.now(), mark = log.length;
    await page.reload({ waitUntil: 'commit' });
    out.warmHomeMs = await until(page, start, heading, 'Home');
    out.warmHomeTraffic = traffic(mark);
    start = Date.now(); mark = log.length;
    await page.evaluate(() => { location.hash = '#/inventory'; });
    out.warmStockMs = await until(page, start, () => [...document.querySelectorAll('button')].some(b => /LOT-1024/.test(b.getAttribute('aria-label') || b.textContent)));
    out.warmStockTraffic = traffic(mark);
    start = Date.now(); mark = log.length;
    await page.evaluate(() => { location.hash = '#/approvals'; });
    out.warmDayMs = await until(page, start, pageShown, 'approvals');
    out.warmDayTraffic = traffic(mark);
    start = Date.now(); mark = log.length;
    await page.goto('/scan', { waitUntil: 'commit' });
    out.warmScanMs = await until(page, start, () => [...document.querySelectorAll('button')].some(b => /Yarn count/.test(b.textContent)));
    out.warmScanTraffic = traffic(mark);
    await context.close();
  }
  { // /scan, first visit: its sign-in screen, then PIN -> the scanner's start screen.
    const { context, page } = await phone();
    const scan = await signIn(page, 'Anas', '/scan', () => [...document.querySelectorAll('button')].some(b => /Yarn count/.test(b.textContent)));
    out.scanMs = scan.signInMs; out.scanTraffic = scan.signInTraffic; out.scanHomeMs = scan.homeMs; out.scanHomeTraffic = scan.homeTraffic;
    await context.close();
  }
  { // A phone left in Urdu, first visit: first paint, and the sign-in screen drawn in Urdu (right to left).
    const { context, page } = await phone();
    await context.addInitScript(() => localStorage.setItem('yf-language', 'ur'));
    const start = Date.now(), mark = log.length;
    await page.goto('/', { waitUntil: 'commit' });
    out.urduSignInMs = await until(page, start, (person) => document.documentElement.dir === 'rtl' && /[\u0600-\u06FF]/.test(document.body.innerText) && [...document.querySelectorAll('ul.tp-people button')].some(b => b.textContent.includes(person)), 'Anas');
    out.urduPaintMs = await firstPaint(page, start);
    out.urduTraffic = traffic(mark);
    await context.close();
  }
  return out;
}

const results = [];
try { for (let i = 0; i < RUNS; i++) { results.push(await run()); if (process.env.SHOW_REQUESTS) for (const e of log) console.error(String(e.at - log[0].at).padStart(6), e.kind.padEnd(6), String(e.bytes).padStart(7), e.path); process.stderr.write(`run ${i + 1}/${RUNS} done\n`); } }
finally { await browser.close(); server.close(); api.kill(); }
const median = (pick) => { const values = results.map(pick).sort((a, b) => a - b); return values[Math.floor(values.length / 2)]; };
const row = (label, ms, t) => console.log(`${label.padEnd(28)} ${String(Math.round(median(ms))).padStart(6)} ms  ${t ? `${String(Math.round(median(r => t(r).requests))).padStart(3)} req  ${median(r => t(r).kb).toFixed(0).padStart(5)} KB (JS ${median(r => t(r).js).toFixed(0)}, CSS ${median(r => t(r).css).toFixed(0)})  service worker meanwhile: ${median(r => t(r).worker)} req ${median(r => t(r).workerKb).toFixed(0)} KB` : ''}`);
console.log(`Median of ${RUNS} first visits; ${DOWN_BYTES_PER_SECOND * 8 / 1e6} Mbps shared, +${LATENCY_MS} ms per answer, CPU x${CPU_SLOWDOWN}, 390 x 844. KB are bytes sent (gzip).`);
row('First paint (English)', r => r.paintMs);
row('Sign-in screen usable', r => r.signInMs, r => r.signInTraffic);
row('Urdu: first paint', r => r.urduPaintMs);
row('Urdu: sign-in usable', r => r.urduSignInMs, r => r.urduTraffic);
row('PIN entered -> Home usable', r => r.homeMs, r => r.homeTraffic);
row('Home -> Stock', r => r.stockMs, r => r.stockTraffic);
row('Stock -> batch page', r => r.batchMs, r => r.batchTraffic);
row('Home -> Dispatches list', r => r.dispatchMs, r => r.dispatchTraffic);
row('/scan first load (sign-in)', r => r.scanMs, r => r.scanTraffic);
row('/scan PIN -> start screen', r => r.scanHomeMs, r => r.scanHomeTraffic);
row('Home -> Analytics (admin)', r => r.analyticsMs, r => r.analyticsTraffic);
for (const [name, section] of DAY_SCREENS) {
  row(`PIN -> Home (${name})`, r => r[`home:${name}`], r => r[`homeTraffic:${name}`]);
  row(`Home -> ${section}`, r => r[`day:${name}`], r => r[`dayTraffic:${name}`]);
}
row('Buyer portal sign-in usable', r => r.buyerMs, r => r.buyerTraffic);
row('Buyer signs in -> orders', r => r.buyerHomeMs, r => r.buyerHomeTraffic);
row('Warm: reload -> Home', r => r.warmHomeMs, r => r.warmHomeTraffic);
row('Warm: Home -> Stock', r => r.warmStockMs, r => r.warmStockTraffic);
row('Warm: Stock -> approvals', r => r.warmDayMs, r => r.warmDayTraffic);
row('Warm: /scan start screen', r => r.warmScanMs, r => r.warmScanTraffic);
