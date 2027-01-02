import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EXERCISE_IDS, ROLES, type EinweiserTrack, type InputLog } from '../contracts/exercise';
import { SIGN_IDS } from '../contracts/einweiser';
import { LAYOUT_IDS } from '../contracts/layout';
import { LIGHTING_MODES } from '../contracts/render';
import { TRAILER_IDS, TRUCK_IDS } from '../contracts/vehicle';
import {
  HITCH_TASKS,
  SWAP_TASKS,
  type ContactQuery,
  type ControlVector,
  type SimSnapshot,
  type StartState,
} from '../contracts/sim';
import { resolveCombination, resolveCoupling } from '../vehicles/resolve';
import { trailerById, truckById } from '../vehicles/registry';
import {
  createInputRecorder,
  createReplayCursor,
  MAX_REPLAY_STEPS,
  parseInputLog,
  replaySnapshots,
  serializeInputLog,
  type RunIds,
} from './replay';
import { createSimulation } from './simulation';

const params = resolveCombination(
  truckById('man-le-18-280'),
  trailerById('hueffermann-hpa-24-81-l'),
);
const start: StartState = { truck: { x: 3, y: -2, heading: 0.4 }, couplingAngle: 0.05 };
const contacts: ContactQuery = (bodies) =>
  bodies.some((b) => b.obb.cy > 12)
    ? { body: 'truck', obstacleId: 'fence', point: { x: 0, y: 0 } }
    : null;
const ids = {
  layoutId: 'depot',
  exerciseId: 'reverse-bay',
  truckId: 'man-le-18-280',
  trailerId: 'hueffermann-hpa-24-81-l',
} as const;
const meta = { ...ids, role: 'driver' } as const;
const recorded = { ...meta, lighting: 'day', mirrorsOnly: false } as const;

const ctl = (c: Partial<ControlVector>): ControlVector => ({
  steer: 0,
  lever: 0,
  brake: false,
  gear: 'D',
  ...c,
});

const script = (i: number): ControlVector => {
  if (i < 300) return ctl({ steer: 0.3, lever: 1 });
  if (i < 600) return ctl({ steer: -0.5 + i / 2000, lever: 0.8 });
  if (i < 700) return ctl({ steer: -0.5, lever: 0.8, brake: true });
  if (i < 1100) return ctl({ steer: 1, lever: 0.7, gear: 'R' });
  if (i < 1300) return ctl({ steer: -0.2, lever: 0.7, gear: 'N' });
  if (i < 1500) return ctl({ steer: -1, lever: 0.4 });
  return ctl({ lever: 0.4, gear: 'P' });
};

