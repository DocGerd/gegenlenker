import { describe, expect, it } from 'vitest';
import { resolveRun } from '../content/run';
import type {
  ControlVector,
  Pose2,
  Simulation,
  SimSnapshot,
  SwapState,
  SwapTask,
} from '../contracts/sim';
import { hasTurntable, type RigParams, type TurntableVehicleParams } from '../contracts/vehicle';
import { trailerById, truckById, trucks } from '../vehicles/registry';
import { resolveCombination, resolveCoupling, resolveRig } from '../vehicles/resolve';
import { swapParamsOf } from '../vehicles/swap-body';
import { wrapAngle } from './angle';
import { obbOverlap } from './collision';
import { DOCK_SPEED } from './constants';
import { bodyFootprints } from './geometry';
import { predictCombination } from './predict';
import { createInputRecorder, parseInputLog, replaySnapshots, serializeInputLog } from './replay';
import { createSimulation } from './simulation';
import {
  bodyOffset,
  CLEAR_DISTANCE,
  guidedUnder,
  LEAVE_DISTANCE,
  offeredStep,
  standingContacts,
  swapRig,
  tunnelRoom,
} from './swap';

const DEG = Math.PI / 180;
const CAP = 30_000;
const krone = trailerById('krone-azw-18');
const carrier = swapParamsOf('krone-azw-18');
if (carrier === null) throw new Error('the Krone carries a swap body');
const swap = carrier;
const depot = resolveRun({
  layoutId: 'depot',
  exerciseId: null,
  truckId: 'man-le-18-280',
  trailerId: 'krone-azw-18',
  role: 'driver',
}).contacts;

const withTurntable = (p: RigParams): TurntableVehicleParams => {
  if (!hasTurntable(p)) throw new Error('turntable trailer expected');
  return p;
};
const rigs = trucks.map((truck) => ({
  id: truck.id,
  p: withTurntable(resolveCombination(truck, krone)),
}));
const p = withTurntable(resolveCombination(truckById('man-tgm-18-290-mzgw'), krone));

const BODY: Pose2 = { x: 8, y: 20, heading: 0 };
const BAY: Pose2 = { x: 48, y: 20, heading: 0 };
const PICK_UP = ['lower', 'raise', 'lock', 'legsUp', 'level'] as const;
const SET_DOWN = ['raise', 'legsDown', 'unlock', 'lower'] as const;

const ctl = (c: Partial<ControlVector>): ControlVector => ({
  steer: 0,
  lever: 0,
  brake: false,
  gear: 'D',
  ...c,
});
const clamp = (x: number, limit: number): number => Math.min(limit, Math.max(-limit, x));

/** `s.swap`, which every run here has. */
const swapOf = (s: SimSnapshot): SwapState => {
  if (s.swap === undefined) throw new Error('a run with a swap body');
  return s.swap;
};

const rear = (s: SimSnapshot, line: Pose2) => ({
  ...bodyOffset(swap, line, s.trailerRear),
  angle: wrapAngle(s.trailer.heading - line.heading),
});

/**
 * Feedback gains on the rear's lateral offset, the trailer's heading error, the turntable and the coupling
 * angle that settle reversing along a line at `rate` per metre (Ackermann's formula on the linearised rig).
 */
function gains(q: TurntableVehicleParams, rate: number): number[] {
  const { wheelbase, couplingOffset, drawbar, trailerWheelbase, trailerRearOverhang } = q;
  const a = [
    [0, -1, trailerRearOverhang / trailerWheelbase, 0],
    [0, 0, -1 / trailerWheelbase, 0],
    [0, 0, 1 / trailerWheelbase, -1 / drawbar],
    [0, 0, 0, 1 / drawbar],
  ];
  const swing = couplingOffset / (wheelbase * drawbar);
  const dot = (u: readonly number[], v: readonly number[]): number =>
    u.reduce((sum, x, i) => sum + x * (v[i] ?? 0), 0);
  const columns = [[0, 0, swing, -1 / wheelbase - swing]];
  while (columns.length < 4)
    columns.push(a.map((row) => dot(row, columns[columns.length - 1] ?? [])));
  // the row r with r · column = 0, 0, 0, 1, by elimination
  let rows = columns.map((column, i) => [...column, i === 3 ? 1 : 0]);
  for (let i = 0; i < 4; i++) {
    rows = [...rows.slice(0, i), ...rows.slice(i).sort((u, v) => size(v, i) - size(u, i))];
    const pivot = rows[i] ?? [];
    rows = rows.map((row, r) =>
      r === i
        ? row.map((x) => x / (pivot[i] ?? 1))
        : row.map((x, k) => x - ((row[i] ?? 0) / (pivot[i] ?? 1)) * (pivot[k] ?? 0)),
    );
  }
  let gain = rows.map((row) => row[4] ?? 0);
  for (let n = 0; n < 4; n++)
    gain = gain.map(
      (x, k) =>
        rate * x +
        dot(
          gain,
          a.map((row) => row[k] ?? 0),
        ),
    );
  return gain;
}
const size = (row: readonly number[], i: number): number => Math.abs(row[i] ?? 0);

