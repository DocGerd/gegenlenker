import { describe, expect, it } from 'vitest';
import { exerciseById } from '../content/registry';
import { resolveRun } from '../content/run';
import {
  EINWEISER_FAULTS,
  HOLD_STEPS,
  type EinweiserResult,
  type SignId,
} from '../contracts/einweiser';
import type { Obstacle } from '../contracts/layout';
import type { SimSnapshot } from '../contracts/sim';
import { layoutOccluders, sightGeometry } from '../einweiser/sight';
import type { Reading } from '../einweiser/signs';
import { createEinweiserRun } from '../einweiser/track';
import { STILL, type Walker, type WalkKeys } from '../einweiser/walk';
import { createContactQuery } from '../sim/collision';
import { bodyFootprints } from '../sim/geometry';
import { createInputRecorder, replaySnapshots, type RunIds } from '../sim/replay';
import { createSimulation } from '../sim/simulation';
import {
  createEinweiserReplay,
  createEinweiserTracker,
  type EinweiserFacts,
  type EinweiserTracker,
} from './einweiser';
import { faultLines } from './debrief';
import { createEventScanner } from './replay-events';

const yard: RunIds = {
  layoutId: 'depot',
  exerciseId: null,
  truckId: 'man-le-18-280',
  trailerId: 'krone-azw-18',
  role: 'einweiser',
};
const slalom: RunIds = { ...yard, exerciseId: 'slalom' };

type Script = (step: number, s: SimSnapshot, w: Walker) => { keys: WalkKeys; sign: SignId | null };

/** What the tracker reads at a step besides the snapshots, which a replay reproduces by construction. */
const read = ({ before, held, moved, sign, inSight, reading }: EinweiserFacts) => ({
  step: before.step,
  held,
  // the track does not log his start, so a replay's first hold interval has none (`createTrackCursor`)
  moved: before.step < HOLD_STEPS && before.speed === 0 ? 0 : moved,
  sign,
  inSight,
  reading,
});

const scene = (ids: RunIds) => {
  const run = resolveRun(ids);
  const g = sightGeometry(run.truck, run.trailer);
  return { run, g, occluders: layoutOccluders(run.layout), contacts: run.contacts };
};

/** As `drive.ts` steps an Einweiser run: until the run-over ends it, or `steps`. */
function drive(ids: RunIds, script: Script, steps: number) {
  const { run, g, occluders } = scene(ids);
  const sim = createSimulation(run.params, run.start, run.contacts);
  let s = sim.snapshot();
  const einweiser = createEinweiserRun({ g, occluders, yard: run.layout.yard, start: s });
  const tracker = createEinweiserTracker(g, run.contacts);
  const recorder = createInputRecorder();
  const facts: ReturnType<typeof read>[] = [];
  const heading = einweiser.walker().heading;
  while (s.step < steps && !tracker.runOver()) {
    const { keys, sign } = script(s.step, s, einweiser.walker());
    const d = einweiser.step(s, { keys, heading, pitch: 0, sign });
    recorder.record(s.step, d.control);
    const before = s;
    s = sim.step(d.control);
    const f = {
      before,
      after: s,
      held: d.status.held,
      moved: d.moved,
      sign,
      inSight: d.perception.inSight,
      reading: d.reading,
    };
    tracker.update(f);
    facts.push(read(f));
  }
  const meta = {
    ...ids,
    lighting: 'day',
    mirrorsOnly: false,
    einweiser: einweiser.track(),
  } as const;
  return { log: recorder.finish(meta, s.step), result: tracker.result(), facts };
}

/** How far behind the trailer rear he stands, along its heading. */
const behind = (s: SimSnapshot, w: Walker): number =>
  -(
    (w.x - s.trailerRear.x) * Math.cos(s.trailer.heading) +
    (w.y - s.trailerRear.y) * Math.sin(s.trailer.heading)
  );
/** How far left of the trailer rear's centre he stands. */
const left = (s: SimSnapshot, w: Walker): number =>
  -(w.x - s.trailerRear.x) * Math.sin(s.trailer.heading) +
  (w.y - s.trailerRear.y) * Math.cos(s.trailer.heading);

type Case = {
  name: string;
  ids: RunIds;
  script: Script;
  expected: (r: EinweiserResult) => void;
  /** A reading the run must contain, so the case keeps covering it. */
  reads?: Reading['kind'];
};

const RUN_OVER: Case = {
  // Herkommen without Achtung, a walk backwards, then a jog into the reversing trailer's track.
  name: 'run over',
  ids: yard,
  script: (step, s, w) => ({
    keys:
      step >= 200 && step < 260
        ? { ...STILL, back: true }
        : s.speed !== 0 && behind(s, w) < 0.9
          ? { ...STILL, right: true, jog: true }
          : STILL,
    sign: step >= 30 ? 'herkommen' : null,
  }),
  expected: (r) => {
    expect(r.runOver).toBe(true);
    expect(r.walkedBackwards).toBe(true);
    expect(r.faults).toMatchObject({ noAchtung: 1, inPath: 1, tooClose: 1, lateHalt: 0 });
  },
};

