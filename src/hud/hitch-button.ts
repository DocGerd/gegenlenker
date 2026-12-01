import type { HitchStep, HitchTask, SimSnapshot } from '../contracts/sim';
import { t } from '../i18n/i18n';
import type { MessageKey } from '../i18n/en';

/** The coupling button of a coupling run: the step the coupling waits for. */
export type HitchAction = { type: 'couplingStep' };

/** A link of two halves: the bar between them shows while the truck is coupled. */
export const HITCH_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 7H7a5 5 0 0 0 0 10h3M14 7h3a5 5 0 0 1 0 10h-3" /><path class="hud-uncouple-bar" d="M8 12h8" /></svg>';

/** The coupling button's icon for each walk-round step; uncoupling, and no step, show the link. */
const STEP_ICON: Readonly<Record<HitchTask, string>> = {
  // a padlock with its shackle up
  open: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V7a4 4 0 0 1 7.7-1.5" /></svg>',
  height:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4" /></svg>',
  check:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" /><circle cx="12" cy="12" r="2.5" /></svg>',
  // a plug
  connect:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0zM12 16v5" /></svg>',
};

const STEP_LABEL: Readonly<Record<HitchStep, MessageKey>> = {
  open: 'stepOpen',
  height: 'stepHeight',
  check: 'stepCheck',
  connect: 'stepConnect',
  uncouple: 'uncouple',
};

export type HitchButton = { update(s: SimSnapshot): void };

/** The coupling status and step button; absent from the markup outside a driver's coupling run. */
export function createHitchButton(
  hud: HTMLElement,
  rigid: boolean,
  { emit, signal }: { emit: (a: HitchAction) => void; signal: AbortSignal },
): HitchButton {
  const hitchEl = hud.querySelector<HTMLElement>('[data-hud="hitch"]');
  const uncouple = hud.querySelector<HTMLButtonElement>('[data-hud="uncouple"]');
  // a rigid drawbar's eye rides on the jockey wheel's crank
  const stepLabel: Readonly<Record<HitchStep, MessageKey>> = rigid
    ? { ...STEP_LABEL, height: 'stepHeightRigid' }
    : STEP_LABEL;
  if (uncouple !== null) {
    uncouple.addEventListener('click', () => emit({ type: 'couplingStep' }), { signal });
  }

  let shownCoupled: boolean | null = null;
  let shownStep: HitchStep | null | undefined;
  return {
    update(s) {
      if (hitchEl === null || uncouple === null) return;
      const coupled = s.hitch?.coupled === true;
      if (coupled !== shownCoupled) {
        shownCoupled = coupled;
        hitchEl.textContent = t(coupled ? 'coupled' : 'notCoupled');
        uncouple.toggleAttribute('data-coupled', coupled);
      }
      const step = s.hitch?.next ?? null;
      if (step !== shownStep) {
        shownStep = step;
        const label = t(stepLabel[step ?? 'uncouple']);
        uncouple.title = `${label} (U)`;
        uncouple.setAttribute('aria-label', label);
        uncouple.innerHTML = step === null || step === 'uncouple' ? HITCH_ICON : STEP_ICON[step];
      }
      // the sim takes a step from a standing truck only
      const offered = step !== null && s.speed === 0;
      if (uncouple.disabled === offered) uncouple.disabled = !offered;
    },
  };
}
