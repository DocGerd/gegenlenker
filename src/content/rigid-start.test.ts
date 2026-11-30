import { describe, expect, it } from 'vitest';
import type { ContactQuery } from '../contracts/sim';
import { createSimulation } from '../sim/simulation';
import { kroneAzw18 } from '../vehicles/krone-azw-18';
import { trucks } from '../vehicles/registry';
import { resolveCoupling } from '../vehicles/resolve';
import { RIGID_KINDS, rigidParams, rigidSpec } from '../vehicles/rigid-fixture';
import { couplingOffcentre } from './exercises/coupling-offcentre';
import { straightReverse } from './exercises/straight-reverse';
import { parkedAs, startBend } from './run';

const noContacts: ContactQuery = () => null;
const bend = straightReverse.startArticulation;
const parked = couplingOffcentre.parkedTrailer;
if (bend === undefined || parked === undefined) throw new Error('exercise data expected');

describe('exercise starts for a rigid trailer', () => {
  it('leaves a turntable trailer with the exercise as it is', () => {
    expect(startBend(kroneAzw18, bend)).toBe(bend);
    expect(parkedAs(kroneAzw18, parked)).toBe(parked);
  });

  it('bends it at the coupling by the sum, so the body keeps its angle to the truck', () => {
    const mapped = startBend(rigidSpec('single'), bend);
    expect(mapped).toEqual({ coupling: bend.coupling + bend.turntable, turntable: 0 });
    expect(bend.turntable).not.toBe(0);
  });

  it('parks it in line with its drawbar, at the drawbar heading the exercise swings it to', () => {
    const mapped = parkedAs(rigidSpec('tandem'), parked);
    expect(mapped).toEqual({ ...parked, turntable: 0 });
    expect(parked.turntable).not.toBe(0);
  });

  describe.each(trucks.flatMap((truck) => RIGID_KINDS.map((kind) => ({ truck, kind }))))(
    '$truck.id + $kind',
    ({ truck, kind }) => {
      const p = rigidParams(truck, kind);
      const truckPose = { x: 0, y: 0, heading: 0 };

      it('starts the straight reverse with the bend at the coupling', () => {
        const { coupling, turntable } = startBend(rigidSpec(kind), bend);
        const sim = createSimulation(
          p,
          { truck: truckPose, couplingAngle: coupling, turntableAngle: turntable },
          noContacts,
        );
        const s = sim.snapshot();
        expect(s.couplingAngle).toBeCloseTo(bend.coupling + bend.turntable, 12);
        expect(s.turntableAngle).toBe(0);
        const raw = {
          truck: truckPose,
          couplingAngle: bend.coupling,
          turntableAngle: bend.turntable,
        };
        expect(() => createSimulation(p, raw, noContacts)).toThrow(/in line|no turntable/);
      });

      it('parks the offcentre coupling with the body in line', () => {
        const jaw = resolveCoupling(truck, rigidSpec(kind));
        const start = {
          truck: truckPose,
          parked: { trailer: parkedAs(rigidSpec(kind), parked), jaw },
        };
        const s = createSimulation(p, start, noContacts).snapshot();
        expect(s.dolly.heading).toBeCloseTo(parked.heading, 12);
        expect(s.trailer.heading).toBe(s.dolly.heading);
        const raw = { truck: truckPose, parked: { trailer: parked, jaw } };
        expect(() => createSimulation(p, raw, noContacts)).toThrow(/in line|no turntable/);
      });
    },
  );
});
