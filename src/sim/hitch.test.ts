import { describe, expect, it } from 'vitest';
import type {
  ContactQuery,
  ControlVector,
  JawCatch,
  ParkedTrailer,
  Simulation,
  SimSnapshot,
  StartState,
} from '../contracts/sim';
import type { Obstacle } from '../contracts/layout';
import type { VehicleParams } from '../contracts/vehicle';
import { frameEndLimit, resolveCombination, resolveCoupling } from '../vehicles/resolve';
import { trailers, truckById, trucks } from '../vehicles/registry';
import { RIGID_KINDS, rigidParams, rigidSpec } from '../vehicles/rigid-fixture';
import { estimate } from '../vehicles/sources';
import { wrapAngle } from './angle';
import { createContactQuery, obbOverlap } from './collision';
import { DT, V_MAX } from './constants';
import { bodyFootprints } from './geometry';
import {
  drivenRig,
  drivenView,
  funnelOffset,
  guided,
  jawOffset,
  linedUp,
  truckOnly,
} from './hitch';
import { predictCombination } from './predict';
import { createSimulation } from './simulation';

const CAP = 20_000;
const DEG = Math.PI / 180;
const noContacts: ContactQuery = () => null;
const PARKED: ParkedTrailer = { eye: { x: 0, y: 0 }, heading: 0, turntable: 0 };
const pairs = trucks.flatMap((truck) =>
  trailers
    .filter((trailer) => trailer.joint === 'turntable')
    .map((trailer) => ({
      name: `${truck.id} + ${trailer.id}`,
      p: resolveCombination(truck, trailer),
      jaw: resolveCoupling(truck, trailer),
    })),
);

const ctl = (c: Partial<ControlVector>): ControlVector => ({
  steer: 0,
  lever: 0,
  brake: false,
  gear: 'D',
  ...c,
});

/** The catch angle for an eye `lateral` m off the axis, the truck turned `turn` (sign) against the drawbar. */
const catchAngle = (jaw: JawCatch, lateral: number, turn: number): number =>
  lateral * turn < 0 && Math.abs(lateral) > jaw.play
    ? jaw.farAngle
    : jaw.angle - Math.abs(lateral) * jaw.yaw;

/** The truck straight at `angle` to the drawbar, its pin `gap` m short of the eye along its axis, the eye `lateral` m to its left. */
function approach(p: VehicleParams, lateral: number, angle: number, gap = 1): StartState['truck'] {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const pin = { x: gap * c + lateral * s, y: gap * s - lateral * c };
  return { x: pin.x + p.couplingOffset * c, y: pin.y + p.couplingOffset * s, heading: angle };
}

function parkedSim(
  p: VehicleParams,
  jaw: JawCatch,
  truck: StartState['truck'],
  contacts = noContacts,
  parked: Partial<NonNullable<StartState['parked']>> = {},
): Simulation {
  return createSimulation(p, { truck, parked: { trailer: PARKED, jaw, ...parked } }, contacts);
}

/** The eye against the truck's pin. */
const offset = (s: SimSnapshot): { depth: number; lateral: number } =>
  funnelOffset(s.coupling, s.truck.heading, s.hitch?.eye ?? s.coupling);

/** Reverses at `lever` until coupled, blocked or `limit` m past the eye; `each` sees every snapshot. */
function reverse(
  sim: Simulation,
  lever: number,
  limit = 1,
  each: (s: SimSnapshot) => void = () => undefined,
): SimSnapshot {
  let s = sim.snapshot();
  for (let i = 0; i < CAP && s.hitch?.coupled === false && s.blocked === null; i++) {
    s = sim.step(ctl({ gear: 'R', lever }));
    each(s);
    if (offset(s).depth < -limit) break;
  }
  return s;
}

/** The truck's box and the drawbar's from its shank back, which the truck's box meets. */
function frameEndAndAFrame(p: VehicleParams, jaw: JawCatch, s: SimSnapshot) {
  const eye = s.hitch?.eye ?? s.coupling;
  const h = s.dolly.heading;
  const shankEnd = { x: eye.x - jaw.shank * Math.cos(h), y: eye.y - jaw.shank * Math.sin(h) };
  const [truck, drawbar] = ['truck', 'drawbar'].map((body) => {
    const part = bodyFootprints(p, { ...s, coupling: shankEnd }).find((b) => b.body === body);
    if (part === undefined) throw new Error(`no ${body} footprint`);
    return part.obb;
  });
  if (truck === undefined || drawbar === undefined) throw new Error('no footprints');
  return { truck, drawbar };
}

/** Couples straight, tows at full left lock to `angle` (rad) between truck and drawbar, stops and uncouples. */
function uncoupleAt(
  p: VehicleParams,
  jaw: JawCatch,
  angle: number,
): { sim: Simulation; s: SimSnapshot } {
  const sim = parkedSim(p, jaw, approach(p, 0, 0, 1));
  let s = reverse(sim, 0.2);
  for (let i = 0; i < CAP && Math.abs(s.couplingAngle) < angle; i++)
    s = sim.step(ctl({ lever: 0.3, steer: 1 }));
  for (let i = 0; i < CAP && s.speed !== 0; i++) s = sim.step(ctl({ brake: true, steer: 1 }));
  return { sim, s: sim.step(ctl({ brake: true, steer: 1, uncouple: true })) };
}

