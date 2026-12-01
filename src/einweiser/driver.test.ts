import { describe, expect, it } from 'vitest';
import { SIGNALLING_MODES, type SignallingMode, type SignId } from '../contracts/einweiser';
import type { ContactQuery, Pose2, SimSnapshot, Vec2 } from '../contracts/sim';
import { hasTurntable } from '../contracts/vehicle';
import { wrapAngle } from '../sim/angle';
import { BRAKE_DECEL, DECEL, DT, V_MAX } from '../sim/constants';
import { rk4 } from '../sim/kinematics';
import { createSimulation } from '../sim/simulation';
import { mirrorMounts } from '../vehicles/mirrors';
import { trailers, trucks } from '../vehicles/registry';
import { resolveCombination, resolveCoupling } from '../vehicles/resolve';
import { RIGID_KINDS, rigidParams } from '../vehicles/rigid-fixture';
import {
  CREEP_LEVER,
  createDriver,
  createPilot,
  reverseGains,
  reverseModel,
  type DriverStep,
  type Refusal,
  signalledWheel,
  STEER_LITTLE,
} from './driver';
import { sightGeometry } from './sight';
import { CROSSWISE_HALF_ANGLE, stoppingDistance } from './signs';
import { articulation, keysToward, trailerYaw } from './gate-harness';
import { startWalker, walkStep, type Walker } from './walk';

const noContacts: ContactQuery = () => null;
const rigs = trucks.flatMap((truck) =>
  [...trailers, null].map((trailer) => ({
    truck,
    trailer,
    name: `${truck.id} ${trailer === null ? 'solo' : `with ${trailer.id}`}`,
  })),
);
const CREEP = CREEP_LEVER * V_MAX;
const STEP_CAP = 60 * 60;
/**
 * Metres the truck travels into the curve before `turned` measures: the Krone rigs lose sight of him
 * past about 5 m at the rear, the short rigid AVS, whose rear swings faster, past about 4 m.
 */
const CURVE_RUN = { rear: 5, front: 4 };
const RIGID_REAR_RUN = 3.5;
/**
 * How far (m) the rear end must move to his right by then. The Kaeser's trailer turns as far as the
 * AVS's, but its shorter rear overhang moves the rear end less; a Links sign still moves it the other way.
 */
const REAR_SHIFT = (trailer: (typeof trailers)[number] | null): number =>
  trailer?.id === 'kaeser-m42-thw' ? 0.15 : 0.25;
/** The full Rechts curve (m of truck travel) a guide who walks with the rear end must hold sight through. */
const LONG_CURVE_RUN = 8;
/** How far (m) beyond his start, out to the left, he walks to: the Krone rigs lose sight of a guide who stays inboard of it (#601). */
const GUIDE_OUTBOARD = 4;
/** A guide on foot is within this (m) of the place he walks after. */
const GUIDE_TRACKING = 0.25;

type Script = (s: SimSnapshot, step: number) => { sign: SignId | null; pose: Pose2 };

/** Drives the rig from a straight start at the origin, heading +x, under the signs of `script`. */
function signal(
  truck: (typeof trucks)[number],
  trailer: (typeof trailers)[number] | null,
  script: Script,
  until: (s: SimSnapshot, d: DriverStep) => boolean,
  mode: SignallingMode = 'tail',
): { s: SimSnapshot; trace: SimSnapshot[]; steps: DriverStep[] } {
  const g = sightGeometry(truck, trailer);
  const sim = createSimulation(g.params, { truck: { x: 0, y: 0, heading: 0 } }, () => null);
  const driver = createDriver(g, [], createPilot(g.params, mode));
  let s = sim.snapshot();
  const trace = [s];
  const steps: DriverStep[] = [];
  for (let step = 0; step < STEP_CAP; step++) {
    const { sign, pose } = script(s, step);
    const d = driver.step(s, sign, pose);
    steps.push(d);
    s = sim.step(d.control);
    trace.push(s);
    if (until(s, d)) break;
  }
  return { s, trace, steps };
}

