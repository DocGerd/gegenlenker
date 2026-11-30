import { describe, expect, it } from 'vitest';
import { SIGNALLING_MODES } from '../contracts/einweiser';
import { createEinweiserTracker } from '../scoring/einweiser';
import * as score from '../scoring/score';
import {
  GATE_HINT,
  GATE_PAIRS,
  GATE_PASS,
  GATE_TIMEOUT,
  gateUntuned,
  runGate,
} from './gate-harness';

describe.each(SIGNALLING_MODES)('slalom gate (%s)', (mode) => {
  it.each(GATE_PAIRS)(
    '$truck with $trailer',
    ({ truck, trailer }) => {
      const outcome = runGate('slalom', truck, trailer, { ...score, createEinweiserTracker }, mode);
      if (gateUntuned('slalom', mode, truck, trailer)) {
        expect(outcome).not.toEqual({ ...outcome, ...GATE_PASS });
      } else {
        expect(outcome, GATE_HINT).toEqual({ ...outcome, ...GATE_PASS });
      }
    },
    GATE_TIMEOUT,
  );
});
