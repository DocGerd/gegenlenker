/**
 * Shared by the `*-layout.spec.ts` files. CI's `layout` class selects tests by `layout.spec` in the
 * file name (`.github/workflows/ci.yml`), so a new layout spec keeps that suffix.
 */
import { type Locator, type Page } from '@playwright/test';
import { expect } from './fixtures';
import { COCKPIT_FOV, coneEdge, coneTop } from '../src/render/cockpit-band';
import { QUALITY_FLAGS } from '../src/render/quality';
import { computeViewports, NO_INSETS, type Insets } from '../src/render/viewports';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { type ExerciseId } from '../src/contracts/exercise';
import { startExercise, startYard, type Messages, type RunOptions } from './menu-flow';
import { FRAME_MS, SETTINGS_KEY } from './pinned-shoot';

export type Size = { width: number; height: number };

/** Frames stepped after the HUD is laid out, for the elements a frame places. */
const FROZEN_FRAMES = 6;

export const sizes = [
  { width: 768, height: 1024 },
  { width: 800, height: 585 },
  { width: 800, height: 800 },
  { width: 800, height: 820 },
  { width: 900, height: 649 },
  { width: 1000, height: 649 },
  { width: 1024, height: 600 },
  { width: 1024, height: 700 },
  { width: 1200, height: 700 },
  { width: 1210, height: 720 },
  { width: 1280, height: 585 },
  { width: 1280, height: 649 },
  { width: 1280, height: 720 },
  { width: 1280, height: 800 },
  { width: 1300, height: 600 },
  { width: 1350, height: 600 },
  { width: 1366, height: 768 },
  { width: 620, height: 774 },
];

/** Height of the gear column before the lamp row: its label, four gear buttons and their gaps. */
const GEAR_COLUMN_HEIGHT = 274.5;

/** The key legend wraps differently per language, so every size runs in both. */
export const locales = [
  { locale: 'en-US', messages: en },
  { locale: 'de-DE', messages: de },
];

export const boxes = (loc: Locator) =>
  loc.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        name: el.getAttribute('class') ?? '',
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
      };
    }),
  );

/** How far each mirror housing's arm reaches past the mirror's outer side, from the arm's computed style. */
const armReach = (loc: Locator) =>
  loc.evaluateAll((els) =>
    els.map((el) => {
      const arm = getComputedStyle(el, '::before');
      return Math.max(-parseFloat(arm.left), -parseFloat(arm.right));
    }),
  );

export const overlaps = (
  a: Awaited<ReturnType<typeof boxes>>[number],
  b: Awaited<ReturnType<typeof boxes>>[number],
) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * The mirrors the default Balanced drive shows at the page's size: the two side mirrors, the class IV
 * mirrors under them, the class V mirror above the right one and the front mirror where `computeViewports` finds room for them, given the key
 * legend as the page measured it.
 */
export async function expectedViews(
  page: Page,
  insets: Insets,
  wide: boolean,
  mode: 'drive' | 'mirrors' = 'drive',
) {
  const size = page.viewportSize();
  if (size === null) throw new Error('no viewport');
  const legend = await page.evaluate(() => {
    const el = document.querySelector('.hud-legend');
    const hud = document.querySelector('.hud');
    if (!(el instanceof HTMLElement) || !(hud instanceof HTMLElement)) return null;
    const r = el.getBoundingClientRect();
    if (r.width === 0) return null;
    const stage = hud.getBoundingClientRect();
    return { right: r.right - stage.left, height: stage.bottom - r.top };
  });
  return computeViewports(size.width, size.height, {
    mode,
    legend,
    insets,
    extra: {
      front: QUALITY_FLAGS.balanced.frontMirror,
      wide: QUALITY_FLAGS.balanced.wideMirrors && wide,
      close: QUALITY_FLAGS.balanced.closeMirror,
    },
  });
}

/** The class IV mirrors are shown unless the setting is off. */
const wideSetting = (page: Page): Promise<boolean> =>
  page.evaluate((key) => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
      return (
        !(typeof stored === 'object' && stored !== null && 'wideMirrors' in stored) ||
        stored.wideMirrors !== false
      );
    } catch {
      return true;
    }
  }, SETTINGS_KEY);

