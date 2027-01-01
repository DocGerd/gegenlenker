import {
  HITCH_TASKS,
  type BlockReason,
  type BodyFootprint,
  type BodyId,
  type ContactQuery,
  type ControlVector,
  type HitchTask,
  type SimContact,
  type Simulation,
  type SimSnapshot,
  type StartState,
  type SwapTask,
  type Vec2,
} from '../contracts/sim';
import { hasTrailer, hasTurntable, type RigParams, type VehicleParams } from '../contracts/vehicle';
import { wrapAngle } from './angle';
import { ACCEL, BRAKE_DECEL, DECEL, DT, EVENT_CLEAR_DISTANCE, V_MAX } from './constants';
import { adjustedEye, freshChecklist, nextStep, towOff } from './checklist';
import { docksAt, SELF_OBSTACLE_ID } from './collision';
import { bodyFootprints } from './geometry';
import {
  eyeOf,
  funnelOffset,
  guided,
  mouthStrike,
  parkedContacts,
  parkedDolly,
  parkedJoints,
  takes,
  truckOnly,
} from './hitch';
import {
  couplingAngle,
  joints,
  pivotViolation,
  rk4,
  turntableAngle,
  type Joints,
  type KinematicState,
} from './kinematics';
import {
  guidedUnder,
  standingContacts,
  startSwap,
  swapMoved,
  swapStopped,
  swapState,
  takeSwapStep,
  type SwapRun,
} from './swap';

const NEUTRAL: ControlVector = { steer: 0, lever: 0, brake: false, gear: 'P' };

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

function approach(current: number, target: number, maxDelta: number): number {
  const next =
    Math.abs(target - current) <= maxDelta
      ? target
      : current + Math.sign(target - current) * maxDelta;
  return next === 0 ? 0 : next; // no −0 in snapshots
}

const isHitchTask = (task: HitchTask | SwapTask): task is HitchTask =>
  (HITCH_TASKS as readonly string[]).includes(task);

const isBraking = (control: ControlVector): boolean => control.brake || control.gear === 'P';

function targetSpeed(control: ControlVector): number {
  const direction = control.gear === 'D' ? 1 : control.gear === 'R' ? -1 : 0;
  return isBraking(control) ? 0 : direction * control.lever * V_MAX;
}

function nextSpeed(v: number, control: ControlVector): number {
  const braking = isBraking(control);
  const vt = targetSpeed(control);
  const rate = braking
    ? BRAKE_DECEL
    : Math.abs(vt) > Math.abs(v) && (v === 0 || Math.sign(v) === Math.sign(vt))
      ? ACCEL
      : DECEL;
  return approach(v, vt, rate * DT);
}

function easesPivot(reason: BlockReason, next: KinematicState, q: KinematicState): boolean {
  if (reason === 'contact') return true;
  const angle = reason === 'coupling' ? couplingAngle : turntableAngle;
  return Math.abs(angle(next)) < Math.abs(angle(q));
}

