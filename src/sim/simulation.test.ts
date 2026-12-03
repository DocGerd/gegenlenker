import { describe, expect, it } from 'vitest';
import type { Obstacle } from '../contracts/layout';
import type {
  ContactQuery,
  ControlVector,
  Pose2,
  Prediction,
  Simulation,
  SimSnapshot,
  StartState,
  Vec2,
} from '../contracts/sim';
import {
  hasTurntable,
  type TurntableVehicleParams,
  type VehicleParams,
} from '../contracts/vehicle';
import { resolveCombination, resolveTruck } from '../vehicles/resolve';
import { RIGID_KINDS, rigidParams } from '../vehicles/rigid-fixture';
import { trailerById, trailers, truckById, trucks } from '../vehicles/registry';
import { wrapAngle } from './angle';
import { advanceClock } from './clock';
import { createContactQuery } from './collision';
import {
  ACCEL,
  BRAKE_DECEL,
  DECEL,
  DT,
  MAX_STEPS_PER_FRAME,
  EVENT_CLEAR_DISTANCE,
  PREDICT_DISTANCE,
  PREDICT_STEP,
  V_MAX,
} from './constants';
import { bodyFootprints } from './geometry';
import { contactAhead, NO_PREDICTION, predictCombination, warnAhead } from './predict';
import { pivotViolation } from './kinematics';
import { createSimulation } from './simulation';

const CAP = 100_000;
const deg = (d: number): number => (d * Math.PI) / 180;
const origin: StartState = { truck: { x: 0, y: 0, heading: 0 } };
const noContacts: ContactQuery = () => null;
const open = (p: VehicleParams): VehicleParams => ({
  ...p,
  couplingLimit: 3.1,
  turntableLimit: 3.1,
});
const turntableOf = (p: VehicleParams): TurntableVehicleParams => {
  if (!hasTurntable(p)) throw new Error('turntable trailer');
  return p;
};
const manKrone = (): VehicleParams =>
  resolveCombination(truckById('man-le-18-280'), trailerById('krone-azw-18'));
const pairs = trucks.flatMap((truck) =>
  trailers.map((trailer) => ({ truck, trailer, p: resolveCombination(truck, trailer) })),
);
const turntablePairs = pairs.filter(({ p }) => hasTurntable(p));

const ctl = (c: Partial<ControlVector>): ControlVector => ({
  steer: 0,
  lever: 0,
  brake: false,
  gear: 'D',
  ...c,
});

const last = <T>(xs: readonly T[]): T => {
  const x = xs[xs.length - 1];
  if (x === undefined) throw new Error('empty');
  return x;
};

const drive = (sim: Simulation, control: ControlVector, steps: number): SimSnapshot[] =>
  Array.from({ length: steps }, () => sim.step(control));

const driveUntil = (
  sim: Simulation,
  control: ControlVector | ((s: SimSnapshot) => ControlVector),
  done: (s: SimSnapshot) => boolean,
): SimSnapshot[] => {
  const out: SimSnapshot[] = [];
  let s = sim.snapshot();
  for (let i = 0; i < CAP && !done(s); i++) {
    s = sim.step(typeof control === 'function' ? control(s) : control);
    out.push(s);
  }
  return out;
};

/** Drives until the truck rear axle has travelled `metres`; returns the snapshots with their distances. */
const driveDistance = (
  sim: Simulation,
  control: ControlVector | ((s: SimSnapshot) => ControlVector),
  metres: number,
): { snaps: SimSnapshot[]; dist: number[] } => {
  const snaps: SimSnapshot[] = [];
  const dist: number[] = [];
  let prev = sim.snapshot();
  let travelled = 0;
  for (let i = 0; i < CAP && travelled < metres; i++) {
    const s = sim.step(typeof control === 'function' ? control(prev) : control);
    travelled += Math.hypot(s.truck.x - prev.truck.x, s.truck.y - prev.truck.y);
    snaps.push(s);
    dist.push(travelled);
    prev = s;
  }
  expect(travelled).toBeGreaterThanOrEqual(metres);
  return { snaps, dist };
};

const settleSteer = (sim: Simulation, steer: number): void => {
  driveUntil(sim, ctl({ steer }), (s) => s.steer === steer);
};

const u = (h: number): Vec2 => ({ x: Math.cos(h), y: Math.sin(h) });
const n = (h: number): Vec2 => ({ x: -Math.sin(h), y: Math.cos(h) });
const dist2 = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

