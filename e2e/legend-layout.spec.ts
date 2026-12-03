import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { en } from '../src/i18n/en';
import { startExercise } from './menu-flow';
import {
  boxes,
  expectMessagesClear,
  expectMirrorsClearControls,
  handle,
  hudReady,
  locales,
  overlaps,
  settled,
  startFreeYard,
  startFrozenReverse,
  startStraightReverse,
} from './layout-helpers';

test('the key legend folds away and stays folded in the next run', async ({ page }) => {
  await page.goto('./');
  await startExercise(page, en, 'straight-reverse');
  const toggle = page.locator('[data-hud="keysToggle"]');
  await expect(page.locator('.hud-legend dl')).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.hud-legend dl')).toBeHidden();

  await page.reload();
  await startExercise(page, en, 'straight-reverse');
  await expect(page.locator('.hud-legend dl')).toBeHidden();
  await expect(toggle).toBeVisible();
});

test('a short cockpit opens the key legend to the drive keys, and the chevron shows the rest', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startStraightReverse(page, en);
  const toggle = page.locator('[data-hud="keysToggle"]');
  const rows = page.locator('.hud-legend dt');
  const view = page.locator('.hud-legend dt.hud-legend-view');
  await expect(view.first()).toBeHidden();
  await expect(rows.filter({ visible: true })).toHaveCount(5);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const box = await toggle.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(24);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(view.first()).toBeVisible();
  await settled(page);
  await expectMirrorsClearControls(page, { width: 1280, height: 720 });
  await toggle.click();
  await expect(view.first()).toBeHidden();
});

test('below 700 px the brief collapses on the first drive input and the key legend is an overlay', async ({
  page,
}) => {
  const size = { width: 1280, height: 585 };
  await page.setViewportSize(size);
  await startStraightReverse(page, en);
  const brief = page.locator('.hud-goal-brief');
  const briefToggle = page.locator('[data-hud="briefToggle"]');
  const keysToggle = page.locator('[data-hud="keysToggle"]');
  const list = page.locator('.hud-legend dl');

  await expect(brief).toBeVisible();
  await expect(briefToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(list).toBeHidden();
  await expect(keysToggle).toHaveAttribute('aria-expanded', 'false');
  await settled(page);
  await expectMirrorsClearControls(page, size);
  const closed = await boxes(page.locator('.hud-legend'));

  // Open or closed, the legend is its toggle: the mirrors do not move for the list.
  await keysToggle.click();
  await expect(list).toBeVisible();
  await expect(keysToggle).toHaveAttribute('aria-expanded', 'true');
  await settled(page);
  expect(await boxes(page.locator('.hud-legend'))).toEqual(closed);
  await expectMirrorsClearControls(page, size);
  for (const other of [size, { width: 1024, height: 690 }, { width: 800, height: 600 }, size]) {
    await page.setViewportSize(other);
    await expect
      .poll(async () => (await boxes(page.locator('.hud-topdown')))[0])
      .toMatchObject({ right: other.width, bottom: other.height });
    await settled(page);
    await expect.poll(() => overlayTrouble(page, KEY_LIST)).toEqual([]);
  }
  await keysToggle.click();
  await expect(list).toBeHidden();

  // The first drive input collapses the brief, also after a taller window in between; the task row takes its place.
  await expect(page.locator('.hud-goal-tasks')).toBeHidden();
  await page.keyboard.press('4');
  await expect(brief).toBeHidden();
  await expect(briefToggle).toHaveAttribute('aria-expanded', 'false');
  const open = page.locator('.hud-goal-tasks li:not([hidden])');
  await expect(open.first()).toHaveText(en.taskPosition);
  await expect(open.last()).toHaveText(en.taskStop);
  await expect(open.first()).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(briefToggle).toBeHidden();
  await expect(brief).toBeVisible();
  await page.setViewportSize(size);
  await expect(briefToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(brief).toBeHidden();
  await settled(page);
  await expectMirrorsClearControls(page, size);
  await briefToggle.click();
  await expect(brief).toBeVisible();
  await expect(briefToggle).toHaveAttribute('aria-expanded', 'true');

  // A later control change closes an open list.
  await page.keyboard.down('w');
  await page.waitForTimeout(300);
  await page.keyboard.up('w');
  await keysToggle.click();
  await expect(list).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(list).toBeVisible();
  await expect(brief).toBeVisible();
  await page.keyboard.down('a');
  await expect(list).toBeHidden();
  await page.keyboard.up('a');
  await expect(keysToggle).toHaveAttribute('aria-expanded', 'false');
});

for (const [height, short] of [
  [699, true],
  [700, false],
] as const) {
  test(`the brief and the key legend ${short ? 'collapse' : 'stay as they are'} at 1280x${String(height)}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height });
    await startStraightReverse(page, en);
    await expect(page.locator('[data-hud="briefToggle"]')).toBeVisible({ visible: short });
    await expect(page.locator('.hud-legend[data-overlay]')).toHaveCount(short ? 1 : 0);
    await expect(page.locator('.hud-topdown[data-short]')).toHaveCount(short ? 1 : 0);
    await page.keyboard.press('4');
    await expect(page.locator('.hud-goal-brief')).toBeVisible({ visible: !short });
  });
}

for (const [height, openFull] of [
  [739, false],
  [740, true],
] as const) {
  test(`the key legend opens to ${openFull ? 'the full list' : 'the drive keys'} at 1280x${String(height)}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height });
    await startFrozenReverse(page, en);
    await expect(page.locator('.hud-legend dt.hud-legend-view').first()).toBeVisible({
      visible: openFull,
    });
  });
}

