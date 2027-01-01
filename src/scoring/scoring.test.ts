import { describe, expect, it } from 'vitest';
import type { ExerciseDefinition, InputLog, RunResult } from '../contracts/exercise';
import type { SimSnapshot, SwapState } from '../contracts/sim';
import {
  bestKey,
  compareResults,
  exerciseDone,
  parseBestResults,
  recordBest,
  serializeBestResults,
} from './best';
import { criteria, deltasToBest, endedMoving, stepLines, stepsSkipped, swapLines } from './debrief';
import { NO_FAULTS } from '../sim/checklist';
import { DT } from '../sim/constants';
import { createEventScanner, runStartStep } from './replay-events';
import {
  WAYPOINT_RADIUS,
  createRunTracker,
  isDrivingInput,
  runResult,
  runSeconds,
  targetError,
} from './score';

function snap(over: Partial<SimSnapshot> = {}): SimSnapshot {
  return {
    step: 0,
    time: 12,
    truck: { x: 0, y: 0, heading: 0 },
    coupling: { x: 0, y: 0 },
    dolly: { x: 0, y: 0, heading: 0 },
    trailer: { x: 0, y: 0, heading: 0 },
    trailerRear: { x: 0, y: 0 },
    couplingAngle: 0,
    turntableAngle: 0,
    steer: 0,
    roadWheelAngle: 0,
    speed: 0,
    control: { steer: 0, lever: 0, brake: false, gear: 'P' },
    blocked: null,
    contact: null,
    contacts: 0,
    jackknifes: 0,
    directionChanges: 0,
    ...over,
  };
}

function exercise(waypoint: ExerciseDefinition['waypoint'] = null): ExerciseDefinition {
  return {
    id: 'reverse-bay',
    layout: 'depot',
    start: { x: 0, y: 0, heading: 0 },
    target: { pose: { x: 0, y: 0, heading: -0.1 }, length: 15, width: 3.5 },
    tolerances: { position: 0.5, angle: 10 },
    waypoint,
    obstacles: [],
    markings: [],
  };
}

function result(over: Partial<RunResult> = {}): RunResult {
  return {
    exerciseId: 'reverse-bay',
    truckId: 'man-le-18-280',
    trailerId: 'krone-azw-18',
    reached: true,
    assisted: false,
    lighting: 'day',
    mirrorsOnly: false,
    waypointMissed: false,
    positionError: 0.1,
    angleError: 1,
    contacts: 0,
    jackknifes: 0,
    directionChanges: 0,
    time: 30,
    ...over,
  };
}

describe('exerciseDone', () => {
  it('counts a reached result with any pair, ignoring other exercises and misses', () => {
    const other = result({ trailerId: 'hueffermann-hpa-24-81-l' });
    const best = {
      [bestKey('reverse-bay', 'man-le-18-280', 'krone-azw-18', false, 'day', false)]: result({
        reached: false,
      }),
      [bestKey('reverse-bay', 'man-le-18-280', 'hueffermann-hpa-24-81-l', false, 'day', false)]:
        other,
      [bestKey('slalom', 'man-le-18-280', 'krone-azw-18', false, 'day', false)]: result({
        exerciseId: 'slalom',
        reached: false,
      }),
    };
    expect(exerciseDone(best, 'reverse-bay', false)).toBe(true);
    expect(exerciseDone(best, 'slalom', false)).toBe(false);
    expect(exerciseDone({}, 'reverse-bay', false)).toBe(false);
  });

  it('tracks solo finishes apart from combination ones', () => {
    const solo = result({ trailerId: null });
    const soloOnly = {
      [bestKey('reverse-bay', 'man-le-18-280', null, false, 'day', false)]: solo,
    };
    expect(exerciseDone(soloOnly, 'reverse-bay', true)).toBe(true);
    expect(exerciseDone(soloOnly, 'reverse-bay', false)).toBe(false);
    const combinationOnly = {
      [bestKey('reverse-bay', 'man-le-18-280', 'krone-azw-18', false, 'day', false)]: result(),
    };
    expect(exerciseDone(combinationOnly, 'reverse-bay', false)).toBe(true);
    expect(exerciseDone(combinationOnly, 'reverse-bay', true)).toBe(false);
  });
});