const CASES: readonly Case[] = [
  RUN_OVER,
  // the truck solo: its rear end reverses into him
  { ...RUN_OVER, name: 'run over solo', ids: { ...yard, trailerId: null } },
  {
    // Achtung, Herkommen, then he steps into the trailer's track far enough back that the driver
    // stops for him: the in-path readings run up to the step the vehicle comes to rest.
    name: 'stopped for him in its path',
    ids: yard,
    script: (step, s, w) => ({
      keys:
        left(s, w) > 1.45
          ? behind(s, w) < 7
            ? { ...STILL, back: true }
            : { ...STILL, right: true }
          : STILL,
      sign: step < 60 ? 'achtung' : 'herkommen',
    }),
    expected: (r) => {
      expect(r.runOver).toBe(false);
      expect(r.faults).toMatchObject({ inPath: 1, noAchtung: 0 });
    },
    reads: 'inPath',
  },
  {
    // Achtung, then Herkommen while he backs away ahead of the trailer, into the slalom cones.
    name: 'late halt',
    ids: slalom,
    script: (step, s, w) => ({
      keys: behind(s, w) < 3 ? { ...STILL, back: true } : STILL,
      sign: step < 60 ? 'achtung' : 'herkommen',
    }),
    expected: (r) => {
      expect(r.runOver).toBe(false);
      expect(r.faults).toMatchObject({ noAchtung: 0, lateHalt: 1 });
    },
  },
];

describe('Einweiser scoring', () => {
  it.each(CASES)(
    'derives the live faults again from the log: $name',
    ({ ids, script, expected, reads }) => {
      const { log, result, facts } = drive(ids, script, 3000);
      expected(result);
      if (reads !== undefined) expect(facts.map((f) => f.reading.kind)).toContain(reads);
      const { run, g, occluders, contacts } = scene(log);
      const sim = createSimulation(run.params, run.start, run.contacts);
      if (log.einweiser === undefined) throw new Error('an Einweiser log has a track');
      const replay = createEinweiserReplay(
        { g, occluders, contacts },
        log.einweiser,
        sim.snapshot(),
      );
      // through the replay's event scanner, which feeds it
      const replayed: ReturnType<typeof read>[] = [];
      const scanner = createEventScanner(run.exercise, {
        ...replay,
        update: (s) => {
          const f = replay.update(s);
          replayed.push(read(f));
          return f;
        },
      });
      for (const s of replaySnapshots(log, sim)) scanner.update(s);
      // step by step, so a fact read a step late or off the wrong snapshot shows even when the counts agree
      expect(replayed).toEqual(facts);
      expect(replay.tracker.result()).toEqual(result);
    },
  );

  const standing = (() => {
    const { run } = scene(yard);
    return createSimulation(run.params, run.start, run.contacts).snapshot();
  })();
  const feed = (readings: readonly Reading[]) => {
    const { g, contacts } = scene(yard);
    const tracker = createEinweiserTracker(g, contacts);
    for (const reading of readings) {
      tracker.update({
        before: standing,
        after: standing,
        held: { x: standing.truck.x + 20, y: standing.truck.y, heading: 0 },
        moved: 0,
        sign: null,
        inSight: true,
        reading,
      });
    }
    return tracker;
  };
  const recognised = (sign: SignId | null): Reading => ({
    kind: 'recognised',
    sign,
    station: 'ahead',
  });

  it('ends a run only after a recognised Halt, kept until the next reading', () => {
    expect(feed([recognised('halt'), { kind: 'none' }]).halted()).toBe(true);
    expect(feed([recognised('haltGefahr')]).halted()).toBe(false);
    expect(feed([recognised('halt'), recognised(null)]).halted()).toBe(false);
    expect(feed([recognised('halt'), { kind: 'unclear', sign: 'halt' }]).halted()).toBe(false);
    expect(feed([recognised('halt'), { kind: 'lost' }]).halted()).toBe(false);
  });

  it('counts a run started without Achtung once', () => {
    const before = feed([recognised('herkommen'), recognised('entfernen')]).result();
    expect(before.faults.noAchtung).toBe(1);
    const after = feed([recognised('achtung'), recognised('herkommen')]).result();
    expect(after.faults.noAchtung).toBe(0);
  });

  it('counts a late halt at the warned wall, not at the cone touched on the way', () => {
    const { g } = scene(yard);
    const start = { truck: { x: 0, y: 0, heading: 0 } };
    const truck = bodyFootprints(
      g.params,
      createSimulation(g.params, start, () => null).snapshot(),
    )[0];
    if (truck === undefined) throw new Error('no truck footprint');
    const nose = truck.obb.cx + truck.obb.halfLength;
    const box = (id: string, from: number, soft: boolean): Obstacle => ({
      id,
      kind: soft ? 'cone' : 'wall',
      height: 1,
      ...(soft ? { soft: true } : {}),
      obb: { cx: nose + from + 0.2, cy: 0, halfLength: 0.2, halfWidth: 2, heading: 0 },
    });
    const contacts = createContactQuery([box('cone', 3.2, true), box('wall', 4, false)]);
    const sim = createSimulation(g.params, start, contacts);
    const tracker = createEinweiserTracker(g, contacts);
    let s = sim.snapshot();
    while (s.blocked === null && s.step < 2000) {
      const before = s;
      s = sim.step({ steer: 0, lever: 1, brake: false, gear: 'D' });
      tracker.update({
        before,
        after: s,
        held: { x: -30, y: 0, heading: 0 },
        moved: 0,
        sign: 'herkommen',
        inSight: true,
        reading: { kind: 'none' },
      });
    }
    expect(s).toMatchObject({ blocked: 'contact', contacts: 2, softContacts: 1 });
    expect(tracker.result().faults.lateHalt).toBe(1);
  });
});