const facing = (from: Vec2, to: Vec2): number => Math.atan2(to.y - from.y, to.x - from.x);
const toWorld = (s: SimSnapshot, p: Vec2): Vec2 => {
  const [c, n] = [Math.cos(s.truck.heading), Math.sin(s.truck.heading)];
  return { x: s.truck.x + c * p.x - n * p.y, y: s.truck.y + n * p.x + c * p.y };
};

describe.each(rigs)('signs for $name', ({ truck, trailer }) => {
  const g = sightGeometry(truck, trailer);
  const { params } = g;
  const mount = mirrorMounts(truck).mirrorLeft;
  /** Behind the trailer and out to its left, keeping his place ahead of the reversing rear, facing the left main mirror. */
  const behind = (s: SimSnapshot): Pose2 => {
    const start = startWalker(g.params, s);
    const at = { x: s.trailerRear.x - 3, y: start.y };
    return { ...at, heading: facing(at, toWorld(s, mount)) };
  };
  /** Ahead of the cab on its axis, facing the eye. */
  const ahead = (s: SimSnapshot): Pose2 => {
    const at = { x: s.truck.x + g.params.truckFront + 10, y: 0 };
    return { ...at, heading: facing(at, toWorld(s, g.eye)) };
  };
  const creeping = (s: SimSnapshot): boolean => Math.abs(Math.abs(s.speed) - CREEP) < 1e-9;

  it('Herkommen from behind reverses toward him', () => {
    const { s, steps } = signal(
      truck,
      trailer,
      (now) => ({ sign: 'herkommen', pose: behind(now) }),
      (now) => now.trailerRear.x < -(hasTurntable(params) ? params.trailerWheelbase : 0) - 8,
    );
    expect(steps.map((d) => d.reading.kind)).not.toContain('unclear');
    expect(s.control.gear).toBe('R');
    expect(s.speed).toBeCloseTo(-CREEP, 9);
  });

  it('Herkommen from ahead of the cab drives forward toward him', () => {
    const { s } = signal(
      truck,
      trailer,
      (now) => ({ sign: 'herkommen', pose: ahead(now) }),
      creeping,
    );
    expect(s.control.gear).toBe('D');
    expect(s.speed).toBeGreaterThan(0);
  });

  // a few metres into the curve, against the straight line the leading end started on; a guide who stands still loses the Krone rigs past 5 m (#601), see the walking case below
  const turned = (
    sign: 'rechts' | 'links',
    place: (s: SimSnapshot) => Pose2,
    lead: 'rear' | 'front',
  ) => {
    const endOf = (now: SimSnapshot): Vec2 =>
      lead === 'rear' ? now.trailerRear : toWorld(now, { x: g.params.truckFront, y: 0 });
    const mark: { from: { x: number; end: Vec2; pose: Pose2 } | null } = { from: null };
    const { s, steps } = signal(
      truck,
      trailer,
      (now, step) => {
        if (mark.from === null && creeping(now) && step > 60) {
          mark.from = { x: now.truck.x, end: endOf(now), pose: place(now) };
        }
        return { sign: mark.from === null ? 'herkommen' : sign, pose: place(now) };
      },
      (now) =>
        mark.from !== null &&
        Math.abs(now.truck.x - mark.from.x) >
          (lead === 'rear' && trailer?.joint === 'rigid' ? RIGID_REAR_RUN : CURVE_RUN[lead]),
    );
    const kinds = steps.map((d) => d.reading.kind);
    expect(kinds).not.toContain('lost');
    expect(kinds).not.toContain('unclear');
    // the run ended on `until`, not on the step cap
    expect(steps.length).toBeLessThan(STEP_CAP);
    const { from } = mark;
    if (from === null) throw new Error('never crept');
    return { from, end: endOf(s), pose: place(s), jackknifes: s.jackknifes };
  };

  it('Rechts from behind moves the rear end to his right', () => {
    const { from, end, jackknifes } = turned('rechts', behind, 'rear');
    // his right as Rechts is first shown: he faces the cab along the truck, so it is the truck's right, -y
    const right = {
      x: Math.cos(from.pose.heading - Math.PI / 2),
      y: Math.sin(from.pose.heading - Math.PI / 2),
    };
    expect(right.y).toBeLessThan(-0.9);
    expect((end.x - from.end.x) * right.x + (end.y - from.end.y) * right.y).toBeGreaterThan(
      REAR_SHIFT(trailer),
    );
    expect(jackknifes).toBe(0);
  });

  // solo only: from these stations the combination's driver loses sight of him before it straightens
  if (trailer === null) {
    it('Herkommen after Rechts from behind straightens the truck', () => {
      const mark = { curve: Number.NaN, straight: false, heading: 0, travelled: 0 };
      let last: Vec2 = { x: 0, y: 0 };
      const { s, steps } = signal(
        truck,
        trailer,
        (now, step) => {
          if (Number.isNaN(mark.curve) && creeping(now) && step > 60) mark.curve = now.truck.x;
          if (mark.straight) {
            mark.travelled += Math.hypot(now.trailerRear.x - last.x, now.trailerRear.y - last.y);
          } else if (Math.abs(now.truck.x - mark.curve) > 8) {
            mark.straight = true;
            mark.heading = now.trailer.heading;
          }
          last = now.trailerRear;
          const curving = !Number.isNaN(mark.curve) && !mark.straight;
          return { sign: curving ? 'rechts' : 'herkommen', pose: behind(now) };
        },
        () => mark.travelled > 20,
      );
      const kinds = steps.map((d) => d.reading.kind);
      expect(kinds).not.toContain('lost');
      expect(kinds).not.toContain('unclear');
      expect(mark.travelled).toBeGreaterThan(20);
      expect(s.speed).toBeCloseTo(-CREEP, 9);
      // the curve eases out over a few metres, then the heading holds
      expect(Math.abs(s.steer)).toBeLessThan(0.01);
      expect(Math.abs(wrapAngle(s.trailer.heading - mark.heading))).toBeLessThan(0.2);
    });
  }

  // a guide who stands still loses the Krone rigs here (#601); walking out and with the rear keeps sight
  if (trailer?.id === 'krone-azw-18') {
    it(`Rechts from behind holds sight through ${LONG_CURVE_RUN} m with a guide who walks out and keeps pace`, () => {
      const yard = { minX: -500, minY: -500, maxX: 500, maxY: 500 };
      const first = createSimulation(g.params, { truck: { x: 0, y: 0, heading: 0 } }, () => null);
      let walker: Walker = startWalker(g.params, first.snapshot());
      const start = walker;
      let station: Vec2 = start;
      const mark: { x: number | null; end: Vec2 | null } = { x: null, end: null };
      const { s, steps } = signal(
        truck,
        trailer,
        (now, step) => {
          if (mark.x === null && creeping(now) && step > 60) {
            mark.x = now.truck.x;
            mark.end = now.trailerRear;
          }
          const place = startWalker(g.params, now);
          const h = now.trailer.heading;
          station = {
            x: place.x - GUIDE_OUTBOARD * Math.sin(h),
            y: place.y + GUIDE_OUTBOARD * Math.cos(h),
          };
          const facingMirror = facing(walker, toWorld(now, mount));
          const facingWalker = { ...walker, heading: facingMirror };
          walker = walkStep(facingWalker, keysToward(facingWalker, station, true), DT, [], yard);
          return { sign: mark.x === null ? 'herkommen' : 'rechts', pose: walker };
        },
        (now) => mark.x !== null && Math.abs(now.truck.x - mark.x) > LONG_CURVE_RUN,
      );
      const kinds = steps.map((d) => d.reading.kind);
      expect(kinds).not.toContain('lost');
      expect(kinds).not.toContain('unclear');
      expect(steps.length).toBeLessThan(STEP_CAP);
      if (mark.end === null) throw new Error('never crept');
      // he walked out from his start to the place beside the rear and stayed with it
      expect(Math.hypot(walker.x - start.x, walker.y - start.y)).toBeGreaterThan(GUIDE_OUTBOARD);
      expect(Math.hypot(walker.x - station.x, walker.y - station.y)).toBeLessThan(GUIDE_TRACKING);
      // Rechts moved the rear end to his right, -y as he faces the cab along the truck
      expect(s.trailerRear.y - mark.end.y).toBeLessThan(-0.25);
      expect(s.jackknifes).toBe(0);
    });
  }

  it('Rechts from ahead of the cab mirrors: the truck turns to his right, the driver’s left', () => {
    const { end, pose } = turned('rechts', ahead, 'front');
    const right = {
      x: Math.cos(pose.heading - Math.PI / 2),
      y: Math.sin(pose.heading - Math.PI / 2),
    };
    expect(right.y).toBeGreaterThan(0.9);
    expect(end.y).toBeGreaterThan(0.3);
  });

  /** Distance the truck travels from the step `cue` first shows to standstill. */
  const stopping = (cue: (s: SimSnapshot) => { sign: SignId | null; pose: Pose2 }): number => {
    const mark: { at: number | null } = { at: null };
    let since = 0;
    const { trace } = signal(
      truck,
      trailer,
      (now, step) => {
        since = creeping(now) ? since + 1 : 0;
        if (mark.at === null && since > 60) mark.at = step;
        return mark.at === null ? { sign: 'herkommen', pose: behind(now) } : cue(now);
      },
      (now) => mark.at !== null && now.speed === 0,
    );
    const at = mark.at;
    if (at === null) throw new Error('never crept');
    let travelled = 0;
    for (let k = at; k + 1 < trace.length; k++) {
      const [a, b] = [trace[k], trace[k + 1]];
      if (a && b) travelled += Math.hypot(b.truck.x - a.truck.x, b.truck.y - a.truck.y);
    }
    return travelled;
  };

  it('stops from creep within the Halt stopping distance', () => {
    const d = stopping((now) => ({ sign: 'halt', pose: behind(now) }));
    expect(Math.abs(d - stoppingDistance(CREEP, DECEL))).toBeLessThan(2 * CREEP * DT);
  });

  it('brakes from creep within its stopping distance when it loses sight of him', () => {
    // straight behind the trailer: no mirror sees him
    const hidden = (now: SimSnapshot): Pose2 => ({
      x: now.trailerRear.x - 3,
      y: 0,
      heading: 0,
    });
    const d = stopping((now) => ({ sign: 'herkommen', pose: hidden(now) }));
    expect(Math.abs(d - stoppingDistance(CREEP, BRAKE_DECEL))).toBeLessThan(2 * CREEP * DT);
    expect(d).toBeLessThan(3);
  });
});

