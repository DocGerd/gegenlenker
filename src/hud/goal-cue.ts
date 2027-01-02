import type { GoalCue, GoalTask } from '../scoring/score';
import type { MessageKey } from '../i18n/en';
import { formatNumber, t } from '../i18n/i18n';
import { setHidden } from './dom';

/** In tolerance, the cue names the task left before the stop; only a driver's coupling or set-down run has one. */
const INSIDE_NEXT: Partial<Record<GoalTask, MessageKey>> = {
  uncouple: 'goalInsideUncouple',
  driveAway: 'goalInsideDriveAway',
  clear: 'goalInsideDriveAway',
};
/** Tasks done at a standstill only: a moving truck is asked to stop first. */
const INSIDE_STANDING: Partial<Record<GoalTask, MessageKey>> = {
  swapSetdown: 'taskSwapSetdown',
  level: 'stepLevel',
};

/**
 * The goal cue's two texts. `state` sits in the toast wrap's live region and changes only with the
 * verdict; `distance` is read aloud by no one (`aria-hidden`), since it changes every 0.1 m.
 */
export function goalCueTexts(cue: GoalCue): { state: string; distance: string } {
  if (cue.state === 'inside') {
    const next = cue.tasks.find(
      ({ task, done }) => !done && (INSIDE_NEXT[task] ?? INSIDE_STANDING[task]) !== undefined,
    )?.task;
    const key =
      next === undefined
        ? undefined
        : (INSIDE_NEXT[next] ?? (cue.stopped === true ? INSIDE_STANDING[next] : undefined));
    return { state: t(key ?? 'goalInside'), distance: '' };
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
  swapPickup: 'taskSwapPickup',
  swapSetdown: 'taskSwapSetdown',
  clear: 'taskClear',
  level: 'stepLevel',
  stop: 'taskStop',
  halt: 'signHalt',
};

const TASK_ICON =
  '<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="5" /></svg>';

export type GoalTasksView = {
  set(tasks: GoalCue['tasks']): void;
  /** Recounts the open tasks the row clips; call after its width or display changed. */
  fit(): void;
};

/**
 * Lists `tasks` in `el`, the goal card's one-line task row, all open; `set` hides each done one, so the
 * next open ones lead the row, touching the DOM only where one changed. The row ends in a count of the
 * open tasks it clips (`data-more`).
 */
export function createGoalTasksView(el: HTMLElement, tasks: readonly GoalTask[]): GoalTasksView {
  el.setAttribute('aria-label', t('goalTasks'));
  const items = new Map<GoalTask, HTMLElement>(
    tasks.map((task) => {
      const li = document.createElement('li');
      li.innerHTML = TASK_ICON;
      const label = document.createElement('span');
      label.textContent = t(TASK_LABEL[task]);
      li.append(label);
      el.append(li);
      return [task, li];
    }),
  );
  const fit = (): void => {
    el.removeAttribute('data-more');
    const open = [...items.values()].filter((li) => !li.hidden);
    const first = open[0];
    if (first === undefined) return;
    const clipped = (): number => open.filter((li) => li.offsetTop > first.offsetTop).length;
    if (clipped() === 0) return;
    // the count's reserved room may clip one more
    el.dataset['more'] = '';
    el.dataset['more'] = `+${String(clipped())}`;
  };
  return {
    set(next) {
      let changed = false;
      for (const { task, done } of next) {
        const li = items.get(task);
        if (li !== undefined && li.hidden !== done) {
          li.hidden = done;
          changed = true;
        }
      }
      if (changed) fit();
    },
    fit,
  };
}
