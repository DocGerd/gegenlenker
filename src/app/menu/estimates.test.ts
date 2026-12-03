import { describe, expect, it } from 'vitest';
import type { TrailerSpec, TruckSpec } from '../../contracts/vehicle';
import { trailers, trucks } from '../../vehicles/registry';
import { estimate, SOURCES, sourced } from '../../vehicles/sources';
import {
  estimatedTurning,
  TRAILER_TURNING_PARAMS,
  TRUCK_TURNING_PARAMS,
} from '../../vehicles/turning-estimates';
import { estimateFlags } from './estimates';

const [truck] = trucks;
const turntable = trailers.find((t) => t.joint === 'turntable');
const rigid = trailers.find((t) => t.joint === 'rigid');
if (truck === undefined || turntable === undefined || rigid === undefined)
  throw new Error('fixture vehicles missing');

describe('estimated turning geometry', () => {
  it('lists exactly the watched truck params that are estimates, in watched order', () => {
    const spec: TruckSpec = {
      ...truck,
      wheelbase: estimate(4000, 'test'),
      frontOverhang: sourced(1000, SOURCES.A),
      rearOverhang: estimate(1000, 'test'),
      couplingOffset: sourced(1000, SOURCES.A),
      turningRadius: sourced(8000, SOURCES.A),
      frontTrack: estimate(2000, 'test'),
      // not watched: an estimate here must not be listed
      steering: { ...truck.steering, lockToLockTurns: estimate(5, 'test') },
    };
    expect(estimatedTurning(spec, TRUCK_TURNING_PARAMS)).toEqual([
      'wheelbase',
      'rearOverhang',
      'frontTrack',
    ]);
  });

  it('lists trailer estimates, and skips a param the joint lacks', () => {
    const sure = sourced(1000, SOURCES.A);
    const spec: TrailerSpec = {
      ...turntable,
      drawbar: sure,
      wheelbase: estimate(1000, 'test'),
      frontOverhang: sure,
      rearOverhang: sure,
      couplingLimit: estimate(80, 'test'),
      turntableLimit: sure,
    };
    expect(estimatedTurning(spec, TRAILER_TURNING_PARAMS)).toEqual(['wheelbase', 'couplingLimit']);
    const noWheelbase: TrailerSpec = { ...rigid, drawbar: estimate(2000, 'test') };
    expect(estimatedTurning(noWheelbase, TRAILER_TURNING_PARAMS)).toContain('drawbar');
    expect(estimatedTurning(noWheelbase, TRAILER_TURNING_PARAMS)).not.toContain('turntableLimit');
  });

  it('lists a vehicle only when it has an estimate, and no trailer when solo', () => {
    const flags = estimateFlags(truck.id, null);
    expect(flags.map((f) => f.vehicle)).toEqual(
      estimatedTurning(truck, TRUCK_TURNING_PARAMS).length > 0 ? [truck.name] : [],
    );
    for (const f of estimateFlags(truck.id, turntable.id)) {
      expect([truck.name, turntable.name]).toContain(f.vehicle);
      expect(f.params.length).toBeGreaterThan(0);
    }
  });
});