const KEY_LIST = '.hud-legend dl';
const AID_LIST = '[data-hud="aidLegend"]';

/**
 * What an open overlay, or the aid legend in the panels' flow, leaves or covers: it stands in the top-down pane, clear of the
 * mirrors, the controls, the divider and the toolbar. Taller than its room, it scrolls: its first item
 * shows whole and every item can be scrolled into view.
 */
async function overlayTrouble(page: Page, sel: string): Promise<string[]> {
  const list = page.locator(sel);
  const [box] = await boxes(list);
  const [pane] = await boxes(page.locator('.hud-topdown'));
  if (box === undefined || pane === undefined) return ['no list or no pane'];
  const inside =
    box.left >= pane.left &&
    box.right <= pane.right &&
    box.top >= pane.top &&
    box.bottom <= pane.bottom;
  const scroll = await list.evaluate((el) => {
    const style = getComputedStyle(el);
    const scrollable = /auto|scroll/.test(style.overflowY) && style.pointerEvents !== 'none';
    const from = el.scrollTop;
    // Whole within the padding box, at the current scroll.
    const whole = (item: Element): boolean => {
      const top = el.getBoundingClientRect().top + el.clientTop;
      const r = item.getBoundingClientRect();
      return r.top >= top - 0.5 && r.bottom <= top + el.clientHeight + 0.5;
    };
    el.scrollTop = 0;
    const items = [...el.children].filter((item) => item.getClientRects().length > 0);
    const first = items[0] !== undefined && whole(items[0]);
    // Scrolled down to its bottom, an item shows whole, or from there up if it is taller than the view.
    const unreachable = items.flatMap((item, i) => {
      const view = el.getBoundingClientRect().top + el.clientTop + el.clientHeight;
      el.scrollTop += Math.max(0, item.getBoundingClientRect().bottom - view);
      const r = item.getBoundingClientRect();
      const reached =
        whole(item) || (r.height > el.clientHeight && Math.abs(r.bottom - view) <= 0.5);
      return reached ? [] : [`item ${String(i + 1)} out of reach`];
    });
    el.scrollTop = from;
    return {
      clipped: el.scrollHeight > el.clientHeight,
      scrollable,
      first,
      unreachable: [
        ...unreachable,
        ...(el.scrollWidth > el.clientWidth ? ['cut at the side'] : []),
      ],
    };
  });
  const others = await boxes(
    page.locator(
      [
        '.hud-mirror:not([hidden]), .ctl-stop, .ctl-lever, .hud-action',
        '.hud-split:not([hidden]) .hud-split-handle, .hud-split:not([hidden]) .hud-split-reset',
        '.hud-toolbar .hud-toggle, [data-hud="freeCamera"]:visible',
      ].join(', '),
    ),
  );
  return [
    ...(inside ? [] : ['outside the top-down pane']),
    ...(scroll.clipped && !scroll.scrollable ? ['clipped and not scrollable'] : []),
    ...(scroll.first ? [] : ['first item cut']),
    ...scroll.unreachable,
    ...others.filter((o) => overlaps(box, o)).map((o) => o.name),
  ];
}

const aidToggle = (page: Page) => page.locator('[data-hud="aidLegendToggle"]');
const keysToggle = (page: Page) => page.locator('[data-hud="keysToggle"]');

