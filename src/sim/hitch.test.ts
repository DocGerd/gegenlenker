import { describe, expect, it } from 'vitest';
import type {
  ContactQuery,
  ControlVector,
  ParkedTrailer,
  Simulation,
  SimSnapshot,
  StartState,
} from '../contracts/sim';
import type { VehicleParams } from '../contracts/vehicle';
import { resolveCombination, resolveJaw } from '../vehicles/resolve';
import { trailers, trucks } from '../vehicles/registry';
import { wrapAngle } from './angle';
import { createContactQuery, obbOverlap } from './collision';
import { DRAWBAR_WIDTH, DT, V_MAX } from './constants';
import { drawnFootprints, drivenRig, drivenView, jawOffset, linedUp, truckOnly } from './hitch';
import { predictCombination } from './predict';
import { createSimulation } from './simulation';

const CAP = 20_000;
const noContacts: ContactQuery = () => null;
const PARKED: ParkedTrailer = { eye: { x: 0, y: 0 }, heading: 0, turntable: 0 };
const pairs = trucks.flatMap((truck) =>
  trailers.map((trailer) => ({
    name: `${truck.id} + ${trailer.id}`,
    p: resolveCombination(truck, trailer),
    jaw: resolveJaw(truck),
  })),
);

const ctl = (c: Partial<ControlVector>): ControlVector => ({
  steer: 0,
  lever: 0,
  brake: false,
  gear: 'D',
  ...c,
});

/** The truck straight at `angle` to the drawbar, its jaw `gap` m ahead of the eye on a line meeting it `lateral` m to the left. */
function approach(p: VehicleParams, lateral: number, angle: number, gap = 1): StartState['truck'] {
  const jaw = { x: gap, y: lateral + gap * Math.tan(angle) };
  return {
    x: jaw.x + p.couplingOffset * Math.cos(angle),
    y: jaw.y + p.couplingOffset * Math.sin(angle),
    heading: angle,
  };
}

function parkedSim(
  p: VehicleParams,
  jaw: ReturnType<typeof resolveJaw>,
  truck: StartState['truck'],
  contacts = noContacts,
): Simulation {
  return createSimulation(p, { truck, parked: { trailer: PARKED, jaw } }, contacts);
}

/** Reverses at `lever` until coupled, blocked or `limit` m past the eye. */
function reverse(sim: Simulation, lever: number, limit = 1): SimSnapshot {
  let s = sim.snapshot();
  for (let i = 0; i < CAP && s.hitch?.coupled === false && s.blocked === null; i++) {
    s = sim.step(ctl({ gear: 'R', lever }));
    if (s.coupling.x < -limit) break;
  }
  return s;
}

/** The coupling angle beyond which a stopped truck's frame end stands over the drawbar: the jaw's clearance behind it against the drawbar's half width. */
const overAngle = (p: VehicleParams): number =>
  Math.asin((p.couplingOffset - p.truckRear) / (DRAWBAR_WIDTH / 2));