describe('steering signs', () => {
  it('turn the wheel to his own side, mirrored when he faces the cab', () => {
    for (const truckHeading of [0, 2]) {
      const facingCab = { x: 0, y: 0, heading: truckHeading + Math.PI };
      const facingAway = { x: 0, y: 0, heading: truckHeading };
      const wheel = (sign: SignId, pose: Pose2): number | null =>
        signalledWheel(sign, truckHeading, pose);
      expect(wheel('lenkenLinks', facingCab)).toBeCloseTo(-STEER_LITTLE, 9);
      expect(wheel('lenkenRechtsVoll', facingCab)).toBeCloseTo(1, 9);
      expect(wheel('lenkenLinks', facingAway)).toBeCloseTo(STEER_LITTLE, 9);
      expect(wheel('lenkenRechtsVoll', facingAway)).toBeCloseTo(-1, 9);
      expect(wheel('lenkenGerade', facingCab)).toBe(0);
      expect(wheel('herkommen', facingCab)).toBeNull();
    }
  });

  const truck = trucks[0];
  const trailer = trailers[0];
  if (truck === undefined || trailer === undefined)
    throw new Error('a truck and a trailer expected');
  const g = sightGeometry(truck, trailer);
  /** Ahead of the cab on its axis, facing the eye. */
  const ahead = (s: SimSnapshot): Pose2 => {
    const at = { x: s.truck.x + g.params.truckFront + 10, y: s.truck.y };
    return { ...at, heading: facing(at, toWorld(s, g.eye)) };
  };

  it('move off in Herkommen’s gear, and Herkommen keeps the wheel where they set it', () => {
    const { s, steps } = signal(
      truck,
      trailer,
      (_, step) => ({ sign: step < 240 ? 'lenkenRechts' : 'herkommen', pose: ahead(_) }),
      (_, d) => d.reading.kind === 'recognised' && d.reading.sign === 'herkommen',
      'steering',
    );
    expect(steps.map((d) => d.reading.kind)).not.toContain('unclear');
    expect(s.control.gear).toBe('D');
    expect(s.speed).toBeGreaterThan(0);
    // facing the cab, his right is the driver's left
    expect(s.control.steer).toBeCloseTo(STEER_LITTLE, 9);
    const after = signal(
      truck,
      trailer,
      (now, step) => ({ sign: step < 240 ? 'lenkenRechts' : 'herkommen', pose: ahead(now) }),
      (now) => now.truck.x > 6,
      'steering',
    ).s;
    expect(after.control.steer).toBeCloseTo(STEER_LITTLE, 9);
  });
});

