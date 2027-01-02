import type { AidFlags, CollapsedPanels, TopDownMode } from '../contracts/render';
import type { SignallingMode } from '../contracts/einweiser';
import type { Role } from '../contracts/exercise';
import type { MessageKey } from '../i18n/en';
import { t } from '../i18n/i18n';
import { SIGN_NAME } from '../i18n/sign-names';
import { driveLegendRows, legendRowMarkup } from '../input/legend';
import { signSlots } from '../input/keymap';
import type { SightFlags } from '../render/scene-renderer';
import { aidSwatch, sightSwatch } from './aid-swatches';
import { HITCH_ICON, SWAP_ICON, SWAP_STEP_NAMES } from './hitch-button';
import { signPictogram } from './sign-pictogram';

const VIEWS: readonly [TopDownMode, MessageKey][] = [
  ['follow', 'viewFollow'],
  ['yard', 'viewYard'],
  ['chase', 'viewChase'],
];
export const AIDS: readonly [keyof AidFlags, MessageKey, MessageKey][] = [
  ['pivots', 'aidPivots', 'legendPivots'],
  ['path', 'aidPath', 'legendPath'],
  ['tracks', 'aidTracks', 'legendTracks'],
  ['ghost', 'aidGhost', 'legendGhost'],
];
/** The truck solo has no angles to show, and its own corridor and ghost. */
export const SOLO_AIDS: typeof AIDS = [
  ['path', 'aidPath', 'legendPathSolo'],
  ['tracks', 'aidTracks', 'legendTracks'],
  ['ghost', 'aidGhost', 'legendGhostSolo'],
];
/** The Einweiser's own toggles, after the aids; each draws the driver's sight areas. */
const SIGHTS: readonly [keyof SightFlags, MessageKey, MessageKey][] = [
  ['top', 'aidSightTop', 'legendSightTop'],
  ['ground', 'aidSightGround', 'legendSightGround'],
];
const PANELS: readonly [keyof CollapsedPanels, MessageKey][] = [
  ['aids', 'panelAids'],
  ['gauges', 'panelGauges'],
];
const CHEVRON_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>';

const INFO_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>';

const RESET_VIEW_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 3v4M12 17v4M3 12h4M17 12h4" /></svg>';

const FREE_CAMERA_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>';

const PAUSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5v14M15 5v14" /></svg>';
const RESTART_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.5-5.8" /><path d="M4 4v5h5" /></svg>';
const SPLIT_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4zM14 5v14" /></svg>';

const FOLD_ICON =
  '<svg class="hud-fold" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>';

const CHECK_ICON =
  '<svg class="hud-check" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M8 12.5l3 3 5-6" /></svg>';

/** One segment of the joined view control. */
const segmentButton = (view: string, key: MessageKey): string =>
  `<button type="button" class="hud-toggle hud-segment" data-view="${view}" data-i18n="${key}"></button>`;

const viewSegments = (): string => VIEWS.map(([v, k]) => segmentButton(v, k)).join('');

/** A folding panel's chip is a disclosure: the chevron points down while the panel shows. */
const panelButton = (panel: string, key: MessageKey): string =>
  `<button type="button" class="hud-toggle hud-chip" data-panel="${panel}" aria-controls="hud-panel-${panel}"><span data-i18n="${key}"></span>${FOLD_ICON}</button>`;

/** The meaning in the legend list is the toggle's description; the ring fills with a tick while the aid is on. */
const aidButton = (aid: keyof AidFlags, key: MessageKey): string =>
  `<button type="button" class="hud-toggle hud-chip" data-aid="${aid}" aria-describedby="aid-meaning-${aid}">${CHECK_ICON}<span data-i18n="${key}"></span></button>`;

const sightButton = (flag: keyof SightFlags, key: MessageKey): string =>
  `<button type="button" class="hud-toggle hud-chip" data-sight="${flag}" aria-describedby="sight-meaning-${flag}">${CHECK_ICON}<span data-i18n="${key}"></span></button>`;

