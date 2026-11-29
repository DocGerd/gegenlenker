import { describe, expect, it } from 'vitest';
import type {
  ControlVector,
  HitchStep,
  JawCatch,
  ParkedTrailer,
  Simulation,
  SimSnapshot,
  StartState,
} from '../contracts/sim';
import type { VehicleParams } from '../contracts/vehicle';
import { resolveCombination, resolveCoupling } from '../vehicles/resolve';
import { trailers, trucks } from '../vehicles/registry';
import { TOW_OFF_DISTANCE } from './checklist';
import { createSimulation } from './simulation';

const CAP = 20_000;
const PARKED: ParkedTrailer = { eye: { x: 0, y: 0 }, heading: 0, turntable: 0 };
const pairs = trucks.flatMap((truck) =>
  trailers.map((trailer) => ({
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

/** In line behind the eye, the pin `gap` m short of it, the jaw open and the eye `low` m under it unless set. */
function parked(
  p: VehicleParams,
  jaw: JawCatch,
  { low = 0, jawOpen = true, gap = 1 }: { low?: number; jawOpen?: boolean; gap?: number } = {},
): Simulation {
  const start: StartState = {
    truck: { x: gap + p.couplingOffset, y: 0, heading: 0 },
    parked: { trailer: { ...PARKED, eyeHeight: jaw.height - low }, jaw, jawOpen },
  };
  return createSimulation(p, start, () => null);
}

/** Reverses at lever 0.2 until coupled or blocked. */
function reverse(sim: Simulation): SimSnapshot {
  let s = sim.snapshot();
  for (let i = 0; i < CAP && s.hitch?.coupled === false && s.blocked === null; i++)
    s = sim.step(ctl({ gear: 'R', lever: 0.2 }));
  return s;
}

/** Brakes to a standstill, then takes `steps`, one per sim step. */
function standAndDo(sim: Simulation, ...steps: readonly HitchStep[]): SimSnapshot {
  let s = sim.snapshot();
  for (let i = 0; i < CAP && s.speed !== 0; i++) s = sim.step(ctl({ brake: true }));
  for (const step of steps)
    s = sim.step(
      ctl({ brake: true, ...(step === 'uncouple' ? { uncouple: true } : { task: step }) }),
    );
  return s;
}

const drive = (sim: Simulation, control: ControlVector, steps: number): SimSnapshot => {
  let s = sim.snapshot();
  for (let i = 0; i < steps; i++) s = sim.step(control);
  return s;
};

describe.each(pairs)('$name', ({ p, jaw }) => {
  it('offers the steps in order: open, eye height, back on, check, connect, uncouple', () => {
    const sim = parked(p, jaw, { low: 0.15, jawOpen: false });
    const seen: (HitchStep | null)[] = [sim.snapshot().hitch?.next ?? null];
    const take = (s: SimSnapshot) => seen.push(s.hitch?.next ?? null);
    take(standAndDo(sim, 'open'));
    take(standAndDo(sim, 'height'));
    take(reverse(sim));
    take(standAndDo(sim, 'check'));
    take(standAndDo(sim, 'connect'));
    take(standAndDo(sim, 'uncouple'));
    expect(seen).toEqual(['open', 'height', null, 'check', 'connect', 'uncouple', null]);
  });

  it('takes a step only at a standstill, and only where its state allows it', () => {
    const sim = parked(p, jaw, { jawOpen: false, gap: 3 });
    // before the jaw: the steps after coupling do nothing
    let s = standAndDo(sim, 'check', 'connect');
    expect(s.hitch).toMatchObject({ checked: false, connected: false, next: 'open' });
    s = drive(sim, ctl({ gear: 'R', lever: 0.2 }), 30);
    expect(s.speed).toBeLessThan(0);
    s = sim.step(ctl({ gear: 'R', lever: 0.2, task: 'open' }));
    expect(s.hitch?.jawOpen).toBe(false);
    s = standAndDo(sim, 'open');
    expect(s.hitch?.jawOpen).toBe(true);
  });

  it('opens the jaw it struck closed: the strike clears and the truck backs on to couple', () => {
    const sim = parked(p, jaw, { jawOpen: false });
    let s = reverse(sim);
    expect(s.hitch).toMatchObject({ coupled: false, strike: 'jawClosed' });
    s = standAndDo(sim, 'open');
    expect([s.blocked, s.hitch?.strike]).toEqual([null, null]);
    s = reverse(sim);
    expect(s.hitch).toMatchObject({ coupled: true, strike: null });
    expect(s.contacts).toBe(1);
  });

  it('sets an eye that struck the mouth low to the jaw, which then takes it', () => {
    const sim = parked(p, jaw, { low: 0.15 });
    let s = reverse(sim);
    expect(s.hitch).toMatchObject({ coupled: false, strike: 'eyeLow' });
    s = standAndDo(sim, 'height');
    expect(s.hitch).toMatchObject({ eyeHeight: jaw.height, strike: null, next: null });
    expect(s.blocked).toBeNull();
    // the parked drawbar's contacts are rebuilt for the new height: backing on again couples
    s = reverse(sim);
    expect(s.hitch).toMatchObject({ coupled: true, strike: null });
    expect(s.contacts).toBe(1);
  });

  it('sets the eye no further than its range: one parked lower still strikes', () => {
    const low = jaw.eyeRange + jaw.rise + 0.01;
    const sim = parked(p, jaw, { low });
    let s = standAndDo(sim, 'height');
    expect(s.hitch?.eyeHeight).toBeCloseTo(jaw.height - low + jaw.eyeRange, 12);
    expect(s.hitch?.next).toBeNull();
    s = reverse(sim);
    expect(s.hitch).toMatchObject({ coupled: false, strike: 'eyeLow' });
  });

  it('counts a step skipped when the coupled truck first tows off, not on a pull test or pushing back', () => {
    const sim = parked(p, jaw);
    let s = reverse(sim);
    expect(s.hitch?.coupled).toBe(true);
    const closedAt = s.coupling.x;
    // a pull test short of towing off, twice, with a push back between
    for (let i = 0; i < 2; i++) {
      drive(sim, ctl({ lever: 0.3 }), 200);
      s = standAndDo(sim);
      expect(s.coupling.x - closedAt).toBeGreaterThan(TOW_OFF_DISTANCE - 0.5);
      expect(s.coupling.x - closedAt).toBeLessThan(TOW_OFF_DISTANCE);
      expect(s.hitch).toMatchObject({ faults: { unchecked: 0, unconnected: 0 }, next: 'check' });
      s = drive(sim, ctl({ gear: 'R', lever: 0.2 }), 240);
      expect(s.speed).toBeLessThan(0);
    }
    s = standAndDo(sim, 'check');
    expect(s.hitch).toMatchObject({ checked: true, next: 'connect' });
    s = drive(sim, ctl({ lever: 0.3 }), 600);
    expect(s.hitch).toMatchObject({ faults: { unchecked: 0, unconnected: 1 }, next: 'uncouple' });
    // a late step does not undo the fault
    s = standAndDo(sim, 'connect');
    expect(s.hitch).toMatchObject({ connected: true, faults: { unchecked: 0, unconnected: 1 } });
    s = drive(sim, ctl({ lever: 0.3 }), 600);
    expect(s.hitch?.faults).toEqual({ unchecked: 0, unconnected: 1 });
    // uncoupling takes the lines off; the next coupling starts its checks again
    s = standAndDo(sim, 'uncouple');
    expect(s.hitch).toMatchObject({ coupled: false, checked: false, connected: false });
    s = reverse(sim);
    expect(s.hitch).toMatchObject({ coupled: true, next: 'check' });
    s = drive(sim, ctl({ lever: 0.3 }), 600);
    expect(s.hitch?.faults).toEqual({ unchecked: 1, unconnected: 2 });
  });
});
