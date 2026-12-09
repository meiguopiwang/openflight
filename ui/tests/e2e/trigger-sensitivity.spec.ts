import { expect, test, type Page, type Route } from '@playwright/test';
import { gotoApp, KIOSK_VIEWPORTS } from './helpers';

// The mock backend has no IWR6843, so the self-trigger endpoints are stubbed.
const SETTINGS = {
  enabled: true,
  snr: 2.5,
  min: 1,
  max: 6,
  step: 0.25,
  default: 1,
  source: 'saved',
  can_adjust: true,
};

/** Stub GET and POST; POST echoes the requested snr back as applied. Returns the POSTed bodies. */
async function stubSelfTrigger(page: Page, initial = SETTINGS) {
  const posted: unknown[] = [];
  await page.route('**/api/iwr6843/self-trigger*', async (route: Route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as { snr: number };
      posted.push(body);
      await route.fulfill({ json: { ...initial, snr: body.snr, applied: true, saved: true } });
      return;
    }
    await route.fulfill({ json: initial });
  });
  return posted;
}

async function openMenu(page: Page) {
  await gotoApp(page);
  await page.getByRole('button', { name: 'Close Select club' }).click();
  await page.getByRole('button', { name: 'Open menu' }).click();
  await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
}

for (const viewport of KIOSK_VIEWPORTS) {
  test.describe(`trigger sensitivity at ${viewport.width}×${viewport.height}`, () => {
    test.use({ hasTouch: true, viewport });

    test('shows the saved value and sends a tapped step to the radar', async ({ page }) => {
      const posted = await stubSelfTrigger(page);
      await openMenu(page);

      await expect(page.getByRole('status', { name: 'Trigger sensitivity 2.5' })).toBeVisible();
      await page.getByRole('button', { name: 'Fewer false triggers' }).tap();

      await expect(page.getByRole('status', { name: 'Trigger sensitivity 2.75' })).toBeVisible();
      expect(posted).toEqual([{ snr: 2.75 }]);

      await page.getByRole('button', { name: 'More sensitive' }).tap();
      await page.getByRole('button', { name: 'More sensitive' }).tap();
      await expect(page.getByRole('status', { name: 'Trigger sensitivity 2.25' })).toBeVisible();
      expect(posted).toEqual([{ snr: 2.75 }, { snr: 2.5 }, { snr: 2.25 }]);
    });

    test('gives both steppers a finger-sized target inside the menu', async ({ page }) => {
      await stubSelfTrigger(page);
      await openMenu(page);
      const sheet = await page.locator('.menu-sheet').boundingBox();

      for (const name of ['More sensitive', 'Fewer false triggers']) {
        const button = page.getByRole('button', { name });
        await button.scrollIntoViewIfNeeded();
        const box = await button.boundingBox();
        expect(box, name).not.toBeNull();
        expect(box!.width, name).toBeGreaterThanOrEqual(44);
        expect(box!.height, name).toBeGreaterThanOrEqual(44);
        expect(box!.x, name).toBeGreaterThanOrEqual(sheet!.x - 0.5);
        expect(box!.x + box!.width, name).toBeLessThanOrEqual(sheet!.x + sheet!.width + 0.5);
      }
    });

    test('is hidden on a unit without the self-trigger', async ({ page }) => {
      // No stub: the mock backend answers 404.
      await openMenu(page);

      await expect(page.getByText('Units', { exact: true })).toBeVisible();
      await expect(page.getByText('Trigger sensitivity', { exact: true })).toHaveCount(0);
    });
  });
}

test.describe('menu sheet on the shortest kiosk', () => {
  test.use({ hasTouch: true, viewport: KIOSK_VIEWPORTS[0] });

  test('scrolls with a finger-style drag without pressing what it started on', async ({ page }) => {
    const posted = await stubSelfTrigger(page);
    await openMenu(page);
    await expect(page.getByRole('status', { name: 'Trigger sensitivity 2.5' })).toBeVisible();
    const sheet = page.locator('.menu-sheet');
    const overflow = await sheet.evaluate((element) => element.scrollHeight - element.clientHeight);
    expect(overflow, 'the sheet should outgrow 800×400 with the new section').toBeGreaterThan(0);

    // Drag upward starting on the + button: the sheet scrolls, + is not pressed.
    const plus = await page.getByRole('button', { name: 'Fewer false triggers' }).boundingBox();
    const startX = plus!.x + plus!.width / 2;
    const startY = plus!.y + plus!.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX, startY - 40, { steps: 5 });
    await page.mouse.move(startX, startY - 120, { steps: 5 });
    await page.mouse.up();

    expect(await sheet.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(posted).toEqual([]);

    // A plain tap still works after the drag.
    await page.getByRole('button', { name: 'Fewer false triggers' }).tap();
    await expect(page.getByRole('status', { name: 'Trigger sensitivity 2.75' })).toBeVisible();
    expect(posted).toEqual([{ snr: 2.75 }]);
  });
});