describe('Links/Rechts fahren across the leading end’s motion', () => {
  const truck = trucks[0];
  const trailer = trailers[0];
  if (truck === undefined || trailer === undefined)
    throw new Error('a truck and a trailer expected');
  const g = sightGeometry(truck, trailer);
  const DEG = Math.PI / 180;

  /** Ten metres from the eye at `bearing` (deg, truck frame), facing it. */
  const at =
    (bearing: number) =>
    (s: SimSnapshot): Pose2 => {
      const eye = toWorld(s, g.eye);
      const point = {
        x: eye.x + 10 * Math.cos(s.truck.heading + bearing * DEG),
        y: eye.y + 10 * Math.sin(s.truck.heading + bearing * DEG),
      };
      return { ...point, heading: facing(point, eye) };
    };

  /** Creeping forward, then showing `sign` from `bearing` for a few metres. */
  const shown = (sign: 'links' | 'rechts', bearing: number) => {
    const place = at(bearing);
    const mark: { x: number | null } = { x: null };
    const { s, steps } = signal(
      truck,
      trailer,
      (now) => {
        if (mark.x === null && Math.abs(now.speed) > 0.1) mark.x = now.truck.x;
        return { sign: mark.x === null ? 'herkommen' : sign, pose: place(now) };
      },
      (now, d) => d.reading.kind === 'unclear' || (mark.x !== null && now.truck.x - mark.x > 4),
    );
    return { s, kinds: steps.map((d) => d.reading.kind) };
  };

  it('gives no side-step sign within the band of square, and the guide’s side beyond it', () => {
    const edge = CROSSWISE_HALF_ANGLE / DEG;
    // facing the cab from the left at `bearing`, he faces `bearing` + 180°: square to the motion at 90°
    for (const [sign, side] of [
      ['links', -1],
      ['rechts', 1],
    ] as const) {
      expect(shown(sign, 90 - edge + 1).kinds).toContain('unclear');
      const outside = shown(sign, 90 - edge - 1);
      expect(outside.kinds).not.toContain('unclear');
      // facing the cab, his left is the driver's right
      expect(Math.sign(outside.s.truck.heading)).toBe(side);
    }
  });
});