/** The steer that brings the reversing trailer's rear onto `line`. */
function reverseAlong(q: TurntableVehicleParams, line: Pose2): (s: SimSnapshot) => number {
  const gain = gains(q, 0.35);
  return (s) => {
    const { lateral, angle } = rear(s, line);
    const errors = [clamp(lateral, 1), angle, s.turntableAngle, s.couplingAngle];
    const pull = gain.reduce((sum, g, i) => sum - g * (errors[i] ?? 0), 0);
    return clamp(Math.atan(pull) / q.maxRoadWheelAngle, 1);
  };
}

/** The steer that drives the truck forward onto `line`, looking `AHEAD` m along it. */
const AHEAD = 7;
function forwardAlong(q: TurntableVehicleParams, line: Pose2): (s: SimSnapshot) => number {
  return (s) => {
    const off = line.y - s.truck.y;
    const bearing = wrapAngle(Math.atan2(off, AHEAD) - s.truck.heading);
    const wheel = Math.atan((2 * q.wheelbase * Math.sin(bearing)) / Math.hypot(AHEAD, off));
    return clamp(wheel / q.maxRoadWheelAngle, 1);
  };
}

type Run = {
  readonly sim: Simulation;
  /** One step, which `each` sees. */
  step(control: ControlVector): SimSnapshot;
  /** Steps with `control` until `done`, or until the truck is blocked. */
  drive(
    control: (s: SimSnapshot) => Partial<ControlVector>,
    done: (s: SimSnapshot) => boolean,
  ): SimSnapshot;
  /** Brakes to a standstill. */
  halt(): SimSnapshot;
  /** Halts, then takes each of `tasks`, which the sequence must wait for. */
  take(...tasks: SwapTask[]): SimSnapshot;
};

function runOf(
  q: TurntableVehicleParams,
  truck: Pose2,
  body: Pose2 | null,
  each: (s: SimSnapshot, control: ControlVector) => void = () => undefined,
  turntableAngle = 0,
): Run {
  const sim = createSimulation(q, { truck, turntableAngle, swap: { params: swap, body } }, depot);
  const step = (control: ControlVector): SimSnapshot => {
    const s = sim.step(control);
    each(s, control);
    return s;
  };
  const halt = (): SimSnapshot => {
    let s = sim.snapshot();
    while (s.speed !== 0) s = step(ctl({ brake: true }));
    return s;
  };
  return {
    sim,
    step,
    halt,
    drive(control, done) {
      let s = sim.snapshot();
      for (let i = 0; i < CAP; i++) {
        s = step(ctl(control(s)));
        if (s.blocked !== null || done(s)) return s;
      }
      throw new Error('the run never got there');
    },
    take(...tasks) {
      let s = halt();
      for (const task of tasks) {
        expect(swapOf(s).next).toBe(task);
        s = step(ctl({ brake: true, task }));
      }
      return s;
    },
  };
}

/** The truck of a straight rig at `angle` to the body, its rear `gap` m out on a line that crosses the body's front end `lateral` m off the axis. */
function before(
  q: TurntableVehicleParams,
  { gap = 0.5, lateral = 0, angle = 0 }: { gap?: number; lateral?: number; angle?: number } = {},
): Pose2 {
  const length = q.couplingOffset + q.drawbar + q.trailerWheelbase + q.trailerRearOverhang;
  const back = gap / Math.cos(angle);
  return {
    x: BODY.x + swap.length + (back + length) * Math.cos(angle),
    y: BODY.y + lateral + (back + length) * Math.sin(angle),
    heading: angle,
  };
}

const atStop = (s: SimSnapshot): boolean => swapOf(s).seated;
const back =
  (lever: number, steer: (s: SimSnapshot) => number = () => 0) =>
  (s: SimSnapshot) => ({ gear: 'R' as const, lever, steer: steer(s) });
