import { exerciseById } from '../content/registry';
import type { EinweiserFault, EinweiserResult } from '../contracts/einweiser';
import type { RunResult } from '../contracts/exercise';
import type { CouplingFault, SwapFault } from '../contracts/sim';
import { formatNumber, formatSeconds, t } from '../i18n/i18n';
import type { MessageKey } from '../i18n/en';
import { isAction } from '../input/keymap';
import {
  criteria,
  deltasToBest,
  endedMoving,
  faultLines,
  stepLines,
  stepsSkipped,
  swapLines,
  type Deltas,
  type FaultBasis,
} from '../scoring/debrief';
import { COUPLING_SPEED } from '../scoring/score';
import { EXERCISE_TITLE } from './exercise-text';
import { ignoreHeldBrakeKeys } from './held-keys';
import './results.css';

const KMH = 3.6;
const kmh = (speed: number): string => `${formatNumber(speed * KMH, 1)} km/h`;

export type ResultActions = {
  /** Set after a reached run when a further exercise follows. */
  next: (() => void) | null;
  retry: () => void;
  /** Null when the run cannot be replayed. */
  replay: (() => void) | null;
  menu: () => void;
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

type RowNote = {
  /** The tolerance the value is judged against, already formatted. */
  readonly limit?: string;
  /** The rule a fault is judged by. */
  readonly basis?: MessageKey;
  readonly passed?: boolean | undefined;
  /** Run minus best; negative is better. */
  readonly delta?:
    { readonly value: number; readonly digits: number; readonly unit: string } | undefined;
  readonly bad?: boolean;
};

function signed(value: number, digits: number): string {
  const rounded = Math.round(value * 10 ** digits);
  if (rounded === 0) return formatNumber(0, digits);
  return `${rounded > 0 ? '+' : ''}${formatNumber(value, digits)}`;
}

function row(label: MessageKey, value: string, note: RowNote = {}): HTMLDivElement {
  const el = element('div', 'result-row');
  const name = element('dt', 'result-label', t(label));
  if (note.limit !== undefined) {
    name.append(element('span', 'result-limit', `${t('tolerance')} ≤ ${note.limit}`));
  }
  if (note.basis !== undefined) name.append(element('span', 'result-limit', t(note.basis)));
  const figure = element(
    'dd',
    note.bad === true ? 'result-value mono result-bad' : 'result-value mono',
    value,
  );
  if (note.passed !== undefined) {
    figure.append(
      element(
        'span',
        note.passed ? 'result-status result-pass' : 'result-status result-fail',
        t(note.passed ? 'passed' : 'failed'),
      ),
    );
  }
  if (note.delta !== undefined) {
    const { value: d, digits, unit } = note.delta;
    const shown = Math.round(d * 10 ** digits);
    const tone = shown < 0 ? 'result-better' : shown > 0 ? 'result-worse' : '';
    figure.append(
      element('span', `result-delta ${tone}`.trim(), `${t('vsBest')} ${signed(d, digits)}${unit}`),
    );
  }
  el.append(name, figure);
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** A check (reached) or a cross (not reached) beside the title text, so the verdict never rests on colour. */
function verdictIcon(reached: boolean): SVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'result-icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', reached ? 'M5 12.5l4.5 4.5L19 7.5' : 'M6 6l12 12M18 6L6 18');
  svg.append(path);
  return svg;
}

function resultTitle(reached: boolean): HTMLHeadingElement {
  const title = element(
    'h1',
    reached ? 'result-title result-title-reached' : 'result-title result-title-missed',
  );
  title.append(verdictIcon(reached), t(reached ? 'targetReached' : 'targetMissed'));
  return title;
}

function action(label: MessageKey, onClick: () => void, primary: boolean): HTMLButtonElement {
  const button = element(
    'button',
    primary ? 'app-button app-button-primary' : 'app-button',
    t(label),
  );
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}

