import type {
  BodyFootprint,
  ContactQuery,
  HitchState,
  JawCatch,
  Obb,
  ParkedTrailer,
  Pose2,
  SimContact,
  SimSnapshot,
  Strike,
  Vec2,
} from '../contracts/sim';
import {
  hasTrailer,
  hasTurntable,
  type RigParams,
  type TruckParams,
  type VehicleParams,
} from '../contracts/vehicle';
import { wrapAngle } from './angle';
import { contactPoint, obbOverlap, SELF_OBSTACLE_ID } from './collision';
import { bodyFootprints } from './geometry';
import { joints, type Joints, type KinematicState } from './kinematics';

/** Rounding slack, m: an eye uncoupled at the pin stands this close to it either side. */
const AT_PIN = 1e-9;

const toward = (from: Vec2, length: number, heading: number): Vec2 => ({
  x: from.x + length * Math.cos(heading),
  y: from.y + length * Math.sin(heading),
});

/** The truck's share of a combination: what drives while its trailer stands parked. */
export const truckOnly = ({
  wheelbase,
  couplingOffset,
  maxRoadWheelAngle,
  steerRate,
  frontTrack,
  truckFront,
  truckRear,
  truckWidth,
}: TruckParams): TruckParams => ({
  wheelbase,
  couplingOffset,
  maxRoadWheelAngle,
  steerRate,
  frontTrack,
  truckFront,
  truckRear,
  truckWidth,
});

/** The point the drawbar heading turns about for a trailer parked as `t`: its turntable centre, rigid its effective axle. */
export const parkedDolly = (p: VehicleParams, t: ParkedTrailer): Vec2 =>
  toward(t.eye, -p.drawbar, t.heading);

export const eyeOf = (p: VehicleParams, dolly: Pose2): Vec2 =>
  toward(dolly, p.drawbar, dolly.heading);

/** The truck from `q`; the trailer stands with its turntable (rigid: effective axle) at `dolly`, at the headings `q.th1` and `q.th2`. */
export function parkedJoints(p: VehicleParams, q: KinematicState, dolly: Vec2): Joints {
  const { truck, coupling } = joints(truckOnly(p), q);
  const trailer = hasTurntable(p) ? toward(dolly, -p.trailerWheelbase, q.th2) : dolly;
  return {
    truck,
    coupling,
    dolly: { ...dolly, heading: q.th1 },
    trailer: { ...trailer, heading: q.th2 },
    trailerRear: toward(trailer, -p.trailerRearOverhang, q.th2),
  };
}

/** The jaw against the eye in the drawbar's frame: `along` toward the truck, `lateral` to the left. */
export function jawOffset(
  jaw: Vec2,
  eye: Vec2,
  heading: number,
): { along: number; lateral: number } {
  const dx = jaw.x - eye.x;
  const dy = jaw.y - eye.y;
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return { along: dx * c + dy * s, lateral: -dx * s + dy * c };
}

/** The eye against the pin in the truck's frame: `depth` behind the pin, `lateral` to the truck's left. */
export function funnelOffset(
  pin: Vec2,
  heading: number,
  eye: Vec2,
): { depth: number; lateral: number } {
  const dx = eye.x - pin.x;
  const dy = eye.y - pin.y;
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return { depth: -(dx * c + dy * s), lateral: -dx * s + dy * c };
}

/**
 * The catch window shared by the coupling and the reach: `lateral` m off the jaw's axis at the mouth,
 * headings within the angle less the near wall's yaw; `farAngle` where the eye is beyond the pin's play
 * away from the turntable's side.
 */
export function linedUp(
  jaw: Pick<JawCatch, 'width' | 'angle' | 'yaw' | 'farAngle' | 'play'>,
  lateral: number,
  truckHeading: number,
  drawbarHeading: number,
): boolean {
  const angle = wrapAngle(truckHeading - drawbarHeading);
  const far = Math.abs(lateral) > jaw.play && lateral * angle < 0;
  const limit = far ? jaw.farAngle : jaw.angle - Math.abs(lateral) * jaw.yaw;
  return Math.abs(lateral) <= jaw.width && Math.abs(angle) <= limit;
}

/** What an eye at `eyeHeight` strikes at the mouth; null where it enters. */
export function mouthStrike(jaw: JawCatch, eyeHeight: number): Strike | null {
  const off = eyeHeight - jaw.height;
  if (off > jaw.rise) return 'eyeHigh';
  return off < -jaw.rise ? 'eyeLow' : null;
}

/**
 * Whether the eye `depth` behind the pin goes on to couple: at a height the mouth takes, the jaw open, and
 * lined up; the angle counts only outside the mouth, as inside the funnel turns the drawbar.
 */
