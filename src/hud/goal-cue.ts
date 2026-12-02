import type { GoalCue } from '../scoring/score';
import { formatNumber, t } from '../i18n/i18n';
import { setHidden } from './dom';

/**
 * The goal cue's two texts. `state` sits in the toast wrap's live region and changes only with the
 * verdict; `distance` is read aloud by no one (`aria-hidden`), since it changes every 0.1 m.
 */
export function goalCueTexts(cue: GoalCue): { state: string; distance: string } {
  if (cue.state === 'inside') return { state: t('goalInside'), distance: '' };
  if (cue.positionOk) return { state: t('goalPositionOk'), distance: '' };
  return {
    state: t(cue.angleOk ? 'goalAngleOk' : 'goalAngleOff'),
    distance: `${t('goalDistance').replace('{dist}', formatNumber(cue.distance, 1))} `,
  };
}

export type GoalCueView = { set(cue: GoalCue): void };

/** Writes `cue` into `el`, a hidden toast-wrap child, touching the DOM only where a value changed. */
export function createGoalCueView(el: HTMLElement): GoalCueView {
  const distanceEl = document.createElement('span');
  distanceEl.setAttribute('aria-hidden', 'true');
  const stateEl = document.createElement('span');
  el.append(distanceEl, stateEl);
  let shownText = '';
  let shownState = '';
  let shownDistance = '';
  return {
    set(cue) {
      if (cue.state === 'away') {
        if (shownState === 'away') return;
        shownState = 'away';
        setHidden(el, true);
        return;
      }
      const { state, distance } = goalCueTexts(cue);
      // Only the state span is announced; rewriting it per frame would read the cue out continuously.
      if (state !== shownText) {
        shownText = state;
        stateEl.textContent = state;
      }
      if (distance !== shownDistance) {
        shownDistance = distance;
        distanceEl.textContent = distance;
      }
      if (cue.state !== shownState) {
        shownState = cue.state;
        el.dataset['goal'] = cue.state;
      }
      setHidden(el, false);
    },
  };
}
