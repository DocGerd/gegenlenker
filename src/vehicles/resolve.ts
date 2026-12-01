import type { JawCatch } from '../contracts/sim';
import { DRAWBAR_WIDTH } from '../sim/constants';
import type {
  RigParams,
  TrailerHousing,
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

/** A light-mast housing between its wheels: only the mudguards over the axle group reach the overall width. */
export function resolveHousing(trailer: TrailerSpec): { trailerHousing?: TrailerHousing } {
  const { housingWidth, mudguardLength, rearAxleSpacing } = trailer;
  if (housingWidth === undefined || mudguardLength === undefined) return {};
  const group = mudguardLength.value + (rearAxleSpacing?.value ?? 0);
  return { trailerHousing: { width: m(housingWidth.value), guardLength: m(group) } };
}

export function resolveCombination(truck: TruckSpec, trailer: TrailerSpec): VehicleParams {
  const base = resolveTruck(truck);
  if (trailer.joint === 'rigid') {
    return {
      ...base,
      drawbar: m(trailer.drawbar.value),
      trailerFrontOverhang: m(trailer.frontOverhang.value),
      trailerRearOverhang: m(trailer.rearOverhang.value),
      trailerWidth: m(trailer.width.value),
      couplingLimit: rad(trailer.couplingLimit.value),
      ...resolveHousing(trailer),
    };
  }
  return {
    ...base,
    drawbar: m(trailer.drawbar.value),
    trailerWheelbase: m(trailer.wheelbase.value),
    trailerFrontOverhang: m(trailer.frontOverhang.value),
    trailerRearOverhang: m(trailer.rearOverhang.value),
    trailerWidth: m(trailer.width.value),
    couplingLimit: rad(trailer.couplingLimit.value),
    turntableLimit: rad(trailer.turntableLimit.value),
    ...resolveHousing(trailer),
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
 * Outside `TruckParams`, which every run's fingerprint hashes: only runs that couple hash it. Coupled,
 * the angle keeps the cap and the frame end's limit; an eye entering centred or toward the turntable's
 * side enters inside it by the yaw the near wall adds guiding it onto the axis, about its lateral offset
 * over `L cos angle`. Beyond the pin's play away from that side, the far wall takes yaw off instead, but
 * keeps its own limit, beyond which it swings the eye out of the funnel instead of in, less the wall's
 * friction angle `atan(μ)`: inside it the wall's push no longer slides the eye along it, and near the
 * limit the wall swings the drawbar many times faster than the truck closes. Closed, the jaw's pin stops
 * the eye's ring: its outer radius plus the bore's, which the pin all but fills.
 */
export function resolveCoupling(truck: TruckSpec, trailer: TrailerSpec): JawCatch {
  const { coupling } = truck;
  const { eye } = trailer;
  const width = m(coupling.mouthWidth.value - eye.width.value) / 2;
  const depth = m(coupling.mouthToPin.value);
  const shank = m(eye.shank.value);
  const overhang = m(truck.couplingOffset.value - truck.rearOverhang.value);
  const angle = Math.min(rad(coupling.catchAngle.value), frameEndLimit(overhang, shank));
  const wall = Math.atan2(depth, width);
  return {
    width,
    angle,
    yaw: 1 / (m(trailer.drawbar.value) * Math.cos(angle)),
    farAngle: Math.min(angle, wall - Math.atan(coupling.friction.value)),
    play: m(coupling.pinPlay.value),
    depth,
    closedDepth: m(eye.width.value / 2 + eye.bore.value / 2),
    height: m(coupling.height.value),
    rise: m(coupling.mouthHeight.value - eye.thickness.value) / 2,
    shank,
    eyeWidth: m(eye.width.value),
    eyeRange: m(eye.heightRange.value),
  };
}