export const keyRows = (
  chase: boolean,
  look: boolean,
  mirrorsOnly: boolean,
  role: Role,
  steps: 'hitch' | 'swap' | null,
  signalling: SignallingMode,
): string =>
  driveLegendRows({
    chase,
    look,
    mirrorsOnly,
    role,
    coupling: steps === 'hitch',
    swap: steps === 'swap',
    signalling,
  })
    .map(legendRowMarkup)
    .join('');

/** Only a combination's driver has gauges to fold. */
const panelButtons = (gauged: boolean): string =>
  PANELS.filter(([p]) => gauged || p !== 'gauges')
    .map(([p, k]) => panelButton(p, k))
    .join('');

/** An eye, struck through while out of sight (hud.css). */
const EYE_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /><path class="hud-sight-strike" d="M4 4l16 16" /></svg>';

const stepButton = (icon: string): string =>
  `<button type="button" class="hud-uncouple" data-hud="uncouple" aria-keyshortcuts="U" disabled>${icon}</button>`;
/** In the goal card's head: a coupling run's button, which also says whether the truck is coupled. */
const COUPLING_STEP = `<span class="hud-hitch" data-hud="hitch" role="status"></span>${stepButton(HITCH_ICON)}`;
/** Beside the goal card's title, or below it where the card is narrow: a swap-body run's button and the name of the step it takes. */
const SWAP_STEP = `<div class="hud-step">${stepButton(SWAP_ICON)}${SWAP_STEP_NAMES}</div>`;

/** One slot per sign of the mode, in its keys' order. */
const signBar = (mode: SignallingMode): string => {
  const slots = signSlots(mode);
  return `<div class="hud-sign-side"><div class="hud-sign-name" data-hud="signName"></div><div class="hud-lock-hint" data-hud="lockHint" data-i18n="lockHint" hidden></div></div><ol class="hud-sign-bar" data-hud="signBar" aria-label="${t('signBar')}" data-mode="${mode}">${slots
    .map(
      ({ sign, key }) =>
        `<li class="hud-sign" data-sign="${sign}"><span class="hud-sign-key mono">${key}</span>${signPictogram(sign)}<span class="hud-sign-label" data-i18n="${SIGN_NAME[sign]}"></span></li>`,
    )
    .join('')}</ol>`;
};

