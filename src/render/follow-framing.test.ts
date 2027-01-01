import { describe, expect, it } from 'vitest';
import type { Rect } from '../contracts/render';
import {
  arrowClearRect,
  clearRect,
  followFraming,
  leadTarget,
  targetArrow,
  yardFraming,
} from './follow-framing';

const pane: Rect = { x: 614, y: 0, width: 410, height: 600 };
const toolbar: Rect = { x: 630, y: 16, width: 256, height: 414 };
const pedals: Rect = { x: 940, y: 260, width: 84, height: 340 };

const inside = (p: { x: number; y: number }, r: Rect): boolean =>
  p.x >= r.x - 1e-6 &&
  p.x <= r.x + r.width + 1e-6 &&
  p.y >= r.y - 1e-6 &&
  p.y <= r.y + r.height + 1e-6;

describe('clearRect', () => {
  it('is the pane without chrome', () => {
    expect(clearRect(pane, [])).toEqual(pane);
  });

  it('avoids every chrome rect and prefers the roomiest region', () => {
    const clear = clearRect(pane, [toolbar, pedals]);
    for (const c of [toolbar, pedals]) {
      const hit =
        clear.x < c.x + c.width &&
        c.x < clear.x + clear.width &&
        clear.y < c.y + c.height &&
        c.y < clear.y + clear.height;
      expect(hit).toBe(false);
    }
    expect(clear.y).toBeGreaterThanOrEqual(toolbar.y + toolbar.height);
    expect(clear.height).toBeGreaterThan(100);
  });
});

describe('followFraming', () => {
  const clear = clearRect(pane, [toolbar, pedals]);
  const radius = 9;
  const vehicle = { x: 12, y: -7 };
  const input = { vehicle, radius, pane, clear, baseHalf: 20 };

  /** Screen position of a sim-plane point under the returned framing. */
  const toScreen = (p: { x: number; y: number }, f: ReturnType<typeof followFraming>) => {
    const scale = pane.height / (2 * f.half);
    return {
      x: pane.x + pane.width / 2 + (p.x - f.centre.x) * scale,
      y: pane.y + pane.height / 2 - (p.y - f.centre.y) * scale,
    };
  };

  it('keeps the vehicle ends inside the clear rect at every heading and lead', () => {
    for (let deg = 0; deg < 360; deg += 15) {
      const h = (deg * Math.PI) / 180;
      for (const dir of [-1, 0, 1]) {
        const lead = { x: dir * Math.cos(h), y: dir * Math.sin(h) };
        const f = followFraming({ ...input, lead });
        for (const sign of [-1, 1]) {
          const end = {
            x: vehicle.x + sign * radius * Math.cos(h),
            y: vehicle.y + sign * radius * Math.sin(h),
          };
          expect(inside(toScreen(end, f), clear), `${deg} deg, lead ${dir}`).toBe(true);
        }
      }
    }
  });

  it('shifts the vehicle away from the travel direction', () => {
    const roomy = { ...input, clear: pane };
    const east = toScreen(vehicle, followFraming({ ...roomy, lead: { x: 1, y: 0 } }));
    const north = toScreen(vehicle, followFraming({ ...roomy, lead: { x: 0, y: 1 } }));
    expect(east.x).toBeLessThan(pane.x + pane.width / 2);
    expect(north.y).toBeGreaterThan(pane.height / 2);
  });

  it('leaves room ahead of the leading end even when the clear rect is tight', () => {
    const tight: Rect = { x: 614, y: 200, width: 326, height: 400 };
    const h = 0;
    const ahead = { x: Math.cos(h), y: Math.sin(h) };
    for (const dir of [-1, 1]) {
      const lead = { x: dir * ahead.x, y: dir * ahead.y };
      const f = followFraming({ ...input, baseHalf: 10, clear: tight, lead });
      const scale = pane.height / (2 * f.half);
      const end = {
        x: vehicle.x + dir * radius * ahead.x,
        y: vehicle.y + dir * radius * ahead.y,
      };
      const p = toScreen(end, f);
      const room = Math.min(
        dir * ahead.x > 0 ? tight.x + tight.width - p.x : p.x - tight.x,
        dir * ahead.y > 0 ? p.y - tight.y : tight.y + tight.height - p.y,
      );
      expect(room / scale).toBeGreaterThan(2);
    }
  });

  it('keeps the default scale where the vehicle already fits', () => {
    expect(followFraming({ ...input, clear: pane, lead: { x: 0, y: 0 } }).half).toBe(20);
  });

  describe('beside a standing swap body', () => {
    const roomy = { ...input, clear: { x: 620, y: 150, width: 390, height: 400 } };
    const lead = { x: -1, y: 0 };
    const at = (distance: number) => ({ x: vehicle.x - distance, y: vehicle.y, radius: 4 });
    const alone = followFraming({ ...roomy, lead });

    it('keeps both inside the clear rect at the distance the pick-up starts from', () => {
      const body = at(28);
      const f = followFraming({ ...roomy, lead, body });
      for (const c of [{ ...vehicle, radius }, body]) {
        for (const [dx, dy] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ] as const) {
          const edge = { x: c.x + dx * c.radius, y: c.y + dy * c.radius };
          expect(inside(toScreen(edge, f), roomy.clear)).toBe(true);
        }
      }
    });

    it('eases back to the vehicle alone as it drives away', () => {
      const halves = [29, 31, 33, 35].map(
        (d) => followFraming({ ...roomy, lead, body: at(d) }).half,
      );
      expect(halves).toEqual([...halves].sort((a, b) => b - a));
      expect(followFraming({ ...roomy, lead, body: at(36.5) })).toEqual(alone);
    });

    it('never crowds the vehicle out of a clear rect too small for both', () => {
      const small = { ...input, clear: { x: 620, y: 300, width: 130, height: 130 }, lead };
      const f = followFraming({ ...small, body: at(28) });
      for (const side of [-1, 1]) {
        const end = { x: vehicle.x + side * radius, y: vehicle.y };
        expect(inside(toScreen(end, f), small.clear)).toBe(true);
      }
    });
  });
});