describe("an Einweiser replay's reached marker", () => {
  const exercise = exerciseById('straight-reverse');
  const { run } = scene({ ...yard, layoutId: exercise.layout, exerciseId: exercise.id });
  const start = createSimulation(run.params, run.start, run.contacts).snapshot();
  const inTarget: SimSnapshot = {
    ...start,
    trailerRear: { x: exercise.target.pose.x, y: exercise.target.pose.y },
    trailer: { ...start.trailer, heading: exercise.target.pose.heading },
  };
  const reachedAfterHalt = (runOver: boolean): boolean => {
    const tracker = { halted: () => true, runOver: () => runOver } as EinweiserTracker;
    const scanner = createEventScanner(exercise, { update: () => undefined as never, tracker });
    scanner.update(inTarget);
    return scanner.events().some((e) => e.kind === 'reached');
  };

  it('is not set on the step he is run over: the live run ends there unreached', () => {
    expect(reachedAfterHalt(false)).toBe(true);
    expect(reachedAfterHalt(true)).toBe(false);
  });
});

describe('a coupling run', () => {
  const { run, g, contacts } = scene({ ...yard, exerciseId: 'coupling' });
  const sim = createSimulation(run.params, run.start, run.contacts);
  const uncoupled = sim.snapshot();
  let coupled = uncoupled;
  for (let i = 0; i < 5000 && coupled.hitch?.coupled !== true; i++)
    coupled = sim.step({ steer: 0, lever: 0.2, brake: false, gear: 'R' });
  /** He stands `ahead` m along the truck's axis from its rear axle, while it moves at `speed`. */
  const at = (s: SimSnapshot, speed: number, ahead: number): EinweiserFacts => {
    const { x, y, heading } = s.truck;
    const gear = speed < 0 ? ('R' as const) : ('D' as const);
    const moving = { ...s, speed, control: { ...s.control, gear } };
    const held = { x: x + ahead * Math.cos(heading), y: y + ahead * Math.sin(heading), heading };
    return {
      before: moving,
      after: moving,
      held,
      moved: 0,
      sign: null,
      inSight: true,
      reading: { kind: 'none' },
    };
  };

  it('cites §40(2) only for his stand in the path of the uncoupled approach to the eye', () => {
    const tracker = createEinweiserTracker(g, contacts);
    // behind the reversing truck, ahead of it pulling forward uncoupled, then ahead of the coupled rig
    // towing off, clear between each
    tracker.update(at(uncoupled, -0.5, 0.3 - run.params.truckRear));
    tracker.update(at(uncoupled, -0.5, 30));
    tracker.update(at(uncoupled, 0.5, run.params.truckFront - 0.3));
    tracker.update(at(uncoupled, 0.5, -30));
    tracker.update(at(coupled, 0.5, run.params.truckFront - 0.3));
    const result = tracker.result();
    expect(result.faults.inPath).toBe(3);
    expect(result.inPathCoupling).toBe(1);
    expect(faultLines(result, true).filter((l) => l.fault === 'inPath')).toEqual([
      { fault: 'inPath', count: 1, basis: 'dguv70Coupling', coupling: true },
      { fault: 'inPath', count: 2, basis: 'trainer' },
    ]);
  });

  it('keeps one line per fault kind in a run that does not couple', () => {
    const result = createEinweiserTracker(g, contacts).result();
    expect('inPathCoupling' in result).toBe(false);
    expect(faultLines(result).map((l) => l.fault)).toEqual(EINWEISER_FAULTS);
  });
});
