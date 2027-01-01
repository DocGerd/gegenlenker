import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { exerciseEntry, startEntry, startExercise, startYard, yardEntry } from './menu-flow';
import {
  boxes,
  hudReady,
  locales,
  overlaps,
  settled,
  startFreeYard,
  startFrozenReverse,
} from './layout-helpers';

const starts = [
  { name: 'exercise', entry: exerciseEntry('straight-reverse') },
  { name: 'yard', entry: yardEntry('depot') },
];

for (const start of starts) {
  test(`the ${start.name} top view stays compact at 1366x768`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('./');
    await startEntry(page, en, start.entry);

    // a hidden button measures at the top: count the shown ones, in the outside view with its free camera too
    const buttons = page.locator('.hud-toolbar button:visible');
    await expect(buttons.first()).toBeVisible();
    const rows = async (): Promise<number> =>
      new Set((await boxes(buttons)).map((b) => Math.round(b.top))).size;
    expect(await rows()).toBeLessThanOrEqual(2);
    await page.keyboard.press('o');
    await expect(page.locator('[data-hud="freeCamera"]')).toBeVisible();
    expect(await rows(), 'outside view').toBeLessThanOrEqual(2);
    await page.keyboard.press('f');

    await expect(page.locator('.hud-info')).toBeVisible();
    const [info] = await boxes(page.locator('.hud-info'));
    expect(info?.bottom).toBeLessThan(768 / 2);
  });
}

test('the two gauges stay equally wide in German', async ({ browser }) => {
  const context = await browser.newContext({
    locale: 'de-DE',
    viewport: { width: 1366, height: 768 },
  });
  const page = await context.newPage();
  await page.goto('./');
  await startExercise(page, de, 'straight-reverse');

  await hudReady(page);
  const widths = (await boxes(page.locator('.hud-gauge'))).map((b) => b.right - b.left);
  expect(widths).toHaveLength(2);
  expect(widths[0]).toBeCloseTo(widths[1] ?? 0, 0);
  await context.close();
});

test('the goal cue keeps its distance out of the live region', async ({ page }) => {
  await page.goto('./');
  await startExercise(page, en, 'straight-reverse');
  // The distance changes every 0.1 m; only the state span may be announced.
  const parts = page.locator(
    '[data-hud="toastWrap"][aria-live="polite"] [data-hud="goalCue"] > span',
  );
  await expect(parts).toHaveCount(2);
  await expect(parts.nth(0)).toHaveAttribute('aria-hidden', 'true');
  await expect(parts.nth(1)).not.toHaveAttribute('aria-hidden', /.*/);
});

/** Below 700 px the counters stand beside the angle gauges instead of under them. */
const counterSizes = [
  { width: 1280, height: 585 },
  { width: 1280, height: 649 },
  { width: 1350, height: 600 },
];

for (const { locale, messages } of locales) {
  for (const touch of [false, true]) {
    for (const size of counterSizes) {
      test(`the counters stand beside the angle gauges at ${locale} ${size.width}x${size.height} with ${touch ? 'touch' : 'a mouse'}`, async ({
        browser,
      }) => {
        const context = await browser.newContext({
          locale,
          viewport: size,
          ...(touch ? { hasTouch: true, isMobile: true } : {}),
        });
        try {
          const page = await context.newPage();
          await startFrozenReverse(page, messages);
          await settled(page);
          const [gauges] = await boxes(page.locator('.hud-gauges'));
          const [counters] = await boxes(page.locator('.hud-counters'));
          expect(counters?.top).toBeCloseTo(gauges?.top ?? NaN, 0);
          const overflow = await page
            .locator('.hud-gauge .hud-label')
            .evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth));
          expect(overflow, 'a gauge label sticks out').toEqual([0, 0]);
        } finally {
          await context.close();
        }
      });
    }
  }
}

/** Per gauge label: the line breaks that fall inside a word, other than at a soft hyphen, and how often it wraps. */
async function gaugeLabelBreaks(page: Page): Promise<{ bad: string[]; wraps: number }[]> {
  const labels = page.locator('.hud-gauge .hud-label');
  await expect(labels).toHaveCount(2);
  return labels.evaluateAll((els) =>
    els.map((el) => {
      const bad: string[] = [];
      let wraps = 0;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? '';
        let last: { char: number; top: number } | undefined;
        for (let i = 0; i < text.length; i++) {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          // the first character after a soft-hyphen break reports the hyphen glyph first
          const rect = [...range.getClientRects()].filter((r) => r.width > 0).at(-1);
          if (!rect || text[i] === ' ') continue;
          if (last && rect.top - last.top > 2) {
            wraps++;
            const at = text[last.char];
            const next = text[last.char + 1];
            if (at !== '\u00AD' && next !== '\u00AD' && next !== ' ') {
              bad.push(`${text.slice(0, i)}|${text.slice(i)}`);
            }
          }
          last = { char: i, top: rect.top };
        }
      }
      return { bad, wraps };
    }),
  );
}

