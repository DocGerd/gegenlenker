import type { SimSnapshot } from '../contracts/sim';
import { formatNumber, formatSeconds } from '../i18n/i18n';

/** How long a counter stays highlighted before it fades. */
const BUMP_MS = 250;

export type Counters = {
  update(s: SimSnapshot): void;
  setRunTime(seconds: number): void;
  dispose(): void;
};

/** The exercise counters; each element is absent where the markup lacks it (free yard, solo truck). */
export function createCounters(hud: HTMLElement): Counters {
  const counter = (name: string): HTMLElement | null =>
    hud.querySelector<HTMLElement>(`[data-hud="${name}"]`);
  const contactsEl = counter('contacts');
  const jackknifesEl = counter('jackknifes');
  const directionEl = counter('directionChanges');
  const timeEl = counter('time');

  // Last written values; update() compares these before touching the DOM.
  let shownContacts = -1;
  let shownJackknifes = -1;
  let shownDirection = -1;
  let shownTime = '';
  const bumps = new Map<HTMLElement, number>();
  /** Flashes a counter that just grew; its CSS transition fades it back. */
  const bump = (el: HTMLElement): void => {
    clearTimeout(bumps.get(el));
    el.classList.add('bumped');
    bumps.set(
      el,
      window.setTimeout(() => {
        el.classList.remove('bumped');
        bumps.delete(el);
      }, BUMP_MS),
    );
  };

  return {
    update(s) {
      if (contactsEl && s.contacts !== shownContacts) {
        if (shownContacts >= 0 && s.contacts > shownContacts) bump(contactsEl);
        shownContacts = s.contacts;
        contactsEl.textContent = formatNumber(s.contacts, 0);
      }
      if (jackknifesEl && s.jackknifes !== shownJackknifes) {
        if (shownJackknifes >= 0 && s.jackknifes > shownJackknifes) bump(jackknifesEl);
        shownJackknifes = s.jackknifes;
        jackknifesEl.textContent = formatNumber(s.jackknifes, 0);
      }
      if (directionEl && s.directionChanges !== shownDirection) {
        shownDirection = s.directionChanges;
        directionEl.textContent = formatNumber(s.directionChanges, 0);
      }
    },
    setRunTime(runSeconds) {
      const text = formatSeconds(runSeconds);
      if (timeEl && text !== shownTime) {
        shownTime = text;
        timeEl.textContent = text;
      }
    },
    dispose() {
      for (const timer of bumps.values()) clearTimeout(timer);
    },
  };
}
