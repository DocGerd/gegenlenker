import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { startExercise } from './menu-flow';
import { SETTINGS_KEY } from './pinned-shoot';
import { boxes, expectMessagesClear, hudReady, overlaps } from './layout-helpers';

/** The mirror-only band's counters widen with the run time, which stands still before the first input. */
async function widenTime(page: Page): Promise<void> {
  const time = page.locator('[data-hud="time"]');
  await time.evaluate((el) => {
    el.textContent = el.textContent.replace(/^\d+/, '100');
  });
  await expect(time).toHaveText(/^100\D/);
}

/** The mirror-only band's readouts and counters stay inside it, clear of the brief and the controls beside it. */
async function expectBandHolds(page: Page, height: number, safeBottom: number): Promise<void> {
  const [band] = await boxes(page.locator('.hud-band'));
  const held = await boxes(page.locator('.hud-gear, .hud-speed, .hud-counters'));
  const around = await boxes(page.locator('.hud-goal:not([hidden]), .ctl-gears, .ctl-lever'));
  expect(held).toHaveLength(3);
  expect(around).toHaveLength(3);
  for (const b of held) {
    expect(b.top, `${b.name} below the band's top`).toBeGreaterThanOrEqual(band?.top ?? Infinity);
    expect(b.bottom, `${b.name} above the bottom inset`).toBeLessThanOrEqual(height - safeBottom);
    for (const o of around) expect(overlaps(b, o), `${b.name} overlaps ${o.name}`).toBe(false);
  }
}

const insets = { top: 24, left: 48, bottom: 20, right: 48 };

/**
 * `slot`: a mirror-only drive, and where it puts the messages; `mirrorsOnly`: one without that
 * claim; `keysOpen`: the key legend's chevron starts open.
 */
const insetSizes: {
  width: number;
  height: number;
  slot?: 'between the mirrors';
  mirrorsOnly?: boolean;
  keysOpen?: boolean;
}[] = [
  { width: 1280, height: 720 },
  { width: 1024, height: 600 },
  { width: 900, height: 649 },
  { width: 768, height: 1024 },
  { width: 860, height: 860, keysOpen: true },
  // in portrait too its cockpit starts at the screen's top edge
  { width: 820, height: 1180, slot: 'between the mirrors' },
  // the narrowest and shortest supported landscape: the band's readouts and counters share one row only when wide enough
  { width: 800, height: 585, mirrorsOnly: true },
];

for (const { slot, mirrorsOnly: bare = false, keysOpen = false, ...size } of insetSizes) {
  const mirrorsOnly = slot !== undefined || bare;
  const screen = mirrorsOnly ? 'mirror-only drive' : 'drive screen';
  test(`the ${screen} stays inside the safe area at ${size.width}x${size.height}`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ locale: 'en-US', viewport: size });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
    if (mirrorsOnly) {
      await page.addInitScript((key) => {
        localStorage.setItem(key, JSON.stringify({ version: 1, mirrorsOnly: true }));
      }, SETTINGS_KEY);
    }
    await page.goto('./');
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--safe-left'),
        ),
      )
      .toBe(`${insets.left}px`);
    await startExercise(page, en, 'straight-reverse');
    await hudReady(page, { insets, mirrorsOnly });
    if (mirrorsOnly) {
      await widenTime(page);
      await expectBandHolds(page, size.height, insets.bottom);
    }
    if (keysOpen) {
      await expect(page.locator('[data-hud="keysToggle"]')).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    }

    const landscape = size.width >= size.height;
    const placed = await boxes(
      page.locator(
        [
          '.ctl-wheel, .ctl-reset, .ctl-label, .ctl-gears, .ctl-lamp, .ctl-stop, .ctl-lever',
          // the mirror-only drive hides the gauges with the top-down pane, and in portrait the key legend
          `.hud-action, .hud-goal:not([hidden]), ${mirrorsOnly ? '' : '.hud-gauge, '}.hud-counters`,
          ...(mirrorsOnly && !landscape ? [] : ['.hud-legend']),
          '.hud-gear, .hud-speed, .hud-cockpit > .hud-view-label, .hud-mirror:not([hidden])',
        ].join(', '),
      ),
    );
    expect(placed.length).toBeGreaterThan(0);
    for (const b of placed) {
      const at = `${b.name} in the safe area`;
      expect(b.left, at).toBeGreaterThanOrEqual(insets.left);
      expect(b.right, at).toBeLessThanOrEqual(size.width - insets.right);
      expect(b.bottom, at).toBeLessThanOrEqual(size.height - insets.bottom);
    }
    const topEdge = await boxes(
      page.locator('.hud-action, .hud-goal:not([hidden]), .hud-cockpit > .hud-view-label'),
    );
    for (const b of topEdge) {
      // In portrait the cockpit label sits mid-screen under a top view, whose panels alone reach the top edge.
      if (landscape || mirrorsOnly || !b.name.includes('view-label')) {
        expect(b.top, `${b.name} below the top inset`).toBeGreaterThanOrEqual(insets.top);
      }
    }

    const mirrors = await boxes(page.locator('.hud-mirror:not([hidden])'));
    const controls = await boxes(
      page.locator(
        '.ctl-wheel, .ctl-reset, .ctl-label, .ctl-gears, .ctl-lamp, .ctl-stop, .ctl-lever, .hud-legend',
      ),
    );
    for (const m of mirrors) {
      for (const c of controls) {
        expect(overlaps(m, c), `${c.name} overlaps a mirror`).toBe(false);
      }
    }

    const wrap = page.locator('[data-hud="toastWrap"]');
    await expect(wrap).not.toHaveAttribute('data-cue-yields');
    await expectMessagesClear(page, en.blockedTurntable, en.goalInside);
    // the toast stands inside the wrap, which keeps clear of the safe area
    const messages = await boxes(
      page.locator(
        '[data-hud="toastWrap"], [data-hud="toast"]:visible, [data-hud="goalCue"]:visible',
      ),
    );
    for (const b of messages) {
      const at = `${b.name} in the safe area`;
      expect(b.left, at).toBeGreaterThanOrEqual(insets.left);
      expect(b.right, at).toBeLessThanOrEqual(size.width - insets.right);
      expect(b.top, `${b.name} below the top inset`).toBeGreaterThanOrEqual(insets.top);
    }
    await context.close();
  });
}

