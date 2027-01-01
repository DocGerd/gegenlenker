import type {
  ExerciseDefinition,
  Role,
  RunResult,
  TargetZone,
  Tolerances,
} from '../contracts/exercise';
import type { LightingMode } from '../contracts/render';
import {
  SWAP_FAULTS,
  type ControlVector,
  type SimSnapshot,
  type SwapFaults,
} from '../contracts/sim';
import type { TrailerId, TruckId } from '../contracts/vehicle';
import { wrapAngle } from '../sim/angle';
import { NO_FAULTS, skippedAny } from '../sim/checklist';
import { DT } from '../sim/constants';

export const WAYPOINT_RADIUS = 3; // m, truck rear axle to waypoint

export const STOPPED_SPEED = 0.05; // m/s

/** Hashed whole into the data fingerprint; order is part of the fingerprint. */
export const SCORING_THRESHOLDS = { WAYPOINT_RADIUS, STOPPED_SPEED } as const;

/** A coupling that closes faster than this (m/s) is a hard one. */
export const COUPLING_SPEED = 0.3;
/** The jaw's distance from the eye (m) at which the truck has left the uncoupled trailer. */
export const DRIVE_AWAY = 3;
/** Hashed into the fingerprint of a run that couples only, after `SCORING_THRESHOLDS`. */
export const COUPLING_THRESHOLDS = { COUPLING_SPEED, DRIVE_AWAY } as const;

/** The trailer's distance (m) from the body it set down at which it has pulled clear. */
export const SWAP_CLEAR = 1;
/** For the fingerprint of a swap-body run only, after `SCORING_THRESHOLDS`. */
export const SWAP_THRESHOLDS = { SWAP_CLEAR } as const;
const NO_SWAP_FAULTS: SwapFaults = { unlocked: 0, legsDown: 0, notLevel: 0 };

/** Judged on the swap body where the run has one, which stays behind once set down; else on the trailer. */
export function targetError(s: SimSnapshot, zone: TargetZone): { position: number; angle: number } {
  const rear = s.swap?.body ?? s.trailerRear;
  const { heading } = s.swap?.body ?? s.trailer;
  return {
    position: Math.hypot(rear.x - zone.pose.x, rear.y - zone.pose.y),
    angle: (Math.abs(wrapAngle(heading - zone.pose.heading)) * 180) / Math.PI,
  };
}

/** The pass rule per criterion, shared by the live tracker and the debrief. */
export function withinTolerance(
  error: { position: number; angle: number },
  tolerances: Tolerances,
): { position: boolean; angle: boolean } {
  return {
    position: error.position <= tolerances.position,
    angle: error.angle <= tolerances.angle,
  };
}

function inTolerance(s: SimSnapshot, exercise: ExerciseDefinition): boolean {
  const ok = withinTolerance(targetError(s, exercise.target), exercise.tolerances);
  return ok.position && ok.angle;
}

function stoppedInTarget(s: SimSnapshot, exercise: ExerciseDefinition): boolean {
  return Math.abs(s.speed) < STOPPED_SPEED && inTolerance(s, exercise);
}

/**
 * `away`: no cue (turn point pending or far from the target); `outside`: near the target but beyond a tolerance;
 * `inside`: the trailer is in tolerance, and `GoalCue.tasks` says what is left: in a driver's coupling run
 * uncoupling and driving away, else the stop that ends the run. A coupling run cues only once coupled; guided
 * by the Einweiser, only while coupled, and stopping coupled inside ends it. A procedure run that skipped a
 * step can no longer reach the target: it ends at tow-off (`RunTracker.ended`) and cues nothing. A swap-body
 * run does the same, and cues a pick-up only once the body is carried.
 */
export type GoalState = 'away' | 'outside' | 'inside';

/** A condition of reaching the target. The Einweiser's run ends on a stop after a recognised `halt`. */
export type GoalTask =
  | 'couple'
  | 'checks'
  | 'waypoint'
  | 'position'
  | 'angle'
  | 'uncouple'
  | 'driveAway'
  | 'swapPickup'
  | 'swapSetdown'
  | 'clear'
  | 'level'
  | 'stop'
  | 'halt';

