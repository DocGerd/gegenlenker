import type { Sight } from '../contracts/einweiser';
import type { MirrorId } from '../contracts/vehicle';
import type { MessageKey } from '../i18n/en';

/** What the sight cue says (`docs/einweiser-spike.md` §3.6). */
export type SightCue = 'halted' | 'cutBack' | 'unclear' | 'coupled' | 'direct' | MirrorId | 'none';

/** Which of several paths the cue names: direct sight, then the mirror showing him largest. */
const MIRROR_ORDER: readonly MirrorId[] = [
  'mirrorLeft',
  'mirrorRight',
  'wideLeft',
  'wideRight',
  'close',
  'front',
];

/**
 * `refusal`: the driver halted or cut a steering sign's wheel back, `unclear`: it just met a sign it could
 * not read, `coupled`: the jaw just closed on the eye; each outranks the next and how it sees him, but none
 * losing him.
 */
export function sightCue(
  sight: Sight,
  unclear: boolean,
  refusal: 'halted' | 'cutBack' | null,
  coupled = false,
): SightCue {
  const mirror = MIRROR_ORDER.find((m) => sight.mirrors.includes(m));
  if (!sight.direct && mirror === undefined) return 'none';
  if (refusal !== null) return refusal;
  if (unclear) return 'unclear';
  if (coupled) return 'coupled';
  return sight.direct ? 'direct' : (mirror ?? 'none');
}

export const SIGHT_CUE_KEY: Readonly<Record<SightCue, MessageKey>> = {
  halted: 'sightHalted',
  cutBack: 'sightCutBack',
  unclear: 'sightUnclear',
  coupled: 'sightCoupled',
  direct: 'sightDirect',
  mirrorLeft: 'sightMirrorLeft',
  mirrorRight: 'sightMirrorRight',
  wideLeft: 'sightWideLeft',
  wideRight: 'sightWideRight',
  close: 'sightClose',
  front: 'sightFront',
  none: 'sightNone',
};
