import { describe, expect, it } from 'vitest';
import type { TargetZone } from '../contracts/exercise';
import type { ControlVector, SimSnapshot } from '../contracts/sim';
import { trailerById, trailers, trucks } from '../vehicles/registry';
import { createRunTracker } from '../scoring/score';
import { wrapAngle } from '../sim/angle';
import { createSimulation } from '../sim/simulation';
import { straightReverse } from './exercises/straight-reverse';
import { resolveRun } from './run';

const clamp = (x: number, limit: number): number => Math.max(-limit, Math.min(limit, x));
const LEVER = 0.6;
const STOPPING_DISTANCE = 0.2; // at LEVER, from brake to standstill
const MAX_STEPS = 20_000;

const brakesAtStop = (s: SimSnapshot, target: TargetZone): boolean =>
  s.trailerRear.x < target.pose.x + STOPPING_DISTANCE;

function wheelStraight(s: SimSnapshot, target: TargetZone): ControlVector {
  return { steer: 0, lever: LEVER, brake: brakesAtStop(s, target), gear: 'R' };
}

/**
 * A cascade of proportional loops, one per joint, from the trailer's lateral error back to the
 * steering; a rigid trailer's body turns at the coupling, the other way round.
 */
function corrected(s: SimSnapshot, target: TargetZone, rigid: boolean): ControlVector {
  const lineY = target.pose.y;
  const trailerHeading = clamp(0.15 * (s.trailerRear.y - lineY), 0.1);
  const coupling = rigid
    ? clamp(2 * wrapAngle(s.trailer.heading - trailerHeading), 0.5)
    : clamp(
        -2 *
          wrapAngle(
            s.trailer.heading +
              clamp(2 * wrapAngle(s.trailer.heading - trailerHeading), 0.3) -
              s.dolly.heading,
          ),
        0.5,
      );
  const steer = clamp(-4 * wrapAngle(s.dolly.heading + coupling - s.truck.heading), 1);
  return { steer, lever: LEVER, brake: brakesAtStop(s, target), gear: 'R' };
}

/** `bend` replaces the exercise's: at the turntable, or on a rigid trailer at the coupling. */
function reverse(
  truckId: (typeof trucks)[number]['id'],
  trailerId: (typeof trailers)[number]['id'],
  control: (s: SimSnapshot, target: TargetZone, rigid: boolean) => ControlVector,
  bend?: number,
): { final: SimSnapshot; reached: boolean } {
  const run = resolveRun({
    layoutId: 'depot',
    exerciseId: 'straight-reverse',
    truckId,
    trailerId,
    role: 'driver',
  });
  const { exercise } = run;
  if (exercise === null) throw new Error('exercise expected');
  const rigid = trailerById(trailerId).joint === 'rigid';
  const start =
    bend === undefined
      ? run.start
      : rigid
        ? { ...run.start, couplingAngle: bend }
        : { ...run.start, turntableAngle: bend };
  const sim = createSimulation(run.params, start, run.contacts);
  const tracker = createRunTracker(exercise);
  let final = sim.snapshot();
  for (let i = 0; i < MAX_STEPS; i++) {
    final = sim.step(control(final, exercise.target, rigid));
    if (tracker.update(final)) return { final, reached: true };
    if (final.blocked !== null) break;
  }
  return { final, reached: false };
}

describe('straight reverse starts bent', () => {
  const combinations = trucks.flatMap((truck) =>
    trailers.map((trailer) => ({ truck: truck.id, trailer: trailer.id })),
  );

  it('resolves the bend into the start state, and only for this exercise', () => {
    const run = resolveRun({
      layoutId: 'depot',
      exerciseId: 'straight-reverse',
      truckId: 'man-le-18-280',
      trailerId: 'krone-azw-18',
      role: 'driver',
    });
    expect(run.start.couplingAngle).toBe(0);
    expect(run.start.turntableAngle).toBeGreaterThan(0);
    const other = resolveRun({
      layoutId: 'logistics',
      exerciseId: 'reverse-bay',
      truckId: 'man-le-18-280',
      trailerId: 'krone-azw-18',
      role: 'driver',
    });
    expect(Object.keys(other.start)).toEqual(['truck']);
  });

  it('leaves the target reached with the wheel straight only when there is no bend', () => {
    for (const { truck, trailer } of combinations) {
      const { final, reached } = reverse(truck, trailer, wheelStraight, 0);
      expect(reached, `${truck} ${trailer}`).toBe(true);
      expect(final.contacts + final.jackknifes, `${truck} ${trailer}`).toBe(0);
    }
  });

  // The drift grows exponentially, so any bend fails; half of it still failing is the margin the angle keeps.
  it('is not solved by leaving the wheel straight, even at half the bend: every pair meets a cone or jackknifes', () => {
    const bend = straightReverse.startArticulation?.turntable ?? 0;
    expect(bend).toBeGreaterThan(0);
    for (const at of [bend, bend / 2]) {
      for (const { truck, trailer } of combinations) {
        const { final, reached } = reverse(truck, trailer, wheelStraight, at);
        expect(reached, `${truck} ${trailer}`).toBe(false);
        expect(final.contacts + final.jackknifes, `${truck} ${trailer}`).toBeGreaterThan(0);
      }
    }
  });

  it('is solved by correcting the drift: every pair reaches the target without contact', () => {
    for (const { truck, trailer } of combinations) {
      const { final, reached } = reverse(truck, trailer, corrected);
      expect(reached, `${truck} ${trailer}`).toBe(true);
      expect(final.contacts, `${truck} ${trailer}`).toBe(0);
      expect(final.jackknifes, `${truck} ${trailer}`).toBe(0);
    }
  });
});