const pulled = (from: SimSnapshot, distance: number) => (s: SimSnapshot) =>
  Math.hypot(s.truck.x - from.truck.x, s.truck.y - from.truck.y) >= distance;

/** Lowered, backed straight under and raised. */
function raised(): Run {
  const run = runOf(p, before(p), BODY);
  run.take('lower');
  run.drive(back(0.2), atStop);
  run.take('raise');
  return run;
}

describe.each(rigs)('$id with the Krone', ({ p }) => {
  it('picks the body up from a start off its axis and pulls out clean', () => {
    const run = runOf(p, { x: 38, y: 20.5, heading: 0 }, BODY);
    run.take('lower');
    const under = run.drive(back(0.3, reverseAlong(p, BODY)), atStop);
    expect(swapOf(under)).toMatchObject({ under: true, seated: true, carried: false, clear: 0 });
    expect(swapOf(under).body).toEqual(BODY);
    const ready = run.take('raise', 'lock', 'legsUp', 'level');
    const s = run.drive(
      () => ({ lever: 0.6, steer: forwardAlong(p, BODY)(run.sim.snapshot()) }),
      (at) => at.trailerRear.x >= 30,
    );
    expect(swapOf(s)).toEqual({
      ...swapOf(ready),
      body: { ...s.trailerRear, heading: s.trailer.heading },
    });
    expect(swapOf(s)).toMatchObject({
      carried: true,
      under: false,
      height: 'ride',
      locked: true,
      legsDown: false,
      faults: { unlocked: 0, legsDown: 0, notLevel: 0 },
    });
    expect([s.contacts, s.jackknifes]).toEqual([0, 0]);
  });

  it('sets the body down straight in the bay and pulls out from under it clean', () => {
    const run = runOf(p, { x: 22, y: 15, heading: 0 }, null);
    const steer = forwardAlong(p, BAY);
    const on = (s: SimSnapshot) => ({ lever: 0.6, steer: steer(s) });
    run.drive(on, (s) => s.trailerRear.x >= BAY.x - 0.2);
    const down = run.take(...SET_DOWN);
    const { body } = swapOf(down);
    expect(body).toEqual({ ...down.trailerRear, heading: down.trailer.heading });
    expect(Math.hypot(body.x - BAY.x, body.y - BAY.y)).toBeLessThan(0.5);
    expect(Math.abs(body.heading)).toBeLessThan(3 * DEG);
    expect(swapOf(down)).toMatchObject({ carried: false, under: true, seated: true, next: null });

    const out = run.drive(on, (s) => swapOf(s).next !== null);
    expect(swapOf(out)).toMatchObject({ under: false, next: 'level', height: 'low', body });
    expect(swapOf(out).clear).toBeGreaterThanOrEqual(CLEAR_DISTANCE);
    const s = run.take('level');
    expect(swapOf(s)).toMatchObject({ height: 'ride', body, next: 'lower' });
    expect([s.contacts, s.jackknifes]).toEqual([0, 0]);
  });
});

