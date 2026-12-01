import { readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createEinweiserTracker } from '../scoring/einweiser';
import * as score from '../scoring/score';
import { GATE_HINT, GATE_TIMEOUT, gateSlice, judgeGate } from './gate-harness';

for (const c of gateSlice(import.meta.url, readdirSync(new URL('.', import.meta.url)))) {
  it(
    c.name,
    () => {
      const { actual, expected } = judgeGate(c, { ...score, createEinweiserTracker });
      if (c.pinned) expect(actual).not.toEqual(expected);
      else expect(actual, GATE_HINT).toEqual(expected);
    },
    GATE_TIMEOUT,
  );
}