/** Couples straight, tows at full left lock to `angle` (rad) between truck and drawbar, stops and uncouples. */
function uncoupleAt(
  p: VehicleParams,
  jaw: ReturnType<typeof resolveJaw>,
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
    expect(s.hitch).toEqual({ coupled: false, eye: PARKED.eye, couplingSpeed: null });
    expect(s.dolly.x).toBeCloseTo(-p.drawbar, 12);
  });

  // Inside the catch the jaw meets the eye before the frame end meets the drawbar.
  it.each([
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ])('couples at the corner of the catch (%i, %i), clean', (side, turn) => {
    const sim = parkedSim(p, jaw, approach(p, 0.95 * side * jaw.width, 0.95 * turn * jaw.angle));
    const parked = sim.snapshot();
    const s = reverse(sim, 0.2);
    expect(s.hitch?.coupled).toBe(true);
    expect(s.contacts).toBe(0);
    expect(s.speed).toBe(0);
    // the drawbar swung about the turntable onto the jaw; the trailer kept its heading and its turntable moved at most a step
    expect(s.trailer.heading).toBe(parked.trailer.heading);
    expect(Math.hypot(s.dolly.x - parked.dolly.x, s.dolly.y - parked.dolly.y)).toBeLessThanOrEqual(
      V_MAX * DT + 1e-3,
    );
    expect(Math.abs(wrapAngle(s.dolly.heading - PARKED.heading))).toBeLessThan(
      (1.01 * jaw.width) / p.drawbar,
    );
  });

  it.each([
    ['beside the catch', 1.2, 0],
    ['at an angle beyond it', 0, 1.3],
  ])('misses %s: the truck meets the drawbar', (_, lateral, angle) => {
    const sim = parkedSim(p, jaw, approach(p, lateral * jaw.width, angle * jaw.angle));
    const s = reverse(sim, 0.2);
    expect(s.hitch?.coupled).toBe(false);
    expect(s.blocked).toBe('contact');
    expect(s.contact).toMatchObject({ body: 'drawbar', self: true });
    expect(s.contacts).toBe(1);
  });

  it('closes at any approach speed and keeps the fastest', () => {
    const sim = parkedSim(p, jaw, approach(p, 0, 0, 3));
    const s = reverse(sim, 1);
    expect(s.hitch?.coupled).toBe(true);
    expect(s.hitch?.couplingSpeed).toBeGreaterThan(0.9 * V_MAX);
  });

  it('uncouples only at a standstill, and couples again on reversing', () => {
    const sim = parkedSim(p, jaw, approach(p, 0, 0, 1));
    reverse(sim, 0.2);
    let s = sim.step(ctl({ gear: 'D', lever: 0.5 }));
    for (let i = 0; i < 60; i++) s = sim.step(ctl({ gear: 'D', lever: 0.5 }));
    expect(s.speed).toBeGreaterThan(0);
    s = sim.step(ctl({ gear: 'D', lever: 0.5, uncouple: true }));
    expect(s.hitch?.coupled).toBe(true);
    for (let i = 0; i < 120 && s.speed !== 0; i++) s = sim.step(ctl({ brake: true }));
    s = sim.step(ctl({ brake: true, uncouple: true }));
    expect(s.hitch?.coupled).toBe(false);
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

  // Arocs about 12.5°, MAN about 30°: beyond it the frame end stands over the drawbar it drops.
  it.each([20, Math.ceil((overAngle(p) * 180) / Math.PI) + 2])(
    'uncouples at %i° and drives off; the drawbar counts once the truck is clear of it',
    (degrees) => {
      const angle = (degrees * Math.PI) / 180;
      const { sim, s: uncoupled } = uncoupleAt(p, jaw, angle);
      let s = uncoupled;
      expect(s.hitch?.coupled).toBe(false);
      expect(Math.abs(s.couplingAngle)).toBeGreaterThanOrEqual(angle);
      const [truck, drawbar] = ['truck', 'drawbar'].map((body) => {
        const part = drawnFootprints(p, s).find((b) => b.body === body);
        if (part === undefined) throw new Error(`no ${body} footprint`);
        return part.obb;
      });
      if (truck === undefined || drawbar === undefined) throw new Error('no footprints');
      expect(obbOverlap(truck, drawbar)).toBe(angle > overAngle(p));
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
    },
  );

  it('the predicted path of a truck reversing over the drawbar it dropped runs on to the trailer, as the sim lets it', () => {
    const { s } = uncoupleAt(p, jaw, overAngle(p) + (2 * Math.PI) / 180);
    const back = { ...s, control: { ...s.control, gear: 'R' as const } };
    const rig = drivenRig(p, back, noContacts, jaw);
    expect(predictCombination(rig.params, back, rig.contacts).blockedAt).toBeGreaterThan(0.5);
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

  it('the parked drawbar blocks the predicted path of a truck reversing past the eye', () => {
    const sim = parkedSim(p, jaw, approach(p, 1.2 * jaw.width, 0, 3));
    const s = sim.step(ctl({ gear: 'R', lever: 0.2 }));
    const rig = drivenRig(p, s, noContacts, jaw);
    expect(rig.reach).toBe(Infinity);
    const predicted = predictCombination(rig.params, s, rig.contacts);
    expect(predicted.blocked).toBe('contact');
    expect(predicted.blockedAt).toBeGreaterThan(2.9);
    expect(predicted.blockedAt).toBeLessThan(3.3);
    // lined up inside the catch, the path ends at the eye, where it couples, and warns of nothing
    const lined = parkedSim(p, jaw, approach(p, 0.5 * jaw.width, 0, 3));
    const on = lined.step(ctl({ gear: 'R', lever: 0.2 }));
    const ahead = drivenRig(p, on, noContacts, jaw);
    expect(ahead.reach).toBeCloseTo(3, 2);
    expect(predictCombination(ahead.params, on, ahead.contacts, ahead.reach).blocked).toBeNull();
    expect(predictCombination(ahead.params, on, ahead.contacts).blocked).toBe('contact');
    // coupled, the rig is the whole combination again
    const coupled = parkedSim(p, jaw, approach(p, 0, 0, 0.5));
    const joined = reverse(coupled, 0.2);
    expect(drivenRig(p, joined, noContacts).params).toBe(p);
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

it('keeps the catch inside the frame end for every truck, so a clean approach meets no drawbar', () => {
  for (const truck of trucks) {
    const jaw = resolveJaw(truck);
    const clearance = (truck.couplingOffset.value - truck.rearOverhang.value) / 1000;
    expect((DRAWBAR_WIDTH / 2 + jaw.width) * Math.sin(jaw.angle), truck.id).toBeLessThan(clearance);
  }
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

describe('linedUp', () => {
  const jaw = { width: 0.05, angle: 0.1 };

  it('accepts the window edges and wraps the heading difference', () => {
    expect(linedUp(jaw, 0.05, 0, 0.1)).toBe(true);
    expect(linedUp(jaw, -0.05, 0.1, 0)).toBe(true);
    expect(linedUp(jaw, 0, Math.PI - 0.04, -Math.PI + 0.04)).toBe(true);
    expect(linedUp(jaw, 0, Math.PI - 0.06, -Math.PI + 0.06)).toBe(false);
  });

  it('rejects a lateral or angular excess either side', () => {
    expect(linedUp(jaw, 0.051, 0, 0)).toBe(false);
    expect(linedUp(jaw, -0.051, 0, 0)).toBe(false);
    expect(linedUp(jaw, 0, 0, 0.101)).toBe(false);
    expect(linedUp(jaw, 0, 0.101, 0)).toBe(false);
  });
});
