import { createHash } from 'node:crypto';
import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { collectThreeProblems } from './three-problems';
import { en } from '../src/i18n/en';
import { INTERIOR_GRAIN_MARKER, INTERIOR_SHADER_MARKER } from '../src/render/interior-material';
import { QUALITY_FLAGS } from '../src/render/quality';
import {
  bareScreenshot,
  distinctColours,
  HEAVY,
  heavyAt,
  MIN_DRAWN_COLOURS,
  PRESET_TIMEOUT_MS,
  type Preset,
  settle,
  shoot,
  startPinnedDrive,
  step,
  timeoutWithSettles,
} from './pinned-shoot';
import { chooseSetting, exerciseEntry, startExercise } from './menu-flow';

/** How much paler (red channel) the horizon haze is than the sky near the header. */
const HAZE_STEP = 10;
/** CSS px right of the front mirror's box that clear its frame (6 px) for a probe. */
const FRONT_FRAME_CLEAR = 10;

/** The sky gradient at the top of the Low view is blue-dominant; the yard ground is light grey. */
const isSky = (p: number[] | undefined): boolean =>
  p !== undefined && (p[2] ?? 0) - (p[0] ?? 0) > 40;
/**
 * Class IV sees only the hazy band above the horizon, a fainter blue; bright, so the dark blue of the
 * vehicle on the inner edge does not pass for it.
 */
const isHorizonSky = (p: number[] | undefined): boolean =>
  p !== undefined && (p[2] ?? 0) - (p[0] ?? 0) > 25 && p.reduce((a, b) => a + b, 0) > 300;
const isGround = (p: number[] | undefined): boolean =>
  p !== undefined && p.reduce((a, b) => a + b, 0) > 400;
/** Neither sky nor yard ground: what the cab interior's dark and grey surfaces draw in the probes. */
const isInterior = (p: number[] | undefined): boolean =>
  p !== undefined && !isSky(p) && !isGround(p);

type Counted = { __shaders: number; __grained: number };

/** Runs in the page before the app: counts the WebGL 2 shader sources that hold `marker`, and those that also hold `grain`. */
function countShaders([marker, grain]: readonly [string, string]): void {
  const counted = window as unknown as Counted;
  counted.__shaders = 0;
  counted.__grained = 0;
  const source = Object.getOwnPropertyDescriptor(WebGL2RenderingContext.prototype, 'shaderSource')
    ?.value as WebGL2RenderingContext['shaderSource'] | undefined;
  if (source === undefined) throw new Error('no shaderSource to wrap');
  WebGL2RenderingContext.prototype.shaderSource = function (
    this: WebGL2RenderingContext,
    shader: WebGLShader,
    code: string,
  ): void {
    if (code.includes(marker)) counted.__shaders += 1;
    if (code.includes(marker) && code.includes(grain)) counted.__grained += 1;
    source.call(this, shader, code);
  };
}

const interiorShaders = (page: Page): Promise<Counted> =>
  page.evaluate(() => {
    const { __shaders, __grained } = window as unknown as Counted;
    return { __shaders, __grained };
  });

/** Collects the interior check's warnings: a failed build falls back to the plain material and logs no `THREE.` warning. */
function interiorFailures(page: Page): string[] {
  const failures: string[] = [];
  page.on('console', (m) => {
    if (m.text().includes('Interior shader failed')) failures.push(m.text());
  });
  return failures;
}

/** The two class II and two class IV mirrors and the front mirror, at the default viewport. */
const DEFAULT_MIRRORS = 5;

async function drive(page: Page): Promise<void> {
  await startExercise(page, en, 'straight-reverse');
  await expect(page.locator('.hud-mirror:not([hidden])')).toHaveCount(DEFAULT_MIRRORS);
  await expect(page.locator('.ctl-wheel')).toBeVisible();
}

/**
 * A drive of the exercise at `preset` with the clock pinned: the frame is drawn when stepped, so the
 * pixel probes below do not compete with a render loop for the CPU (a screenshot of a free-running
 * drive takes seconds on software GL), and the preset's attachments are in place before they read.
 */
