import { describe, expect, it } from 'vitest';
import type { ControlVector, SimSnapshot, Vec2 } from '../contracts/sim';
import type { Role } from '../contracts/exercise';
import { TRAILER_IDS, TRUCK_IDS } from '../contracts/vehicle';
import { COUPLING_SPEED, createRunTracker, DRIVE_AWAY, runResult } from '../scoring/score';
import { BRAKE_DECEL } from '../sim/constants';
import { wrapAngle } from '../sim/angle';
import { jawOffset } from '../sim/hitch';
import { createSimulation } from '../sim/simulation';
import { resolveRun } from './run';

const CAP = 20_000;
const ctl = (c: Partial<ControlVector>): ControlVector => ({
  steer: 0,
  lever: 0,
  brake: false,
  gear: 'D',
  ...c,
});
const EXERCISES = ['coupling', 'coupling-offcentre', 'coupling-angled'] as const;
const runs = EXERCISES.flatMap((exerciseId) =>
  TRUCK_IDS.flatMap((truckId) =>
    TRAILER_IDS.map(
      (trailerId) =>
        ({ layoutId: 'depot', exerciseId, truckId, trailerId, role: 'driver' }) as const,
    ),
  ),
);

const clamp = (v: number, limit: number): number => Math.max(-limit, Math.min(limit, v));

/** Reversing, steers the jaw onto the parked drawbar's axis and the truck's heading onto the drawbar's. */
function aim(s: SimSnapshot, eye: Vec2, heading: number, maxRoad: number): ControlVector {
  const { lateral } = jawOffset(s.coupling, eye, heading);
  const off = wrapAngle(s.truck.heading - heading);
  const road = 2 * (off - clamp(0.8 * lateral, 0.6));
  return ctl({ gear: 'R', lever: 0.2, steer: clamp(road / maxRoad, 1) });
}

/** Towing forward, steers the truck onto the lane's centre line and its heading along it. */
function follow(s: SimSnapshot, laneY: number, maxRoad: number): ControlVector {
  const want = clamp(-0.4 * (s.truck.y - laneY), 0.5);
  const road = 2 * (want - wrapAngle(s.truck.heading));
  return ctl({ lever: 0.5, steer: clamp(road / maxRoad, 1) });
}

type Phase = 'couple' | 'tow' | 'drop' | 'leave' | 'halt';

/**
 * Couples, tows the trailer's rear to `dropAt` m along x, uncouples there and drives away; stops at the
 * first reach. Without `uncouple` it ends standing coupled at the drop.
 */
function drive(ids: (typeof runs)[number], dropAt: number, uncouple = true, role: Role = 'driver') {
  const run = resolveRun(ids);
  const { exercise } = run;
  if (exercise === null) throw new Error('exercise expected');
  const sim = createSimulation(run.params, run.start, run.contacts);
  const parked = exercise.parkedTrailer;
  if (parked === undefined) throw new Error('coupling exercise expected');
  const maxRoad = run.params.maxRoadWheelAngle;
  const tracker = createRunTracker(exercise, role);
  let s: SimSnapshot = sim.snapshot();
  let phase: Phase = 'couple';
  let reached = false;
  const stopsBy = (x: number): boolean => x + (s.speed * s.speed) / (2 * BRAKE_DECEL) >= dropAt;
  for (let i = 0; i < CAP && !reached; i++) {
    let control: ControlVector;
    if (phase === 'couple') {
      control = aim(s, parked.eye, parked.heading, maxRoad);
    } else if (phase === 'tow') {
      control = stopsBy(s.trailerRear.x)
        ? ctl({ brake: true })
        : follow(s, exercise.target.pose.y, maxRoad);
    } else if (phase === 'drop') {
      if (!uncouple) break;
      control = ctl({ brake: true, uncouple: true });
    } else if (phase === 'leave') {
      control = ctl({ lever: 0.4 });
    } else control = ctl({ brake: true });
    s = sim.step(control);
    reached = tracker.update(s);
    const gap = s.hitch
      ? Math.hypot(s.coupling.x - s.hitch.eye.x, s.coupling.y - s.hitch.eye.y)
      : 0;
    if (phase === 'couple' && s.hitch?.coupled === true) phase = 'tow';
    else if (phase === 'tow' && s.speed === 0 && stopsBy(s.trailerRear.x)) phase = 'drop';
    else if (phase === 'drop' && s.hitch?.coupled === false) phase = 'leave';
    else if (phase === 'leave' && gap >= DRIVE_AWAY + 0.5) phase = 'halt';
  }
  const result = runResult(
    s,
    exercise,
    ids.truckId,
    ids.trailerId,
    reached,
    true,
    false,
    0,
    'day',
    false,
  );
  return { s, result, phase, goal: tracker.goal(s) };
}