async function expectedMirrors(
  page: Page,
  insets: Insets,
  mode: 'drive' | 'mirrors',
): Promise<number> {
  const { front, wideLeft, close } = await expectedViews(
    page,
    insets,
    await wideSetting(page),
    mode,
  );
  return 2 + (wideLeft === null ? 0 : 2) + (front === null ? 0 : 1) + (close === null ? 0 : 1);
}

/**
 * Waits until the HUD, gauges and controls are laid out, so measuring never sees an empty set. With
 * `exact` the mirrors shown are those the default layout gives at this size: a missing front mirror fails.
 */
export async function hudReady(
  page: Page,
  {
    insets = NO_INSETS,
    exact = true,
    mirrorsOnly = false,
    gaugeCount = 2,
  }: { insets?: Insets; exact?: boolean; mirrorsOnly?: boolean; gaugeCount?: 1 | 2 } = {},
): Promise<void> {
  const shown = () => page.locator('.hud-mirror:not([hidden])').count();
  const mode = mirrorsOnly ? 'mirrors' : 'drive';
  if (exact)
    await expect
      .poll(async () => (await shown()) - (await expectedMirrors(page, insets, mode)))
      .toBe(0);
  else await expect.poll(shown).toBeGreaterThanOrEqual(2);
  const gauges = page.locator('.hud-gauge');
  await expect(gauges).toHaveCount(gaugeCount);
  // The gauges belong to the top-down pane, which a mirror-only drive does not have.
  for (const gauge of [gauges.first(), gauges.last()]) {
    if (mirrorsOnly) await expect(gauge).toBeHidden();
    else await expect(gauge).toBeVisible();
  }
  await expect(page.locator('.hud-counters')).toBeVisible();
  await expect(page.locator('.hud-action')).toBeVisible();
  await expect(page.locator('.ctl-wheel')).toBeVisible();
  await expect(page.locator('.ctl-lever')).toBeVisible();
  await expect(page.locator('.ctl-lamp')).toHaveCount(2);
  await expect(page.locator('.ctl-lamp').first()).toBeVisible();
}

/**
 * Each class IV mirror hangs from the arm of the class II mirror above it: its arm sits on the same side
 * and overlaps that arm both across and down.
 */
async function expectWideArms(page: Page): Promise<void> {
  await expect(page.locator('[data-hud^="wide"]:not([hidden])')).toHaveCount(2);
  const arms = await page
    .locator(
      '[data-hud="mirrorLeft"], [data-hud="wideLeft"], [data-hud="mirrorRight"], [data-hud="wideRight"]',
    )
    .evaluateAll((els) =>
      els.map((el) => {
        const box = el.getBoundingClientRect();
        const arm = getComputedStyle(el, '::before');
        const left = box.left + parseFloat(arm.left);
        const top = box.top + parseFloat(arm.top);
        return {
          name: el.getAttribute('data-hud') ?? '',
          left,
          right: left + parseFloat(arm.width),
          top,
          bottom: box.bottom - parseFloat(arm.bottom),
        };
      }),
    );
  for (const side of ['Left', 'Right']) {
    const upper = arms.find((a) => a.name === `mirror${side}`);
    const lower = arms.find((a) => a.name === `wide${side}`);
    if (upper === undefined || lower === undefined) throw new Error(`no ${side} arms`);
    expect(lower.left, `${side} class IV arm is at the class II arm's side`).toBeCloseTo(
      upper.left,
      0,
    );
    expect(lower.right, `${side} class IV arm is at the class II arm's side`).toBeCloseTo(
      upper.right,
      0,
    );
    expect(lower.top, `${side} class IV arm reaches into the class II arm`).toBeLessThan(
      upper.bottom,
    );
    expect(lower.top, `${side} class IV arm reaches into the class II arm`).toBeGreaterThan(
      upper.top,
    );
    expect(lower.bottom, `${side} class IV arm hangs below it`).toBeGreaterThan(upper.bottom);
  }
}

