import { describe, expect, it } from 'vitest';
import { LAYOUT_IDS, type LayoutId } from '../contracts/layout';
import type { ControlVector, Obb, SimSnapshot, SwapTask } from '../contracts/sim';
import { TRAILER_IDS, TRUCK_IDS, type TrailerId, type TruckId } from '../contracts/vehicle';
import { SCORING_THRESHOLDS } from '../scoring/score';
import { wrapAngle } from '../sim/angle';
import { obbOverlap } from '../sim/collision';
import { dataFingerprint } from '../sim/fingerprint';
import { bodyFootprints } from '../sim/geometry';
import { parseInputLog, serializeInputLog } from '../sim/replay';
import { createSimulation } from '../sim/simulation';
import { LEAVE_DISTANCE, standingBody } from '../sim/swap';
import { swapParamsOf } from '../vehicles/swap-body';
import { layouts } from './registry';
import { resolveRun, type ResolvedRun } from './run';
import { yardSwapBody } from './yard-swap';

const KRONE: TrailerId = 'krone-azw-18';

const yardRun = (
  layoutId: LayoutId,
  truckId: TruckId = 'man-le-18-280',
  trailerId: TrailerId | null = KRONE,
  role: 'driver' | 'einweiser' = 'driver',
): ResolvedRun => resolveRun({ layoutId, exerciseId: null, truckId, trailerId, role });

const withoutBody = (run: ResolvedRun): string =>
  dataFingerprint({
    params: run.params,
    obstacles: run.layout.obstacles,
    start: layouts[run.layout.id].start,
    exercise: null,
    scoring: SCORING_THRESHOLDS,
  });

describe.each(LAYOUT_IDS)('the swap body in the %s yard', (layoutId) => {
  const body = yardSwapBody(layouts[layoutId]);

  it('stands for the driver with a trailer that carries it, and changes no other run', () => {
    for (const trailerId of [null, ...TRAILER_IDS]) {
      const carries = trailerId !== null && swapParamsOf(trailerId) !== null;
      const run = yardRun(layoutId, 'man-le-18-280', trailerId);
      expect(run.start.swap?.body, `${trailerId}`).toEqual(carries ? body : undefined);
      // without a body the run hashes what it did before there was one
      expect(run.fingerprint === withoutBody(run), `${trailerId}`).toBe(!carries);
      expect(yardRun(layoutId, 'man-le-18-280', trailerId, 'einweiser').start.swap).toBeUndefined();
    }
  });

  it('drops a run stored before the body stood there', () => {
    const run = yardRun(layoutId);
    const log = {
      version: 5,
      role: 'driver',
      layoutId,
      exerciseId: null,
      truckId: 'man-le-18-280',
      trailerId: KRONE,
      lighting: 'day',
      mirrorsOnly: false,
      steps: 1,
      changes: [],
    } as const;
    const parse = (fingerprint: string) =>
      parseInputLog(
        serializeInputLog(log, () => fingerprint),
        () => run.fingerprint,
      );
    expect(parse(run.fingerprint)).not.toBeNull();
    expect(parse(withoutBody(run))).toBeNull();
  });

  it('stands clear of the obstacles and the painted lines', () => {
    const swap = swapParamsOf(KRONE);
    if (swap === null) throw new Error('the Krone carries a swap body');
    const { box, legs } = standingBody(swap, body);
    const { obstacles, markings } = yardRun(layoutId).layout;
    const lines = markings.map(({ from, to, width }): Obb => ({
      cx: (from.x + to.x) / 2,
      cy: (from.y + to.y) / 2,
      halfLength: Math.hypot(to.x - from.x, to.y - from.y) / 2,
      halfWidth: width / 2,
      heading: Math.atan2(to.y - from.y, to.x - from.x),
    }));
    // the legs stand a little outside the box: a metre of room round each
    for (const part of [box, ...legs]) {
      const room = { ...part, halfLength: part.halfLength + 1, halfWidth: part.halfWidth + 1 };
      for (const { id, obb } of obstacles) expect(obbOverlap(room, obb), id).toBe(false);
      for (const line of lines) {
        expect(obbOverlap(room, line), `line at ${line.cx}, ${line.cy}`).toBe(false);
      }
    }
  });

  it.each(TRUCK_IDS)('starts clear of %s and near enough to be offered no step back', (truckId) => {
    const run = yardRun(layoutId, truckId);
    const start = createSimulation(run.params, run.start, run.contacts).snapshot();
    const swap = run.start.swap?.params;
    if (swap === undefined) throw new Error('a swap body stands');
    const { box } = standingBody(swap, body);
    for (const { obb } of bodyFootprints(run.params, start)) {
      expect(obbOverlap(box, obb)).toBe(false);
    }
    expect(start.swap?.next).toBe('lower');
    // lowered at once, the sim would offer `level` again from this far on
    expect(start.swap?.clear).toBeLessThan(LEAVE_DISTANCE);
  });
});

