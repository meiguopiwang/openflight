import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { gotoApp, KIOSK_VIEWPORTS } from './helpers';

// A picture the server built (iwr6843/radar_view.py) from the repo recording
// tests/radar/recordings/iwr6843_20260809_114048_395_015.l3dump.
const PICTURE = JSON.parse(readFileSync(new URL('./fixtures/radar-picture.json', import.meta.url), 'utf8'));

const SHOT = {
  id: 1765700000000,
  trigger_time: 1765700000,
  status: 'ready',
  detail: null,
  board: {
    verdict: 'partial',
    club_points: 9,
    ball_points: 10,
    ball_speed_mph: 101.2,
    club_speed_mph: 73.4,
    launch_deg: null,
    direction_deg: 2.1,
    ball_left_tee: true,
  },
  outcome: { accepted: true, reason: 'accepted', ball_speed_mph: 102.4, club_speed_mph: 73.6 },
  picture: PICTURE,
};

const BACKSWING = {
  id: 1765699970000,
  trigger_time: 1765699970,
  status: 'failed',
  detail: 'short IWR6843 dump: 41030 bytes',
  board: null,
  outcome: { accepted: false, reason: 'no ball speed', ball_speed_mph: null, club_speed_mph: null },
  picture: null,
};

/** A footer tab: a plain button inside the "Panels" navigation (Shots may carry a count badge). */
function footerTab(page: Page, name: string) {
  return page.getByRole('navigation', { name: 'Panels' }).getByRole('button', { name: new RegExp(`^${name}\\b`) });
}

// The mock backend has no IWR6843, so the views endpoint is stubbed.
async function openRadar(page: Page, views: unknown[] = [BACKSWING, SHOT]) {
  await page.route('**/api/iwr6843/radar-views', (route) => route.fulfill({ json: { enabled: true, views } }));
  await gotoApp(page);
  await page.getByRole('button', { name: 'Close Select club' }).click();
  await footerTab(page, 'Radar').tap();
}

/** How many distinct colours the canvas has: a drawn heatmap has many, a blank one one. */
async function canvasColours(page: Page): Promise<number> {
  return page.locator('canvas.radar-panel__canvas').evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width === 0) return 0;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const seen = new Set<number>();
    for (let i = 0; i < data.length; i += 4 * 97) seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    return seen.size;
  });
}

for (const viewport of KIOSK_VIEWPORTS) {
  test.describe(`radar panel at ${viewport.width}×${viewport.height}`, () => {
    test.use({ hasTouch: true, viewport });

    test('every footer tab, Radar included, shows in full on every panel', async ({ page }) => {
      await page.route('**/api/iwr6843/radar-views', (route) => route.fulfill({ json: { enabled: true, views: [] } }));
      await gotoApp(page);
      await page.getByRole('button', { name: 'Close Select club' }).click();
      const names = ['Live', 'Stats', 'Shots', 'Camera', 'Radar', 'Profiles', 'Debug'];

      // Live shows the units label beside the tabs, the tightest footer; Radar does not.
      for (const panel of ['Live', 'Radar']) {
        await footerTab(page, panel).tap();
        const row = page.locator('.panel-footer__nav');
        const { scroll, client } = await row.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
        expect(scroll, `tabs hidden on ${panel}`).toBeLessThanOrEqual(client + 1);
        const rowBox = await row.boundingBox();
        for (const name of names) {
          const box = await footerTab(page, name).boundingBox();
          expect(box, name).not.toBeNull();
          expect(box!.x, `${name} on ${panel}`).toBeGreaterThanOrEqual(rowBox!.x - 0.5);
          expect(box!.x + box!.width, `${name} on ${panel}`).toBeLessThanOrEqual(rowBox!.x + rowBox!.width + 0.5);
          expect(box!.height, name).toBeGreaterThanOrEqual(32);
        }
      }
    });

    test('draws the newest trigger and says what the radar made of it', async ({ page }) => {
      await openRadar(page);

      await expect(page.getByText('2 of 2')).toBeVisible();
      await expect(page.getByRole('img', { name: /Radar picture/ })).toBeVisible();
      await expect.poll(() => canvasColours(page)).toBeGreaterThan(20);
      await expect(page.getByText('Shot: 102 mph ball, 74 mph club')).toBeVisible();
      await expect(page.getByText('Ball tracked at 10 points (angles need 3)')).toBeVisible();
      await expect(page.getByText('No launch angle measured: an estimate was shown')).toBeVisible();

      const picture = await page.locator('.radar-panel__picture').boundingBox();
      const side = await page.locator('.radar-panel__side').boundingBox();
      expect(picture!.width).toBeGreaterThan(viewport.width * 0.45);
      expect(picture!.height).toBeGreaterThan(120);
      expect(side!.x).toBeGreaterThanOrEqual(picture!.x + picture!.width);
      expect(side!.x + side!.width).toBeLessThanOrEqual(viewport.width + 0.5);
    });

    test('steps back to an earlier trigger and returns to the latest', async ({ page }) => {
      await openRadar(page);

      await page.getByRole('button', { name: 'Older trigger' }).tap();
      await expect(page.getByText('1 of 2')).toBeVisible();
      await expect(page.getByText('No picture for this trigger')).toBeVisible();
      await expect(page.getByText('Not a shot (no ball speed): likely a backswing or waggle')).toBeVisible();
      await expect(page.getByText('Recording failed: short IWR6843 dump: 41030 bytes')).toBeVisible();

      await page.getByRole('button', { name: 'Latest' }).tap();
      await expect(page.getByText('2 of 2')).toBeVisible();
      await expect(page.getByRole('img', { name: /Radar picture/ })).toBeVisible();
    });

    test('has no Radar tab when the server runs without --debug', async ({ page }) => {
      // No stub: the mock backend answers 404, as a kiosk without --debug does.
      await gotoApp(page);
      await page.getByRole('button', { name: 'Close Select club' }).click();

      await expect(footerTab(page, 'Camera')).toBeVisible();
      await expect(footerTab(page, 'Debug')).toBeVisible();
      await expect(footerTab(page, 'Radar')).toHaveCount(0);
    });
  });
}

test.describe('footer tabs on a screen too narrow for all of them', () => {
  test.use({ hasTouch: true, viewport: { width: 640, height: 400 } });

  test('drag sideways without switching panel, and a tap still switches', async ({ page }) => {
    await page.route('**/api/iwr6843/radar-views', (route) => route.fulfill({ json: { enabled: true, views: [] } }));
    await gotoApp(page);
    await page.getByRole('button', { name: 'Close Select club' }).click();
    const row = page.locator('.panel-footer__nav');
    const { scroll, client } = await row.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(scroll).toBeGreaterThan(client); // the premise: it overflows here

    const start = await footerTab(page, 'Camera').boundingBox();
    await page.mouse.move(start!.x + start!.width / 2, start!.y + start!.height / 2);
    await page.mouse.down();
    await page.mouse.move(start!.x - 150, start!.y + start!.height / 2, { steps: 8 });
    await page.mouse.up();

    expect(await row.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    await expect(footerTab(page, 'Live')).toHaveAttribute('aria-pressed', 'true');

    await footerTab(page, 'Debug').tap();
    await expect(footerTab(page, 'Debug')).toHaveAttribute('aria-pressed', 'true');
  });
});
