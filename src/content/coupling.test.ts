import { describe, expect, it } from 'vitest';
import type { ControlVector, HitchTask, SimSnapshot, Vec2 } from '../contracts/sim';
import type { Role } from '../contracts/exercise';
import { hasTurntable, TRAILER_IDS, TRUCK_IDS } from '../contracts/vehicle';
import {
  COUPLING_SPEED,
  createRunTracker,
  DRIVE_AWAY,
  runResult,
  type GoalCue,
  type RunTracker,
} from '../scoring/score';
import { BRAKE_DECEL } from '../sim/constants';
import { wrapAngle } from '../sim/angle';
import { jawOffset } from '../sim/hitch';
import { createSimulation } from '../sim/simulation';
import { exerciseById } from './registry';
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

/**
 * Towing forward, steers the truck onto the lane's centre line and its heading along it; a rigid
 * trailer's heading too, which swings against the truck's turns.
 */
function follow(s: SimSnapshot, laneY: number, maxRoad: number, rigid: boolean): ControlVector {
  const want = clamp(-0.4 * (s.truck.y - laneY), 0.5);
  const road =
    2 * (want - wrapAngle(s.truck.heading)) +
    (rigid ? 0.5 * (want - wrapAngle(s.trailer.heading)) : 0);
  return ctl({ lever: 0.5, steer: clamp(road / maxRoad, 1) });
}

type Phase = 'couple' | 'tow' | 'drop' | 'leave' | 'halt';

/**
 * Follows the goal cue over a run: counts the steps on which its tasks all hold but the run is not
 * reached, or the other way round, and keeps the cue of the step each phase began on.
 */
function cueLog(tracker: RunTracker) {
  let mismatches = 0;
  const entered = new Map<Phase, GoalCue>();
  return {
    step(s: SimSnapshot, reached: boolean, phase: Phase): void {
      const cue = tracker.goalCue(s);
      if (cue.tasks.every((t) => t.done) !== reached) mismatches++;
      if (!entered.has(phase)) entered.set(phase, cue);
    },
    mismatches: () => mismatches,
    /** The cue as `phase` began, and its tasks still open. */
    open(phase: Phase) {
      const cue = entered.get(phase);
      return { state: cue?.state, open: cue?.tasks.filter((t) => !t.done).map((t) => t.task) };
    },
  };
}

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
  const cues = cueLog(tracker);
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
        : follow(s, exercise.target.pose.y, maxRoad, !hasTurntable(run.params));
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
    cues.step(s, reached, phase);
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
  return { s, result, phase, goal: tracker.goal(s), cues };
}