const pairs = trucks.flatMap((truck) => trailers.map((trailer) => ({ truck, trailer })));
const DEG = Math.PI / 180;

describe.each(pairs)(
  'the steering refusal for $truck.id with $trailer.id',
  ({ truck, trailer }) => {
    const g = sightGeometry(truck, trailer);
    type Run = { s: SimSnapshot; steers: number[]; travelled: number; refusals: Set<Refusal> };
    /** Steers on `sign`, recognised at the first step, until it stands again or `steps` pass. */
    function hold(
      sim: ReturnType<typeof createSimulation>,
      pilot: ReturnType<typeof createPilot>,
      sign: SignId,
      station: 'ahead' | 'behind',
      pose: Pose2,
      steps = STEP_CAP,
    ): Run {
      let s = sim.snapshot();
      const steers: number[] = [];
      let moved = false;
      let travelled = 0;
      const refusals = new Set<Refusal>();
      for (let step = 0; step < steps && !(moved && s.speed === 0); step++) {
        const reading =
          step === 0
            ? ({ kind: 'recognised', sign, station } as const)
            : ({ kind: 'none' } as const);
        const control = pilot.step(s, reading, pose);
        refusals.add(pilot.refusal());
        if (s.speed !== 0) steers.push(Math.abs(control.steer));
        const next = sim.step(control);
        travelled += Math.hypot(next.truck.x - s.truck.x, next.truck.y - s.truck.y);
        s = next;
        moved ||= s.speed !== 0;
      }
      return { s, steers, travelled, refusals };
    }
    const start = () =>
      createSimulation(g.params, { truck: { x: 0, y: 0, heading: 0 } }, () => null);
    // behind the rig facing along it: his left is the driver's left
    const behind = { x: -30, y: 0, heading: 0 };
    const shrinks = (steers: readonly number[]): boolean =>
      steers.every((v, i) => i === 0 || v <= (steers[i - 1] ?? v));

    it('halts a reverse fold at the last point full counter-lock undoes, and counter-lock then does', () => {
      const sim = start();
      const pilot = createPilot(g.params, 'steering');
      const folded = hold(sim, pilot, 'lenkenLinksVoll', 'behind', behind);
      expect(folded.s.speed).toBe(0);
      expect(folded.s.jackknifes).toBe(0);
      // full counter-lock undoes a reverse fold only up to about 30° coupling (all four pairs, measured)
      expect(Math.abs(folded.s.couplingAngle)).toBeGreaterThan(24 * DEG);
      expect(shrinks(folded.steers)).toBe(true);
      expect(folded.refusals.has('halted')).toBe(true);
      expect(pilot.refusal()).toBe('halted');

      const undone = hold(sim, pilot, 'lenkenRechtsVoll', 'behind', behind);
      expect(undone.s.control.gear).toBe('R');
      expect(undone.s.jackknifes).toBe(0);
      expect(undone.travelled).toBeGreaterThan(3);
      // through straight to the other side
      expect(Math.sign(undone.s.couplingAngle)).toBe(-Math.sign(folded.s.couplingAngle));
    });

    it('halts no later than it must: a metre more on the same wheel and counter-lock jackknifes', () => {
      const sim = start();
      hold(sim, createPilot(g.params, 'steering'), 'lenkenLinksVoll', 'behind', behind);
      const drive = (steer: number, metres: number): SimSnapshot => {
        let s = sim.snapshot();
        for (let i = 0; i < 120; i++) s = sim.step({ steer, lever: 0, brake: true, gear: 'R' });
        for (let d = 0; d < metres && s.jackknifes === 0 && s.couplingAngle < 0;) {
          const next = sim.step({ steer, lever: CREEP_LEVER, brake: false, gear: 'R' });
          d += Math.hypot(next.truck.x - s.truck.x, next.truck.y - s.truck.y);
          s = next;
        }
        return s;
      };
      drive(1, 1);
      const s = drive(-1, 15);
      expect(s.jackknifes).toBe(1);
    });

    it('drives a forward full lock without halting, and never raises a wheel it cut back', () => {
      const sim = start();
      const ahead = { x: 40, y: 0, heading: Math.PI };
      const { s, steers, refusals } = hold(
        sim,
        createPilot(g.params, 'steering'),
        'lenkenLinksVoll',
        'ahead',
        ahead,
        60 * 90,
      );
      expect(s.speed).toBeGreaterThan(0);
      expect(s.jackknifes).toBe(0);
      expect(shrinks(steers)).toBe(true);
      expect(steers[0]).toBe(1);
      expect(refusals.has('halted')).toBe(false);
      // a cut back wheel is a smaller one
      if (refusals.has('cutBack')) expect(steers.at(-1)).toBeLessThan(1);
    });
  },
);