/** The mirrors, controls, panels and gauge labels do not collide or clip. */
export async function expectMirrorsClearControls(page: Page, size: Size): Promise<void> {
  const mirrors = page.locator('.hud-mirror:not([hidden])');
  const controls = page.locator(
    '.ctl-wheel, .ctl-reset, .ctl-label, .ctl-gears, .ctl-lamp, .ctl-stop, .ctl-lever, .hud-legend',
  );

  const mirrorBoxes = await boxes(mirrors);
  const controlBoxes = await boxes(controls);
  expect(controlBoxes.length).toBeGreaterThan(0);

  for (const m of mirrorBoxes) {
    for (const c of controlBoxes) {
      expect(overlaps(m, c), `${c.name} overlaps a mirror`).toBe(false);
    }
  }
  // nor does a mirror meet another, the cockpit label or the gear and speed readouts
  const readouts = await boxes(
    page.locator('.hud-cockpit > .hud-view-label, .hud-gear, .hud-speed'),
  );
  mirrorBoxes.forEach((m, i) => {
    for (const r of readouts) expect(overlaps(m, r), `${r.name} overlaps a mirror`).toBe(false);
    for (const other of mirrorBoxes.slice(i + 1)) {
      expect(overlaps(m, other), 'two mirrors overlap').toBe(false);
    }
  });

  // Balanced is the default preset, so the housings are drawn: the arms stay clear too.
  await expect(page.locator('.hud[data-interior]')).toHaveCount(1);
  const [leftBox, rightBox] = mirrorBoxes;
  const [leftArm, rightArm] = await armReach(mirrors);
  if (leftBox === undefined || rightBox === undefined) throw new Error('two mirrors');
  if (leftArm === undefined || rightArm === undefined) throw new Error('two arms');
  expect(Math.min(leftArm, rightArm), 'arms are drawn').toBeGreaterThan(0);
  const armed = [
    { ...leftBox, left: leftBox.left - leftArm },
    { ...rightBox, right: rightBox.right + rightArm },
  ];
  for (const m of armed) {
    expect(m.left, 'arm on screen').toBeGreaterThanOrEqual(0);
    expect(m.right, 'arm on screen').toBeLessThanOrEqual(size.width);
    for (const c of controlBoxes) {
      expect(overlaps(m, c), `${c.name} overlaps a mirror housing`).toBe(false);
    }
  }

  if ((await page.locator('[data-hud^="wide"]:not([hidden])').count()) > 0)
    await expectWideArms(page);

  // The front mirror hangs from a bracket above it, which stays inside the cockpit.
  const front = page.locator('[data-hud="front"]:not([hidden])');
  if ((await front.count()) > 0) {
    // `hudReady` pinned the count against the layout, so a missing mirror has failed already
    const [frontBox] = await boxes(front);
    const [cockpitBox] = await boxes(page.locator('.hud-cockpit'));
    const bracket = await front.evaluate((el) =>
      Math.max(0, -parseFloat(getComputedStyle(el, '::before').top)),
    );
    expect(bracket, 'bracket is drawn').toBeGreaterThan(0);
    expect((frontBox?.top ?? 0) - bracket, 'bracket inside the cockpit').toBeGreaterThanOrEqual(
      cockpitBox?.top ?? 0,
    );
  }

  // The class V mirror's housing arm reaches past its outer, right side, and stays on screen and clear.
  const close = page.locator('[data-hud="close"]:not([hidden])');
  if ((await close.count()) > 0) {
    const [closeBox] = await boxes(close);
    const [closeArm] = await armReach(close);
    if (closeBox === undefined || closeArm === undefined) throw new Error('class V arm');
    expect(closeArm, 'class V arm is drawn').toBeGreaterThan(0);
    const armedClose = { ...closeBox, right: closeBox.right + closeArm };
    expect(armedClose.right, 'class V arm on screen').toBeLessThanOrEqual(size.width);
    for (const c of controlBoxes) {
      expect(overlaps(armedClose, c), `${c.name} overlaps the class V housing`).toBe(false);
    }
  }

  // The lamp row must not make the gear column taller than the gears and their label were alone.
  const [gearColumn] = await boxes(page.locator('.ctl-gears'));
  expect(
    (gearColumn?.bottom ?? 0) - (gearColumn?.top ?? 0),
    'gear column height',
  ).toBeLessThanOrEqual(GEAR_COLUMN_HEIGHT);

  const panels = await boxes(
    page.locator('.hud-goal:not([hidden]), .hud-gauge, .hud-counters, .hud-action'),
  );
  expect(panels.length).toBeGreaterThan(0);
  for (const panel of panels) {
    for (const c of controlBoxes) {
      expect(overlaps(panel, c), `${panel.name} overlaps ${c.name}`).toBe(false);
    }
  }

  const clipped = await page
    .locator('.hud-gauge .hud-label')
    .evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).length);
  expect(clipped, 'a gauge label is wider than its gauge').toBe(0);
}

