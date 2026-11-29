import type { CouplingFaults, HitchState, HitchStep } from '../contracts/sim';

/**
 * The walk-round at the coupling (RO★50 class): uncoupled, open the coupling and set the eye to the
 * jaw's height; coupled, check the indicator pin and connect the lines before pulling forward; at the
 * drop, uncouple. A step is done at a standstill; the sim takes each one where its state allows it.
 */
export type Checklist = Pick<HitchState, 'checked' | 'connected' | 'faults'> & {
  /** The coupled truck has pulled forward since the jaw closed: the steps after coupling are over. */
  readonly towed: boolean;
};

export const NO_FAULTS: CouplingFaults = { unchecked: 0, unconnected: 0 };

/** The jaw just closed or opened: nothing after coupling is done yet. */
export const freshChecklist = (faults: CouplingFaults = NO_FAULTS): Checklist => ({
  checked: false,
  connected: false,
  towed: false,
  faults,
});

/** Pulling forward coupled: the first time since the jaw closed, each step not done is a fault. */
export function towOff(c: Checklist): Checklist {
  if (c.towed) return c;
  const { unchecked, unconnected } = c.faults;
  return {
    ...c,
    towed: true,
    faults: {
      unchecked: unchecked + (c.checked ? 0 : 1),
      unconnected: unconnected + (c.connected ? 0 : 1),
    },
  };
}

export const skippedAny = (faults: CouplingFaults): boolean =>
  faults.unchecked > 0 || faults.unconnected > 0;

/** The eye's height the adjuster gives: the jaw's, within `range` of where the eye was parked. */
export const adjustedEye = (jawHeight: number, rest: number, range: number): number =>
  Math.min(rest + range, Math.max(rest - range, jawHeight));

/** The step the checklist waits for; null where there is none. `eyeTarget` is `adjustedEye`. */
export function nextStep(
  { coupled, jawOpen, eyeHeight }: Pick<HitchState, 'coupled' | 'jawOpen' | 'eyeHeight'>,
  c: Checklist,
  eyeTarget: number,
): HitchStep | null {
  if (!coupled) {
    if (!jawOpen) return 'open';
    return eyeHeight === eyeTarget ? null : 'height';
  }
  if (!c.towed && !c.checked) return 'check';
  if (!c.towed && !c.connected) return 'connect';
  return 'uncouple';
}
