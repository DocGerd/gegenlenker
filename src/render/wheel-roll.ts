import type { Pose2 } from '../contracts/sim';

const TAU = 2 * Math.PI;

/**
 * Rotation about the axle (Three z) of a tyre of `radius` that has rolled `distance` metres forward:
 * the top moves toward +x, which is a negative turn about +z. Wrapped to one turn.
 */
export const rollAngle = (distance: number, radius: number): number =>
  -((distance / radius) % TAU) || 0;

/** The road-wheel angle a steered wheel can show: the sim's own limit, either way. */
export const steerYaw = (roadWheelAngle: number, limit: number): number =>
  Math.max(-limit, Math.min(limit, roadWheelAngle));

/**
 * The signed distance a body has rolled along its own heading, summed from successive poses. Without
 * slip every point on the centreline moves at the same speed along it, so the pose origin stands for
 * each axle. A steered hub moves faster, along the wheel's own heading: the step over the cosine of
 * the road-wheel angle. A step that goes backwards (restart, replay seek) starts over.
 */
export type Odometer = {
  advance(step: number, pose: Pose2, roadWheelAngle?: number): void;
  /** Metres rolled by an unsteered axle. */
  readonly distance: number;
  /** Metres rolled by a steered axle. */
  readonly steered: number;
};

export function createOdometer(): Odometer {
  let step = -Infinity;
  let at: Pose2 | null = null;
  let distance = 0;
  let steered = 0;
  return {
    advance(next, pose, roadWheelAngle = 0) {
      if (next < step || at === null) {
        distance = 0;
        steered = 0;
      } else {
        const turn = Math.atan2(
          Math.sin(pose.heading - at.heading),
          Math.cos(pose.heading - at.heading),
        );
        const heading = at.heading + turn / 2;
        const delta = (pose.x - at.x) * Math.cos(heading) + (pose.y - at.y) * Math.sin(heading);
        distance += delta;
        steered += delta / Math.cos(roadWheelAngle);
      }
      step = next;
      at = pose;
    },
    get distance() {
      return distance;
    },
    get steered() {
      return steered;
    },
  };
}
