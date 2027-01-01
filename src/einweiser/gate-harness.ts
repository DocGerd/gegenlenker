/**
 * Test-only: the Einweiser gate (`docs/einweiser-spike.md` §9, PR 2) that the
 * `gate-slice-*.test.ts` files share. A scripted, `walkStep`-only Einweiser guides the AI driver.
 */
import {
  HOLD_STEPS,
  SIGNALLING_MODES,
  type EinweiserFault,
  type EinweiserResult,
  type SignallingMode,
  type SignId,
} from '../contracts/einweiser';
import {
  EXERCISE_IDS,
  type ExerciseDefinition,
  type ExerciseId,
  type TargetZone,
} from '../contracts/exercise';
import type { Obstacle, Rect2 } from '../contracts/layout';
import type { Role } from '../contracts/exercise';
import type {
  ContactQuery,
  ControlVector,
  Pose2,
  SimSnapshot,
  StartState,
  Vec2,
} from '../contracts/sim';
import {
  hasTrailer,
  hasTurntable,
  rigReach,
  type RigParams,
  type TrailerId,
  type TruckId,
  type VehicleParams,
} from '../contracts/vehicle';
import { BARRIER_X, LANE } from '../content/exercises/slalom';
import { exerciseById } from '../content/registry';
import { resolveRun } from '../content/run';
import { wrapAngle } from '../sim/angle';
import { ACCEL, BRAKE_DECEL, DECEL, DT, V_MAX } from '../sim/constants';
import { createContactQuery } from '../sim/collision';
import { bodyFootprints } from '../sim/geometry';
import { drivenRig, drivenView, jawOffset } from '../sim/hitch';
import { createSimulation } from '../sim/simulation';
import { trailers, trucks } from '../vehicles/registry';
import {
  couplingAngle,
  joints,
  pivotViolation,
  rk4,
  turntableAngle,
  type KinematicState,
} from '../sim/kinematics';

import { createPilot, CURVE_RADIUS, type Pilot, signalledWheel } from './driver';
import { createEinweiserRun } from './track';
import { rejoin, type Segment, straighten } from './gate-recovery';

import { clearance } from './faults';
import {
  bodyOccluders,
  bodyPoints,
  layoutOccluders,
  type Occluder,
  pointSight,
  sightGeometry,
  type SightGeometry,
  sightOf,
} from './sight';
import {
  crosswise,
  inPath,
  judge,
  motionHeading,
  MOVEMENT_SIGNS,
  type Reading,
  recognitionTime,
  station,
  type Station,
  STEERING_SIGNS,
} from './signs';
import { overlaps, STEP_HEIGHT, WALKER_RADIUS, type WalkKeys, type Walker } from './walk';

const DS = 0.05;

/** Steering mode: what a check at which the driver stands, refusing the wheel, costs a plan. */
const STEER_STALL = 4;
/** Steering mode: how long (steps) a sign is left to turn the wheel and move off before another is chosen. */
const STEER_DWELL = 5 * 60;
/** Steering mode: a movement sign the vehicle has stood at this long (steps) was refused. */
const STEER_REFUSED = 10 * 60;

/** The steering signs to a side, the ones that ask for a sided wheel. */
const STEER_SIGNS: readonly SignId[] = [...STEERING_SIGNS].filter((x) => x !== 'lenkenGerade');

/**
 * The driver cannot tell the side of `sign` from him at `pose`: a steering sign while he faces across
 * the cab, or Links/Rechts fahren while he faces across the line the leading end moves along (the
 * trailer's in reverse; from standstill Herkommen's gear from his side of the cab axis).
 */
function sideless(s: SimSnapshot, at: Station, pose: Pose2, sign: SignId | null): boolean {
  if (sign === 'links' || sign === 'rechts') {
    return crosswise(motionHeading(s, at), pose.heading);
  }
  return sign !== null && STEER_SIGNS.includes(sign) && crosswise(s.truck.heading, pose.heading);
}

const approach = (current: number, target: number, maxDelta: number): number => {
  const next =
    Math.abs(target - current) <= maxDelta
      ? target
      : current + Math.sign(target - current) * maxDelta;
  return next === 0 ? 0 : next;
};
const isBraking = (c: ControlVector): boolean => c.brake || c.gear === 'P';
const targetSpeed = (c: ControlVector): number =>
  isBraking(c) ? 0 : (c.gear === 'D' ? 1 : c.gear === 'R' ? -1 : 0) * c.lever * V_MAX;
function nextSpeed(v: number, c: ControlVector): number {
  const vt = targetSpeed(c);
  const rate = isBraking(c)
    ? BRAKE_DECEL
    : Math.abs(vt) > Math.abs(v) && (v === 0 || Math.sign(v) === Math.sign(vt))
      ? ACCEL
      : DECEL;
  return approach(v, vt, rate * DT);
}

/** A contact-free copy of the sim step, from any snapshot. */
type Model = { s: SimSnapshot; q: KinematicState; pilot: Pilot; failed: boolean };

function modelFrom(s: SimSnapshot, pilot: Pilot): Model {
  return {
    s,
    q: {
      x: s.truck.x,
      y: s.truck.y,
      th0: s.truck.heading,
      th1: s.dolly.heading,
      th2: s.trailer.heading,
    },
    pilot: pilot.fork(),
    failed: false,
  };
}

function stepModel(p: RigParams, m: Model, reading: Reading, pose: Pose2): void {
  const c = m.pilot.step(m.s, reading, pose);
  const control = {
    steer: Math.max(-1, Math.min(1, c.steer)),
    lever: Math.max(0, Math.min(1, c.lever)),
    brake: c.brake,
    gear: c.gear,
  };
  const steer = approach(m.s.steer, control.steer, p.steerRate * DT);
  const speed = nextSpeed(m.s.speed, control);
  if (speed !== 0) {
    const next = rk4(p, m.q, speed, steer * p.maxRoadWheelAngle, DT);
    if (pivotViolation(p, next) !== null) m.failed = true;
    else m.q = next;
  }
  m.s = {
    ...m.s,
    step: m.s.step + 1,
    time: (m.s.step + 1) * DT,
    ...joints(p, m.q),
    couplingAngle: couplingAngle(m.q),
    turntableAngle: turntableAngle(m.q),
    steer,
    roadWheelAngle: steer * p.maxRoadWheelAngle,
    speed: m.failed ? 0 : speed,
    control,
  };
}

/** A plan of shown signs: each from its step offset on. */
type Plan = readonly { readonly at: number; readonly sign: SignId | null }[];

/**
 * Roll the model through `steps`, feeding the readings the reader would give for `plan` with him
 * always readable at `station`: `pending` is the shown sign's age when it is not yet acted on.
 */
function rollout(
  p: RigParams,
  m: Model,
  plan: Plan,
  steps: number,
  station: Station,
  pose: Pose2,
  pending: { sign: SignId | null; age: number } | null,
  each: (m: Model, k: number) => boolean | undefined,
): void {
  const due: { step: number; sign: SignId | null }[] = [];
  const shown = (sign: SignId | null, since: number): void => {
    due.length = 0;
    due.push({ step: since + Math.round(recognitionTime(sign) / DT) - 1, sign });
  };
  if (pending !== null) shown(pending.sign, -pending.age);
  let next = 0;
  for (let k = 0; k < steps && !m.failed; k++) {
    while (next < plan.length && (plan[next]?.at ?? Infinity) <= k) {
      const item = plan[next];
      if (item) shown(item.sign, item.at);
      next++;
    }
    let reading: Reading = { kind: 'none' };
    const read = due[0];
    if (read?.step === k) {
      reading =
        read.sign !== null && sideless(m.s, station, pose, read.sign)
          ? { kind: 'unclear', sign: read.sign }
          : { kind: 'recognised', sign: read.sign, station };
      due.length = 0;
    }
    stepModel(p, m, reading, pose);
    if (each(m, k) === true) break;
  }
}

type Pt = { readonly x: number; readonly y: number; readonly h: number };

/** A path for the leading end at `DS` spacing; `h` is its direction of motion. */
function resample(points: readonly Vec2[]): Pt[] {
  const out: Pt[] = [];
  let carry = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len === 0) continue;
    const h = Math.atan2(b.y - a.y, b.x - a.x);
    for (let t = carry; t < len; t += DS) {
      out.push({ x: a.x + (t / len) * (b.x - a.x), y: a.y + (t / len) * (b.y - a.y), h });
    }
    carry = (DS - ((len - carry) % DS)) % DS;
  }
  // smooth the headings over half a metre
  return out.map((p, i) => {
    const a = out[Math.max(0, i - 5)] ?? p;
    const b = out[Math.min(out.length - 1, i + 5)] ?? p;
    return { ...p, h: Math.atan2(b.y - a.y, b.x - a.x) };
  });
}

/** Straights (`k` 0) and arcs of curvature `k`, from a pose whose heading is the direction of motion. */
function arcs(from: Pose2, segs: readonly { len: number; k: number }[]): Pt[] {
  const points: Vec2[] = [from];
  let { x, y, heading: h } = from;
  for (const { len, k } of segs) {
    for (let t = 0; t < len - 1e-9; t += DS) {
      x += DS * Math.cos(h + (k * DS) / 2);
      y += DS * Math.sin(h + (k * DS) / 2);
      h += k * DS;
      points.push({ x, y });
    }
  }
  return resample(points);
}

function straight(from: Vec2, heading: number, length: number): Pt[] {
  return resample([
    from,
    { x: from.x + length * Math.cos(heading), y: from.y + length * Math.sin(heading) },
  ]);
}

function nearest(path: readonly Pt[], at: Vec2, from: number, window = 200): number {
  let best = from;
  let bd = Infinity;
  for (let i = Math.max(0, from - 40); i < Math.min(path.length, from + window); i++) {
    const p = path[i];
    if (!p) continue;
    const d = Math.hypot(p.x - at.x, p.y - at.y);
    if (d < bd) [best, bd] = [i, d];
  }
  return best;
}

/** The path's curvature about index `i` (left turn of the motion positive), over a metre either side. */
function curvatureAt(path: readonly Pt[], i: number): number {
  const [from, to] = [Math.max(0, i - 20), Math.min(path.length - 1, i + 20)];
  const [a, b] = [path[from], path[to]];
  return a && b && to > from ? wrapAngle(b.h - a.h) / ((to - from) * DS) : 0;
}

/** The rear end's own direction of motion in reverse: on a curve its overhang swings it off the body heading. */
function rearMotion(p: RigParams, s: SimSnapshot): number {
  const overhang = hasTrailer(p) ? p.trailerRearOverhang : p.truckRear;
  return s.trailer.heading + Math.PI + Math.atan(overhang * trailerYaw(p, s));
}
/** The leading end's own direction of motion: forward, the truck's front swings off its heading by its reach ahead of the rear axle. */
function leadMotion(p: RigParams, s: SimSnapshot, gear: 'D' | 'R'): number {
  if (gear === 'R') return rearMotion(p, s);
  return s.truck.heading + Math.atan((p.truckFront * Math.tan(s.roadWheelAngle)) / p.wheelbase);
}
/** The rear body's heading change per metre reversed (left turn of the motion positive). */
export function trailerYaw(p: RigParams, s: SimSnapshot): number {
  if (!hasTrailer(p)) return -Math.tan(s.roadWheelAngle) / p.wheelbase;
  if (hasTurntable(p)) return -Math.sin(s.turntableAngle) / p.trailerWheelbase;
  // rigid: the drawbar's yaw about the effective axle
  const phi = s.couplingAngle;
  return (
    (-Math.sin(phi) +
      (p.couplingOffset / p.wheelbase) * Math.tan(s.roadWheelAngle) * Math.cos(phi)) /
    p.drawbar
  );
}

/**
 * Length scale (m) of the reverse tracking LQR (estimates): a solo truck sets its rear curvature directly
 * by steering, while a trailer's builds up through the turntable, a rigid one's through the coupling alone.
 */
const TRACK_LENGTH = { trailer: 6, rigid: 2, solo: 1.5 } as const;
const rigKind = (p: RigParams): keyof typeof TRACK_LENGTH =>
  !hasTrailer(p) ? 'solo' : hasTurntable(p) ? 'trailer' : 'rigid';
/** Each sign is judged this long (s) after it would act. */
const TRACK_HORIZON = 2;
/** A turn sign replaces the shown one only when nearer the wanted curvature by this share of a turn's. */
const TRACK_HYSTERESIS = 0.3;
/** The shown sign keeps on unless another's cost is lower by this share. */
const TRACK_KEEP = 0.03;

