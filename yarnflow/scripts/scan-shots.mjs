// Phone screenshots of the fabric scanner flow at /scan, in English and Urdu, with the scanner stubbed so every
// screen can be drawn without the model server: start, photo ready, a clean result, a result with faults and
// "Look here" hints, the cut planner, roll setup, a roll in progress and the roll report.
// Starts its own dev server on an in-memory test database, so nothing touches live data. Needs a built app.
//   node scripts/scan-shots.mjs <out folder> [chromium path]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const out = resolve(process.argv[2] || '.shots/scan');
const executablePath = process.argv[3] || process.env.CHROMIUM_PATH || undefined;
mkdirSync(out, { recursive: true });
const port = 8796;
const base = `http://127.0.0.1:${port}`;
const server = spawn('node', ['scripts/dev-server.mjs'], {
  env: { ...process.env, YARNFLOW_LOCAL_DEV: '1', YARNFLOW_TEST_MODE: '1', YARNFLOW_SEED_PIN: '2468', YARNFLOW_KEEP_SEED_PIN: '1', YARNFLOW_SQLITE_PATH: ':memory:', PORT: String(port) },
  stdio: 'ignore',
});
const wait = ms => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 80; i++) { try { if ((await fetch(base)).ok) break; } catch { /* starting */ } await wait(500); }

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const head = (label, confidence = 0.91) => ({ label, confidence, topk: [[label, confidence]] });
const common = {
  structure: head('woven', 0.94), treatment: null, fibre_family: null,
  garment: null, stated_composition: { source: null, fibers: [], ocr_confidence: null, section: null },
  flags: [], candidates: {}, custom: { finish: head('dyed', 0.82), garment_type: head('pants', 0.71) },
  capture_quality: { blur: 150, exposure: 'normal', framing: 'good' }, kb_version: 'v5',
  model_version: 'scanner-v8+fault=fault-texpilot-v2',
};
const clean = {
  ...common, scan_id: 'shots-clean', verdict: 'INSUFFICIENT_EVIDENCE',
  fabric_type: { head: 'local_fabric_pk', answered: true, label: 'khaddar', confidence: 0.86, candidates: [] },
  fault: {
    score: 0.21, is_fault: false, threshold: 0.4, heatmap_png_b64: PNG, model_version: 'fault-texpilot-v2', skipped_reason: null,
    regions: [], reference: 'trained', verdict: 'no_fault', verdict_text: 'No faults found.', confidence: 'medium',
    hints: [{ box: [0.62, 0.18, 0.8, 0.34], score: 0.5 }, { box: [0.12, 0.66, 0.3, 0.82], score: 0.4 }],
    verdict_note: 'Worth a quick look: the weave changes in 2 spots, marked on the photo.',
  },
};
const faulty = {
  ...common, scan_id: 'shots-fault', verdict: 'INSUFFICIENT_EVIDENCE', flat_fabric: true,
  fabric_type: { head: 'local_fabric_pk', answered: false, label: null, confidence: null, candidates: [['lawn', 0.41], ['cambric', 0.38]] },
  fault: {
    score: 0.71, is_fault: true, threshold: 0.4, heatmap_png_b64: PNG, model_version: 'fault-texpilot-v2', skipped_reason: null,
    regions: [{ box: [0.55, 0.05, 0.75, 0.2], score: 0.9, found_by: 'model' }, { box: [0.1, 0.55, 0.22, 0.7], score: 0.6, found_by: 'pattern' }],
    reference: 'trained', verdict: 'possible_fault', verdict_text: 'Possible fault: look at the marked areas.', confidence: 'medium',
    hints: [{ box: [0.3, 0.75, 0.45, 0.9], score: 0.4 }],
  },
};
const fabrics = { fabrics: ['denim-3x1', 'wfdd__grey_cloth', 'pk-khaddar-plain'], default: null };

const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

const small = new Map();
async function shoot(page, name, fullPage = true) {
  await page.waitForTimeout(700);
  // Lazy pictures below the fold load only when scrolled to: walk down the page first.
  if (fullPage) await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); } scrollTo(0, 0); });
  // Tap targets under 44 px (visible buttons, links, fields, summaries), listed once per name.
  for (const s of await page.evaluate(() => [...document.querySelectorAll('button, a[href], input:not([type=hidden]):not([type=file]), select, summary, label.sc-file')]
    .filter(e => e.offsetParent && getComputedStyle(e).visibility !== 'hidden')
    .map(e => ({ r: e.getBoundingClientRect(), e }))
    .filter(({ r, e }) => r.width && (r.height < 44 || (r.width < 44 && e.type !== 'radio' && e.type !== 'checkbox')))
    .map(({ r, e }) => `${e.tagName.toLowerCase()}.${(e.className || '').toString().split(' ')[0]} "${(e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`)))
    if (!small.has(s)) small.set(s, name);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage }).catch(e => console.log('shot failed', name, e.message));
  console.log('shot', name);
}
async function step(name, run) { try { await run(); } catch (e) { console.log('skip', name, e.message.split('\n')[0]); } }

