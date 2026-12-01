import type { Gear, SimSnapshot } from '../contracts/sim';
import { formatNumber } from '../i18n/i18n';
import { setHidden } from './dom';

const MS_TO_KMH = 3.6;

export type GearSpeed = { update(s: SimSnapshot): void };

/** The cockpit band's gear and speed; both elements are absent in the Einweiser's role. */
export function createGearSpeed(hud: HTMLElement): GearSpeed {
  const speed = hud.querySelector<HTMLElement>('[data-hud="speed"]');
  const gearEl = hud.querySelector<HTMLElement>('[data-hud="gear"]');

  // Last written values; update() compares these before touching the DOM.
  let shownTenths = -1;
  let shownGear: Gear | null = 'P';
  if (gearEl) {
    gearEl.textContent = 'P';
    gearEl.dataset['gear'] = 'P';
  }
  const writeSpeed = (tenths: number): void => {
    shownTenths = tenths;
    if (speed) speed.textContent = `${formatNumber(tenths / 10, 1)} km/h`;
  };
  writeSpeed(0);

  return {
    update(s) {
      const tenths = Math.round(Math.abs(s.speed) * MS_TO_KMH * 10);
      if (tenths !== shownTenths) writeSpeed(tenths);
      const gear = s.control.gear;
      if (gearEl && gear !== shownGear) {
        shownGear = gear;
        gearEl.textContent = gear;
        gearEl.dataset['gear'] = gear;
      }
    },
  };
}

/** Points the arrow at a target beyond the top-down view; null hides it. Positions are stage CSS px. */
export const placeTargetArrow = (
  arrow: HTMLElement | null,
  next: { x: number; y: number; angle: number } | null,
): void => {
  if (arrow === null) return;
  setHidden(arrow, next === null);
  if (next === null) return;
  const x = Math.round(next.x);
  const y = Math.round(next.y);
  const deg = Math.round((next.angle * 180) / Math.PI);
  arrow.style.transform = `translate(${x}px, ${y}px) rotate(${deg}deg)`;
};
