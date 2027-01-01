import { describe, expect, it } from 'vitest';
import type { HitchState, SwapState } from '../contracts/sim';
import { restartAsks } from './restart-gate';

const parked: HitchState = {
  coupled: false,
  eye: { x: 0, y: 0 },
  eyeHeight: 0.5,
  jawOpen: true,
  strike: null,
  couplingSpeed: null,
  checked: false,
  connected: false,
  next: null,
  faults: { unchecked: 0, unconnected: 0 },
};

const swap: SwapState = {
  body: { x: 0, y: 0, heading: 0 },
  carried: false,
  under: false,
  seated: false,
  height: 'ride',
  locked: false,
  legsDown: true,
  clear: 12,
  strike: null,
  next: 'lower',
  faults: { unlocked: 0, legsDown: 0, notLevel: 0 },
};

describe('restartAsks', () => {
  it('restarts at once before the run clock starts and nothing was done', () => {
    expect(restartAsks(null, undefined, undefined)).toBe(false);
    expect(restartAsks(null, parked, parked)).toBe(false);
  });

  it('asks once the clock has started, also at sim time 0', () => {
    expect(restartAsks(0, undefined, undefined)).toBe(true);
    expect(restartAsks(3.25, parked, parked)).toBe(true);
  });

  it('asks after a coupling step at a standstill, with the clock still null', () => {
    expect(restartAsks(null, { ...parked, checked: true }, parked)).toBe(true);
    expect(restartAsks(null, { ...parked, connected: true }, parked)).toBe(true);
    expect(restartAsks(null, { ...parked, coupled: true, jawOpen: false }, parked)).toBe(true);
  });

  it('asks after a swap-body step at a standstill, with the clock still null', () => {
    const asks = (now: SwapState): boolean => restartAsks(null, undefined, undefined, now, swap);
    expect(asks({ ...swap })).toBe(false);
    expect(asks({ ...swap, height: 'low' })).toBe(true);
    expect(asks({ ...swap, locked: true })).toBe(true);
    expect(asks({ ...swap, legsDown: false })).toBe(true);
  });
});
