import type {
  RigidTrailerAnchors,
  RigidTrailerSpec,
  TrailerAnchors,
  TrailerSpec,
  TurntableTrailerAnchors,
  TurntableTrailerSpec,
  TruckAnchors,
  TruckSpec,
  Vec3,
} from '../contracts/vehicle';
import { trucks } from './registry';

const m = (mm: number): number => mm / 1000;

/** The jaw height every truck shares: where a trailer drawn without its truck holds the drawbar eye. */
export function sharedJawHeight(): number {
  const [first, ...rest] = trucks.map((t) => t.coupling.height.value);
  if (first === undefined || rest.some((h) => h !== first))
    throw new Error('the trucks share one jaw height');
  return m(first);
}

export function truckAnchors(spec: TruckSpec): TruckAnchors {
  const L = m(spec.wheelbase.value);
  const F = L + m(spec.frontOverhang.value);
  const mirrorX = F - m(spec.mirror.behindBumper.value);
  const mirrorY = m(spec.mirror.lateral.value + spec.mirror.glassOutboard.value);
  const mirrorZ = m(spec.mirror.height.value);
  const wideZ = mirrorZ - m(spec.mirror.wideBelow.value);
  return {
    rearAxle: { x: 0, y: 0, z: 0 },
    frontAxle: { x: L, y: 0, z: 0 },
    coupling: { x: -m(spec.couplingOffset.value), y: 0, z: m(spec.coupling.height.value) },
    frontX: F,
    rearX: -m(spec.rearOverhang.value),
    eye: {
      x: F - m(spec.eye.behindBumper.value),
      y: m(spec.eye.leftOfCentre.value),
      z: m(spec.eye.height.value),
    },
    mirrorLeft: { x: mirrorX, y: mirrorY, z: mirrorZ },
    mirrorRight: { x: mirrorX, y: -mirrorY, z: mirrorZ },
    wideLeft: { x: mirrorX, y: mirrorY, z: wideZ },
    wideRight: { x: mirrorX, y: -mirrorY, z: wideZ },
  };
}

/** Where the drawbar frame's origin stands in the body frame: the turntable, or for a rigid trailer the axle. */
export const hingeX = (a: TrailerAnchors): number => (a.joint === 'turntable' ? a.turntable.x : 0);

function rearAxlesOf(spec: TrailerSpec): Vec3[] {
  if (spec.rearAxleCount.value === 1) return [{ x: 0, y: 0, z: 0 }];
  if (spec.rearAxleCount.value === 2 && spec.rearAxleSpacing !== undefined) {
    const half = m(spec.rearAxleSpacing.value) / 2;
    return [
      { x: half, y: 0, z: 0 },
      { x: -half, y: 0, z: 0 },
    ];
  }
  throw new Error(`Unsupported rear axle configuration for trailer ${spec.id}`);
}

/**
 * `eyeHeight`: the drawbar eye above the road, as the hitch holds it. Rigid, it is the eye's height
 * with the trailer level, in the body frame (the drawbar is part of the body).
 */
export function trailerAnchors(
  spec: TurntableTrailerSpec,
  eyeHeight?: number,
): TurntableTrailerAnchors;
export function trailerAnchors(spec: RigidTrailerSpec, eyeHeight?: number): RigidTrailerAnchors;
export function trailerAnchors(spec: TrailerSpec, eyeHeight?: number): TrailerAnchors;
export function trailerAnchors(spec: TrailerSpec, eyeHeight = sharedJawHeight()): TrailerAnchors {
  const rearAxles = rearAxlesOf(spec);
  const eye = { x: m(spec.drawbar.value), y: 0, z: eyeHeight };
  const rearX = -m(spec.rearOverhang.value);
  if (spec.joint === 'rigid') {
    return { joint: 'rigid', eye, rearAxles, frontX: m(spec.frontOverhang.value), rearX };
  }
  const wheelbase = m(spec.wheelbase.value);
  return {
    joint: 'turntable',
    eye,
    frontAxle: { x: 0, y: 0, z: 0 },
    turntable: { x: wheelbase, y: 0, z: 0 },
    rearAxles,
    frontX: wheelbase + m(spec.frontOverhang.value),
    rearX,
  };
}
