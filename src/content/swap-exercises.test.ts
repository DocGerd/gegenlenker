import { describe, expect, it } from 'vitest';
import type { RunResult } from '../contracts/exercise';
import type { ControlVector, SimSnapshot, SwapTask } from '../contracts/sim';
import { TRAILER_IDS, TRUCK_IDS, type TruckId } from '../contracts/vehicle';
import { createRunTracker, runResult } from '../scoring/score';
import { wrapAngle } from '../sim/angle';
import { BRAKE_DECEL } from '../sim/constants';
import { createSimulation } from '../sim/simulation';
import { swapParamsOf } from '../vehicles/swap-body';
import { resolveRun } from './run';

const CAP = 30_000;
const ctl = (c: Partial<ControlVector>): ControlVector => ({
  steer: 0,
  lever: 0,
  brake: false,
  gear: 'D',
  ...c,
});
const clamp = (v: number, limit: number): number => Math.max(-limit, Math.min(limit, v));

/** Reversing, steers the trailer's rear onto the lane: a linear feedback that settles all four trucks. */
function reverseOnto(s: SimSnapshot, laneY: number, maxRoad: number): number {
  const road =
    -0.95 * clamp(s.trailerRear.y - laneY, 1) +
    8.3 * wrapAngle(s.trailer.heading) -
    7.3 * s.turntableAngle +
    2.5 * s.couplingAngle;
  return clamp(Math.atan(road) / maxRoad, 1);
}

/** Forward, steers the truck onto the lane. */
function forwardOnto(s: SimSnapshot, laneY: number, maxRoad: number): number {
  const want = clamp(-0.15 * (s.truck.y - laneY), 0.5);
  return clamp((1.5 * (want - wrapAngle(s.truck.heading))) / maxRoad, 1);
}

type SwapExerciseId = 'swap-pickup' | 'swap-setdown';
const ALL_STEPS: Readonly<Record<SwapExerciseId, readonly SwapTask[]>> = {
  'swap-pickup': ['lower', 'raise', 'lock', 'legsUp', 'level'],
  'swap-setdown': ['raise', 'legsDown', 'unlock', 'lower', 'level'],
};

/**
 * Drives `exerciseId` from its start until the run reaches the target or ends short of it, taking each step
 * the body waits for among `steps` and driving off at the first that is not; null: it did neither.
 */
function drive(
  exerciseId: SwapExerciseId,
  truckId: TruckId,
  steps: readonly SwapTask[] = ALL_STEPS[exerciseId],
): { result: RunResult; ended: boolean; cueMismatches: number } | null {
  const ids = { layoutId: 'depot', truckId, trailerId: 'krone-azw-18' } as const;
  const run = resolveRun({ ...ids, exerciseId, role: 'driver' });
  const { exercise, params } = run;
  if (exercise === null) throw new Error('exercise expected');
  const sim = createSimulation(run.params, run.start, run.contacts);
  const tracker = createRunTracker(exercise);
  const { x: bayX, y: laneY } = exercise.target.pose;
  const pickUp = exerciseId === 'swap-pickup';
  const todo = [...steps];
  let cueMismatches = 0;
  let s = sim.snapshot();
  /** The body is on its way to the bay, or stands in it and the trailer leaves it. */
  let forward = !pickUp;
  for (let i = 0; i < CAP; i++) {
    const swap = s.swap;
    if (swap === undefined) throw new Error('a swap-body run');
    const steer = forward
      ? forwardOnto(s, laneY, params.maxRoadWheelAngle)
      : reverseOnto(s, laneY, params.maxRoadWheelAngle);
    const inBay = s.trailerRear.x + (s.speed * s.speed) / (2 * BRAKE_DECEL) >= bayX;
    const due = swap.next === todo[0] && (!swap.carried || pickUp || inBay);
    if (pickUp && swap.carried) forward = true;
    let control: ControlVector;
    if (due && swap.next !== null && s.speed === 0) {
      control = ctl({ brake: true, task: swap.next });
      todo.shift();
    } else if (due) control = ctl({ brake: true });
    else if (!forward) control = ctl({ gear: 'R', lever: 0.3, steer });
    else if (pickUp && inBay) control = ctl({ brake: true });
    else control = ctl({ lever: 0.6, steer });
    s = sim.step(control);
    const reached = tracker.update(s);
    const ended = tracker.ended(s);
    if (tracker.goalCue(s).tasks.every((t) => t.done) !== reached) cueMismatches++;
    if (reached || ended) {
      const result = runResult(
        s,
        exercise,
        truckId,
        ids.trailerId,
        reached,
        true,
        false,
        0,
        'day',
        false,
      );
      return { result, ended, cueMismatches };
    }
  }
  return null;
}

describe.each(['swap-pickup', 'swap-setdown'] as const)('%s', (exerciseId) => {
  it.each(TRUCK_IDS)('is reached clean with %s', (truckId) => {
    const run = drive(exerciseId, truckId);
    expect(run).toMatchObject({
      ended: false,
      cueMismatches: 0,
      result: {
        reached: true,
        contacts: 0,
        jackknifes: 0,
        swap: { done: true, faults: { unlocked: 0, legsDown: 0, notLevel: 0 } },
      },
    });
  });

  it('is refused solo and with a trailer that carries no swap body', () => {
    for (const trailerId of [null, ...TRAILER_IDS]) {
      const resolve = () =>
        resolveRun({
          layoutId: 'depot',
          exerciseId,
          truckId: 'man-le-18-280',
          trailerId,
          role: 'driver',
        });
      if (trailerId !== null && swapParamsOf(trailerId) !== null) expect(resolve).not.toThrow();
      else expect(resolve).toThrow();
    }
  });
});

it.each([
  ['swap-pickup', ['lower', 'raise'], { unlocked: 1, legsDown: 1, notLevel: 1 }],
  ['swap-pickup', ['lower', 'raise', 'lock'], { unlocked: 0, legsDown: 1, notLevel: 1 }],
  ['swap-pickup', ['lower', 'raise', 'lock', 'legsUp'], { unlocked: 0, legsDown: 0, notLevel: 1 }],
  ['swap-setdown', ['raise', 'legsDown'], { unlocked: 0, legsDown: 1, notLevel: 1 }],
] as const)('%s ends unreached driven off after %j', (exerciseId, steps, faults) => {
  for (const truckId of TRUCK_IDS) {
    expect(drive(exerciseId, truckId, steps)).toMatchObject({
      ended: true,
      result: { reached: false, swap: { done: false, faults } },
    });
  }
});
