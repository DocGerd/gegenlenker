import type { EinweiserResult, SignallingMode, SignId } from './einweiser';
import type { LayoutId, Marking, Obstacle } from './layout';
import type { LightingMode } from './render';
import type { CouplingFaults, InputChange, ParkedTrailer, Pose2, SwapFaults, Vec2 } from './sim';
import type { TrailerId, TruckId } from './vehicle';
/** Curriculum order, easiest first; the menu lists them in this order (`content.test.ts` pins it). */
export const EXERCISE_IDS = [
  'straight-reverse',
  'reverse-bay',
  'reverse-corner',
  'coupling',
  'coupling-offcentre',
  'coupling-angled',
  'coupling-procedure',
  'swap-pickup',
  'swap-setdown',
  'dock-ramp',
  'slalom',
] as const;
export type ExerciseId = (typeof EXERCISE_IDS)[number];
/** pose: rear-end centre and heading of the trailer (solo: the truck) at the goal; the drawn zone extends `length` along pose.heading. */
export type TargetZone = {
  readonly pose: Pose2;
  readonly length: number;
  readonly width: number;
};
export type Tolerances = {
  readonly position: number; // m
  readonly angle: number; // degrees
};
/** Radians, signed as `couplingAngle` and `turntableAngle` in the snapshot. */
export type StartArticulation = {
  readonly coupling: number;
  readonly turntable: number;
};
export type ExerciseDefinition = {
  readonly id: ExerciseId;
  readonly layout: LayoutId;
  readonly start: Pose2;
  /** The combination starts bent; absent means straight. */
  readonly startArticulation?: StartArticulation;
  /** The truck starts solo before this trailer, couples to it and leaves it in the target; a driver run with a trailer only. */
  readonly parkedTrailer?: ParkedTrailer;
  /**
   * The walk-round at the coupling is part of the exercise: the jaw starts closed, the eye `eyeLow` m below
   * it, and a driver's run reaches the target only with no step skipped. Needs `parkedTrailer`.
   */
  readonly procedure?: { readonly eyeLow: number };
  /** Picks up the swap body standing with its rear-end centre at `body`, or sets down the one carried. */
  readonly swapBody?:
    { readonly task: 'pickUp'; readonly body: Pose2 } | { readonly task: 'setDown' };
  readonly target: TargetZone;
  readonly tolerances: Tolerances;
  readonly waypoint: Vec2 | null;
  readonly obstacles: readonly Obstacle[];
  readonly markings: readonly Marking[];
};
export type RunResult = {
  readonly exerciseId: ExerciseId;
  readonly truckId: TruckId;
  /** Null: the truck solo. */
  readonly trailerId: TrailerId | null;
  readonly reached: boolean;
  /** Any aid was on while the run drove. */
  readonly assisted: boolean;
  /** Bests rank apart per lighting, like `assisted`. */
  readonly lighting: LightingMode;
  /** Driven without the top-down view; ranks apart too. */
  readonly mirrorsOnly: boolean;
  /** The exercise has a waypoint the run never came within range of. */
  readonly waypointMissed: boolean;
  readonly positionError: number;
  readonly angleError: number;
  readonly contacts: number;
  /** Of `contacts`, the soft obstacles touched (`SimSnapshot.softContacts`); absent while none. */
  readonly softContacts?: number;
  readonly jackknifes: number;
  readonly directionChanges: number;
  readonly time: number;
  /** Present exactly for an Einweiser run. */
  readonly einweiser?: EinweiserResult;
  /**
   * Present exactly for an exercise with a parked trailer: the fastest approach a coupling closed at (m/s),
   * null if none did, whether the run ended with the trailer uncoupled and the truck driven away, and the
   * walk-round steps skipped before towing off.
   */
  readonly coupling?: {
    readonly speed: number | null;
    readonly left: boolean;
    readonly faults: CouplingFaults;
  };
  /** Present exactly for an exercise with a `swapBody`: whether its task was completed, and the steps skipped. */
  readonly swap?: { readonly done: boolean; readonly faults: SwapFaults };
};
export type BestResults = Readonly<Record<string, RunResult>>;
export const ROLES = ['driver', 'einweiser'] as const;
export type Role = (typeof ROLES)[number];
/** The Einweiser's held pose (`docs/einweiser-spike.md` §5): metres and radians in the sim plane. */
export type EinweiserSample = {
  readonly step: number;
  readonly x: number;
  readonly y: number;
  readonly heading: number;
  readonly pitch: number;
};
/** Change-only. Replays derive the Einweiser's view and faults from it; the logged controls alone drive the vehicle. */
export type EinweiserTrack = {
  /** A log from before the modes parses as `'tail'`. */
  readonly mode: SignallingMode;
  readonly samples: readonly EinweiserSample[];
  readonly signs: readonly { readonly step: number; readonly sign: SignId | null }[];
};
export type InputLog = {
  readonly version: 5;
  readonly role: Role;
  /** Present exactly when `role` is `'einweiser'`. */
  readonly einweiser?: EinweiserTrack;
  readonly layoutId: LayoutId;
  readonly exerciseId: ExerciseId | null;
  readonly truckId: TruckId;
  /** Null: the truck solo. */
  readonly trailerId: TrailerId | null;
  readonly lighting: LightingMode;
  readonly mirrorsOnly: boolean;
  readonly steps: number;
  readonly changes: readonly InputChange[];
};