describe('the order of work', () => {
  it('runs round: picked up, set down and picked up again', () => {
    const run = raised();
    run.take('lock', 'legsUp', 'level');
    run.take(...SET_DOWN);
    run.drive(
      () => ({ lever: 0.3 }),
      (s) => swapOf(s).next !== null,
    );
    run.take('level', 'lower');
    run.drive(back(0.2), atStop);
    const s = run.take('raise', 'lock', 'legsUp', 'level');
    expect(swapOf(s)).toMatchObject({ carried: true, next: 'raise' });
    expect(s.contacts).toBe(0);
  });

  it('offers no set-down after the pick-up a run ends with', () => {
    const run = raised();
    const offered = (pickUpOnly: boolean) => offeredStep(run.sim.snapshot(), pickUpOnly);
    for (const step of ['lock', 'legsUp', 'level'] as const) {
      expect(offered(true)).toBe(step);
      run.take(step);
    }
    expect([offered(true), offered(false)]).toEqual([null, 'raise']);
  });

  it('takes the body it just set down up again from outside, still lowered', () => {
    const run = runOf(p, before(p), null);
    run.take(...SET_DOWN);
    run.drive(
      () => ({ lever: 0.3 }),
      (s) => swapOf(s).clear > 0,
    );
    run.halt();
    const again = run.drive(back(0.2), atStop);
    expect(swapOf(again).next).toBe('raise');
    expect(swapOf(run.take('raise')).next).toBe('lock');
  });

  it('still waits for the trailer to be levelled after a correction under the body', () => {
    const run = runOf(p, before(p), null);
    run.take(...SET_DOWN);
    const on = () => ({ lever: 0.3 });
    run.drive(on, (s) => swapOf(s).clear > 0.2);
    run.halt();
    run.drive(back(0.2), (s) => swapOf(s).under);
    run.halt();
    run.drive(on, (s) => swapOf(s).clear >= CLEAR_DISTANCE);
    expect(swapOf(run.take('level')).height).toBe('ride');
  });

  it.each([
    [20, 'trailer', true],
    [60, 'drawbar', false],
  ])('raises a body again that it set down bent by %d°', (bend, struck, moves) => {
    const run = runOf(p, before(p), null, undefined, bend * DEG);
    const down = run.take(...SET_DOWN);
    expect(swapOf(down)).toMatchObject({ seated: true, next: null });
    const s = run.drive(
      () => ({ lever: 0.3 }),
      (at) => !swapOf(at).under,
    );
    expect(s).toMatchObject({ contact: { body: struck }, swap: { strike: 'leg' } });
    expect(s.truck.x > down.truck.x).toBe(moves);
    if (moves) {
      expect(swapOf(s).next).toBeNull();
      run.drive(back(0.2), atStop);
    }
    const again = run.take('raise', 'lock', 'legsUp', 'level');
    expect(again.blocked).toBeNull();
    expect(run.drive(() => ({ lever: 0.3 }), pulled(again, 2)).blocked).toBeNull();
  });

  it('lets a trailer raised too early be levelled again once it drives on', () => {
    const run = runOf(p, before(p), null);
    const from = run.take('raise');
    expect(swapOf(from).next).toBe('legsDown');
    run.drive(() => ({ lever: 0.3 }), pulled(from, 1));
    const level = run.take('level');
    const s = run.drive(() => ({ lever: 0.3 }), pulled(level, 3));
    expect(swapOf(s)).toMatchObject({
      next: 'raise',
      faults: { unlocked: 0, legsDown: 0, notLevel: 0 },
    });
  });

  it('holds the rig after raising at the stop until the controls ask for something else', () => {
    const run = runOf(p, before(p), BODY);
    run.take('lower');
    const on = ctl(back(0.3)(run.sim.snapshot()));
    const { trailerRear } = run.drive(
      () => on,
      (at) => atStop(at) && at.speed === 0,
    );
    let s = run.step({ ...on, task: 'raise' });
    for (const task of ['lock', 'legsUp', 'level'] as const) {
      for (let i = 0; i < 120; i++) s = run.step(on);
      expect([s.speed, swapOf(s).next]).toEqual([0, task]);
      run.step({ ...on, task });
    }
    expect(s.trailerRear.x).toBeCloseTo(trailerRear.x, 1);
    expect(run.step(ctl({ lever: 0.3 })).speed).toBeGreaterThan(0);
  });

  it('keeps holding until the lever is raised above where it stood at the raise', () => {
    const run = runOf(p, before(p), BODY);
    run.take('lower');
    run.drive(back(0.2), (at) => atStop(at) && at.speed === 0);
    const on = ctl({ lever: 0.3 });
    for (const task of PICK_UP.slice(1)) run.step({ ...on, task });
    const after = (control: ControlVector): SimSnapshot => {
      let s = run.step(control);
      for (let i = 0; i < 60; i++) s = run.step(control);
      return s;
    };
    for (const held of [{ lever: 0.2 }, { lever: 0.3 }, { steer: 1, lever: 0.3 }])
      expect(after(ctl(held)).speed).toBe(0);
    expect(after(ctl({ lever: 1 })).speed).toBeGreaterThan(0);
  });

  it('holds no rig that was blocked carrying the body as the set-down starts', () => {
    const wall = { cx: 0, cy: 8, halfLength: 100, halfWidth: 5, heading: 0 };
    const sim = createSimulation(
      p,
      { truck: { x: 0, y: 0, heading: 0 }, swap: { params: swap, body: null } },
      (bodies) => {
        const hit = bodies.find((b) => obbOverlap(b.obb, wall));
        return hit === undefined
          ? null
          : { body: hit.body, obstacleId: 'wall', point: { x: hit.obb.cx, y: 3 } };
      },
    );
    const on = ctl({ steer: 0.4, lever: 0.3 });
    let s = sim.step(on);
    for (let i = 0; i < CAP && s.blocked === null; i++) s = sim.step(on);
    expect(s).toMatchObject({ blocked: 'contact', speed: 0 });
    expect(swapOf(sim.step({ ...on, task: 'raise' })).next).toBe('legsDown');
    for (let i = 0; i < 300; i++) s = sim.step({ ...on, steer: -1 });
    expect(s.blocked).toBeNull();
    expect(s.speed).toBeGreaterThan(0);
  });

  it('offers ride height to a lowered trailer that leaves without the body', () => {
    const run = runOf(p, before(p), BODY);
    run.take('lower');
    const gone = run.drive(
      () => ({ lever: 1 }),
      (s) => swapOf(s).next !== null,
    );
    expect(swapOf(gone).clear).toBeGreaterThanOrEqual(LEAVE_DISTANCE);
    expect(swapOf(gone).clear).toBeLessThan(LEAVE_DISTANCE + 0.1);
    expect(swapOf(run.take('level'))).toMatchObject({ height: 'ride', next: 'lower' });
  });

  it('takes only the step it waits for, at a standstill, and a held one once', () => {
    const { sim } = runOf(p, before(p), BODY);
    for (const task of ['raise', 'lock', 'unlock', 'legsUp', 'legsDown', 'level'] as const)
      expect(swapOf(sim.step(ctl({ brake: true, task })))).toMatchObject({
        height: 'ride',
        locked: false,
        legsDown: true,
        next: 'lower',
      });
    sim.step(ctl({ lever: 1 }));
    expect(swapOf(sim.step(ctl({ lever: 1, task: 'lower' }))).height).toBe('ride');

    const run = raised();
    for (let i = 0; i < 30; i++) run.sim.step(ctl({ brake: true, task: 'lock' }));
    expect(swapOf(run.sim.snapshot())).toMatchObject({ locked: true, next: 'legsUp' });
  });

  it('waits for no step lowered short of the stop', () => {
    const run = runOf(p, before(p), BODY);
    expect(swapOf(run.take('lower')).next).toBeNull();
    run.drive(back(0.2), (s) => swapOf(s).under);
    expect(swapOf(run.halt())).toMatchObject({ under: true, seated: false, next: null });
  });
});

