import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { en } from '../src/i18n/en';
import { startExercise } from './menu-flow';
import { heavyAt } from './pinned-shoot';
import {
  boxes,
  expectDividerClears,
  handle,
  hudReady,
  overlaps,
  settled,
  splitBar,
  startFrozenReverse,
  startStraightReverse,
  type Size,
} from './layout-helpers';

/** The divider is hidden, or clear of every panel (and the open aid legend) and on screen. */
async function expectDividerClearOrHidden(page: Page, size: Size): Promise<void> {
  await settled(page);
  if ((await splitBar(page).getAttribute('hidden')) !== null) {
    await expect(handle(page)).toBeHidden();
    return;
  }
  await expect(handle(page)).toBeVisible();
  const panels = await boxes(
    page.locator(
      '.hud-goal:not([hidden]), .hud-gauge, .hud-counters, .hud-action, .hud-toolbar .hud-toggle, .hud-aid-legend',
    ),
  );
  const divider = await boxes(page.locator('.hud-split-handle, .hud-split-reset'));
  expect(panels.length).toBeGreaterThan(0);
  expect(divider).toHaveLength(2);
  for (const d of divider) {
    for (const c of panels) expect(overlaps(d, c), `${d.name} overlaps ${c.name}`).toBe(false);
    expect(d.bottom, `${d.name} on screen`).toBeLessThanOrEqual(size.height);
    expect(d.right, `${d.name} on screen`).toBeLessThanOrEqual(size.width);
  }
}

test('opening the aid legend re-measures the divider against the panels', async ({ page }) => {
  // 700 px is the lowest height with the in-flow legend (below, or where the panels would not fit with it, it is an overlay); this narrow, the open legend leaves the divider no room.
  const size = { width: 1024, height: 700 };
  await page.setViewportSize(size);
  await startStraightReverse(page, en);
  await expect(handle(page)).toBeVisible();
  const min = await handle(page).getAttribute('aria-valuemin');
  const max = await handle(page).getAttribute('aria-valuemax');
  expect(min).not.toBe(max);

  const toggle = page.locator('[data-hud="aidLegendToggle"]');
  await toggle.click();
  await expect(page.locator('[data-hud="aidLegend"]')).toBeVisible();
  await expect(splitBar(page)).toHaveAttribute('hidden', '');
  await expect(handle(page)).toBeHidden();

  await toggle.click();
  await expect(page.locator('[data-hud="aidLegend"]')).toBeHidden();
  await expect(handle(page)).toBeVisible();
  await expect(handle(page)).toHaveAttribute('aria-valuemin', min ?? '');
  await expect(handle(page)).toHaveAttribute('aria-valuemax', max ?? '');
});

test('folding and unfolding a panel re-measures the divider against the panels', async ({
  page,
}) => {
  // Short enough that the unfolded aids panel leaves no room for the divider, the folded one does.
  const size = { width: 1024, height: 585 };
  await page.setViewportSize(size);
  await startStraightReverse(page, en);
  await expect(splitBar(page)).toHaveAttribute('hidden', '');

  const aids = page.locator('[data-panel="aids"]');
  await expect(aids).toHaveAttribute('aria-expanded', 'true');
  await aids.click();
  await expect(aids).toHaveAttribute('aria-expanded', 'false');
  await expect(handle(page)).toBeVisible();
  await expectDividerClearOrHidden(page, size);

  // The folded state is stored: the next run starts with the aids panel folded and the divider in place.
  await startStraightReverse(page, en);
  await expect(aids).toHaveAttribute('aria-expanded', 'false');
  await expect(handle(page)).toBeVisible();
  await aids.click();
  await expect(aids).toHaveAttribute('aria-expanded', 'true');
  await expect(splitBar(page)).toHaveAttribute('hidden', '');
  await expectDividerClearOrHidden(page, size);

  // The angle readouts show only with the angle display aid, so their chip waits for it.
  const gauges = page.locator('[data-panel="gauges"]');
  const pivots = page.locator('[data-aid="pivots"]');
  await expect(gauges).toHaveAttribute('aria-expanded', 'true');
  await pivots.click();
  await expect(gauges).toBeDisabled();
  await expect(gauges).toHaveAttribute('aria-expanded', 'false');
  await pivots.click();
  await expect(gauges).toBeEnabled();
  await expect(gauges).toHaveAttribute('aria-expanded', 'true');
});

test('toggling the pivots aid re-measures the divider against the panels', async ({ page }) => {
  // The pivots aid shows the gauge panel: with it the divider has no room here, without it it does.
  const size = { width: 1024, height: 585 };
  await page.setViewportSize(size);
  await startStraightReverse(page, en);
  const pivots = page.locator('[data-aid="pivots"]');
  await expect(pivots).toHaveAttribute('aria-pressed', 'true');
  await expect(splitBar(page)).toHaveAttribute('hidden', '');

  await pivots.click();
  await expect(pivots).toHaveAttribute('aria-pressed', 'false');
  await expect(handle(page)).toBeVisible();
  await expectDividerClearOrHidden(page, size);

  await pivots.click();
  await expect(pivots).toHaveAttribute('aria-pressed', 'true');
  await expect(splitBar(page)).toHaveAttribute('hidden', '');
  await expectDividerClearOrHidden(page, size);
});