describe('simulation', () => {
  it('full lock reproduces each truck’s sourced turning radius', () => {
    for (const truck of trucks) {
      const p = resolveCombination(truck, trailerById('krone-azw-18'));
      const sim = createSimulation(p, origin, noContacts);
      settleSteer(sim, 1);
      const wheel = (s: SimSnapshot): Vec2 => {
        const f = u(s.truck.heading);
        const l = n(s.truck.heading);
        return {
          x: s.truck.x + p.wheelbase * f.x - (p.frontTrack / 2) * l.x,
          y: s.truck.y + p.wheelbase * f.y - (p.frontTrack / 2) * l.y,
        };
      };
      let prev = sim.snapshot();
      const wheels = [wheel(prev)];
      let turned = 0;
      for (let i = 0; i < CAP && turned < 1.2 * 2 * Math.PI; i++) {
        const s = sim.step(ctl({ steer: 1, lever: 1 }));
        turned += wrapAngle(s.truck.heading - prev.truck.heading);
        wheels.push(wheel(s));
        prev = s;
      }
      expect(prev.blocked).toBeNull();
      let diameter = 0;
      for (const a of wheels) for (const b of wheels) diameter = Math.max(diameter, dist2(a, b));
      const radius = diameter / 2;
      expect(Math.abs(radius - truck.turningRadius.value / 1000)).toBeLessThan(0.02);
    }
  });

  it('a sustained full-lock forward circle raises no jackknife event', () => {
    // Without a full-lock steady state the dolly-axle circle is smaller than the trailer wheelbase.
    const holdsFullLock = (q: VehicleParams): boolean => {
      if (!hasTurntable(q)) return true;
      const coupling = Math.hypot(q.wheelbase / Math.tan(q.maxRoadWheelAngle), q.couplingOffset);
      return coupling ** 2 - q.drawbar ** 2 > q.trailerWheelbase ** 2;
    };
    for (const { p } of pairs) {
      const steer = holdsFullLock(p) ? 1 : 0.9;
      const sim = createSimulation(p, origin, noContacts);
      const { snaps } = driveDistance(sim, ctl({ steer, lever: 1 }), 300);
      const end = last(snaps);
      expect(end.jackknifes).toBe(0);
      expect(end.blocked).toBeNull();
    }
  });

  it('coupling and turntable constraints hold forward and reverse', () => {
    for (const { p } of turntablePairs) {
      const sim = createSimulation(p, origin, noContacts);
      const control =
        (gear: 'D' | 'R', amplitude: number) =>
        (s: SimSnapshot): ControlVector =>
          ctl({ steer: amplitude * Math.sin(0.8 * s.time), lever: 1, gear });
      const initial = sim.snapshot();
      const forward = driveDistance(sim, control('D', 0.6), 15).snaps;
      // Open-loop reversing folds a two-pivot trailer, so the reverse leg steers gently and stays short.
      const reverse = driveDistance(sim, control('R', 0.15), 8).snaps;
      expect(last(reverse).jackknifes).toBe(0);
      const snaps = [initial, ...forward, ...reverse];
      const slip = (a: { x: number; y: number; heading: number }, b: typeof a): number => {
        const mid = n(a.heading + wrapAngle(b.heading - a.heading) / 2);
        return Math.abs(((b.x - a.x) * mid.x + (b.y - a.y) * mid.y) / DT);
      };
      let prev: SimSnapshot | null = null;
      for (const s of snaps) {
        expect(Math.abs(dist2(s.coupling, s.dolly) - p.drawbar)).toBeLessThan(1e-9);
        expect(Math.abs(dist2(s.dolly, s.trailer) - turntableOf(p).trailerWheelbase)).toBeLessThan(
          1e-9,
        );
        const f = u(s.truck.heading);
        expect(Math.abs(s.coupling.x - (s.truck.x - p.couplingOffset * f.x))).toBeLessThan(1e-9);
        expect(Math.abs(s.coupling.y - (s.truck.y - p.couplingOffset * f.y))).toBeLessThan(1e-9);
        if (prev) {
          expect(slip(prev.dolly, s.dolly)).toBeLessThan(1e-3);
          expect(slip(prev.trailer, s.trailer)).toBeLessThan(1e-3);
        }
        prev = s;
      }
    }
  });

  it('positive steer turns left, and reversing with it swings the trailer rear left first', () => {
    for (const { p } of turntablePairs) {
      const forward = createSimulation(p, origin, noContacts);
      const turned = last(drive(forward, ctl({ steer: 0.5, lever: 1 }), 200));
      expect(turned.truck.heading).toBeGreaterThan(0);

      const reverse = createSimulation(p, origin, noContacts);
      const snaps = driveUntil(
        reverse,
        ctl({ steer: 0.5, lever: 1, gear: 'R' }),
        (s) => Math.abs(s.trailerRear.y) > 0.05,
      );
      expect(last(snaps).trailerRear.y).toBeGreaterThan(0);
      for (const s of snaps) {
        expect(s.trailerRear.y).toBeGreaterThan(-1e-6);
        expect(wrapAngle(s.truck.heading - s.dolly.heading)).toBeCloseTo(s.couplingAngle, 9);
        expect(wrapAngle(s.dolly.heading - s.trailer.heading)).toBeCloseTo(s.turntableAngle, 9);
      }
    }
  });

  it('straight reversing with a small disturbance diverges', () => {
    const sim = createSimulation(manKrone(), { ...origin, turntableAngle: deg(0.5) }, noContacts);
    const { snaps } = driveDistance(sim, ctl({ lever: 1, gear: 'R' }), 10);
    expect(Math.abs(last(snaps).turntableAngle)).toBeGreaterThan(deg(2.5));
  });

  it('straight forward driving damps the same disturbance', () => {
    const sim = createSimulation(manKrone(), { ...origin, couplingAngle: deg(2) }, noContacts);
    const end = last(driveDistance(sim, ctl({ lever: 1 }), 30).snaps);
    expect(Math.abs(end.couplingAngle)).toBeLessThan(deg(0.2));
    expect(Math.abs(end.turntableAngle)).toBeLessThan(deg(0.2));
  });

  const jackknifed = (): { sim: Simulation; p: VehicleParams; at: SimSnapshot } => {
    const p = manKrone();
    const sim = createSimulation(p, origin, noContacts);
    const at = last(
      driveUntil(sim, ctl({ steer: 1, lever: 1, gear: 'R' }), (s) => s.blocked !== null),
    );
    return { sim, p, at };
  };

  it('exceeding a pivot limit rejects the step, stops and counts one event', () => {
    const { p, at } = jackknifed();
    expect(['coupling', 'turntable']).toContain(at.blocked);
    expect(at.jackknifes).toBe(1);
    expect(at.speed).toBe(0);
    if (at.blocked === 'coupling') {
      expect(Math.abs(at.couplingAngle)).toBeLessThanOrEqual(p.couplingLimit);
    } else {
      expect(Math.abs(at.turntableAngle)).toBeLessThanOrEqual(turntableOf(p).turntableLimit);
    }
  });

  it('pushing on while blocked keeps the vehicle still and counts one event', () => {
    const { sim, at } = jackknifed();
    const pushed = drive(sim, ctl({ steer: 1, lever: 1, gear: 'R' }), 120);
    for (const s of pushed) {
      expect(s.truck).toEqual(at.truck);
      expect(s.jackknifes).toBe(1);
    }
    const end = last(drive(sim, ctl({ steer: 1, lever: 1 }), 60));
    expect(dist2(end.truck, at.truck)).toBeGreaterThan(0);
    expect(end.blocked).toBeNull();
    expect(end.jackknifes).toBe(1);
  });

  it('steering out of a blocked pivot at standstill frees the same direction without a new event', () => {
    const p = { ...manKrone(), couplingLimit: deg(10) };
    const sim = createSimulation(p, origin, noContacts);
    const at = last(
      driveUntil(sim, ctl({ steer: 1, lever: 1, gear: 'R' }), (s) => s.blocked !== null),
    );
    expect(at.blocked).toBe('coupling');
    const turning = driveUntil(sim, ctl({ steer: -1, gear: 'R' }), (s) => s.steer === -1);
    for (const s of turning) expect(s.truck).toEqual(at.truck);
    const freed = driveUntil(
      sim,
      ctl({ steer: -1, lever: 1, gear: 'R' }),
      (s) => dist2(s.truck, at.truck) > 0.3,
    );
    expect(dist2(last(freed).truck, at.truck)).toBeGreaterThan(0.3);
    for (const s of freed) expect(s.jackknifes).toBe(1);
  });

  const expectHeld = (snaps: readonly SimSnapshot[], at: SimSnapshot): void => {
    for (const s of snaps) {
      if (s.blocked !== null) expect(s.truck).toEqual(at.truck);
      expect(s.jackknifes).toBe(1);
    }
  };

  it('sweeping the wheel with the lever held stays in one episode until the fold eases', () => {
    const p = { ...manKrone(), couplingLimit: deg(10) };
    const sim = createSimulation(p, origin, noContacts);
    const at = last(
      driveUntil(sim, ctl({ steer: 1, lever: 1, gear: 'R' }), (s) => s.blocked !== null),
    );
    const sweep = driveUntil(
      sim,
      ctl({ steer: -1, lever: 1, gear: 'R' }),
      (s) => dist2(s.truck, at.truck) > 0.3,
    );
    expect(dist2(last(sweep).truck, at.truck)).toBeGreaterThan(0.3);
    expectHeld(sweep, at);
  });

  it('opposite lock that only slows the fold keeps the jackknife until driving forward', () => {
    const { sim, at } = jackknifed();
    const turning = driveUntil(sim, ctl({ steer: -1, gear: 'R' }), (s) => s.steer === -1);
    const pushed = drive(sim, ctl({ steer: -1, lever: 1, gear: 'R' }), 600);
    for (const s of [...turning, ...pushed]) expect(s.truck).toEqual(at.truck);
    expectHeld(pushed, at);
    expect(last(pushed).blocked).toBe(at.blocked);
    const end = last(drive(sim, ctl({ steer: -1, lever: 1 }), 60));
    expect(dist2(end.truck, at.truck)).toBeGreaterThan(0);
    expect(end.blocked).toBeNull();
    expect(end.jackknifes).toBe(1);
  });

  it('a contact rejects the step, stops and counts one event', () => {
    const wall: ContactQuery = (bodies) => {
      const trailer = bodies.find((b) => b.body === 'trailer');
      return trailer && trailer.obb.cx < -8
        ? { body: 'trailer', obstacleId: 'wall', point: { x: 0, y: 0 } }
        : null;
    };
    const sim = createSimulation(manKrone(), origin, wall);
    const reverse = ctl({ lever: 1, gear: 'R' });
    const at = last(driveUntil(sim, reverse, (s) => s.blocked !== null));
    expect(at.blocked).toBe('contact');
    expect(at.contacts).toBe(1);
    expect(at.speed).toBe(0);
    for (const s of drive(sim, reverse, 60)) {
      expect(s.truck).toEqual(at.truck);
      expect(s.contacts).toBe(1);
    }
    const end = last(drive(sim, ctl({ lever: 1 }), 30));
    expect(end.truck.x).toBeGreaterThan(at.truck.x);
    expect(end.blocked).toBeNull();
    expect(end.contacts).toBe(1);
  });

  it('wedged between two obstacles counts each once', () => {
    let gate = Infinity;
    const wedge: ContactQuery = (bodies) => {
      const truck = bodies.find((b) => b.body === 'truck');
      const trailer = bodies.find((b) => b.body === 'trailer');
      if (trailer && trailer.obb.cx < -8)
        return { body: 'trailer', obstacleId: 'wall', point: { x: 0, y: 0 } };
      return truck && truck.obb.cx > gate
        ? { body: 'truck', obstacleId: 'gate', point: { x: 0, y: 0 } }
        : null;
    };
    const sim = createSimulation(manKrone(), origin, wedge);
    const at = last(driveUntil(sim, ctl({ lever: 1, gear: 'R' }), (s) => s.blocked !== null));
    expect(at.contacts).toBe(1);
    const [truck] = bodyFootprints(manKrone(), at);
    gate = truck?.obb.cx ?? -Infinity;
    const forward = drive(sim, ctl({ lever: 1 }), 60);
    for (const s of forward) expect(s.truck).toEqual(at.truck);
    expect(last(forward).blocked).toBe('contact');
    expect(last(forward).contacts).toBe(2);
    for (const gear of ['R', 'D', 'R', 'D', 'R', 'D'] as const) {
      for (const s of drive(sim, ctl({ lever: 1, gear }), 30)) {
        // the rejected full step leaves up to one step of real gap to the wall
        expect(dist2(s.truck, at.truck)).toBeLessThanOrEqual(V_MAX * DT);
        expect(s.contacts).toBe(2);
      }
    }
  });

  it('the snapshot carries the touching body and point only while blocked by contact', () => {
    const wall = createContactQuery([
      {
        id: 'wall',
        kind: 'wall',
        height: 2,
        obb: { cx: 20, cy: 0, halfLength: 0.5, halfWidth: 10, heading: 0 },
      },
    ]);
    const sim = createSimulation(manKrone(), origin, wall);
    expect(sim.snapshot().contact).toBeNull();
    const at = last(driveUntil(sim, ctl({ lever: 1 }), (s) => s.blocked !== null));
    expect(at.contact?.body).toBe('truck');
    expect(at.contact?.point.x).toBeCloseTo(19.5, 1);
    expect(Math.abs(at.contact?.point.y ?? NaN)).toBeLessThan(2);
    expect(last(drive(sim, ctl({ lever: 1 }), 30)).contact).toEqual(at.contact);
    expect(last(drive(sim, ctl({ lever: 1, gear: 'R' }), 60)).contact).toBeNull();
  });

  it('grazing a wall counts one contact while the vehicle edges along it', () => {
    const wall = createContactQuery([
      {
        id: 'wall',
        kind: 'wall',
        height: 2,
        obb: { cx: 50, cy: -3.5, halfLength: 70, halfWidth: 0.5, heading: 0 },
      },
    ]);
    const sim = createSimulation(manKrone(), { truck: { x: 0, y: 0, heading: deg(-6) } }, wall);
    const at = last(driveUntil(sim, ctl({ lever: 1 }), (s) => s.blocked !== null));
    expect(at.blocked).toBe('contact');
    const edging = drive(sim, ctl({ steer: 0.075, lever: 1 }), 600);
    expect(dist2(last(edging).truck, at.truck)).toBeGreaterThan(0);
    expect(last(edging).blocked).toBe('contact');
    for (const s of edging) expect(s.contacts).toBe(1);
  });

  it('touching the same obstacle again after driving clear counts again', () => {
    const wall: ContactQuery = (bodies) => {
      const trailer = bodies.find((b) => b.body === 'trailer');
      return trailer && trailer.obb.cx < -8
        ? { body: 'trailer', obstacleId: 'wall', point: { x: 0, y: 0 } }
        : null;
    };
    const sim = createSimulation(manKrone(), origin, wall);
    const reverse = ctl({ lever: 1, gear: 'R' });
    expect(last(driveUntil(sim, reverse, (s) => s.blocked !== null)).contacts).toBe(1);
    driveDistance(sim, ctl({ lever: 1 }), EVENT_CLEAR_DISTANCE + 0.5);
    const again = last(driveUntil(sim, reverse, (s) => s.blocked !== null));
    expect(again.blocked).toBe('contact');
    expect(again.contacts).toBe(2);
  });

  it('drives through soft obstacles, counting each once a run, two at a time too', () => {
    const cone = (id: string, cx: number, cy: number): Obstacle => ({
      id,
      kind: 'cone',
      height: 0.8,
      soft: true,
      obb: { cx, cy, halfLength: 0.2, halfWidth: 0.2, heading: 0 },
    });
    const cones = createContactQuery([cone('a', 20, -0.5), cone('b', 20, 0.5), cone('c', 40, 0)]);
    const sim = createSimulation(manKrone(), origin, cones);
    const through = driveUntil(sim, ctl({ lever: 1 }), (s) => s.trailerRear.x > 45);
    const back = driveUntil(sim, ctl({ lever: 1, gear: 'R' }), (s) => s.truck.x < 10);
    for (const s of [...through, ...back]) expect(s.blocked).toBeNull();
    expect(through.find((s) => s.contacts > 0)?.contacts).toBe(2);
    expect(last(back)).toMatchObject({ contacts: 3, softContacts: 3 });
  });

  it('a soft contact hides no hard one: the wall behind a cone still blocks', () => {
    const query = createContactQuery([
      {
        id: 'cone',
        kind: 'cone',
        height: 0.8,
        soft: true,
        obb: { cx: 19, cy: 0, halfLength: 0.2, halfWidth: 0.2, heading: 0 },
      },
      {
        id: 'wall',
        kind: 'wall',
        height: 2,
        obb: { cx: 20, cy: 0, halfLength: 0.5, halfWidth: 10, heading: 0 },
      },
    ]);
    const sim = createSimulation(manKrone(), origin, query);
    const at = last(driveUntil(sim, ctl({ lever: 1 }), (s) => s.blocked !== null));
    expect(at).toMatchObject({ blocked: 'contact', contacts: 2, softContacts: 1 });
  });

  it('sweeping out of a pivot limit and straight back counts one jackknife', () => {
    const p = { ...manKrone(), couplingLimit: deg(10) };
    const sim = createSimulation(p, origin, noContacts);
    driveUntil(sim, ctl({ steer: 1, lever: 1, gear: 'R' }), (s) => s.blocked !== null);
    const out = driveUntil(sim, ctl({ steer: -1, lever: 1, gear: 'R' }), (s) => s.blocked === null);
    const from = last(out);
    const back = driveUntil(sim, ctl({ steer: 1, lever: 1, gear: 'R' }), (s) => s.blocked !== null);
    expect(last(back).blocked).toBe('coupling');
    expect(dist2(last(back).truck, from.truck)).toBeLessThan(EVENT_CLEAR_DISTANCE);
    for (const s of [...out, ...back]) expect(s.jackknifes).toBe(1);
  });

  const pathLength = (snaps: readonly SimSnapshot[]): number =>
    snaps.slice(1).reduce((sum, s, i) => {
      const prev = snaps[i];
      return prev ? sum + dist2(s.truck, prev.truck) : sum;
    }, 0);

  /** Contact when the truck box centre passes `gate.x`. */
  const gated = (gate: { x: number }): ContactQuery => {
    return (bodies) => {
      const truck = bodies.find((b) => b.body === 'truck');
      return truck && truck.obb.cx > gate.x
        ? { body: 'truck', obstacleId: 'gate', point: { x: 0, y: 0 } }
        : null;
    };
  };
  const truckCentreX = (s: SimSnapshot): number =>
    bodyFootprints(manKrone(), s)[0]?.obb.cx ?? Number.NaN;
  const driveToBlock = (sim: Simulation, control: ControlVector): SimSnapshot[] => {
    const from = sim.snapshot();
    return [from, ...driveUntil(sim, control, (s) => s.step > from.step && s.blocked !== null)];
  };

  it('every rejection restarts the clearing distance, counted or not', () => {
    const gate = { x: 0 };
    const sim = createSimulation(manKrone(), origin, gated(gate));
    gate.x = truckCentreX(sim.snapshot()) + 0.3;
    expect(last(driveToBlock(sim, ctl({ lever: 1 }))).contacts).toBe(1);
    let edged = 0;
    for (let i = 0; i < 4; i++) {
      gate.x += 0.3;
      const run = driveToBlock(sim, ctl({ lever: 1 }));
      expect(pathLength(run)).toBeLessThan(EVENT_CLEAR_DISTANCE);
      edged += pathLength(run);
      expect(last(run).blocked).toBe('contact');
      expect(last(run).contacts).toBe(1);
    }
    expect(edged).toBeGreaterThan(EVENT_CLEAR_DISTANCE);
  });

  it('a jackknife on the other side of the same pivot is a new event', () => {
    const p = { ...manKrone(), couplingLimit: deg(2) };
    const sim = createSimulation(p, origin, noContacts);
    const first = last(driveToBlock(sim, ctl({ steer: 1, lever: 1, gear: 'R' })));
    expect(first.blocked).toBe('coupling');
    expect(first.couplingAngle).toBeLessThan(0);
    expect(first.jackknifes).toBe(1);
    const run = driveToBlock(sim, ctl({ steer: 1, lever: 1 }));
    const second = last(run);
    expect(second.blocked).toBe('coupling');
    expect(second.couplingAngle).toBeGreaterThan(0);
    expect(pathLength(run)).toBeLessThan(EVENT_CLEAR_DISTANCE);
    expect(second.jackknifes).toBe(2);
  });

  it('reverse travel clears the incident too', () => {
    const gate = { x: 0 };
    const sim = createSimulation(manKrone(), origin, gated(gate));
    gate.x = truckCentreX(sim.snapshot()) + 0.3;
    expect(last(driveToBlock(sim, ctl({ lever: 1 }))).contacts).toBe(1);
    driveDistance(sim, ctl({ lever: 1, gear: 'R' }), EVENT_CLEAR_DISTANCE + 0.5);
    const again = last(driveToBlock(sim, ctl({ lever: 1 })));
    expect(again.blocked).toBe('contact');
    expect(again.contacts).toBe(2);
  });

  it('D to R while moving decelerates through zero and counts one direction change', () => {
    const sim = createSimulation(manKrone(), origin, noContacts);
    driveUntil(sim, ctl({ lever: 1 }), (s) => s.speed === V_MAX);
    let prev = sim.snapshot();
    const snaps = driveUntil(sim, ctl({ lever: 1, gear: 'R' }), (s) => s.speed === -V_MAX);
    expect(last(snaps).speed).toBe(-V_MAX);
    for (const s of snaps) {
      expect(s.speed).toBeLessThanOrEqual(prev.speed);
      expect(prev.speed - s.speed).toBeLessThanOrEqual(ACCEL * DT + DECEL * DT + 1e-12);
      prev = s;
    }
    expect(last(snaps).directionChanges).toBe(1);
  });

  it('steering is rate-limited and road-wheel angle follows the lock', () => {
    for (const truck of trucks) {
      const p = resolveCombination(truck, trailerById('krone-azw-18'));
      const sim = createSimulation(p, origin, noContacts);
      const steps = Math.ceil(1 / (p.steerRate * DT));
      const snaps = drive(sim, ctl({ steer: 1 }), steps);
      expect(snaps[0]?.steer).toBe(p.steerRate * DT);
      expect(snaps[steps - 2]?.steer).toBeLessThan(1);
      expect(last(snaps).steer).toBe(1);
      for (const s of snaps) expect(s.roadWheelAngle).toBe(s.steer * p.maxRoadWheelAngle);
    }
  });

  it('speed follows the latched lever and never exceeds the walking-pace cap', () => {
    const sim = createSimulation(manKrone(), origin, noContacts);
    const half = drive(sim, ctl({ lever: 0.5 }), 300);
    for (const s of half) expect(s.speed).toBeLessThanOrEqual(0.5 * V_MAX);
    expect(last(half).speed).toBe(0.5 * V_MAX);
    const over = drive(sim, ctl({ lever: 3 }), 300);
    for (const s of over) {
      expect(s.speed).toBeLessThanOrEqual(V_MAX);
      expect(s.control.lever).toBe(1);
    }
    expect(last(over).speed).toBe(V_MAX);
    let prev = last(over);
    for (const s of drive(sim, ctl({ lever: 1, brake: true }), 60)) {
      expect(prev.speed - s.speed).toBeCloseTo(Math.min(BRAKE_DECEL * DT, prev.speed), 12);
      expect(s.control.lever).toBe(1);
      prev = s;
    }
    expect(prev.speed).toBe(0);
    const reverse = drive(sim, ctl({ lever: 1, gear: 'R' }), 300);
    for (const s of reverse) expect(s.speed).toBeGreaterThanOrEqual(-V_MAX);
    expect(last(reverse).speed).toBe(-V_MAX);
  });

  it('clamps long frame gaps', () => {
    const clamped = advanceClock(0, 5);
    expect(clamped.steps).toBe(MAX_STEPS_PER_FRAME);
    expect(clamped.accumulator).toBeCloseTo(0, 9);
    expect(advanceClock(0, DT / 2).steps).toBe(0);
    expect(advanceClock(DT / 2, DT / 2).steps).toBe(1);
  });

  it('treats a negative or non-finite frame time as zero', () => {
    for (const frame of [-1, -DT, Number.NaN, Infinity, -Infinity]) {
      expect(advanceClock(DT / 2, frame)).toEqual({ steps: 0, accumulator: DT / 2 });
    }
  });

  describe('prediction', () => {
    const horizon = 10;

    /** Compares each predicted point with the driven path, matched by arc length. */
    const worstGap = (
      predicted: readonly Vec2[],
      start: Vec2,
      snaps: readonly Vec2[],
      dist: readonly number[],
    ): number => {
      expect(predicted).toHaveLength(horizon / PREDICT_STEP + 1);
      const points = [start, ...snaps];
      const arc = [0, ...dist];
      let worst = 0;
      predicted.forEach((point, k) => {
        const target = k * PREDICT_STEP;
        const j = Math.max(
          1,
          arc.findIndex((d) => d >= target),
        );
        const [a, b, da, db] = [points[j - 1], points[j], arc[j - 1], arc[j]];
        if (!a || !b || da === undefined || db === undefined) throw new Error('no bracket');
        const t = db === da ? 0 : (target - da) / (db - da);
        worst = Math.max(
          worst,
          dist2(point, { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }),
        );
      });
      return worst;
    };

    /** A corner of the leading end in the snapshot: truck front when driving forward, trailer rear when reversing. */
    const corner = (p: VehicleParams, gear: 'D' | 'R', s: SimSnapshot, side: 1 | -1): Vec2 => {
      const obb = bodyFootprints(p, s).find(
        (b) => b.body === (gear === 'D' ? 'truck' : 'trailer'),
      )?.obb;
      if (obb === undefined) throw new Error('no footprint');
      const along = gear === 'D' ? obb.halfLength : -obb.halfLength;
      return {
        x: obb.cx + along * Math.cos(obb.heading) - side * obb.halfWidth * Math.sin(obb.heading),
        y: obb.cy + along * Math.sin(obb.heading) + side * obb.halfWidth * Math.cos(obb.heading),
      };
    };
    const sides = [
      [1, (r: Prediction) => r.left],
      [-1, (r: Prediction) => r.right],
    ] as const;

    /** Drives from a snapshot taken before the wheels settle and compares each point by arc length. */
    const compare = (
      p: VehicleParams,
      gear: 'D' | 'R',
      steer: number,
      pick: (s: SimSnapshot) => Vec2,
      line: (predicted: Prediction) => readonly Vec2[],
    ): number => {
      const sim = createSimulation(p, origin, noContacts);
      const from = sim.step(ctl({ steer, gear }));
      expect(from.steer).not.toBe(steer);
      const predicted = line(predictCombination(p, from, noContacts, horizon));
      settleSteer(sim, steer);
      const start = sim.snapshot();
      const { snaps, dist } = driveDistance(sim, ctl({ steer, lever: 1, gear }), horizon);
      return worstGap(predicted, pick(start), snaps.map(pick), dist);
    };

    it('both corner lines from an unsettled standstill equal the corners driven once the wheels settle', () => {
      const p = open(manKrone());
      for (const gear of ['D', 'R'] as const) {
        for (const [side, line] of sides) {
          const worst = compare(p, gear, 0.4, (s) => corner(p, gear, s, side), line);
          expect(worst).toBeLessThan(0.02);
        }
      }
    });

    it('both corner lines from a moving start follow the wheels still ramping to the target', () => {
      for (const gear of ['D', 'R'] as const) {
        const p = open(manKrone());
        for (const [side, line] of sides) {
          const sim = createSimulation(p, origin, noContacts);
          const cruise = ctl({ lever: 1, gear });
          driveUntil(sim, cruise, (s) => Math.abs(s.speed) === V_MAX);
          const turn = ctl({ steer: 0.6, lever: 1, gear });
          const from = last(drive(sim, turn, 10));
          expect(Math.abs(from.speed)).toBe(V_MAX);
          expect(from.steer).toBeGreaterThan(0);
          expect(from.steer).toBeLessThan(1);
          const predicted = line(predictCombination(p, from, noContacts, horizon));
          const { snaps, dist } = driveDistance(sim, turn, horizon);
          const worst = worstGap(
            predicted,
            corner(p, gear, from, side),
            snaps.map((s) => corner(p, gear, s, side)),
            dist,
          );
          expect(worst).toBeLessThan(0.02);
        }
      }
    });

    it('the corridor leads with the trailer rear in R and the truck front in D, whatever the steer', () => {
      const p = manKrone();
      for (const [gear, lead] of [
        ['D', 'truck'],
        ['R', 'trailer'],
      ] as const) {
        for (const steer of [-0.5, 0, 0.5]) {
          const sim = createSimulation(p, origin, noContacts);
          const from = sim.step(ctl({ steer, gear }));
          const predicted = predictCombination(p, from, noContacts);
          expect(predicted.lead).toBe(lead);
          expect(predicted.left).toHaveLength(predicted.right.length);
          // left and right share one cross-section at every sample
          for (const [side, line] of sides) {
            const first = line(predicted)[0];
            if (first === undefined) throw new Error('no first sample');
            expect(dist2(first, corner(p, gear, from, side))).toBeLessThan(1e-9);
          }
        }
      }
    });

    it('the first sample spans the leading end: the trailer rear in R, the truck front in D', () => {
      for (const { p } of pairs) {
        for (const gear of ['D', 'R'] as const) {
          for (const steer of [-0.5, 0.5]) {
            const from = createSimulation(p, origin, noContacts).step(ctl({ steer, gear }));
            const predicted = predictCombination(p, from, noContacts);
            const [left, right] = [predicted.left[0], predicted.right[0]];
            if (left === undefined || right === undefined) throw new Error('no first sample');
            const mid = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
            const centre =
              gear === 'R'
                ? from.trailerRear
                : {
                    x: from.truck.x + p.truckFront * Math.cos(from.truck.heading),
                    y: from.truck.y + p.truckFront * Math.sin(from.truck.heading),
                  };
            expect(dist2(mid, centre)).toBeLessThan(1e-9);
            // the overall width, also behind a housing narrower than its mudguards
            expect(dist2(left, right)).toBeCloseTo(gear === 'R' ? p.trailerWidth : p.truckWidth, 9);
          }
        }
      }
    });

    it('the corridor of steer s mirrors that of -s, and its lines are equally long at steer 0', () => {
      const arc = (line: readonly Vec2[]): number =>
        line.slice(1).reduce((sum, b, i) => sum + dist2(b, line[i] ?? b), 0);
      for (const { p } of pairs) {
        for (const gear of ['D', 'R'] as const) {
          const at = (steer: number): Prediction =>
            predictCombination(
              p,
              createSimulation(p, origin, noContacts).step(ctl({ steer, gear })),
              noContacts,
            );
          for (const steer of [0.2, 0.6, 1]) {
            const [a, b] = [at(steer), at(-steer)];
            const n = a.left.length;
            expect(n).toBeGreaterThan(1);
            expect([a.right.length, b.left.length, b.right.length]).toEqual([n, n, n]);
            for (const [from, to] of [
              [a.left, b.right],
              [a.right, b.left],
            ] as const) {
              from.forEach((point, k) => {
                const mate = to[k];
                if (mate === undefined) throw new Error('missing mirror point');
                expect(dist2(point, { x: mate.x, y: -mate.y })).toBeLessThan(1e-6);
              });
            }
          }
          const straight = at(0);
          expect(arc(straight.left)).toBeCloseTo(arc(straight.right), 9);
          expect(straight.left.length).toBeGreaterThan(1);
        }
      }
    });

    it('reversing with held steer ends where the combination blocks', () => {
      const p = manKrone();
      for (const steer of [0.1, 0.4, 1]) {
        const sim = createSimulation(p, origin, noContacts);
        settleSteer(sim, steer);
        const reverse = ctl({ steer, lever: 1, gear: 'R' });
        const predicted = predictCombination(p, sim.step({ ...reverse, lever: 0 }), noContacts);
        const at = last(driveUntil(sim, reverse, (s) => s.blocked !== null));
        expect(predicted.blocked).toBe(at.blocked);
        expect(contactAhead(predicted)).toBe(false);
        for (const [side, line] of sides) {
          expect(dist2(last(line(predicted)), corner(p, 'R', at, side))).toBeLessThan(0.1);
        }
      }
    });

    it('stops at a contact like the simulation, whichever body touches', () => {
      const p = manKrone();
      const cases = [
        { gear: 'R', reached: (x: number) => x < -8 },
        { gear: 'D', reached: (x: number) => x > 8 },
      ] as const;
      for (const { gear, reached } of cases) {
        const wall: ContactQuery = (bodies) => {
          const hit = bodies.find((b) => reached(b.obb.cx));
          return hit ? { body: hit.body, obstacleId: 'wall', point: { x: 0, y: 0 } } : null;
        };
        const sim = createSimulation(p, origin, wall);
        const drive = ctl({ lever: 1, gear });
        const predicted = predictCombination(p, sim.step({ ...drive, lever: 0 }), wall);
        const at = last(driveUntil(sim, drive, (s) => s.blocked !== null));
        expect(predicted.blocked).toBe('contact');
        for (const [side, line] of sides) {
          expect(dist2(last(line(predicted)), corner(p, gear, at, side))).toBeLessThan(0.1);
        }
      }
    });

    it('flags a contact ahead only inside the warning distance', () => {
      const p = manKrone();
      const sim = createSimulation(p, origin, noContacts);
      const stand = sim.step(ctl({ gear: 'D' }));
      const front = bodyFootprints(p, stand)[0]?.obb.cx ?? Number.NaN;
      const wallAhead =
        (gap: number): ContactQuery =>
        (bodies) => {
          const hit = bodies.find((b) => b.obb.cx > front + gap);
          return hit ? { body: hit.body, obstacleId: 'wall', point: { x: 0, y: 0 } } : null;
        };

      const clear = predictCombination(p, stand, noContacts);
      expect(clear.blockedAt).toBeNull();
      expect(contactAhead(clear)).toBe(false);

      const near = predictCombination(p, stand, wallAhead(2));
      expect(near.blockedAt).toBeCloseTo(2, 1);
      expect(contactAhead(near)).toBe(true);

      const far = predictCombination(p, stand, wallAhead(10));
      expect(far.blockedAt).toBeCloseTo(10, 1);
      expect(contactAhead(far)).toBe(false);
    });

    it('runs through soft obstacles, standing in one too, and stops at a hard one behind them', () => {
      const p = manKrone();
      const stand = createSimulation(p, origin, noContacts).step(ctl({ gear: 'D' }));
      const truck = bodyFootprints(p, stand)[0]?.obb;
      if (truck === undefined) throw new Error('no truck footprint');
      const nose = truck.cx + truck.halfLength;
      const box = (id: string, cx: number, soft: boolean): Obstacle => ({
        id,
        kind: soft ? 'cone' : 'wall',
        height: 1,
        ...(soft ? { soft: true } : {}),
        obb: { cx, cy: 0, halfLength: 0.2, halfWidth: 3, heading: 0 },
      });
      const cones = [box('in', truck.cx, true), box('ahead', nose + 1, true)];
      expect(createContactQuery(cones)(bodyFootprints(p, stand))?.soft).toEqual(['in']);

      const through = predictCombination(p, stand, createContactQuery(cones));
      expect(through).toMatchObject({ blocked: null, blockedAt: null });
      expect(through.left).toHaveLength(PREDICT_DISTANCE / PREDICT_STEP + 1);
      expect(contactAhead(through)).toBe(false);

      const walled = predictCombination(
        p,
        stand,
        createContactQuery([...cones, box('wall', nose + 2.2, false)]),
      );
      expect(walled.blocked).toBe('contact');
      expect(walled.blockedAt).toBeCloseTo(2, 1);
      expect(contactAhead(walled)).toBe(true);
    });

    it('warns of a limit stop like a contact, inside the warning distance only', () => {
      const at = (blocked: 'contact' | 'coupling' | 'turntable', blockedAt: number) =>
        warnAhead({ ...NO_PREDICTION, blocked, blockedAt });
      expect(at('contact', 1)).toBe('contact');
      expect(at('coupling', 1)).toBe('limit');
      expect(at('turntable', 1)).toBe('limit');
      expect(at('turntable', 10)).toBeNull();
      expect(warnAhead(NO_PREDICTION)).toBeNull();
    });

    it('keeps both lines to the full horizon on a circle and ends them together at a block', () => {
      const p = open(manKrone());
      const sim = createSimulation(p, origin, noContacts);
      settleSteer(sim, 1);
      const circle = predictCombination(p, sim.snapshot(), noContacts);
      expect(circle.left).toHaveLength(PREDICT_DISTANCE / PREDICT_STEP + 1);
      expect(circle.right).toHaveLength(circle.left.length);
      expect(circle.blocked).toBeNull();

      const wall: ContactQuery = (bodies) =>
        bodies.some((b) => b.body === 'trailer' && b.obb.cy > 8)
          ? { body: 'trailer', obstacleId: 'wall', point: { x: 0, y: 0 } }
          : null;
      const blocked = predictCombination(p, sim.snapshot(), wall);
      expect(blocked.blocked).toBe('contact');
      expect(blocked.left.length).toBeLessThan(circle.left.length);
      expect(blocked.right).toHaveLength(blocked.left.length);
    });

    it('a blocked standstill still yields the block and a one-point corridor', () => {
      const p = manKrone();
      const sim = createSimulation(p, origin, noContacts);
      settleSteer(sim, 1);
      const reverse = ctl({ steer: 1, lever: 1, gear: 'R' });
      const at = last(driveUntil(sim, reverse, (s) => s.blocked !== null));
      const predicted = predictCombination(p, at, noContacts);
      expect(predicted.blocked).toBe(at.blocked);
      // the sim stops short of the block by less than MIN_PARTIAL, so no partial piece is added
      expect(predicted.left).toHaveLength(1);
      expect(predicted.right).toHaveLength(1);
      expect(predicted.lead).toBe('trailer');
    });

    it('predicts nothing outside D and R', () => {
      const p = manKrone();
      const sim = createSimulation(p, origin, noContacts);
      for (const gear of ['P', 'N'] as const) {
        expect(predictCombination(p, sim.step(ctl({ gear })), noContacts)).toEqual(NO_PREDICTION);
      }
    });
  });
});

