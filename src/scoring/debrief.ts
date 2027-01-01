import {
  EINWEISER_FAULTS,
  type EinweiserFault,
  type EinweiserResult,
} from '../contracts/einweiser';
import type { ExerciseDefinition, RunResult, Tolerances } from '../contracts/exercise';
import { COUPLING_FAULTS, SWAP_FAULTS, type CouplingFault, type SwapFault } from '../contracts/sim';
import { skippedAny } from '../sim/checklist';
import { withinTolerance } from './score';

export type Criterion = {
  readonly id: 'position' | 'angle';
  readonly passed: boolean;
};

export function criteria(r: RunResult, tolerances: Tolerances): readonly Criterion[] {
  const ok = withinTolerance({ position: r.positionError, angle: r.angleError }, tolerances);
  return [
    { id: 'position', passed: ok.position },
    { id: 'angle', passed: ok.angle },
  ];
}

/** Position, angle and waypoint were fine and the run still failed: it ended while the vehicle moved. */
export function endedMoving(r: RunResult, tolerances: Tolerances): boolean {
  return !r.reached && !r.waypointMissed && criteria(r, tolerances).every((c) => c.passed);
}

/** The walk-round steps a coupling run skipped, a line per kind: the driver's only, as the Einweiser's driver tows off without them. */
export const stepLines = (r: RunResult): readonly { fault: CouplingFault; count: number }[] => {
  const faults = r.einweiser === undefined ? r.coupling?.faults : undefined;
  return faults === undefined
    ? []
    : COUPLING_FAULTS.map((fault) => ({ fault, count: faults[fault] }));
};

/** The steps a swap-body run drove off without, a line per kind. */
export const swapLines = ({ swap }: RunResult): readonly { fault: SwapFault; count: number }[] =>
  swap === undefined ? [] : SWAP_FAULTS.map((fault) => ({ fault, count: swap.faults[fault] }));

/** A driver's run of a procedure exercise that missed its target for a skipped step. */
export const stepsSkipped = (
  r: RunResult,
  exercise: Pick<ExerciseDefinition, 'procedure'>,
): boolean =>
  !r.reached &&
  exercise.procedure !== undefined &&
  r.einweiser === undefined &&
  r.coupling !== undefined &&
  skippedAny(r.coupling.faults);

export type Deltas = Readonly<
  Record<
    'positionError' | 'angleError' | 'contacts' | 'jackknifes' | 'directionChanges' | 'time',
    number
  >
>;

/** Run minus best: negative is better for every measure. Null unless both reached the target. */
export function deltasToBest(r: RunResult, best: RunResult): Deltas | null {
  if (!r.reached || !best.reached) return null;
  return {
    positionError: r.positionError - best.positionError,
    angleError: r.angleError - best.angleError,
    contacts: r.contacts - best.contacts,
    jackknifes: r.jackknifes - best.jackknifes,
    directionChanges: r.directionChanges - best.directionChanges,
    time: r.time - best.time,
  };
}

/**
 * What binds an Einweiser fault (`docs/einweiser-spike.md` §4): DGUV Vorschrift 70 §46(2) (stay in the
 * driver's sight; he stops when he loses it), §40(2) (no one between the vehicles while the truck backs onto
 * an automatic coupling), ASR A1.3 Nr. 5.7 (signs easy to give and to recognise), or the trainer's own
 * convention where no source sets a rule.
 */
export type FaultBasis = 'dguv70' | 'dguv70Coupling' | 'asr' | 'trainer';

export const FAULT_BASIS: Readonly<Record<EinweiserFault, FaultBasis>> = {
  inPath: 'trainer',
  tooClose: 'trainer',
  outOfSight: 'dguv70',
  signOutOfSight: 'dguv70',
  unclear: 'asr',
  lateHalt: 'trainer',
  noAchtung: 'trainer',
};

export type FaultLine = {
  readonly fault: EinweiserFault;
  readonly count: number;
  readonly basis: FaultBasis;
  /** The `inPath` incidents of the uncoupled approach to the eye. */
  readonly coupling?: true;
};

/**
 * One line per fault kind, in contract order, zero counts included; in a run that `couples`, `inPath` splits
 * into the uncoupled approach to the eye, which §40(2) covers, and the rest.
 */
export const faultLines = (e: EinweiserResult, couples = false): readonly FaultLine[] =>
  EINWEISER_FAULTS.flatMap((fault): FaultLine[] => {
    const line = { fault, count: e.faults[fault], basis: FAULT_BASIS[fault] };
    if (!couples || fault !== 'inPath') return [line];
    const approach = e.inPathCoupling ?? 0;
    return [
      { fault, count: approach, basis: 'dguv70Coupling', coupling: true },
      { ...line, count: line.count - approach },
    ];
  });
