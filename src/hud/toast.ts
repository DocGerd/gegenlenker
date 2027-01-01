import type { BlockReason, BodyId, SimSnapshot, Strike, SwapStrike } from '../contracts/sim';
import type { MessageKey } from '../i18n/en';
import { t } from '../i18n/i18n';
import type { Ahead } from '../sim/predict';
import { setHidden } from './dom';

const CONTACT_KEY: Record<BodyId, MessageKey> = {
  truck: 'blockedContactTruck',
  drawbar: 'blockedContactDrawbar',
  trailer: 'blockedContactTrailer',
};

function contactKey(contact: SimSnapshot['contact']): MessageKey {
  if (contact === null) return 'blockedContactTruck';
  return contact.self ? 'blockedContactSelf' : CONTACT_KEY[contact.body];
}

const BLOCKED_KEY: Record<Exclude<BlockReason, 'contact'>, MessageKey> = {
  coupling: 'blockedCoupling',
  turntable: 'blockedTurntable',
};

const STRIKE_KEY: Record<Strike, MessageKey> = {
  eyeHigh: 'blockedEyeHigh',
  eyeLow: 'blockedEyeLow',
  jawClosed: 'blockedJawClosed',
};

const SWAP_STRIKE_KEY: Record<SwapStrike, MessageKey> = {
  notLowered: 'blockedNotLowered',
  offCentre: 'blockedOffCentre',
  leg: 'blockedLeg',
  hardStop: 'blockedHardStop',
};

/** The Einweiser cannot drive: a blocked vehicle's advice to him is to signal the other direction. */
const GUIDE_KEY: Partial<Record<MessageKey, MessageKey>> = {
  blockedContactTruck: 'blockedContactTruckGuide',
  blockedContactDrawbar: 'blockedContactDrawbarGuide',
  blockedContactTrailer: 'blockedContactTrailerGuide',
  blockedContactSelf: 'blockedContactSelfGuide',
  blockedCoupling: 'blockedCouplingGuide',
  blockedTurntable: 'blockedTurntableGuide',
  blockedEyeHigh: 'blockedEyeHighGuide',
  blockedEyeLow: 'blockedEyeLowGuide',
  blockedJawClosed: 'blockedJawClosedGuide',
};

const blockedKey = (key: MessageKey, driver: boolean): MessageKey =>
  driver ? key : (GUIDE_KEY[key] ?? key);

export type ToastLevel = 'warn' | 'danger';

/** Two stages: a predicted contact or limit stop warns, a blocked vehicle states what stopped it. */
export function toastFor(
  s: SimSnapshot,
  ahead: Ahead,
  started: boolean,
  driver: boolean,
): { key: MessageKey; level: ToastLevel } | null {
  const swapStrike = s.swap?.strike ?? null;
  if (swapStrike !== null) return { key: SWAP_STRIKE_KEY[swapStrike], level: 'danger' };
  if (s.blocked === 'contact') {
    const strike = s.hitch?.strike ?? null;
    return {
      key: blockedKey(strike === null ? contactKey(s.contact) : STRIKE_KEY[strike], driver),
      level: 'danger',
    };
  }
  if (s.blocked !== null)
    return { key: blockedKey(BLOCKED_KEY[s.blocked], driver), level: 'danger' };
  if (ahead === 'contact') return { key: 'contactAhead', level: 'warn' };
  if (ahead === 'limit') return { key: 'limitAhead', level: 'warn' };
  // From the start until the first gear; later, a raised lever in P would move the truck off on shifting.
  return driver && s.control.gear === 'P' && (!started || s.control.lever > 0)
    ? { key: 'selectGear', level: 'warn' }
    : null;
}

export type Toast = {
  /** Shows `warning`, or hides the toast on null; the DOM is touched only where the key changed. */
  show(warning: { key: MessageKey; level: ToastLevel } | null): void;
};

export function createToast(el: HTMLElement): Toast {
  let shownKey: MessageKey | null = null;
  return {
    show(warning) {
      const key = warning?.key ?? null;
      if (key === shownKey) return;
      shownKey = key;
      if (warning) {
        el.textContent = t(warning.key);
        el.dataset['level'] = warning.level;
      }
      setHidden(el, warning === null);
    },
  };
}