const KEY = bestKey('reverse-bay', 'man-le-18-280', 'krone-azw-18', false, 'day', false);
const INSIDE = { trailer: { x: 0, y: 0, heading: -0.1 } };

describe('scoring', () => {
  it('measures position at the trailer rear and angle at the trailer heading', () => {
    const zone = { pose: { x: 0, y: 0, heading: -0.1 }, length: 15, width: 3.5 };
    const e = targetError(
      snap({ trailerRear: { x: 3, y: 4 }, trailer: { x: 0, y: 0, heading: 0.1 } }),
      zone,
    );
    expect(e.position).toBeCloseTo(5, 9);
    expect(e.angle).toBeCloseTo(11.459, 3);

    const wrapped = targetError(snap({ trailer: { x: 0, y: 0, heading: Math.PI - 0.1 } }), {
      ...zone,
      pose: { x: 0, y: 0, heading: -Math.PI + 0.1 },
    });
    expect(wrapped.angle).toBeCloseTo(11.459, 3);
  });

  it('reaches the target only when stopped within tolerance', () => {
    const tracker = createRunTracker(exercise());
    expect(tracker.update(snap({ ...INSIDE, speed: 0.2 }))).toBe(false);
    expect(tracker.update(snap({ ...INSIDE, speed: 0 }))).toBe(true);
    expect(tracker.update(snap({ ...INSIDE, trailerRear: { x: 0.51, y: 0 } }))).toBe(false);
  });

  it('cues only near the target once the turn point is passed', () => {
    const tracker = createRunTracker(exercise({ x: 90, y: 25 }));
    expect(tracker.goal(snap(INSIDE))).toBe('away');
    tracker.update(snap({ truck: { x: 90, y: 25, heading: 0 } }));
    expect(tracker.goal(snap(INSIDE))).toBe('inside');
    expect(tracker.goal(snap({ ...INSIDE, trailerRear: { x: 0.51, y: 0 } }))).toBe('outside');
    expect(tracker.goal(snap({ ...INSIDE, trailerRear: { x: 16, y: 0 } }))).toBe('away');
  });

  it('reports the distance and which criterion holds without changing the cue', () => {
    const tracker = createRunTracker(exercise());
    const far = snap({ ...INSIDE, trailerRear: { x: 3, y: 4 } });
    expect(tracker.goalCue(far)).toEqual({
      state: 'outside',
      distance: 5,
      positionOk: false,
      angleOk: true,
      tasks: [
        { task: 'position', done: false },
        { task: 'angle', done: true },
        { task: 'stop', done: false },
      ],
      stopped: true,
    });
    const crooked = snap({ trailerRear: { x: 0, y: 0 }, trailer: { x: 0, y: 0, heading: 1 } });
    expect(tracker.goalCue(crooked)).toMatchObject({ positionOk: true, angleOk: false });
    expect(tracker.goalCue(snap(INSIDE))).toMatchObject({ state: 'inside' });
  });

  it('ticks the stop only once every other task holds, so all hold exactly on the reach', () => {
    const tracker = createRunTracker(exercise({ x: 90, y: 25 }));
    const open = (s: SimSnapshot, halted?: boolean): string[] =>
      tracker
        .goalCue(s, halted)
        .tasks.filter((t) => !t.done)
        .map((t) => t.task);
    expect(open(snap(INSIDE))).toEqual(['waypoint', 'stop']);
    tracker.update(snap({ truck: { x: 90, y: 25, heading: 0 } }));
    expect(open(snap({ ...INSIDE, speed: 0.2 }))).toEqual(['stop']);
    expect(tracker.update(snap(INSIDE))).toBe(true);
    expect(open(snap(INSIDE))).toEqual([]);

    // the Einweiser's run ends on a stop after a recognised Halt
    const guided = createRunTracker(exercise(), 'einweiser');
    expect(guided.goalCue(snap(INSIDE), false).tasks.at(-1)).toEqual({ task: 'halt', done: false });
    expect(guided.goalCue(snap(INSIDE), true).tasks.at(-1)).toEqual({ task: 'halt', done: true });
  });

  it('requires the waypoint before the target counts', () => {
    const tracker = createRunTracker(exercise({ x: 90, y: 25 }));
    expect(tracker.update(snap(INSIDE))).toBe(false);
    tracker.update(snap({ truck: { x: 90 + WAYPOINT_RADIUS + 0.1, y: 25, heading: 0 } }));
    expect(tracker.update(snap(INSIDE))).toBe(false);
    tracker.update(snap({ truck: { x: 90 + WAYPOINT_RADIUS, y: 25, heading: 0 } }));
    expect(tracker.update(snap(INSIDE))).toBe(true);
  });

  it('fills a result from the final snapshot', () => {
    const s = snap({
      contacts: 2,
      jackknifes: 1,
      directionChanges: 4,
      time: 42.5,
      trailerRear: { x: 3, y: 4 },
      trailer: { x: 0, y: 0, heading: 0.1 },
    });
    const r = runResult(
      s,
      exercise(),
      'arocs-1835-ak',
      'hueffermann-hpa-24-81-l',
      false,
      true,
      false,
      0,
      'day',
      false,
    );
    expect(r).toMatchObject({
      exerciseId: 'reverse-bay',
      truckId: 'arocs-1835-ak',
      trailerId: 'hueffermann-hpa-24-81-l',
      reached: false,
      contacts: 2,
      jackknifes: 1,
      directionChanges: 4,
      time: 42.5,
    });
    expect(r.positionError).toBeCloseTo(5, 9);
    expect(r.angleError).toBeCloseTo(11.459, 3);

    expect(
      runResult(
        snap(INSIDE),
        exercise(),
        'arocs-1835-ak',
        'krone-azw-18',
        true,
        true,
        false,
        0,
        'day',
        false,
      ).reached,
    ).toBe(true);
  });

  it('carries the lighting the run was driven in', () => {
    const r = runResult(
      snap(INSIDE),
      exercise(),
      'man-le-18-280',
      'krone-azw-18',
      true,
      true,
      false,
      0,
      'night',
      false,
    );
    expect(r.lighting).toBe('night');
  });

  it('measures the run time from the first driving input', () => {
    const r = runResult(
      snap({ time: 42.5 }),
      exercise(),
      'man-le-18-280',
      'krone-azw-18',
      false,
      true,
      false,
      10,
      'day',
      false,
    );
    expect(r.time).toBe(32.5);
  });

  it('starts the run on leaving P or a nonzero lever, not on steering or braking alone', () => {
    const idle = { steer: 0, lever: 0, brake: false, gear: 'P' } as const;
    expect(isDrivingInput(idle)).toBe(false);
    expect(isDrivingInput({ ...idle, steer: 1, brake: true })).toBe(false);
    expect(isDrivingInput({ ...idle, gear: 'D' })).toBe(true);
    expect(isDrivingInput({ ...idle, lever: 0.1 })).toBe(true);
  });

  it('names the missed waypoint in the result', () => {
    const slalom = exercise({ x: 90, y: 25 });
    const s = snap(INSIDE);
    const tracker = createRunTracker(slalom);
    const reached = tracker.update(s);
    const result = runResult(
      s,
      slalom,
      'man-le-18-280',
      'krone-azw-18',
      reached,
      tracker.waypointVisited(),
      false,
      0,
      'day',
      false,
    );
    expect(result.reached).toBe(false);
    expect(result.waypointMissed).toBe(true);
  });

  it('does not flag a waypoint missed when the exercise has none or it was visited', () => {
    const s = snap(INSIDE);
    expect(
      runResult(
        s,
        exercise(),
        'man-le-18-280',
        'krone-azw-18',
        false,
        false,
        false,
        0,
        'day',
        false,
      ).waypointMissed,
    ).toBe(false);
    expect(
      runResult(
        s,
        exercise({ x: 90, y: 25 }),
        'man-le-18-280',
        'krone-azw-18',
        false,
        true,
        false,
        0,
        'day',
        false,
      ).waypointMissed,
    ).toBe(false);
  });

  it('rejects an angle outside tolerance even with the position inside', () => {
    const s = snap({ trailer: { x: 0, y: 0, heading: -0.1 + 0.2 } }); // 11.459° > 10°
    expect(targetError(s, exercise().target).position).toBe(0);
    expect(createRunTracker(exercise()).update(s)).toBe(false);
  });

  it('counts a slow reverse roll inside the stop threshold as stopped', () => {
    const tracker = createRunTracker(exercise());
    expect(tracker.update(snap({ ...INSIDE, speed: -0.01 }))).toBe(true);
    expect(tracker.update(snap({ ...INSIDE, speed: -0.2 }))).toBe(false);
  });
});

