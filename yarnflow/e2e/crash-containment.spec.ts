import { expect, test, type Page, type Route } from '@playwright/test';
import { origin } from './helpers';
import { seedInspections } from './qc-seed';

// On 19 Dec an escalated QC rejection blanked the whole admin app: its approval card handed nested evidence to React,
// which threw, and with no boundary everything above unmounted until a reload. Here: the escalation (seeded through the
// app's own routes, e2e/qc-seed.ts) shows on Approvals with the supervisor's name; a card that cannot be drawn says so
// alone while the rest of the page and the navigation keep working; and a page that cannot be drawn says so under a
// working top bar, with Back to Home, and is drawn again once the route changes. The broken records are injected into
// the browser's copy of the list (page.route), so the app carries no test-only code and the server is untouched.
test.use({ serviceWorkers: 'block', viewport: { width: 1366, height: 768 } });
test.setTimeout(120_000);

async function signInAsAdmin(page: Page) {
  await page.goto('/');
  await page.locator('ul.tp-people:not(.is-loading) button').filter({ hasText: 'Anas' }).first().click();
  await page.locator('.tp-pin-input').first().fill('2468');
  await expect(page.locator('.live-sidebar')).toBeVisible();
}
const sidebar = (page: Page) => page.locator('.live-sidebar nav');
const isApprovalList = (url: URL) => url.pathname === '/api/erp/approvals';
/** Serves the real approvals list, changed by `change`. */
const changeList = (change: (body: { approvals: Record<string, unknown>[] }) => unknown) => async (route: Route) => {
  const response = await route.fetch();
  await route.fulfill({ response, json: change(await response.json()) });
};

test.beforeAll(async ({ request }) => {
  await request.post('/__test/reset');
  await seedInspections(request, origin);
});

test('the escalated rejection shows on Approvals with the name of the supervisor who sent it', async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto('/#/approvals');
  // Since 22 Dec a card leads with what is asked and who asked (admin-day.tsx); the evidence sits under "All the details".
  const card = page.locator('.yf-approval-card').filter({ hasText: 'Confirm the rejection of 200 kg from Al-Noor Spinning Mills' });
  await expect(card).toHaveCount(1);
  await expect(card.locator('.yf-request-meta')).toHaveText(/^Saima asks, \d{1,2}:\d{2}/);
  await expect(card.locator('.id-summary')).toContainText('PKR 2,50,100.00');
  // Evidence reads as named facts: the rejected weight, the material, the supplier and how many issues.
  await expect(card.locator('.ui-key-facts')).toContainText('Rejected');
  await expect(card.locator('.ui-key-facts')).toContainText('200 kg');
  await expect(card.locator('.ui-key-facts')).toContainText('Al-Noor Spinning Mills');
  await expect(card.locator('.ui-key-facts')).not.toContainText('[object Object]');
  // An escalation has no limit of its own, so no "Request limit" of PKR 0.00.
  await expect(card.locator('.ui-key-facts')).not.toContainText('Request limit');
});

test('in Urdu the sentence names the supervisor first, in Urdu word order', async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('yf-language', 'ur'); } catch { /* private mode */ } });
  await signInAsAdmin(page);
  await page.goto('/#/approvals');
  const sentence = page.locator('.yf-approval-card .yf-request-meta').first();
  await expect(sentence).toContainText('Saima');
  await expect(sentence).toContainText('کی درخواست');
  expect((await sentence.textContent())!.replace(/[\u2066-\u2069]/g, '').trimStart().startsWith('Saima')).toBe(true);
});

test('one card that cannot be drawn says so alone; the rest of the page and the navigation keep working', async ({ page }) => {
  const logged: string[] = [];
  page.on('console', message => { if (message.type() === 'error') logged.push(message.text()); });
  await signInAsAdmin(page);
  // A copy of the real request whose time is not a time: drawing its card throws (Invalid time value).
  await page.route(isApprovalList, changeList(body => ({ ...body, approvals: [{ ...body.approvals[0], id: 'broken-approval', created_at: 'not a time' }, ...body.approvals] })));
  await page.goto('/#/approvals');
  await expect(page.getByText('This item could not be shown.')).toHaveCount(1);
  const good = page.locator('.yf-approval-card').filter({ hasText: 'Confirm the rejection of 200 kg' });
  await expect(good).toBeVisible();
  await expect(good.getByRole('button', { name: 'Approve' })).toBeEnabled();
  // Try again on the broken card keeps the rest in place. (The kind tabs show only past four requests since 22 Dec.)
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('This item could not be shown.')).toHaveCount(1);
  await expect(good).toBeVisible();
  expect(logged.some(text => text.includes('[TexPilot] approval card could not be shown'))).toBe(true);
  // The top bar and the sidebar still work.
  await page.locator('.live-topbar .yf-search').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await sidebar(page).getByRole('button', { name: 'Reports' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
  await expect(page.getByText('This item could not be shown.')).toHaveCount(0);
});

test('a page that cannot be drawn says so under a working top bar, and is drawn again after Back to Home', async ({ page }) => {
  await signInAsAdmin(page);
  await page.route(isApprovalList, changeList(() => ({ approvals: 'not a list' })));
  await page.goto('/#/approvals');
  const problem = page.getByRole('alert').filter({ hasText: 'This page hit a problem.' });
  await expect(problem).toBeVisible();
  await expect(page.locator('.live-topbar')).toContainText('Approvals');
  await expect(sidebar(page)).toBeVisible();
  await page.unroute(isApprovalList);
  await problem.getByRole('link', { name: 'Back to Home' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await expect(problem).toHaveCount(0);
  // The route changed, so the page starts over: Approvals now draws normally.
  await sidebar(page).getByRole('button', { name: 'Approvals' }).click();
  await expect(page.locator('.yf-approval-card').filter({ hasText: 'Confirm the rejection of 200 kg' })).toBeVisible();
  await expect(page.getByText('This page hit a problem.')).toHaveCount(0);
});
