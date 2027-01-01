import type {
  BodyFootprint,
  ContactQuery,
  HitchStep,
  Obb,
  Pose2,
  SimContact,
  SimSnapshot,
  StartState,
  SwapFaults,
  SwapParams,
  SwapState,
  SwapStrike,
  SwapTask,
  Vec2,
} from '../contracts/sim';
import {
  hasTurntable,
  type RigParams,
  type TurntableVehicleParams,
  type VehicleParams,
} from '../contracts/vehicle';
import { wrapAngle } from './angle';
import { TOW_OFF_DISTANCE } from './checklist';
import { contactPoint, obbOverlap } from './collision';
import { bodyFootprints } from './geometry';
import type { Joints } from './kinematics';

/** From the front end of the body it set down (m), where the trailer's rear stands clear of it: the sim's last step and the score wait for it. Estimate. */
export const CLEAR_DISTANCE = 1;
/** Lowered this far (m) from the body without having set it down, the trailer has left it: further than lining up for another try goes. Estimate. */
export const LEAVE_DISTANCE = 20;
/** The trailer is against the front stop this near it (m): a little over the step at full speed that a hard stop takes back. */
const AT_STOP = 0.03;
const SWAP_BODY_ID = 'swap-body';

export const NO_SWAP_FAULTS: SwapFaults = { unlocked: 0, legsDown: 0, notLevel: 0 };

/** What a run with a swap body keeps from step to step. */
export type SwapRun = Pick<SwapState, 'under' | 'height' | 'locked' | 'legsDown' | 'faults'> & {
  /** Where the body stands on its legs (its rear-end centre); null while the trailer carries it. */
  readonly standing: Pose2 | null;
  /** From the first step of setting down until the trailer is level or has raised the body again: both ways pass through the same states. */
  readonly settingDown: boolean;
  /** How far the rig has moved since it was raised, m, negative reversing. */
  readonly pulled: number;
  /**
   * Carried: it has moved `TOW_OFF_DISTANCE` since it was raised, so its faults are counted. Standing: it has left
   * the stop since it set the body down, or was stopped trying to, so at the stop it may raise the body again.
   */
  readonly drivenOff: boolean;
};

const along = (from: Vec2, length: number, heading: number): Vec2 => ({
  x: from.x + length * Math.cos(heading),
  y: from.y + length * Math.sin(heading),
});

const fromTurntable = (p: TurntableVehicleParams): number =>
  p.trailerWheelbase + p.trailerRearOverhang;

/** `at` against the standing body: `depth` behind its front end, `lateral` to its left. */
export function bodyOffset(
  swap: SwapParams,
  body: Pose2,
  at: Vec2,
): { depth: number; lateral: number } {
  const dx = at.x - body.x;
  const dy = at.y - body.y;
  const c = Math.cos(body.heading);
  const s = Math.sin(body.heading);
  return { depth: swap.length - (dx * c + dy * s), lateral: -dx * s + dy * c };
}

/** How far off the axis the trailer's rear may stand `depth` m in. */
export const tunnelRoom = (swap: SwapParams, depth: number): number =>
  swap.capture - (swap.capture - swap.play) * Math.min(1, Math.max(0, depth / swap.funnel));

/** The boxes of the body standing with its rear-end centre at `body`, and of its legs. */
export function standingBody(swap: SwapParams, body: Pose2): { box: Obb; legs: readonly Obb[] } {
  const { heading } = body;
  const at = (ahead: number, left: number, length: number, width: number): Obb => {
    const { x, y } = along(along(body, ahead, heading), left, heading + Math.PI / 2);
    return { cx: x, cy: y, halfLength: length / 2, halfWidth: width / 2, heading };
  };
  const beside = (swap.legGap + swap.legSize) / 2;
  return {
    box: at(swap.length / 2, 0, swap.length, swap.width),
    legs: [swap.length - swap.legInset, swap.legInset].flatMap((ahead) =>
      [beside, -beside].map((left) => at(ahead, left, swap.legSize, swap.legSize)),
    ),
  };
}

/** The bare carrier of a trailer with its rear at `end`. */
function carrierBox(p: TurntableVehicleParams, swap: SwapParams, end: Vec2, heading: number): Obb {
  const halfLength = (p.trailerFrontOverhang + fromTurntable(p)) / 2;
  const { x, y } = along(end, halfLength, heading);
  return { cx: x, cy: y, halfLength, halfWidth: swap.carrierWidth / 2, heading };
}