describe('going under the body', () => {
  it.each([
    ['just inside the capture', 0.95 * swap.capture, 0, true],
    ['just beside it', 1.05 * swap.capture, 0, false],
    ['just inside the angle', 0, 0.95 * swap.captureAngle, true],
    ['just beyond it', 0, 1.05 * swap.captureAngle, false],
  ])('enters %s, or meets the front end', (_, lateral, angle, enters) => {
    for (const side of [1, -1]) {
      const truck = before(p, { lateral: side * lateral, angle: side * angle });
      const run = runOf(p, truck, BODY);
      run.take('lower');
      const s = run.drive(back(0.2), (at) => swapOf(at).under);
      expect(swapOf(s)).toMatchObject({ under: enters, strike: enters ? null : 'offCentre' });
      expect(s.contacts).toBe(enters ? 0 : 1);
    }
  });

  it('holds the rear in the narrowing tunnel by turning the trailer alone', () => {
    let wall = 0;
    for (const side of [1, -1]) {
      const truck = before(p, { lateral: side * 0.9 * swap.capture });
      const run = runOf(p, truck, BODY, (s) => {
        if (!swapOf(s).under) return;
        const { depth, lateral } = rear(s, BODY);
        const room = tunnelRoom(swap, depth);
        expect(Math.abs(lateral)).toBeLessThan(room + 1e-9);
        if (Math.abs(lateral) > room - 1e-9) wall += 1;
        expect([s.truck.heading, s.dolly.heading]).toEqual([0, 0]);
      });
      run.take('lower');
      run.drive(back(0.2), (s) => rear(s, BODY).depth > 1.5 * swap.funnel);
      expect(Math.abs(rear(run.sim.snapshot(), BODY).lateral)).toBeLessThan(swap.play + 1e-9);
    }
    expect(wall).toBeGreaterThan(100);
  });

  it('lets a leg move the rear across the tunnel where the trailer fits there', () => {
    const reach = p.trailerWheelbase + p.trailerRearOverhang;
    const under = { under: true, height: 'low' } as const;
    const contacts = standingContacts(p, swap, BODY, under, () => null);
    let moved = 0;
    for (const side of [1, -1]) {
      for (let yaw = 0; yaw < 15 * DEG; yaw += 0.01 * DEG) {
        const heading = side * yaw;
        const dolly = {
          x: BODY.x + swap.length - 1.4 + reach * Math.cos(heading),
          y: BODY.y + side * swap.play * 0.99 + reach * Math.sin(heading),
        };
        const guided = guidedUnder(p, swap, BODY, dolly, heading);
        if (guided === heading) continue;
        moved += 1;
        const end = {
          x: dolly.x - reach * Math.cos(guided),
          y: dolly.y - reach * Math.sin(guided),
        };
        expect(bodyOffset(swap, BODY, end).lateral).toBeCloseTo(-side * swap.play, 9);
        const middle = reach - (reach + p.trailerFrontOverhang) / 2;
        const obb = {
          cx: dolly.x - middle * Math.cos(guided),
          cy: dolly.y - middle * Math.sin(guided),
          halfLength: (reach + p.trailerFrontOverhang) / 2,
          halfWidth: p.trailerWidth / 2,
          heading: guided,
        };
        expect(contacts([{ body: 'trailer', obb }])).toBeNull();
      }
    }
    expect(moved).toBeGreaterThan(20);
  });

  it('has the rear on the axis before it reaches the legs', () => {
    expect(tunnelRoom(swap, swap.legInset - swap.legSize / 2)).toBe(swap.play);
  });
});