export const handle = (page: Page) => page.locator('[data-hud="splitHandle"]');
export const splitBar = (page: Page) => page.locator('[data-hud="split"]');

/** Pages whose clock is paused (`startFrozenReverse`): their animation frames only run when stepped. */
const frozenPages = new WeakSet<Page>();

/**
 * Free-running page: two real animation frames, since the legend's resize observer re-lays out after
 * the first. Paused page: layout is already synchronous, so two stepped frames only flush the clock.
 */
export const settled = (page: Page) =>
  frozenPages.has(page)
    ? page.clock.runFor(2 * FRAME_MS)
    : page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          }),
      );

export async function startFreeYard(
  page: Page,
  messages: Messages,
  options?: Partial<RunOptions>,
): Promise<void> {
  await freezeClock(page);
  await page.goto('./');
  await startYard(page, messages, 'depot', options);
  // No exercise, so no counters or brief: the toolbar, the controls and a swap body's card stand.
  await expect(page.locator('.hud-gauge')).toHaveCount(2);
  await expect(page.locator('.hud-toolbar .hud-toggle').first()).toBeVisible();
  await expect(page.locator('.ctl-stop')).toBeVisible();
  await expect
    .poll(() => page.locator('.hud-mirror:not([hidden])').count())
    .toBeGreaterThanOrEqual(2);
  await stepFrozen(page);
}

export async function startStraightReverse(page: Page, messages: Messages): Promise<void> {
  await page.goto('./');
  await startExercise(page, messages, 'straight-reverse');
  await hudReady(page);
}

/**
 * Opens the straight-reverse drive, or exercise `id`, with the clock paused, so the render loop draws only the frames
 * stepped here. The cases that use it read DOM boxes, which the observers lay out without a frame;
 * a free-running software-GL loop only slows their polls. The brief fold and the open overlays
 * need the free-running start (`startStraightReverse`): they fail on a paused clock.
 */
export async function startFrozenReverse(
  page: Page,
  messages: Messages,
  id: ExerciseId = 'straight-reverse',
  gaugeCount: 1 | 2 = 2,
): Promise<void> {
  await freezeClock(page);
  await page.goto('./');
  await startExercise(page, messages, id);
  await hudReady(page, { gaugeCount });
  await stepFrozen(page);
}

async function freezeClock(page: Page): Promise<void> {
  frozenPages.add(page);
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
}

async function stepFrozen(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.clock.runFor(FROZEN_FRAMES * FRAME_MS);
}