describe.each(pairs)('coupling for $truck.id with $trailer.id', ({ truck, trailer }) => {
  const g = sightGeometry(truck, trailer);
  // the parked trailer stands kinked at its turntable (a rigid one cannot): coupled, the reverse law would steer against that
  const parked = {
    eye: { x: 0, y: 0 },
    heading: 0,
    turntable: trailer.joint === 'rigid' ? 0 : 20 * DEG,
  };
  const jaw = resolveCoupling(truck, trailer);

  it.each(SIGNALLING_MODES)(
    'reverses the truck alone onto the eye and halts as the jaw closes (%s)',
    (mode) => {
      const sim = createSimulation(
        g.params,
        {
          truck: { x: 3 + g.params.couplingOffset, y: 0, heading: 0 },
          parked: { trailer: parked, jaw },
        },
        () => null,
      );
      const pilot = createPilot(g.params, mode);
      const pose = { x: 2, y: 4, heading: 0 };
      let s = sim.snapshot();
      const steers: number[] = [];
      let coupledAt: number | null = null;
      for (let step = 0; step < STEP_CAP && (coupledAt ?? Infinity) + 120 > step; step++) {
        const reading =
          step === 0
            ? ({ kind: 'recognised', sign: 'abstand', station: 'behind' } as const)
            : ({ kind: 'none' } as const);
        const control = pilot.step(s, reading, pose);
        if (coupledAt === null) steers.push(Math.abs(control.steer));
        s = sim.step(control);
        if (coupledAt === null && s.hitch?.coupled === true) coupledAt = step;
      }
      expect(coupledAt).not.toBeNull();
      expect(Math.max(...steers)).toBeLessThan(0.01);
      // the sign still shows, yet it stands for the next one
      expect(s.speed).toBe(0);
      expect(s.control.lever).toBe(0);
      expect(s.contacts).toBe(0);
    },
  );
});