describe('strikes', () => {
  it('meets the body unless lowered, and lowering frees the truck', () => {
    const run = runOf(p, before(p), BODY);
    const struck = run.drive(back(0.2), (s) => swapOf(s).under);
    expect(struck).toMatchObject({ blocked: 'contact', contacts: 1, contact: { self: false } });
    expect(swapOf(struck)).toMatchObject({ strike: 'notLowered', under: false });
    const freed = run.take('lower');
    expect(freed.blocked).toBeNull();
    expect(swapOf(freed).strike).toBeNull();
    expect(run.drive(back(0.2), atStop)).toMatchObject({ blocked: null, contacts: 1 });
  });

  it('meets a leg where the trailer goes in askew, and comes out again forwards', () => {
    const run = runOf(p, before(p, { lateral: 0.9 * swap.capture }), BODY);
    run.take('lower');
    const s = run.drive(back(0.2), atStop);
    expect(swapOf(s)).toMatchObject({ strike: 'leg', under: true, seated: false });
    expect(s.contacts).toBe(1);
    const held = run.sim.step(ctl(back(1)(s)));
    expect(held).toMatchObject({ blocked: 'contact', speed: 0, contacts: 1 });
    const out = run.drive(
      () => ({ lever: 0.3 }),
      (at) => swapOf(at).clear > 0,
    );
    expect(out).toMatchObject({ blocked: null, contacts: 1 });
  });

  it('meets a leg pulling out with the turntable bent', () => {
    for (const side of [1, -1]) {
      const run = runOf(p, before(p), null, undefined, side * 20 * DEG);
      run.take(...SET_DOWN);
      const s = run.drive(
        () => ({ lever: 0.3 }),
        (at) => !swapOf(at).under,
      );
      expect(swapOf(s)).toMatchObject({ strike: 'leg', under: true });
    }
  });

  it('reaches the stop at docking speed without a contact, faster with one', () => {
    for (const [lever, strike] of [
      [0.3, null],
      [1, 'hardStop'],
    ] as const) {
      const run = runOf(p, before(p), BODY);
      run.take('lower');
      let fastest = 0;
      const still = run.drive(
        (s) => {
          fastest = Math.max(fastest, -s.speed);
          return back(lever)(s);
        },
        (s) => atStop(s) && s.speed === 0,
      );
      expect(fastest > DOCK_SPEED).toBe(strike !== null);
      expect(swapOf(still)).toMatchObject({ seated: true, strike, next: 'raise' });
      expect(still.contacts).toBe(strike === null ? 0 : 1);
      // and it goes no further
      for (let i = 0; i < 200; i++) run.sim.step(ctl(back(0.2)(still)));
      expect(rear(run.sim.snapshot(), BODY).depth).toBeLessThanOrEqual(swap.length + 1e-9);
      expect(run.take('raise')).toMatchObject({ blocked: null, swap: { strike: null } });
    }
  });

  it('stops the truck at the body and at its legs', () => {
    // into the rear end, and along the side too near for the legs
    for (const [y, strike] of [
      [20, null],
      [20 + swap.width / 2 + p.truckWidth / 2 + 0.05, 'leg'],
    ] as const) {
      const run = runOf(p, { x: 14, y, heading: 0 }, { ...BODY, x: 30 });
      const s = run.drive(
        () => ({ lever: 0.5 }),
        () => false,
      );
      expect(s).toMatchObject({ contact: { body: 'truck', self: false }, swap: { strike } });
      const front = s.truck.x + p.truckFront;
      expect(front).toBeCloseTo(30 + (strike === null ? 0 : swap.legInset - swap.legSize / 2), 1);
    }
  });

  it('stops a trailer beside the body at its legs, which stand out', () => {
    const beside = (gap: number) => {
      const truck = { ...before(p), x: 30, y: BODY.y + (swap.width + p.trailerWidth) / 2 + gap };
      const s = createSimulation(p, { truck }, () => null).snapshot();
      const at = { ...s.trailerRear, heading: 0 };
      const contacts = standingContacts(
        p,
        swap,
        { ...at, y: BODY.y },
        { under: false, height: 'ride' },
        () => null,
      );
      return contacts(bodyFootprints(p, s).filter((b) => b.body === 'trailer'));
    };
    expect(beside(0.05)).toMatchObject({ body: 'trailer', swapStrike: 'leg' });
    expect(beside(0.2)).toBeNull();
  });
});