/** At the smallest and largest share the divider clears the cockpit and the panels, or is hidden. */
export async function expectDividerClears(page: Page, size: Size): Promise<void> {
  await expect(handle(page)).toHaveCount(1);
  await expect(handle(page)).toHaveAttribute('aria-valuemin', /^\d+$/);
  await expect(handle(page)).toHaveAttribute('aria-valuemax', /^\d+$/);
  const min = Number(await handle(page).getAttribute('aria-valuemin'));
  const max = Number(await handle(page).getAttribute('aria-valuemax'));
  // Where the panels or the cockpit leave the split no room, there is no divider.
  if (min === max) {
    await expect(splitBar(page)).toHaveAttribute('hidden', '');
    await expect(handle(page)).toBeHidden();
    return;
  }
  expect(min).toBeLessThan(max);
  await expect(splitBar(page)).not.toHaveAttribute('hidden', '');
  await expect(handle(page)).toBeVisible();

  for (const key of ['Home', 'End']) {
    await handle(page).focus();
    await page.keyboard.press(key);
    await expect(handle(page)).toHaveAttribute('aria-valuenow', String(key === 'Home' ? min : max));
    await settled(page);
    // the range does not move with the share it bounds
    await expect(handle(page)).toHaveAttribute('aria-valuemin', String(min));
    await expect(handle(page)).toHaveAttribute('aria-valuemax', String(max));

    const mirrors = await boxes(page.locator('.hud-mirror:not([hidden])'));
    const controls = await boxes(
      page.locator(
        '.ctl-wheel, .ctl-reset, .ctl-label, .ctl-gears, .ctl-lamp, .ctl-stop, .ctl-lever, .hud-legend',
      ),
    );
    const panels = await boxes(
      page.locator(
        '.hud-goal:not([hidden]), .hud-gauge, .hud-counters, .hud-action, .hud-toolbar .hud-toggle, [data-hud="freeCamera"]:visible',
      ),
    );
    const divider = await boxes(page.locator('.hud-split-handle, .hud-split-reset'));
    // the front mirror comes with the two side mirrors where the window has room for it
    expect(mirrors.length).toBeGreaterThanOrEqual(2);
    expect(divider).toHaveLength(2);
    for (const m of mirrors) {
      for (const c of [...controls, ...divider]) {
        expect(overlaps(m, c), `${c.name} overlaps a mirror at ${key}`).toBe(false);
      }
    }
    for (const d of divider) {
      for (const c of [...controls, ...panels]) {
        expect(overlaps(d, c), `${d.name} overlaps ${c.name} at ${key}`).toBe(false);
      }
      expect(d.left, `${d.name} on screen`).toBeGreaterThanOrEqual(0);
      expect(d.top, `${d.name} on screen`).toBeGreaterThanOrEqual(0);
      expect(d.right, `${d.name} on screen`).toBeLessThanOrEqual(size.width);
      expect(d.bottom, `${d.name} on screen`).toBeLessThanOrEqual(size.height);
    }
    for (const p of panels) {
      for (const c of controls) {
        expect(overlaps(p, c), `${p.name} overlaps ${c.name} at ${key}`).toBe(false);
      }
    }
  }
}

/**
 * The longest toast and a goal cue: no word sticks out of its box, and neither touches the controls
 * or the forward sight cone, the cockpit label and every mirror. Where the column holds one message at
 * a time (`data-cue-yields`), the cue hides while the toast shows, and each is checked alone.
 */
export async function expectMessagesClear(page: Page, toast: string, goal: string): Promise<void> {
  await page.evaluate(
    ([toastText, goalText]) => {
      for (const [name, text] of [
        ['toast', toastText],
        ['goalCue', goalText],
      ] as const) {
        const el = document.querySelector(`[data-hud="${name}"]`);
        if (!(el instanceof HTMLElement)) throw new Error(`no ${name}`);
        el.textContent = text;
        el.hidden = false;
      }
    },
    [toast, goal] as const,
  );
  const cue = page.locator('[data-hud="goalCue"]');
  if ((await page.locator('[data-hud="toastWrap"][data-cue-yields]').count()) === 0) {
    await expectShownMessagesClear(page, 2);
    return;
  }
  await expect(cue, 'the goal cue yields to the toast').toBeHidden();
  await expectShownMessagesClear(page, 1);
  await page.locator('[data-hud="toast"]').evaluate((el) => {
    if (el instanceof HTMLElement) el.hidden = true;
  });
  await expect(cue).toBeVisible();
  await expectShownMessagesClear(page, 1);
}

