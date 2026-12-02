import { describe, expect, it } from 'vitest';
import type { HitchState } from '../contracts/sim';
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
});
