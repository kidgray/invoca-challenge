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
