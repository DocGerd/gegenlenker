import { describe, expect, it } from 'vitest';
import type { ParkedTrailer, SimSnapshot, SwapState, SwapStrike } from '../contracts/sim';
import { createSimulation } from '../sim/simulation';
import { trailerById, truckById } from '../vehicles/registry';
import { resolveCombination, resolveCoupling } from '../vehicles/resolve';
import { toastFor } from './toast';

const truck = truckById('man-le-18-280');
const trailer = trailerById('krone-azw-18');
const params = resolveCombination(truck, trailer);
const jaw = resolveCoupling(truck, trailer);

/** Reverses straight onto the eye until the truck stops. */
function struck(trailerAt: Partial<ParkedTrailer>, jawOpen = true): SimSnapshot {
  const sim = createSimulation(
    params,
    {
      truck: { x: 1 + params.couplingOffset, y: 0, heading: 0 },
      parked: {
        trailer: { eye: { x: 0, y: 0 }, heading: 0, turntable: 0, ...trailerAt },
        jaw,
        jawOpen,
      },
    },
    () => null,
  );
  let s = sim.snapshot();
  for (let i = 0; i < 2000 && s.blocked === null; i++)
    s = sim.step({ steer: 0, lever: 0.2, brake: false, gear: 'R' });
  return s;
}

describe('a struck eye', () => {
  it.each([
    ['too high', struck({ eyeHeight: jaw.height + 2 * jaw.rise }), 'blockedEyeHigh'],
    ['too low', struck({ eyeHeight: jaw.height - 2 * jaw.rise }), 'blockedEyeLow'],
    ['on a closed jaw', struck({}, false), 'blockedJawClosed'],
  ] as const)('%s names the strike to the driver and to the Einweiser', (_, s, key) => {
    expect(toastFor(s, null, true, true)).toEqual({ key, level: 'danger' });
    expect(toastFor(s, null, true, false)).toEqual({ key: `${key}Guide`, level: 'danger' });
  });

  it('leaves a contact without a strike as it was', () => {
    const s = struck({}, false);
    if (s.hitch === undefined) throw new Error('a hitch expected');
    expect(toastFor({ ...s, hitch: { ...s.hitch, strike: null } }, null, true, true)).toEqual({
      key: 'blockedContactSelf',
      level: 'danger',
    });
  });
});

describe('a struck swap body', () => {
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
  const still = createSimulation(
    params,
    { truck: { x: 0, y: 0, heading: 0 }, couplingAngle: 0, turntableAngle: 0 },
    () => null,
  ).snapshot();
  const at = (strike: SwapStrike | null): SimSnapshot => ({
    ...still,
    blocked: 'contact',
    contact: { body: 'trailer', point: { x: 0, y: 0 }, self: false },
    swap: { ...swap, strike },
  });

  it.each([
    ['notLowered', 'blockedNotLowered'],
    ['offCentre', 'blockedOffCentre'],
    ['leg', 'blockedLeg'],
    ['hardStop', 'blockedHardStop'],
  ] as const)('%s is named', (strike, key) => {
    expect(toastFor(at(strike), null, true, true)).toEqual({ key, level: 'danger' });
  });

  it('leaves any other contact as it was', () => {
    expect(toastFor(at(null), null, true, true)?.key).toBe('blockedContactTrailer');
  });
});
