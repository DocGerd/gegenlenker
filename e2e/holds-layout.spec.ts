import { type Page } from '@playwright/test';
import { EXERCISE_IDS, type ExerciseId } from '../src/contracts/exercise';
import { expect, test } from './fixtures';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { entryName, exerciseEntry, startExercise } from './menu-flow';
import { SETTINGS_KEY, startPinnedDrive } from './pinned-shoot';
import {
  boxes,
  expectDividerClears,
  expectMessagesClear,
  expectMirrorsClearControls,
  locales,
  overlaps,
  settled,
  sizes,
  startFreeYard,
  startFrozenReverse,
  type Size,
} from './layout-helpers';

/** Rows at the top of a full-viewport screenshot column that show the bare page background. */
async function blankRows(page: Page, x: number): Promise<number> {
  const shot = (await page.screenshot()).toString('base64');
  return page.evaluate(
    async ([data, column]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (ctx === null) throw new Error('no 2d context');
      ctx.drawImage(img, 0, 0);
      const background = getComputedStyle(document.body).backgroundColor;
      let y = 0;
      for (; y < img.height; y++) {
        const [r = 0, g = 0, b = 0] = ctx.getImageData(column, y, 1, 1).data;
        if (`rgb(${r}, ${g}, ${b})` !== background) break;
      }
      return y;
    },
    [shot, x] as const,
  );
}

/** Laptops whose lever column stands well below the toolbar: the toolbar keeps its full width there. */
const unreservedToolbar = new Set(['1280x800', '1366x768']);

/**
 * In the outside view the free camera button stands in the pane, at least a pointer target high, clear of
 * every panel, the controls, the mirrors, the divider and the target arrow: the vehicle is framed clear of
 * it as chrome, so the arrow never lands under it either. It is in the divider's reserve, so wherever the
 * divider is shown the button is too; losing it at any size fails, tablets and desktops included.
 */
async function expectPaneToolClear(page: Page, select = true): Promise<void> {
  // Selecting the outside view again lays the HUD out once more, so a caller testing one layout pass opts out.
  if (select) await page.keyboard.press('o');
  const tool = page.locator('[data-hud="freeCamera"]');
  await settled(page);
  await expect(tool, 'shown wherever the panels leave room').toBeVisible();
  const [box] = await boxes(tool);
  const [pane] = await boxes(page.locator('.hud-topdown'));
  if (box === undefined || pane === undefined) throw new Error('no button or no pane');
  expect(box.right - box.left, 'the button is a pointer target wide').toBeGreaterThanOrEqual(24);
  expect(box.bottom - box.top, 'the button is a pointer target high').toBeGreaterThanOrEqual(24);
  expect(box.left, 'inside the pane').toBeGreaterThanOrEqual(pane.left);
  expect(box.right, 'inside the pane').toBeLessThanOrEqual(pane.right);
  expect(box.top, 'inside the pane').toBeGreaterThanOrEqual(pane.top);
  expect(box.bottom, 'inside the pane').toBeLessThanOrEqual(pane.bottom);
  const others = await boxes(
    page.locator(
      [
        '.hud-goal:not([hidden]), .hud-gauge, .hud-counters, .hud-action, .hud-toolbar .hud-toggle',
        '.ctl-wheel, .ctl-reset, .ctl-label, .ctl-gears, .ctl-lamp, .ctl-stop, .ctl-lever',
        '.hud-mirror:not([hidden])',
        '.hud-split:not([hidden]) .hud-split-handle, .hud-split:not([hidden]) .hud-split-reset',
        '[data-hud="targetArrow"]:not([hidden]) svg',
      ].join(', '),
    ),
  );
  expect(others.length).toBeGreaterThan(0);
  for (const o of others) {
    expect(overlaps(box, o), `the free camera button overlaps ${o.name}`).toBe(false);
  }
}