/** A reverse whose best sign plan still hits something within this (s) is stopped and rescued. */
const DOOM_WITHIN = 4;
const MAX_RESCUES = 2;
/** Rescues in steering mode with a trailer, whose driver refuses a wheel that would fold it past undoing. */
const MAX_WHEEL_RESCUES = 4;
/** A forward leg that is doomed this close (m) to its end stops there and counts as done. */
const CUT_SHORT = 8;
/** The rescue pulls forward until both joints are within this (rad), at least `RESCUE_MIN` and at most `RESCUE_MAX` metres. */
const RESCUE_STRAIGHT = 0.02;
const RESCUE_MIN = 4;
const RESCUE_MAX = 25;
/** Clearance (m) the pull-forward keeps from obstacles, unless the rig already stands nearer. */
const RESCUE_CLEARANCE = 0.3;
/** The fresh reverse joins the leg no later than this far (m) from its end on its final straight, on arcs of this radius (m). */
const RESCUE_FINAL = 16;
const RESCUE_RADIUS = 18;
/** Longer pull-forwards tried in this step (m). */
const RESCUE_STEP = 3;
/** The way back may rejoin the leg up to this far (m) before the latest join, tried in this step (m). */
const RESCUE_REJOIN = 30;
const RESCUE_REJOIN_STEP = 2;
/** The way back may turn no arc past this (rad). */
const RESCUE_TURN = (100 * Math.PI) / 180;

/** The curvature the reversing rear should run at to close on `path` at index `j`. */
function wantedCurvature(p: RigParams, s: SimSnapshot, path: readonly Pt[], j: number): number {
  const q = path[j];
  if (!q) return 0;
  const { e, he } = pathError(q, s.trailerRear, rearMotion(p, s));
  const L = TRACK_LENGTH[rigKind(p)];
  // the double integrator's LQR (e'' = curvature error, cost ∫ e² + L⁴·u² ds) is K = [1/L², √2/L]
  return curvatureAt(path, j) - e / L ** 2 - (Math.SQRT2 * he) / L;
}

/**
 * Cost-to-go of the path-relative LQR on [cross-track, heading, curvature error] per metre
 * (e' = heading error, heading error' = curvature error, curvature' = u), cost ∫ e² + L⁶·u² ds.
 */
function trackCostToGo(L: number): number[][] {
  const h = 0.05;
  // the transpose of A = [[1, h, 0], [0, 1, h], [0, 0, 1]]
  const At = [
    [1, 0, 0],
    [h, 1, 0],
    [0, h, 1],
  ];
  const r = L ** 6 * h;
  let P = [
    [h, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let n = 0; n < 20_000; n++) {
    const AP = At.map((row) =>
      [0, 1, 2].map((j) => row.reduce((sum, a, k) => sum + a * (P[k]?.[j] ?? 0), 0)),
    );
    const APA = AP.map((row) =>
      [0, 1, 2].map((j) => row.reduce((sum, a, k) => sum + a * (At[j]?.[k] ?? 0), 0)),
    );
    // B = [0, 0, h]: A'PB is column 2 of A'P times h, B'PB is P[2][2]·h²
    const APB = AP.map((row) => (row[2] ?? 0) * h);
    const BPB = (P[2]?.[2] ?? 0) * h * h;
    P = APA.map((row, i) =>
      row.map(
        (x, j) => (i === 0 && j === 0 ? h : 0) + x - ((APB[i] ?? 0) * (APB[j] ?? 0)) / (r + BPB),
      ),
    );
  }
  return P;
}
const TRACK_COST = {
  trailer: trackCostToGo(TRACK_LENGTH.trailer),
  rigid: trackCostToGo(TRACK_LENGTH.rigid),
  solo: trackCostToGo(TRACK_LENGTH.solo),
};

/** Steering mode with a trailer: how far (s) every sign plan is rolled out in reverse and forward. */
const WHEEL_HORIZON = 4;
const WHEEL_FORWARD_HORIZON = 8;
/** How long (s) the first sign of a plan acts once read before the second goes up. */
const WHEEL_DWELLS = [0, 0.5, 1.5] as const;
/** A plan that holds its sign is looked at again this long (steps) after the sign is read. */
const WHEEL_RECHECK = 30;
/**
 * What a plan earns per metre the leading end gets along the path: the LQR's cost-to-go promises
 * finer control than five signs give, so without it standing looks cheapest.
 */
const WHEEL_PROGRESS = 0.6;
/** A plan pays this per metre where the bodies come nearer an obstacle than `WHEEL_CLEAR` (m). */
const WHEEL_CLEAR = 0.15;
const WHEEL_CLEAR_COST = 300;
/** A plan pays steeply for the fold (the larger angle as a share of its limit) above this, short of where the driver may refuse a wheel. */
const WHEEL_FOLD = 0.3;
const WHEEL_FOLD_COST = 1e4;
/** The articulation LQR's weights: the cab's heading off the path (its front swings), the wheel's rate, and the follower's wheel. */
const WHEEL_CAB = 20;
const WHEEL_RATE = 0.3;
const WHEEL_FOLLOW = 1;
/** Forward, where nothing folds by itself, a plan ends on this many metres of the leading end's error. */
const WHEEL_FORWARD_END = 5;

type Matrix = readonly (readonly number[])[];
const entry = (m: Matrix, i: number, j: number): number => m[i]?.[j] ?? 0;

/** Cost-to-go `P` and gain `K` of the discrete LQR z⁺ = A z + B u with cost Σ z'Qz + r u². */
function lqr(A: Matrix, B: readonly number[], Q: Matrix, r: number): { P: Matrix; K: number[] } {
  const n = A.length;
  const ix = Array.from({ length: n }, (_, i) => i);
  let P: Matrix = Q;
  let K = ix.map(() => 0);
  for (let it = 0; it < 20_000; it++) {
    const PB = ix.map((i) => ix.reduce((sum, k) => sum + entry(P, i, k) * (B[k] ?? 0), 0));
    const BPB = ix.reduce((sum, k) => sum + (B[k] ?? 0) * (PB[k] ?? 0), 0);
    const BPA = ix.map((j) => ix.reduce((sum, k) => sum + (PB[k] ?? 0) * entry(A, k, j), 0));
    K = BPA.map((x) => x / (r + BPB));
    // Joseph form, as `reverseGains`: the plain recursion loses definiteness on the unstable modes
    const C = ix.map((i) => ix.map((j) => entry(A, i, j) - (B[i] ?? 0) * (K[j] ?? 0)));
    const PC = ix.map((i) =>
      ix.map((j) => ix.reduce((sum, k) => sum + entry(P, i, k) * entry(C, k, j), 0)),
    );
    P = ix.map((i) =>
      ix.map(
        (j) =>
          entry(Q, i, j) +
          ix.reduce((sum, k) => sum + entry(C, k, i) * entry(PC, k, j), 0) +
          r * (K[i] ?? 0) * (K[j] ?? 0),
      ),
    );
  }
  return { P, K };
}

/**
 * The reversing combination linearised about the path's steady curve, per metre: the rear's cross-track
 * and heading error, the turntable (turntable trailers only), coupling and road-wheel deviations, the
 * wheel last. `P` costs a state with the wheel's rate as input (it slews); `K` steers all but the wheel
 * with the wheel itself as input.
 */
export function articulation(p: VehicleParams): {
  readonly p: VehicleParams;
  readonly A: Matrix;
  readonly P: Matrix;
  /** The gain on every state, with the wheel's rate as input. */
  readonly Krate: readonly number[];
  readonly K: readonly number[];
  readonly Q: Matrix;
  readonly rate: number;
} {
  const { wheelbase: L, couplingOffset: a, drawbar: D } = p;
  const h = 0.05;
  const F: Matrix = hasTurntable(p)
    ? [
        [0, 1, 0, 0, 0],
        [0, 0, -1 / p.trailerWheelbase, 0, 0],
        [0, 0, 1 / p.trailerWheelbase, -1 / D, a / (L * D)],
        [0, 0, 0, 1 / D, -(D + a) / (L * D)],
        [0, 0, 0, 0, 0],
      ]
    : [
        [0, 1, 0, 0],
        [0, 0, -1 / D, a / (L * D)],
        [0, 0, 1 / D, -(D + a) / (L * D)],
        [0, 0, 0, 0],
      ];
  const n = F.length;
  const A = F.map((row, i) => row.map((x, j) => (i === j ? 1 : 0) + h * x));
  // the rear's cross-track error, and the cab's heading off the path, which swings its front
  const cab = hasTurntable(p) ? [0, 1, 1, 1, 0] : [0, 1, 1, 0];
  const Q: Matrix = cab.map((ci, i) =>
    cab.map((cj, j) => (i + j === 0 ? 1 : 0) + WHEEL_CAB * ci * cj),
  );
  const perStep = (k: number): Matrix =>
    Q.slice(0, k).map((row) => row.slice(0, k).map((x) => x * h));
  const input = Array.from({ length: n }, (_, i) => (i === n - 1 ? h : 0));
  const { P, K: Krate } = lqr(A, input, perStep(n), WHEEL_RATE * h);
  const A4 = A.slice(0, n - 1).map((row) => row.slice(0, n - 1));
  const wheelIn = [(h * a) / (L * D), (-h * (D + a)) / (L * D)];
  const B4 = [...Array.from({ length: n - 3 }, () => 0), ...wheelIn];
  const { K } = lqr(A4, B4, perStep(n - 1), WHEEL_FOLLOW * h);
  return { p, A, P, Krate, K, Q, rate: WHEEL_RATE };
}

type Articulation = ReturnType<typeof articulation>;

/**
 * The affine part of the articulation LQR's cost-to-go along `path` (V = z'Pz + 2ρ'z + c at each
 * index), swept back from its end: the steady curve changes with the path's curvature, a known input
 * the cost ahead of a bend must see before the rig gets there.
 */
function preview(a: Articulation, path: readonly Pt[]): { rho: number[][]; c: number[] } {
  const { wheelbase: L, couplingOffset: off, drawbar: D } = a.p;
  const n = a.A.length;
  const ix = Array.from({ length: n }, (_, i) => i);
  const w = n - 1;
  const h = 0.05;
  const BPB = entry(a.P, w, w) * h * h;
  const r = a.rate * h;
  const closed = ix.map((i) =>
    ix.map((j) => entry(a.A, i, j) - (i === w ? h : 0) * (a.Krate[j] ?? 0)),
  );
  const rho: number[][] = Array.from({ length: path.length }, () => ix.map(() => 0));
  const c: number[] = path.map(() => 0);
  for (let j = path.length - 2; j >= 0; j--) {
    const [k0, k1] = [curvatureAt(path, j), curvatureAt(path, j + 1)];
    const bend = [
      ...(hasTurntable(a.p) ? [a.p.trailerWheelbase * (k1 - k0)] : []),
      (D + off) * (k1 - k0),
      Math.atan(k1 * L) - Math.atan(k0 * L),
    ];
    const d = [0, 0, ...bend];
    const next = rho[j + 1] ?? ix.map(() => 0);
    const g = ix.map(
      (i) => ix.reduce((sum, k) => sum + entry(a.P, i, k) * (d[k] ?? 0), 0) + (next[i] ?? 0),
    );
    rho[j] = ix.map((i) => ix.reduce((sum, k) => sum + entry(closed, k, i) * (g[k] ?? 0), 0));
    const bg = h * (g[w] ?? 0);
    c[j] =
      (c[j + 1] ?? 0) +
      quadratic(a.P, d) +
      2 * ix.reduce((sum, k) => sum + (next[k] ?? 0) * (d[k] ?? 0), 0) -
      (bg * bg) / (r + BPB);
  }
  return { rho, c };
}

/** The reversing combination's deviation from the steady curve along `path` at index `j` (`articulation`'s state). */
function articulationError(
  p: VehicleParams,
  s: SimSnapshot,
  path: readonly Pt[],
  j: number,
): number[] {
  const q = path[j];
  const size = hasTurntable(p) ? 5 : 4;
  if (!q) return Array.from({ length: size }, () => 0);
  const { e, he } = pathError(q, s.trailerRear, rearMotion(p, s));
  const k = curvatureAt(path, j);
  return [
    e,
    he,
    ...(hasTurntable(p) ? [s.turntableAngle + k * p.trailerWheelbase] : []),
    s.couplingAngle + k * (p.drawbar + p.couplingOffset),
    s.roadWheelAngle + Math.atan(k * p.wheelbase),
  ];
}

const quadratic = (P: Matrix, z: readonly number[]): number =>
  z.reduce((sum, za, a) => sum + za * z.reduce((acc, zb, b) => acc + entry(P, a, b) * zb, 0), 0);

/** The larger articulation angle as a share of its limit. */
const foldShare = (p: VehicleParams, s: SimSnapshot): number =>
  Math.max(
    Math.abs(s.couplingAngle) / p.couplingLimit,
    hasTurntable(p) ? Math.abs(s.turntableAngle) / p.turntableLimit : 0,
  );

/** `TRACK_COST` of the reversing rear's state about `path` at index `j`. */
function trackCost(p: RigParams, s: SimSnapshot, path: readonly Pt[], j: number): number {
  const q = path[j];
  if (!q) return 0;
  const { e, he } = pathError(q, s.trailerRear, rearMotion(p, s));
  const P = TRACK_COST[rigKind(p)];
  const z = [e, he, trailerYaw(p, s) - curvatureAt(path, j)];
  return z.reduce(
    (sum, za, a) => sum + za * z.reduce((acc, zb, b) => acc + (P[a]?.[b] ?? 0) * zb, 0),
    0,
  );
}

/** Of `options` (a sign and the curvature it asks for), the one nearest `want`, keeping `current` within the hysteresis. */
function nearestSign(
  want: number,
  options: readonly { readonly sign: SignId; readonly kappa: number }[],
  current: SignId | null,
): SignId | null {
  let best: { sign: SignId; gap: number } | null = null;
  for (const o of options) {
    const keep = o.sign === current ? TRACK_HYSTERESIS / CURVE_RADIUS.R : 0;
    const gap = Math.abs(want - o.kappa) - keep;
    if (best === null || gap < best.gap) best = { sign: o.sign, gap };
  }
  return best?.sign ?? null;
}

const pathError = (p: Pt, at: Vec2, motion: number) => ({
  e: -(at.x - p.x) * Math.sin(p.h) + (at.y - p.y) * Math.cos(p.h),
  he: wrapAngle(motion - p.h),
});

/** From the front bumper to the rear end, straight. */
const reachOf = (p: RigParams): number =>
  hasTrailer(p) ? rigReach(p) : p.truckFront + p.truckRear;

const frontOf = (p: RigParams, s: SimSnapshot): Vec2 => ({
  x: s.truck.x + p.truckFront * Math.cos(s.truck.heading),
  y: s.truck.y + p.truckFront * Math.sin(s.truck.heading),
});

/** Pure pursuit of the truck rear axle along `route`, forward; the trace of every step. */
function pursue(
  p: RigParams,
  start: StartState,
  contacts: ContactQuery,
  waypoints: readonly Vec2[],
  done: (s: SimSnapshot) => boolean,
): SimSnapshot[] {
  const sim = createSimulation(p, start, contacts);
  const route = [...waypoints];
  const out = [sim.snapshot()];
  for (let i = 0; i < 40_000; i++) {
    const s = out[out.length - 1];
    if (!s || done(s)) break;
    const goal = route[0];
    if (!goal) break;
    if (route.length > 1 && Math.hypot(s.truck.x - goal.x, s.truck.y - goal.y) < 4) route.shift();
    const g = route[0] ?? goal;
    const [dx, dy] = [g.x - s.truck.x, g.y - s.truck.y];
    const alpha = wrapAngle(Math.atan2(dy, dx) - s.truck.heading);
    const delta = Math.atan((2 * p.wheelbase * Math.sin(alpha)) / Math.hypot(dx, dy));
    out.push(sim.step({ steer: delta / p.maxRoadWheelAngle, lever: 0.5, brake: false, gear: 'D' }));
  }
  return out;
}

type Leg = {
  readonly gear: 'D' | 'R';
  readonly path: readonly Pt[];
  /** Where he would stand, in order of preference, while the leading end is at path index `i`. */
  readonly anchors: (i: number, s: SimSnapshot) => Vec2[];
};

type View = {
  readonly s: SimSnapshot;
  readonly walker: Walker;
  readonly held: Pose2;
  readonly reading: Reading;
  readonly step: number;
};
type Act = { readonly keys: WalkKeys; readonly heading: number; readonly sign: SignId | null };

const NO_KEYS: WalkKeys = { forward: false, back: false, left: false, right: false, jog: false };

/** Keys that walk him toward `to`, in his facing frame. */
export function keysToward(w: Walker, to: Vec2, jog: boolean): WalkKeys {
  const [dx, dy] = [to.x - w.x, to.y - w.y];
  const d = Math.hypot(dx, dy);
  const speed = Math.hypot(w.vx, w.vy);
  if (d < 0.08 || d < speed * 0.12) return NO_KEYS;
  const local = Math.atan2(dy, dx) - w.heading;
  const a = (Math.round(local / (Math.PI / 4)) * Math.PI) / 4;
  const [c, s] = [Math.round(Math.cos(a)), Math.round(Math.sin(a))];
  return { forward: c > 0, back: c < 0, left: s > 0, right: s < 0, jog: jog && d > 2 };
}

type World = {
  readonly g: SightGeometry;
  readonly occluders: readonly Occluder[];
  readonly pilot: Pilot;
  readonly yard: Rect2;
  readonly contacts: ContactQuery;
  readonly obstacles: readonly Obstacle[];
  /** Legs that set the vehicle up again on the target axis when the planned ones end outside it. */
  readonly recover: ((s: SimSnapshot) => Leg[]) | null;
  readonly policy: SignPolicy;
  /** How far (s) the search looks ahead on reverse legs. */
  readonly reverseHorizon: number;
  /** How he signals a turn: the tail's direction (Links/Rechts) or the driver's wheel (`lenken*`). */
  readonly mode: SignallingMode;
};

const toWorld = (pose: Pose2, p: Vec2): Vec2 => {
  const [c, n] = [Math.cos(pose.heading), Math.sin(pose.heading)];
  return { x: pose.x + c * p.x - n * p.y, y: pose.y + n * p.x + c * p.y };
};

/** Grid A* from `from` to `to` around blocked points; the waypoints, or null when there is no way. */
function route(from: Vec2, to: Vec2, blocked: (p: Vec2) => boolean, yard: Rect2): Vec2[] | null {
  const cell = 0.5;
  const goal = { i: Math.round((to.x - from.x) / cell), j: Math.round((to.y - from.y) / cell) };
  const at = (i: number, j: number): Vec2 => ({ x: from.x + i * cell, y: from.y + j * cell });
  const name = (i: number, j: number): string => `${i},${j}`;
  type Node = { i: number; j: number; f: number; g: number; up: Node | null };
  const open: Node[] = [{ i: 0, j: 0, f: 0, g: 0, up: null }];
  const best = new Map<string, number>([[name(0, 0), 0]]);
  const h = (i: number, j: number): number => Math.hypot(i - goal.i, j - goal.j);
  for (let n = 0; n < 40_000 && open.length > 0; n++) {
    open.sort((a, b) => a.f - b.f);
    const cur = open.shift();
    if (!cur) break;
    if (cur.i === goal.i && cur.j === goal.j) {
      const out: Vec2[] = [to];
      for (let k = cur.up; k?.up; k = k.up) out.unshift(at(k.i, k.j));
      return out;
    }
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ] as const) {
      const [i, j] = [cur.i + di, cur.j + dj];
      const q = at(i, j);
      const inside =
        q.x > yard.minX + 0.4 &&
        q.x < yard.maxX - 0.4 &&
        q.y > yard.minY + 0.4 &&
        q.y < yard.maxY - 0.4;
      if (!inside) continue;
      if (!(i === goal.i && j === goal.j) && blocked(q)) continue;
      const gNext = cur.g + Math.hypot(di, dj);
      if (gNext >= (best.get(name(i, j)) ?? Infinity)) continue;
      best.set(name(i, j), gNext);
      open.push({ i, j, g: gNext, f: gNext + h(i, j), up: cur });
    }
  }
  return null;
}

