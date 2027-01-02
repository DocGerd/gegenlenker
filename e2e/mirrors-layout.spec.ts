import { type Page } from '@playwright/test';
import { COCKPIT_FOV, coneEdge, coneTop } from '../src/render/cockpit-band';
import { NO_INSETS } from '../src/render/viewports';
import { expect, test } from './fixtures';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { seedStorage } from './menu-seed';
import { heavyAt, SETTINGS_KEY } from './pinned-shoot';
import { chooseSetting, settingValue, startExercise, startYard } from './menu-flow';
import {
  boxes,
  expectedViews,
  expectMessagesClear,
  expectMirrorsClearControls,
  hudReady,
  locales,
  overlaps,
  settled,
  startFrozenReverse,
  startStraightReverse,
  type Size,
} from './layout-helpers';

/** The mirror-only drive: the cockpit takes the window, and the brief and counters stand in it clear of everything. */
async function expectMirrorsOnlyClear(
  page: Page,
  size: Size,
  { countsRun = true } = {},
): Promise<void> {
  const [cockpit] = await boxes(page.locator('.hud-cockpit'));
  expect(cockpit, 'the cockpit takes the whole window').toMatchObject({
    left: 0,
    top: 0,
    right: size.width,
    bottom: size.height,
  });
  const mirrors = await boxes(page.locator('.hud-mirror:not([hidden])'));
  const controls = await boxes(
    page.locator(
      '.ctl-wheel, .ctl-reset, .ctl-label, .ctl-gears, .ctl-lamp, .ctl-stop, .ctl-lever, .hud-legend',
    ),
  );
  const [pause] = await boxes(page.locator('.hud-action'));
  const [goal] = await boxes(page.locator('.hud-goal:not([hidden])'));
  const [counters] = await boxes(page.locator('.hud-counters'));
  if (pause === undefined || goal === undefined || (countsRun && counters === undefined)) {
    throw new Error('no pause button, brief or counters');
  }
  // a free yard counts nothing
  const counts = counters === undefined ? [] : [counters];
  const { right, left } = cockpit ?? { right: 0, left: 0 };
  const aspect = (right - left) / size.height;
  const halfWidth = (coneEdge(aspect, COCKPIT_FOV) * size.width) / 2;
  const halfHeight = (coneTop(COCKPIT_FOV) * size.height) / 2;
  const cone = {
    name: 'sight cone',
    left: size.width / 2 - halfWidth,
    right: size.width / 2 + halfWidth,
    top: size.height / 2 - halfHeight,
    bottom: size.height / 2 + halfHeight,
  };
  const readouts = await boxes(page.locator('.hud-gear, .hud-speed'));
  const against = (name: string, box: (typeof mirrors)[number], others: typeof mirrors) => {
    for (const o of others) expect(overlaps(box, o), `${name} overlaps ${o.name}`).toBe(false);
  };
  for (const m of mirrors)
    against('a mirror', m, [...controls, pause, goal, ...counts, ...readouts]);
  against('the brief', goal, [...controls, pause, ...counts, cone, ...readouts]);
  for (const c of counts) against('the counters', c, [...controls, pause, goal, cone]);
  for (const box of [goal, ...counts, pause]) {
    expect(box.left, `${box.name} on screen`).toBeGreaterThanOrEqual(0);
    expect(box.right, `${box.name} on screen`).toBeLessThanOrEqual(size.width);
    expect(box.bottom, `${box.name} on screen`).toBeLessThanOrEqual(size.height);
  }
}