/** The conditions of `exercise`'s run in `role`, in the order a run meets them; the stop comes last. */
export function goalTasks(exercise: ExerciseDefinition, role: Role = 'driver'): GoalTask[] {
  const couples = exercise.parkedTrailer !== undefined;
  const driver = role === 'driver';
  const swap = exercise.swapBody?.task;
  const tasks: GoalTask[] = [];
  if (swap === 'pickUp') tasks.push('swapPickup');
  if (couples) tasks.push('couple');
  if (couples && driver && exercise.procedure !== undefined) tasks.push('checks');
  if (exercise.waypoint !== null) tasks.push('waypoint');
  tasks.push('position', 'angle');
  if (couples && driver) tasks.push('uncouple', 'driveAway');
  if (swap === 'setDown') tasks.push('swapSetdown', 'clear', 'level');
  tasks.push(driver ? 'stop' : 'halt');
  return tasks;
}

/**
 * Display data behind `GoalState`: the distance to the target in metres (`targetError`), which criterion
 * holds, and whether each of `goalTasks` holds. The stop holds only with all the others, so all hold
 * exactly when the run reaches the target.
 */
export type GoalCue = {
  state: GoalState;
  distance: number;
  positionOk: boolean;
  angleOk: boolean;
  tasks: readonly { readonly task: GoalTask; readonly done: boolean }[];
  /** The truck stands, whatever else is open: a step to take at a standstill can be named. */
  stopped?: boolean;
};

export type RunTracker = {
  update(s: SimSnapshot): boolean;
  /** The run is over short of the target: a driver's procedure or swap-body run drove off with a step skipped. */
  ended(s: SimSnapshot): boolean;
  goal(s: SimSnapshot): GoalState;
  /** `halted`: the Einweiser's latest reading was a recognised Halt (`EinweiserTracker.halted`); the driver's role ignores it. */
  goalCue(s: SimSnapshot, halted?: boolean): GoalCue;
  waypointVisited(): boolean;
};

/** A coupling run's trailer counts once it was coupled, then uncoupled, and the truck has driven away. */
export function leftTrailer(s: SimSnapshot): boolean {
  const hitch = s.hitch;
  if (hitch === undefined || hitch.coupled || hitch.couplingSpeed === null) return false;
  return Math.hypot(s.coupling.x - hitch.eye.x, s.coupling.y - hitch.eye.y) >= DRIVE_AWAY;
}

/** The body is carried with every step done, or stands with the trailer clear of it and back at ride height. */
function swapDone(s: SimSnapshot, task: 'pickUp' | 'setDown'): boolean {
  const swap = s.swap;
  if (swap === undefined || swap.height !== 'ride') return false;
  return task === 'pickUp'
    ? swap.carried && swap.locked && !swap.legsDown
    : !swap.carried && swap.clear >= SWAP_CLEAR;
}

/**
 * The Einweiser guides a coupling run's trailer into the target coupled: there is no uncoupling to call. A
 * driver's procedure run reaches it only with no walk-round step skipped, a swap-body run only with its
 * task done and no step skipped.
 */