describe('driving off with steps skipped', () => {
  it.each([
    [[], { unlocked: 1, legsDown: 1, notLevel: 1 }],
    [['lock'], { unlocked: 0, legsDown: 1, notLevel: 1 }],
    [['lock', 'legsUp'], { unlocked: 0, legsDown: 0, notLevel: 1 }],
    [['lock', 'legsUp', 'level'], { unlocked: 0, legsDown: 0, notLevel: 0 }],
  ] as const)('after raising and %j counts %j, once', (tasks, faults) => {
    const run = raised();
    const from = run.take(...tasks);
    const on = () => ({ lever: 0.5 });
    expect(swapOf(run.drive(on, pulled(from, 1.4))).faults).toEqual({
      unlocked: 0,
      legsDown: 0,
      notLevel: 0,
    });
    expect(swapOf(run.drive(on, pulled(from, 1.6))).faults).toEqual(faults);
    expect(swapOf(run.drive(on, pulled(from, 8))).faults).toEqual(faults);
  });

  it('counts a set-down broken off, on top of an earlier one', () => {
    const run = raised();
    run.take('lock', 'legsUp');
    run.drive(() => ({ lever: 0.5 }), pulled(run.sim.snapshot(), 2));
    const from = run.take('level', 'raise', 'legsDown');
    const s = run.drive(() => ({ lever: 0.5 }), pulled(from, 2));
    expect(swapOf(s).faults).toEqual({ unlocked: 0, legsDown: 1, notLevel: 2 });
  });
});

describe('prediction beside a swap body', () => {
  const predicted = (run: Run, lever: number, lowered = true) => {
    if (lowered) run.take('lower');
    const s = run.sim.step(ctl(back(lever)(run.sim.snapshot())));
    const rig = swapRig(p, s, depot, swap);
    return { rig, ahead: predictCombination(rig.params, s, rig.contacts, Math.min(30, rig.reach)) };
  };

  it('ends at the front end lined up, and in a contact off the axis or not lowered', () => {
    const lined = predicted(runOf(p, before(p, { gap: 4 }), BODY), 0.3);
    expect(lined.ahead).toMatchObject({ lead: 'trailer', blocked: null });
    expect(lined.rig.reach).toBeCloseTo(4, 2);
    const off = before(p, { gap: 4, lateral: 2 * swap.capture });
    for (const run of [
      predicted(runOf(p, off, BODY), 0.3),
      predicted(runOf(p, before(p, { gap: 4 }), BODY), 0.3, false),
    ]) {
      expect(run.rig.reach).toBe(Infinity);
      expect(run.ahead.blocked).toBe('contact');
      expect(run.ahead.blockedAt).toBeCloseTo(4, 1);
    }
  });

  it('runs to the stop once under: a dock slowly, a contact fast', () => {
    const run = runOf(p, before(p, { lateral: 0.03 }), BODY);
    run.take('lower');
    run.drive(back(0.2), (s) => rear(s, BODY).depth > 2);
    run.halt();
    for (const [lever, blocked] of [
      [0.3, 'dock'],
      [1, 'contact'],
    ] as const) {
      const { ahead } = predicted(run, lever, false);
      expect(ahead.blocked).toBe(blocked);
      expect(ahead.blockedAt).toBeCloseTo(swap.length - 2, 0);
      run.halt();
    }
  });

  it('is the rig as it is once the body is carried', () => {
    const s = raised().sim.snapshot();
    expect(swapRig(p, s, depot, swap)).toEqual({ params: p, contacts: depot, reach: Infinity });
  });
});

