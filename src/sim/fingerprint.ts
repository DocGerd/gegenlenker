import type { ExerciseDefinition } from '../contracts/exercise';
import type { Obstacle } from '../contracts/layout';
import type { JawCatch, Pose2, StartState } from '../contracts/sim';
import type { RigParams } from '../contracts/vehicle';
import { SIM_CONSTANTS } from './constants';
import { CLEAR_DISTANCE } from './swap';

// Bump when simulation, collision or scoring behaviour changes, so stored runs and replays of old
// behaviour are dropped. Not for which result is kept as the best (`recordBest`): a run's outcome is unchanged.
export const SIM_REVISION = 5;

// Bump when the coupling's catch, funnel, strikes or walk-round steps change behaviour: only runs that
// couple hash it (`jaw`), so every other stored run is kept.
export const COUPLING_REVISION = 4;

// Bump when the swap body's steps, guide tunnel, strikes or faults change behaviour: only runs with one hash it (`swap`).
export const SWAP_REVISION = 1;

/** What `JSON.stringify` keeps as is: a `Set`, a function or `undefined` would hash as `{}` or not at all. */
export type JsonData =
  number | string | boolean | null | readonly JsonData[] | { readonly [key: string]: JsonData };

export type RunData = {
  readonly params: RigParams;
  readonly obstacles: readonly Obstacle[];
  readonly start: Pose2;
  readonly exercise: ExerciseDefinition | null;
  /** Scoring thresholds and what else scoring reads, passed in so the sim layer does not depend on scoring. */
  readonly scoring: { readonly [key: string]: JsonData };
  /** Present exactly for a run that couples. */
  readonly jaw?: JawCatch;
  /** Present exactly for a run with a swap body. */
  readonly swap?: NonNullable<StartState['swap']>;
};

/**
 * FNV-1a over what a run's path and score depend on, so stored runs from other data can be told apart.
 * Visual-only content (markings, surfaces, obstacle ids, heights and kinds) is left out; obstacle order
 * is hashed, since the first contact in list order is the one reported, and so is which obstacles are soft
 * or docks.
 */
export function dataFingerprint({
  params,
  obstacles,
  start,
  exercise,
  scoring,
  jaw,
  swap,
}: RunData): string {
  const text = JSON.stringify([
    SIM_REVISION,
    params,
    obstacles.map(({ obb, soft, dock }) => [
      obb.cx,
      obb.cy,
      obb.halfLength,
      obb.halfWidth,
      obb.heading,
      soft === true,
      dock === true,
    ]),
    start,
    exercise && [
      exercise.target,
      exercise.tolerances,
      exercise.waypoint,
      ...(exercise.startArticulation === undefined ? [] : [exercise.startArticulation]),
      ...(exercise.parkedTrailer === undefined ? [] : [{ parkedTrailer: exercise.parkedTrailer }]),
      ...(exercise.procedure === undefined ? [] : [{ procedure: exercise.procedure }]),
    ],
    SIM_CONSTANTS,
    scoring,
    ...(jaw === undefined ? [] : [{ COUPLING_REVISION, ...jaw }]),
    ...(swap === undefined ? [] : [{ SWAP_REVISION, CLEAR_DISTANCE, ...swap }]),
  ]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