const FAULT_LABEL: Readonly<Record<EinweiserFault, MessageKey>> = {
  inPath: 'faultInPath',
  tooClose: 'faultTooClose',
  outOfSight: 'faultOutOfSight',
  signOutOfSight: 'faultSignOutOfSight',
  unclear: 'faultUnclear',
  lateHalt: 'faultLateHalt',
  noAchtung: 'faultNoAchtung',
};
const COUPLING_FAULT_LABEL: Readonly<Record<CouplingFault, MessageKey>> = {
  unchecked: 'towedUnchecked',
  unconnected: 'towedUnconnected',
};
const SWAP_FAULT_LABEL: Readonly<Record<SwapFault, MessageKey>> = {
  unlocked: 'faultUnlocked',
  legsDown: 'faultLegsDown',
  notLevel: 'faultNotLevel',
};
const BASIS_LABEL: Readonly<Record<FaultBasis, MessageKey>> = {
  dguv70: 'basisDguv70',
  dguv70Coupling: 'basisDguv70Coupling',
  asr: 'basisAsr',
  trainer: 'basisTrainer',
};

/** The Einweiser's faults, one row per kind with the rule it is judged by, and the walking note. */
function einweiserSection(e: EinweiserResult, couples: boolean): HTMLElement {
  const section = element('section', 'result-einweiser');
  section.setAttribute('aria-labelledby', 'result-einweiser-title');
  const heading = element('h2', 'result-eyebrow', t('roleEinweiser'));
  heading.id = 'result-einweiser-title';
  const values = element('dl', 'result-values');
  values.append(
    ...faultLines(e, couples).map(({ fault, count, basis, coupling }) =>
      row(coupling === true ? 'faultInPathCoupling' : FAULT_LABEL[fault], formatNumber(count, 0), {
        basis: BASIS_LABEL[basis],
        bad: count > 0,
      }),
    ),
  );
  section.append(heading, values);
  if (e.walkedBackwards) section.append(element('p', 'result-reason', t('walkedBackwards')));
  return section;
}

export type ResultContext = {
  readonly isNewBest: boolean;
  /** The best this run competed with, same aid class; null when it was the first. */
  readonly previous: RunResult | null;
};