/** The toolbar's buttons keep clear of the finish button and the controls (the folded brief's reserve included). */
async function expectToolbarClear(page: Page): Promise<void> {
  const toolbar = await boxes(page.locator('.hud-toolbar .hud-toggle'));
  const others = await boxes(
    page.locator(
      '.hud-action, .ctl-wheel, .ctl-reset, .ctl-label, .ctl-gears, .ctl-lamp, .ctl-stop, .ctl-lever',
    ),
  );
  expect(toolbar.length).toBeGreaterThan(0);
  for (const b of toolbar) {
    for (const o of others) {
      const gap = Math.max(b.left - o.right, o.left - b.right, b.top - o.bottom, o.top - b.bottom);
      expect(gap, `${b.name} touches ${o.name}`).toBeGreaterThan(0);
    }
  }
}

/** Sizes where the front mirror shows under the measured legend. */
const frontShown = new Set(['1280x800', '1366x768', '768x1024']);

/** The counters stand inside the pane, below however tall a brief, with the outside view's segment widening the toolbar. */
async function expectCountersInPane(page: Page): Promise<void> {
  await expect(page.locator('[data-view="chase"]')).toHaveAttribute('aria-pressed', 'true');
  const [counters] = await boxes(page.locator('.hud-counters'));
  const [pane] = await boxes(page.locator('.hud-topdown'));
  if (counters === undefined || pane === undefined) throw new Error('no counters or no pane');
  expect(counters.bottom, 'the counters inside the pane').toBeLessThanOrEqual(pane.bottom);
}

/**
 * Straight reverse at every size; every other exercise, whose cards differ, where the pane leaves the least
 * room; the coupling card, which holds the uncouple button, also at the sizes beside it.
 */
const holdCases: readonly (Size & { id: ExerciseId })[] = sizes.flatMap((size) => {
  const at = `${size.width}x${size.height}`;
  const others =
    at === '800x585'
      ? EXERCISE_IDS.filter((id) => id !== 'straight-reverse')
      : ['800x820', '620x774'].includes(at)
        ? (['coupling'] as const)
        : [];
  return [{ ...size, id: 'straight-reverse' as const }, ...others.map((id) => ({ ...size, id }))];
});

for (const { locale, messages } of locales) {
  for (const { id, ...size } of holdCases) {
    const at = `${locale} ${size.width}x${size.height}`;

    test(`the layout holds at ${at}${id === 'straight-reverse' ? '' : ` with the ${id} card`}`, async ({
      browser,
    }) => {
      test.slow();
      const context = await browser.newContext({ locale, viewport: size });
      try {
        const page = await context.newPage();
        await startFrozenReverse(page, messages, id);
        if (id === 'straight-reverse' && frontShown.has(`${size.width}x${size.height}`)) {
          await expect(page.locator('[data-hud="front"]:not([hidden])')).toHaveCount(1);
        }
        await test.step('mirrors clear the controls', () => expectMirrorsClearControls(page, size));
        if (unreservedToolbar.has(`${size.width}x${size.height}`)) {
          await test.step('the toolbar takes no reserve against the lever column', async () => {
            await expect(page.locator('.hud-topdown')).not.toHaveAttribute('data-toolbar-reserve');
            await expect(page.locator('.hud-topdown')).not.toHaveAttribute('data-aids-reserve');
          });
        }
        await test.step('the toolbar clears the finish button and the controls', () =>
          expectToolbarClear(page));
        await test.step('the longest toast and the goal cue fit and keep clear of the controls and the mirrors', () =>
          expectMessagesClear(page, messages.blockedTurntable, messages.goalInside));
        await test.step("the outside view's free camera button clears the panels, the divider, the mirrors, the target arrow and the messages", async () => {
          await expectPaneToolClear(page);
          await expectMessagesClear(page, messages.blockedTurntable, messages.goalInside);
        });
        await test.step('the counters stand inside the pane', () => expectCountersInPane(page));
        // Last: the divider moves the stored split.
        await test.step('the divider at its smallest and largest share clears the cockpit and the panels', () =>
          expectDividerClears(page, size));
      } finally {
        await context.close();
      }
    });
  }
}