export function createRunTracker(exercise: ExerciseDefinition, role: Role = 'driver'): RunTracker {
  const waypoint = exercise.waypoint;
  let waypointVisited = waypoint === null;
  const couples = exercise.parkedTrailer !== undefined;
  const tows = couples && role === 'einweiser';
  const strict = couples && !tows && exercise.procedure !== undefined;
  const coupled = (s: SimSnapshot): boolean => s.hitch?.coupled === true;
  const swap = exercise.swapBody?.task;
  const skipped = (s: SimSnapshot): boolean => {
    if (swap !== undefined) return SWAP_FAULTS.some((fault) => (s.swap?.faults[fault] ?? 0) > 0);
    return strict && skippedAny(s.hitch?.faults ?? NO_FAULTS);
  };
  const left = (s: SimSnapshot): boolean => {
    if (swap !== undefined) return swapDone(s, swap) && !skipped(s);
    return !couples || (tows ? coupled(s) : leftTrailer(s) && !skipped(s));
  };
  const tasks = goalTasks(exercise, role);
  const cue = (s: SimSnapshot, halted = true): GoalCue => {
    const error = targetError(s, exercise.target);
    const ok = withinTolerance(error, exercise.tolerances);
    let state: GoalState = 'away';
    // a coupling run cues the towed trailer, and the dropped one
    const hitch = s.hitch;
    const once = hitch !== undefined && hitch.couplingSpeed !== null;
    const waiting =
      swap === undefined
        ? couples && (!once || skipped(s) || (tows && !coupled(s)))
        : skipped(s) || (swap === 'pickUp' && s.swap?.carried !== true);
    if (waypointVisited && !waiting) {
      if (ok.position && ok.angle) state = 'inside';
      else if (error.position <= exercise.target.length) state = 'outside';
    }
    // the parked trailer's pose counts only once the truck has coupled to it, the standing body's once it is carried
    const brought =
      swap === 'pickUp' ? s.swap?.carried === true : !couples || (tows ? coupled(s) : once);
    const holds = (task: GoalTask): boolean => {
      switch (task) {
        case 'couple':
          return brought;
        case 'checks':
          // coupled, the steps after coupling are done (or were at tow-off); uncoupled, none was skipped
          return once && !skipped(s) && (!coupled(s) || hitch.next === 'uncouple');
        case 'waypoint':
          return waypointVisited;
        case 'position':
          return brought && ok.position;
        case 'angle':
          return brought && ok.angle;
        case 'uncouple':
          return once && !coupled(s);
        case 'driveAway':
          return leftTrailer(s);
        case 'swapPickup':
          return swapDone(s, 'pickUp');
        case 'swapSetdown':
          return s.swap?.carried === false;
        case 'clear':
          return s.swap?.carried === false && s.swap.clear >= SWAP_CLEAR;
        case 'level':
          // ride height before the set-down is no step done
          return s.swap?.carried === false && s.swap.height === 'ride';
        case 'stop':
          return Math.abs(s.speed) < STOPPED_SPEED;
        case 'halt':
          return Math.abs(s.speed) < STOPPED_SPEED && halted;
      }
    };
    const held = tasks.map((task) => holds(task));
    const rest = held.slice(0, -1).every(Boolean);
    return {
      state,
      distance: error.position,
      positionOk: ok.position,
      angleOk: ok.angle,
      tasks: tasks.map((task, i) => ({
        task,
        done: held[i] === true && (i < held.length - 1 || rest),
      })),
      stopped: Math.abs(s.speed) < STOPPED_SPEED,
    };
  };
  return {
    update(s) {
      if (
        !waypointVisited &&
        waypoint !== null &&
        Math.hypot(s.truck.x - waypoint.x, s.truck.y - waypoint.y) <= WAYPOINT_RADIUS
      ) {
        waypointVisited = true;
      }
      return waypointVisited && left(s) && stoppedInTarget(s, exercise);
    },
    ended: skipped,
    goal: (s) => cue(s).state,
    goalCue: cue,
    waypointVisited: () => waypointVisited,
  };
}

/** The run clock and the assisted flag start with the first input that can move the vehicle. */
export const isDrivingInput = (c: ControlVector): boolean => c.gear !== 'P' || c.lever > 0;

/** Run seconds at `step`: the same float expression as `runResult`'s `time` (snapshot time is `step * DT`), so both screens round alike. */
export const runSeconds = (step: number, startStep: number): number =>
  Math.max(0, step * DT - startStep * DT);

/** `reached` and `waypointVisited` come from the `RunTracker`: the snapshot alone cannot know the waypoint; `startTime` is the sim time of the first driving input. */
export function runResult(
  s: SimSnapshot,
  exercise: ExerciseDefinition,
  truckId: TruckId,
  trailerId: TrailerId | null,
  reached: boolean,
  waypointVisited: boolean,
  assisted: boolean,
  startTime: number,
  lighting: LightingMode,
  mirrorsOnly: boolean,
): RunResult {
  const e = targetError(s, exercise.target);
  return {
    exerciseId: exercise.id,
    truckId,
    trailerId,
    reached,
    assisted,
    lighting,
    mirrorsOnly,
    waypointMissed: exercise.waypoint !== null && !waypointVisited,
    positionError: e.position,
    angleError: e.angle,
    contacts: s.contacts,
    ...(s.softContacts === undefined ? {} : { softContacts: s.softContacts }),
    jackknifes: s.jackknifes,
    directionChanges: s.directionChanges,
    time: s.time - startTime,
    ...(exercise.parkedTrailer === undefined
      ? {}
      : {
          coupling: {
            speed: s.hitch?.couplingSpeed ?? null,
            left: leftTrailer(s),
            faults: s.hitch?.faults ?? NO_FAULTS,
          },
        }),
    ...(exercise.swapBody === undefined
      ? {}
      : {
          swap: {
            done: swapDone(s, exercise.swapBody.task),
            faults: s.swap?.faults ?? NO_SWAP_FAULTS,
          },
        }),
  };
}