async function pinnedDrive(page: Page, preset: Preset, mirrors = DEFAULT_MIRRORS): Promise<void> {
  await startPinnedDrive(page, { preset, lighting: 'day' }, exerciseEntry('straight-reverse'));
  await expect(page.locator('.hud-mirror:not([hidden])')).toHaveCount(mirrors);
  await expect(page.locator('.ctl-wheel')).toBeVisible();
}

async function boxOf(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  if (box === null) throw new Error(`no ${selector}`);
  return box;
}

/** The sRGB pixels of the bare cockpit canvas (HUD and controls hidden) at the given offsets from the cockpit's top-left. */
function cockpitPixels(page: Page, at: readonly (readonly [number, number])[]) {
  return panePixels(page, '.hud-cockpit', at);
}

/** The sRGB pixels of the bare canvas under `selector`'s box, at offsets from its top-left. */
async function panePixels(
  page: Page,
  selector: string,
  at: readonly (readonly [number, number])[],
) {
  return pixelsAt(page, await boxOf(page, selector), at);
}

type Box = { x: number; y: number; width: number; height: number };

/** The sRGB pixels of the bare canvas inside `pane`, at offsets from its top-left. */
async function pixelsAt(page: Page, pane: Box, at: readonly (readonly [number, number])[]) {
  const shot = (await bareScreenshot(page, pane, () => step(page, 1))).toString('base64');
  return page.evaluate(
    async ([data, points]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (ctx === null) throw new Error('no 2d context');
      ctx.drawImage(img, 0, 0);
      return points.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3)));
    },
    [shot, at] as const,
  );
}

/** Probe points: the roof header and the dashboard edge. */
async function probePoints(page: Page) {
  const cockpit = await boxOf(page, '.hud-cockpit');
  const x = Math.round(cockpit.width * 0.55);
  return { header: [x, 3], dash: [x, Math.round(cockpit.height) - 4] } as const;
}

test(
  'the cockpit interior follows the graphics preset on the shared renderer',
  { tag: HEAVY },
  async ({ page }) => {
    test.setTimeout(timeoutWithSettles('balanced', 1) + timeoutWithSettles('low', 1));
    await page.addInitScript(countShaders, [
      INTERIOR_SHADER_MARKER,
      INTERIOR_GRAIN_MARKER,
    ] as const);
    const failures = interiorFailures(page);
    await pinnedDrive(page, 'balanced');

    await expect(page.locator('.hud[data-interior]')).toHaveCount(1);
    await expect(page.locator('html')).toHaveAttribute('data-cockpit-interior', 'on');
    const points = await probePoints(page);
    // Lit by the legacy lights, so no hue is exact: the header and dash are interior, neither sky nor ground.
    const [header, dash] = await cockpitPixels(page, [points.header, points.dash]);
    expect([isInterior(header), isInterior(dash)]).toEqual([true, true]);
    // The plain fallback passes the probes too: only the Lambert program builds the marker, and
    // Balanced builds it without the grain.
    const built = await interiorShaders(page);
    expect(built.__shaders).toBeGreaterThan(0);
    expect(built.__grained).toBe(0);
    expect(failures).toEqual([]);

    await page.getByRole('button', { name: en.pause }).click();
    await page
      .getByRole('dialog', { name: en.paused })
      .getByRole('button', { name: en.leaveUnscored })
      .click();
    await chooseSetting(page, en, 'graphics', 'low');
    await drive(page);
    await settle(page, 'low');

    await expect(page.locator('.hud[data-interior]')).toHaveCount(0);
    // Sky above and ground below first: only a drawn frame can pass, so absence below means something.
    const [top, bottom] = await cockpitPixels(page, [points.header, points.dash]);
    expect([isSky(top), isGround(bottom)]).toEqual([true, true]);
    await expect(page.locator('html')).not.toHaveAttribute('data-cockpit-interior', /.*/);
  },
);