// A rigid trailer has the coupling gauge alone (`data-single`): the short, the widest and the portrait
// panel rows; the short one also loads the Kaeser's shell in the app.
const rigidSizes: readonly Size[] = [
  { width: 800, height: 585 },
  { width: 1366, height: 768 },
  { width: 620, height: 774 },
];
const rigidCases = [
  ...rigidSizes.map((size) => ({ trailerId: 'avs-dw-50-de-15', size })),
  { trailerId: 'kaeser-m42-thw', size: { width: 800, height: 585 } },
] as const;

for (const { locale, messages } of locales) {
  for (const { trailerId, size } of rigidCases) {
    test(`the layout holds with the ${trailerId} at ${locale} ${size.width}x${size.height}`, async ({
      browser,
    }) => {
      test.slow();
      const context = await browser.newContext({ locale, viewport: size });
      try {
        const page = await context.newPage();
        await page.addInitScript(
          ({ key, trailerId }) => {
            localStorage.setItem(key, JSON.stringify({ version: 1, trailerId }));
          },
          { key: SETTINGS_KEY, trailerId },
        );
        await startFrozenReverse(page, messages, 'straight-reverse', 1);
        await expect(page.locator('.hud-gauges')).toHaveAttribute('data-single', '');
        await expectMirrorsClearControls(page, size);
        await expectToolbarClear(page);
        await expectMessagesClear(page, messages.blockedTurntable, messages.goalInside);
        // the outside view, which the counters check reads
        await expectPaneToolClear(page);
        await expectCountersInPane(page);
        await expectDividerClears(page, size);
      } finally {
        await context.close();
      }
    });
  }
}

// The brief's fold changes the panels' height, so the divider shows or hides and the free camera button follows.
for (const id of ['straight-reverse', 'coupling'] as const) {
  test(`folding and unfolding the brief keeps the free camera button clear of the divider with the ${id} card`, async ({
    browser,
  }) => {
    const context = await browser.newContext({
      locale: 'en-US',
      viewport: { width: 1024, height: 600 },
    });
    try {
      const page = await context.newPage();
      await startFrozenReverse(page, en, id);
      const toggle = page.locator('[data-hud="briefToggle"]');
      const divider = page.locator('.hud-split .hud-split-reset');
      await expect(toggle).toBeVisible();
      await page.keyboard.press('o');
      await settled(page);
      await expect(divider).toBeHidden();
      const tool = page.locator('[data-hud="freeCamera"]');
      for (const dividerShown of [true, false]) {
        await toggle.click();
        await settled(page);
        await expect(divider).toBeVisible({ visible: dividerShown });
        // The layout pass the fold caused: no further relayout hides a stale placement.
        await expectPaneToolClear(page, false);
        const [after] = await boxes(tool);
        await page.keyboard.press('o');
        await settled(page);
        expect(await boxes(tool), 'the button does not move on the next layout').toEqual([after]);
      }
    } finally {
      await context.close();
    }
  });
}

// Without an exercise there is no brief: the view row takes its place beside the finish button, and wraps.
for (const { locale, messages } of locales) {
  for (const size of sizes.filter((s) => s.width <= 1024)) {
    test(`the free yard toolbar stays clear at ${locale} ${size.width}x${size.height}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ locale, viewport: size });
      try {
        const page = await context.newPage();
        await startFreeYard(page, messages);
        await expectToolbarClear(page);
      } finally {
        await context.close();
      }
    });
  }
}

// A trailer without a swap body leaves the free yard without a card: the view row stands beside the button.
for (const { locale, messages } of locales) {
  for (const size of sizes.filter((s) => [800, 620].includes(s.width) && s.height < 800)) {
    test(`the free yard toolbar without a card stays clear at ${locale} ${size.width}x${size.height}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ locale, viewport: size });
      try {
        const page = await context.newPage();
        await startFreeYard(page, messages, { trailer: 'hueffermann-hpa-24-81-l' });
        await expect(page.locator('.hud-goal')).toBeHidden();
        await expectToolbarClear(page);
      } finally {
        await context.close();
      }
    });
  }
}