for (const { id = 'straight-reverse', ...size } of [
  { width: 1366, height: 768 },
  { width: 1280, height: 585 },
  { width: 768, height: 1024 },
  // in portrait the brief stands under the sight cone
  { width: 768, height: 1024, id: 'coupling' as const },
]) {
  for (const { locale, messages } of locales) {
    test(`the mirror-only drive clears the controls and holds the brief at ${locale} ${size.width}x${size.height}${id === 'coupling' ? ' with the coupling card' : ''}`, async ({
      browser,
    }) => {
      test.slow();
      const context = await browser.newContext({ locale, viewport: size });
      try {
        const page = await context.newPage();
        await page.addInitScript((key) => {
          if (localStorage.getItem(key) === null) {
            localStorage.setItem(key, JSON.stringify({ version: 1, mirrorsOnly: true }));
          }
        }, SETTINGS_KEY);
        await page.goto('./');
        await startExercise(page, messages, id);
        await hudReady(page, { mirrorsOnly: true });
        // both messages fit at once here, so the two-message check holds
        await expect(page.locator('[data-hud="toastWrap"]')).not.toHaveAttribute('data-cue-yields');
        // Portrait has no room for the key legend beside the brief.
        if (size.width < size.height) await expect(page.locator('.hud-legend')).toBeHidden();
        await expectMirrorsClearControls(page, size);
        await expectMirrorsOnlyClear(page, size);
        await expectMessagesClear(page, messages.blockedTurntable, messages.goalInside);
        if (size.height < 700) {
          // A short screen's key list has no top-down pane to open in.
          await page.locator('[data-hud="keysToggle"]').click();
          await expect(page.locator('.hud-legend dl')).toBeVisible();
          const [list] = await boxes(page.locator('.hud-legend dl'));
          if (list === undefined) throw new Error('no key list');
          expect(list.left, 'key list on screen').toBeGreaterThanOrEqual(0);
          expect(list.top, 'key list on screen').toBeGreaterThanOrEqual(0);
          expect(list.right, 'key list on screen').toBeLessThanOrEqual(size.width);
          expect(list.bottom, 'key list on screen').toBeLessThanOrEqual(size.height);
          const others = await boxes(
            page.locator(
              '.hud-mirror:not([hidden]), .ctl-wheel, .ctl-gears, .ctl-stop, .ctl-lever, .hud-action',
            ),
          );
          for (const o of others)
            expect(overlaps(list, o), `key list overlaps ${o.name}`).toBe(false);
        }
      } finally {
        await context.close();
      }
    });
  }
}

// The default trailer's swap body gives the free yard a card, which floats in the cockpit here.
for (const size of [
  { width: 620, height: 774 },
  { width: 800, height: 585 },
  { width: 800, height: 820 },
  { width: 1366, height: 768 },
]) {
  for (const { locale, messages } of locales) {
    test(`the mirror-only free yard holds the swap-body card clear at ${locale} ${size.width}x${size.height}`, async ({
      browser,
    }) => {
      test.slow();
      const context = await browser.newContext({ locale, viewport: size });
      try {
        const page = await context.newPage();
        await page.goto('./');
        await startYard(page, messages, 'depot', { driveView: 'mirrors' });
        await expect(page.locator('.hud-goal [data-hud="uncouple"]')).toBeEnabled();
        await expect(page.locator('.hud-goal [data-step="lower"]')).toBeVisible();
        await expect
          .poll(() => page.locator('.hud-mirror:not([hidden])').count())
          .toBeGreaterThanOrEqual(2);
        await settled(page);
        await expectMirrorsClearControls(page, size);
        await expectMirrorsOnlyClear(page, size, { countsRun: false });
      } finally {
        await context.close();
      }
    });
  }
}

/** Where the class V mirror shows: wide and tall screens, the key legend open or folded away. */
const closeScreens = [
  { size: { width: 1920, height: 1080 }, folded: false },
  { size: { width: 1920, height: 1080 }, folded: true },
  { size: { width: 1080, height: 1920 }, folded: false },
];

for (const { size, folded } of closeScreens) {
  test(
    `the class V mirror sits above the right class II mirror at ${size.width}x${size.height} with the legend ${folded ? 'folded' : 'open'}, with the messages clear`,
    heavyAt('balanced'),
    async ({ browser }) => {
      test.slow();
      const context = await browser.newContext({ locale: 'en-US', viewport: size });
      try {
        const page = await context.newPage();
        await startFrozenReverse(page, en);
        if (folded) {
          const toggle = page.locator('[data-hud="keysToggle"]');
          await toggle.click();
          await expect(toggle).toHaveAttribute('aria-expanded', 'false');
          await expect(page.locator('.hud-legend dl')).toBeHidden();
          await hudReady(page);
        }
        const close = page.locator('[data-hud="close"]:not([hidden])');
        await expect(close).toHaveCount(1);
        const [closeBox] = await boxes(close);
        const [rightBox] = await boxes(page.locator('[data-hud="mirrorRight"]'));
        if (closeBox === undefined || rightBox === undefined) throw new Error('mirrors');
        expect(closeBox.right, 'right-aligned with class II').toBeCloseTo(rightBox.right, 0);
        expect(closeBox.bottom, 'above class II').toBeLessThanOrEqual(rightBox.top);
        await expectMirrorsClearControls(page, size);
        await expectMessagesClear(page, en.blockedTurntable, en.goalInside);
      } finally {
        await context.close();
      }
    },
  );
}