/** A gauge label that wraps breaks only at a space or a soft hyphen, never mid-word without a hyphen. */
for (const size of [
  { width: 1280, height: 585 },
  { width: 1366, height: 640 },
]) {
  test(`the German gauge labels break only at a space or a soft hyphen at ${size.width}x${size.height}`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ locale: 'de-DE', viewport: size });
    try {
      const page = await context.newPage();
      await startFrozenReverse(page, de);
      await settled(page);
      const breaks = await gaugeLabelBreaks(page);
      // A label that fits on one line would pass vacuously: pick a size where it wraps.
      expect(
        breaks.map((b) => b.wraps > 0),
        'a gauge label no longer wraps at this size',
      ).toEqual([true, true]);
      expect(
        breaks.map((b) => b.bad),
        'a gauge label breaks inside a syllable',
      ).toEqual([[], []]);
    } finally {
      await context.close();
    }
  });
}

/** The smallest supported landscape sizes, where the gauge labels are tightest. */
for (const { locale, messages } of locales) {
  for (const size of [
    { width: 800, height: 585 },
    { width: 800, height: 720 },
    { width: 900, height: 600 },
    { width: 1024, height: 600 },
    { width: 1280, height: 585 },
  ]) {
    test(`the gauge labels do not break mid-word at ${locale} ${size.width}x${size.height}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ locale, viewport: size });
      try {
        const page = await context.newPage();
        await startFrozenReverse(page, messages);
        await settled(page);
        const breaks = await gaugeLabelBreaks(page);
        expect(
          breaks.map((b) => b.bad),
          'a gauge label breaks inside a word',
        ).toEqual([[], []]);
      } finally {
        await context.close();
      }
    });
  }
}

for (const { locale, messages } of locales) {
  test(`a wrapped view control rounds the ends of each row at ${locale} 800x649`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ locale, viewport: { width: 800, height: 649 } });
    try {
      const page = await context.newPage();
      await page.goto('./');
      // without a swap body's card the view row stands beside the pause button, where it wraps
      await startYard(page, messages, 'depot', { trailer: 'hueffermann-hpa-24-81-l' });
      await expect(page.locator('.ctl-wheel')).toBeVisible();
      await expect(page.locator('.hud-segment').last()).toBeVisible();
      await settled(page);
      const segmentRows = () =>
        page.locator('.hud-segment').evaluateAll((els) => {
          const byRow = new Map<number, { left: string[]; right: string[] }[]>();
          for (const el of els) {
            const style = getComputedStyle(el);
            const top = el.getBoundingClientRect().top;
            const row = byRow.get(top) ?? [];
            row.push({
              left: [style.borderTopLeftRadius, style.borderBottomLeftRadius],
              right: [style.borderTopRightRadius, style.borderBottomRightRadius],
            });
            byRow.set(top, row);
          }
          return [...byRow.values()];
        });
      const expectEndsRounded = (rows: Awaited<ReturnType<typeof segmentRows>>) => {
        for (const row of rows) {
          row.forEach((seg, i) => {
            const round = (corners: string[], rounded: boolean) =>
              expect(corners.every((c) => parseFloat(c) > 0) === rounded).toBe(true);
            round(seg.left, i === 0);
            round(seg.right, i === row.length - 1);
          });
        }
      };
      const wrapped = await segmentRows();
      expect(wrapped.length, 'the view control wraps').toBeGreaterThan(1);
      expectEndsRounded(wrapped);
      // The rows re-sync on a live resize, not only at the first layout.
      await page.setViewportSize({ width: 1280, height: 649 });
      await expect.poll(async () => (await segmentRows()).length).toBe(1);
      expectEndsRounded(await segmentRows());
    } finally {
      await context.close();
    }
  });
}

// The default trailer carries a swap body, so a free yard has a card for its steps.
for (const { locale, messages } of locales) {
  for (const size of [
    { width: 620, height: 774 },
    { width: 800, height: 585 },
    { width: 800, height: 820 },
    { width: 1366, height: 768 },
  ]) {
    test(`the free yard's swap-body card stands clear at ${locale} ${size.width}x${size.height}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ locale, viewport: size });
      try {
        const page = await context.newPage();
        await startFreeYard(page, messages);
        const button = page.locator('.hud-goal [data-hud="uncouple"]');
        await expect(button).toBeEnabled();
        const name = page.locator('.hud-goal [data-step="lower"]');
        await expect(name).toBeVisible();
        const [card] = await boxes(page.locator('.hud-goal'));
        if (card === undefined) throw new Error('no card');
        for (const inside of [...(await boxes(button)), ...(await boxes(name))]) {
          expect(inside.left, inside.name).toBeGreaterThanOrEqual(card.left);
          expect(inside.right, inside.name).toBeLessThanOrEqual(card.right);
          expect(inside.bottom, inside.name).toBeLessThanOrEqual(card.bottom);
        }
        const others = await boxes(
          page.locator(
            '.hud-action, .hud-toolbar .hud-toggle:visible, .hud-gauge:visible, .hud-mirror:not([hidden]), .hud-legend:visible, .ctl-wheel, .ctl-reset, .ctl-label, .ctl-gears, .ctl-lamp, .ctl-stop, .ctl-lever',
          ),
        );
        for (const o of others)
          expect(overlaps(card, o), `the card overlaps ${o.name}`).toBe(false);
        expect(card.left).toBeGreaterThanOrEqual(0);
        expect(card.top).toBeGreaterThanOrEqual(0);
        expect(card.right).toBeLessThanOrEqual(size.width);
      } finally {
        await context.close();
      }
    });
  }
}
