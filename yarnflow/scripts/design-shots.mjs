// Full-page screenshots of the main screens (phone and desktop in English, phone in Urdu) for design
// reviews and before/after comparisons. Needs a built app (npm run build) and Playwright's Chromium.
// Starts its own dev server on an in-memory test database, so nothing touches live data.
//   node scripts/design-shots.mjs <out folder>
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const out = resolve(process.argv[2] || '.shots/design');
mkdirSync(out, { recursive: true });
const port = 8795;
const base = `http://127.0.0.1:${port}`;
const server = spawn('node', ['scripts/dev-server.mjs'], {
  env: { ...process.env, YARNFLOW_LOCAL_DEV: '1', YARNFLOW_TEST_MODE: '1', YARNFLOW_SEED_PIN: '2468', YARNFLOW_KEEP_SEED_PIN: '1', YARNFLOW_SQLITE_PATH: ':memory:', PORT: String(port) },
  stdio: 'inherit',
});
const wait = ms => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 80; i++) { try { if ((await fetch(base)).ok) break; } catch { /* starting */ } await wait(500); }

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const head = (label, confidence = 0.91) => ({ label, confidence, topk: [[label, confidence]] });
// Screenshot stand-in for a scanner answer, so the result screen can be drawn without the model server.
const scanResult = {
  scan_id: 'shots', verdict: 'INSUFFICIENT_EVIDENCE', structure: head('denim'), treatment: null, fibre_family: null,
  garment: { label: 'pants', confidence: 0.9, box: [0.1, 0.1, 0.9, 0.9] },
  stated_composition: { source: null, fibers: [], ocr_confidence: null, section: null },
  flags: [], candidates: {}, custom: {}, capture_quality: { blur: 150, exposure: 'normal', framing: 'good' },
  fault: { score: 0.612, is_fault: true, threshold: 0.4, heatmap_png_b64: PNG, model_version: 'fault-wfdd-v1', skipped_reason: null },
  model_version: 'scanner-v8+fault=fault-wfdd-v1', kb_version: 'v5', timestamp: new Date().toISOString(),
};

const staff = ['dashboard', 'inventory', 'approvals', 'claims', 'procurement', 'incoming-qc', 'buyers', 'admin-activity', 'reports', 'analytics', 'team', 'notifications', 'profile', 'settings', 'help'];
const sizes = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
};

async function shoot(page, name) {
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: true }).catch(e => console.log('shot failed', name, e.message));
  console.log('shot', name);
}
const go = (page, hash) => page.evaluate(h => { location.hash = h; }, hash);

async function run(size, lang) {
  const browser = await chromium.launch();
  const context = await browser.newContext({ ...sizes[size], serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(l => { try { localStorage.setItem('yf-language', l); } catch { /* private mode */ } }, lang);
  const page = await context.newPage();
  const tag = `${size}-${lang}`;
  try {
    await page.goto(base + '/');
    await page.waitForTimeout(2500);
    await shoot(page, `${tag}-signin`);
    await page.locator('ul.tp-people:not(.is-loading) button').first().click();
    await page.locator('.tp-pin-input').first().fill('2468');
    await page.waitForTimeout(3000);
    for (const s of staff) {
      try { await go(page, '/' + s); await page.waitForTimeout(1200); await shoot(page, `${tag}-${s}`); } catch (e) { console.log('skip', s, e.message); }
    }
    try {
      const lots = await page.evaluate(async () => (await (await fetch('/api/workspace')).json()).lots || []);
      if (lots[0]) { await go(page, '/inventory/' + lots[0].id); await page.waitForTimeout(1200); await shoot(page, `${tag}-batch`); }
    } catch (e) { console.log('skip batch', e.message); }

    await page.route('**/api/v1/model', r => r.fulfill({ json: { ready: true, model_version: scanResult.model_version, mode: 'scanner' } }));
    await page.route('**/api/v1/scan', r => r.fulfill({ json: scanResult }));
    await page.goto(base + '/scan'); await page.waitForTimeout(2000); await shoot(page, `${tag}-scan`);
    try {
      await page.locator('input[type=file]').first().setInputFiles('src/assets/fabrics/denim.webp');
      await page.waitForTimeout(1000);
      const check = page.locator('button').filter({ hasText: /Check fabric|کپڑا چیک/ }).first();
      if (await check.isVisible().catch(() => false)) await check.click();
      await page.waitForTimeout(3000); await shoot(page, `${tag}-scan-result`);
    } catch (e) { console.log('skip result', e.message); }
    await page.goto(base + '/scan#rolls'); await page.waitForTimeout(2000); await shoot(page, `${tag}-rolls`);
    await page.goto(base + '/scan#rolls/sample'); await page.waitForTimeout(3500); await shoot(page, `${tag}-roll-session`);
    try {
      await page.evaluate(() => { location.hash = location.hash.replace(/\/$/, '') + '/report'; });
      await page.waitForTimeout(2500); await shoot(page, `${tag}-roll-report`);
    } catch (e) { console.log('skip report', e.message); }
  } catch (e) { console.log('run failed', tag, e.message); }
  await browser.close();
}

try {
  await run('phone', 'en');
  await run('desktop', 'en');
  await run('phone', 'ur');
} finally { server.kill(); }