function scripted(world: World, planned: readonly Leg[]) {
  const legs = [...planned];
  let recoveries = 0;
  const { g, occluders, pilot, yard, obstacles } = world;
  let contacts: ContactQuery = world.contacts;
  const p = g.params;
  const blocking = occluders.filter((o) => o.height >= STEP_HEIGHT);
  const grown = (s: Pick<SimSnapshot, 'truck' | 'coupling' | 'dolly' | 'trailer'>, by: number) =>
    bodyFootprints(p, s).map((b) => ({
      ...b,
      obb: { ...b.obb, halfLength: b.obb.halfLength + by, halfWidth: b.obb.halfWidth + by },
    }));
  let leg = 0;
  let phase: 'place' | 'walk' | 'signal' | 'drive' | 'stopping' = 'place';
  let finishing = false;
  let achtung = false;
  let sign: SignId | null = null;
  let shownAt = 0;
  let pending = false;
  let recognised: SignId | null | undefined = undefined;
  let idx = 0;
  let spot: Vec2 | null = null;
  let way: Vec2[] = [];
  let note = '';
  let cycleFrom = 0;
  /** The last search found every sign plan running into something soon. */
  let doomed = false;
  let replan = false;
  let rescues = 0;
  /** The last spot search found nothing and nothing has changed since. */
  let fruitless = false;

  const show = (next: SignId | null, step: number): void => {
    if (next === sign) return;
    sign = next;
    shownAt = step;
    // the driver already acts on the sign it last recognised: showing it again changes nothing
    pending = next !== null && next !== recognised;
  };
  const leadingEnd = (s: SimSnapshot, gear: 'D' | 'R'): Vec2 =>
    gear === 'D' ? frontOf(p, s) : s.trailerRear;
  const motionOf = (s: SimSnapshot, gear: 'D' | 'R'): number =>
    gear === 'D' ? s.truck.heading : s.trailer.heading + Math.PI;
  const local = (s: SimSnapshot, at: Vec2): Occluder[] => {
    const pad = 12;
    const lo = { x: Math.min(at.x, s.truck.x) - pad, y: Math.min(at.y, s.truck.y) - pad };
    const hi = { x: Math.max(at.x, s.truck.x) + pad, y: Math.max(at.y, s.truck.y) + pad };
    // by extent, as the driver's own filter does: a long box can reach in from a far centre
    return occluders.filter(({ obb }) => {
      const r = Math.hypot(obb.halfLength, obb.halfWidth);
      return obb.cx + r >= lo.x && obb.cx - r <= hi.x && obb.cy + r >= lo.y && obb.cy - r <= hi.y;
    });
  };
  /** Where he is seen from: the eye if directly, else the first mirror that frames him. */
  const seenFrom = (s: SimSnapshot, at: Vec2): Vec2 => {
    const sight = pointSight(g, s, { x: at.x, y: at.y, z: 1.45 }, local(s, at));
    const mount = g.mirrors.find((m) => sight.mirrors.includes(m.id))?.mount;
    return toWorld(s.truck, sight.direct || mount === undefined ? g.eye : mount);
  };
  const facing = (s: SimSnapshot, at: Vec2): number => {
    const from = seenFrom(s, at);
    return Math.atan2(from.y - at.y, from.x - at.x);
  };
  const steering = world.mode === 'steering';
  const straightSign = (gear: 'D' | 'R', at: Station): SignId | null => {
    if (at === 'abeam') return null;
    if (gear === (at === 'ahead' ? 'D' : 'R')) return steering ? 'lenkenGerade' : 'herkommen';
    return 'entfernen';
  };
  /** A reverse the tracking LQR steers: the policy's, and with a trailer every one in steering mode, which has no LQR of its own. */
  const tracked = (l: Leg): boolean =>
    l.gear === 'R' && (steering ? hasTrailer(p) : world.policy === 'lqr');
  /** Steering mode with a trailer: the articulation he holds himself on a reverse (`planWheel`). */
  const art = steering && hasTrailer(p) ? articulation(p) : null;
  const previews = new Map<readonly Pt[], ReturnType<typeof preview>>();
  /** The step from which the next sign plan is due (`planWheel`). */
  let replanAt = 0;
  /** When the vehicle last moved, and when he last took up signalling from a spot. */
  let movedAt = 0;
  let cycleAt = 0;
  const rescueLimit = art === null ? MAX_RESCUES : MAX_WHEEL_RESCUES;
  /** The steering sign that sets `wheel` (signed, driver's left positive) for him at `pose`; null where it is unclear. */
  const wheelSign = (s: SimSnapshot, pose: Pose2, wheel: number): SignId | null => {
    if (crosswise(s.truck.heading, pose.heading)) return null;
    return (
      STEER_SIGNS.find(
        (x) => Math.abs((signalledWheel(x, s.truck.heading, pose) ?? 9) - wheel) < 1e-9,
      ) ?? null
    );
  };
  const seen = (s: SimSnapshot, at: Vec2): boolean => {
    const sight = sightOf(g, s, bodyPoints(at), local(s, at));
    return sight.direct || sight.mirrors.length > 0;
  };
  const walkable = (at: Vec2): boolean =>
    at.x > yard.minX + 0.5 &&
    at.x < yard.maxX - 0.5 &&
    at.y > yard.minY + 0.5 &&
    at.y < yard.maxY - 0.5 &&
    !blocking.some((o) => overlaps(o.obb, at, WALKER_RADIUS + 0.1));
  /** Every sign he may give from `c` on this leg is readable there (facing where he is seen). */
  const readableAll = (s: SimSnapshot, c: Vec2, gear: 'D' | 'R'): boolean => {
    const at = station(g, s.truck, c);
    const straightHere = straightSign(gear, at);
    if (straightHere === null) return false;
    const pose = { ...c, heading: facing(s, c) };
    // he must be able to steer the leg from here too
    const side = steering ? 'lenkenLinks' : 'links';
    if (sideless(s, at, pose, side)) return false;
    const occ = local(s, c);
    const signs: SignId[] = [straightHere, 'halt'];
    if (!achtung) signs.push('achtung');
    return signs.every((sg) => {
      const ok = judge(g, s, pose, sg, occ);
      return ok.readable && (!MOVEMENT_SIGNS.has(sg) || ok.facing);
    });
  };
  /** He can stand at `c` with the vehicle at `s`: walkable, clear of it and its path, seen and readable. */
  const valid = (s: SimSnapshot, c: Vec2, gear: 'D' | 'R'): boolean =>
    walkable(c) &&
    clearance(p, s, c) >= 1 &&
    !inPath(g, s, c) &&
    seen(s, c) &&
    readableAll(s, c, gear);
  const RING: Vec2[] = [{ x: 0, y: 0 }];
  for (let r = 0.5; r <= 4; r += 0.5) {
    const n = Math.round((2 * Math.PI * r) / 0.5);
    for (let k = 0; k < n; k++) {
      RING.push({ x: r * Math.cos((2 * Math.PI * k) / n), y: r * Math.sin((2 * Math.PI * k) / n) });
    }
  }
  const SAMPLE = 30;
  const HORIZON = 14 * 60;
  const progress = (l: Leg, s: SimSnapshot): number =>
    nearest(l.path, leadingEnd(s, l.gear), idx, 400);
  /**
   * The vehicle from `s` while he signals from `at`: `shown` (the sign up, `age` steps old) is read
   * when due, then a rough follower steers it along the path (turn signs read at once, but the wheel
   * signs of a reverse with a trailer once shown long enough) until `halt` steps, when Halt goes up;
   * `each` sees every step and may end it.
   */
  function follow(
    s: SimSnapshot,
    l: Leg,
    at: Station,
    pose: Pose2,
    shown: SignId,
    age: number,
    halt: number,
    steps: number,
    each: (m: SimSnapshot, k: number) => boolean | undefined,
  ): void {
    const S0 = straightSign(l.gear, at) ?? shown;
    const m = modelFrom(s, pilot);
    let due = Math.max(0, Math.round(recognitionTime(shown) / DT) - 1 - age);
    let wanted: SignId = shown;
    let read: SignId | null = recognised ?? null;
    let j = idx;
    for (let k = 0; k < steps && !m.failed; k++) {
      let reading: Reading = { kind: 'none' };
      if (k === halt) {
        wanted = 'halt';
        due = k + Math.round(recognitionTime('halt') / DT) - 1;
      }
      if (k === due && wanted !== read) {
        reading = { kind: 'recognised', sign: wanted, station: at };
        read = wanted;
      } else if (k > due && k % 30 === 0 && wanted !== 'halt' && read !== null) {
        j = nearest(l.path, leadingEnd(m.s, l.gear), j);
        const q = l.path[Math.min(l.path.length - 1, j + Math.round(3 / DS))];
        const here = l.path[j];
        if (q && here) {
          const mu = motionOf(m.s, l.gear);
          const cos = Math.cos(pose.heading - mu);
          const left: SignId = cos > 0 ? 'links' : 'rechts';
          const right: SignId = cos > 0 ? 'rechts' : 'links';
          const sided = !sideless(m.s, at, pose, 'links');
          let next: SignId | null;
          if (steering && !tracked(l)) {
            const err = wrapAngle(mu - q.h) + 0.3 * pathError(here, leadingEnd(m.s, l.gear), mu).e;
            const turn = err > 0.04 ? -1 : err < -0.04 ? 1 : 0;
            // reversing, the wheel to the left swings the rear to the right of its motion
            const wheel = (l.gear === 'D' ? 1 : -1) * turn * (Math.abs(err) > 0.15 ? 1 : 0.5);
            next = turn === 0 ? 'lenkenGerade' : (wheelSign(m.s, pose, wheel) ?? read);
          } else if (art !== null && tracked(l)) {
            // the articulation LQR's wheel, to the nearest one a sign sets
            const z = articulationError(art.p, m.s, l.path, j);
            const wheel =
              -Math.atan(curvatureAt(l.path, j) * p.wheelbase) -
              art.K.reduce((sum, k, i) => sum + k * (z[i] ?? 0), 0);
            const level = Math.max(-2, Math.min(2, Math.round((2 * wheel) / p.maxRoadWheelAngle)));
            next = level === 0 ? 'lenkenGerade' : (wheelSign(m.s, pose, level / 2) ?? read);
          } else if (tracked(l)) {
            const turn = 1 / CURVE_RADIUS.R;
            next = nearestSign(
              wantedCurvature(p, m.s, l.path, j),
              [
                { sign: S0, kappa: 0 },
                ...(sided
                  ? [
                      { sign: left, kappa: turn },
                      { sign: right, kappa: -turn },
                    ]
                  : []),
              ],
              read,
            );
          } else {
            const { e } = pathError(here, leadingEnd(m.s, l.gear), mu);
            const err = wrapAngle(mu - q.h) + 0.3 * e;
            const want = err > 0.04 && sided ? -1 : err < -0.04 && sided ? 1 : 0;
            next = want === 0 ? S0 : want > 0 ? left : right;
          }
          if (art !== null && tracked(l) && next !== null && next !== read) {
            wanted = next;
            due = k + Math.round(recognitionTime(next) / DT) - 1;
          } else {
            if (next !== read) reading = { kind: 'recognised', sign: next, station: at };
            read = next;
          }
        }
      }
      stepModel(p, m, reading, pose);
      if (each(m.s, k) === true) break;
    }
  }
  /** The vehicle once he gives the straight sign from `at`, sampled every `SAMPLE` steps. */
  const ahead = (s: SimSnapshot, l: Leg, at: Station, pose: Pose2): SimSnapshot[] => {
    const S0 = straightSign(l.gear, at);
    if (S0 === null) return [];
    const out: SimSnapshot[] = [];
    follow(s, l, at, pose, S0, 0, Infinity, HORIZON, (m, k) => {
      if (k % SAMPLE === SAMPLE - 1) out.push(m);
      return progress(l, m) >= l.path.length - 1;
    });
    return out;
  };
  /** Spots whose last cycle gained next to nothing: tried again only on the next leg. */
  const spent = new Set<string>();
  /** The obstacles reaching within 30 m of the truck, by extent: a kerb's centre can lie far off. */
  const contactsNear = (s: SimSnapshot): ContactQuery =>
    createContactQuery(
      obstacles.filter(
        ({ obb }) =>
          Math.hypot(obb.cx - s.truck.x, obb.cy - s.truck.y) -
            Math.hypot(obb.halfLength, obb.halfWidth) <
          30,
      ),
    );
  const keyOf = (c: Vec2): string => `${Math.round(c.x * 2)},${Math.round(c.y * 2)}`;
  /**
   * How far the leading end gets along the path (m) while `c` stays valid once he signals from it;
   * forward also only as far as it touches nothing, as no rescue backs it out.
   */
  function reach(s: SimSnapshot, l: Leg, c: Vec2): { gain: number; whole: boolean } {
    const at = station(g, s.truck, c);
    const future = ahead(s, l, at, { ...c, heading: facing(s, c) });
    const hits = l.gear === 'D' ? world.contacts : null;
    let last = 0;
    while (
      last < future.length &&
      valid(future[last] ?? s, c, l.gear) &&
      (hits === null || hits(bodyFootprints(p, future[last] ?? s)) === null)
    )
      last++;
    // the stop after the last valid sample takes about three more
    const usable = future[last - 4];
    const gain = usable === undefined ? 0 : (progress(l, usable) - idx) * DS;
    return { gain, whole: last === future.length && future.length > 0 };
  }
  /** The spot near an anchor that lets the vehicle get farthest once he signals from it. */
  function place(s: SimSnapshot, l: Leg): Vec2 | null {
    let best: Vec2 | null = null;
    let bestGain = 0;
    const tried = new Set<string>();
    const consider = (c: Vec2): boolean => {
      const k = keyOf(c);
      if (tried.has(k) || spent.has(k)) return false;
      tried.add(k);
      if (!valid(s, c, l.gear)) return false;
      const { gain, whole } = reach(s, l, c);
      if (whole) {
        best = c;
        return true;
      }
      if (gain > bestGain) [best, bestGain] = [c, gain];
      return gain >= 8;
    };
    for (const a of l.anchors(idx, s)) {
      for (const o of RING) if (consider({ x: a.x + o.x, y: a.y + o.y })) return best;
    }
    if (bestGain < 3) {
      for (const a of l.anchors(idx, s)) {
        for (let r = 4.5; r <= 9; r += 0.75) {
          for (let k = 0; k < 24; k++) {
            const c = {
              x: a.x + r * Math.cos((Math.PI * k) / 12),
              y: a.y + r * Math.sin((Math.PI * k) / 12),
            };
            if (consider(c)) return best;
          }
        }
      }
    }
    return bestGain >= 1.5 ? best : null;
  }
  /**
   * Whether his spot stays valid if he lets the vehicle go on now and calls Halt at the next check,
   * and a Halt from the next check or the one after is readable where he stands when it is due.
   */
  function holds(s: SimSnapshot, l: Leg, at: Station, held: Pose2, step: number): boolean {
    if (spot === null || sign === null) return false;
    const c = spot;
    const read = Math.round(recognitionTime('halt') / DT);
    let ok = true;
    follow(
      s,
      l,
      at,
      held,
      sign,
      pending ? step - shownAt : Infinity,
      2 * HOLD_STEPS,
      240,
      (m, k) => {
        if (k % 15 === 14 && !valid(m, c, l.gear)) ok = false;
        // his held pose, not the planned spot: he stops within the walk's arrival tolerance of it
        if (
          k >= HOLD_STEPS + read - 2 &&
          k < 2 * HOLD_STEPS + read &&
          !canShow(m, { x: held.x, y: held.y, heading: facing(m, held) }, 'halt')
        )
          ok = false;
        return !ok || (k > 2 * HOLD_STEPS + read && m.speed === 0);
      },
    );
    return ok;
  }
  const canShow = (s: SimSnapshot, held: Pose2, next: SignId): boolean => {
    const ok = judge(g, s, held, next, local(s, held));
    return ok.readable && (!MOVEMENT_SIGNS.has(next) || ok.facing);
  };

  /**
   * Steering mode with a trailer: of the plans that show one sign now and perhaps another once it has
   * acted a while, the first sign of the cheapest by rollout on the real pilot over a common horizon.
   * In reverse he holds the articulation himself, so a plan ends on the articulation LQR's cost-to-go
   * with the path's bends ahead; forward, on the leading end's error. Sets when to plan again.
   */
  function planWheel(
    a: Articulation,
    s: SimSnapshot,
    l: Leg,
    at: Station,
    held: Pose2,
    options: readonly SignId[],
    step: number,
  ): SignId | null {
    const goal = l.path.length - 1;
    const ahead = previews.get(l.path) ?? preview(a, l.path);
    previews.set(l.path, ahead);
    const forward = l.gear === 'D';
    const horizon = Math.round((forward ? WHEEL_FORWARD_HORIZON : WHEEL_HORIZON) / DT);
    /** Forward, the cab leads and the combination follows by itself: the leading end's cross-track and heading error. */
    const lead = (ms: SimSnapshot, j: number): number => {
      const q = l.path[j];
      if (!q) return 0;
      const motion = world.policy === 'leadSearch' ? leadMotion(p, ms, 'D') : motionOf(ms, 'D');
      const { e, he } = pathError(q, frontOf(p, ms), motion);
      return e * e + (3 * he) ** 2;
    };
    const leading = (ms: SimSnapshot): Vec2 => (forward ? frontOf(p, ms) : ms.trailerRear);
    type Branch = {
      m: Model;
      due: { readonly step: number; readonly sign: SignId } | null;
      k: number;
      cost: number;
      j: number;
      hit: number;
      /** The leading end and the road wheel at the last sample. */
      was: Vec2;
      wheel: number;
      done: boolean;
    };
    const fork = (b: Branch): Branch => ({ ...b, m: { ...b.m, pilot: b.m.pilot.fork() } });
    const showIn = (b: Branch, x: SignId): void => {
      b.due = { step: b.k + Math.round(recognitionTime(x) / DT) - 1, sign: x };
    };
    const advance = (b: Branch, until: number): void => {
      while (b.k < until && !b.done) {
        let reading: Reading = { kind: 'none' };
        if (b.due?.step === b.k) {
          const x = b.due.sign;
          reading = sideless(b.m.s, at, held, x)
            ? { kind: 'unclear', sign: x }
            : { kind: 'recognised', sign: x, station: at };
          b.due = null;
        }
        stepModel(p, b.m, reading, held);
        b.k += 1;
        if (b.m.failed) {
          b.cost += 1e6;
          b.hit = Math.min(b.hit, b.k);
          b.done = true;
          return;
        }
        if (b.k % 15 !== 0) continue;
        const ms = b.m.s;
        const end = leading(ms);
        const ds = Math.hypot(end.x - b.was.x, end.y - b.was.y);
        const turned = ms.roadWheelAngle - b.wheel;
        b.was = end;
        b.wheel = ms.roadWheelAngle;
        b.j = nearest(l.path, end, b.j);
        const fold = Math.max(0, foldShare(a.p, ms) - WHEEL_FOLD);
        b.cost += WHEEL_FOLD_COST * fold * fold * ds;
        if (forward) b.cost += lead(ms, b.j) * ds;
        else {
          // the LQR's own cost of turning the wheel on the move; at a standstill it turns for free
          if (ds > 0.01) b.cost += (a.rate * turned * turned) / Math.max(ds, 0.05);
          b.cost += quadratic(a.Q, articulationError(a.p, ms, l.path, b.j)) * ds;
        }
        // the driver may refuse a wheel and halt, which the path error alone would not count against it
        if (ms.speed === 0 && b.k > 90) b.cost += STEER_STALL;
        if (contacts(bodyFootprints(p, ms)) !== null) {
          b.cost += 1e5;
          b.hit = Math.min(b.hit, b.k);
        } else if (contacts(grown(ms, WHEEL_CLEAR)) !== null) b.cost += WHEEL_CLEAR_COST * ds;
        if (b.j >= goal) b.done = true;
      }
    };
    /** The articulation LQR's cost-to-go from `ms` at path index `j`. */
    const toGo = (ms: SimSnapshot, j: number): number => {
      const z = articulationError(a.p, ms, l.path, j);
      const rho = ahead.rho[j] ?? [];
      return (
        quadratic(a.P, z) +
        2 * z.reduce((sum, x, i) => sum + x * (rho[i] ?? 0), 0) +
        (ahead.c[j] ?? 0)
      );
    };
    /** The cheapest plan: its first sign, and the one it shows `next` steps on. */
    const best: {
      sign: SignId | null;
      then: SignId | null;
      cost: number;
      hit: number;
      next: number;
    } = { sign: null, then: null, cost: Infinity, hit: Infinity, next: 0 };
    const consider = (b: Branch, first: SignId, then: SignId | null, next: number): void => {
      advance(b, horizon);
      const end = forward ? WHEEL_FORWARD_END * lead(b.m.s, b.j) : toGo(b.m.s, b.j);
      const gain = (b.j - idx) * DS * WHEEL_PROGRESS;
      const cost = (b.cost + end - gain) * (first === sign ? 1 - TRACK_KEEP : 1);
      if (cost < best.cost) Object.assign(best, { sign: first, then, cost, hit: b.hit, next });
    };
    const root: Branch = {
      m: modelFrom(s, pilot),
      due: null,
      k: 0,
      cost: 0,
      j: idx,
      hit: Infinity,
      was: leading(s),
      wheel: s.roadWheelAngle,
      done: false,
    };
    for (const x of options) {
      const first = fork(root);
      const read = x === recognised ? 0 : Math.round(recognitionTime(x) / DT);
      if (read > 0) showIn(first, x);
      advance(first, read);
      consider(fork(first), x, null, read + WHEEL_RECHECK);
      let b = first;
      for (const d of WHEEL_DWELLS) {
        const n = read + Math.round(d / DT);
        b = fork(b);
        advance(b, n);
        for (const y of options) {
          if (y === x) continue;
          const then = fork(b);
          showIn(then, y);
          consider(then, x, y, n);
        }
      }
    }
    doomed = best.cost >= 1e5 && best.hit <= DOOM_WITHIN / DT;
    replanAt = step + best.next;
    // the plan keeps the shown sign and its next one is due now
    return best.next === 0 && best.sign === recognised && best.then !== null
      ? best.then
      : best.sign;
  }

  /** The sign to show now: the best of the straight sign and the showable turns, by rollout cost along the path. */
  function choose(
    s: SimSnapshot,
    l: Leg,
    at: Station,
    held: Pose2,
    S0: SignId,
    step: number,
  ): SignId | null {
    const goal = l.path.length - 1;
    doomed = false;
    replanAt = 0;
    contacts = contactsNear(s);
    const mu = motionOf(s, l.gear);
    const cos = Math.cos(held.heading - mu);
    const left: SignId = cos > 0 ? 'links' : 'rechts';
    const right: SignId = cos > 0 ? 'rechts' : 'links';
    const showable = (x: SignId): boolean => {
      if (x === sign) return true;
      if (!canShow(s, held, x) || sideless(s, at, held, x)) return false;
      const m = modelFrom(s, pilot);
      rollout(p, m, [], Math.round(recognitionTime(x) / DT), at, held, null, () => undefined);
      // the driver judges a sign once it has shown long enough
      const then = { ...held, heading: facing(m.s, held) };
      return canShow(m.s, then, x) && !sideless(m.s, at, then, x);
    };
    // from standstill a turn sign takes Herkommen's gear from his side of the cab axis
    const turnGear = at === 'ahead' ? 'D' : at === 'behind' ? 'R' : null;
    const turnable = !sideless(s, at, held, 'links') && (s.speed !== 0 || turnGear === l.gear);
    const wheels =
      !crosswise(s.truck.heading, held.heading) && (s.speed !== 0 || turnGear === l.gear)
        ? STEER_SIGNS
        : [];
    const turns = (steering ? wheels : turnable ? [left, right] : []).filter(showable);
    if (!showable(S0)) return null;
    // moving, the straight wheel is Gerade whichever side he stands on
    const base = steering && s.speed !== 0 ? 'lenkenGerade' : S0;
    if (steering && base !== S0 && !showable(base)) return null;
    if (art !== null) return planWheel(art, s, l, at, held, [base, ...turns], step);
    if (tracked(l)) {
      // the LQR's cost-to-go once each sign has acted, on the exact model, plus clearance to obstacles
      let best: SignId | null = null;
      let bestCost = Infinity;
      let bestHit = Infinity;
      for (const x of [base, ...turns]) {
        const m = modelFrom(s, pilot);
        let cost = 0;
        let j = idx;
        let hit = Infinity;
        let last = 0;
        const steps = Math.round((recognitionTime(x) + TRACK_HORIZON) / DT);
        rollout(p, m, x === sign ? [] : [{ at: 0, sign: x }], steps, at, held, null, (mm, k) => {
          last = k;
          if (k % 15 !== 0) return undefined;
          j = nearest(l.path, leadingEnd(mm.s, l.gear), j);
          if (contacts(bodyFootprints(p, mm.s)) !== null) {
            cost += 1e5;
            hit = Math.min(hit, k);
          } else if (contacts(grown(mm.s, 0.25)) !== null) cost += 50;
          return j >= goal;
        });
        if (m.failed) {
          cost += 1e6;
          hit = Math.min(hit, last);
        }
        cost += trackCost(p, m.s, l.path, nearest(l.path, m.s.trailerRear, j));
        if (x === sign) cost *= 1 - TRACK_KEEP;
        if (cost < bestCost) [best, bestCost, bestHit] = [x, cost, hit];
      }
      doomed = bestCost >= 1e5 && bestHit <= DOOM_WITHIN / DT;
      return best;
    }
    const candidates: Plan[] = [[{ at: 0, sign: base }]];
    for (const x of turns) {
      for (const tau of [1.2, 2, 3, 5, Infinity]) {
        const plan: { at: number; sign: SignId | null }[] = [{ at: 0, sign: x }];
        if (tau !== Infinity) plan.push({ at: Math.round(tau / DT), sign: base });
        candidates.push(plan);
      }
    }
    let best: Plan | null = null;
    let bestCost = Infinity;
    let bestHit = Infinity;
    for (const plan of candidates) {
      const m = modelFrom(s, pilot);
      let cost = 0;
      let j = idx;
      let first = Infinity;
      let last = 0;
      const keep = plan[0]?.sign === sign;
      const horizon = Math.round((l.gear === 'R' ? world.reverseHorizon : SEARCH_HORIZON) / DT);
      let stalled = 0;
      rollout(p, m, keep ? plan.slice(1) : plan, horizon, at, held, null, (mm, k) => {
        last = k;
        if (k % 15 !== 0) return undefined;
        // the driver may refuse a wheel and halt, which the path error alone would not count against it
        if (steering && mm.s.speed === 0 && k > 90) stalled += 1;
        j = nearest(l.path, leadingEnd(mm.s, l.gear), j);
        const q = l.path[j];
        if (!q) return true;
        const motion =
          world.policy === 'leadSearch' ? leadMotion(p, mm.s, l.gear) : motionOf(mm.s, l.gear);
        const { e, he } = pathError(q, leadingEnd(mm.s, l.gear), motion);
        cost += e * e + (3 * he) ** 2;
        const hit = contacts(bodyFootprints(p, mm.s));
        if (hit !== null) {
          cost += 1e5;
          first = Math.min(first, k);
        } else if (contacts(grown(mm.s, 0.25)) !== null) cost += 50;
        if (j >= goal) cost += 20 * (e * e + (3 * he) ** 2);
        return j >= goal;
      });
      if (m.failed) {
        cost += 1e6;
        first = Math.min(first, last);
      }
      cost += STEER_STALL * stalled;
      const bonus = keep ? 0.05 * cost + 0.05 : 0;
      if (cost - bonus < bestCost) {
        bestCost = cost;
        bestHit = first;
        best = plan;
      }
    }
    doomed = bestCost >= 1e5 && bestHit <= DOOM_WITHIN / DT;
    return best?.[0]?.sign ?? null;
  }

  /**
   * Pull straight forward along the truck heading until the combination is straight, then reverse
   * on a fresh loop-free arc–straight–arc path back onto `l`, as late as it reaches; null without
   * room for either, except in steering mode with a trailer, which then pulls forward anyway.
   */
  function rescue(s: SimSnapshot, l: Leg): Leg[] | null {
    const inside = (q: Vec2, margin: number): boolean =>
      q.x > yard.minX + margin &&
      q.x < yard.maxX - margin &&
      q.y > yard.minY + margin &&
      q.y < yard.maxY - margin;
    // a rig already nearer an obstacle than the clearance pulls forward as long as it touches nothing
    const margin = world.contacts(grown(s, RESCUE_CLEARANCE)) === null ? RESCUE_CLEARANCE : 0;
    const clear = (q: KinematicState): boolean => {
      const front = {
        x: q.x + p.truckFront * Math.cos(q.th0),
        y: q.y + p.truckFront * Math.sin(q.th0),
      };
      return inside(front, 2) && world.contacts(grown(joints(p, q), margin)) === null;
    };
    const q0 = {
      x: s.truck.x,
      y: s.truck.y,
      th0: s.truck.heading,
      th1: s.dolly.heading,
      th2: s.trailer.heading,
    };
    const goal = l.path.length - 1;
    // the latest join is on the final straight, at most `RESCUE_FINAL` from the end
    let last = goal;
    while (
      last > 0 &&
      (goal - last) * DS < RESCUE_FINAL &&
      Math.abs(curvatureAt(l.path, last)) < 1e-3
    )
      last--;
    const joins: number[] = [];
    const earliest = Math.max(0, last - Math.round(RESCUE_REJOIN / DS));
    for (let j = last; j >= earliest; j -= Math.round(RESCUE_REJOIN_STEP / DS)) joins.push(j);
    const fits = (from: Pose2, segments: readonly Segment[]): boolean =>
      arcs(from, segments).every((q) => inside(q, 1));
    // straight first, then further up to the farthest clear distance; the shortest way back wins
    let best: {
      distance: number;
      from: Pose2;
      way: NonNullable<ReturnType<typeof rejoin>>;
    } | null = null;
    const first = straighten(p, q0, RESCUE_STRAIGHT, RESCUE_MAX, clear).distance;
    for (let d = Math.max(first, RESCUE_MIN); d <= RESCUE_MAX + 1e-9; d += RESCUE_STEP) {
      const { distance, state } = straighten(p, q0, -1, d, clear);
      if (distance < RESCUE_MIN) break;
      const rear = joints(p, state).trailerRear;
      const from = { x: rear.x, y: rear.y, heading: state.th2 + Math.PI };
      const way = rejoin(from, l.path, joins, DS, RESCUE_RADIUS, RESCUE_TURN, fits);
      if (
        way !== null &&
        (best === null || distance + way.length < best.distance + best.way.length)
      )
        best = { distance, from, way };
      if (distance < d - 1e-6) break;
    }
    if (best === null) {
      // steering with a trailer: with no way back found, straighten forward and take up the leg again;
      // when that gets under `RESCUE_MIN` (already straight, or blocked), pull forward against the leg's travel
      if (art === null) return null;
      const travel = l.path[idx]?.h ?? s.trailer.heading + Math.PI;
      const ahead =
        first >= RESCUE_MIN
          ? straight(frontOf(p, s), s.truck.heading, first)
          : straight(frontOf(p, s), travel + Math.PI, reachOf(p));
      return [
        {
          gear: 'D',
          path: ahead,
          anchors: (k, now) => [...forwardAnchors(ahead, k), ...behindAnchors(now)],
        },
        l,
      ];
    }
    const { distance, from, way } = best;
    const forward = straight(frontOf(p, s), s.truck.heading, distance);
    const back = [...arcs(from, way.segments), ...l.path.slice(way.join)];
    const end = l.path[goal];
    return [
      {
        gear: 'D',
        path: forward,
        // ahead of the cab, or behind the trailer for Entfernen when the way ahead is short
        anchors: (k, now) => [...forwardAnchors(forward, k), ...behindAnchors(now)],
      },
      {
        gear: 'R',
        path: back,
        // where the planned leg would have him, then beside the new path
        anchors: (k, now) => {
          const q = back[k] ?? back[back.length - 1] ?? end ?? now.trailerRear;
          return [
            ...l.anchors(nearest(l.path, q, 0, l.path.length), now),
            ...reverseAnchors(back, k),
          ];
        },
      },
    ];
  }

  return {
    phase: () => `${phase}:${leg} ${note}`,
    /** Every leg is driven and the vehicle stands at Halt. */
    done: () => leg >= legs.length,
    step({ s, walker, held, reading, step }: View): Act {
      if (s.speed !== 0) movedAt = step;
      if (reading.kind !== 'none') fruitless = false;
      if (reading.kind === 'recognised') {
        if (reading.sign === sign) pending = false;
        recognised = reading.sign;
        if (reading.sign === 'achtung') achtung = true;
      }
      if (reading.kind === 'lost' || reading.kind === 'unclear' || reading.kind === 'inPath') {
        note = `${reading.kind}@${(step / 60).toFixed(1)}`;
        recognised = undefined;
        pending = false;
        sign = null;
        if (phase === 'drive' || phase === 'stopping') {
          phase = 'stopping';
          finishing = false;
        } else if (phase === 'signal') phase = 'place';
      }
      if (leg >= legs.length && world.recover !== null && recoveries < 2) {
        legs.push(...world.recover(s));
        recoveries += 1;
      }
      const l = legs[leg];
      if (!l) return { keys: NO_KEYS, heading: walker.heading, sign: 'halt' };
      const heading = facing(s, walker);
      idx = nearest(l.path, leadingEnd(s, l.gear), idx, phase === 'drive' ? 200 : l.path.length);
      const at = station(g, s.truck, held);
      const S0 = straightSign(l.gear, at);
      const goal = l.path.length - 1;
      const inSight = seen(s, held);

      if (phase === 'stopping') {
        if (sign === null && inSight && s.speed !== 0 && canShow(s, held, 'halt'))
          show('halt', step);
        const done = finishing ? recognised === 'halt' && !pending : !pending;
        if (s.speed === 0 && done) {
          const extra = replan ? rescue(s, l) : null;
          replan = false;
          if (extra !== null) {
            legs.splice(leg + 1, 0, ...extra);
            rescues += 1;
            finishing = true;
            note = `rescue@${(step / 60).toFixed(1)}`;
          }
          if (finishing) {
            leg += 1;
            idx = 0;
            spent.clear();
          }
          finishing = false;
          phase = 'place';
          fruitless = false;
          spot = null;
          show(null, step);
        }
        return { keys: NO_KEYS, heading, sign };
      }

      if (phase === 'place') {
        if (sign !== null && !pending) show(null, step);
        if (step % HOLD_STEPS !== 0 || fruitless) return { keys: NO_KEYS, heading, sign };
        spot = place(s, l);
        if (spot === null) {
          // the vehicle stands, so the same search finds nothing until the driver reads something
          fruitless = true;
          note = `nospot@${(step / 60).toFixed(1)}`;
          return { keys: NO_KEYS, heading, sign };
        }
        const bodies = bodyFootprints(p, s);
        const target = spot;
        way = route(
          walker,
          target,
          (q) =>
            blocking.some((o) => overlaps(o.obb, q, WALKER_RADIUS + 0.15)) ||
            bodies.some((b) => overlaps(b.obb, q, WALKER_RADIUS + 0.3)),
          yard,
        ) ?? [target];
        phase = 'walk';
      }

      if (phase === 'walk') {
        if (sign !== null && !pending) show(null, step);
        const first = way[0] ?? spot ?? walker;
        if (way.length > 1 && Math.hypot(first.x - walker.x, first.y - walker.y) < 0.4) way.shift();
        const target = way[0] ?? first;
        const keys = keysToward(walker, target, true);
        const there =
          way.length <= 1 && Math.hypot(target.x - walker.x, target.y - walker.y) < 0.15;
        const still = Math.hypot(walker.vx, walker.vy) < 0.05;
        if (there && still) phase = 'signal';
        return { keys, heading, sign };
      }

      if (phase === 'signal') {
        if (S0 === null || !inSight || s.speed !== 0) return { keys: NO_KEYS, heading, sign };
        if (Math.hypot(held.x - walker.x, held.y - walker.y) > 0.05)
          return { keys: NO_KEYS, heading, sign };
        const next = achtung ? (choose(s, l, at, held, S0, step) ?? S0) : 'achtung';
        if (!canShow(s, held, next)) {
          // a spot he cannot sign from would be found again at once
          if (spot !== null) spent.add(keyOf(spot));
          phase = 'place';
          return { keys: NO_KEYS, heading, sign };
        }
        show(next, step);
        if (achtung) {
          phase = 'drive';
          cycleFrom = idx;
          cycleAt = step;
        }
        return { keys: NO_KEYS, heading, sign };
      }

      // drive: he stands at his spot
      const togo = (goal - idx) * DS;
      const stance = { sign, age: step - shownAt };
      if (togo < 4 && inSight && canShow(s, held, 'halt')) {
        const m = modelFrom(s, pilot);
        rollout(p, m, [{ at: 0, sign: 'halt' }], 400, at, held, pending ? stance : null, (mm, k) =>
          mm.s.speed === 0 && k > 30 ? true : undefined,
        );
        if (nearest(l.path, leadingEnd(m.s, l.gear), idx) >= goal) {
          show('halt', step);
          phase = 'stopping';
          finishing = true;
          return { keys: NO_KEYS, heading, sign };
        }
      }
      if (
        step % HOLD_STEPS === 0 &&
        inSight &&
        !holds(s, l, at, held, step) &&
        canShow(s, held, 'halt')
      ) {
        note = `abort@${(step / 60).toFixed(1)}`;
        if ((idx - cycleFrom) * DS < 0.5 && spot !== null) spent.add(keyOf(spot));
        show('halt', step);
        phase = 'stopping';
        return { keys: NO_KEYS, heading, sign };
      }
      // at a standstill the wheel is still turning to the sign's: a new sign would restart that
      const turning =
        steering &&
        s.speed === 0 &&
        sign !== null &&
        STEER_SIGNS.includes(sign) &&
        step - shownAt < STEER_DWELL;
      // the driver halts for a wheel that cannot unfold the combination in this gear: pull forward and rejoin
      // with a trailer he may change the sign while it stands, so it counts from when it last moved
      const standing = art === null ? shownAt : Math.max(movedAt, cycleAt);
      const refused =
        steering &&
        s.speed === 0 &&
        sign !== null &&
        MOVEMENT_SIGNS.has(sign) &&
        !pending &&
        step - standing > STEER_REFUSED;
      if (refused && rescues < rescueLimit && inSight && canShow(s, held, 'halt')) {
        note = `refused@${(step / 60).toFixed(1)}`;
        replan = true;
        show('halt', step);
        phase = 'stopping';
        return { keys: NO_KEYS, heading, sign };
      }
      if (S0 !== null && !pending && !turning && inSight && step % 15 === 0 && step >= replanAt) {
        const next = choose(s, l, at, held, S0, step);
        // forward, a path whose end the combination cannot follow is cut short rather than hit
        if (doomed && l.gear === 'D' && togo < CUT_SHORT && canShow(s, held, 'halt')) {
          note = `short@${(step / 60).toFixed(1)}`;
          show('halt', step);
          phase = 'stopping';
          finishing = true;
          return { keys: NO_KEYS, heading, sign };
        }
        if (doomed && l.gear === 'R' && rescues < rescueLimit && canShow(s, held, 'halt')) {
          note = `doomed@${(step / 60).toFixed(1)}`;
          replan = true;
          show('halt', step);
          phase = 'stopping';
          return { keys: NO_KEYS, heading, sign };
        }
        if (next !== null && next !== sign) show(next, step);
      }
      return { keys: NO_KEYS, heading, sign };
    },
  };
}

