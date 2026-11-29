import { HOLD_STEPS, type SignId } from '../contracts/einweiser';
import type { Pose2, SimSnapshot, Vec2 } from '../contracts/sim';
import { hasTrailer, type RigParams } from '../contracts/vehicle';
import { DT } from '../sim/constants';
import { bodyFootprints } from '../sim/geometry';
import { truckOnly } from '../sim/hitch';
import { MOVEMENT_SIGNS, REACTION_TIME } from './signs';
import { overlaps, WALKER_RADIUS } from './walk';

type Bodies = Pick<SimSnapshot, 'truck' | 'coupling' | 'dolly' | 'trailer' | 'hitch'>;

/** The bodies that move: uncoupled, the truck alone. */
const moving = (params: RigParams, s: Bodies) =>
  bodyFootprints(s.hitch?.coupled === false && hasTrailer(params) ? truckOnly(params) : params, s);

/** The gap from his circle to the nearest moving body; negative when they overlap. */
export function clearance(params: RigParams, s: Bodies, at: Vec2): number {
  return Math.min(
    ...moving(params, s).map(({ obb }) => {
      const [c, n] = [Math.cos(obb.heading), Math.sin(obb.heading)];
      const [dx, dy] = [at.x - obb.cx, at.y - obb.cy];
      const lx = Math.abs(c * dx + n * dy) - obb.halfLength;
      const ly = Math.abs(-n * dx + c * dy) - obb.halfWidth;
      const outside = Math.hypot(Math.max(lx, 0), Math.max(ly, 0));
      return (outside > 0 ? outside : Math.max(lx, ly)) - WALKER_RADIUS;
    }),
  );
}

/** Run over: his circle, grown by how far his held pose moved since the last sample, overlaps a moving body. */
export const runOver = (params: RigParams, s: Bodies, at: Vec2, displacement: number): boolean =>
  moving(params, s).some(({ obb }) => overlaps(obb, at, WALKER_RADIUS + displacement));

/** A sign that starts while the driver does not see him. */
export const signOutOfSight = (
  previous: SignId | null,
  sign: SignId | null,
  inSight: boolean,
): boolean => sign !== null && sign !== previous && !inSight;

/** An obstacle contact under a movement sign, with the contact warning up for longer than `REACTION_TIME`. */
export const lateHalt = (contact: boolean, sign: SignId | null, warnedFor: number): boolean =>
  contact && sign !== null && MOVEMENT_SIGNS.has(sign) && warnedFor > REACTION_TIME;

/** Walking against his facing faster than this (m/s, estimate) is the debrief's walking-backwards note. */
export const WALK_BACK_SPEED = 0.3;

/** Between two held samples one hold interval apart, he walked backwards: against his later facing. */
export function walkedBackwards(from: Vec2, to: Pose2): boolean {
  const along = (to.x - from.x) * Math.cos(to.heading) + (to.y - from.y) * Math.sin(to.heading);
  return -along / (HOLD_STEPS * DT) > WALK_BACK_SPEED;
}