test(
  'the Balanced cockpit sky is blue near the top and fades to haze towards the horizon',
  { tag: HEAVY },
  async ({ page }) => {
    test.setTimeout(timeoutWithSettles('balanced', 1));
    await pinnedDrive(page, 'balanced');
    const cockpit = await boxOf(page, '.hud-cockpit');
    // Under the header, just right of the front mirror's frame, down to just above the horizon; the
    // haze is the lowest sky in that column, above whatever stands on the plots.
    const front = await boxOf(page, '[data-hud="front"]');
    const x = Math.round(front.x + front.width - cockpit.x + FRONT_FRAME_CLEAR);
    const points = Array.from({ length: 18 }, (_, i) => 0.14 + i * 0.01).map(
      (f) => [x, Math.round(cockpit.height * f)] as const,
    );
    const column = await panePixels(page, '.hud-cockpit', points);
    const top = column[0] ?? [];
    const below = column.findIndex((p) => !isSky(p));
    const sky = below < 0 ? column : column.slice(0, below);
    const horizon = sky.at(-1) ?? [];
    expect(isSky(top), 'sky near the top').toBe(true);
    expect(sky.length, 'sky down towards the horizon').toBeGreaterThan(column.length / 2);
    expect(top[0] ?? 0, 'red channel: the haze is paler than the zenith').toBeLessThan(
      (horizon[0] ?? 0) - HAZE_STEP,
    );
  },
);

/**
 * Bright and not blue: yard ground, where `isGround` alone would also take the sky. High's light
 * rig is lowered so no white clips, which leaves its lit yard darker than on the other presets.
 */
const isYard = (p: number[] | undefined): boolean =>
  p !== undefined && !isSky(p) && p.reduce((a, b) => a + b, 0) > 450;

/**
 * Yard ground in the sun or in the vehicle's own sun shadow: dark, but still a near-neutral grey. The
 * level lies between the shaded ground and the black chassis; the chroma bound drops the blue body.
 */
const isShadedYard = (p: number[] | undefined): boolean =>
  isYard(p) ||
  (p !== undefined &&
    !isSky(p) &&
    p.reduce((a, b) => a + b, 0) > 180 &&
    Math.max(...p) - Math.min(...p) < 40);

/** Probe points in the lower half of a mirror, on three columns hugging its left or right edge. */
function edgePoints(width: number, height: number, side: 'left' | 'right') {
  const columns = [0.03, 0.08, 0.13].map((f) => Math.round(width * (side === 'left' ? f : 1 - f)));
  const rows = [0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95].map((f) =>
    Math.round(height * f),
  );
  return rows.flatMap((y) => columns.map((x) => [x, y] as const));
}

const yardShare = (pixels: (number[] | undefined)[], yard = isYard): number =>
  pixels.filter(yard).length / pixels.length;

/**
 * Probe points of one mirror: sky above ground at its centre column, then the edge columns. The
 * vehicle's own sun shadow can darken the whole centre column on High, so the ground check also
 * reads the outer edge.
 */
function mirrorPoints(box: Box) {
  const x = Math.round(box.width / 2);
  // several columns along the top: on High a cloud of the HDRI sky may cover one
  const top = [0.2, 0.35, 0.5, 0.65, 0.8].map((f) => [Math.round(box.width * f), 2] as const);
  return {
    centre: [...top, [x, Math.round(box.height) - 3] as const],
    left: edgePoints(box.width, box.height, 'left'),
    right: edgePoints(box.width, box.height, 'right'),
  };
}

/** The mirror pairs the probe reads: class II on every preset, class IV where the preset draws it. */
const MIRROR_PAIRS = [
  {
    name: 'each mirror',
    left: 'mirrorLeft',
    right: 'mirrorRight',
    sky: isSky,
    presets: ['low', 'balanced', 'high'],
  },
  {
    name: 'each class IV mirror',
    left: 'wideLeft',
    right: 'wideRight',
    sky: isHorizonSky,
    presets: ['low', 'balanced', 'high'],
  },
] as const satisfies readonly {
  name: string;
  left: string;
  right: string;
  sky: (p: number[] | undefined) => boolean;
  presets: readonly Preset[];
}[];