export function showResult(
  root: HTMLElement,
  result: RunResult,
  { isNewBest, previous }: ResultContext,
  actions: ResultActions,
): () => void {
  const exercise = exerciseById(result.exerciseId);
  const container = element('div', 'result');
  const card = element('section', 'result-card');
  // Focus lands on a button inside the card, so a screen reader reads the dialog name (the outcome) first.
  const title = resultTitle(result.reached);
  title.id = 'result-title';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-labelledby', title.id);

  const header = element('header', 'result-header');
  header.append(
    element(
      'p',
      'result-eyebrow',
      `${t('result')} · ${t(EXERCISE_TITLE[result.einweiser === undefined ? 'driver' : 'einweiser'][result.exerciseId])}`,
    ),
    title,
    element('p', 'result-reason', t(result.assisted ? 'runWithAids' : 'runNoAids')),
  );
  if (result.einweiser?.runOver === true) {
    header.append(element('p', 'result-reason', t('runOver')));
  } else if (result.waypointMissed) {
    header.append(element('p', 'result-reason', t('waypointMissed')));
  } else if (stepsSkipped(result, exercise)) {
    header.append(element('p', 'result-reason', t('stepsSkipped')));
  } else if (!result.reached && result.swap?.done === false) {
    header.append(
      element(
        'p',
        'result-reason',
        t(exercise.swapBody?.task === 'setDown' ? 'bodyNotSetDown' : 'bodyNotPickedUp'),
      ),
    );
  } else if (!result.reached && result.einweiser === undefined && result.coupling?.left === false) {
    header.append(element('p', 'result-reason', t('trailerNotLeft')));
  } else if (!result.reached && result.coupling?.speed === null) {
    // the Einweiser tows the trailer into the target coupled: it has none to leave
    header.append(element('p', 'result-reason', t('trailerNotCoupled')));
  } else if (endedMoving(result, exercise.tolerances)) {
    // an Einweiser run can stand in the target and still not end: it waits for a recognised Halt
    header.append(
      element(
        'p',
        'result-reason',
        t(result.einweiser === undefined ? 'endedMoving' : 'endedWithoutHalt'),
      ),
    );
  }
  if (isNewBest && result.reached) header.append(element('p', 'result-badge', t('newBest')));

  const deltas = previous === null ? null : deltasToBest(result, previous);
  const delta = (key: keyof Deltas, digits: number, unit: string): RowNote['delta'] =>
    deltas === null ? undefined : { value: deltas[key], digits, unit };
  const [position, angle] = criteria(result, exercise.tolerances);
  const values = element('dl', 'result-values');
  values.append(
    row('positionError', `${formatNumber(result.positionError, 2)} m`, {
      limit: `${formatNumber(exercise.tolerances.position, 2)} m`,
      passed: position?.passed,
      delta: delta('positionError', 2, ' m'),
    }),
    row('angleError', `${formatNumber(result.angleError, 1)}°`, {
      limit: `${formatNumber(exercise.tolerances.angle, 1)}°`,
      passed: angle?.passed,
      delta: delta('angleError', 1, '°'),
    }),
  );
  if (exercise.waypoint !== null) {
    values.append(
      row('waypoint', '', {
        passed: !result.waypointMissed,
      }),
    );
  }
  if (result.coupling !== undefined) {
    const { speed } = result.coupling;
    values.append(
      // a fault like a contact, not a criterion of reaching the target
      row('couplingSpeed', speed === null ? '–' : kmh(speed), {
        limit: kmh(COUPLING_SPEED),
        bad: speed !== null && speed > COUPLING_SPEED,
      }),
      ...stepLines(result).map(({ fault, count }) =>
        row(COUPLING_FAULT_LABEL[fault], formatNumber(count, 0), { bad: count > 0 }),
      ),
    );
  }
  values.append(
    ...swapLines(result).map(({ fault, count }) =>
      row(SWAP_FAULT_LABEL[fault], formatNumber(count, 0), { bad: count > 0 }),
    ),
    row('contacts', formatNumber(result.contacts, 0), {
      bad: result.contacts > 0,
      delta: delta('contacts', 0, ''),
    }),
    ...(exercise.obstacles.some((o) => o.soft === true)
      ? [
          row('softContacts', formatNumber(result.softContacts ?? 0, 0), {
            bad: (result.softContacts ?? 0) > 0,
          }),
        ]
      : []),
    // the truck solo has no limit stops
    ...(result.trailerId === null
      ? []
      : [
          row('jackknifes', formatNumber(result.jackknifes, 0), {
            bad: result.jackknifes > 0,
            delta: delta('jackknifes', 0, ''),
          }),
        ]),
    row('directionChanges', formatNumber(result.directionChanges, 0), {
      delta: delta('directionChanges', 0, ''),
    }),
    row('time', formatSeconds(result.time), {
      delta: delta('time', 1, ` ${t('unitSeconds')}`),
    }),
  );

  const buttons = element('div', 'result-actions');
  const next = actions.next === null ? null : action('nextExercise', actions.next, true);
  const retry = action('retry', actions.retry, next === null);
  if (next !== null) buttons.append(next);
  buttons.append(retry);
  if (actions.replay !== null) buttons.append(action('replay', actions.replay, false));
  buttons.append(action('menu', actions.menu, false));

  card.append(header, values);
  if (result.einweiser !== undefined)
    card.append(einweiserSection(result.einweiser, result.coupling !== undefined));
  card.append(buttons);
  container.append(card);
  root.append(container);
  (next ?? retry).focus();
  const onEscape = (e: KeyboardEvent): void => {
    if (!isAction('escape', e) || e.repeat || e.defaultPrevented) return;
    e.preventDefault();
    actions.menu();
  };
  const releaseHeld = ignoreHeldBrakeKeys(window);
  window.addEventListener('keydown', onEscape);
  return () => {
    window.removeEventListener('keydown', onEscape);
    releaseHeld();
    container.remove();
  };
}
