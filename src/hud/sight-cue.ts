import type { Sight } from '../contracts/einweiser';
import type { MirrorId } from '../contracts/vehicle';
import type { MessageKey } from '../i18n/en';

/** What the sight cue says (`docs/einweiser-spike.md` §3.6). */
export type SightCue = 'halted' | 'cutBack' | 'unclear' | 'direct' | MirrorId | 'none';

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
 * not read; both outrank how it sees him, but not losing him.
 */
export function sightCue(
  sight: Sight,
  unclear: boolean,
  refusal: 'halted' | 'cutBack' | null,
): SightCue {
  const mirror = MIRROR_ORDER.find((m) => sight.mirrors.includes(m));
  if (!sight.direct && mirror === undefined) return 'none';
  if (refusal !== null) return refusal;
  if (unclear) return 'unclear';
  return sight.direct ? 'direct' : (mirror ?? 'none');
}

export const SIGHT_CUE_KEY: Readonly<Record<SightCue, MessageKey>> = {
  halted: 'sightHalted',
  cutBack: 'sightCutBack',
  unclear: 'sightUnclear',
  direct: 'sightDirect',
  mirrorLeft: 'sightMirrorLeft',
  mirrorRight: 'sightMirrorRight',
  wideLeft: 'sightWideLeft',
  wideRight: 'sightWideRight',
  close: 'sightClose',
  front: 'sightFront',
  none: 'sightNone',
};