describe('replay', () => {
  it('a run replays identically from its input log', () => {
    const sim = createSimulation(params, start, contacts);
    const recorder = createInputRecorder();
    const live: SimSnapshot[] = [];
    for (let i = 0; i < 1800; i++) {
      const control = script(i);
      recorder.record(sim.snapshot().step, control);
      live.push(sim.step(control));
    }
    const log = recorder.finish(recorded, sim.snapshot().step);
    expect(log.steps).toBe(1800);
    const replayed = replaySnapshots(log, createSimulation(params, start, contacts));
    expect(replayed).toEqual(live);
  });

  it('a coupling run replays identically, its walk-round steps and the uncouple pulse included', () => {
    const jaw = resolveCoupling(truckById('man-le-18-280'), trailerById('hueffermann-hpa-24-81-l'));
    const parked: StartState = {
      truck: { x: 5, y: 0, heading: 0 },
      parked: {
        trailer: { eye: { x: 0, y: 0 }, heading: 0, turntable: 0, eyeHeight: jaw.height - 0.15 },
        jaw,
        jawOpen: false,
      },
    };
    const hitching = (i: number): ControlVector => {
      if (i === 0) return ctl({ brake: true, task: 'open' });
      if (i === 1) return ctl({ brake: true, task: 'height' });
      if (i < 1500) return ctl({ lever: 0.2, gear: 'R' });
      if (i < 1520) return ctl({ brake: true });
      if (i === 1520) return ctl({ brake: true, task: 'check' });
      if (i === 1521) return ctl({ brake: true, task: 'connect' });
      if (i < 1800) return ctl({ lever: 0.6 });
      if (i < 1900) return ctl({ brake: true });
      if (i === 1900) return ctl({ brake: true, uncouple: true });
      return ctl({ lever: 0.6 });
    };
    const sim = createSimulation(params, parked, contacts);
    const recorder = createInputRecorder();
    const live: SimSnapshot[] = [];
    for (let i = 0; i < 2200; i++) {
      const control = hitching(i);
      recorder.record(sim.snapshot().step, control);
      live.push(sim.step(control));
    }
    expect(live.map((s) => s.hitch?.coupled)).toContain(true);
    expect(live[live.length - 1]?.hitch).toMatchObject({
      coupled: false,
      faults: { unchecked: 0, unconnected: 0 },
    });
    const fingerprint = (): string => 'data-a';
    const log = parseInputLog(
      serializeInputLog(recorder.finish(recorded, sim.snapshot().step), fingerprint),
      fingerprint,
    );
    expect(log?.changes.filter((c) => c.control.uncouple === true)).toHaveLength(1);
    expect(log?.changes.flatMap((c) => c.control.task ?? [])).toEqual([
      'open',
      'height',
      'check',
      'connect',
    ]);
    if (log === null) throw new Error('log expected to load');
    expect(replaySnapshots(log, createSimulation(params, parked, contacts))).toEqual(live);
  });

  it('scrubbing to a step yields the state playing reaches', () => {
    const sim = createSimulation(params, start, contacts);
    const recorder = createInputRecorder();
    for (let i = 0; i < 1800; i++) {
      const control = script(i);
      recorder.record(sim.snapshot().step, control);
      sim.step(control);
    }
    const log = recorder.finish(recorded, sim.snapshot().step);
    const makeSim = () => createSimulation(params, start, contacts);
    const played = replaySnapshots(log, makeSim());
    let observed = 0;
    const cursor = createReplayCursor(log, makeSim, () => {
      observed = 0;
      return () => observed++;
    });
    for (const step of [900, 1799, 300, 301, 1500, 20, 1800, 650, 5000, -3]) {
      const target = Math.min(Math.max(step, 0), 1800);
      const snapshot = cursor.seek(step);
      expect(cursor.step()).toBe(target);
      expect(snapshot).toEqual(target === 0 ? makeSim().snapshot() : played[target - 1]);
      expect(observed).toBe(target);
    }
  });

  it('stores only control changes', () => {
    const recorder = createInputRecorder();
    const a = ctl({ steer: 0.2, lever: 1 });
    const b = ctl({ steer: 0.2, lever: 1, gear: 'R' });
    recorder.record(0, a);
    recorder.record(1, { ...a });
    recorder.record(2, b);
    recorder.record(3, { ...b });
    recorder.record(4, a);
    expect(recorder.finish(recorded, 5).changes).toEqual([
      { step: 0, control: a },
      { step: 2, control: b },
      { step: 4, control: a },
    ]);
  });

  it('stops recording at the replay limit', () => {
    const recorder = createInputRecorder();
    const a = ctl({ lever: 1 });
    recorder.record(0, a);
    recorder.record(MAX_REPLAY_STEPS, ctl({ gear: 'R' }));
    const log = recorder.finish(recorded, MAX_REPLAY_STEPS + 10);
    expect(log.changes).toEqual([{ step: 0, control: a }]);
    expect(log.steps).toBe(MAX_REPLAY_STEPS);
  });

  it('rejects malformed logs', () => {
    const valid: InputLog = {
      version: 5,
      ...recorded,
      steps: 10,
      changes: [
        { step: 0, control: ctl({ lever: 1 }) },
        { step: 4, control: ctl({ lever: 1, brake: true }) },
      ],
    };
    const fingerprint = (): string => 'data-a';
    const json = (o: object): string => JSON.stringify({ ...o, fingerprint: 'data-a' });
    const parse = (raw: string | null) => parseInputLog(raw, fingerprint);
    expect(parse(null)).toBeNull();
    expect(parse('[]')).toBeNull();
    expect(parse('not json')).toBeNull();
    expect(parse(json({ ...valid, version: 6 }))).toBeNull();
    expect(parse(json({ ...valid, role: undefined }))).toBeNull();
    expect(parse(json({ ...valid, role: 'pilot' }))).toBeNull();
    expect(parse(json({ ...valid, lighting: 'dusk' }))).toBeNull();
    expect(parse(json({ ...valid, lighting: undefined }))).toBeNull();
    expect(parse(json({ ...valid, mirrorsOnly: undefined }))).toBeNull();
    expect(parse(json({ ...valid, mirrorsOnly: 'yes' }))).toBeNull();
    expect(parse(json({ ...valid, truckId: 'scania-r' }))).toBeNull();
    expect(parse(json({ ...valid, steps: -1 }))).toBeNull();
    expect(parse(json({ ...valid, changes: [...valid.changes].reverse() }))).toBeNull();
    const pulse = (uncouple: unknown) => ({
      ...valid,
      changes: [{ step: 0, control: { ...ctl({}), uncouple } }],
    });
    expect(parse(json(pulse(false)))).toBeNull();
    expect(parse(json(pulse('yes')))).toBeNull();
    expect(parse(json(pulse(true)))?.changes[0]?.control.uncouple).toBe(true);
    expect(parse(json(valid))).toEqual(valid);
    expect(parse(json({ ...valid, exerciseId: null }))).toEqual({
      ...valid,
      exerciseId: null,
    });
  });

  it('round-trips lighting and reads a version 1 log as day', () => {
    const fingerprint = (): string => 'data-a';
    const night: InputLog = {
      version: 5,
      ...meta,
      lighting: 'night',
      mirrorsOnly: false,
      steps: 10,
      changes: [],
    };
    expect(parseInputLog(serializeInputLog(night, fingerprint), fingerprint)).toEqual(night);
    const v1 = JSON.stringify({
      version: 1,
      ...ids,
      steps: 10,
      changes: [],
      fingerprint: 'data-a',
    });
    expect(parseInputLog(v1, fingerprint)).toEqual({ ...night, lighting: 'day' });
    const v1Night = JSON.stringify({
      version: 1,
      ...ids,
      lighting: 'night',
      steps: 10,
      changes: [],
      fingerprint: 'data-a',
    });
    expect(parseInputLog(v1Night, fingerprint)?.lighting).toBe('day');
  });

  it('round-trips a mirror-only run and reads an older log as driven with the top view', () => {
    const fingerprint = (): string => 'data-a';
    const mirrors: InputLog = {
      version: 5,
      ...recorded,
      mirrorsOnly: true,
      steps: 10,
      changes: [],
    };
    expect(parseInputLog(serializeInputLog(mirrors, fingerprint), fingerprint)).toEqual(mirrors);
    const v2 = JSON.stringify({
      version: 2,
      ...ids,
      lighting: 'day',
      mirrorsOnly: true,
      steps: 10,
      changes: [],
      fingerprint: 'data-a',
    });
    expect(parseInputLog(v2, fingerprint)).toEqual({ ...mirrors, mirrorsOnly: false });
  });

  it('reads a version 3 log as driven, with its view and lighting', () => {
    const fingerprint = (): string => 'data-a';
    const v3 = {
      version: 3,
      ...ids,
      lighting: 'night',
      mirrorsOnly: true,
      steps: 10,
      changes: [{ step: 0, control: ctl({ lever: 1 }) }],
    } as const;
    const parsed = parseInputLog(JSON.stringify({ ...v3, fingerprint: 'data-a' }), fingerprint);
    if (parsed === null) throw new Error('log expected');
    expect(parsed).toEqual({ ...v3, version: 5, role: 'driver' });
    expect('einweiser' in parsed).toBe(false);
    expect(parseInputLog(serializeInputLog(parsed, fingerprint), fingerprint)).toEqual(parsed);
    const tagged = JSON.stringify({ ...v3, role: 'einweiser', fingerprint: 'data-a' });
    expect(parseInputLog(tagged, fingerprint)?.role).toBe('driver');
  });

  it('reads a version 4 log, its uncouple pulse included, and walk-round steps only from version 5', () => {
    const fingerprint = (): string => 'data-a';
    const parse = (o: object) =>
      parseInputLog(JSON.stringify({ ...o, fingerprint: 'data-a' }), fingerprint);
    const pulse = { ...ctl({ brake: true }), uncouple: true } as const;
    const v4 = { version: 4, ...recorded, steps: 10, changes: [{ step: 0, control: pulse }] };
    expect(parse(v4)).toEqual({ ...v4, version: 5 });
    expect(parse({ ...v4, role: 'einweiser' })).toBeNull();
    const stepped = (task: unknown, version = 5) => ({
      ...v4,
      version,
      changes: [{ step: 0, control: { ...ctl({ brake: true }), task } }],
    });
    for (const task of [...HITCH_TASKS, ...SWAP_TASKS]) {
      expect(parse(stepped(task))?.changes[0]?.control.task).toBe(task);
      expect(parse(stepped(task, 4))).toBeNull();
    }
    expect(parse(stepped('close'))).toBeNull();
    expect(parse(stepped(true))).toBeNull();
  });

  it('round-trips an Einweiser log and its track, and checks the track', () => {
    const fingerprint = (): string => 'data-a';
    const sample = { step: 0, x: 4, y: -3.5, heading: 1.2, pitch: -0.1 };
    const track: EinweiserTrack = {
      mode: 'steering',
      samples: [sample, { ...sample, step: 6, x: 4.01, heading: 1.25 }],
      signs: [
        { step: 0, sign: 'achtung' },
        { step: 40, sign: 'lenkenLinksVoll' },
        { step: 90, sign: null },
      ],
    };
    const log: InputLog = {
      version: 5,
      ...recorded,
      role: 'einweiser',
      einweiser: track,
      steps: 100,
      changes: [{ step: 50, control: ctl({ lever: 0.3, gear: 'R' }) }],
    };
    const parse = (o: object) =>
      parseInputLog(JSON.stringify({ ...o, fingerprint: 'data-a' }), fingerprint);
    const withTrack = (t: object) => parse({ ...log, einweiser: { ...track, ...t } });
    expect(parseInputLog(serializeInputLog(log, fingerprint), fingerprint)).toEqual(log);
    expect(parse({ ...log, einweiser: undefined })).toBeNull();
    expect(parse({ ...log, role: 'driver' })).toBeNull();
    expect(withTrack({ signs: [{ step: 0, sign: 'winken' }] })).toBeNull();
    expect(withTrack({ signs: [...track.signs].reverse() })).toBeNull();
    expect(withTrack({ samples: [{ ...sample, pitch: Number.NaN }] })).toBeNull();
    expect(withTrack({ samples: [{ ...sample, step: 0.5 }] })).toBeNull();
    expect(withTrack({ samples: undefined })).toBeNull();
    expect(withTrack({ samples: [] })).toBeNull();
    expect(withTrack({ signs: [] })).toEqual({ ...log, einweiser: { ...track, signs: [] } });
    // a log from before the signalling modes signalled the tail's direction
    expect(withTrack({ mode: undefined })?.einweiser?.mode).toBe('tail');
    expect(withTrack({ mode: 'wheel' })).toBeNull();
  });

  it('round-trips a solo run, driven or guided', () => {
    const fingerprint = (): string => 'data-a';
    const solo: InputLog = { version: 5, ...recorded, trailerId: null, steps: 10, changes: [] };
    const parse = (o: object) =>
      parseInputLog(JSON.stringify({ ...o, fingerprint: 'data-a' }), fingerprint);
    expect(parseInputLog(serializeInputLog(solo, fingerprint), fingerprint)).toEqual(solo);
    expect(parse({ ...solo, trailerId: 'none' })).toBeNull();
    expect(parse({ ...solo, trailerId: undefined })).toBeNull();
    expect(parse({ ...solo, version: 3, trailerId: ids.trailerId })).not.toBeNull();
    expect(parse({ ...solo, version: 3 })).toBeNull();
    const guided: InputLog = {
      ...solo,
      role: 'einweiser',
      einweiser: {
        mode: 'tail',
        samples: [{ step: 0, x: 0, y: 0, heading: 0, pitch: 0 }],
        signs: [],
      },
    };
    expect(parseInputLog(serializeInputLog(guided, fingerprint), fingerprint)).toEqual(guided);
  });

  it('drops a log whose ids resolve to no run', () => {
    const refused = (): string => {
      throw new Error('a coupling run is driven, with a trailer');
    };
    const raw = JSON.stringify({
      version: 5,
      ...recorded,
      steps: 1,
      changes: [],
      fingerprint: 'x',
    });
    expect(parseInputLog(raw, refused)).toBeNull();
  });

  it('accepts a log only for the data that produced it', () => {
    const valid: InputLog = { version: 5, ...recorded, steps: 10, changes: [] };
    const seen: unknown[] = [];
    const fingerprint = (ids: unknown): string => {
      seen.push(ids);
      return 'data-a';
    };
    expect(parseInputLog(JSON.stringify({ ...valid, fingerprint: 'data-a' }), fingerprint)).toEqual(
      valid,
    );
    expect(seen).toEqual([meta]);
    expect(
      parseInputLog(JSON.stringify({ ...valid, fingerprint: 'data-b' }), fingerprint),
    ).toBeNull();
    expect(parseInputLog(JSON.stringify(valid), fingerprint)).toBeNull();
  });
});