describe('solo', () => {
  const solos = trucks.map((truck) => resolveTruck(truck));
  const sides = [
    [1, (r: Prediction) => r.left],
    [-1, (r: Prediction) => r.right],
  ] as const;

  it('reversing with left steer swings the rear end left, and nothing bends or folds', () => {
    for (const p of solos) {
      const bent = { ...origin, couplingAngle: 0.3, turntableAngle: -0.3 };
      const sim = createSimulation(p, bent, noContacts);
      const reverse = ctl({ steer: 0.5, lever: 1, gear: 'R' });
      const first = driveUntil(sim, reverse, (s) => Math.abs(s.trailerRear.y) > 0.05);
      expect(last(first).trailerRear.y).toBeGreaterThan(0);
      // full lock far enough to fold any trailer
      const snaps = [...first, ...drive(sim, ctl({ steer: 1, lever: 1, gear: 'R' }), 3000)];
      for (const s of snaps) {
        expect([s.couplingAngle, s.turntableAngle]).toEqual([0, 0]);
        expect(s.trailer).toEqual(s.truck);
        expect(s.dolly).toEqual({ ...s.coupling, heading: s.truck.heading });
        expect(dist2(s.coupling, s.truck)).toBeCloseTo(p.couplingOffset, 9);
        expect(dist2(s.trailerRear, s.truck)).toBeCloseTo(p.truckRear, 9);
      }
      expect(last(snaps)).toMatchObject({ jackknifes: 0, blocked: null });
      expect(bodyFootprints(p, last(snaps)).map((b) => b.body)).toEqual(['truck']);
    }
  });

  it('the corridor leads with the truck rear in R and its front in D, and never stops at a pivot', () => {
    for (const p of solos) {
      for (const gear of ['D', 'R'] as const) {
        const sim = createSimulation(p, origin, noContacts);
        const from = sim.step(ctl({ steer: 1, gear }));
        const predicted = predictCombination(p, from, noContacts);
        expect(predicted.lead).toBe(gear === 'D' ? 'truck' : 'trailer');
        expect(predicted.blocked).toBeNull();
        const [box] = bodyFootprints(p, from);
        if (box === undefined) throw new Error('no truck footprint');
        const end = gear === 'D' ? p.truckFront : -p.truckRear;
        const centre = { x: from.truck.x + end, y: from.truck.y };
        for (const [side, line] of sides) {
          const first = line(predicted)[0];
          if (first === undefined) throw new Error('empty corridor');
          expect(first.x).toBeCloseTo(centre.x, 9);
          expect(first.y).toBeCloseTo(centre.y + side * box.obb.halfWidth, 9);
        }
      }
    }
  });
});