describe.each(runs)('$truckId + $trailerId', (ids) => {
  it('couples, tows the trailer into the target, uncouples there and reaches it by driving away', () => {
    const target = resolveRun(ids).exercise?.target.pose.x ?? NaN;
    const { result, s } = drive(ids, target);
    expect(result).toMatchObject({ reached: true, contacts: 0, jackknifes: 0 });
    expect(result.positionError).toBeLessThan(0.1);
    expect(result.coupling?.speed).toBeGreaterThan(0);
    expect(result.coupling?.speed).toBeLessThanOrEqual(COUPLING_SPEED);
    // stopping beside the dropped trailer is not enough: the truck has to have driven away
    const eye = s.hitch?.eye ?? s.coupling;
    expect(s.hitch?.coupled).toBe(false);
    expect(Math.hypot(s.coupling.x - eye.x, s.coupling.y - eye.y)).toBeGreaterThanOrEqual(
      DRIVE_AWAY,
    );
  });

  it('does not reach it standing coupled in the target, and says the trailer was not left', () => {
    const target = resolveRun(ids).exercise?.target.pose.x ?? NaN;
    const { result, goal, s } = drive(ids, target, false);
    expect(s.hitch?.coupled).toBe(true);
    expect(s.speed).toBe(0);
    expect(goal).toBe('inside');
    expect(result.reached).toBe(false);
    expect(result.coupling).toEqual({ speed: expect.any(Number) as number, left: false });
  });

  it('guided by the Einweiser, reaches it standing coupled in the target, and only there', () => {
    const target = resolveRun(ids).exercise?.target.pose.x ?? NaN;
    const { result, goal, s } = drive(ids, target, false, 'einweiser');
    expect(s.hitch?.coupled).toBe(true);
    expect(goal).toBe('inside');
    expect(result).toMatchObject({ reached: true, contacts: 0, jackknifes: 0 });
    expect(drive(ids, target - 2, false, 'einweiser').result.reached).toBe(false);
  });

  it('does not reach it with the trailer left short of the target', () => {
    const target = resolveRun(ids).exercise?.target.pose.x ?? NaN;
    const { result, phase, goal } = drive(ids, target - 2);
    expect(phase).toBe('halt');
    expect(result.reached).toBe(false);
    expect(result.positionError).toBeGreaterThan(1.5);
    expect(goal).toBe('outside');
  });
});

describe.each(['coupling-offcentre', 'coupling-angled'] as const)('%s', (exerciseId) => {
  it('does not couple by reversing straight back: the truck has to line up', () => {
    const run = resolveRun({
      layoutId: 'depot',
      exerciseId,
      truckId: TRUCK_IDS[0],
      trailerId: TRAILER_IDS[0],
      role: 'driver',
    });
    const sim = createSimulation(run.params, run.start, run.contacts);
    let s = sim.snapshot();
    for (let i = 0; i < CAP && s.blocked === null; i++)
      s = sim.step(ctl({ gear: 'R', lever: 0.2 }));
    expect(s.hitch?.coupled).toBe(false);
    expect(s.contacts).toBeGreaterThan(0);
  });
});

it('is refused solo', () => {
  const [ids] = runs;
  if (ids === undefined) throw new Error('no run');
  expect(() => resolveRun({ ...ids, trailerId: null })).toThrow();
  expect(resolveRun({ ...ids, role: 'einweiser' }).start.parked).toBeDefined();
});