const ctl = (c: Partial<ControlVector>): ControlVector => ({
  steer: 0,
  lever: 0,
  brake: false,
  gear: 'D',
  ...c,
});
const clamp = (v: number, limit: number): number => Math.max(-limit, Math.min(limit, v));

/** The steering of `swap-exercises.test.ts`: onto the lane `laneY`, heading along x. */
function steerOnto(s: SimSnapshot, gear: 'D' | 'R', laneY: number, maxRoad: number): number {
  if (gear === 'D') {
    const want = clamp(-0.15 * (s.truck.y - laneY), 0.5);
    return clamp((1.5 * (want - wrapAngle(s.truck.heading))) / maxRoad, 1);
  }
  const road =
    -0.95 * clamp(s.trailerRear.y - laneY, 1) +
    8.3 * wrapAngle(s.trailer.heading) -
    7.3 * s.turntableAngle +
    2.5 * s.couplingAngle;
  return clamp(Math.atan(road) / maxRoad, 1);
}

/** How far ahead of the body's rear the trailer's rear is pulled before it reverses, m. */
const APPROACH = 48;

/** Picks the body up, sets it down further along the lane, and picks it up again from there. */
function cycle(layoutId: LayoutId, truckId: TruckId) {
  const run = yardRun(layoutId, truckId);
  const sim = createSimulation(run.params, run.start, run.contacts);
  let s = sim.snapshot();
  let steps = 0;
  const step = (control: ControlVector): void => {
    if (++steps > 60_000)
      throw new Error(`stuck at ${JSON.stringify([s.truck, s.blocked, s.swap])}`);
    s = sim.step(control);
  };
  const drive = (gear: 'D' | 'R', laneY: number, until: () => boolean): void => {
    const lever = gear === 'D' ? 0.6 : 0.3;
    while (!until()) {
      step(ctl({ gear, lever, steer: steerOnto(s, gear, laneY, run.params.maxRoadWheelAngle) }));
    }
    do step(ctl({ brake: true }));
    while (s.speed !== 0);
  };
  const take = (...tasks: readonly SwapTask[]): void => {
    for (const task of tasks) {
      expect(s.swap?.next).toBe(task);
      step(ctl({ brake: true, task }));
    }
  };
  const pickUp = (laneY: number): void => {
    take('lower');
    drive('R', laneY, () => s.swap?.next === 'raise');
    take('raise', 'lock', 'legsUp', 'level');
    expect(s.swap?.carried).toBe(true);
  };

  const { x: rearX, y: lane } = yardSwapBody(layouts[layoutId]);
  // room enough to come round onto the lane: from a body standing further aside this is too short
  drive('D', lane, () => s.trailerRear.x >= rearX + APPROACH);
  pickUp(lane);
  drive('D', lane, () => s.trailerRear.x >= 30);
  take('raise', 'legsDown', 'unlock', 'lower');
  const left = s.swap?.body;
  if (left === undefined) throw new Error('a swap body');
  drive('D', left.y, () => s.trailerRear.x >= left.x + 13);
  take('level');
  pickUp(left.y);
  return { left, contacts: s.contacts, jackknifes: s.jackknifes, faults: s.swap?.faults };
}

describe.each(LAYOUT_IDS)('a scripted run in the %s yard', (layoutId) => {
  it.each(TRUCK_IDS)('picks the body up, sets it down elsewhere and again with %s', (truckId) => {
    const run = cycle(layoutId, truckId);
    expect(run.left.x - yardSwapBody(layouts[layoutId]).x).toBeGreaterThan(20);
    expect(run).toMatchObject({
      contacts: 0,
      jackknifes: 0,
      faults: { unlocked: 0, legsDown: 0, notLevel: 0 },
    });
  });
});
