import type { JawCatch } from '../contracts/sim';
import { DRAWBAR_WIDTH } from '../sim/constants';
import type {
  RigParams,
  TrailerSpec,
  TruckParams,
  TruckSpec,
  VehicleParams,
} from '../contracts/vehicle';

const m = (mm: number): number => mm / 1000;
const rad = (deg: number): number => (deg * Math.PI) / 180;

/** Treats the turning radius as the path of the outer front wheel centre. */
export function maxRoadWheelAngle(truck: TruckSpec): number {
  const R = m(truck.turningRadius.value);
  const L = m(truck.wheelbase.value);
  const Tf = m(truck.frontTrack.value);
  const Rr = Math.sqrt(R * R - L * L) - Tf / 2;
  return Math.atan(L / Rr);
}

export function resolveTruck(truck: TruckSpec): TruckParams {
  return {
    wheelbase: m(truck.wheelbase.value),
    couplingOffset: m(truck.couplingOffset.value),
    maxRoadWheelAngle: maxRoadWheelAngle(truck),
    steerRate: (2 * truck.steering.maxRate.value) / truck.steering.lockToLockTurns.value,
    frontTrack: m(truck.frontTrack.value),
    truckFront: m(truck.wheelbase.value + truck.frontOverhang.value),
    truckRear: m(truck.rearOverhang.value),
    truckWidth: m(truck.width.value),
  };
}

export function resolveCombination(truck: TruckSpec, trailer: TrailerSpec): VehicleParams {
  return {
    ...resolveTruck(truck),
    drawbar: m(trailer.drawbar.value),
    trailerWheelbase: m(trailer.wheelbase.value),
    trailerFrontOverhang: m(trailer.frontOverhang.value),
    trailerRearOverhang: m(trailer.rearOverhang.value),
    trailerWidth: m(trailer.width.value),
    couplingLimit: rad(trailer.couplingLimit.value),
    turntableLimit: rad(trailer.turntableLimit.value),
  };
}

/** Null trailer: the truck solo. */
export const resolveRig = (truck: TruckSpec, trailer: TrailerSpec | null): RigParams =>
  trailer === null ? resolveTruck(truck) : resolveCombination(truck, trailer);

/**
 * The coupling angle at which the drawbar's box, from `shank` behind the eye at the pin, meets the frame
 * end `overhang` ahead of the pin: its near corner swings forward as `half` sin φ − `shank` cos φ.
 */
export const frameEndLimit = (overhang: number, shank: number, half = DRAWBAR_WIDTH / 2): number =>
  Math.asin(Math.min(1, overhang / Math.hypot(half, shank))) + Math.atan2(shank, half);

/**
 * Outside `TruckParams`, which every run's fingerprint hashes: only runs that couple hash it. The catch
 * angle keeps two limits, the cap and the frame end's, each less the yaw the funnel adds guiding the eye
 * onto the axis. An eye entering off the axis away from the turntable's side also keeps the wall's limit,
 * beyond which that far wall swings the eye out of the funnel instead of in, less the wall's friction
 * angle `atan(μ)`: inside it the wall's push no longer slides the eye along it, and near the limit the wall
 * swings the drawbar many times faster than the truck closes. The near wall swings it in at any angle.
 */
export function resolveCoupling(truck: TruckSpec, trailer: TrailerSpec): JawCatch {
  const { coupling } = truck;
  const { eye } = trailer;
  const width = m(coupling.mouthWidth.value - eye.width.value) / 2;
  const depth = m(coupling.mouthToPin.value);
  const shank = m(eye.shank.value);
  const overhang = m(truck.couplingOffset.value - truck.rearOverhang.value);
  const cap = rad(coupling.catchAngle.value);
  const yaw = width / (m(trailer.drawbar.value) * Math.cos(cap));
  const angle = Math.min(cap - yaw, frameEndLimit(overhang, shank) - yaw);
  const wall = Math.atan2(depth, width);
  return {
    width,
    angle,
    farAngle: Math.min(angle, wall - Math.atan(coupling.friction.value)),
    depth,
    closedDepth: m(coupling.closedStrike.value),
    height: m(coupling.height.value),
    rise: m(coupling.mouthHeight.value - eye.thickness.value) / 2,
    shank,
    eyeWidth: m(eye.width.value),
    eyeRange: m(eye.heightRange.value),
  };
}
