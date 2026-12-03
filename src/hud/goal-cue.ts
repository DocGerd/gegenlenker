import type { GoalCue, GoalTask } from '../scoring/score';
import type { MessageKey } from '../i18n/en';
import { formatNumber, t } from '../i18n/i18n';
import { setHidden } from './dom';

/** In tolerance, the cue names the task left before the stop; only a driver's coupling run has one. */
const INSIDE_NEXT: Partial<Record<GoalTask, MessageKey>> = {
  uncouple: 'goalInsideUncouple',
  driveAway: 'goalInsideDriveAway',
};

/**
 * The goal cue's two texts. `state` sits in the toast wrap's live region and changes only with the
 * verdict; `distance` is read aloud by no one (`aria-hidden`), since it changes every 0.1 m.
 */
export function goalCueTexts(cue: GoalCue): { state: string; distance: string } {
  if (cue.state === 'inside') {
    const next = cue.tasks.find(({ task, done }) => !done && INSIDE_NEXT[task] !== undefined);
    return { state: t((next && INSIDE_NEXT[next.task]) ?? 'goalInside'), distance: '' };
  }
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

const TASK_LABEL: Readonly<Record<GoalTask, MessageKey>> = {
  couple: 'taskCouple',
  checks: 'taskChecks',
  waypoint: 'waypoint',
  position: 'taskPosition',
  angle: 'taskAngle',
  uncouple: 'uncouple',
  driveAway: 'taskDriveAway',
  stop: 'taskStop',
  halt: 'signHalt',
};

/** A ring, ticked once done: one box either way, so the row never reflows and the panels keep their measured height. */
const TASK_ICON =
  '<svg viewBox="0 0 12 12" role="img"><circle cx="6" cy="6" r="5" /><path class="hud-task-tick" d="M3.5 6.2l1.8 1.8 3.2-3.7" /></svg>';

export type GoalTasksView = { set(tasks: GoalCue['tasks']): void };

/** Lists `tasks` in `el`, the goal card's task row, all open; `set` ticks each, touching the DOM only where one changed. */
export function createGoalTasksView(el: HTMLElement, tasks: readonly GoalTask[]): GoalTasksView {
  el.setAttribute('aria-label', t('goalTasks'));
  const items = new Map<GoalTask, { li: HTMLElement; icon: Element; done: boolean }>(
    tasks.map((task) => {
      const li = document.createElement('li');
      li.innerHTML = TASK_ICON;
      const icon = li.firstElementChild;
      if (icon === null) throw new Error('no task icon');
      icon.setAttribute('aria-label', t('taskOpen'));
      const label = document.createElement('span');
      label.textContent = t(TASK_LABEL[task]);
      li.append(label);
      el.append(li);
      return [task, { li, icon, done: false }];
    }),
  );
  return {
    set(next) {
      for (const { task, done } of next) {
        const item = items.get(task);
        if (item === undefined || item.done === done) continue;
        item.done = done;
        item.li.toggleAttribute('data-done', done);
        item.icon.setAttribute('aria-label', t(done ? 'taskDone' : 'taskOpen'));
      }
    },
  };
}
