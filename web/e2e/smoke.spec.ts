import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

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

// The chart is deferred to idle time and the feed fills in later; measure only once the page is fully laid out.
async function gotoSettled(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('row').filter({ hasText: 'Paid search' })).toBeVisible();
  await expect(page.locator('app-volume-chart .chart canvas, app-volume-chart .chart svg').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('activity-feed').getByRole('listitem').first()).toBeVisible();
}

test('at 375x812 the page does not scroll sideways and Filters opens a dialog', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await gotoSettled(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  // Two tiles per row at this width (§2.1): the first pair shares a top edge and sits side by side.
  const tiles = page.locator('app-kpi-header .tile');
  const first = (await tiles.nth(0).boundingBox())!;
  const second = (await tiles.nth(1).boundingBox())!;
  expect(Math.abs(first.y - second.y)).toBeLessThanOrEqual(2);
  expect(second.x).toBeGreaterThan(first.x);
  await page.getByRole('button', { name: /^tune Filters|^Filters/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

for (const [width, height] of [
  [1024, 768],
  [1440, 900],
]) {
  test(`at ${width}x${height} the page does not scroll sideways`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await gotoSettled(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('at 1440x900 all 13 table columns fit without scrolling the table sideways', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoSettled(page);
  const box = await page.locator('app-source-table .table-scroll').evaluate((e) => ({ scroll: e.scrollWidth, client: e.clientWidth }));
  expect(box.scroll).toBeLessThanOrEqual(box.client);
  await expect(page.getByRole('columnheader')).toHaveCount(13);
});

// A real browser turns Enter and Space on a focused button into a click; jsdom does not, so this is checked here
// rather than in the component spec (NFR-5, keyboard reachability of the provisional-rate explanation).
test('the rate info button shows its tooltip on Enter and on Space', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoSettled(page);
  const info = page.locator('app-kpi-header app-rate-info button').first();
  // Material's tooltip overlay has no role="tooltip" in the DOM, so the class selector stays.
  const tooltip = page.locator('.mat-mdc-tooltip');
  for (const key of ['Enter', 'Space']) {
    await info.focus();
    // Focus alone opens the tooltip, so close it first: only the key press can open it again.
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
    await page.keyboard.press(key);
    await expect(tooltip).toContainText('Outcomes can arrive up to 72 hours');
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
  }
});