async function run(lang) {
  const browser = await chromium.launch({ executablePath });
  const context = await browser.newContext({ ...phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(l => { try { localStorage.setItem('yf-language', l); } catch { /* private mode */ } }, lang);
  const page = await context.newPage();
  const tag = `${lang}`;
  let next = clean;
  let refuse = false;
  const sent = [];
  await page.route('**/api/v1/model', r => r.fulfill({ json: { ready: true, model_version: common.model_version, mode: 'scanner' } }));
  await page.route('**/api/v1/fabrics', r => r.fulfill({ json: fabrics }));
  await page.route('**/api/v1/scan', async r => {
    const body = r.request().postDataBuffer()?.toString('latin1') ?? '';
    const fabric = /name="fault_fabric"\r\n\r\n([^\r]*)/.exec(body)?.[1] ?? null;
    sent.push(fabric);
    await wait(600);
    // A scanner that dropped the fabric since the phone listed it: the app goes back to Auto and checks again.
    if (refuse && fabric) return r.fulfill({ status: 422, json: { detail: `unknown fault_fabric '${fabric}'; this scanner knows: denim-3x1` } });
    r.fulfill({ json: { ...next, timestamp: new Date().toISOString() } });
  });
  try {
    await page.goto(base + '/scan');
    await page.waitForTimeout(2000);
    await page.locator('ul.tp-people:not(.is-loading) button').first().click();
    await page.locator('.tp-pin-input').first().fill('2468');
    await page.waitForTimeout(3000);
    await shoot(page, `${tag}-1-start`);
    await step('photo', async () => {
      await page.locator('.sc-fabric-pills button').nth(1).click().catch(() => {});
      await page.locator('input[type=file]').first().setInputFiles('src/assets/fabrics/denim.webp');
      await page.waitForTimeout(800);
      await shoot(page, `${tag}-2-photo`);
    });
    await step('clean result', async () => {
      await page.locator('button').filter({ hasText: /Check fabric|کپڑا جانچیں/ }).first().click();
      await page.waitForTimeout(250);
      await shoot(page, `${tag}-3-checking`, false);
      await page.waitForTimeout(2000);
      await shoot(page, `${tag}-4-result-clean`);
    });
    await step('fault result', async () => {
      next = { ...faulty, flat_fabric: false };
      await page.locator('button').filter({ hasText: /New scan|نیا اسکین/ }).first().click();
      await page.waitForTimeout(500);
      await page.locator('button').filter({ hasText: /Check fabric|کپڑا جانچیں/ }).first().click();
      await page.waitForTimeout(2500);
      await page.locator('.sc-card').first().click().catch(() => {});
      await shoot(page, `${tag}-5-result-faults`);
    });
    await step('cut planner', async () => {
      next = faulty;
      await page.locator('button').filter({ hasText: /New scan|نیا اسکین/ }).first().click();
      await page.waitForTimeout(500);
      await page.locator('input[role=switch]').first().check();
      await page.locator('button').filter({ hasText: /Check fabric|کپڑا جانچیں/ }).first().click();
      await page.waitForTimeout(2500);
      await shoot(page, `${tag}-5b-result-flat`);
      await page.locator('button').filter({ hasText: /Plan cuts|کٹائی کا منصوبہ/ }).first().click();
      await page.waitForTimeout(1500);
      await shoot(page, `${tag}-6-cut-planner`);
    });
    await step('roll setup', async () => {
      await page.goto(base + '/scan#rolls/new');
      await page.waitForTimeout(2500);
      await shoot(page, `${tag}-7-roll-setup`);
      await page.locator('button[type=submit]').click();
      await page.waitForTimeout(400);
      await shoot(page, `${tag}-7b-roll-setup-errors`);
    });
    await step('real roll', async () => {
      next = { ...faulty, flat_fabric: true };
      await page.locator('.rl-setup input').nth(0).fill('1042');
      await page.locator('.rl-setup input').nth(1).fill('Denim 3/1');
      await page.locator('.rl-setup input').nth(2).fill('212');
      await page.locator('#rl-width').fill('58');
      await page.locator('.rl-setup .sc-fabric-pills button').nth(2).click({ timeout: 2000 }).catch(() => console.log('no fabric choice on roll setup'));
      await page.locator('button[type=submit]').click();
      await page.waitForTimeout(1500);
      await shoot(page, `${tag}-8-roll-start`);
      await page.locator('.rl-capture input[type=file]').first().setInputFiles('src/assets/fabrics/denim.webp');
      await page.waitForTimeout(300);
      await shoot(page, `${tag}-8b-roll-checking`, false);
      await page.waitForTimeout(2500);
      await shoot(page, `${tag}-9-roll-in-progress`);
      refuse = true;
      await page.locator('.rl-capture input[type=file]').first().setInputFiles('src/assets/fabrics/cotton.webp');
      await page.waitForTimeout(3500);
      await shoot(page, `${tag}-9b-roll-fabric-gone`, false);
      refuse = false;
    });
    await step('sample roll', async () => {
      await page.goto(base + '/scan#rolls/sample');
      await page.waitForTimeout(3000);
      for (let i = 0; i < 4; i++) {
        const b = page.locator('button').filter({ hasText: /Check sample photo|نمونے کی تصویر جانچیں/ }).first();
        if (!(await b.isVisible().catch(() => false))) break;
        await b.click();
        await page.waitForTimeout(2600);
      }
      await shoot(page, `${tag}-10-sample-roll`);
      await page.evaluate(() => { location.hash = location.hash.replace(/\/$/, '') + '/report'; });
      await page.waitForTimeout(2500);
      await shoot(page, `${tag}-11-roll-report`);
    });
  } catch (e) { console.log('run failed', tag, e.message); }
  console.log(tag, 'fault_fabric sent:', JSON.stringify(sent));
  for (const [s, name] of small) console.log('small target', name, s);
  small.clear();
  await browser.close();
}

try {
  await run('en');
  await run('ur');
} finally { server.kill(); }