describe('replay (property)', () => {
  // Einweiser samples are not normalised at the source: JSON turns their -0 into 0
  const finite = fc.double({ noNaN: true, noDefaultInfinity: true }).map((v) => v + 0);
  const control: fc.Arbitrary<ControlVector> = fc.record(
    {
      steer: fc.double({ min: -1, max: 1, noNaN: true }),
      lever: fc.double({ min: 0, max: 1, noNaN: true }),
      brake: fc.boolean(),
      gear: fc.constantFrom('P', 'R', 'N', 'D'),
      uncouple: fc.constant(true as const),
      task: fc.constantFrom(...HITCH_TASKS, ...SWAP_TASKS),
    },
    { requiredKeys: ['steer', 'lever', 'brake', 'gear'] },
  );
  const steps = (max: number) =>
    fc
      .uniqueArray(fc.integer({ min: 0, max }), { maxLength: 12 })
      .map((s) => s.sort((a, b) => a - b));
  // as a recorder writes them
  const changes = steps(5000).chain((at) =>
    fc.tuple(...at.map(() => control)).map((controls) => {
      const recorder = createInputRecorder();
      at.forEach((step, i) => recorder.record(step, controls[i] as ControlVector));
      return recorder.finish(recorded, 0).changes;
    }),
  );
  const sample = (step: number) =>
    fc.record({ step: fc.constant(step), x: finite, y: finite, heading: finite, pitch: finite });
  const track: fc.Arbitrary<EinweiserTrack> = fc.record({
    mode: fc.constantFrom('tail', 'steering'),
    samples: steps(5000)
      .filter((at) => at.length > 0)
      .chain((at) => fc.tuple(...at.map(sample))),
    signs: steps(5000).chain((at) =>
      fc.tuple(
        ...at.map((step) =>
          fc.record({ step: fc.constant(step), sign: fc.constantFrom(null, ...SIGN_IDS) }),
        ),
      ),
    ),
  });
  const log: fc.Arbitrary<InputLog> = fc
    .record({
      layoutId: fc.constantFrom(...LAYOUT_IDS),
      exerciseId: fc.constantFrom(null, ...EXERCISE_IDS),
      truckId: fc.constantFrom(...TRUCK_IDS),
      trailerId: fc.constantFrom(null, ...TRAILER_IDS),
      lighting: fc.constantFrom(...LIGHTING_MODES),
      mirrorsOnly: fc.boolean(),
      steps: fc.integer({ min: 0, max: MAX_REPLAY_STEPS }),
      changes,
      einweiser: track,
      role: fc.constantFrom(...ROLES),
    })
    .map(({ einweiser, role, ...rest }) => ({
      version: 5 as const,
      role,
      ...(role === 'einweiser' ? { einweiser } : {}),
      ...rest,
    }));
  const fingerprint = (r: RunIds): string =>
    [r.layoutId, r.exerciseId, r.truckId, r.trailerId, r.role].join('/');

  it('a serialised input log parses back to itself, and only for its own fingerprint', async () => {
    await fc.assert(
      fc.property(log, (l) => {
        const raw = serializeInputLog(l, fingerprint);
        expect(parseInputLog(raw, fingerprint)).toEqual(l);
        expect(parseInputLog(raw, () => 'other data')).toBeNull();
      }),
      { numRuns: 200 },
    );
  });

  it('a -0 steer is recorded and simulated as 0', () => {
    const sim = createSimulation(params, start, contacts);
    const recorder = createInputRecorder();
    const held = ctl({ steer: -0, lever: -0 });
    recorder.record(0, held);
    const { control: stored } = sim.step(held);
    const [change] = recorder.finish(recorded, 1).changes;
    for (const v of [stored.steer, stored.lever, change?.control.steer, change?.control.lever]) {
      expect(Object.is(v, 0)).toBe(true);
    }
  });

  it('any held control sequence replays to the live snapshots, and seeking agrees', async () => {
    const noContact: ContactQuery = () => null;
    const makeSim = () => createSimulation(params, start, noContact);
    const held = fc
      .array(fc.tuple(control, fc.integer({ min: 1, max: 30 })), { minLength: 1, maxLength: 8 })
      .map((runs) => runs.flatMap(([c, n]) => Array.from({ length: n }, () => c)));
    const seek = fc.integer({ min: -2, max: 250 });
    const store = (): string => 'data-a';
    let deduped = false;
    await fc.assert(
      fc.property(held, fc.array(seek, { maxLength: 6 }), (controls, seeks) => {
        const sim = makeSim();
        const recorder = createInputRecorder();
        const live = controls.map((c) => {
          recorder.record(sim.snapshot().step, c);
          return sim.step(c);
        });
        const log = recorder.finish(recorded, sim.snapshot().step);
        deduped ||= log.changes.length < log.steps;
        // through JSON, as a stored run is
        const stored = parseInputLog(serializeInputLog(log, store), store);
        expect(stored).toEqual(log);
        if (stored === null) throw new Error('log expected to load');
        expect(replaySnapshots(stored, makeSim())).toEqual(live);
        const cursor = createReplayCursor(stored, makeSim, () => () => undefined);
        for (const s of seeks) {
          const target = Math.min(Math.max(s, 0), live.length);
          expect(cursor.seek(s)).toEqual(target === 0 ? makeSim().snapshot() : live[target - 1]);
        }
      }),
      { numRuns: 25 },
    );
    expect(deduped).toBe(true);
  });
});