test('below 700 px the aid legend opens over the top view, one overlay at a time, and closes on the next control input', async ({
  page,
}) => {
  const size = { width: 1280, height: 585 };
  await page.setViewportSize(size);
  await startStraightReverse(page, en);
  const list = page.locator(AID_LIST);
  const keys = page.locator(KEY_LIST);
  const frame = async () => ({
    info: await boxes(page.locator('.hud-info')),
    toggles: await boxes(page.locator('.hud-toolbar .hud-toggle')),
    min: await handle(page).getAttribute('aria-valuemin'),
    max: await handle(page).getAttribute('aria-valuemax'),
  });

  await expect(list).toBeHidden();
  await expect(aidToggle(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(handle(page)).toBeVisible();
  await settled(page);
  const closed = await frame();

  // Open or closed, the legend stands out of the flow: the panels and the divider do not move for it.
  await aidToggle(page).click();
  await expect(list).toBeVisible();
  await expect(aidToggle(page)).toHaveAttribute('aria-expanded', 'true');
  await settled(page);
  expect(await frame()).toEqual(closed);
  await expect.poll(() => overlayTrouble(page, AID_LIST)).toEqual([]);
  // It paints over the info row, not under it.
  // The HUD takes no pointer events, so let the list, or `elementFromPoint` skips it.
  const covered = await list.evaluate((el) => {
    if (!(el instanceof HTMLElement)) throw new Error('no legend');
    el.style.pointerEvents = 'auto';
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    el.style.pointerEvents = '';
    return top !== null && el.contains(top);
  });
  expect(covered, 'the legend is painted under another element').toBe(true);
  await page.waitForTimeout(1000);
  await expect(list).toBeVisible();

  // One overlay at a time.
  await keysToggle(page).click();
  await expect(keys).toBeVisible();
  await expect(list).toBeHidden();
  await expect(aidToggle(page)).toHaveAttribute('aria-expanded', 'false');
  await aidToggle(page).click();
  await expect(list).toBeVisible();
  await expect(keys).toBeHidden();
  await expect(keysToggle(page)).toHaveAttribute('aria-expanded', 'false');

  // The next control input closes it.
  await page.keyboard.down('a');
  await expect(list).toBeHidden();
  await page.keyboard.up('a');
  await expect(aidToggle(page)).toHaveAttribute('aria-expanded', 'false');
  await settled(page);
  expect(await frame()).toEqual(closed);
});

/** Wide, narrow, short and tall panes: the sizes where the overlay's limits bind. */
const overlaySizes = [
  { width: 1280, height: 585 },
  { width: 1024, height: 690 },
  { width: 800, height: 600 },
];

for (const { locale, messages } of locales) {
  for (const touch of [false, true]) {
    for (const size of overlaySizes) {
      const at = `${locale} ${size.width}x${size.height} with ${touch ? 'touch' : 'a mouse'}`;

      test(`the open overlays stay whole and clear of the controls at ${at}`, async ({
        browser,
      }) => {
        test.slow();
        const context = await browser.newContext({
          locale,
          viewport: size,
          ...(touch ? { hasTouch: true, isMobile: true } : {}),
        });
        try {
          const page = await context.newPage();
          await startStraightReverse(page, messages);
          // The outside view's free camera button stands where the overlays open from: it steps aside for them.
          const tool = page.locator('[data-hud="freeCamera"]');
          await page.locator('[data-view="chase"]').click();
          await settled(page);
          const toolShown = await tool.isVisible();
          // The brief open, then folded by the first drive input.
          for (const folded of [false, true]) {
            if (folded) {
              await page.keyboard.press('4');
              await expect(page.locator('.hud-goal-brief')).toBeHidden();
            }
            // A touch screen has no key legend until a key is typed.
            for (const [toggle, sel] of [
              [aidToggle(page), AID_LIST],
              ...(touch ? [] : [[keysToggle(page), KEY_LIST] as const]),
            ] as const) {
              await toggle.click();
              await expect(page.locator(sel)).toBeVisible();
              await settled(page);
              await expect(tool).toBeHidden();
              await expect
                .poll(() => overlayTrouble(page, sel), {
                  message: `${sel}, brief ${folded ? 'folded' : 'open'}`,
                })
                .toEqual([]);
              await toggle.click();
              await expect(page.locator(sel)).toBeHidden();
              if (toolShown) await expect(tool).toBeVisible();
            }
          }
        } finally {
          await context.close();
        }
      });
    }
  }
}

/** From 700 px up, sizes where the aid legend in the panels' flow would push them out of the pane. */
const spillSizes = [
  { width: 800, height: 700 },
  { width: 800, height: 800 },
  { width: 900, height: 700 },
  { width: 620, height: 774 },
];

for (const { locale, messages } of locales) {
  for (const id of ['straight-reverse', 'coupling'] as const) {
    test(`the open aid legend keeps the counters inside the pane at ${locale} with the ${id} card`, async ({
      browser,
    }) => {
      test.slow();
      const context = await browser.newContext({ locale, viewport: { width: 800, height: 700 } });
      try {
        const page = await context.newPage();
        await page.goto('./');
        await startExercise(page, messages, id);
        await hudReady(page);
        // The outside view's free camera button stands where the overlay opens.
        const tool = page.locator('[data-hud="freeCamera"]');
        await page.locator('[data-view="chase"]').click();
        await settled(page);
        const toolShown = await tool.isVisible();
        await aidToggle(page).click();
        await expect(page.locator(AID_LIST)).toBeVisible();
        for (const size of [...spillSizes, { width: 1280, height: 720 }]) {
          const at = `${size.width}x${size.height}`;
          await page.setViewportSize(size);
          await settled(page);
          await expect
            .poll(
              async () => {
                const [counters] = await boxes(page.locator('.hud-counters'));
                const [pane] = await boxes(page.locator('.hud-topdown'));
                return (counters?.bottom ?? Infinity) - (pane?.bottom ?? -Infinity);
              },
              { message: `the counters stick out of the pane at ${at}` },
            )
            .toBeLessThanOrEqual(0);
          await expect.poll(() => overlayTrouble(page, AID_LIST), { message: at }).toEqual([]);
        }
        // Where the panels fit with it, the legend stays in their flow.
        await expect(page.locator(AID_LIST)).toHaveCSS('position', 'static');

        // As an overlay it steps the free camera button aside and closes on the next control input.
        await page.setViewportSize({ width: 800, height: 700 });
        await expect(page.locator(AID_LIST)).toHaveCSS('position', 'absolute');
        await expect(tool).toBeHidden();
        await page.keyboard.down('a');
        await expect(page.locator(AID_LIST)).toBeHidden();
        await page.keyboard.up('a');
        if (toolShown) await expect(tool).toBeVisible();
      } finally {
        await context.close();
      }
    });
  }
}

for (const { locale, messages } of locales) {
  test(`the open aid legend of the free yard stays whole and clear at ${locale} 1024x600`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ locale, viewport: { width: 1024, height: 600 } });
    try {
      const page = await context.newPage();
      await startFreeYard(page, messages);
      await aidToggle(page).click();
      await expect(page.locator(AID_LIST)).toBeVisible();
      await settled(page);
      await expect.poll(() => overlayTrouble(page, AID_LIST)).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

test('a swipe on the open aid legend scrolls it, and neither steers, drives nor moves the top view', async ({
  browser,
}) => {
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 800, height: 600 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    const page = await context.newPage();
    await startStraightReverse(page, en);
    const list = page.locator(AID_LIST);
    await aidToggle(page).tap();
    await expect(list).toBeVisible();
    await settled(page);
    const scrollTop = () => list.evaluate((el) => el.scrollTop);
    expect(
      await list.evaluate((el) => el.scrollHeight > el.clientHeight),
      'no room to scroll',
    ).toBe(true);
    const controls = () =>
      Promise.all([
        page.locator('[data-ctl="lever"]').evaluate((el) => el.style.getPropertyValue('--lever')),
        page.locator('[data-ctl="wheel-art"]').evaluate((el) => el.style.transform),
      ]);
    const before = await controls();
    const [box] = await boxes(list);
    if (box === undefined) throw new Error('no legend');
    const x = (box.left + box.right) / 2;
    const cdp = await context.newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: y === undefined ? [] : [{ x, y, id: 1 }],
      });
    await touch('touchStart', box.bottom - 8);
    for (let i = 1; i <= 8; i++) await touch('touchMove', box.bottom - 8 - i * 10);
    await touch('touchEnd');
    await expect.poll(scrollTop).toBeGreaterThan(0);
    // A tap during the fling only stops it.
    await expect
      .poll(async () => {
        const from = await scrollTop();
        await settled(page);
        await page.waitForTimeout(100);
        return (await scrollTop()) === from;
      })
      .toBe(true);
    await expect(list).toBeVisible();
    expect(await controls()).toEqual(before);
    await expect(page.locator('[data-hud="resetView"]')).toBeDisabled();
    // Opened again, it starts at the top.
    await aidToggle(page).tap();
    await expect(list).toBeHidden();
    await aidToggle(page).tap();
    await expect(list).toBeVisible();
    expect(await scrollTop()).toBe(0);
  } finally {
    await context.close();
  }
});

test('the messages stay clear of the controls with the aid legend open on a short portrait screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 690 });
  await startStraightReverse(page, en);
  await aidToggle(page).click();
  await expect(page.locator(AID_LIST)).toBeVisible();
  await settled(page);
  await expectMessagesClear(page, en.blockedTurntable, en.goalInside);
  // The message column stands in the top view here.
  const [wrap] = await boxes(page.locator('[data-hud="toastWrap"]'));
  const [pane] = await boxes(page.locator('.hud-topdown'));
  expect(wrap?.top).toBeGreaterThanOrEqual(pane?.top ?? Infinity);
  expect(wrap?.bottom).toBeLessThanOrEqual(pane?.bottom ?? -Infinity);
});