export const takes = (
  jaw: JawCatch,
  { eyeHeight, jawOpen }: Pick<HitchState, 'eyeHeight' | 'jawOpen'>,
  { depth, lateral }: { depth: number; lateral: number },
  truckHeading: number,
  drawbarHeading: number,
): boolean =>
  jawOpen &&
  mouthStrike(jaw, eyeHeight) === null &&
  (depth > jaw.depth
    ? linedUp(jaw, lateral, truckHeading, drawbarHeading)
    : Math.abs(lateral) <= jaw.width);

/**
 * The drawbar heading that keeps the parked eye inside the funnel at the truck's `pin`: `depth` behind the
 * pin the eye stands at most `width · depth / jaw.depth` off the axis, so a wall it would pass yaws the
 * drawbar about its turntable at `dolly` until the eye lies on it, or on the pin where that lies past it.
 * Outside the funnel, `heading` as it is; null where the wall would push the eye back out: it jams.
 */
export function guided(
  p: VehicleParams,
  jaw: JawCatch,
  pin: Pose2,
  dolly: Vec2,
  heading: number,
): number | null {
  const at = (h: number) => funnelOffset(pin, pin.heading, toward(dolly, p.drawbar, h));
  const { depth, lateral } = at(heading);
  const slope = jaw.width / jaw.depth;
  if (depth <= 0 || depth > jaw.depth || Math.abs(lateral) > jaw.width) return heading;
  if (Math.abs(lateral) <= slope * depth) return heading;
  // on the wall (eye − pin)·w = 0, w the wall's normal; eye − pin = dolly − pin + drawbar (cos θ, sin θ)
  const side = Math.sign(lateral);
  const [c, s] = [Math.cos(pin.heading), Math.sin(pin.heading)];
  const w = { x: -side * s + slope * c, y: side * c + slope * s };
  const reach =
    -((dolly.x - pin.x) * w.x + (dolly.y - pin.y) * w.y) / (p.drawbar * Math.hypot(w.x, w.y));
  if (Math.abs(reach) > 1) return null;
  const normal = Math.atan2(w.y, w.x);
  const [a, b] = [wrapAngle(normal + Math.acos(reach)), wrapAngle(normal - Math.acos(reach))];
  const onWall = Math.abs(wrapAngle(a - heading)) <= Math.abs(wrapAngle(b - heading)) ? a : b;
  const there = at(onWall).depth;
  if (there < 0) return Math.atan2(pin.y - dolly.y, pin.x - dolly.x);
  return there <= jaw.depth ? onWall : null;
}

/**
 * The parked drawbar and body as obstacles to the truck standing as `from`; a touch names the trailer's
 * part, against `self`. Its shank enters the funnel, so behind the eye the drawbar is only as wide as
 * the eye up to the A-frame, and the eye is judged against the funnel: it enters the mouth lined up at a
 * height the mouth takes, and the pin only with the jaw open. Uncoupled beyond the frame end's limit, the
 * frame end stands over the drawbar and drives off: the drawbar counts once the truck is clear of it,
 * which it can then never re-enter.
 */