/** `heading`, or where the rear would pass a wall of the tunnel, the one that puts it on that wall. */
function inTunnel(
  p: TurntableVehicleParams,
  swap: SwapParams,
  body: Pose2,
  dolly: Vec2,
  heading: number,
): number {
  const reach = fromTurntable(p);
  const turntable = bodyOffset(swap, body, dolly);
  const angle = wrapAngle(heading - body.heading);
  const depthAt = (a: number): number => turntable.depth + reach * Math.cos(a);
  const depth = depthAt(angle);
  const lateral = turntable.lateral - reach * Math.sin(angle);
  if (depth <= 0 || Math.abs(lateral) <= tunnelRoom(swap, depth)) return heading;
  const side = Math.sign(lateral);
  const onPlay = Math.asin(
    Math.min(1, Math.max(-1, (turntable.lateral - side * swap.play) / reach)),
  );
  if (depth >= swap.funnel) return wrapAngle(body.heading + onPlay);
  // on the narrowing wall: side · lateral(a) + slope · depth(a) = capture
  const slope = (swap.capture - swap.play) / swap.funnel;
  const normal = Math.atan2(-side, slope);
  const off = swap.capture - side * turntable.lateral - slope * turntable.depth;
  const spread = Math.acos(Math.min(1, Math.max(-1, off / (reach * Math.hypot(1, slope)))));
  const [a, b] = [wrapAngle(normal + spread), wrapAngle(normal - spread)];
  const onWall = Math.abs(a - angle) <= Math.abs(b - angle) ? a : b;
  return wrapAngle(body.heading + (depthAt(onWall) <= swap.funnel ? onWall : onPlay));
}

/**
 * The trailer heading that keeps its rear in the guide tunnel, its turntable standing at `dolly`: a wall the
 * rear would pass yaws the trailer about the turntable until the rear lies on it. A leg the trailer would meet
 * moves the rear to the other wall, within the play: whether the trailer fits then depends on where its
 * turntable stands alone, so a rig stopped by a leg can go back the way it came.
 */
export function guidedUnder(
  p: TurntableVehicleParams,
  swap: SwapParams,
  body: Pose2,
  dolly: Vec2,
  heading: number,
): number {
  const held = inTunnel(p, swap, body, dolly, heading);
  const reach = fromTurntable(p);
  const rear = (h: number): Vec2 => along(dolly, -reach, h);
  if (bodyOffset(swap, body, rear(held)).depth < swap.funnel) return held;
  const { legs } = standingBody(swap, body);
  const fits = (h: number): boolean =>
    !legs.some((leg) => obbOverlap(carrierBox(p, swap, rear(h), h), leg));
  if (fits(held)) return held;
  const { lateral } = bodyOffset(swap, body, dolly);
  return (
    [swap.play, -swap.play]
      .map((wall) => (lateral - wall) / reach)
      .filter((sine) => Math.abs(sine) <= 1)
      .map((sine) => wrapAngle(body.heading + Math.asin(sine)))
      .find(fits) ?? held
  );
}

const trailerPose = (j: Pick<Joints, 'trailer' | 'trailerRear'>): Pose2 => ({
  ...j.trailerRear,
  heading: j.trailer.heading,
});

export function startSwap({ body }: NonNullable<StartState['swap']>): SwapRun {
  const carried = body === null;
  return {
    standing: body,
    under: false,
    height: 'ride',
    locked: carried,
    legsDown: !carried,
    faults: NO_SWAP_FAULTS,
    settingDown: false,
    pulled: 0,
    drivenOff: true,
  };
}

/** What the trailer's rear standing at `rear` comes to: against the stop, and how far from the body's front end. */
function place(
  swap: SwapParams,
  { standing, under }: SwapRun,
  rear: Vec2,
): { seated: boolean; clear: number } {
  if (standing === null) return { seated: false, clear: 0 };
  const { depth, lateral } = bodyOffset(swap, standing, rear);
  return under
    ? { seated: depth >= swap.length - AT_STOP, clear: 0 }
    : { seated: false, clear: Math.hypot(depth, lateral) };
}

/**
 * The step the order of work waits for; null where the next thing to do is to drive. A rig that stands bent
 * under the body it set down meets a leg pulling out, so back at the stop it may raise the body again.
 */