export function createSimulation(
  params: RigParams,
  start: StartState,
  contacts: ContactQuery,
): Simulation {
  const th0 = wrapAngle(start.truck.heading);
  // solo: no trailer to bend, and its headings stay the truck's
  const solo = !hasTrailer(params);
  const th1 = solo ? th0 : wrapAngle(th0 - (start.couplingAngle ?? 0));
  // rigid: the body is in line with the drawbar, so there is no turntable to start bent
  const rigid = hasTrailer(params) && !hasTurntable(params);
  if (rigid && (start.turntableAngle ?? 0) !== 0)
    throw new Error('a rigid trailer has no turntable angle');
  if (rigid && (start.parked?.trailer.turntable ?? 0) !== 0)
    throw new Error('a rigid trailer is parked in line with its drawbar');
  let q: KinematicState = {
    x: start.truck.x,
    y: start.truck.y,
    th0,
    th1,
    th2: solo ? th0 : rigid ? th1 : wrapAngle(th1 - (start.turntableAngle ?? 0)),
  };
  const hitch =
    hasTrailer(params) && start.parked !== undefined
      ? { params, truck: truckOnly(params), ...start.parked }
      : null;
  if (start.swap !== undefined && (!hasTurntable(params) || hitch !== null))
    throw new Error('a swap body needs a turntable trailer, coupled from the start');
  const swap =
    hasTurntable(params) && start.swap !== undefined ? { params, body: start.swap.params } : null;
  let swapRun: SwapRun | null = start.swap === undefined ? null : startSwap(start.swap);
  /** `contacts`, with the swap body among them while it stands. */
  const around: ContactQuery = (bodies) =>
    swap === null || swapRun === null || swapRun.standing === null
      ? contacts(bodies)
      : standingContacts(swap.params, swap.body, swapRun.standing, swapRun, contacts)(bodies);
  type Parked = {
    readonly dolly: Vec2;
    /** The drawbar heading `contacts` stands at. */
    readonly heading: number;
    readonly contacts: (from: readonly BodyFootprint[]) => ContactQuery;
  };
  /** While uncoupled, where the parked trailer's turntable stands, and the truck's contacts with it (`parkedContacts`). */
  let parked: Parked | null = null;
  let couplingSpeed: number | null = null;
  let eyeHeight = hitch === null ? 0 : (hitch.trailer.eyeHeight ?? hitch.jaw.height);
  /** Where the height adjuster sets the eye: the jaw's height, within its range of where it was parked. */
  const eyeTarget =
    hitch === null ? 0 : adjustedEye(hitch.jaw.height, eyeHeight, hitch.jaw.eyeRange);
  let jawOpen = hitch?.jawOpen ?? true;
  let checklist = freshChecklist();
  const parkedAt = (state: KinematicState, dolly: Vec2): Parked => {
    if (hitch === null) throw new Error('a parked trailer needs a hitch');
    const j = parkedJoints(hitch.params, state, dolly);
    const contacts = parkedContacts(hitch.params, j, hitch.jaw, { eyeHeight, jawOpen });
    return { dolly, heading: state.th1, contacts };
  };
  if (hitch !== null) {
    const { heading, turntable } = hitch.trailer;
    q = {
      ...q,
      th1: wrapAngle(heading),
      th2: rigid ? wrapAngle(heading) : wrapAngle(heading - turntable),
    };
    parked = parkedAt(q, parkedDolly(hitch.params, hitch.trailer));
  }
  /** The parked trailer's contacts with its drawbar at `state.th1`, as the funnel guides it. */
  let guidedAt: Parked | null = null;
  const parkedFor = (state: KinematicState): Parked => {
    if (parked === null) throw new Error('uncoupled only');
    if (state.th1 === parked.heading) return parked;
    if (guidedAt?.heading !== state.th1) guidedAt = parkedAt(state, parked.dolly);
    return guidedAt;
  };

  // Uncoupled, the truck drives alone and the trailer's headings stand still.
  const integrate = (from: KinematicState, v: number, delta: number): KinematicState =>
    hitch === null || parked === null
      ? rk4(params, from, v, delta, DT)
      : { ...rk4(hitch.truck, from, v, delta, DT), th1: from.th1, th2: from.th2 };
  const jointsOf = (state: KinematicState): Joints =>
    hitch === null || parked === null
      ? joints(params, state)
      : parkedJoints(hitch.params, state, parked.dolly);
  let control = NEUTRAL;
  let steer = 0;
  let speed = 0;
  /** The way the controls asked to go as the body was raised off the stop, which no longer holds the rig: it waits for them to ask otherwise, or for more lever than `raisedLever`. */
  let raisedSign = 0;
  let raisedLever = 0;
  let blocked: BlockReason | null = null;
  let blockedSign = 0;
  let blockedContact: SimContact | null = null;
  let contactCount = 0;
  /** Soft obstacles count once a run: a cone knocked over stays down. */
  const struck = new Set<string>();
  let jackknifes = 0;
  let directionChanges = 0;
  let lastSign = 0;
  let step = 0;

  // Events are counted per incident: a key counts once until the vehicle travels clear.
  const incident = new Set<string>();
  let travelledSinceRejection = 0;

  /** The parked trailer's drawbar from its eye, and its body, at `state`. */
  const standingBodies = (p: VehicleParams, state: KinematicState): BodyFootprint[] => {
    const j = jointsOf(state);
    return bodyFootprints(p, { ...j, coupling: eyeOf(p, j.dolly) }).filter(
      (b) => b.body !== 'truck',
    );
  };

  type Rejection = { reason: BlockReason; key: string; contact?: SimContact };
  /**
   * What a state runs into: a rejection, or else the soft obstacles it touches, which do not stop it,
   * or a dock that stops it without a contact (`docked`).
   */
  type Hits = { rejected: Rejection | null; soft: readonly string[]; docked?: true };
  /** `hit`, unless it gives way or is a dock that `rear` meets at `v` (`docksAt`). */
  const stops = (hit: SimContact | null, rear: BodyId | null, v: number): SimContact | null =>
    hit?.soft === undefined && (rear === null || !docksAt(hit, rear, v)) ? hit : null;

  /** Moving at `v`: coupled, the whole combination; uncoupled, the truck alone against the obstacles and the parked trailer. */
  const hits = (next: KinematicState, v: number, coupled = parked === null): Hits => {
    let yard: SimContact | null;
    let hit: SimContact | null;
    let soft: readonly string[];
    if (coupled || hitch === null || parked === null) {
      const pivot = pivotViolation(params, next);
      if (pivot !== null) {
        const angle = pivot === 'coupling' ? couplingAngle(next) : turntableAngle(next);
        return { rejected: { reason: pivot, key: `${pivot}:${Math.sign(angle)}` }, soft: [] };
      }
      yard = around(bodyFootprints(params, joints(params, next)));
      hit = stops(yard, solo ? 'truck' : 'trailer', v);
      soft = yard?.soft ?? [];
    } else {
      const bodies = bodyFootprints(hitch.truck, jointsOf(next));
      const from = bodyFootprints(hitch.truck, jointsOf(q));
      yard = contacts(bodies);
      // the funnel swings a rigid body about its axle, which the yard has not checked it at
      const swung =
        rigid && next.th1 !== q.th1 ? contacts(standingBodies(hitch.params, next)) : null;
      hit =
        stops(yard, 'truck', v) ?? stops(swung, null, v) ?? parkedFor(next).contacts(from)(bodies);
      soft = [...(yard?.soft ?? []), ...(swung?.soft ?? [])];
    }
    if (hit === null)
      return yard?.dock === true
        ? { rejected: null, soft: [], docked: true }
        : { rejected: null, soft };
    const kind = hit.swapStrike === undefined ? '' : `:${hit.swapStrike}`;
    const key = `contact:${hit.body}:${hit.obstacleId}${kind}`;
    return { rejected: { reason: 'contact', key, contact: hit }, soft: [] };
  };

  /**
   * Coupled as `next` brings the pin onto the eye where the jaw takes it: the drawbar swings about the
   * turntable onto the jaw, the truck and the trailer's heading stay (rigid: the axle, and the body
   * turns with the drawbar), and the turntable moves at most one step's travel along the drawbar. Null
   * where it does not catch, or the coupled rig would be rejected.
   */
  const caught = (next: KinematicState, v: number): (Hits & { next: KinematicState }) | null => {
    if (hitch === null || parked === null) return null;
    const { dolly } = parked;
    const j = parkedJoints(hitch.params, next, dolly);
    const eye = eyeOf(hitch.params, j.dolly);
    const at = funnelOffset(j.coupling, next.th0, eye);
    if (at.depth > 0 || at.depth < -V_MAX * DT) return null;
    if (!takes(hitch.jaw, { eyeHeight, jawOpen }, at, next.th0, next.th1)) return null;
    const th1 = Math.atan2(j.coupling.y - dolly.y, j.coupling.x - dolly.x);
    const joined = rigid ? { ...next, th1, th2: th1 } : { ...next, th1 };
    const found = hits(joined, v, true);
    return found.rejected === null && found.docked === undefined
      ? { next: joined, ...found }
      : null;
  };

  /**
   * Uncoupled, `next` with the drawbar yawed so the eye stays inside the funnel (`guided`); null where it jams.
   * Under a swap body, with the trailer yawed so its rear stays in the guide tunnel (`guidedUnder`).
   */
  const guide = (next: KinematicState): KinematicState | null => {
    if (swap !== null && swapRun !== null && swapRun.standing !== null && swapRun.under) {
      const { dolly } = jointsOf(next);
      const th2 = guidedUnder(swap.params, swap.body, swapRun.standing, dolly, next.th2);
      return th2 === next.th2 ? next : { ...next, th2 };
    }
    if (hitch === null || parked === null) return next;
    const pin = { ...jointsOf(next).coupling, heading: next.th0 };
    const th1 = guided(hitch.params, hitch.jaw, pin, parked.dolly, next.th1);
    if (th1 === null) return null;
    if (th1 === next.th1) return next;
    return rigid ? { ...next, th1, th2: th1 } : { ...next, th1 };
  };

  /** `moved` at `v` as the funnel leaves it, and what it runs into: a jam in the funnel, or `hits`. */
  const settle = (moved: KinematicState, v: number): Hits & { next: KinematicState } => {
    const next = guide(moved);
    if (next !== null) return { next, ...hits(next, v) };
    if (hitch === null) throw new Error('only a parked drawbar jams');
    const eye = eyeOf(hitch.params, jointsOf(moved).dolly);
    const contact = { body: 'drawbar', obstacleId: SELF_OBSTACLE_ID, point: eye } as const;
    return {
      next: moved,
      rejected: { reason: 'contact', key: `contact:drawbar:${SELF_OBSTACLE_ID}`, contact },
      soft: [],
    };
  };

  /** The pin's closing rate along the drawbar of `at` at speed `v` and road-wheel angle `delta`, m/s. */
  const closingRate = (at: KinematicState, v: number, delta: number): number => {
    const phi = at.th0 - at.th1;
    const turn = (params.couplingOffset * Math.tan(delta)) / params.wheelbase;
    return -v * (Math.cos(phi) + turn * Math.sin(phi));
  };

  /** A walk-round step at a standstill, where the hitch's state allows it. */
  const act = (task: HitchTask): void => {
    if (hitch === null) return;
    if (parked === null) {
      if (task === 'check') checklist = { ...checklist, checked: true };
      else if (task === 'connect') checklist = { ...checklist, connected: true };
      return;
    }
    if (task === 'open' && !jawOpen) jawOpen = true;
    else if (task === 'height' && eyeHeight !== eyeTarget) eyeHeight = eyeTarget;
    else return;
    // the parked contacts hold the jaw and the eye as they were
    parked = parkedAt(q, parked.dolly);
    guidedAt = null;
    // a strike whose cause the step removed no longer holds the truck
    const strike = blocked === 'contact' ? blockedContact?.strike : undefined;
    const cleared = strike === 'jawClosed' ? jawOpen : mouthStrike(hitch.jaw, eyeHeight) === null;
    if (strike !== undefined && cleared) {
      blocked = null;
      blockedContact = null;
    }
  };

  /** A swap-body step at a standstill, where the order of work waits for it. */
  const actSwap = (task: SwapTask): void => {
    if (swap === null || swapRun === null) return;
    const after = takeSwapStep(swap.body, swapRun, task, jointsOf(q));
    if (after === swapRun) return;
    // carrying, the raise only starts a set-down: nothing stood that held the rig
    if (task === 'raise' && swapRun.standing !== null) {
      raisedSign = Math.sign(targetSpeed(control));
      raisedLever = control.lever;
    }
    swapRun = after;
    // a strike whose cause the step removed no longer holds the truck
    const strike = blocked === 'contact' ? blockedContact?.swapStrike : undefined;
    if (strike === 'notLowered' || (strike !== undefined && after.standing === null)) {
      blocked = null;
      blockedContact = null;
    }
  };

  const snapshot = (): SimSnapshot => {
    const at = jointsOf(q);
    return {
      step,
      time: step * DT,
      ...at,
      couplingAngle: couplingAngle(q),
      turntableAngle: turntableAngle(q),
      steer,
      roadWheelAngle: steer * params.maxRoadWheelAngle,
      speed,
      control,
      blocked,
      contact:
        blocked === 'contact' && blockedContact !== null
          ? {
              body: blockedContact.body,
              point: blockedContact.point,
              self: blockedContact.obstacleId === SELF_OBSTACLE_ID,
            }
          : null,
      contacts: contactCount,
      ...(struck.size === 0 ? {} : { softContacts: struck.size }),
      jackknifes,
      directionChanges,
      ...(hitch === null
        ? {}
        : {
            hitch: {
              coupled: parked === null,
              eye: parked === null ? at.coupling : eyeOf(hitch.params, at.dolly),
              eyeHeight,
              jawOpen,
              strike: (blocked === 'contact' ? blockedContact?.strike : undefined) ?? null,
              couplingSpeed,
              checked: checklist.checked,
              connected: checklist.connected,
              next: nextStep(
                { coupled: parked === null, jawOpen, eyeHeight },
                checklist,
                eyeTarget,
              ),
              faults: checklist.faults,
            },
          }),
      ...(swap === null || swapRun === null
        ? {}
        : {
            swap: swapState(
              swap.body,
              swapRun,
              at,
              (blocked === 'contact' ? blockedContact?.swapStrike : undefined) ?? null,
            ),
          }),
    };
  };

  return {
    snapshot,
    step(input) {
      control = {
        steer: clamp(input.steer, -1, 1) + 0, // -0 + 0 is 0: JSON drops the sign
        lever: clamp(input.lever, 0, 1),
        brake: input.brake,
        gear: input.gear,
        ...(input.uncouple === true ? { uncouple: true as const } : {}),
        ...(input.task === undefined ? {} : { task: input.task }),
      };
      if (control.uncouple === true && hitch !== null && parked === null && speed === 0) {
        // lines off, then opened to leave the eye, which the support holds at the jaw's height
        jawOpen = true;
        eyeHeight = hitch.jaw.height;
        checklist = freshChecklist(checklist.faults);
        const { dolly } = joints(hitch.params, q);
        parked = parkedAt(q, { x: dolly.x, y: dolly.y });
        guidedAt = null;
        // a pivot stop belongs to the coupled rig
        if (blocked !== null && blocked !== 'contact') blocked = null;
      }
      if (control.task !== undefined && speed === 0) {
        if (isHitchTask(control.task)) act(control.task);
        else actSwap(control.task);
      }
      steer = approach(steer, control.steer, params.steerRate * DT);
      const delta = steer * params.maxRoadWheelAngle;
      if (Math.sign(targetSpeed(control)) !== raisedSign || control.lever > raisedLever)
        raisedSign = 0;
      let held = raisedSign !== 0;
      if (!held && blocked !== null && Math.sign(targetSpeed(control)) === blockedSign) {
        // A step ramping up from standstill is small enough to creep into the margin the rejected
        // step left and re-trigger, so the block lifts only when a full-speed step is valid and,
        // at a pivot, also eases the fold rather than merely slowing it.
        const probe = integrate(q, blockedSign * V_MAX, delta);
        held =
          settle(probe, blockedSign * V_MAX).rejected !== null || !easesPivot(blocked, probe, q);
        if (!held) blocked = null;
      }
      if (!held) speed = nextSpeed(speed, control);
      if (!held && speed !== 0) {
        const moved = integrate(q, speed, delta);
        const joined = speed < 0 ? caught(moved, speed) : null;
        const { next, rejected, soft, docked } = joined ?? settle(moved, speed);
        if (docked !== undefined) {
          // the dock holds the rear end where it touched
          speed = 0;
        } else if (rejected !== null) {
          if (!incident.has(rejected.key)) {
            incident.add(rejected.key);
            if (rejected.reason === 'contact') contactCount += 1;
            else jackknifes += 1;
          }
          travelledSinceRejection = 0;
          blocked = rejected.reason;
          blockedContact = rejected.contact ?? null;
          blockedSign = Math.sign(speed);
          speed = 0;
          if (swapRun !== null) swapRun = swapStopped(swapRun);
        } else {
          const closing = joined === null ? 0 : closingRate(moved, speed, delta);
          if (parked !== null && joined === null && next.th1 !== parked.heading)
            parked = parkedFor(next);
          q = next;
          blocked = null;
          for (const id of soft) {
            if (!struck.has(id)) contactCount += 1;
            struck.add(id);
          }
          if (hitch !== null && parked === null) checklist = towOff(checklist, speed * DT);
          if (swap !== null && swapRun !== null)
            swapRun = swapMoved(swap.params, swap.body, swapRun, jointsOf(q), speed * DT);
          travelledSinceRejection += Math.abs(speed) * DT;
          if (travelledSinceRejection >= EVENT_CLEAR_DISTANCE) incident.clear();
          const sign = Math.sign(speed);
          if (lastSign !== 0 && sign !== lastSign) directionChanges += 1;
          lastSign = sign;
          if (joined !== null && hitch !== null) {
            // the jaw closes on the braked trailer, which stops the truck
            parked = null;
            jawOpen = false;
            eyeHeight = hitch.jaw.height;
            checklist = freshChecklist(checklist.faults);
            couplingSpeed = Math.max(couplingSpeed ?? 0, closing);
            speed = 0;
          }
        }
      }
      step += 1;
      return snapshot();
    },
  };
}
