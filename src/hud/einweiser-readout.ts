import type { Sight, SignId } from '../contracts/einweiser';
import { t } from '../i18n/i18n';
import { SIGN_NAME } from '../i18n/sign-names';
import { sightCueBox, type Insets } from '../render/viewports';
import type { Rect } from '../contracts/render';
import { setHidden } from './dom';
import { SIGHT_CUE_KEY, sightCue, type SightCue } from './sight-cue';

export type EinweiserHud = {
  readonly sign: SignId | null;
  readonly sight: Sight;
  /** The driver just met a sign it could not read. */
  readonly unclear: boolean;
  /** The driver halted, or cut a steering sign's wheel back (a moment after it did). */
  readonly refusal: 'halted' | 'cutBack' | null;
  /** The jaw just closed on the drawbar eye. */
  readonly coupled: boolean;
};

export type EinweiserReadout = {
  /** The cue's corner in the cockpit view `c`; a no-op in the driver's role. */
  placeCue(c: Rect, insets: Insets): void;
  set(state: EinweiserHud | null): void;
  setMouseLocked(locked: boolean): void;
};

/** The Einweiser's sign bar, sight cue and look hint; each element is absent in the driver's role. */
export function createEinweiserReadout(hud: HTMLElement): EinweiserReadout {
  const sightBox = hud.querySelector<HTMLElement>('[data-hud="sight"]');
  const sightText = hud.querySelector<HTMLElement>('[data-hud="sightText"]');
  const signName = hud.querySelector<HTMLElement>('[data-hud="signName"]');
  const lockHint = hud.querySelector<HTMLElement>('[data-hud="lockHint"]');
  const slots = [...hud.querySelectorAll<HTMLElement>('[data-sign]')];

  let shownSign: SignId | null = null;
  let shownCue: SightCue | null = null;
  /** Marks `sign`'s slot and names it beside the bar. */
  const showSign = (sign: SignId | null): void => {
    shownSign = sign;
    if (signName !== null) signName.textContent = t(sign === null ? 'signNone' : SIGN_NAME[sign]);
    for (const slot of slots) {
      if (slot.dataset['sign'] === sign) slot.setAttribute('aria-current', 'true');
      else slot.removeAttribute('aria-current');
    }
  };
  showSign(null);

  return {
    placeCue(c, insets) {
      if (sightBox === null) return;
      // in the cockpit element's frame
      const box = sightCueBox(c, insets);
      sightBox.style.left = `${box.x - c.x}px`;
      sightBox.style.top = `${box.y - c.y}px`;
    },
    set(state) {
      if (signName === null) return;
      const sign = state?.sign ?? null;
      if (sign !== shownSign) showSign(sign);
      const cue =
        state === null ? null : sightCue(state.sight, state.unclear, state.refusal, state.coupled);
      if (cue === shownCue || sightBox === null || sightText === null) return;
      shownCue = cue;
      setHidden(sightBox, cue === null);
      if (cue === null) return;
      sightText.textContent = t(SIGHT_CUE_KEY[cue]);
      const warns = cue === 'none' || cue === 'unclear' || cue === 'cutBack' || cue === 'halted';
      sightBox.dataset['sight'] = warns ? cue : 'seen';
    },
    setMouseLocked(locked) {
      if (lockHint !== null) setHidden(lockHint, !locked);
    },
  };
}