type Outcome = {
  reached: boolean;
  faults: Partial<Record<EinweiserFault | 'runOver', number>>;
  contacts: number;
  jackknifes: number;
  position: number;
  angle: number;
  time: number;
  phase: string;
  /** A coupling run: the fastest approach the jaw closed at (m/s), null if it never did. */
  couplingSpeed?: number | null;
};

/** Radius (m) of the reverse arc unless a pair's tuning sets one. */
const ARC_RADIUS = 15;

/** A pair's overrides of a leg's geometry and the Einweiser's policy (`PAIR_TUNING`). */
type Tune = Partial<{
  R: number;
  /** How far (m) past the target the reverse runs before the forward leg pulls back onto it. */
  over: number;
  /** Reverse-bay: y (m) of the lane the forward leg ends on. */
  lane: number;
  /** Reverse-bay: radius (m) of the forward leg's lane-change arcs. */
  radius: number;
  /** Slalom: amplitude (m) of the weave the legs follow between the barriers. */
  weave: number;
}>;

type Setup = {
  readonly tune: Tune;
  readonly params: RigParams;
  readonly start: SimSnapshot;
  readonly contacts: ContactQuery;
  readonly startState: StartState;
};

/** What the gate needs from scoring, which einweiser must not import: the tests pass it in. */
export type GateScoring = {
  readonly createRunTracker: (
    exercise: ExerciseDefinition,
    role: Role,
  ) => {
    update(s: SimSnapshot): boolean;
  };
  /** `src/scoring/einweiser.ts`, which the live run and its replay score with. */
  readonly createEinweiserTracker: (
    g: SightGeometry,
    contacts: ContactQuery,
  ) => {
    update(f: {
      readonly before: SimSnapshot;
      readonly after: SimSnapshot;
      readonly held: Pose2;
      readonly moved: number;
      readonly sign: SignId | null;
      readonly inSight: boolean;
      readonly reading: Reading;
    }): void;
    halted(): boolean;
    result(): EinweiserResult;
  };
  readonly targetError: (
    s: SimSnapshot,
    zone: TargetZone,
  ) => { readonly position: number; readonly angle: number };
};