/** Drives `script` from `truck`, then expects its stored log to replay to the same snapshots. */
function expectSameReplay(truck: Pose2, script: (run: Run) => void) {
  const live: SimSnapshot[] = [];
  const recorder = createInputRecorder();
  script(
    runOf(p, truck, BODY, (s, control) => {
      recorder.record(live.length, control);
      live.push(s);
    }),
  );
  const meta = {
    layoutId: 'depot',
    exerciseId: null,
    truckId: 'man-tgm-18-290-mzgw',
    trailerId: 'krone-azw-18',
    role: 'driver',
    lighting: 'day',
    mirrorsOnly: false,
  } as const;
  const fingerprint = (): string => 'data-a';
  const log = parseInputLog(
    serializeInputLog(recorder.finish(meta, live.length), fingerprint),
    fingerprint,
  );
  if (log === null) throw new Error('log expected to load');
  const again = createSimulation(p, { truck, swap: { params: swap, body: BODY } }, depot);
  expect(replaySnapshots(log, again)).toEqual(live);
  return { live, tasks: log.changes.flatMap((c) => c.control.task ?? []) };
}

describe('replay', () => {
  it('repeats a pick-up identically from its stored log', () => {
    const { tasks } = expectSameReplay({ x: 38, y: 20.5, heading: 0 }, (run) => {
      run.take('lower');
      run.drive(back(0.3, reverseAlong(p, BODY)), atStop);
      run.take('raise', 'lock', 'legsUp', 'level');
      run.drive(() => ({ lever: 0.6 }), pulled(run.sim.snapshot(), 3));
    });
    expect(tasks).toEqual(PICK_UP);
  });

  it('repeats a rig held after the raise and freed by the lever', () => {
    const { live } = expectSameReplay(before(p), (run) => {
      run.take('lower');
      run.drive(back(0.2), (s) => atStop(s) && s.speed === 0);
      const on = ctl({ lever: 0.3 });
      for (const task of PICK_UP.slice(1)) run.step({ ...on, task });
      for (let i = 0; i < 60; i++) run.step(on);
      for (let i = 0; i < 60; i++) run.step({ ...on, lever: 1 });
    });
    expect(live.at(-61)?.speed).toBe(0);
    expect(live.at(-1)?.speed).toBeGreaterThan(0);
  });

  it('repeats strikes, held blocks, faults and a set-down, steered with -0', () => {
    const { live } = expectSameReplay(before(p), (run) => {
      const reverse = () => ({ gear: 'R', lever: 1, steer: -0 }) as const;
      const hold = () => {
        for (let i = 0; i < 20; i++) run.step(ctl(reverse()));
      };
      run.drive(reverse, atStop);
      hold();
      run.take('lower');
      run.drive(reverse, (s) => atStop(s) && s.speed === 0);
      hold();
      run.take('raise', 'lock');
      run.drive(() => ({ lever: 0.5, steer: 1 }), pulled(run.sim.snapshot(), 3));
      run.take('legsUp', 'level', ...SET_DOWN);
      run.drive(
        () => ({ lever: 0.3, steer: 1 }),
        (s) => !swapOf(s).under,
      );
    });
    expect(new Set(live.map((s) => swapOf(s).strike))).toEqual(
      new Set([null, 'notLowered', 'hardStop', 'leg']),
    );
    expect(live.at(-1)?.swap?.faults).toEqual({ unlocked: 0, legsDown: 1, notLevel: 1 });
  });
});

it('refuses a swap body on a rig that cannot carry one, or beside a parked trailer', () => {
  const truck = truckById('man-tgm-18-290-mzgw');
  const start = { truck: before(p), swap: { params: swap, body: BODY } };
  const rigid = resolveRig(truck, trailerById('kaeser-m42-thw'));
  for (const params of [resolveRig(truck, null), rigid])
    expect(() => createSimulation(params, start, depot)).toThrow('swap body');
  const trailer = { eye: { x: 60, y: 20 }, heading: 0, turntable: 0 };
  const parked = { trailer, jaw: resolveCoupling(truck, krone) };
  expect(() => createSimulation(p, { ...start, parked }, depot)).toThrow('swap body');
});
