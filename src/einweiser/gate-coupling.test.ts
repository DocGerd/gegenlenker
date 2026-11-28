import { describe, expect, it } from 'vitest';
import { SIGNALLING_MODES } from '../contracts/einweiser';
import { createEinweiserTracker } from '../scoring/einweiser';
import * as score from '../scoring/score';
import { GATE_HINT, GATE_PAIRS, GATE_PASS, GATE_TIMEOUT, runGate } from './gate-harness';

describe.each(SIGNALLING_MODES)('coupling gate (%s)', (mode) => {
  it.each(GATE_PAIRS)(
    '$truck with $trailer',
    ({ truck, trailer }) => {
      const outcome = runGate(
        'coupling',
        truck,
        trailer,
        { ...score, createEinweiserTracker },
        mode,
      );
      // the jaw closed, and not hard
      const speed = outcome.couplingSpeed ?? Infinity;
      const gentle = speed <= score.COUPLING_SPEED;
      expect({ ...outcome, gentle }, GATE_HINT).toEqual({ ...outcome, ...GATE_PASS, gentle: true });
    },
    GATE_TIMEOUT,
  );
});