describe('a swap-body run', () => {
  const standing: SwapState = {
    body: { x: 0, y: 0, heading: 0 },
    carried: false,
    under: false,
    seated: false,
    height: 'ride',
    locked: false,
    legsDown: true,
    clear: 12,
    strike: null,
    next: 'lower',
    faults: { unlocked: 0, legsDown: 0, notLevel: 0 },
  };
  const carried: SwapState = {
    ...standing,
    carried: true,
    locked: true,
    legsDown: false,
    clear: 0,
    next: null,
  };
  const at = { x: 0, y: 0, heading: -0.1 };
  const away = { x: 40, y: 3, heading: 1 };
  const pickUp: ExerciseDefinition = { ...exercise(), swapBody: { task: 'pickUp', body: away } };
  const setDown: ExerciseDefinition = { ...exercise(), swapBody: { task: 'setDown' } };
  /** The trailer stands at `trailer`, the body where `swap` has it. */
  const stand = (swap: SwapState, trailer = at, over: Partial<SimSnapshot> = {}): SimSnapshot =>
    snap({ trailerRear: trailer, trailer, swap, ...over });
  const allDone = (s: SimSnapshot, e: ExerciseDefinition): boolean =>
    createRunTracker(e)
      .goalCue(s)
      .tasks.every(({ done }) => done);
  const resultOf = (s: SimSnapshot, e: ExerciseDefinition): RunResult =>
    runResult(
      s,
      e,
      'man-le-18-280',
      'krone-azw-18',
      createRunTracker(e).update(s),
      true,
      false,
      0,
      'day',
      false,
    );

  it('judges a set-down on the body, not on the trailer that left it', () => {
    const left = stand({ ...standing, body: at }, away);
    expect(createRunTracker(setDown).update(left)).toBe(true);
    expect(allDone(left, setDown)).toBe(true);
    expect(resultOf(left, setDown)).toMatchObject({
      reached: true,
      positionError: 0,
      angleError: 0,
      swap: { done: true },
    });
    const missed = stand({ ...standing, body: away }, at);
    expect(createRunTracker(setDown).update(missed)).toBe(false);
    expect(resultOf(missed, setDown).positionError).toBeCloseTo(Math.hypot(40, 3));
  });

  it.each([
    ['still carried', { ...carried, body: at }],
    ['not clear of it', { ...standing, body: at, clear: 0.9 }],
    ['not back at ride height', { ...standing, body: at, height: 'low' }],
  ] satisfies [string, SwapState][])('does not reach a set-down %s', (_, swap) => {
    const s = stand(swap, away);
    expect(createRunTracker(setDown).update(s)).toBe(false);
    expect(allDone(s, setDown)).toBe(false);
    expect(resultOf(s, setDown).swap?.done).toBe(false);
  });

  it('reaches a pick-up with the body carried and every step done', () => {
    const s = stand({ ...carried, body: at });
    expect(createRunTracker(pickUp).update(s)).toBe(true);
    expect(allDone(s, pickUp)).toBe(true);
    expect(createRunTracker(pickUp).update(stand({ ...carried, body: at }, at, { speed: 1 }))).toBe(
      false,
    );
  });

  it.each([
    ['the locks open', { locked: false }],
    ['the legs down', { legsDown: true }],
    ['the chassis raised', { height: 'high' }],
  ] satisfies [string, Partial<SwapState>][])('does not reach a pick-up with %s', (_, step) => {
    const s = stand({ ...carried, body: at, ...step });
    expect(createRunTracker(pickUp).update(s)).toBe(false);
    expect(allDone(s, pickUp)).toBe(false);
  });

  it('ticks and cues nothing for a standing body that is still to be picked up', () => {
    const cue = createRunTracker(pickUp).goalCue(stand({ ...standing, body: at }));
    expect(cue.state).toBe('away');
    expect(cue.tasks.filter(({ done }) => done)).toEqual([]);
  });

  it('ends unreached once it drove off with a step skipped, and lists the steps', () => {
    for (const e of [pickUp, setDown]) {
      const faults = { unlocked: 0, legsDown: 1, notLevel: 0 };
      const s = stand({ ...carried, body: at, faults });
      const tracker = createRunTracker(e);
      expect(tracker.ended(stand({ ...carried, body: at }))).toBe(false);
      expect(tracker.ended(s)).toBe(true);
      expect(tracker.update(s)).toBe(false);
      expect(tracker.goal(s)).toBe('away');
      expect(swapLines(resultOf(s, e))).toEqual([
        { fault: 'unlocked', count: 0 },
        { fault: 'legsDown', count: 1 },
        { fault: 'notLevel', count: 0 },
      ]);
    }
  });
});

