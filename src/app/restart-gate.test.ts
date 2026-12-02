import { describe, expect, it } from 'vitest';
import { restartAsks } from './restart-gate';

describe('restartAsks', () => {
  it('restarts at once before the run clock starts', () => {
    expect(restartAsks(null)).toBe(false);
  });

  it('asks once the clock has started, also at sim time 0', () => {
    expect(restartAsks(0)).toBe(true);
    expect(restartAsks(3.25)).toBe(true);
  });
});