function nextSwapStep(
  run: SwapRun,
  { seated, clear }: { seated: boolean; clear: number },
): SwapTask | null {
  if (run.standing !== null) {
    if (run.height !== 'low') return 'lower';
    if (seated) return run.drivenOff ? 'raise' : null;
    return clear >= (run.settingDown ? CLEAR_DISTANCE : LEAVE_DISTANCE) ? 'level' : null;
  }
  if (run.height !== 'high') return 'raise';
  if (run.settingDown) {
    // raised too early, before the bay: levelled again, it may drive on
    if (!run.legsDown) return run.pulled === 0 ? 'legsDown' : 'level';
    return run.locked ? 'unlock' : 'lower';
  }
  if (!run.locked) return 'lock';
  return run.legsDown ? 'legsUp' : 'level';
}

/** The body is carried with every step of the pick-up done: what the trailer sets off with. */
export const pickedUp = (s: SwapState | undefined): boolean =>
  s !== undefined && s.carried && s.locked && !s.legsDown && s.height === 'ride';

/**
 * The step the trainee is offered, and U takes: the one the coupling or the body waits for. In a run that ends
 * with the body carried (`pickUpOnly`) none follows the pick-up, where `next` already starts a set-down.
 */
export const offeredStep = (
  { hitch, swap }: Pick<SimSnapshot, 'hitch' | 'swap'>,
  pickUpOnly = false,
): HitchStep | SwapTask | null =>
  pickUpOnly && pickedUp(swap) ? null : (swap?.next ?? hitch?.next ?? null);

/** `run` with `task` done where the order of work waits for it. Picked up, the body sits on the trailer as that stands. */
export function takeSwapStep(swap: SwapParams, run: SwapRun, task: SwapTask, j: Joints): SwapRun {
  if (nextSwapStep(run, place(swap, run, j.trailerRear)) !== task) return run;
  const carried = run.standing === null;
  switch (task) {
    case 'lower':
      return carried
        ? { ...run, standing: trailerPose(j), under: true, height: 'low', drivenOff: false }
        : { ...run, height: 'low' };
    case 'raise':
      return {
        ...run,
        standing: null,
        under: false,
        height: 'high',
        settingDown: carried,
        pulled: 0,
        drivenOff: false,
      };
    case 'lock':
    case 'unlock':
      return { ...run, locked: task === 'lock' };
    case 'legsUp':
    case 'legsDown':
      return { ...run, legsDown: task === 'legsDown' };
    case 'level':
      return { ...run, height: 'ride', settingDown: false };
  }
}

/** The rig moved `travel` m (negative reversing) to `j`: driving off with the body counts each step not done. */
export function swapMoved(
  p: VehicleParams,
  swap: SwapParams,
  run: SwapRun,
  j: Joints,
  travel: number,
): SwapRun {
  if (run.standing !== null) {
    const { box } = standingBody(swap, run.standing);
    const under = bodyFootprints(p, j).some((b) => b.body === 'trailer' && obbOverlap(b.obb, box));
    const drivenOff = run.drivenOff || !place(swap, { ...run, under }, j.trailerRear).seated;
    return { ...run, under, drivenOff };
  }
  if (run.drivenOff) return run;
  const pulled = run.pulled + travel;
  if (Math.abs(pulled) < TOW_OFF_DISTANCE) return { ...run, pulled };
  const { unlocked, legsDown, notLevel } = run.faults;
  return {
    ...run,
    pulled,
    drivenOff: true,
    faults: {
      unlocked: unlocked + (run.locked ? 0 : 1),
      legsDown: legsDown + (run.legsDown ? 1 : 0),
      notLevel: notLevel + (run.height === 'ride' ? 0 : 1),
    },
  };
}

/** The rig was stopped: under the body it has just set down, that is a try to drive off. */
export const swapStopped = (run: SwapRun): SwapRun =>
  run.standing === null || run.drivenOff ? run : { ...run, drivenOff: true };

export function swapState(
  swap: SwapParams,
  run: SwapRun,
  j: Joints,
  strike: SwapStrike | null,
): SwapState {
  const at = place(swap, run, j.trailerRear);
  const { standing, under, height, locked, legsDown, faults } = run;
  return {
    body: standing ?? trailerPose(j),
    carried: standing === null,
    under,
    seated: at.seated,
    height,
    locked,
    legsDown,
    clear: at.clear,
    strike,
    next: nextSwapStep(run, at),
    faults,
  };
}