describe('best results', () => {
  it('orders results: reached, then fewer events, then fewer direction changes, then less time', () => {
    const base = result();
    expect(compareResults(base, result({ reached: false }))).toBeLessThan(0);
    expect(compareResults(result({ reached: false }), result({ contacts: 5 }))).toBeGreaterThan(0);
    expect(compareResults(base, result({ contacts: 1 }))).toBeLessThan(0);
    expect(compareResults(base, result({ jackknifes: 1, directionChanges: 0 }))).toBeLessThan(0);
    expect(
      compareResults(result({ contacts: 2 }), result({ jackknifes: 1, directionChanges: 9 })),
    ).toBeGreaterThan(0);
    expect(
      compareResults(result({ contacts: 1 }), result({ jackknifes: 1, directionChanges: 9 })),
    ).toBeLessThan(0);
    expect(compareResults(base, result({ directionChanges: 1, time: 1 }))).toBeLessThan(0);
    expect(compareResults(base, result({ time: 31 }))).toBeLessThan(0);
    expect(compareResults(result({ time: 31 }), base)).toBeGreaterThan(0);
    expect(compareResults(base, result())).toBe(0);
  });

  it('never records a miss as a best', () => {
    const miss = result({ reached: false });
    expect(recordBest({}, miss)).toEqual({ best: {}, isNewBest: false, previous: null });
    const hit = recordBest({}, result()).best;
    const after = recordBest(hit, miss);
    expect(after.best).toBe(hit);
    expect(after.isNewBest).toBe(false);
    expect(after.previous).toEqual(result());
    expect(recordBest({ [KEY]: miss }, result({ time: 99 })).isNewBest).toBe(true);
  });

  it('keeps only better results', () => {
    const first = recordBest({}, result({ time: 30 }));
    expect(first.isNewBest).toBe(true);
    expect(first.best[KEY]).toEqual(result({ time: 30 }));

    const worse = recordBest(first.best, result({ time: 40 }));
    expect(worse.isNewBest).toBe(false);
    expect(worse.best).toBe(first.best);

    const better = recordBest(first.best, result({ time: 20 }));
    expect(better.isNewBest).toBe(true);
    expect(better.best[KEY]?.time).toBe(20);
  });

  it('reads stored results defensively', () => {
    const fingerprint = (): string => 'data-a';
    const parse = (raw: string | null) => parseBestResults(raw, fingerprint);
    expect(parse(null)).toEqual({});
    expect(parse('{')).toEqual({});
    expect(parse(JSON.stringify({ version: 1, results: {} }))).toEqual({});

    const valid = result();
    expect(parse(serializeBestResults({ [KEY]: valid }, fingerprint))).toEqual({ [KEY]: valid });

    const stored = { ...valid, fingerprint: 'data-a' };
    const noTime: Record<string, unknown> = {
      ...result({ trailerId: 'hueffermann-hpa-24-81-l' }),
      fingerprint: 'data-a',
    };
    delete noTime.time;
    const otherKey = bestKey(
      'reverse-bay',
      'man-le-18-280',
      'hueffermann-hpa-24-81-l',
      false,
      'day',
      false,
    );
    const raw = JSON.stringify({
      version: 2,
      results: { [KEY]: stored, [otherKey]: noTime, 'slalom/man-le-18-280/krone-azw-18': stored },
    });
    expect(parse(raw)).toEqual({ [KEY]: valid });
  });

  it('ranks assisted and unaided runs apart', () => {
    const unaided = recordBest({}, result({ time: 30 })).best;
    const assisted = recordBest(unaided, result({ assisted: true, time: 10 }));
    expect(assisted.isNewBest).toBe(true);
    expect(assisted.previous).toBeNull();
    expect(assisted.best[KEY]).toEqual(result({ time: 30 }));
    expect(
      assisted.best[bestKey('reverse-bay', 'man-le-18-280', 'krone-azw-18', true, 'day', false)]
        ?.time,
    ).toBe(10);
    expect(recordBest(assisted.best, result({ time: 40 })).previous?.time).toBe(30);
  });

  it('ranks solo runs apart and stores them', () => {
    const soloKey = bestKey('reverse-bay', 'man-le-18-280', null, false, 'day', false);
    expect(soloKey).toBe('reverse-bay/man-le-18-280/solo/unaided');
    const combination = recordBest({}, result({ time: 30 })).best;
    const solo = recordBest(combination, result({ trailerId: null, time: 50 }));
    expect(solo.isNewBest).toBe(true);
    expect(solo.previous).toBeNull();
    expect(solo.best[KEY]?.time).toBe(30);
    expect(solo.best[soloKey]?.time).toBe(50);
    const fingerprint = (): string => 'f';
    expect(parseBestResults(serializeBestResults(solo.best, fingerprint), fingerprint)).toEqual(
      solo.best,
    );
  });

  it('ranks night runs apart and leaves day keys unsuffixed', () => {
    expect(KEY).toBe('reverse-bay/man-le-18-280/krone-azw-18/unaided');
    const nightKey = bestKey('reverse-bay', 'man-le-18-280', 'krone-azw-18', false, 'night', false);
    expect(nightKey).toBe(`${KEY}/night`);
    const day = recordBest({}, result({ time: 30 })).best;
    const night = recordBest(day, result({ lighting: 'night', time: 50 }));
    expect(night.isNewBest).toBe(true);
    expect(night.previous).toBeNull();
    expect(night.best[KEY]?.time).toBe(30);
    expect(night.best[nightKey]?.time).toBe(50);
    expect(exerciseDone({ [nightKey]: result({ lighting: 'night' }) }, 'reverse-bay', false)).toBe(
      true,
    );
  });

  it('ranks mirror-only runs apart and reads bests stored before them as with the top view', () => {
    const mirrorsKey = bestKey('reverse-bay', 'man-le-18-280', 'krone-azw-18', false, 'day', true);
    expect(mirrorsKey).toBe(`${KEY}/mirrors`);
    expect(bestKey('reverse-bay', 'man-le-18-280', 'krone-azw-18', false, 'night', true)).toBe(
      `${KEY}/night/mirrors`,
    );
    const top = recordBest({}, result({ time: 30 })).best;
    const mirrors = recordBest(top, result({ mirrorsOnly: true, time: 50 }));
    expect(mirrors.isNewBest).toBe(true);
    expect(mirrors.previous).toBeNull();
    expect(mirrors.best[KEY]?.time).toBe(30);
    expect(mirrors.best[mirrorsKey]?.time).toBe(50);

    const fingerprint = (): string => 'f';
    const old: Record<string, unknown> = { ...result() };
    delete old['mirrorsOnly'];
    const raw = (results: Record<string, unknown>): string =>
      JSON.stringify({ version: 2, results });
    expect(parseBestResults(raw({ [KEY]: { ...old, fingerprint: 'f' } }), fingerprint)).toEqual({
      [KEY]: result(),
    });
    const stored = result({ mirrorsOnly: true });
    expect(
      parseBestResults(serializeBestResults({ [mirrorsKey]: stored }, fingerprint), fingerprint),
    ).toEqual({ [mirrorsKey]: stored });
    // A mirror-only result under the plain key, or a non-boolean flag, is dropped.
    const stray = { ...stored, fingerprint: 'f' };
    expect(parseBestResults(raw({ [KEY]: stray }), fingerprint)).toEqual({});
    expect(
      parseBestResults(raw({ [mirrorsKey]: { ...stray, mirrorsOnly: 1 } }), fingerprint),
    ).toEqual({});
  });

  it('reads bests stored before lighting as day and keeps night ones', () => {
    const fingerprint = (): string => 'f';
    const nightKey = bestKey('reverse-bay', 'man-le-18-280', 'krone-azw-18', false, 'night', false);
    const old: Record<string, unknown> = { ...result() };
    delete old['lighting'];
    const raw = (results: Record<string, unknown>): string =>
      JSON.stringify({ version: 2, results });
    expect(parseBestResults(raw({ [KEY]: { ...old, fingerprint: 'f' } }), fingerprint)).toEqual({
      [KEY]: result(),
    });
    const night = result({ lighting: 'night' });
    expect(
      parseBestResults(serializeBestResults({ [nightKey]: night }, fingerprint), fingerprint),
    ).toEqual({
      [nightKey]: night,
    });
    // A night result under a day key, or an unknown lighting, is dropped.
    const stray = { ...night, fingerprint: 'f' };
    expect(parseBestResults(raw({ [KEY]: stray }), fingerprint)).toEqual({});
    expect(parseBestResults(raw({ [KEY]: { ...stray, lighting: 'dusk' } }), fingerprint)).toEqual(
      {},
    );
    expect(parseBestResults(raw({ [KEY]: { ...stray, lighting: null } }), fingerprint)).toEqual({});
  });

  it('wipes bests stored before aids were recorded', () => {
    const legacy = JSON.stringify({
      version: 1,
      results: { 'reverse-bay/man-le-18-280/krone-azw-18': { ...result(), fingerprint: 'f' } },
    });
    expect(parseBestResults(legacy, () => 'f')).toEqual({});
  });

  it('keeps a stored result only for the data that produced it', () => {
    const other = result({ trailerId: 'hueffermann-hpa-24-81-l' });
    const otherKey = bestKey(other.exerciseId, other.truckId, other.trailerId, false, 'day', false);
    const fingerprint = (r: Pick<RunResult, 'exerciseId' | 'truckId' | 'trailerId'>): string =>
      r.trailerId === 'krone-azw-18' ? 'data-a' : 'data-b';
    const raw = (results: Record<string, unknown>): string =>
      JSON.stringify({ version: 2, results });
    expect(
      parseBestResults(
        raw({
          [KEY]: { ...result(), fingerprint: 'data-a' },
          [otherKey]: { ...other, fingerprint: 'data-a' },
        }),
        fingerprint,
      ),
    ).toEqual({ [KEY]: result() });
    expect(parseBestResults(raw({ [KEY]: result() }), fingerprint)).toEqual({});
  });
});

