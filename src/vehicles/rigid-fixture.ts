import type {
  RigidTrailerSpec,
  RigidVehicleParams,
  TruckSpec,
  VehicleParams,
} from '../contracts/vehicle';
import { hasTurntable } from '../contracts/vehicle';
import { kroneAzw18 } from './krone-azw-18';
import { resolveCombination } from './resolve';
import { estimate } from './sources';

/**
 * Rigid-drawbar trailers for tests only: never registered, so no run, menu or asset can name one. They
 * reuse the Krone's id, eye, guard and lamps, and set the dimensions of a single-axle and a
 * central-axle tandem trailer.
 */
export type RigidKind = 'single' | 'tandem';
export const RIGID_KINDS: readonly RigidKind[] = ['single', 'tandem'];

const basis = 'test fixture, not a vehicle';

export function rigidSpec(kind: RigidKind): RigidTrailerSpec {
  const tandem = kind === 'tandem';
  return {
    id: kroneAzw18.id,
    name: `rigid ${kind} fixture`,
    body: kroneAzw18.body,
    joint: 'rigid',
    drawbar: estimate(tandem ? 3400 : 2200, basis),
    eye: kroneAzw18.eye,
    rearAxleCount: estimate(tandem ? 2 : 1, basis),
    ...(tandem ? { rearAxleSpacing: estimate(1310, basis) } : {}),
    frontOverhang: estimate(tandem ? 1800 : 600, basis),
    rearOverhang: estimate(tandem ? 3300 : 2200, basis),
    width: estimate(tandem ? 2400 : 1900, basis),
    track: estimate(tandem ? 2000 : 1600, basis),
    deckHeight: kroneAzw18.deckHeight,
    ...(kroneAzw18.swapBodyHeight === undefined
      ? {}
      : { swapBodyHeight: kroneAzw18.swapBodyHeight }),
    couplingLimit: estimate(80, basis),
    underrunGuard: kroneAzw18.underrunGuard,
    tailLamp: kroneAzw18.tailLamp,
    mudflap: kroneAzw18.mudflap,
  };
}

export function rigidParams(truck: TruckSpec, kind: RigidKind): RigidVehicleParams {
  const p: VehicleParams = resolveCombination(truck, rigidSpec(kind));
  if (hasTurntable(p)) throw new Error('a rigid spec resolves rigid');
  return p;
}
