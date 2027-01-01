import {
  SWAP_TASKS,
  type HitchStep,
  type HitchTask,
  type SimSnapshot,
  type SwapTask,
} from '../contracts/sim';
import { offeredStep } from '../sim/swap';
import { t } from '../i18n/i18n';
import type { MessageKey } from '../i18n/en';

/** The step button of a coupling or swap-body run: the step the coupling or the body waits for. */
export type HitchAction = { type: 'couplingStep' };

/** A link of two halves: the bar between them shows while the truck is coupled. */
export const HITCH_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 7H7a5 5 0 0 0 0 10h3M14 7h3a5 5 0 0 1 0 10h-3" /><path class="hud-uncouple-bar" d="M8 12h8" /></svg>';

/** A swap body on its trailer's wheels. */
export const SWAP_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v8H4z" /><circle cx="8.5" cy="17.5" r="2" /><circle cx="15.5" cy="17.5" r="2" /></svg>';

/** A padlock with its shackle up. */
const UNLOCKED_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V7a4 4 0 0 1 7.7-1.5" /></svg>';

/** The button's icon for each step; uncoupling, and no step, show the link or the swap body. */
const STEP_ICON: Readonly<Record<HitchTask | SwapTask, string>> = {
  open: UNLOCKED_ICON,
  height:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4" /></svg>',
  check:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" /><circle cx="12" cy="12" r="2.5" /></svg>',
  // a plug
  connect:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0zM12 16v5" /></svg>',
  lower:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M8 11l4 4 4-4M4 20h16" /></svg>',
  raise:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4M8 8l4-4 4 4M4 20h16" /></svg>',
  // both ways onto the middle line
  level:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16M12 2v6M9 5l3 3 3-3M12 22v-6M9 19l3-3 3 3" /></svg>',
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>',
  unlock: UNLOCKED_ICON,
  // the body over an arrow up, and standing on its legs
  legsUp:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v6H4zM12 21v-7M9 17l3-3 3 3" /></svg>',
  legsDown:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v6H4zM7 10v10M17 10v10M5 20h4M15 20h4" /></svg>',
};

const STEP_LABEL: Readonly<Record<HitchStep | SwapTask, MessageKey>> = {
  open: 'stepOpen',
  height: 'stepHeight',
  check: 'stepCheck',
  connect: 'stepConnect',
  uncouple: 'uncouple',
  lower: 'stepLower',
  raise: 'stepRaise',
  level: 'stepLevel',
  lock: 'stepLock',
  unlock: 'stepUnlock',
  legsUp: 'stepLegsUp',
  legsDown: 'stepLegsDown',
};

/**
 * The steps' names beside a swap-body run's button. All share one cell, so the card keeps its size whichever
 * shows; hidden from assistive technology, which reads the same name from the button.
 */
export const SWAP_STEP_NAMES = `<span class="hud-step-names" aria-hidden="true">${SWAP_TASKS.map(
  (task) => `<span data-step="${task}" data-i18n="${STEP_LABEL[task]}"></span>`,
).join('')}</span>`;

export type HitchButton = { update(s: SimSnapshot): void };

/**
 * The step button, absent from the markup outside a driver's coupling or swap-body run, and a coupling
 * run's status.
 */
export function createHitchButton(
  hud: HTMLElement,
  rigid: boolean,
  {
    emit,
    signal,
    pickUpOnly = false,
  }: { emit: (a: HitchAction) => void; signal: AbortSignal; pickUpOnly?: boolean },
): HitchButton {
  const hitchEl = hud.querySelector<HTMLElement>('[data-hud="hitch"]');
  const uncouple = hud.querySelector<HTMLButtonElement>('[data-hud="uncouple"]');
  const names = [...hud.querySelectorAll<HTMLElement>('[data-step]')];
  // a rigid drawbar's eye rides on the jockey wheel's crank
  const stepLabel: typeof STEP_LABEL = rigid
    ? { ...STEP_LABEL, height: 'stepHeightRigid' }
    : STEP_LABEL;
  if (uncouple !== null) {
    uncouple.addEventListener('click', () => emit({ type: 'couplingStep' }), { signal });
  }

  let shownCoupled: boolean | null = null;
  let shownStep: HitchStep | SwapTask | null | undefined;
  let shownName: HitchStep | SwapTask | null = null;
  return {
    update(s) {
      if (uncouple === null) return;
      const coupled = s.hitch?.coupled === true;
      if (hitchEl !== null && coupled !== shownCoupled) {
        shownCoupled = coupled;
        hitchEl.textContent = t(coupled ? 'coupled' : 'notCoupled');
        uncouple.toggleAttribute('data-coupled', coupled);
      }
      const step = offeredStep(s, pickUpOnly);
      if (step !== shownStep) {
        shownStep = step;
        const swaps = s.swap !== undefined;
        const label = t(step === null && swaps ? 'swapKey' : stepLabel[step ?? 'uncouple']);
        uncouple.title = `${label} (U)`;
        uncouple.setAttribute('aria-label', label);
        const idle = swaps ? SWAP_ICON : HITCH_ICON;
        uncouple.innerHTML = step === null || step === 'uncouple' ? idle : STEP_ICON[step];
      }
      // the sim takes a step from a standing truck only
      const offered = step !== null && s.speed === 0;
      if (uncouple.disabled === offered) uncouple.disabled = !offered;
      const name = offered ? step : null;
      if (name !== shownName) {
        shownName = name;
        for (const el of names) el.toggleAttribute('data-offered', el.dataset['step'] === name);
      }
    },
  };
}
