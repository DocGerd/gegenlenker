import { describe, expect, it } from 'vitest';
import { SIGNALLING_MODES } from '../contracts/einweiser';
import { createEinweiserTracker } from '../scoring/einweiser';
import * as score from '../scoring/score';
import { GATE_HINT, GATE_PAIRS, GATE_PASS, GATE_TIMEOUT, runGate } from './gate-harness';

// known failures (#645): a fix makes them fail here, so unpin them then
const KNOWN_FAILURES = new Set([
  'steering man-le-18-280 krone-azw-18',
  'steering man-le-18-280 hueffermann-hpa-24-81-l',
  'steering arocs-1835-ak krone-azw-18',
  'steering arocs-1835-ak hueffermann-hpa-24-81-l',
]);

describe.each(SIGNALLING_MODES)('slalom gate (%s)', (mode) => {
  for (const { truck, trailer } of GATE_PAIRS) {
    const test = KNOWN_FAILURES.has(`${mode} ${truck} ${trailer}`) ? it.fails : it;
    test(
      `${truck} with ${trailer}`,
      () => {
        const outcome = runGate(
          'slalom',
          truck,
          trailer,
          { ...score, createEinweiserTracker },
          mode,
        );
        expect(outcome, GATE_HINT).toEqual({ ...outcome, ...GATE_PASS });
      },
      GATE_TIMEOUT,
    );
  }
});