describe('leadTarget', () => {
  it('follows the signed speed, and the gear at standstill', () => {
    expect(leadTarget(0, 0, 2, 'D')).toEqual({ x: 1, y: 0 });
    expect(leadTarget(0, 0, -2, 'R').x).toBe(-1);
    expect(leadTarget(0, 0, 0, 'R').x).toBe(-1);
    expect(leadTarget(0, 0, 0, 'D').x).toBe(1);
    expect(leadTarget(0, 0, 0, 'P')).toEqual({ x: 0, y: 0 });
  });

  it('leads with the truck forward and with the trailer in reverse', () => {
    const quarter = Math.PI / 2;
    const forward = leadTarget(0, quarter, 2, 'D');
    expect(forward.x).toBeCloseTo(1, 9);
    expect(forward.y).toBeCloseTo(0, 9);
    const reverse = leadTarget(0, quarter, -2, 'R');
    expect(reverse.x).toBeCloseTo(0, 9);
    expect(reverse.y).toBeCloseTo(-1, 9);
  });
});

describe('targetArrow', () => {
  const clear: Rect = { x: 614, y: 200, width: 326, height: 400 };

  it('is absent while the target is inside the clear rect', () => {
    expect(targetArrow({ x: 700, y: 300 }, clear, 20)).toBeNull();
  });

  it('shows for a target inside the pane but behind chrome', () => {
    const arrow = targetArrow({ x: 700, y: 100 }, clear, 20);
    expect(arrow).not.toBeNull();
    expect(arrow?.y).toBeCloseTo(clear.y + 20, 6);
    expect(arrow?.angle).toBeLessThan(0);
  });

  it('sits on the clear rect edge, pointing at the target', () => {
    const arrow = targetArrow({ x: 100, y: 400 }, clear, 20);
    expect(arrow).not.toBeNull();
    expect(arrow?.x).toBeCloseTo(clear.x + 20, 6);
    expect(Math.abs(arrow?.angle ?? 0)).toBeGreaterThan(Math.PI / 2);
  });
});