// Balanced and High render the mirror through a multisampled target, Low through a plain one.
for (const pair of MIRROR_PAIRS) {
  for (const preset of pair.presets) {
    test(
      `${pair.name} shows the sky above, the ground below and the vehicle on its inner edge on ${preset}`,
      heavyAt(preset),
      async ({ page }) => {
        test.setTimeout(timeoutWithSettles(preset, 1));
        // Class IV is small at the default viewport: 1920x1080 gives its pixel probes room.
        // The class V mirror shows there too, where the preset draws it.
        const roomy = pair.left === 'wideLeft';
        if (roomy) await page.setViewportSize({ width: 1920, height: 1080 });
        const close = roomy && QUALITY_FLAGS[preset].closeMirror ? 1 : 0;
        await pinnedDrive(page, preset, DEFAULT_MIRRORS + close);

        // The vehicle stands behind the cab, so it fills the edge nearest the cab: the right edge of the
        // left mirror and the left edge of the right one. Without the horizontal flip that is swapped.
        const sides = [
          { side: pair.left, inner: 'right', outer: 'left' },
          { side: pair.right, inner: 'left', outer: 'right' },
        ] as const;
        const boxes = await Promise.all(sides.map((s) => boxOf(page, `[data-hud="${s.side}"]`)));
        // One screenshot covers both mirrors: a frame is slow on software GL, so one per probe adds up.
        const left = Math.min(...boxes.map((b) => b.x));
        const top = Math.min(...boxes.map((b) => b.y));
        const area = {
          x: left,
          y: top,
          width: Math.max(...boxes.map((b) => b.x + b.width)) - left,
          height: Math.max(...boxes.map((b) => b.y + b.height)) - top,
        };
        // The sun stands to the right, so its shadow reaches only the left class II mirror's outer edge.
        const yardIn = (side: (typeof sides)[number]['side']) =>
          side === 'mirrorLeft' && QUALITY_FLAGS[preset].sunShadow ? isShadedYard : isYard;
        const sample = async () => {
          const probes = boxes.map((box) => {
            const dx = Math.round(box.x - area.x);
            const dy = Math.round(box.y - area.y);
            const shift = (pts: readonly (readonly [number, number])[]) =>
              pts.map(([x, y]) => [x + dx, y + dy] as const);
            const points = mirrorPoints(box);
            return {
              centre: shift(points.centre),
              left: shift(points.left),
              right: shift(points.right),
            };
          });
          const pixels = await pixelsAt(
            page,
            area,
            probes.flatMap((p) => [...p.centre, ...p.left, ...p.right]),
          );
          let at = 0;
          const take = (n: number) => pixels.slice(at, (at += n));
          return sides.map(({ side, inner, outer }, i) => {
            const probe = probes[i];
            if (probe === undefined) throw new Error(`no probe for ${side}`);
            const centre = take(probe.centre.length);
            const bottom = centre.at(-1);
            const edges = { left: take(probe.left.length), right: take(probe.right.length) };
            const ground = [bottom, ...edges[outer]];
            return {
              side,
              // Sky above and ground below first: only a drawn frame can pass, so absence at the edge means something.
              drawn:
                centre.slice(0, -1).some(pair.sky) &&
                !ground.some(pair.sky) &&
                ground.some(isGround),
              outerYard: yardShare(edges[outer], yardIn(side)),
              innerYard: yardShare(edges[inner], yardIn(side)),
            };
          });
        };
        const seen = await sample();
        expect(seen.map((s) => `${s.side}: ${String(s.drawn)}`)).toEqual(
          sides.map((s) => `${s.side}: true`),
        );
        for (const { side, outerYard, innerYard } of seen) {
          expect(outerYard, `${side} outer edge`).toBeGreaterThan(0.9);
          // Low's flat vehicle tokens are as bright as the yard, so the class IV edge cannot tell them apart by
          // brightness there; the side flip is pinned in `wide-mirror.test.ts`.
          // The lower rows show little dark vehicle (a single rear tyre, white contour stripes), but an
          // unflipped mirror shows yard on this edge, above 0.9 like the outer one.
          if (pair.left !== 'wideLeft' || preset !== 'low') {
            expect(innerYard, `${side} inner edge`).toBeLessThan(0.8);
          }
        }
      },
    );
  }
}