describe('debrief', () => {
  const tolerances = { position: 0.5, angle: 10 };

  it('judges position and angle against their tolerance, inclusive', () => {
    const [position, angle] = criteria(
      result({ positionError: 0.5, angleError: 10.1 }),
      tolerances,
    );
    expect(position?.passed).toBe(true);
    expect(angle?.passed).toBe(false);
  });

  it('tells a run that ended while moving from one that missed the target', () => {
    expect(endedMoving(result({ reached: false }), tolerances)).toBe(true);
    expect(endedMoving(result({ reached: false, positionError: 2 }), tolerances)).toBe(false);
    expect(endedMoving(result({ reached: false, waypointMissed: true }), tolerances)).toBe(false);
    expect(endedMoving(result(), tolerances)).toBe(false);
  });

  it('tells a procedure run that skipped a step, and lists the steps for the driver only', () => {
    const skipped = result({
      reached: false,
      coupling: { speed: 0.2, left: true, faults: { unchecked: 1, unconnected: 0 } },
    });
    const procedure = { procedure: { eyeLow: 0.15 } };
    expect(stepsSkipped(skipped, procedure)).toBe(true);
    expect(stepsSkipped(skipped, {})).toBe(false);
    expect(stepsSkipped({ ...skipped, reached: true }, procedure)).toBe(false);
    const done = { ...skipped, coupling: { speed: 0.2, left: true, faults: NO_FAULTS } };
    expect(stepsSkipped(done, procedure)).toBe(false);
    const einweiser = {
      runOver: false,
      faults: {
        inPath: 0,
        tooClose: 0,
        outOfSight: 0,
        signOutOfSight: 0,
        unclear: 0,
        lateHalt: 0,
        noAchtung: 0,
      },
      walkedBackwards: false,
    };
    const guided = { ...skipped, einweiser };
    expect(stepsSkipped(guided, procedure)).toBe(false);
    expect(stepLines(skipped)).toEqual([
      { fault: 'unchecked', count: 1 },
      { fault: 'unconnected', count: 0 },
    ]);
    expect(stepLines(guided)).toEqual([]);
    expect(stepLines(result())).toEqual([]);
  });

  it('reports a faster run as a negative time delta', () => {
    const d = deltasToBest(result({ time: 25, contacts: 1 }), result({ time: 30 }));
    expect(d?.time).toBe(-5);
    expect(d?.contacts).toBe(1);
  });

  it('compares only like with like', () => {
    expect(deltasToBest(result({ reached: false }), result())).toBeNull();
    expect(deltasToBest(result(), result({ reached: false }))).toBeNull();
  });
});

