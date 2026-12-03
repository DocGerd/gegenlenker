import type { TrailerSpec, TruckSpec } from '../contracts/vehicle';
import { estimatedParams } from './estimates';

/** The turning geometry a trainee relies on: wheelbase, overhangs, coupling reach, steering, joint limits. */
export const TRUCK_TURNING_PARAMS = [
  'wheelbase',
  'frontOverhang',
  'rearOverhang',
  'couplingOffset',
  'turningRadius',
  'frontTrack',
] as const;
export const TRAILER_TURNING_PARAMS = [
  'drawbar',
  'wheelbase',
  'frontOverhang',
  'rearOverhang',
  'couplingLimit',
  'turntableLimit',
] as const;

export type TruckTurningParam = (typeof TRUCK_TURNING_PARAMS)[number];
export type TrailerTurningParam = (typeof TRAILER_TURNING_PARAMS)[number];

/** Which of `watched` are estimates on `spec`, in `watched` order; a param the spec lacks is not listed. */
export function estimatedTurning<K extends string>(
  spec: TruckSpec | TrailerSpec,
  watched: readonly K[],
): K[] {
  const estimated = new Set([...estimatedParams(spec)].map(([path]) => path.join('.')));
  return watched.filter((key) => estimated.has(key));
}