test('dragging the divider resizes the top view, persists, and resets', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startStraightReverse(page, en);
  const topLeft = async () => (await boxes(page.locator('.hud-topdown')))[0]?.left ?? 0;
  const defaultLeft = await topLeft();
  expect(defaultLeft).toBe(768);
  const reset = page.locator('[data-hud="splitReset"]');
  await expect(reset).toBeDisabled();

  const b = await handle(page).boundingBox();
  if (b === null) throw new Error('divider has no box');
  expect(b.width).toBeGreaterThanOrEqual(44);
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 120, y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(topLeft).toBeCloseTo(defaultLeft - 120, -1);
  // A dragged divider gives focus back, so the arrow keys steer again.
  await expect(handle(page)).not.toBeFocused();
  await expect(reset).toBeEnabled();

  // Stored per orientation, so the next run starts with the same split.
  await page.reload();
  await startExercise(page, en, 'straight-reverse');
  await hudReady(page, { exact: false });
  await expect.poll(topLeft).toBeCloseTo(defaultLeft - 120, -1);

  await page.locator('[data-hud="splitReset"]').click();
  await expect.poll(topLeft).toBe(defaultLeft);
  await expect(page.locator('[data-hud="splitReset"]')).toBeDisabled();

  await handle(page).focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(topLeft).toBeLessThan(defaultLeft);
  await page.keyboard.press('KeyL');
  await expect.poll(topLeft).toBe(defaultLeft);
  // Nothing to reset: the shortcut does nothing.
  await page.keyboard.press('KeyL');
  await settled(page);
  expect(await topLeft()).toBe(defaultLeft);
});

test('rotating mid-drag cancels it, and the divider works again afterwards', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startStraightReverse(page, en);
  const topLeft = async () => (await boxes(page.locator('.hud-topdown')))[0]?.left ?? 0;
  const defaultLeft = await topLeft();
  const b = await handle(page).boundingBox();
  if (b === null) throw new Error('divider has no box');
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 120, y, { steps: 6 });
  await expect.poll(topLeft).toBeLessThan(defaultLeft);

  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(handle(page)).toHaveAttribute('aria-orientation', 'horizontal');
  await page.mouse.up();

  // The portrait divider takes a fresh drag, which an orphaned one would have swallowed.
  const bottom = async () => (await boxes(page.locator('.hud-topdown')))[0]?.bottom ?? 0;
  const before = await bottom();
  const p = await handle(page).boundingBox();
  if (p === null) throw new Error('divider has no box');
  const px = p.x + p.width / 2;
  const py = p.y + p.height / 2;
  await page.mouse.move(px, py);
  await page.mouse.down();
  await page.mouse.move(px, py - 40, { steps: 4 });
  await page.mouse.up();
  await expect.poll(bottom).toBeLessThan(before);

  // The cancelled landscape drag was not stored.
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect.poll(topLeft).toBe(defaultLeft);
});

test('the divider is keyboard-operable and exposes its value', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startStraightReverse(page, en);
  const sep = handle(page);
  await expect(sep).toHaveAttribute('role', 'separator');
  await expect(sep).toHaveAttribute('aria-orientation', 'vertical');
  await expect(sep).toHaveAttribute('aria-valuenow', '40');
  const min = Number(await sep.getAttribute('aria-valuemin'));
  const max = Number(await sep.getAttribute('aria-valuemax'));
  expect(min).toBeLessThan(max);
  await sep.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(sep).toHaveAttribute('aria-valuenow', '42');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(sep).toHaveAttribute('aria-valuenow', '38');
  await page.keyboard.press('End');
  await expect(sep).toHaveAttribute('aria-valuenow', String(max));
  await page.keyboard.press('Home');
  await expect(sep).toHaveAttribute('aria-valuenow', String(min));
});

test('the divider runs across the screen in portrait', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await startStraightReverse(page, en);
  const sep = handle(page);
  await expect(sep).toHaveAttribute('aria-orientation', 'horizontal');
  const bottom = async () => (await boxes(page.locator('.hud-topdown')))[0]?.bottom ?? 0;
  const before = await bottom();
  await sep.focus();
  await page.keyboard.press('ArrowUp');
  await expect.poll(bottom).toBeLessThan(before);
});

test(
  'the portrait divider keeps its range where the cockpit crosses the drive-keys-only height',
  heavyAt('low'),
  async ({ page }) => {
    test.slow();
    // The default share leaves the cockpit short enough for the drive keys only, the smallest one not.
    const size = { width: 900, height: 1150 };
    await page.setViewportSize(size);
    await startFrozenReverse(page, en, 'coupling');
    const legend = page.locator('.hud-legend');
    await expect(legend).toHaveAttribute('data-drive-only', '');
    await expectDividerClears(page, size);
    await handle(page).focus();
    await page.keyboard.press('Home');
    await expect(legend).not.toHaveAttribute('data-drive-only');
  },
);