/** One gate case: the scripted Einweiser guiding the AI driver through the exercise. */
export function runGate(
  exerciseId: ExerciseId,
  truckId: TruckId,
  /** Null: the truck solo. */
  trailerId: TrailerId | null,
  { createRunTracker, createEinweiserTracker, targetError }: GateScoring,
  mode: SignallingMode = 'tail',
): Outcome {
  const legsFor = LEGS[exerciseId];
  const coupling = COUPLINGS[exerciseId];
  if (!legsFor && !coupling) throw new Error(`no gate legs for ${exerciseId}`);
  const exercise = exerciseById(exerciseId);
  const run = resolveRun({
    layoutId: exercise.layout,
    exerciseId,
    truckId,
    trailerId,
    role: 'driver',
  });
  const g = sightGeometry(run.truck, run.trailer);
  const occluders = layoutOccluders(run.layout);
  const sim = createSimulation(run.params, run.start, run.contacts);
  const tracker = createRunTracker(exercise, 'einweiser');
  const pilot = createPilot(run.params, mode);
  let s = sim.snapshot();
  const tune: Tune = PAIR_TUNING[`${exerciseId}:${mode}:${truckId}:${trailerId}`] ?? {};
  const setup = (from: SimSnapshot): Setup => ({
    tune,
    params: run.params,
    start: from,
    contacts: run.contacts,
    startState: run.start,
  });
  const world: World = {
    g,
    occluders,
    pilot,
    yard: run.layout.yard,
    contacts: run.contacts,
    obstacles: run.layout.obstacles,
    recover: (now) => recovery(run.params, now, exercise.target.pose, RECOVER[exerciseId] ?? 0),
    policy: POLICY[exerciseId] ?? 'search',
    reverseHorizon: REVERSE_HORIZON[exerciseId] ?? SEARCH_HORIZON,
    mode,
  };
  /**
   * A coupling run in stages: uncoupled, he guides the truck solo (`drivenView`) to `STAND_OFF` short of
   * the eye with the parked trailer among the occluders and contacts, then calls Abstandsverringerung
   * until the jaw closes and Halt; coupled, the tow into the target is an ordinary leg.
   */
  let stage: 'approach' | 'couple' | 'coupled' | 'tow' =
    coupling === undefined ? 'tow' : 'approach';
  const solo = (): ReturnType<typeof scripted> => {
    const view = drivenView(run.params, s);
    const parked = bodyOccluders(g, s)
      .filter((b) => b.body !== 'truck')
      .map(({ obb, height }) => ({ obb, height }));
    const soloWorld: World = {
      ...world,
      g: { ...g, params: view.params, heights: { truck: g.heights.truck ?? 0 } },
      occluders: [...occluders, ...parked],
      contacts: drivenRig(run.params, s, run.contacts, g.jaw).contacts,
      recover: null,
    };
    return scripted(soloWorld, coupling?.approach({ ...setup(view.s), params: view.params }) ?? []);
  };
  let policy = coupling === undefined ? scripted(world, legsFor?.(setup(s)) ?? []) : solo();
  let lastHeading = 0;
  const einweiser = createEinweiserRun({
    g,
    occluders,
    yard: run.layout.yard,
    start: s,
    mode,
    pilot,
  });
  const scored = createEinweiserTracker(g, run.contacts);
  let reading: Reading = { kind: 'none' };
  let reached = false;
  let lastEvent = 0;
  for (let step = 0; step < 60 * 600 && !reached && step - lastEvent < 60 * 60; step++) {
    if (stage === 'coupled' && reading.kind === 'recognised' && reading.sign === 'halt') {
      stage = 'tow';
      policy = scripted(world, coupling?.tow(setup(s)) ?? []);
    }
    let act: Act =
      stage === 'approach' || stage === 'tow'
        ? policy.step({
            s: stage === 'approach' ? drivenView(run.params, s).s : s,
            walker: einweiser.walker(),
            held: einweiser.held(),
            reading,
            step,
          })
        : { keys: NO_KEYS, heading: lastHeading, sign: stage === 'couple' ? 'abstand' : 'halt' };
    if (stage === 'approach' && policy.done()) {
      stage = 'couple';
      act = { ...act, keys: NO_KEYS, sign: 'abstand' };
    }
    lastHeading = act.heading;
    const d = einweiser.step(s, { keys: act.keys, heading: act.heading, pitch: 0, sign: act.sign });
    reading = d.reading;
    if (reading.kind !== 'none') lastEvent = step;
    const before = s;
    s = sim.step(d.control);
    scored.update({
      before,
      after: s,
      held: d.status.held,
      moved: d.moved,
      sign: act.sign,
      inSight: d.perception.inSight,
      reading,
    });
    reached = tracker.update(s) && scored.halted();
    if ((stage === 'approach' || stage === 'couple') && s.hitch?.coupled === true)
      stage = 'coupled';
    if (s.contacts > 0 || s.jackknifes > 0) break;
  }
  const result = scored.result();
  const faults: Partial<Record<EinweiserFault | 'runOver', number>> = Object.fromEntries(
    Object.entries(result.faults).filter(([, n]) => n > 0),
  );
  if (result.runOver) faults.runOver = 1;
  const err = targetError(s, exercise.target);
  return {
    reached,
    faults,
    contacts: s.contacts,
    jackknifes: s.jackknifes,
    position: Math.round(err.position * 100) / 100,
    angle: Math.round(err.angle * 100) / 100,
    time: Math.round(s.time),
    phase:
      (coupling === undefined ? '' : `${stage} `) +
      policy.phase() +
      (s.contact
        ? ` hit ${s.contact.body}@${s.contact.point.x.toFixed(1)},${s.contact.point.y.toFixed(1)}`
        : ''),
    ...(s.hitch === undefined ? {} : { couplingSpeed: s.hitch.couplingSpeed }),
  };
}