test('a short portrait cockpit keeps the messages clear of the open key legend', async ({
  page,
}) => {
  const size = { width: 840, height: 841 };
  await page.setViewportSize(size);
  await startStraightReverse(page, en);
  const toggle = page.locator('[data-hud="keysToggle"]');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.hud-legend dt.hud-legend-view').first()).toBeVisible();
  await settled(page);
  await expectMessagesClear(page, en.blockedTurntable, en.goalInside);
});

/** Laptop viewports where class IV shows beside the key legend as it opens; 1440x739 is the first of the tall ones to lose it if the legend grows. */
const laptops: { size: Size; locale: string; messages: typeof en | typeof de }[] = [
  ...[
    { width: 1536, height: 729 },
    { width: 1440, height: 765 },
    { width: 1470, height: 832 },
    { width: 1512, height: 788 },
    { width: 1280, height: 585 },
    { width: 1280, height: 739 },
  ].flatMap((size) => locales.map((l) => ({ size, ...l }))),
  { size: { width: 1440, height: 739 }, locale: 'de-DE', messages: de },
];

// From 740 px the legend opens to the full list, whose look-around row leaves class IV no room at 1280 wide.
for (const { locale, messages } of locales) {
  test(`class IV gives way to the full key legend with its look-around row at ${locale} 1280x740`, async ({
    browser,
  }) => {
    test.slow();
    const size = { width: 1280, height: 740 };
    const context = await browser.newContext({ locale, viewport: size });
    try {
      const page = await context.newPage();
      await startFrozenReverse(page, messages);
      await expect(page.locator('.hud-legend')).toContainText(messages.lookAround);
      await expect(page.locator('[data-hud^="wide"]:not([hidden])')).toHaveCount(0);
      await expectMirrorsClearControls(page, size);
      await expectMessagesClear(page, messages.blockedTurntable, messages.goalInside);
    } finally {
      await context.close();
    }
  });
}

for (const { size, locale, messages } of laptops) {
  test(`the class IV mirrors show beside the key legend at ${locale} ${size.width}x${size.height}`, async ({
    browser,
  }) => {
    test.slow();
    const context = await browser.newContext({ locale, viewport: size });
    try {
      const page = await context.newPage();
      await startFrozenReverse(page, messages);
      await expect(page.locator('[data-hud^="wide"]:not([hidden])')).toHaveCount(2);
      // Too small to leave class V room above class II.
      if (size.width === 1536 && size.height === 729) {
        await expect(page.locator('[data-hud="close"]:not([hidden])')).toHaveCount(0);
      }
      await expectMirrorsClearControls(page, size);
      await expectMessagesClear(page, messages.blockedTurntable, messages.goalInside);
    } finally {
      await context.close();
    }
  });
}

// The same legend on High, which also offers look-around.
for (const { size, locale, messages } of [
  { size: { width: 1440, height: 739 }, locale: 'de-DE', messages: de },
  { size: { width: 1536, height: 729 }, locale: 'en-US', messages: en },
]) {
  test(`the class IV mirrors show beside the legend with its look-around row on High at ${locale} ${size.width}x${size.height}`, async ({
    browser,
  }) => {
    test.slow();
    const context = await browser.newContext({ locale, viewport: size });
    try {
      const page = await context.newPage();
      await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
        SETTINGS_KEY,
        JSON.stringify({ version: 1, graphics: 'high' }),
      ] as const);
      await startFrozenReverse(page, messages);
      await expect(page.locator('.hud-legend')).toContainText(messages.lookAround);
      await expect(page.locator('[data-hud^="wide"]:not([hidden])')).toHaveCount(2);
      await expectMirrorsClearControls(page, size);
      await expectMessagesClear(page, messages.blockedTurntable, messages.goalInside);
    } finally {
      await context.close();
    }
  });
}

