import type { HitchState, SwapState } from '../contracts/sim';

/**
 * A restart asks first once the run has progress: the run clock has started (`RunStepper.startTime`), or a
 * coupling or swap-body step was taken at a standstill (the state differs from the start's), which the clock
 * never sees.
 */
export function restartAsks(
  clockStart: number | null,
  hitch: HitchState | undefined,
  startHitch: HitchState | undefined,
  swap?: SwapState,
  startSwap?: SwapState,
): boolean {
  if (clockStart !== null) return true;
  if (swap !== undefined && startSwap !== undefined) {
    return (
      swap.height !== startSwap.height ||
      swap.carried !== startSwap.carried ||
      swap.locked !== startSwap.locked ||
      swap.legsDown !== startSwap.legsDown
    );
  }
  if (hitch === undefined || startHitch === undefined) return false;
  return (
    hitch.coupled !== startHitch.coupled ||
    hitch.jawOpen !== startHitch.jawOpen ||
    hitch.checked !== startHitch.checked ||
    hitch.connected !== startHitch.connected
  );
}