/** Beside the path: `ahead` of index `i` along it, `out` to its left. */
const beside = (path: readonly Pt[], i: number, ahead: number, out: number, past = true): Vec2 => {
  const last = path.length - 1;
  const j = past ? i + Math.round(ahead / DS) : Math.min(last, i + Math.round(ahead / DS));
  const q = path[Math.min(last, j)] ?? path[last];
  if (!q) throw new Error('empty path');
  const beyond = Math.max(0, j - last) * DS;
  return {
    x: q.x + beyond * Math.cos(q.h) - out * Math.sin(q.h),
    y: q.y + beyond * Math.sin(q.h) + out * Math.cos(q.h),
  };
};

/** Ahead of the leading end on a forward path: in the windscreen, at several distances. */
const forwardAnchors = (path: readonly Pt[], i: number): Vec2[] => [
  beside(path, i, 12, 0),
  beside(path, i, 18, 0),
  beside(path, i, 24, 0),
  beside(path, i, 15, 4),
  beside(path, i, 15, -4),
  beside(path, i, 9, 0),
];
/** Behind the trailer rear, out to either side. */
const behindAnchors = (s: SimSnapshot): Vec2[] => {
  const [c, n] = [Math.cos(s.trailer.heading), Math.sin(s.trailer.heading)];
  return [3, 6].flatMap((back) =>
    [3.2, -3.2].map((out) => ({
      x: s.trailerRear.x - back * c - out * n,
      y: s.trailerRear.y - back * n + out * c,
    })),
  );
};
/** Ahead of the reversing rear, out to either side. */
const reverseAnchors = (path: readonly Pt[], i: number): Vec2[] => [
  beside(path, i, 10, 3.2, false),
  beside(path, i, 10, -3.2, false),
  beside(path, i, 7, 3.2, false),
  beside(path, i, 7, -3.2, false),
  beside(path, i, 14, 4, false),
  beside(path, i, 14, -4, false),
];

