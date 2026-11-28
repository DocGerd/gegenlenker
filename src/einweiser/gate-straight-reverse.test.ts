import { describe, expect, it } from 'vitest';
import { SIGNALLING_MODES } from '../contracts/einweiser';
import { createEinweiserTracker } from '../scoring/einweiser';
import * as score from '../scoring/score';
import { GATE_HINT, GATE_PAIRS, GATE_PASS, GATE_TIMEOUT, runGate } from './gate-harness';

describe.each(SIGNALLING_MODES)('straight-reverse gate (%s)', (mode) => {
  it.each(GATE_PAIRS)(
    '$truck with $trailer',
    ({ truck, trailer }) => {
      const outcome = runGate(
        'straight-reverse',
        truck,
        trailer,
        {
          ...score,
          createEinweiserTracker,
        },
        mode,
      );
      expect(outcome, GATE_HINT).toEqual({ ...outcome, ...GATE_PASS });
    },
    GATE_TIMEOUT,
  );
});