for (const size of [
  { width: 1536, height: 729 },
  { width: 1280, height: 585 },
  { width: 768, height: 1024 },
]) {
  for (const { locale, messages } of locales) {
    test(`the replay names the exercise and its corner stays clear at ${locale} ${size.width}x${size.height}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ locale, viewport: size });
      try {
        const page = await context.newPage();
        await page.goto('./');
        await startExercise(page, messages, 'straight-reverse');
        await expect(page.locator('[data-hud="speed"]')).toBeVisible();
        await page.getByRole('button', { name: messages.pause }).click();
        await page
          .getByRole('dialog', { name: messages.paused })
          .getByRole('button', { name: messages.finish })
          .click();
        await page.getByRole('button', { name: messages.replay }).click();
        const title = page.getByRole('heading', {
          name: entryName(messages, exerciseEntry('straight-reverse')),
        });
        await expect(title).toBeVisible();
        await expect(page.locator('.replay-readout')).toBeVisible();
        const [head] = await boxes(title);
        const [readout] = await boxes(page.locator('.replay-readout'));
        const [map] = await boxes(page.locator('.replay-map'));
        const [bar] = await boxes(page.locator('.replay-bar'));
        if (!head || !readout || !map || !bar) throw new Error('replay boxes missing');
        expect(overlaps(head, readout), 'the title overlaps the readout').toBe(false);
        expect(overlaps(head, bar), 'the title overlaps the bar').toBe(false);
        for (const box of [head, readout]) {
          expect(box.left, `${box.name} inside the map`).toBeGreaterThanOrEqual(map.left);
          expect(box.right, `${box.name} inside the map`).toBeLessThanOrEqual(map.right);
          expect(box.bottom, `${box.name} inside the map`).toBeLessThanOrEqual(map.bottom);
        }
      } finally {
        await context.close();
      }
    });
  }
}

/**
 * The cockpit pane is drawn from the first row down. On a pinned drive: a free-running software-GL
 * frame takes seconds, which a screenshot poll would spend waiting for.
 */
for (const size of sizes) {
  test(`the cockpit view has no blank band at ${size.width}x${size.height}`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ locale: 'en-US', viewport: size });
    try {
      const page = await context.newPage();
      await startPinnedDrive(
        page,
        { preset: 'balanced', lighting: 'day' },
        exerciseEntry('straight-reverse'),
      );
      expect(await blankRows(page, Math.round(size.width * 0.3))).toBe(0);
    } finally {
      await context.close();
    }
  });
}

/**
 * Portrait sizes without a front mirror, where the toast column falls to the top-down pane (`messageColumn`).
 * The sizes with one are the `sizes` rows, whose `layout holds` case checks the same messages.
 */
const paneToastSizes = [
  { width: 600, height: 640 },
  { width: 768, height: 800 },
];

for (const { width, height } of paneToastSizes) {
  test(`the longest German toast fits and clears the controls and the mirrors at ${width}x${height}`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ locale: 'de-DE', viewport: { width, height } });
    try {
      const page = await context.newPage();
      await startFrozenReverse(page, de);
      await expect(page.locator('[data-hud="front"]:not([hidden])')).toHaveCount(0);
      const [wrap] = await boxes(page.locator('[data-hud="toastWrap"]'));
      const [pane] = await boxes(page.locator('.hud-topdown'));
      if (!wrap || !pane) throw new Error('no toast column or pane');
      expect(wrap.left, 'toast column inside the pane').toBeGreaterThanOrEqual(pane.left);
      expect(wrap.right).toBeLessThanOrEqual(pane.right);
      expect(wrap.top).toBeGreaterThanOrEqual(pane.top);
      expect(wrap.bottom).toBeLessThanOrEqual(pane.bottom);
      await expectMessagesClear(page, de.blockedTurntable, de.goalInside);
    } finally {
      await context.close();
    }
  });
}