const laneCentre = (LANE.minY + LANE.maxY) / 2;
const barrierSpacing = BARRIER_X[1] - BARRIER_X[0];
const slalomVia = (amplitude = 3): Vec2[] =>
  Array.from({ length: 24 }, (_, i) => {
    const x = 20 + 3 * i;
    return {
      x,
      y: laneCentre + amplitude * Math.cos((Math.PI * (x - BARRIER_X[0])) / barrierSpacing),
    };
  });

/**
 * How the Einweiser picks signs, per exercise (why each: PR #515, reverse-bay's since the side glass
 * of PR #529): the rollout search scored on the body heading, the search scored on the leading end's
 * own direction of motion, or the tracking LQR on reverse legs with the body-heading search forward.
 */
type SignPolicy = 'search' | 'leadSearch' | 'lqr';
const POLICY: Partial<Record<ExerciseId, SignPolicy>> = {
  'dock-ramp': 'lqr',
  'reverse-bay': 'lqr',
  slalom: 'leadSearch',
};
/** How far (s) the search looks ahead. */
const SEARCH_HORIZON = 12;
/** A longer look on the reverse legs, per exercise (PR #515). */
const REVERSE_HORIZON: Partial<Record<ExerciseId, number>> = { slalom: 15 };

/** Room to pull forward along the target axis (m) before reversing onto it again. */
const RECOVER: Partial<Record<ExerciseId, number>> = {
  'straight-reverse': 10,
  'reverse-bay': 10,
  'dock-ramp': 20,
  slalom: 6,
};

/** Pull forward along the target axis, then reverse straight onto the target. */
function recovery(params: RigParams, s: SimSnapshot, target: Pose2, room: number): Leg[] {
  if (room <= 0) return [];
  const u = { x: Math.cos(target.heading), y: Math.sin(target.heading) };
  const along = (q: Vec2): number => (q.x - target.x) * u.x + (q.y - target.y) * u.y;
  const on = (d: number): Vec2 => ({ x: target.x + d * u.x, y: target.y + d * u.y });
  const front = along(frontOf(params, s));
  const rear = along(s.trailerRear);
  const forward = straight(on(front), target.heading, room);
  const reverse = straight(on(rear + room), target.heading + Math.PI, rear + room);
  const reach = reachOf(params);
  return [
    { gear: 'D', path: forward, anchors: (i) => forwardAnchors(forward, i) },
    {
      gear: 'R',
      path: reverse,
      anchors: (i) => [...reverseAnchors(reverse, i), on(rear + room - i * DS + reach + 8)],
    },
  ];
}