test('the goal cue yields to the toast in a mirror-only drive too narrow for both, at 620x640', async ({
  browser,
}) => {
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 620, height: 640 },
  });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
    await page.addInitScript((key) => {
      localStorage.setItem(key, JSON.stringify({ version: 1, mirrorsOnly: true }));
    }, SETTINGS_KEY);
    await page.goto('./');
    await startExercise(page, en, 'straight-reverse');
    await hudReady(page, { insets, mirrorsOnly: true });
    await expect(page.locator('[data-hud="toastWrap"]')).toHaveAttribute('data-cue-yields');
    await expectMessagesClear(page, en.blockedTurntable, en.goalInside);
  } finally {
    await context.close();
  }
});

test('the longest German toast fits the narrowest pane column, inside the safe area, at 800x585', async ({
  browser,
}) => {
  const size = { width: 800, height: 585 };
  const context = await browser.newContext({ locale: 'de-DE', viewport: size });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
    await page.goto('./');
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--safe-left'),
        ),
      )
      .toBe(`${insets.left}px`);
    await startExercise(page, de, 'straight-reverse');
    await hudReady(page, { insets });
    const [column] = await boxes(page.locator('[data-hud="toastWrap"]'));
    const [pane] = await boxes(page.locator('.hud-topdown'));
    expect(column?.left, 'the messages in the top-down pane').toBeGreaterThanOrEqual(
      pane?.left ?? Infinity,
    );
    await expectMessagesClear(page, de.blockedTurntable, de.goalInside);
    const messages = await boxes(
      page.locator('[data-hud="toast"]:visible, [data-hud="goalCue"]:visible'),
    );
    for (const b of messages) {
      expect(b.right, `${b.name} in the safe area`).toBeLessThanOrEqual(size.width - insets.right);
    }
  } finally {
    await context.close();
  }
});

/**
 * The mirror-only band: German at the narrowest and shortest landscape, the notch insets at 768x1024, and a
 * small tablet with a portrait tablet's own insets (a status bar and a home indicator, none at the sides).
 */
const bandScreens = [
  { locale: 'de-DE', messages: de, size: { width: 800, height: 585 }, safe: insets },
  { locale: 'en-US', messages: en, size: { width: 768, height: 1024 }, safe: insets },
  { locale: 'de-DE', messages: de, size: { width: 768, height: 1024 }, safe: insets },
  {
    locale: 'de-DE',
    messages: de,
    size: { width: 600, height: 960 },
    safe: { top: 24, left: 0, bottom: 20, right: 0 },
  },
];

for (const { locale, messages, size, safe } of bandScreens) {
  test(`the mirror-only band holds the readouts and the counters at ${locale} ${size.width}x${size.height}`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ locale, viewport: size });
    try {
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: safe });
      await page.addInitScript((key) => {
        localStorage.setItem(key, JSON.stringify({ version: 1, mirrorsOnly: true }));
      }, SETTINGS_KEY);
      await page.goto('./');
      await expect
        .poll(() =>
          page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom'),
          ),
        )
        .toBe(`${safe.bottom}px`);
      await startExercise(page, messages, 'straight-reverse');
      await hudReady(page, { insets: safe, mirrorsOnly: true });
      await widenTime(page);
      await expectBandHolds(page, size.height, safe.bottom);
    } finally {
      await context.close();
    }
  });
}
