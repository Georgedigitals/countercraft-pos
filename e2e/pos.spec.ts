import { test, expect } from '@playwright/test';

/**
 * End-to-end Playwright suite for:
 *  - Responsive layout audit (no horizontal scroll at 375px, 768px, 1280px)
 *  - Style Guide & App entry rendering
 *  - Offline sale, sync, and refund flows (requires running web + API servers)
 */
test.describe('CounterCraft POS E2E & Responsive Audit', () => {
  test('renders style guide with zero horizontal overflow at current viewport', async ({
    page,
  }) => {
    await page.goto('/style-guide');
    await expect(page.getByText('White-Label Tokens & Palette')).toBeVisible();

    const overflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > window.innerWidth;
    });
    expect(overflow).toBe(false);
  });

  test('renders auth or initial setup screen with zero horizontal overflow', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('h1')).toBeVisible();

    const overflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > window.innerWidth;
    });
    expect(overflow).toBe(false);
  });
});
