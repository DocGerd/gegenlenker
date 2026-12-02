import type { HitchState } from '../contracts/sim';

/**
 * A restart asks first once the run has progress: the run clock has started (`RunStepper.startTime`), or a
 * coupling step was taken at a standstill (the hitch differs from the start's), which the clock never sees.
 */
export function restartAsks(
  clockStart: number | null,
  hitch: HitchState | undefined,
  startHitch: HitchState | undefined,
): boolean {
  if (clockStart !== null) return true;
  if (hitch === undefined || startHitch === undefined) return false;
  return (
    hitch.coupled !== startHitch.coupled ||
    hitch.jawOpen !== startHitch.jawOpen ||
    hitch.checked !== startHitch.checked ||
    hitch.connected !== startHitch.connected
  );
}