describe('arrowClearRect', () => {
  // The view-size divider: a handle and its reset button on the pane's left edge, bottom corner.
  const handle: Rect = { x: 614, y: 440, width: 44, height: 88 };
  const reset: Rect = { x: 614, y: 388, width: 44, height: 44 };

  it('keeps the arrow off the divider wherever the target is', () => {
    const framing = clearRect(pane, [toolbar, pedals]);
    const clear = arrowClearRect(pane, [toolbar, pedals], [handle, reset]);
    for (const target of [
      { x: 100, y: 500 },
      { x: 100, y: 400 },
      { x: 100, y: 100 },
      { x: 700, y: 900 },
    ]) {
      const arrow = targetArrow(target, framing, 24, clear);
      expect(arrow).not.toBeNull();
      for (const box of [handle, reset]) {
        const hit =
          (arrow?.x ?? 0) + 14 > box.x &&
          (arrow?.x ?? 0) - 14 < box.x + box.width &&
          (arrow?.y ?? 0) + 14 > box.y &&
          (arrow?.y ?? 0) - 14 < box.y + box.height;
        expect(hit, JSON.stringify(target)).toBe(false);
      }
    }
  });

  it('is the framing clear rect without a divider', () => {
    expect(arrowClearRect(pane, [toolbar, pedals], [])).toEqual(clearRect(pane, [toolbar, pedals]));
  });

  it('stays inside the framing clear rect even where one pass over all the boxes would jump', () => {
    const framing = clearRect(pane, [toolbar, pedals]);
    const bar: Rect = { x: 630, y: 500, width: 300, height: 40 };
    const onePass = clearRect(pane, [toolbar, pedals, bar]);
    expect(inside({ x: onePass.x, y: onePass.y }, framing)).toBe(false);
    const place = arrowClearRect(pane, [toolbar, pedals], [bar]);
    expect(inside({ x: place.x, y: place.y }, framing)).toBe(true);
    expect(inside({ x: place.x + place.width, y: place.y + place.height }, framing)).toBe(true);
    const arrow = targetArrow({ x: 100, y: 100 }, framing, 24, place);
    expect(arrow).not.toBeNull();
    expect(inside({ x: arrow?.x ?? 0, y: arrow?.y ?? 0 }, framing)).toBe(true);
  });

  it('shows no arrow for a target inside the framing clear rect, wherever the divider is', () => {
    const framing = clearRect(pane, [toolbar, pedals]);
    const place = arrowClearRect(pane, [toolbar, pedals], [handle, reset]);
    // The divider takes the framing rect's left strip, so a target there lies outside `place`.
    const target = { x: framing.x + 10, y: framing.y + framing.height - 10 };
    expect(inside(target, framing)).toBe(true);
    expect(inside(target, place)).toBe(false);
    expect(targetArrow(target, framing, 24, place)).toBeNull();
  });
});

describe('yardFraming', () => {
  const bounds = { minX: -50, minY: -20, maxX: 50, maxY: 20 };
  const clear: Rect = { x: 614, y: 200, width: 326, height: 400 };

  it('fits the bounds into the clear rect, centred there', () => {
    const { centre, half } = yardFraming({ bounds, pane, clear });
    const scale = pane.height / (2 * half);
    const screen = (x: number, y: number) => ({
      x: pane.x + pane.width / 2 + (x - centre.x) * scale,
      y: pane.y + pane.height / 2 - (y - centre.y) * scale,
    });
    const corner = screen(bounds.minX, bounds.maxY);
    const opposite = screen(bounds.maxX, bounds.minY);
    expect(inside(corner, clear)).toBe(true);
    expect(inside(opposite, clear)).toBe(true);
    expect((corner.x + opposite.x) / 2).toBeCloseTo(clear.x + clear.width / 2, 6);
    expect((corner.y + opposite.y) / 2).toBeCloseTo(clear.y + clear.height / 2, 6);
  });

  it('matches the plain pane fit when nothing is in the way', () => {
    const { centre, half } = yardFraming({ bounds, pane, clear: pane });
    expect(centre).toEqual({ x: 0, y: 0 });
    expect(half).toBeCloseTo(pane.height / (2 * (pane.width / 100)), 6);
  });
});