describe.each(pairs)('$name', ({ p, jaw }) => {
  it('stands parked: the truck drives off alone and the trailer stays put', () => {
    const sim = parkedSim(p, jaw, approach(p, 0, 0, 5));
    const before = sim.snapshot();
    let s = before;
    for (let i = 0; i < 300; i++) s = sim.step(ctl({ lever: 1, steer: 0.5 }));
    expect(s.truck).not.toEqual(before.truck);
    expect([s.dolly, s.trailer, s.trailerRear]).toEqual([
      before.dolly,
      before.trailer,
      before.trailerRear,
    ]);
    expect(s.hitch).toEqual({
      coupled: false,
      eye: PARKED.eye,
      eyeHeight: jaw.height,
      jawOpen: true,
      strike: null,
      couplingSpeed: null,
      checked: false,
      connected: false,
      next: null,
      faults: { unchecked: 0, unconnected: 0 },
    });
    expect(s.dolly.x).toBeCloseTo(-p.drawbar, 12);
  });

  // Inside the catch the eye enters the funnel before the frame end meets the drawbar behind its shank.
  it.each([
    [1, 1, 0.2],
    [1, -1, 0.2],
    [-1, 1, 0.2],
    [-1, -1, 0.2],
    [1, 1, 1],
    [1, -1, 1],
    [-1, 1, 1],
    [-1, -1, 1],
  ])('couples at the corner of the catch (%i, %i) at lever %d, clean', (side, turn, lever) => {
    const angle = catchAngle(jaw, 0.95 * side * jaw.width, turn);
    const sim = parkedSim(p, jaw, approach(p, 0.95 * side * jaw.width, 0.95 * turn * angle));
    const parked = sim.snapshot();
    const s = reverse(sim, lever);
    expect(s.hitch?.coupled).toBe(true);
    expect(s.contacts).toBe(0);
    expect(s.speed).toBe(0);
    // the coupled angle grew by at most the funnel's yaw, and stays inside the cap
    expect(Math.abs(s.couplingAngle)).toBeLessThan(
      0.95 * angle + jaw.width / (p.drawbar * Math.cos(angle)),
    );
    expect(Math.abs(s.couplingAngle)).toBeLessThan(jaw.angle);
    // the funnel swung the drawbar about the turntable onto the jaw; the trailer kept its heading and its turntable moved at most a step
    expect(s.trailer.heading).toBe(parked.trailer.heading);
    expect(Math.hypot(s.dolly.x - parked.dolly.x, s.dolly.y - parked.dolly.y)).toBeLessThanOrEqual(
      V_MAX * DT + 1e-3,
    );
    expect(Math.abs(wrapAngle(s.dolly.heading - PARKED.heading))).toBeLessThan(
      (1.01 * jaw.width) / (p.drawbar * Math.cos(angle)),
    );
  });

  // the far wall's limit binds only beyond the pin's play away from the turntable's side
  it.each([-1, 1])(
    "couples an eye centred or on the turntable's side (%i) beyond the far angle, up to its own",
    (side) => {
      for (const k of [0, 0.25, 0.5, 0.75, 0.95]) {
        const limit = catchAngle(jaw, k * side * jaw.width, side);
        for (const at of [(jaw.farAngle + limit) / 2, 0.99 * limit])
          for (const lever of [0.2, 1]) {
            const sim = parkedSim(p, jaw, approach(p, k * side * jaw.width, side * at));
            const s = reverse(sim, lever);
            expect(s.hitch?.coupled, `${k}, ${at}, ${lever}`).toBe(true);
            expect(s.contacts).toBe(0);
          }
      }
    },
  );

  it.each([-1, 1])("takes an eye within the pin's play on the far side (%i) as centred", (side) => {
    for (const lever of [0.2, 1]) {
      const sim = parkedSim(p, jaw, approach(p, 0.5 * side * jaw.play, -side * 0.99 * jaw.angle));
      const s = reverse(sim, lever);
      expect(s.hitch?.coupled).toBe(true);
      expect(s.contacts).toBe(0);
    }
  });

  it.each([
    ['beside the catch', 1.05 * jaw.width, 0],
    ['at an angle beyond it', 0, 1.05 * jaw.angle],
    [
      "on the turntable's side at the lip, beyond its yaw",
      0.95 * jaw.width,
      1.01 * catchAngle(jaw, 0.95 * jaw.width, 1),
    ],
    ['off the axis at an angle beyond the far one', 0.5 * jaw.width, -1.01 * jaw.farAngle],
    [
      'off the axis beyond the far angle, inside the near one',
      -0.5 * jaw.width,
      (jaw.farAngle + catchAngle(jaw, 0.5 * jaw.width, 1)) / 2,
    ],
    ["just beyond the pin's play on the far side", -2 * jaw.play, 0.99 * jaw.angle],
  ])('misses %s: the eye meets the funnel at its mouth', (_, lateral, angle) => {
    const sim = parkedSim(p, jaw, approach(p, lateral, angle));
    const s = reverse(sim, 0.2);
    expect(s.hitch).toMatchObject({ coupled: false, strike: null });
    expect(s.blocked).toBe('contact');
    expect(s.contact).toMatchObject({ body: 'drawbar', self: true });
    expect(s.contacts).toBe(1);
    const { depth } = offset(s);
    expect(depth).toBeGreaterThan(jaw.depth);
    expect(depth).toBeLessThan(jaw.depth + V_MAX * DT);
  });

  // only the funnel's mouth takes the shank: anywhere else the truck's box meets it
  it.each([-1, 1])('meets the eye where the truck swings its side into it (side %i)', (side) => {
    const eye = { x: 2, y: side * (p.truckWidth / 2 + 0.1) };
    const trailer = { eye, heading: side * -80 * DEG, turntable: 0 };
    const sim = createSimulation(
      p,
      { truck: { x: 0, y: 0, heading: 0 }, parked: { trailer, jaw } },
      noContacts,
    );
    const point = { cx: eye.x, cy: eye.y, halfLength: 1e-6, halfWidth: 1e-6, heading: 0 };
    let s = sim.snapshot();
    for (let i = 0; i < CAP && s.blocked === null; i++) {
      s = sim.step(ctl({ gear: 'R', lever: 0.3, steer: side * -0.5 }));
      const truck = bodyFootprints(truckOnly(p), s).find((b) => b.body === 'truck');
      expect(truck !== undefined && obbOverlap(truck.obb, point)).toBe(false);
    }
    expect(s.contact).toMatchObject({ body: 'drawbar', self: true });
  });

  it.each([-1, 1])(
    'guides an eye entering off the axis (side %i) along the wall onto the pin',
    (side) => {
      const sim = parkedSim(p, jaw, approach(p, 0.9 * side * jaw.width, 0.5 * jaw.angle));
      let inside = 0;
      const s = reverse(sim, 0.2, 1, (at) => {
        const { depth, lateral } = offset(at);
        if (at.hitch?.coupled !== false || depth <= 0 || depth > jaw.depth) return;
        inside += 1;
        expect(Math.abs(lateral)).toBeLessThanOrEqual((jaw.width * depth) / jaw.depth + 1e-9);
      });
      expect(inside).toBeGreaterThan(10);
      expect(s.hitch?.coupled).toBe(true);
      expect(s.contacts).toBe(0);
    },
  );

  it.each([
    ['too high', 1, 'eyeHigh'],
    ['too low', -1, 'eyeLow'],
  ] as const)('strikes an eye %s at the mouth, and takes one just inside', (_, sign, strike) => {
    const at = (rise: number) =>
      reverse(
        parkedSim(p, jaw, approach(p, 0, 0), noContacts, {
          trailer: { ...PARKED, eyeHeight: jaw.height + sign * rise * jaw.rise },
        }),
        0.2,
      );
    const s = at(1.05);
    expect(s.hitch).toMatchObject({ coupled: false, strike });
    expect(s.blocked).toBe('contact');
    expect(s.contact).toMatchObject({ body: 'drawbar', self: true });
    expect(s.contacts).toBe(1);
    expect(offset(s).depth).toBeGreaterThan(jaw.depth);
    expect(offset(s).depth).toBeLessThan(jaw.depth + V_MAX * DT);
    const taken = at(0.95);
    expect(taken.hitch).toMatchObject({ coupled: true, eyeHeight: jaw.height, strike: null });
    expect(taken.contacts).toBe(0);
  });

  it('strikes the eye on a closed jaw short of the pin, and clears it driving off', () => {
    const sim = parkedSim(p, jaw, approach(p, 0, 0), noContacts, { jawOpen: false });
    let s = reverse(sim, 0.2);
    expect(s.hitch).toMatchObject({ coupled: false, jawOpen: false, strike: 'jawClosed' });
    expect(s.contacts).toBe(1);
    expect(offset(s).depth).toBeGreaterThan(jaw.closedDepth);
    expect(offset(s).depth).toBeLessThan(jaw.closedDepth + V_MAX * DT);
    for (let i = 0; i < 60; i++) s = sim.step(ctl({ lever: 0.2 }));
    expect(s.blocked).toBeNull();
    expect(s.hitch?.strike).toBeNull();
  });

  it('strikes a closed jaw while the truck touches a soft obstacle', () => {
    const cone: ContactQuery = (bodies) => {
      const truck = bodies.find((b) => b.body === 'truck');
      if (truck === undefined) return null;
      const point = { x: truck.obb.cx, y: truck.obb.cy };
      return { body: 'truck', obstacleId: 'cone', point, soft: ['cone'] };
    };
    const s = reverse(parkedSim(p, jaw, approach(p, 0, 0), cone, { jawOpen: false }), 0.2);
    expect(s.hitch).toMatchObject({ coupled: false, strike: 'jawClosed' });
    expect(s).toMatchObject({ contacts: 2, softContacts: 1 });
  });

  it('closes at any approach speed and keeps the fastest', () => {
    const sim = parkedSim(p, jaw, approach(p, 0, 0, 3));
    const s = reverse(sim, 1);
    expect(s.hitch?.coupled).toBe(true);
    expect(s.hitch?.couplingSpeed).toBeGreaterThan(0.9 * V_MAX);
  });

  it('judges the closing rate along the drawbar, not the truck', () => {
    const angle = 0.9 * jaw.angle;
    const s = reverse(parkedSim(p, jaw, approach(p, 0, angle, 3)), 1);
    expect(s.hitch?.coupled).toBe(true);
    expect(s.hitch?.couplingSpeed).toBeCloseTo(V_MAX * Math.cos(angle), 6);
  });

  it('uncouples only at a standstill, and couples again on reversing', () => {
    const sim = parkedSim(p, jaw, approach(p, 0, 0, 1));
    expect(reverse(sim, 0.2).hitch).toMatchObject({ coupled: true, jawOpen: false });
    let s = sim.step(ctl({ gear: 'D', lever: 0.5 }));
    for (let i = 0; i < 60; i++) s = sim.step(ctl({ gear: 'D', lever: 0.5 }));
    expect(s.speed).toBeGreaterThan(0);
    s = sim.step(ctl({ gear: 'D', lever: 0.5, uncouple: true }));
    expect(s.hitch?.coupled).toBe(true);
    for (let i = 0; i < 120 && s.speed !== 0; i++) s = sim.step(ctl({ brake: true }));
    s = sim.step(ctl({ brake: true, uncouple: true }));
    // opened to leave the eye, which stays at the jaw's height
    expect(s.hitch).toMatchObject({ coupled: false, jawOpen: true, eyeHeight: jaw.height });
    expect(s.control.uncouple).toBe(true);
    const dropped = s.trailer;
    for (let i = 0; i < 200; i++) s = sim.step(ctl({ gear: 'D', lever: 0.5 }));
    expect(s.trailer).toEqual(dropped);
    expect(
      jawOffset(s.coupling, s.hitch?.eye ?? s.coupling, s.dolly.heading).along,
    ).toBeGreaterThan(1);
    expect(reverse(sim, 0.2).hitch?.coupled).toBe(true);
  });

  it('does not couple where the coupled rig would be rejected: the truck runs on into the drawbar', () => {
    // hits the trailer only, which the truck alone never has
    const trailerHit: ContactQuery = (bodies) => {
      const trailer = bodies.find((b) => b.body === 'trailer');
      return trailer === undefined
        ? null
        : { body: 'trailer', obstacleId: 'wall', point: { x: trailer.obb.cx, y: trailer.obb.cy } };
    };
    const s = reverse(parkedSim(p, jaw, approach(p, 0, 0, 1), trailerHit), 0.2);
    expect(s.hitch?.coupled).toBe(false);
    expect(s.contact).toMatchObject({ body: 'drawbar', self: true });
  });

  it('uncouples at 20° and drives off, then couples again back along the same arc', () => {
    const { sim, s: uncoupled } = uncoupleAt(p, jaw, 20 * DEG);
    let s = uncoupled;
    expect(s.hitch?.coupled).toBe(false);
    const dropped = s.coupling;
    for (let i = 0; i < 300; i++) s = sim.step(ctl({ lever: 0.5, steer: 1 }));
    expect(s.blocked).toBeNull();
    expect(Math.hypot(s.coupling.x - dropped.x, s.coupling.y - dropped.y)).toBeGreaterThan(2);
    for (let i = 0; i < CAP && s.hitch?.coupled === false && s.blocked === null; i++)
      s = sim.step(ctl({ gear: 'R', lever: 0.2, steer: 1 }));
    expect(s.hitch?.coupled).toBe(true);
    expect([s.contacts, s.jackknifes]).toEqual([0, 0]);
  });

  // Arocs about 65°, MAN about 74°: beyond it the frame end stands over the drawbar it drops.
  it("left beyond the frame end's limit, drives off; the drawbar counts once the truck is clear of it", () => {
    const limit = frameEndLimit(p.couplingOffset - p.truckRear, jaw.shank);
    const sim = parkedSim(p, jaw, approach(p, 0, limit + 2 * DEG, 0));
    let s = sim.snapshot();
    const { truck, drawbar } = frameEndAndAFrame(p, jaw, s);
    expect(obbOverlap(truck, drawbar)).toBe(true);
    const dropped = s.coupling;
    for (let i = 0; i < 300; i++) s = sim.step(ctl({ lever: 0.5, steer: 1 }));
    expect(s.blocked).toBeNull();
    expect(Math.hypot(s.coupling.x - dropped.x, s.coupling.y - dropped.y)).toBeGreaterThan(2);
    expect([s.contacts, s.jackknifes]).toEqual([0, 0]);
    // back along the same arc
    for (let i = 0; i < CAP && s.blocked === null; i++)
      s = sim.step(ctl({ gear: 'R', lever: 0.2, steer: 1 }));
    expect(s.contact).toMatchObject({ body: 'drawbar', self: true });
    expect(s.contacts).toBe(1);
  });

  it('couples again at once onto an eye it left in the jaw beyond the catch angle, as predicted', () => {
    const sim = parkedSim(p, jaw, approach(p, 0, jaw.angle + 5 * DEG, 0));
    const at = { ...sim.snapshot(), control: ctl({ gear: 'R', lever: 0.2 }) };
    expect(drivenRig(p, at, noContacts, jaw).reach).toBeCloseTo(0, 9);
    const back = sim.step(ctl({ gear: 'R', lever: 0.2 }));
    expect(back.hitch?.coupled).toBe(true);
    expect(back.contacts).toBe(0);
  });

  // what the aids and the Einweiser read ahead is what the sim then does
  it.each([0.95, 1.05])('predicts the catch where the sim makes it, at %d of the window', (k) => {
    for (const [side, turn] of [
      [1, 0],
      [0, 1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ] as const) {
      const lateral = k * side * jaw.width;
      const angle = k * turn * catchAngle(jaw, lateral, turn);
      const sim = parkedSim(p, jaw, approach(p, lateral, angle, 3));
      const first = sim.step(ctl({ gear: 'R', lever: 0.2 }));
      const reach = drivenRig(p, first, noContacts, jaw).reach;
      const s = reverse(sim, 0.2);
      expect(Number.isFinite(reach), `${side}, ${turn}`).toBe(s.hitch?.coupled === true);
    }
  });

  it('views the uncoupled truck as a solo rig, and the coupled rig as it is', () => {
    const sim = parkedSim(p, jaw, approach(p, 0.5, 0.1, 3));
    const s = sim.step(ctl({ gear: 'R', lever: 0.2 }));
    const view = drivenView(p, s);
    expect(view.params).toEqual(truckOnly(p));
    expect(view.s).toMatchObject({
      truck: s.truck,
      coupling: s.coupling,
      dolly: { ...s.coupling, heading: s.truck.heading },
      trailer: s.truck,
      couplingAngle: 0,
      turntableAngle: 0,
      hitch: s.hitch,
    });
    const rear = Math.hypot(view.s.trailerRear.x - s.truck.x, view.s.trailerRear.y - s.truck.y);
    expect(rear).toBeCloseTo(p.truckRear, 12);
    expect(drivenView(p, view.s).s).toEqual(view.s);
    const joined = reverse(parkedSim(p, jaw, approach(p, 0, 0, 0.5)), 0.2);
    expect(drivenView(p, joined)).toEqual({ params: p, s: joined });
  });

  it('the funnel blocks the predicted path of a truck reversing beside the catch, at its mouth', () => {
    const sim = parkedSim(p, jaw, approach(p, 1.05 * jaw.width, 0, 3));
    const s = sim.step(ctl({ gear: 'R', lever: 0.2 }));
    const rig = drivenRig(p, s, noContacts, jaw);
    expect(rig.reach).toBe(Infinity);
    const predicted = predictCombination(rig.params, s, rig.contacts);
    expect(predicted.blocked).toBe('contact');
    expect(
      Math.abs((predicted.blockedAt ?? Infinity) - (offset(s).depth - jaw.depth)),
    ).toBeLessThan(0.01);
    // lined up inside the catch, the path ends at the eye, where it couples, and warns of nothing
    const lined = parkedSim(p, jaw, approach(p, 0.5 * jaw.width, 0, 3));
    const on = lined.step(ctl({ gear: 'R', lever: 0.2 }));
    const ahead = drivenRig(p, on, noContacts, jaw);
    expect(ahead.reach).toBeCloseTo(3, 2);
    expect(predictCombination(ahead.params, on, ahead.contacts, ahead.reach).blocked).toBeNull();
    expect(predictCombination(ahead.params, on, ahead.contacts).blocked).toBe('contact');
    // the reach ends at the eye only where the jaw takes it
    const shut = parkedSim(p, jaw, approach(p, 0, 0, 3), noContacts, { jawOpen: false });
    const closed = shut.step(ctl({ gear: 'R', lever: 0.2 }));
    const struck = drivenRig(p, closed, noContacts, jaw);
    expect(struck.reach).toBe(Infinity);
    expect(predictCombination(struck.params, closed, struck.contacts).blockedAt).toBeCloseTo(
      3 - jaw.closedDepth,
      1,
    );
    // coupled, the rig is the whole combination again
    const coupled = parkedSim(p, jaw, approach(p, 0, 0, 0.5));
    const joined = reverse(coupled, 0.2);
    expect(drivenRig(p, joined, noContacts).params).toBe(p);
  });

  it('a soft yard contact hides no parked trailer from the predicted path', () => {
    const cone: ContactQuery = (bodies) => {
      const truck = bodies.find((b) => b.body === 'truck');
      if (truck === undefined) return null;
      const point = { x: truck.obb.cx, y: truck.obb.cy };
      return { body: 'truck', obstacleId: 'cone', point, soft: ['cone'] };
    };
    const sim = parkedSim(p, jaw, approach(p, 1.05 * jaw.width, 0, 3));
    const s = sim.step(ctl({ gear: 'R', lever: 0.2 }));
    const clear = drivenRig(p, s, noContacts, jaw);
    const coned = drivenRig(p, s, cone, jaw);
    expect(predictCombination(coned.params, s, coned.contacts)).toEqual(
      predictCombination(clear.params, s, clear.contacts),
    );
    expect(predictCombination(coned.params, s, coned.contacts).blocked).toBe('contact');
  });
});

it('drops a turntable stop with the trailer: uncoupled at the stop, the truck drives forward', () => {
  const pair = pairs.find((c) => c.name === 'man-le-18-280 + hueffermann-hpa-24-81-l');
  if (pair === undefined) throw new Error('no pair');
  const sim = parkedSim(pair.p, pair.jaw, approach(pair.p, 0, 0, 1));
  let s = reverse(sim, 0.2);
  for (let i = 0; i < CAP && s.blocked !== 'turntable'; i++)
    s = sim.step(ctl({ lever: 0.5, steer: 1 }));
  expect(s.blocked).toBe('turntable');
  for (let i = 0; i < CAP && s.speed !== 0; i++) s = sim.step(ctl({ brake: true, steer: 1 }));
  s = sim.step(ctl({ brake: true, steer: 1, uncouple: true }));
  expect(s.hitch?.coupled).toBe(false);
  const from = s.coupling;
  for (let i = 0; i < 120; i++) s = sim.step(ctl({ lever: 0.5, steer: 1 }));
  expect(s.blocked).not.toBe('turntable');
  expect(Math.hypot(s.coupling.x - from.x, s.coupling.y - from.y)).toBeGreaterThan(0.5);
});

describe("the frame end's limit", () => {
  it.each(pairs)(
    '$name: the coupled angle stays inside it, and an eye at the pin meets the frame end only beyond it',
    ({ p, jaw }) => {
      const limit = frameEndLimit(p.couplingOffset - p.truckRear, jaw.shank);
      expect(jaw.angle).toBeLessThanOrEqual(limit);
      // at the pin the shank's near corner swings at most half the eye's width forward, at any angle
      expect(jaw.eyeWidth / 2).toBeLessThan(p.couplingOffset - p.truckRear);
      const overlaps = (angle: number): boolean => {
        const s = parkedSim(p, jaw, approach(p, 0, angle, 0)).snapshot();
        const { truck, drawbar } = frameEndAndAFrame(p, jaw, s);
        return obbOverlap(truck, drawbar);
      };
      expect(overlaps(jaw.angle)).toBe(false);
      expect(overlaps(limit - DEG)).toBe(false);
      expect(overlaps(limit + DEG)).toBe(true);
    },
  );

  // a 150 mm shank brings the Arocs' limit (65 mm pin overhang) under the funnel wall's
  const arocs = truckById('arocs-1835-ak');
  const [krone] = trailers;
  if (krone === undefined) throw new Error('no trailer');
  const short = { ...krone, eye: { ...krone.eye, shank: estimate(150, 'test') } };
  const p = resolveCombination(arocs, short);
  const jaw = resolveCoupling(arocs, short);

  it('narrows the catch angle where it binds', () => {
    const [first] = pairs;
    expect(jaw.angle).toBe(frameEndLimit(0.065, 0.15));
    expect(jaw.angle).toBeLessThan((first?.jaw.angle ?? 0) - 10 * DEG);
  });

  it.each([
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ])('keeps a clean approach at that catch angle (%i, %i) off the drawbar', (side, turn) => {
    for (const lever of [0.2, 1]) {
      const angle = catchAngle(jaw, 0.95 * side * jaw.width, turn);
      const sim = parkedSim(p, jaw, approach(p, 0.95 * side * jaw.width, 0.95 * turn * angle));
      const s = reverse(sim, lever);
      expect(s.hitch?.coupled).toBe(true);
      expect(s.contacts).toBe(0);
    }
  });
});

it('leaves a run without a parked trailer as it was: no hitch in its snapshot', () => {
  const [pair] = pairs;
  if (pair === undefined) throw new Error('no pair');
  const sim = createSimulation(
    pair.p,
    { truck: { x: 0, y: 0, heading: 0 } },
    createContactQuery([]),
  );
  const s = sim.step(ctl({ lever: 1, uncouple: true }));
  expect('hitch' in s).toBe(false);
  expect(s.control).toEqual({ steer: 0, lever: 1, brake: false, gear: 'D', uncouple: true });
});

describe('guided', () => {
  const [pair] = pairs;
  if (pair === undefined) throw new Error('no pair');
  const { p, jaw } = pair;
  // the eye at the origin on a drawbar heading 0
  const dolly = { x: -p.drawbar, y: 0 };
  /** The pin of a truck heading `angle` with the eye `depth` behind it and `lateral` to its left. */
  const pinFor = (angle: number, depth: number, lateral: number) => {
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    return { x: depth * c + lateral * s, y: depth * s - lateral * c, heading: angle };
  };

  it('lays an eye past the wall onto it', () => {
    const pin = pinFor(0, 0.06, 0.1);
    const heading = guided(p, jaw, pin, dolly, 0);
    if (heading === null) throw new Error('guided expected');
    const eye = {
      x: dolly.x + p.drawbar * Math.cos(heading),
      y: dolly.y + p.drawbar * Math.sin(heading),
    };
    const { depth, lateral } = funnelOffset(pin, pin.heading, eye);
    expect(lateral).toBeCloseTo((jaw.width * depth) / jaw.depth, 9);
  });

  it('jams an eye the far wall would push back out of the funnel, and guides one the near wall pushes in', () => {
    expect(guided(p, jaw, pinFor(-45 * DEG, 0.06, 0.1), dolly, 0)).toBeNull();
    expect(guided(p, jaw, pinFor(45 * DEG, 0.06, 0.1), dolly, 0)).not.toBeNull();
  });
});

describe('linedUp', () => {
  // near side: 0.1 centred, 0.1 − 0.2 · 0.05 = 0.09 at the lip
  const jaw = { width: 0.05, angle: 0.1, yaw: 0.2, farAngle: 0.08, play: 0.001 };

  it('accepts the window edges and wraps the heading difference', () => {
    expect(linedUp(jaw, 0.05, 0.09, 0)).toBe(true);
    expect(linedUp(jaw, -0.05, 0, 0.09)).toBe(true);
    expect(linedUp(jaw, 0, Math.PI - 0.04, -Math.PI + 0.04)).toBe(true);
    expect(linedUp(jaw, 0, Math.PI - 0.06, -Math.PI + 0.06)).toBe(false);
  });

  it('rejects a lateral or angular excess either side', () => {
    expect(linedUp(jaw, 0.051, 0, 0)).toBe(false);
    expect(linedUp(jaw, -0.051, 0, 0)).toBe(false);
    expect(linedUp(jaw, 0, 0, 0.101)).toBe(false);
    expect(linedUp(jaw, 0, 0.101, 0)).toBe(false);
  });

  it("narrows the near side by the funnel's yaw from the centre to the lip", () => {
    expect(linedUp(jaw, 0, 0.1, 0)).toBe(true);
    expect(linedUp(jaw, 0.025, 0.095, 0)).toBe(true);
    expect(linedUp(jaw, 0.025, 0.096, 0)).toBe(false);
    expect(linedUp(jaw, 0.05, 0.091, 0)).toBe(false);
    expect(linedUp(jaw, -0.05, 0, 0.091)).toBe(false);
  });

  it("holds an eye beyond the pin's play away from the turntable to the far angle", () => {
    expect(linedUp(jaw, 0.01, 0, 0.08)).toBe(true);
    expect(linedUp(jaw, 0.01, 0, 0.081)).toBe(false);
    expect(linedUp(jaw, -0.01, 0.08, 0)).toBe(true);
    expect(linedUp(jaw, -0.01, 0.081, 0)).toBe(false);
    expect(linedUp(jaw, 0.0011, 0, 0.09)).toBe(false);
    // within the play the pin takes it as centred
    expect(linedUp(jaw, 0.001, 0, 0.09)).toBe(true);
    expect(linedUp(jaw, -0.001, 0.09, 0)).toBe(true);
  });
});

const rigidPairs = trucks.flatMap((truck) => [
  ...RIGID_KINDS.map((kind) => ({
    name: `${truck.id} + ${kind}`,
    p: rigidParams(truck, kind),
    jaw: resolveCoupling(truck, rigidSpec(kind)),
  })),
  ...trailers
    .filter((trailer) => trailer.joint === 'rigid')
    .map((trailer) => ({
      name: `${truck.id} + ${trailer.id}`,
      p: resolveCombination(truck, trailer),
      jaw: resolveCoupling(truck, trailer),
    })),
]);

describe.each(rigidPairs)('rigid: $name', ({ p, jaw }) => {
  it('stands parked in line with its drawbar: the truck drives off alone and the trailer stays put', () => {
    const sim = parkedSim(p, jaw, approach(p, 0, 0, 5));
    const before = sim.snapshot();
    let s = before;
    for (let i = 0; i < 300; i++) s = sim.step(ctl({ lever: 1, steer: 0.5 }));
    expect(s.truck).not.toEqual(before.truck);
    expect([s.dolly, s.trailer, s.trailerRear]).toEqual([
      before.dolly,
      before.trailer,
      before.trailerRear,
    ]);
    expect(s.trailer).toEqual(s.dolly);
    expect(s.turntableAngle).toBe(0);
    expect(s.dolly.x).toBeCloseTo(-p.drawbar, 12);
  });

  it.each([
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ])(
    'couples at the corner of the catch (%i, %i), swinging the body about its axle',
    (side, turn) => {
      for (const lever of [0.2, 1]) {
        const angle = catchAngle(jaw, 0.95 * side * jaw.width, turn);
        const sim = parkedSim(p, jaw, approach(p, 0.95 * side * jaw.width, 0.95 * turn * angle));
        const parked = sim.snapshot();
        const swings = new Set<number>();
        const s = reverse(sim, lever, 1, (each) => {
          expect(each.trailer.heading).toBe(each.dolly.heading);
          expect(each.turntableAngle).toBe(0);
          swings.add(each.dolly.heading);
        });
        expect(s.hitch?.coupled).toBe(true);
        expect([s.contacts, s.speed]).toEqual([0, 0]);
        expect(Math.abs(s.couplingAngle)).toBeLessThan(jaw.angle);
        // about the axle: it stays within a step's travel of where it stood
        expect(
          Math.hypot(s.dolly.x - parked.dolly.x, s.dolly.y - parked.dolly.y),
        ).toBeLessThanOrEqual(V_MAX * DT + 1e-3);
        expect(Math.abs(wrapAngle(s.dolly.heading - PARKED.heading))).toBeLessThan(
          (1.01 * jaw.width) / (p.drawbar * Math.cos(angle)),
        );
        expect(swings.size).toBeGreaterThan(1);
      }
    },
  );

  it('uncouples at 20° with the body in line, drives off, then couples again along the same arc', () => {
    const { sim, s: uncoupled } = uncoupleAt(p, jaw, 20 * DEG);
    let s = uncoupled;
    expect(s.hitch?.coupled).toBe(false);
    expect(s.trailer.heading).toBe(s.dolly.heading);
    const dropped = s.coupling;
    for (let i = 0; i < 300; i++) s = sim.step(ctl({ lever: 0.5, steer: 1 }));
    expect(s.blocked).toBeNull();
    expect(Math.hypot(s.coupling.x - dropped.x, s.coupling.y - dropped.y)).toBeGreaterThan(2);
    for (let i = 0; i < CAP && s.hitch?.coupled === false && s.blocked === null; i++)
      s = sim.step(ctl({ gear: 'R', lever: 0.2, steer: 1 }));
    expect(s.hitch?.coupled).toBe(true);
    expect([s.contacts, s.jackknifes]).toEqual([0, 0]);
    expect(s.trailer.heading).toBe(s.dolly.heading);
  });

  it('does not take a parked body swung off its drawbar', () => {
    expect(() =>
      parkedSim(p, jaw, approach(p, 0, 0, 5), noContacts, {
        trailer: { ...PARKED, turntable: 0.1 },
      }),
    ).toThrow('in line');
  });
});

describe('a parked rigid trailer the funnel swings', () => {
  const p = rigidParams(truckById('man-le-18-280'), 'single');
  const jaw = resolveCoupling(truckById('man-le-18-280'), rigidSpec('single'));
  const half = 0.1;
  /** Bollards just outside either side of the body, level with its rear corners. */
  const posts: Obstacle[] = [1, -1].map((side) => ({
    id: `post-${side}`,
    kind: 'bollard',
    obb: {
      cx: -p.drawbar - p.trailerRearOverhang + 0.3,
      cy: side * (p.trailerWidth / 2 + 0.04 + half),
      halfLength: half,
      halfWidth: half,
      heading: 0,
    },
    height: 1,
  }));
  const corner = (): StartState['truck'] => {
    const angle = catchAngle(jaw, 0.95 * jaw.width, 1);
    return approach(p, 0.95 * jaw.width, 0.95 * angle);
  };

  it('couples clear of the yard, and stops at an obstacle its swing meets, naming it', () => {
    const clear = reverse(parkedSim(p, jaw, corner()), 0.2);
    expect(clear.hitch?.coupled).toBe(true);
    expect(clear.contacts).toBe(0);

    const query = createContactQuery(posts);
    let named: string | null = null;
    const spy: ContactQuery = (bodies) => {
      const hit = query(bodies);
      if (hit !== null && hit.obstacleId !== 'self') named = hit.obstacleId;
      return hit;
    };
    const s = reverse(parkedSim(p, jaw, corner(), spy), 0.2);
    expect(s.hitch?.coupled).toBe(false);
    expect(s).toMatchObject({ blocked: 'contact', contacts: 1 });
    expect(s.contact).toMatchObject({ body: 'trailer', self: false });
    expect(named).toMatch(/^post-/);
  });
});