describe.each(runs)('$truckId + $trailerId', (ids) => {
  it('couples, tows the trailer into the target, uncouples there and reaches it by driving away', () => {
    const target = resolveRun(ids).exercise?.target.pose.x ?? NaN;
    const { result, s, cues } = drive(ids, target);
    expect(result).toMatchObject({ reached: true, contacts: 0, jackknifes: 0 });
    // the cue's tasks all hold on the reach alone; the parked trailer's pose counts only once coupled;
    // in the target the cue asks to uncouple, then to drive away
    expect(cues.mismatches()).toBe(0);
    expect(cues.open('couple').open).toEqual([
      'couple',
      'position',
      'angle',
      'uncouple',
      'driveAway',
      'stop',
    ]);
    expect(cues.open('drop')).toEqual({ state: 'inside', open: ['uncouple', 'driveAway', 'stop'] });
    expect(cues.open('leave')).toEqual({ state: 'inside', open: ['driveAway', 'stop'] });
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
    expect(result.coupling).toEqual({
      speed: expect.any(Number) as number,
      left: false,
      faults: { unchecked: 1, unconnected: 1 },
    });
  });

  it('guided by the Einweiser, reaches it standing coupled in the target, and only there', () => {
    const target = resolveRun(ids).exercise?.target.pose.x ?? NaN;
    const { result, goal, s, cues } = drive(ids, target, false, 'einweiser');
    expect(s.hitch?.coupled).toBe(true);
    expect(goal).toBe('inside');
    expect(cues.mismatches()).toBe(0);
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

it.each([...EXERCISES, 'coupling-procedure'] as const)(
  '%s starts ready to back on, or with the jaw closed and the eye low in the procedure',
  (exerciseId) => {
    for (const truckId of TRUCK_IDS) {
      for (const trailerId of TRAILER_IDS) {
        const ids = { layoutId: 'depot', exerciseId, truckId, trailerId, role: 'driver' } as const;
        const run = resolveRun(ids);
        const jaw = run.start.parked?.jaw;
        if (jaw === undefined) throw new Error('a coupling run has a jaw');
        const { hitch } = createSimulation(run.params, run.start, run.contacts).snapshot();
        expect(hitch).toMatchObject(
          exerciseId === 'coupling-procedure'
            ? { jawOpen: false, eyeHeight: jaw.height - 0.15, next: 'open' }
            : { jawOpen: true, eyeHeight: jaw.height, next: null },
        );
      }
    }
  },
);

const procedures = TRUCK_IDS.flatMap((truckId) =>
  TRAILER_IDS.map(
    (trailerId) =>
      ({
        layoutId: 'depot',
        exerciseId: 'coupling-procedure',
        truckId,
        trailerId,
        role: 'driver',
      }) as const,
  ),
);

/**
 * Walks round before backing on and once coupled, leaving out `skip`, then tows the trailer into the
 * target, uncouples there and drives away; stops at the first reach, where the eye strikes, or where a skipped step ends the run at tow-off.
 */
function walkRound(ids: (typeof procedures)[number], skip: readonly HitchTask[] = []) {
  const run = resolveRun(ids);
  const { exercise } = run;
  const parked = exercise?.parkedTrailer;
  if (exercise === null || parked === undefined) throw new Error('coupling exercise expected');
  const sim = createSimulation(run.params, run.start, run.contacts);
  const maxRoad = run.params.maxRoadWheelAngle;
  const tracker = createRunTracker(exercise);
  const cues = cueLog(tracker);
  const dropAt = exercise.target.pose.x;
  const unless = (tasks: readonly HitchTask[]) => tasks.filter((t) => !skip.includes(t));
  const pending = unless(['open', 'height']);
  let s: SimSnapshot = sim.snapshot();
  let phase: Phase = 'couple';
  let reached = false;
  const stopsBy = (x: number): boolean => x + (s.speed * s.speed) / (2 * BRAKE_DECEL) >= dropAt;
  for (
    let i = 0;
    i < CAP && !reached && !tracker.ended(s) && (s.hitch?.strike ?? null) === null;
    i++
  ) {
    const task = s.speed === 0 ? pending.shift() : undefined;
    let control: ControlVector;
    if (task !== undefined) control = ctl({ brake: true, task });
    else if (phase === 'couple') control = aim(s, parked.eye, parked.heading, maxRoad);
    else if (phase === 'tow')
      control = stopsBy(s.trailerRear.x)
        ? ctl({ brake: true })
        : follow(s, exercise.target.pose.y, maxRoad, !hasTurntable(run.params));
    else if (phase === 'drop') control = ctl({ brake: true, uncouple: true });
    else if (phase === 'leave') control = ctl({ lever: 0.4 });
    else control = ctl({ brake: true });
    s = sim.step(control);
    reached = tracker.update(s);
    const eye = s.hitch?.eye ?? s.coupling;
    const gap = Math.hypot(s.coupling.x - eye.x, s.coupling.y - eye.y);
    if (phase === 'couple' && s.hitch?.coupled === true) {
      phase = 'tow';
      pending.push(...unless(['check', 'connect']));
    } else if (phase === 'tow' && s.speed === 0 && stopsBy(s.trailerRear.x)) phase = 'drop';
    else if (phase === 'drop' && s.hitch?.coupled === false) phase = 'leave';
    else if (phase === 'leave' && gap >= DRIVE_AWAY + 0.5) phase = 'halt';
    cues.step(s, reached, phase);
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
  return { s, result, phase, goal: tracker.goal(s), ended: tracker.ended(s), cues };
}

describe.each(procedures)('coupling-procedure, $truckId + $trailerId', (ids) => {
  it('walks round, couples, tows into the target, uncouples there and reaches it', () => {
    const { result, cues } = walkRound(ids);
    expect(result).toMatchObject({ reached: true, contacts: 0, jackknifes: 0 });
    // the checks stay open from the coupling until both steps are done
    expect(cues.mismatches()).toBe(0);
    expect(cues.open('tow').open).toContain('checks');
    expect(cues.open('drop').open).toEqual(['uncouple', 'driveAway', 'stop']);
    expect(result.coupling?.faults).toEqual({ unchecked: 0, unconnected: 0 });
    expect(result.coupling?.speed).toBeLessThanOrEqual(COUPLING_SPEED);
  });

  it.each([
    ['check', { unchecked: 1, unconnected: 0 }],
    ['connect', { unchecked: 0, unconnected: 1 }],
  ] as const)(
    'ends the run at tow-off with the %s skipped, and cues nothing',
    (skipped, faults) => {
      const { result, s, phase, goal, ended } = walkRound(ids, [skipped]);
      expect(ended).toBe(true);
      expect(phase).toBe('tow');
      expect(result).toMatchObject({
        reached: false,
        contacts: 0,
        coupling: { left: false, faults },
      });
      expect(s.hitch?.coupled).toBe(true);
      expect(goal).toBe('away');
    },
  );

  it('does not end the run with every step done', () => {
    expect(walkRound(ids).ended).toBe(false);
  });

  it("ends no run but the driver's procedure run: not the Einweiser's, nor a coupling without the procedure", () => {
    const { s } = walkRound(ids, ['check']);
    const { exercise } = resolveRun(ids);
    if (exercise === null) throw new Error('coupling exercise expected');
    expect(createRunTracker(exercise).ended(s)).toBe(true);
    expect(createRunTracker(exercise, 'einweiser').ended(s)).toBe(false);
    expect(createRunTracker(exerciseById('coupling')).ended(s)).toBe(false);
  });

  it.each([
    ['open', 'jawClosed'],
    ['height', 'eyeLow'],
  ] as const)('backs onto the eye with %s skipped: the eye strikes', (skipped, strike) => {
    const { s } = walkRound(ids, [skipped]);
    expect(s.hitch).toMatchObject({ coupled: false, strike });
    expect(s.contacts).toBe(1);
  });
});