type Square = readonly (readonly number[])[];
const multiply = (a: Square, b: Square): number[][] =>
  a.map((row) => row.map((_, j) => row.reduce((sum, x, k) => sum + x * (b[k]?.[j] ?? 0), 0)));
/** The growth rate of `m`'s powers, which is its spectral radius in the limit. */
function spectralRadius(m: Square): number {
  const n = 4096;
  let power: number[][] = m.map((row) => [...row]);
  let squared = 1;
  while (squared < n) {
    power = multiply(power, power);
    squared *= 2;
  }
  const size = Math.max(...power.flatMap((row) => row.map(Math.abs)));
  return size ** (1 / squared);
}

describe('rigid reverse control', () => {
  const rigid = trucks.flatMap((truck) =>
    RIGID_KINDS.map((kind) => ({
      name: `${truck.id} + ${kind}`,
      p: rigidParams(truck, kind),
    })),
  );
  const turntable = trucks.flatMap((truck) =>
    trailers.map((trailer) => ({
      name: `${truck.id} + ${trailer.id}`,
      p: resolveCombination(truck, trailer),
    })),
  );

  describe.each([...rigid, ...turntable])('$name', ({ p }) => {
    it('stabilises the reversing articulation: the closed loop of the reverse gains decays', () => {
      const { A, B } = reverseModel(p);
      const K = reverseGains(p);
      expect(K).toHaveLength(A.length);
      const closed = A.map((row, i) => row.map((x, j) => x - (B[i] ?? 0) * (K[j] ?? 0)));
      expect(spectralRadius(closed)).toBeLessThan(0.999);
    });

    it('stabilises the harness LQR with the wheel rate as input', () => {
      const a = articulation(p);
      const h = 0.05;
      const last = a.A.length - 1;
      const closed = a.A.map((row, i) =>
        row.map((x, j) => x - (i === last ? h : 0) * (a.Krate[j] ?? 0)),
      );
      expect(a.A).toHaveLength(hasTurntable(p) ? 5 : 4);
      expect(spectralRadius(closed)).toBeLessThan(0.9999);
    });
  });

  it.each(rigid)(
    '$name: the harness yaw is the body heading change per metre reversed',
    ({ p }) => {
      const sim = createSimulation(p, { truck: { x: 0, y: 0, heading: 0 } }, noContacts);
      const control = { steer: 0.15, lever: 0.5, brake: false, gear: 'R' } as const;
      let before = sim.snapshot();
      for (let i = 0; i < 400; i++) {
        const s = sim.step(control);
        if (i > 200 && i % 20 === 0) {
          const metres = Math.hypot(s.truck.x - before.truck.x, s.truck.y - before.truck.y);
          const yaw = wrapAngle(s.trailer.heading - before.trailer.heading) / metres;
          expect(Math.abs(yaw - trailerYaw(p, s))).toBeLessThan(0.02 * Math.abs(yaw));
          expect(Math.abs(yaw)).toBeGreaterThan(0.01);
        }
        before = s;
      }
    },
  );
});