const LEGS: Partial<Record<ExerciseId, (setup: Setup) => Leg[]>> = {
  'reverse-corner': ({ params, start, tune }) => {
    const target = exerciseById('reverse-corner').target.pose;
    const R = tune.R ?? ARC_RADIUS;
    const over = tune.over ?? 8;
    const rear = start.trailerRear;
    const reverse = arcs({ x: rear.x, y: rear.y, heading: Math.PI }, [
      { len: rear.x - (target.x + R), k: 0 },
      { len: (R * Math.PI) / 2, k: -1 / R },
      { len: target.y + over - (rear.y + R), k: 0 },
    ]);
    const reach = reachOf(params);
    const forward = straight({ x: target.x, y: target.y + over - reach }, -Math.PI / 2, over);
    return [
      {
        gear: 'R',
        path: reverse,
        anchors: (i) => [
          beside(reverse, i, 10, -3.2, false),
          beside(reverse, i, 10, 3.2, false),
          beside(reverse, i, 7, -3.2, false),
          beside(reverse, i, 7, 3.2, false),
        ],
      },
      {
        gear: 'D',
        path: forward,
        anchors: (i) => [
          beside(forward, i, 10, 0),
          beside(forward, i, 8, 3),
          beside(forward, i, 8, -3),
        ],
      },
    ];
  },
  'reverse-bay': ({ params, start, tune }) => {
    const target = exerciseById('reverse-bay').target.pose;
    const R = tune.R ?? ARC_RADIUS;
    const lane = tune.lane ?? 40;
    const shift = lane - start.truck.y;
    const radius = tune.radius ?? 10;
    const alpha = Math.acos(1 - shift / (2 * radius));
    const front = frontOf(params, start);
    const forward = arcs({ ...front, heading: start.truck.heading }, [
      { len: radius * alpha, k: -1 / radius },
      { len: radius * alpha, k: 1 / radius },
      { len: 16, k: 0 },
    ]);
    const last = forward[forward.length - 1];
    if (!last) throw new Error('no forward leg');
    const reach = reachOf(params);
    const rearX = last.x + reach;
    const reverse = arcs({ x: rearX, y: lane, heading: 0 }, [
      { len: target.x - R - rearX, k: 0 },
      { len: (R * Math.PI) / 2, k: -1 / R },
      { len: lane - R - target.y, k: 0 },
    ]);
    const cab = reach + 8;
    return [
      {
        gear: 'D',
        path: forward,
        anchors: (i) => forwardAnchors(forward, i),
      },
      {
        gear: 'R',
        path: reverse,
        anchors: (i, s) => {
          const mouth = s.trailerRear.y < target.y + 24;
          const side = reverseAnchors(reverse, i);
          const ahead = [beside(reverse, Math.max(0, i - Math.round(cab / DS)), 0, 0)];
          return mouth ? [...ahead, ...side] : [...side, ...ahead];
        },
      },
    ];
  },
  'dock-ramp': ({ params, startState, contacts, tune }) => {
    const target = exerciseById('dock-ramp').target.pose;
    const R = tune.R ?? ARC_RADIUS;
    const REAR_X = 62;
    const out = pursue(
      params,
      startState,
      contacts,
      [
        { x: 66, y: 25 },
        { x: 74, y: 21.5 },
        { x: 120, y: 21.5 },
      ],
      (s) => s.trailerRear.x >= REAR_X,
    );
    const forward = resample(out.map((s) => frontOf(params, s)));
    const end = out[out.length - 1];
    if (!end) throw new Error('no forward leg');
    const rear = end.trailerRear;
    const reverse = arcs({ x: rear.x, y: rear.y, heading: Math.PI }, [
      { len: rear.x - (target.x + R), k: 0 },
      { len: (R * Math.PI) / 2, k: -1 / R },
      { len: target.y - (rear.y + R), k: 0 },
    ]);
    return [
      {
        gear: 'D',
        path: forward,
        anchors: (i) => forwardAnchors(forward, i),
      },
      {
        gear: 'R',
        path: reverse,
        anchors: (i) => reverseAnchors(reverse, i),
      },
    ];
  },
  'straight-reverse': ({ start }) => {
    const path = straight(start.trailerRear, Math.PI, start.trailerRear.x - 10);
    return [
      {
        gear: 'R',
        path,
        anchors: (i) => [
          beside(path, i, 10, -3),
          beside(path, i, 7, -3),
          beside(path, i, 13, -3.5),
        ],
      },
    ];
  },
  slalom: ({ params, startState, contacts, tune }) => {
    const via = slalomVia(tune.weave);
    const waypoint = exerciseById('slalom').waypoint ?? { x: 92, y: 20 };
    const within = (r: number) => (s: SimSnapshot) =>
      Math.hypot(s.truck.x - waypoint.x, s.truck.y - waypoint.y) < r;
    const near = within(1.5);
    const out = pursue(params, startState, contacts, [...via, waypoint], within(2.4));
    const forward = resample(out.map((s) => frontOf(params, s)));
    const target = exerciseById('slalom').target.pose;
    const reach = hasTrailer(params)
      ? params.trailerRearOverhang +
        (hasTurntable(params) ? params.trailerWheelbase : 0) +
        params.drawbar +
        params.couplingOffset
      : params.truckRear;
    const back = pursue(
      params,
      { truck: { x: target.x + reach, y: target.y, heading: 0 } },
      contacts,
      [...via, waypoint],
      near,
    );
    const reverse = resample(back.map((s) => s.trailerRear).reverse());
    return [
      {
        gear: 'D',
        path: forward,
        anchors: (i) => forwardAnchors(forward, i),
      },
      {
        gear: 'R',
        path: reverse,
        anchors: (i) => [
          beside(reverse, i, 5, -3.5),
          beside(reverse, i, 5, 3.5),
          beside(reverse, i, 9, -5),
        ],
      },
    ];
  },
};

/** The jaw stops this far (m) short of the eye before Abstandsverringerung closes it. */
const STAND_OFF = 1.5;

/** A coupling exercise's legs: onto the eye with the truck solo (`drivenView`), then the tow from the coupled snapshot. */
type Coupling = {
  readonly approach: (setup: Setup) => Leg[];
  readonly tow: (setup: Setup) => Leg[];
};
const COUPLINGS: Partial<Record<ExerciseId, Coupling>> = {
  coupling: {
    approach: ({ start }) => {
      const eye = start.hitch?.eye;
      if (eye === undefined) throw new Error('a coupling run starts uncoupled');
      const h = start.truck.heading;
      const { along } = jawOffset(start.coupling, eye, h);
      const path = straight(start.trailerRear, h + Math.PI, along - STAND_OFF);
      // beside the eye on the driver's side, well clear of the gap between the vehicles
      const at = (ahead: number, out: number): Vec2 =>
        toWorld({ ...eye, heading: h }, { x: ahead, y: out });
      return [
        {
          gear: 'R',
          path,
          anchors: () => [at(1, 3.5), at(2, 3.5), at(0, 4), at(3, 4), at(1, 5)],
        },
      ];
    },
    tow: ({ params, start }) => {
      const target = exerciseById('coupling').target.pose;
      const u = { x: Math.cos(target.heading), y: Math.sin(target.heading) };
      const left = (target.x - start.trailerRear.x) * u.x + (target.y - start.trailerRear.y) * u.y;
      const forward = straight(frontOf(params, start), target.heading, left);
      return [{ gear: 'D', path: forward, anchors: (i) => forwardAnchors(forward, i) }];
    },
  },
};

/**
 * Pairs whose legs depart from the default geometry, by `exercise:mode:truck:trailer` (GKW and MzGW, #685;
 * the rigid trailers, #703; the Arocs side glass, #754; the Krone and Hüffermann axle positions, #781): the defaults dead-end in `place`/`walk` for them, and neighbouring values often do too, so
 * re-sweep a value rather than nudge it.
 */
const PAIR_TUNING: Readonly<Record<string, Tune>> = {
  'dock-ramp:steering:man-tgm-18-290-gkw:hueffermann-hpa-24-81-l': { R: 17 },
  'reverse-bay:steering:man-tgm-18-290-mzgw:krone-azw-18': { lane: 36, radius: 9, R: 16 },
  'reverse-bay:steering:man-tgm-18-290-gkw:krone-azw-18': { lane: 38, radius: 11 },
  'reverse-bay:steering:man-tgm-18-290-gkw:hueffermann-hpa-24-81-l': { lane: 36, radius: 11 },
  'reverse-corner:steering:man-tgm-18-290-gkw:krone-azw-18': { R: 18 },
  'reverse-corner:steering:man-tgm-18-290-mzgw:krone-azw-18': { R: 16 },
  'slalom:tail:man-tgm-18-290-gkw:hueffermann-hpa-24-81-l': { weave: 3.4 },
  'slalom:steering:man-tgm-18-290-gkw:krone-azw-18': { weave: 2.7 },
  'slalom:steering:man-tgm-18-290-gkw:hueffermann-hpa-24-81-l': { weave: 2.7 },
  'dock-ramp:steering:man-tgm-18-290-gkw:avs-dw-50-de-15': { R: 18 },
  'dock-ramp:steering:arocs-1835-ak:avs-dw-50-de-15': { R: 18 },
  'dock-ramp:steering:arocs-1835-ak:krone-azw-18': { R: 17 },
  'reverse-bay:steering:arocs-1835-ak:hueffermann-hpa-24-81-l': { lane: 36, radius: 11 },
  'slalom:steering:arocs-1835-ak:avs-dw-50-de-15': { weave: 2.7 },
  'slalom:steering:man-tgm-18-290-mzgw:kaeser-m42-thw': { weave: 2.85 },
  'reverse-corner:steering:man-tgm-18-290-gkw:hueffermann-hpa-24-81-l': { R: 17 },
  'reverse-corner:steering:arocs-1835-ak:krone-azw-18': { R: 16 },
  'slalom:tail:man-tgm-18-290-mzgw:hueffermann-hpa-24-81-l': { weave: 2.7 },
  'reverse-bay:steering:man-tgm-18-290-mzgw:hueffermann-hpa-24-81-l': { R: 16 },
  'slalom:tail:man-tgm-18-290-gkw:krone-azw-18': { weave: 2.85 },
  'reverse-corner:steering:man-tgm-18-290-mzgw:hueffermann-hpa-24-81-l': { R: 16 },
  'slalom:tail:man-tgm-18-290-mzgw:krone-azw-18': { weave: 2.85 },
  'reverse-corner:steering:arocs-1835-ak:hueffermann-hpa-24-81-l': { R: 16 },
  'reverse-bay:steering:man-le-18-280:hueffermann-hpa-24-81-l': { lane: 36, radius: 9 },
  'reverse-bay:steering:man-le-18-280:krone-azw-18': { lane: 38, radius: 11 },
};

/** Exercises that start without a parked trailer: the gate drives them solo and, like the coupling ones, with each trailer. The Einweiser guides none with a swap body. */
const SOLO_EXERCISES = EXERCISE_IDS.filter((id) => {
  const { parkedTrailer, swapBody } = exerciseById(id);
  return parkedTrailer === undefined && swapBody === undefined;
});
const PAIR_EXERCISES = EXERCISE_IDS.filter(
  (id) => SOLO_EXERCISES.includes(id) || COUPLINGS[id] !== undefined,
);
/** Known gate failures, by `exercise:mode:truck:trailer` (`solo` for no trailer): each must still fail. */
const GATE_PINNED: ReadonlySet<string> = new Set<string>();

export type GateCase = {
  readonly name: string;
  readonly exercise: ExerciseId;
  readonly mode: SignallingMode;
  readonly truck: TruckId;
  /** Null: the truck solo. */
  readonly trailer: TrailerId | null;
  readonly pinned: boolean;
};
/** Every exercise with every truck and trailer and solo, in both signalling modes; the exercise varies fastest so each slice mixes them. */
const GATE_CASES: readonly GateCase[] = SIGNALLING_MODES.flatMap((mode) =>
  trucks.flatMap(({ id: truck }) =>
    [...trailers.map((r) => r.id), null].flatMap((trailer) =>
      (trailer === null ? SOLO_EXERCISES : PAIR_EXERCISES).map((exercise) => ({
        name: `${exercise} (${mode}): ${truck} ${trailer === null ? 'solo' : `with ${trailer}`}`,
        exercise,
        mode,
        truck,
        trailer,
        pinned: GATE_PINNED.has(`${exercise}:${mode}:${truck}:${trailer ?? 'solo'}`),
      })),
    ),
  ),
);
/**
 * The cases of the slice file at `url` (`import.meta.url`) among the file `names` beside it: vitest runs a
 * file's cases one after another, so the gate runs as `gate-slice-<i>.test.ts` files that split every case
 * between them, and CI shards those across jobs. Adding a slice file splits the cases finer.
 */
export function gateSlice(url: string, names: readonly string[]): GateCase[] {
  const index = (name: string): number => Number(/gate-slice-(\d+)\.test\.ts$/.exec(name)?.[1]);
  const slices = names
    .map(index)
    .filter(Number.isInteger)
    .sort((a, b) => a - b);
  const slice = index(url);
  if (!slices.every((n, k) => n === k) || !slices.includes(slice))
    throw new Error(`gate slices must be numbered 0 to ${String(slices.length - 1)}: ${url}`);
  return GATE_CASES.filter((_, k) => k % slices.length === slice);
}
/** A case runs for minutes of sim time: well past vitest's default timeout. */
export const GATE_TIMEOUT = 300_000;
/** A passing case; the tests compare the whole outcome so a failure prints `phase`, `position` and `angle`. */
const GATE_PASS = { reached: true, faults: {}, contacts: 0, jackknifes: 0 } as const;

/** Runs `c` and returns what a pass must equal: a coupling run must also have closed the jaw gently. */
export function judgeGate(
  c: GateCase,
  scoring: GateScoring & { readonly COUPLING_SPEED: number },
): { actual: object; expected: object } {
  const outcome = runGate(c.exercise, c.truck, c.trailer, scoring, c.mode);
  if (COUPLINGS[c.exercise] === undefined)
    return { actual: outcome, expected: { ...outcome, ...GATE_PASS } };
  const gentle = (outcome.couplingSpeed ?? Infinity) <= scoring.COUPLING_SPEED;
  return { actual: { ...outcome, gentle }, expected: { ...outcome, ...GATE_PASS, gentle: true } };
}
export const GATE_HINT =
  'the gate Einweiser no longer guides this pair: its LEGS and POLICY (gate-harness.ts) are tuned to the vehicle params, the sight geometry, the layouts and the driver, so a change to any of them can need a retune';