async function expectShownMessagesClear(page: Page, count: number): Promise<void> {
  const shown = page.locator('[data-hud="toast"]:visible, [data-hud="goalCue"]:visible');
  await expect(shown).toHaveCount(count);
  const overflow = await shown.evaluateAll((els) =>
    els.map((el) => el.scrollWidth - el.clientWidth),
  );
  expect(overflow, 'a word sticks out of a message').toEqual(Array<number>(count).fill(0));
  // Standing over the top view's panels, they must paint above them: the wrap takes no pointer events, so
  // let it, or `elementFromPoint` skips it.
  const covered = await page.evaluate(() => {
    const wrap = document.querySelector('[data-hud="toastWrap"]');
    if (!(wrap instanceof HTMLElement)) throw new Error('no toastWrap');
    wrap.style.pointerEvents = 'auto';
    const hidden: string[] = [];
    for (const el of document.querySelectorAll('[data-hud="toast"], [data-hud="goalCue"]')) {
      if (!el.checkVisibility()) continue;
      const r = el.getBoundingClientRect();
      const mid = (r.top + r.bottom) / 2;
      const points = [
        [(r.left + r.right) / 2, mid],
        [r.left + 12, mid],
        [r.right - 12, mid],
        [(r.left + r.right) / 2, r.top + 4],
      ] as const;
      for (const [x, y] of points) {
        const top = document.elementFromPoint(x, y);
        if (!top || !el.contains(top))
          hidden.push(`${el.className} at ${Math.round(x)},${Math.round(y)}`);
      }
    }
    wrap.style.pointerEvents = '';
    return hidden;
  });
  expect(covered, 'a message is painted under another element').toEqual([]);
  const messages = await boxes(shown);
  expect(messages).toHaveLength(count);
  // Without the top-down pane the brief and the counters stand in the cockpit too.
  const mirrorsOnly = (await page.locator('.hud[data-mirrors]').count()) > 0;
  const controls = await boxes(
    page.locator(
      [
        '.ctl-wheel, .ctl-reset, .ctl-label, .ctl-gears, .ctl-lamp, .ctl-stop, .ctl-lever, .hud-legend, .hud-gear, .hud-speed, .hud-action, [data-hud="freeCamera"]:visible',
        ...(mirrorsOnly ? ['.hud-goal:not([hidden]), .hud-counters'] : []),
      ].join(', '),
    ),
  );
  const [cockpit] = await boxes(page.locator('.hud-cockpit'));
  if (cockpit === undefined) throw new Error('no cockpit');
  const aspect = (cockpit.right - cockpit.left) / (cockpit.bottom - cockpit.top);
  const centre = {
    x: (cockpit.left + cockpit.right) / 2,
    y: (cockpit.top + cockpit.bottom) / 2,
  };
  const halfWidth = (coneEdge(aspect, COCKPIT_FOV) * (cockpit.right - cockpit.left)) / 2;
  const halfHeight = (coneTop(COCKPIT_FOV) * (cockpit.bottom - cockpit.top)) / 2;
  const cone = {
    name: 'sight cone',
    left: centre.x - halfWidth,
    right: centre.x + halfWidth,
    top: centre.y - halfHeight,
    bottom: centre.y + halfHeight,
  };
  const frontShown = (await page.locator('[data-hud="front"]:not([hidden])').count()) > 0;
  const wideShown = (await page.locator('[data-hud^="wide"]:not([hidden])').count()) > 0;
  const closeShown = (await page.locator('[data-hud="close"]:not([hidden])').count()) > 0;
  const mirrors = await boxes(
    page.locator('.hud-cockpit > .hud-view-label, .hud-mirror:not([hidden])'),
  );
  expect(mirrors).toHaveLength(
    3 + (frontShown ? 1 : 0) + (wideShown ? 2 : 0) + (closeShown ? 1 : 0),
  );
  for (const m of messages) {
    for (const o of [...controls, cone, ...mirrors]) {
      expect(overlaps(m, o), `${m.name} overlaps ${o.name}`).toBe(false);
    }
  }
}
