import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// Covers the path unit tests can't reach: the live WebSocket through nginx.
test('dashboard renders, goes live, and reloads', async ({ page, request }) => {
  // Restart the replay first so the feed keeps moving even against a long-running stack (design §3.4).
  const reset = await request.post('/api/v1/replay/reload');
  expect(reset.ok()).toBe(true);
  await page.goto('/');
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Paid search' })).toBeVisible();
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 15_000 });
  const feed = page.getByTestId('activity-feed');
  const before = await feed.getByRole('listitem').first().textContent();
  await expect
    .poll(async () => feed.getByRole('listitem').first().textContent(), { timeout: 60_000 })
    .not.toBe(before);
  const control = page.getByTestId('replay-control');
  await expect(control).toHaveAttribute('data-replay-epoch', /^\d+$/);
  const epoch = Number(await control.getAttribute('data-replay-epoch'));
  await page.getByRole('button', { name: 'RELOAD DATA SET' }).click();
  await expect(control).toHaveAttribute('data-replay-epoch', String(epoch + 1));
  // Said twice on purpose: shown in the snack bar and announced in the page's polite live region.
  await expect(page.locator('mat-snack-bar-container').getByText('Replay restarted')).toBeVisible();
  await expect(page.locator('.visually-hidden[aria-live="polite"]').getByText('Replay restarted')).toHaveCount(1);
});

test('has no serious or critical accessibility violations (axe, WCAG 2.2 AA)', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('row').filter({ hasText: 'Paid search' })).toBeVisible();
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('activity-feed').getByRole('listitem').first()).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  const blocking = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
});

test('at 375x812 the page does not scroll sideways and Filters opens a dialog', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await expect(page.getByRole('row').filter({ hasText: 'Paid search' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByRole('button', { name: /^tune Filters|^Filters/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

for (const [width, height] of [
  [1024, 768],
  [1440, 900],
]) {
  test(`at ${width}x${height} the page does not scroll sideways`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.getByRole('row').filter({ hasText: 'Paid search' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