export function parkedContacts(
  p: VehicleParams,
  j: Joints,
  jaw: JawCatch,
  { eyeHeight, jawOpen }: Pick<HitchState, 'eyeHeight' | 'jawOpen'>,
): (from: readonly BodyFootprint[]) => ContactQuery {
  const eye = eyeOf(p, j.dolly);
  const { heading } = j.dolly;
  const middle = toward(eye, -jaw.shank / 2, heading);
  const shank: BodyFootprint = {
    body: 'drawbar',
    obb: {
      cx: middle.x,
      cy: middle.y,
      halfLength: jaw.shank / 2,
      halfWidth: jaw.eyeWidth / 2,
      heading,
    },
  };
  const parts = [
    shank,
    ...bodyFootprints(p, { ...j, coupling: toward(eye, -jaw.shank, heading) }),
  ].filter((b) => b.body !== 'truck');
  const body = parts.filter((b) => b.body !== 'drawbar');
  const drawbar = parts.filter((b) => b.body === 'drawbar');
  const touch = (
    bodies: readonly BodyFootprint[],
    among: readonly BodyFootprint[],
  ): SimContact | null => {
    for (const { body, obb } of bodies) {
      if (body !== 'truck') continue;
      for (const part of among) {
        if (obbOverlap(obb, part.obb)) {
          return {
            body: part.body,
            obstacleId: SELF_OBSTACLE_ID,
            point: contactPoint(obb, part.obb),
          };
        }
      }
    }
    return null;
  };
  /** The eye against the pin of the truck boxed as `obb`. */
  const offset = (obb: Obb): { depth: number; lateral: number } => {
    const back = obb.halfLength + p.couplingOffset - p.truckRear;
    const pin = toward({ x: obb.cx, y: obb.cy }, -back, obb.heading);
    return funnelOffset(pin, obb.heading, eye);
  };
  const hit = (kind?: Strike): SimContact => ({
    body: 'drawbar',
    obstacleId: SELF_OBSTACLE_ID,
    point: eye,
    ...(kind === undefined ? {} : { strike: kind }),
  });
  /** Moving from `was` to `now`, whether the eye meets the funnel where it cannot go on. */
  const funnel = (was: Obb, now: Obb): SimContact | null => {
    const before = offset(was).depth;
    const { depth, lateral } = offset(now);
    if (Math.abs(lateral) > p.truckWidth / 2) return null;
    const lined = linedUp(jaw, lateral, now.heading, j.dolly.heading);
    if (before > jaw.depth && depth <= jaw.depth) {
      if (!lined) return hit();
      const high = mouthStrike(jaw, eyeHeight);
      if (high !== null) return hit(high);
    }
    // and on to the pin: an eye left in the jaw at uncoupling stands at it
    const atPin = before > -AT_PIN && depth < before && depth <= jaw.closedDepth;
    return atPin && Math.abs(lateral) <= jaw.width && !jawOpen ? hit('jawClosed') : null;
  };
  const truckBox = (bodies: readonly BodyFootprint[]): Obb | undefined =>
    bodies.find((b) => b.body === 'truck')?.obb;
  return (from) => {
    const among = touch(from, drawbar) === null ? parts : body;
    const was = truckBox(from);
    return (bodies) => {
      const now = truckBox(bodies);
      const struck = was === undefined || now === undefined ? null : funnel(was, now);
      return touch(bodies, among) ?? struck;
    };
  };
}

/** The bodies as drawn: uncoupled, the parked drawbar runs from its eye, not from the truck's jaw. */
export const drawnFootprints = (
  params: RigParams,
  s: Pick<SimSnapshot, 'truck' | 'coupling' | 'dolly' | 'trailer' | 'hitch'>,
): BodyFootprint[] =>
  bodyFootprints(params, s.hitch?.coupled === false ? { ...s, coupling: s.hitch.eye } : s);

/**
 * What moves now, as a rig of its own: uncoupled, the truck solo, its rear end leading in reverse and
 * both angles 0; coupled, `s` as it is. A view already solo comes back unchanged.
 */
export function drivenView(
  params: RigParams,
  s: SimSnapshot,
): { readonly params: RigParams; readonly s: SimSnapshot } {
  if (s.hitch?.coupled !== false || !hasTrailer(params)) return { params, s };
  const truck = truckOnly(params);
  const { x, y, heading } = s.truck;
  const q = { x, y, th0: heading, th1: heading, th2: heading };
  return { params: truck, s: { ...s, ...joints(truck, q), couplingAngle: 0, turntableAngle: 0 } };
}

/**
 * Uncoupled and reversing where the `jaw` takes the eye, the m the pin still has to travel to it, where
 * the coupling closes; else Infinity.
 */
export function couplingReach(s: SimSnapshot, jaw?: JawCatch): number {
  if (s.hitch?.coupled !== false || jaw === undefined || s.control.gear !== 'R') return Infinity;
  const at = funnelOffset(s.coupling, s.truck.heading, s.hitch.eye);
  const lined = at.depth >= 0 && takes(jaw, s.hitch, at, s.truck.heading, s.dolly.heading);
  return lined ? at.depth : Infinity;
}

/**
 * What drives now: uncoupled, the truck alone, with its parked trailer among the obstacles. Reversing
 * where the `jaw` takes the eye, the path ends at the eye, where the coupling closes: `reach` m on.
 */
export function drivenRig(
  params: RigParams,
  s: SimSnapshot,
  contacts: ContactQuery,
  jaw?: JawCatch,
): { readonly params: RigParams; readonly contacts: ContactQuery; readonly reach: number } {
  if (s.hitch?.coupled !== false || !hasTrailer(params))
    return { params, contacts, reach: Infinity };
  if (jaw === undefined) throw new Error('an uncoupled rig is judged against its jaw');
  const parked = parkedContacts(params, s, jaw, s.hitch)(bodyFootprints(truckOnly(params), s));
  return {
    params: truckOnly(params),
    contacts: (bodies) => {
      const yard = contacts(bodies);
      const hard = yard?.soft === undefined && yard?.dock === undefined ? yard : null;
      return hard ?? parked(bodies) ?? yard;
    },
    reach: couplingReach(s, jaw),
  };
}
