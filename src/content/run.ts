import type { ExerciseDefinition, StartArticulation } from '../contracts/exercise';
import type { ResolvedLayout } from '../contracts/layout';
import type { ContactQuery, ParkedTrailer, StartState } from '../contracts/sim';
import {
  hasTrailer,
  type RigParams,
  type TrailerSpec,
  type TruckSpec,
  type VehicleParams,
} from '../contracts/vehicle';
import { einweiserScoring } from '../einweiser/fingerprint';
import { COUPLING_THRESHOLDS, SCORING_THRESHOLDS } from '../scoring/score';
import { createContactQuery } from '../sim/collision';
import { dataFingerprint, type RunData } from '../sim/fingerprint';
import type { RunIds } from '../sim/replay';
import { trailerById, truckById } from '../vehicles/registry';
import { resolveCoupling, resolveRig } from '../vehicles/resolve';
import { swapParamsOf } from '../vehicles/swap-body';
import { exerciseById, layouts } from './registry';
import { resolveLayout } from './resolve-layout';
import { yardSwap } from './yard-swap';

export type ResolvedRun = {
  readonly truck: TruckSpec;
  /** Null: the truck solo. */
  readonly trailer: TrailerSpec | null;
  readonly params: RigParams;
  readonly layout: ResolvedLayout;
  readonly exercise: ExerciseDefinition | null;
  readonly start: StartState;
  readonly contacts: ContactQuery;
  /** Identifies the data the run is simulated on, so stored runs match only that data. */
  readonly fingerprint: string;
};

/**
 * A rigid trailer has no turntable: its body stands in line with the drawbar, so an exercise's turntable
 * bend starts at the coupling, and its parked body is not swung off the drawbar. Turntable trailers
 * start as the exercise has it.
 */
export function startBend(trailer: TrailerSpec, bend: StartArticulation): StartArticulation {
  return trailer.joint === 'rigid'
    ? { coupling: bend.coupling + bend.turntable, turntable: 0 }
    : bend;
}

export const parkedAs = (trailer: TrailerSpec, parked: ParkedTrailer): ParkedTrailer =>
  trailer.joint === 'rigid' ? { ...parked, turntable: 0 } : parked;

/** The swap body an exercise starts with, standing or carried. */
function swapStart(
  { swapBody }: ExerciseDefinition,
  trailer: TrailerSpec | null,
): StartState['swap'] {
  if (swapBody === undefined) return undefined;
  const params = trailer === null ? null : swapParamsOf(trailer.id);
  if (params === null) throw new Error('a swap-body run has a trailer that carries one');
  return { params, body: swapBody.task === 'pickUp' ? swapBody.body : null };
}

/** The single place that turns a run's ids into what drive, replay and storage simulate and hash. */
export function resolveRun(ids: RunIds): ResolvedRun {
  const truck = truckById(ids.truckId);
  const trailer = ids.trailerId === null ? null : trailerById(ids.trailerId);
  const params = resolveRig(truck, trailer);
  const exercise = ids.exerciseId === null ? null : exerciseById(ids.exerciseId);
  const layout = resolveLayout(layouts[ids.layoutId], exercise);
  const pose = exercise?.start ?? layouts[ids.layoutId].start;
  const articulation = trailer === null ? undefined : exercise?.startArticulation;
  const bend =
    trailer === null || articulation === undefined ? undefined : startBend(trailer, articulation);
  const parked = exercise?.parkedTrailer;
  if (parked !== undefined && trailer === null) throw new Error('a coupling run has a trailer');
  const jaw =
    parked === undefined || trailer === null ? undefined : resolveCoupling(truck, trailer);
  let start: StartState =
    bend === undefined
      ? { truck: pose }
      : { truck: pose, couplingAngle: bend.coupling, turntableAngle: bend.turntable };
  const procedure = exercise?.procedure;
  if (parked !== undefined && trailer !== null && jaw !== undefined) {
    start = {
      ...start,
      parked:
        procedure === undefined
          ? { trailer: parkedAs(trailer, parked), jaw }
          : {
              trailer: { ...parkedAs(trailer, parked), eyeHeight: jaw.height - procedure.eyeLow },
              jaw,
              jawOpen: false,
            },
    };
  }
  const swap =
    exercise === null
      ? yardSwap(layouts[ids.layoutId], trailer, ids.role)
      : swapStart(exercise, trailer);
  if (swap !== undefined) start = { ...start, swap };
  // Driver runs hash exactly the driver thresholds, so their stored runs keep their fingerprints.
  let scoring: RunData['scoring'] =
    ids.role === 'einweiser'
      ? { ...SCORING_THRESHOLDS, ...einweiserScoring(truck, trailer, layout) }
      : SCORING_THRESHOLDS;
  if (parked !== undefined) scoring = { ...scoring, ...COUPLING_THRESHOLDS };
  return {
    truck,
    trailer,
    params,
    layout,
    exercise,
    start,
    contacts: createContactQuery(layout.obstacles),
    fingerprint: dataFingerprint({
      params,
      obstacles: layout.obstacles,
      start: pose,
      exercise,
      scoring,
      ...(jaw === undefined ? {} : { jaw }),
      ...(swap === undefined ? {} : { swap }),
    }),
  };
}

/** A run of the truck with its trailer. */
export type PairedRun = ResolvedRun & {
  readonly trailer: TrailerSpec;
  readonly params: VehicleParams;
};

export function pairedRun(ids: RunIds): PairedRun {
  const run = resolveRun(ids);
  const { trailer, params } = run;
  if (trailer === null || !hasTrailer(params)) throw new Error('a paired run has a trailer');
  return { ...run, trailer, params };
}
