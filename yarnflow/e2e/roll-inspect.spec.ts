import { test, expect } from '@playwright/test';
import { signIn } from './helpers';

// Inspecting a roll (sample roll, so no scanner is needed): the capture card says how many marks wait, jumps to the
// first, and each settled mark brings the next one still open into view.
test.beforeEach(async ({ page }) => { await page.request.post('/__test/reset'); });

test('a settled mark brings the next open mark into view; the capture card counts and jumps to them', async ({ page }) => {
  await signIn(page, 'Qasim');
  await page.goto('/scan#rolls/sample');
  const check = page.getByRole('button', { name: 'Check sample photo', exact: true });
  for (let i = 0; i < 2; i++) {
    const before = await page.locator('.rl-stop').count();
    await check.click();
    await expect(page.locator('.rl-stop')).toHaveCount(before + 1);
  }
  const jump = page.getByRole('button', { name: '3 marks to confirm', exact: true });
  await jump.click();
  const first = page.getByRole('group', { name: 'Mark 1' }).first();
  await expect(first).toBeInViewport();

  await first.getByRole('button', { name: 'Hole', exact: true }).click();
  await first.getByRole('button', { name: /^Confirm \d points?$/ }).click();
  await expect(page.getByRole('group', { name: 'Mark 2' })).toBeInViewport();

  await page.getByRole('group', { name: 'Mark 2' }).getByRole('button', { name: 'Not a fault', exact: true }).click();
  // The last open mark is on the other photo: that photo comes into view first.
  await expect(page.getByRole('heading', { name: 'At 6 m', exact: true })).toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.getByRole('button', { name: '1 mark to confirm', exact: true })).toBeVisible();
});