describe('rigid drawbar', () => {
  const rigid = trucks.flatMap((truck) => [
    ...RIGID_KINDS.map((kind) => ({
      name: `${truck.id} + ${kind}`,
      p: rigidParams(truck, kind),
    })),
    ...pairs
      .filter(({ truck: t, p }) => t === truck && !hasTurntable(p))
      .map(({ trailer, p }) => ({ name: `${truck.id} + ${trailer.id}`, p })),
  ]);

  describe.each(rigid)('$name', ({ p }) => {
    it('turns left with positive steer forward, and its rear first goes right reversing', () => {
      const forward = createSimulation(p, origin, noContacts);
      const turned = last(drive(forward, ctl({ steer: 0.5, lever: 1 }), 200));
      expect(turned.truck.heading).toBeGreaterThan(0);

      const reverse = createSimulation(p, origin, noContacts);
      const snaps = driveUntil(
        reverse,
        ctl({ steer: 0.5, lever: 1, gear: 'R' }),
        (s) => Math.abs(s.trailerRear.y) > 0.05,
      );
      expect(last(snaps).trailerRear.y).toBeLessThan(0);
      for (const s of snaps) expect(s.trailerRear.y).toBeLessThan(1e-6);
    });

    it('keeps the body in line with the drawbar and the axle slip-free, forward and reverse', () => {
      const sim = createSimulation(p, origin, noContacts);
      const control =
        (gear: 'D' | 'R', amplitude: number) =>
        (s: SimSnapshot): ControlVector =>
          ctl({ steer: amplitude * Math.sin(0.8 * s.time), lever: 1, gear });
      const initial = sim.snapshot();
      const forward = driveDistance(sim, control('D', 0.6), 15).snaps;
      const reverse = driveDistance(sim, control('R', 0.15), 8).snaps;
      expect(last(reverse).jackknifes).toBe(0);
      const slip = (a: Pose2, b: Pose2): number => {
        const mid = n(a.heading + wrapAngle(b.heading - a.heading) / 2);
        return Math.abs(((b.x - a.x) * mid.x + (b.y - a.y) * mid.y) / DT);
      };
      let prev: SimSnapshot | null = null;
      for (const s of [initial, ...forward, ...reverse]) {
        expect(s.turntableAngle).toBe(0);
        expect(s.trailer.heading).toBe(s.dolly.heading);
        expect([s.trailer.x, s.trailer.y]).toEqual([s.dolly.x, s.dolly.y]);
        expect(Math.abs(dist2(s.coupling, s.dolly) - p.drawbar)).toBeLessThan(1e-9);
        expect(wrapAngle(s.truck.heading - s.dolly.heading)).toBeCloseTo(s.couplingAngle, 9);
        const back = u(s.trailer.heading);
        expect(s.trailerRear.x).toBeCloseTo(s.trailer.x - p.trailerRearOverhang * back.x, 9);
        expect(s.trailerRear.y).toBeCloseTo(s.trailer.y - p.trailerRearOverhang * back.y, 9);
        if (prev) expect(slip(prev.dolly, s.dolly)).toBeLessThan(1e-3);
        prev = s;
      }
    });

    it.each([0.5, -0.5])(
      'settles a forward circle at steer %f at the coupling angle of the drawbar length',
      (steer) => {
        const sim = createSimulation(p, origin, noContacts);
        settleSteer(sim, steer);
        const end = last(driveDistance(sim, ctl({ steer, lever: 1 }), 150).snaps);
        const R1 = p.wheelbase / Math.tan(Math.abs(end.roadWheelAngle));
        const R2 = Math.sqrt(R1 ** 2 + p.couplingOffset ** 2 - p.drawbar ** 2);
        const expected = Math.atan(p.couplingOffset / R1) + Math.atan(p.drawbar / R2);
        expect(end.couplingAngle).toBeCloseTo(Math.sign(steer) * expected, 3);
      },
    );

    it('jackknifes only at the coupling: full lock in reverse folds it, and no turntable stops it', () => {
      const sim = createSimulation(p, origin, noContacts);
      const at = last(
        driveUntil(sim, ctl({ steer: 1, lever: 1, gear: 'R' }), (s) => s.blocked !== null),
      );
      expect(at).toMatchObject({ blocked: 'coupling', jackknifes: 1, speed: 0 });
      expect(Math.abs(at.couplingAngle)).toBeLessThanOrEqual(p.couplingLimit);
      expect(at.turntableAngle).toBe(0);
    });

    it('predicts the trailer rear leading in reverse, to the coupling limit', () => {
      const sim = createSimulation(p, origin, noContacts);
      const from = sim.step(ctl({ steer: 1, gear: 'R' }));
      const predicted = predictCombination(p, from, noContacts, 60);
      expect(predicted.lead).toBe('trailer');
      expect(predicted.blocked).toBe('coupling');
    });

    it('rejects a start bent at a turntable it does not have', () => {
      const bent = { ...origin, turntableAngle: 0.1 };
      expect(() => createSimulation(p, bent, noContacts)).toThrow('no turntable');
      const hooked = { ...origin, couplingAngle: 0.1 };
      expect(() => createSimulation(p, hooked, noContacts)).not.toThrow();
    });
  });

  it('judges pivots by the coupling alone', () => {
    const p = rigidParams(truckById('man-le-18-280'), 'single');
    const base = { x: 0, y: 0, th0: 0, th1: 0, th2: 0 };
    expect(pivotViolation(p, base)).toBeNull();
    expect(pivotViolation(p, { ...base, th1: -(p.couplingLimit + 0.01) })).toBe('coupling');
    expect(pivotViolation(p, { ...base, th1: -(p.couplingLimit - 0.01) })).toBeNull();
    expect(pivotViolation(p, { ...base, th0: 1, th1: 1 - (p.couplingLimit + 0.01) })).toBe(
      'coupling',
    );
    expect(pivotViolation(p, { ...base, th1: p.couplingLimit + 0.01 })).toBe('coupling');
    // a heading that disagrees with the drawbar's is no turntable angle
    expect(pivotViolation(p, { ...base, th2: 3 })).toBeNull();
  });

  it('ends the drawbar box at the body front, and the body box abuts it', () => {
    const p = rigidParams(truckById('man-le-18-280'), 'single');
    const s = createSimulation(p, origin, noContacts).snapshot();
    const boxes = bodyFootprints(p, s);
    const drawbar = boxes.find((b) => b.body === 'drawbar')?.obb;
    const trailer = boxes.find((b) => b.body === 'trailer')?.obb;
    if (drawbar === undefined || trailer === undefined) throw new Error('no footprints');
    const front = s.dolly.x + p.trailerFrontOverhang;
    expect(drawbar.cx - drawbar.halfLength).toBeCloseTo(front, 9);
    expect(trailer.cx + trailer.halfLength).toBeCloseTo(front, 9);
    expect(drawbar.cx + drawbar.halfLength).toBeCloseTo(s.coupling.x, 9);
  });

  it('boxes a housing between its wheels as the housing, then its mudguards across the axle', () => {
    const p = resolveCombination(truckById('man-le-18-280'), trailerById('avs-dw-50-de-15'));
    const s = createSimulation(p, origin, noContacts).snapshot();
    const { trailerHousing } = p;
    if (trailerHousing === undefined) throw new Error('no housing');
    const [body, guards, ...rest] = bodyFootprints(p, s)
      .filter((b) => b.body === 'trailer')
      .map((b) => b.obb);
    if (body === undefined || guards === undefined) throw new Error('no trailer boxes');
    expect(rest).toEqual([]);
    expect(body.halfWidth).toBeCloseTo(trailerHousing.width / 2, 9);
    expect(guards.halfWidth).toBeCloseTo(p.trailerWidth / 2, 9);
    expect(guards.halfLength).toBeCloseTo(trailerHousing.guardLength / 2, 9);
    expect(guards.cx).toBeCloseTo(s.trailer.x, 9);
    // both inside the full-width body they replace
    expect(guards.cx + guards.halfLength).toBeLessThan(body.cx + body.halfLength);
    expect(guards.cx - guards.halfLength).toBeGreaterThan(body.cx - body.halfLength);
    expect(body.halfWidth).toBeLessThan(guards.halfWidth);
  });
});