/** Whether the trailer's rear crosses the line of the body's front end inside the capture window, at the heading it has `at` now. */
const linedUpUnder = (
  swap: SwapParams,
  at: { depth: number; lateral: number },
  angle: number,
): boolean =>
  Math.abs(angle) <= swap.captureAngle &&
  Math.abs(at.lateral + at.depth * Math.tan(angle)) <= swap.capture;

/**
 * `contacts` with the body standing at `standing` among the obstacles. Lowered and lined up, the trailer goes
 * in under it from the front: there the guide tunnel holds its rear, the legs are in the way of the bare
 * carrier, and the stop at the far end is a dock.
 */
export function standingContacts(
  p: VehicleParams,
  swap: SwapParams,
  standing: Pose2,
  { under, height }: Pick<SwapState, 'under' | 'height'>,
  contacts: ContactQuery,
): ContactQuery {
  if (!hasTurntable(p)) throw new Error('a swap body needs a turntable trailer');
  const lever = fromTurntable(p);
  const { box, legs } = standingBody(swap, standing);
  const meets = (
    { body, obb }: BodyFootprint,
    among: readonly Obb[],
    swapStrike?: SwapStrike,
  ): SimContact | null => {
    const other = among.find((o) => obbOverlap(obb, o));
    if (other === undefined) return null;
    const contact = { body, obstacleId: SWAP_BODY_ID, point: contactPoint(obb, other) };
    return swapStrike === undefined ? contact : { ...contact, swapStrike };
  };
  const meetsTrailer = (b: BodyFootprint): SimContact | null => {
    const { cx, cy, halfLength, heading } = b.obb;
    const rear = along({ x: cx, y: cy }, -halfLength, heading);
    const at = bodyOffset(swap, standing, rear);
    const angle = wrapAngle(heading - standing.heading);
    // in from the front end at most to the stop: a trailer met from behind stands further back
    const enters =
      height === 'low' && at.depth < swap.length + swap.funnel && linedUpUnder(swap, at, angle);
    if (!under && !enters) {
      const rearFirst = at.depth <= swap.funnel && Math.cos(angle) > 0;
      const strike = height === 'low' ? 'offCentre' : 'notLowered';
      return meets(b, [box], rearFirst ? strike : undefined) ?? meets(b, legs, 'leg');
    }
    const dolly = along(rear, lever, heading);
    const guided = guidedUnder(p, swap, standing, dolly, heading);
    const end = along(dolly, -lever, guided);
    const leg = meets({ body: b.body, obb: carrierBox(p, swap, end, guided) }, legs, 'leg');
    if (leg !== null || bodyOffset(swap, standing, end).depth <= swap.length) return leg;
    return {
      body: b.body,
      obstacleId: SWAP_BODY_ID,
      point: end,
      swapStrike: 'hardStop',
      dock: true,
    };
  };
  const touch = (b: BodyFootprint): SimContact | null => {
    if (b.body === 'trailer') return meetsTrailer(b);
    return (b.body === 'truck' ? meets(b, [box]) : null) ?? meets(b, legs, 'leg');
  };
  return (bodies) => {
    const yard = contacts(bodies);
    if (yard !== null && yard.soft === undefined && yard.dock === undefined) return yard;
    for (const b of bodies) {
      const hit = touch(b);
      if (hit !== null) return hit;
    }
    return yard;
  };
}

/**
 * What drives in a run with a swap body: while the body stands, it is among the obstacles. Reversing lined up
 * with it, the path ends at its front end, `reach` m on; once under, at the stop, a dock.
 */
export function swapRig(
  params: RigParams,
  s: SimSnapshot,
  contacts: ContactQuery,
  swap: SwapParams,
): { readonly params: RigParams; readonly contacts: ContactQuery; readonly reach: number } {
  const state = s.swap;
  if (state === undefined || state.carried || !hasTurntable(params))
    return { params, contacts, reach: Infinity };
  const at = bodyOffset(swap, state.body, s.trailerRear);
  const entering =
    s.control.gear === 'R' &&
    !state.under &&
    state.height === 'low' &&
    at.depth <= 0 &&
    linedUpUnder(swap, at, wrapAngle(s.trailer.heading - state.body.heading));
  return {
    params,
    contacts: standingContacts(params, swap, state.body, state, contacts),
    reach: entering ? -at.depth : Infinity,
  };
}
