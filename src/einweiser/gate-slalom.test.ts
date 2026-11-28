import { describe, expect, it } from 'vitest';
import { SIGNALLING_MODES } from '../contracts/einweiser';
import { createEinweiserTracker } from '../scoring/einweiser';
import * as score from '../scoring/score';
import { GATE_HINT, GATE_PAIRS, GATE_PASS, GATE_TIMEOUT, runGate } from './gate-harness';

// known failures (#645): they must still miss the pass bar, so a fix turns them red and is unpinned then
const KNOWN_FAILURES = new Set([
  'steering man-le-18-280 krone-azw-18',
  'steering man-le-18-280 hueffermann-hpa-24-81-l',
  'steering arocs-1835-ak krone-azw-18',
  'steering arocs-1835-ak hueffermann-hpa-24-81-l',
]);

describe.each(SIGNALLING_MODES)('slalom gate (%s)', (mode) => {
  for (const { truck, trailer } of GATE_PAIRS) {
    const pinned = KNOWN_FAILURES.has(`${mode} ${truck} ${trailer}`);
    it(
      `${truck} with ${trailer}`,
      () => {
        const outcome = runGate(
          'slalom',
          truck,
          trailer,
          { ...score, createEinweiserTracker },
          mode,
        );
        const pass = { ...outcome, ...GATE_PASS };
        if (pinned) expect(outcome, 'guided now: unpin it (#645)').not.toEqual(pass);
        else expect(outcome, GATE_HINT).toEqual(pass);
      },
      GATE_TIMEOUT,
    );
  }
});