test('the wide-angle mirrors setting hides class IV, gives class II its full size and persists', async ({
  browser,
}) => {
  test.slow();
  const size = { width: 1536, height: 729 };
  const context = await browser.newContext({ locale: 'en-US', viewport: size });
  try {
    const page = await context.newPage();
    const wide = page.locator('[data-hud^="wide"]:not([hidden])');
    const left = async () => {
      const [b] = await boxes(page.locator('[data-hud="mirrorLeft"]'));
      return b === undefined ? undefined : { width: b.right - b.left, height: b.bottom - b.top };
    };

    await startStraightReverse(page, en);
    await expect(wide).toHaveCount(2);
    const withWide = await left();

    await page.goto('./');
    await chooseSetting(page, en, 'wideMirrors', 'off');
    await page.reload();
    await expect.poll(() => settingValue(page, en, 'wideMirrors')).toBe('off');
    await startExercise(page, en, 'straight-reverse');
    await hudReady(page);
    await expect(wide).toHaveCount(0);
    const plain = (await expectedViews(page, NO_INSETS, false)).mirrorLeft;
    const without = await left();
    if (plain === null || withWide === undefined || without === undefined)
      throw new Error('mirror');
    expect(Math.abs(without.width - plain.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(without.height - plain.height)).toBeLessThanOrEqual(1);
    expect(without.height).toBeGreaterThan(withWide.height);

    await page.goto('./');
    await chooseSetting(page, en, 'wideMirrors', 'on');
    await startExercise(page, en, 'straight-reverse');
    await hudReady(page);
    await expect(wide).toHaveCount(2);
  } finally {
    await context.close();
  }
});

test(
  "the wide-angle mirrors option in the pause sheet changes the running drive's layout",
  heavyAt('low'),
  async ({ browser }) => {
    test.slow();
    const context = await browser.newContext({
      locale: 'en-US',
      // Class II only grows without class IV where the screen is tight: not at 1920x1080.
      viewport: { width: 1536, height: 729 },
    });
    try {
      const page = await context.newPage();
      await seedStorage(page, { settings: { graphics: 'low' } });
      await page.goto('./');
      await startExercise(page, en, 'straight-reverse');
      await hudReady(page, { exact: false });
      const wide = page.locator('[data-hud^="wide"]:not([hidden])');
      const mirror = page.locator('[data-hud="mirrorLeft"]');
      const height = async () => {
        const [b] = await boxes(mirror);
        if (b === undefined) throw new Error('mirror');
        return b.bottom - b.top;
      };
      await expect(wide).toHaveCount(2);
      const withWide = await height();

      await page.getByRole('button', { name: en.pause }).click();
      const sheet = page.getByRole('dialog', { name: en.paused });
      await sheet.getByRole('button', { name: en.settings }).click();
      const mirrors = sheet.getByRole('radiogroup', { name: en.wideMirrors });
      await mirrors.getByRole('radio', { name: en.settingOff }).check();
      await expect(wide).toHaveCount(0);
      await expect.poll(height).toBeGreaterThan(withWide);

      await mirrors.getByRole('radio', { name: en.settingOn }).check();
      await expect(wide).toHaveCount(2);
      await expect.poll(height).toBe(withWide);

      await mirrors.getByRole('radio', { name: en.settingOff }).check();
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();
      await expect(wide).toHaveCount(0);
      await expect.poll(height).toBeGreaterThan(withWide);
    } finally {
      await context.close();
    }
  },
);

test(
  'a paused mirror-only drive redraws the mirrors when the pause sheet changes the wide-angle option',
  heavyAt('low'),
  async ({ browser }) => {
    test.slow();
    const context = await browser.newContext({
      locale: 'en-US',
      // A mirror-only drive shows class IV, and drops it, only at some sizes.
      viewport: { width: 1600, height: 900 },
    });
    try {
      const page = await context.newPage();
      await seedStorage(page, { settings: { graphics: 'low' } });
      await page.goto('./');
      await startExercise(page, en, 'straight-reverse', { driveView: 'mirrors' });
      await hudReady(page, { exact: false, mirrorsOnly: true });
      const wide = page.locator('[data-hud^="wide"]:not([hidden])');
      await expect(wide).toHaveCount(2);
      const [old] = await boxes(page.locator('[data-hud="wideLeft"]'));
      if (old === undefined) throw new Error('wideLeft');
      const clip = {
        x: old.left,
        y: old.top,
        width: old.right - old.left,
        height: old.bottom - old.top,
      };
      // The bare canvas under the class IV mirror, with the chrome and the sheet hidden.
      const bare = async () => {
        await page.addStyleTag({
          content: '.hud, .ctl, [class^="ctl-"], .pause { visibility: hidden !important }',
        });
        try {
          return (await page.screenshot({ clip })).toString('base64');
        } finally {
          await page.evaluate(() => document.head.lastElementChild?.remove());
        }
      };
      await page.getByRole('button', { name: en.pause }).click();
      const sheet = page.getByRole('dialog', { name: en.paused });
      await sheet.getByRole('button', { name: en.settings }).click();
      // The baseline is taken under the open sheet, where nothing redraws unless the layout marks it.
      const before = await bare();
      expect(await bare()).toBe(before);
      await sheet
        .getByRole('radiogroup', { name: en.wideMirrors })
        .getByRole('radio', { name: en.settingOff })
        .check();
      await expect(wide).toHaveCount(0);
      await expect.poll(bare).not.toBe(before);
    } finally {
      await context.close();
    }
  },
);