describe.each(trucks.flatMap((truck) => RIGID_KINDS.map((kind) => ({ truck, kind }))))(
  'the pilot reversing $truck.id + $kind',
  ({ truck, kind }) => {
    const p = rigidParams(truck, kind);
    const start = { truck: { x: 0, y: 0, heading: 0 }, couplingAngle: 0.1 };
    const pose = { x: -20, y: 0, heading: 0 };
    const metres = 20;

    it('unfolds a bent start and holds the line, where the wheel left alone folds it', () => {
      const sim = createSimulation(p, start, noContacts);
      const pilot = createPilot(p);
      const held = sim.snapshot().trailer.heading;
      let s = sim.snapshot();
      for (let i = 0; i < STEP_CAP && Math.abs(s.trailer.x) < metres; i++) {
        const reading =
          i === 0
            ? ({ kind: 'recognised', sign: 'herkommen', station: 'behind' } as const)
            : ({ kind: 'none' } as const);
        s = sim.step(pilot.step(s, reading, pose));
      }
      expect(s.trailer.x).toBeLessThan(-metres);
      expect(s.jackknifes).toBe(0);
      expect(Math.abs(s.couplingAngle)).toBeLessThan(0.02);
      expect(Math.abs(wrapAngle(s.trailer.heading - held))).toBeLessThan(0.03);

      const alone = createSimulation(p, start, noContacts);
      let folded = alone.snapshot();
      for (let i = 0; i < STEP_CAP && folded.blocked === null && folded.trailer.x > -metres; i++)
        folded = alone.step({ steer: 0, lever: CREEP_LEVER, brake: false, gear: 'R' });
      expect(folded.blocked).toBe('coupling');
    });
  },
);

describe.each(trucks.map((truck) => ({ truck, p: rigidParams(truck, 'tandem') })))(
  'the rigid linearisations of $truck.id',
  ({ p }) => {
    const h = 0.05;
    const eps = 1e-5;
    /** Per `h` metres reversed from straight with the coupling `phi` and the wheel `delta` off it: the heading and coupling changes of the real integrator. */
    const response = (phi: number, delta: number): { heading: number; coupling: number } => {
      const q = { x: 0, y: 0, th0: phi, th1: 0, th2: 0 };
      const next = rk4(p, q, -1, delta, h);
      return { heading: next.th1, coupling: wrapAngle(next.th0 - next.th1) - phi };
    };
    const dPhi = response(eps, 0);
    const dDelta = response(0, eps);
    it('matches the integrator in the reverse model', () => {
      const { A } = reverseModel(p);
      expect(A[0]?.[1]).toBeCloseTo(dPhi.heading / eps, 3);
      expect(A[0]?.[2]).toBeCloseTo(dDelta.heading / eps, 3);
      expect((A[1]?.[1] ?? 0) - 1).toBeCloseTo(dPhi.coupling / eps, 3);
      expect(A[1]?.[2]).toBeCloseTo(dDelta.coupling / eps, 3);
    });

    it('matches the integrator in the harness model', () => {
      const { A } = articulation(p);
      expect(A[1]?.[2]).toBeCloseTo(dPhi.heading / eps, 3);
      expect(A[1]?.[3]).toBeCloseTo(dDelta.heading / eps, 3);
      expect((A[2]?.[2] ?? 0) - 1).toBeCloseTo(dPhi.coupling / eps, 3);
      expect(A[2]?.[3]).toBeCloseTo(dDelta.coupling / eps, 3);
    });
  },
);