describe('replay events', () => {
  it('marks contacts, stops, the waypoint and the finish once each', () => {
    const scanner = createEventScanner(exercise({ x: 90, y: 25 }));
    const frames: Partial<SimSnapshot>[] = [
      { step: 1, speed: 1 },
      { step: 2, speed: 1, contacts: 1 },
      { step: 3, speed: 0, contacts: 1 },
      { step: 4, speed: 1, contacts: 1, truck: { x: 90, y: 25, heading: 0 } },
      { step: 5, speed: 0, contacts: 1, ...INSIDE },
      { step: 6, speed: 0, contacts: 1, ...INSIDE },
    ];
    for (const f of frames) scanner.update(snap(f));
    expect(scanner.events()).toEqual([
      { kind: 'contact', step: 2 },
      { kind: 'stop', step: 3 },
      { kind: 'waypoint', step: 4 },
      { kind: 'reached', step: 5 },
    ]);
  });
});

describe('runStartStep', () => {
  const control = (gear: 'P' | 'D', lever: number) => ({ steer: 0, lever, brake: false, gear });
  const log = (changes: InputLog['changes']): InputLog => ({
    version: 5,
    role: 'driver',
    layoutId: 'depot',
    exerciseId: null,
    truckId: 'man-le-18-280',
    trailerId: 'krone-azw-18',
    lighting: 'day',
    mirrorsOnly: false,
    steps: 500,
    changes,
  });

  it('skips idle changes and returns the first driving input', () => {
    const changes = [
      { step: 0, control: control('P', 0) },
      { step: 40, control: { ...control('P', 0), steer: 0.5 } },
      { step: 120, control: control('D', 0) },
    ];
    expect(runStartStep(log(changes))).toBe(120);
  });

  it('is the log end when the vehicle never got a driving input', () => {
    expect(runStartStep(log([{ step: 0, control: control('P', 0) }]))).toBe(500);
  });
});

describe('runSeconds', () => {
  it('matches the scored run time to the printed tenth for every start/end pair', () => {
    const tenth = (n: number): string => n.toFixed(1);
    for (let start = 0; start < 60; start++) {
      for (let end = start; end < 200; end++) {
        const scored = runResult(
          snap({ time: end * DT }),
          exercise(),
          'man-le-18-280',
          'krone-azw-18',
          true,
          true,
          false,
          start * DT,
          'day',
          false,
        ).time;
        expect(tenth(runSeconds(end, start))).toBe(tenth(scored));
      }
    }
  });

  it('is zero before the run starts', () => {
    expect(runSeconds(10, 40)).toBe(0);
  });
});