/** Probe points of the front mirror as fractions of its box: across the top edge, the middle and the bottom edge. */
function frontPoints(box: Box) {
  const at = (u: number, v: number) =>
    [Math.round(box.width * u), Math.round(box.height * v)] as const;
  return {
    // the cab front lies along the top edge on the driver's (left) side, past the passenger side's ground
    cab: [0.1, 0.2, 0.3].map((u) => at(u, 0.03)),
    passenger: [0.85, 0.9, 0.95].map((u) => at(u, 0.03)),
    // the far edge of the field, all ground
    far: [0.1, 0.3, 0.5, 0.7, 0.9].map((u) => at(u, 0.95)),
  };
}

for (const preset of ['low', 'balanced', 'high'] as const satisfies readonly Preset[]) {
  test(
    `the front mirror shows the cab on its top edge at the driver's side and ground beyond on ${preset}`,
    heavyAt(preset),
    async ({ page }) => {
      test.setTimeout(timeoutWithSettles(preset, 1));
      await pinnedDrive(page, preset);
      const box = await boxOf(page, '[data-hud="front"]');
      const points = frontPoints(box);
      const sample = async () => {
        const pixels = await pixelsAt(page, box, [
          ...points.cab,
          ...points.passenger,
          ...points.far,
        ]);
        const cab = pixels.slice(0, points.cab.length);
        const passenger = pixels.slice(cab.length, cab.length + points.passenger.length);
        const far = pixels.slice(cab.length + passenger.length);
        return {
          // ground along the far edge first: only a drawn frame can pass, so the rest means something
          drawn: far.every(isYard) && !far.some(isSky),
          cabShare: cab.filter((p) => !isYard(p) && !isSky(p)).length / cab.length,
          passengerYard: yardShare(passenger),
        };
      };
      const seen = await sample();
      expect(seen.drawn, 'ground along the far edge').toBe(true);
      expect(seen.cabShare, 'cab at the top left').toBeGreaterThan(0.6);
      expect(seen.passengerYard, 'ground at the top right').toBeGreaterThan(0.6);
    },
  );
}

const hash = (png: Buffer): string => createHash('sha256').update(png).digest('hex');
/** The frames the head's easing takes, jumped in few, long steps so each High frame is drawn once. */
const EASE_STEPS = 6;
const EASE_STEP_MS = 64;