export const MARKUP = (
  mode: 'exercise' | 'yard',
  chase: boolean,
  look: boolean | undefined,
  mirrorsOnly: boolean,
  role: Role,
  solo: boolean,
  steps: 'hitch' | 'swap' | null,
  signalling: SignallingMode,
  driver = role === 'driver',
  gauged = driver && !solo,
  aids = solo ? SOLO_AIDS : AIDS,
): string => `
<div class="hud" data-hud="root">
  <div class="hud-cockpit" data-hud="cockpit" hidden>
    ${driver ? '<span class="hud-label hud-view-label" data-i18n="labelCockpit"></span>' : `<div class="hud-sight" data-hud="sight" hidden>${EYE_ICON}<span data-hud="sightText"></span></div>`}
    <div class="hud-legend" data-hud="legend" hidden>
      <button type="button" class="hud-legend-toggle" data-hud="keysToggle"><span class="hud-label" data-i18n="keys"></span>${CHEVRON_ICON}</button>
      <dl data-hud="keys">
        ${keyRows(chase, look === true, mirrorsOnly, role, steps, signalling)}
      </dl>
    </div>
    <div class="hud-band" data-hud="band">
      ${driver ? '<span class="hud-gear mono" data-hud="gear"></span><span class="hud-speed mono" data-hud="speed"></span>' : signBar(signalling)}
    </div>
  </div>
  <div class="hud-mirror" data-hud="mirrorLeft" hidden></div>
  <div class="hud-mirror" data-hud="mirrorRight" hidden></div>
  <div class="hud-mirror" data-hud="wideLeft" hidden></div>
  <div class="hud-mirror" data-hud="wideRight" hidden></div>
  <div class="hud-mirror" data-hud="front" hidden></div>
  <div class="hud-mirror" data-hud="close" hidden></div>
  <div class="hud-topdown" data-hud="topDown">
    <div class="hud-goal" data-hud="goal" data-chrome hidden><div class="hud-goal-head"><div class="hud-goal-title" data-hud="goalTitle"></div>${steps === 'hitch' && driver ? COUPLING_STEP : ''}<button type="button" class="hud-goal-toggle" data-hud="briefToggle" aria-expanded="true" aria-controls="goal-brief" hidden>${CHEVRON_ICON}</button>${steps === 'swap' && driver ? SWAP_STEP : ''}</div><div class="hud-goal-brief" id="goal-brief" data-hud="goalBrief"></div><ul class="hud-goal-tasks" data-hud="goalTasks"></ul></div>
    <div class="hud-toolbar" data-hud="toolbar">
      <div class="hud-group" data-hud="views" data-chrome>
        <div class="hud-segmented" role="group" aria-label="${t('labelView')}">${viewSegments()}</div><button type="button" class="hud-toggle hud-icon" data-hud="resetView" disabled>${RESET_VIEW_ICON}</button>${panelButtons(gauged)}</div>
      <div class="hud-aids" id="hud-panel-aids" data-hud="aids" data-chrome>
        <div class="hud-group">${aids.map(([a, k]) => aidButton(a, k)).join('')}${driver ? '' : SIGHTS.map(([f, k]) => sightButton(f, k)).join('')}<button type="button" class="hud-toggle hud-icon" data-hud="aidLegendToggle" aria-expanded="false" aria-controls="aid-legend">${INFO_ICON}</button></div>
        <ul class="hud-aid-legend" id="aid-legend" data-hud="aidLegend" hidden>${aids.map(([a, , k]) => `<li data-aid-legend="${a}">${aidSwatch(a)}<span id="aid-meaning-${a}" data-i18n="${k}"></span></li>`).join('')}${driver ? '' : SIGHTS.map(([f, , k]) => `<li data-sight-legend="${f}">${sightSwatch()}<span id="sight-meaning-${f}" data-i18n="${k}"></span></li>`).join('')}</ul>
      </div>
    </div>
    <div class="hud-info" data-hud="info">
      ${gauged ? '<div class="hud-gauges" id="hud-panel-gauges" data-hud="gauges" data-chrome></div>' : ''}
      ${
        mode === 'exercise'
          ? `<dl class="hud-counters" data-hud="counters" data-chrome>
        <dt data-i18n="contacts"></dt><dd class="mono" data-hud="contacts"></dd>
        ${solo ? '' : '<dt data-i18n="jackknifes"></dt><dd class="mono" data-hud="jackknifes"></dd>'}
        <dt data-i18n="directionChanges"></dt><dd class="mono" data-hud="directionChanges"></dd>
        <dt data-i18n="time"></dt><dd class="mono" data-hud="time"></dd>
      </dl>`
          : ''
      }
    </div>
  </div>
  <div class="hud-toast-wrap" data-hud="toastWrap" role="status" aria-live="polite" aria-atomic="false"><div class="hud-toast" data-hud="toast" hidden></div><div class="hud-goal-cue" data-hud="goalCue" hidden></div></div>
  <div class="hud-split" data-hud="split" hidden>
    <div class="hud-split-handle" data-hud="splitHandle" role="separator" tabindex="0" ></div>
    <button type="button" class="hud-toggle hud-icon hud-split-reset" data-hud="splitReset" aria-keyshortcuts="L" disabled>${SPLIT_ICON}</button>
  </div>
  ${!mirrorsOnly ? `<div class="hud-pane-tools" data-hud="paneTools"><button type="button" class="hud-toggle hud-icon" data-hud="freeCamera" data-chrome aria-pressed="false" hidden>${FREE_CAMERA_ICON}</button></div>` : ''}
  ${driver ? `<div class="hud-arrow" data-hud="targetArrow" role="img" aria-label="${t('targetDirection')}" hidden><svg viewBox="-12 -12 24 24" aria-hidden="true"><path d="M-9 -8L10 0L-9 8L-4 0Z" /></svg></div>` : ''}
  <div class="hud-action" data-chrome data-hud="actions"><button type="button" class="hud-toggle hud-icon" data-hud="action">${PAUSE_ICON}</button><button type="button" class="hud-toggle hud-icon" data-hud="restart">${RESTART_ICON}</button></div>
</div>`;