test(
  'the cockpit looks around from a drag, a touch beside the controls and the Q and E keys, and settles back on release',
  heavyAt('high'),
  async ({ page }) => {
    test.setTimeout(PRESET_TIMEOUT_MS.high);
    const three = collectThreeProblems(page);
    await page.addInitScript(countShaders, [
      INTERIOR_SHADER_MARKER,
      INTERIOR_GRAIN_MARKER,
    ] as const);
    const failures = interiorFailures(page);
    await pinnedDrive(page, 'high');
    await expect(page.locator('.hud-legend')).toContainText('Q / E');
    // High draws the lit interior with the grain
    expect((await interiorShaders(page)).__grained).toBeGreaterThan(0);
    expect(failures).toEqual([]);

    const forward = await shoot(page, 'cockpit');
    expect(await distinctColours(page, forward), 'forward view').toBeGreaterThan(MIN_DRAWN_COLOURS);
    const home = hash(forward);
    const seen = new Set([home]);
    const ease = async (): Promise<void> => {
      for (let i = 0; i < EASE_STEPS; i++) await page.clock.fastForward(EASE_STEP_MS);
    };
    const settled = async (what: string): Promise<void> => {
      await ease();
      expect(hash(await shoot(page, 'cockpit')), `${what} restores the forward view`).toBe(home);
    };
    const differs = async (what: string): Promise<void> => {
      const png = await shoot(page, 'cockpit');
      expect(await distinctColours(page, png), what).toBeGreaterThan(MIN_DRAWN_COLOURS);
      expect(seen.has(hash(png)), `${what} differs from every earlier view`).toBe(false);
      seen.add(hash(png));
    };

    const cockpit = await boxOf(page, '.hud-cockpit');
    const x = cockpit.x + cockpit.width / 2;
    const y = cockpit.y + cockpit.height * 0.3;

    // a mouse drag turns the head while held, and releasing eases it back
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 150, y + 20, { steps: 6 });
    await differs('dragged');
    await page.mouse.up();
    await settled('releasing the drag');

    // a cancelled pointer (the Android back gesture) leaves the look at once, without easing back
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 150, y + 20, { steps: 6 });
    expect(hash(await shoot(page, 'cockpit')), 'dragged again').not.toBe(home);
    await page.locator('.drive-surface').dispatchEvent('pointercancel', { pointerId: 1 });
    expect(hash(await shoot(page, 'cockpit')), 'a cancelled pointer').toBe(home);
    await page.mouse.up();

    // a movement under the slop leaves the view alone
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 4, y + 3, { steps: 2 });
    expect(hash(await shoot(page, 'cockpit')), 'a click').toBe(home);
    await page.mouse.up();

    // Q and E glance to either side while held
    for (const key of ['q', 'e']) {
      await page.keyboard.down(key);
      await ease();
      await differs(`glancing with ${key}`);
      await page.keyboard.up(key);
      await settled(`letting go of ${key}`);
    }

    // two fingers on the controls and one on the canvas: the controls still steer and hold the lever
    const centre = async (selector: string): Promise<{ x: number; y: number; r: number }> => {
      const box = await boxOf(page, selector);
      return {
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
        r: Math.min(box.width, box.height) / 2,
      };
    };
    const wheel = await centre('.ctl-wheel');
    const lever = await boxOf(page, '[data-ctl="lever"]');
    const cdp = await page.context().newCDPSession(page);
    type Touch = { x: number; y: number; id: number };
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...touchPoints: Touch[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const rim = (turns: number): Touch => ({
      x: wheel.x + wheel.r * 0.7 * Math.cos(turns),
      y: wheel.y + wheel.r * 0.7 * Math.sin(turns),
      id: 1,
    });
    const leverAt = (up: number): Touch => ({
      x: lever.x + lever.width / 2,
      y: lever.y + lever.height - 4 - up,
      id: 2,
    });
    const finger = (dx: number): Touch => ({ x: x + dx, y, id: 3 });
    await touch('touchStart', rim(0));
    await touch('touchStart', rim(0), leverAt(0));
    for (let i = 1; i <= 6; i++) await touch('touchMove', rim(i * 0.2), leverAt(i * 10));
    await page.clock.runFor(10 * 16);
    await expect
      .poll(() =>
        page.locator('[data-ctl="lever"]').evaluate((el) => el.style.getPropertyValue('--lever')),
      )
      .not.toBe('0');
    await expect
      .poll(() => page.locator('[data-ctl="wheel-art"]').evaluate((el) => el.style.transform))
      .not.toMatch(/^(rotate\(0deg\))?$/);
    // the controls stay as they are, so the view at their setting is the one to come back to
    const steered = hash(await shoot(page, 'cockpit'));
    await touch('touchStart', rim(1.2), leverAt(60), finger(0));
    for (let i = 1; i <= 6; i++) {
      await touch('touchMove', rim(1.2), leverAt(60), finger(i * 25));
    }
    await differs('a finger beside the controls');
    // with that finger still down, the controls steer and move the lever as before
    const wheelArt = page.locator('[data-ctl="wheel-art"]');
    const leverBefore = await page
      .locator('[data-ctl="lever"]')
      .evaluate((el) => el.style.getPropertyValue('--lever'));
    const wheelBefore = await wheelArt.evaluate((el) => el.style.transform);
    await touch('touchMove', rim(1.5), leverAt(80), finger(150));
    await page.clock.runFor(10 * 16);
    await expect
      .poll(() =>
        page.locator('[data-ctl="lever"]').evaluate((el) => el.style.getPropertyValue('--lever')),
      )
      .not.toBe(leverBefore);
    await expect.poll(() => wheelArt.evaluate((el) => el.style.transform)).not.toBe(wheelBefore);
    await touch('touchMove', rim(1.2), leverAt(60), finger(150));
    await page.clock.runFor(10 * 16);
    // `touchEnd` lifts the points it lists
    await touch('touchEnd', finger(150));
    await ease();
    expect(hash(await shoot(page, 'cockpit')), 'lifting the finger restores the view').toBe(
      steered,
    );
    await touch('touchEnd', rim(1.2), leverAt(60));
    expect(three).toEqual([]);
  },
);
