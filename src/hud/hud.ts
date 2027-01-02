import {
  DEFAULT_TOP_DOWN_LAYOUT,
  type AidFlags,
  type CollapsedPanels,
  type Rect,
  type TopDownMode,
  type TopDownSplit,
  type ViewRects,
} from '../contracts/render';
import type { SignallingMode } from '../contracts/einweiser';
import type { Role } from '../contracts/exercise';
import type { SimSnapshot } from '../contracts/sim';
import { isDrivingInput, type GoalCue, type GoalTask } from '../scoring/score';
import { applyMessages, t } from '../i18n/i18n';
import { isFormField } from '../input/keyboard';
import { CHROME_SELECTOR } from './chrome-selector';
import { createGoalCueView, createGoalTasksView } from './goal-cue';
import {
  hasTopDown,
  messageColumn,
  orientationOf,
  readSafeInsets,
  type MeasuredLegend,
} from '../render/viewports';
import { actionFor, isAction, type Action } from '../input/keymap';
import type { SightFlags } from '../render/scene-renderer';
import type { Ahead } from '../sim/predict';
import { createCounters } from './counters';
import { place, query, setHidden } from './dom';
import { createEinweiserReadout, type EinweiserHud } from './einweiser-readout';
import { createGaugePanel } from './gauges';
import { createGearSpeed, placeTargetArrow } from './readouts';
import { createHitchButton, type HitchAction } from './hitch-button';
import {
  MIRROR_KEYS,
  measurePanelsBottom,
  placeMirrors,
  placeAidOverlay,
  placeKeysList,
  syncSegmentRows,
  syncToolbarReserve,
} from './pane-layout';
import { AIDS, keyRows, MARKUP, SOLO_AIDS } from './hud-markup';
import { createToast, toastFor } from './toast';
import { createSplitDivider, type SplitAction } from './split-divider';
import './hud.css';

export type HudAction =
  | { type: 'topDown'; mode: TopDownMode }
  | { type: 'resetView' }
  /** The free camera button or its key: toggles it, entering the outside view first when another is shown. */
  | { type: 'freeCamera' }
  | SplitAction
  | { type: 'aid'; aid: keyof AidFlags; on: boolean }
  /** One of the Einweiser's sight areas (his role only), shown in the top view or on the ground of his own. */
  | { type: 'sight'; flag: keyof SightFlags; on: boolean }
  | { type: 'collapse'; panel: keyof CollapsedPanels; collapsed: boolean }
  /** The aid legend opened or closed, which changes the height of the panels. */
  | { type: 'aidLegend' }
  /** The exercise brief opened or collapsed, which changes the height of the panels. */
  | { type: 'brief' }
  /** The button opening the pause sheet. */
  | { type: 'pause' }
  /** The restart button next to it. */
  | { type: 'restart' }
  | HitchAction;

export type Hud = {
  /** `ahead` is the first warning stage: the held steer leads into a contact or limit stop soon. */
  update(s: SimSnapshot, ahead?: Ahead): void;
  /** Elapsed run time in seconds; the clock starts with the first driving input, not when the drive opens. */
  setRunTime(seconds: number): void;
  layout(views: ViewRects): void;
  /** The key legend as laid out by the last `layout`, and its height in either cockpit state; null while hidden. */
  legendBox(): Required<MeasuredLegend> | null;
  /** Fires when the legend changes size: folding, showing, hiding, other wrapping. */
  onLegendResize(cb: () => void): void;
  /** The reset-view button is enabled while the top-down view differs from its default framing. */
  setViewChanged(changed: boolean): void;
  /** Shows the free camera button as pressed while it flies. */
  setFree(on: boolean): void;
  /** The Einweiser's sight areas as set elsewhere (pause sheet, key): the chips follow. */
  setSight(flags: SightFlags): void;
  /** What a new graphics preset offers; losing the outside view while shown selects the last other view. */
  setOffers(offers: HudOffers): void;
  /** The divider between the views: its value, range and orientation. */
  setSplit(split: TopDownSplit): void;
  /**
   * The bottom edge of the top view's panels, px below its top, were it `paneWidth` wide; the layout is left as it was.
   * `Infinity` where a row sticks out sideways at that width: no pane height holds it, so `topDownSplit` takes it as not fitting.
   */
  panelsBottom(paneWidth: number): number;
  /** Points the arrow at a target beyond the top-down view; null hides it. Positions are stage CSS px. */
  setTargetArrow(arrow: { x: number; y: number; angle: number } | null): void;
  /** The live tolerance cue and the goal card's task row; a no-op in the free yard. */
  setGoal(cue: GoalCue): void;
  /** The sign he shows and how the driver sees him; a no-op in the driver's role. Null before the first sim step. */
  setEinweiser(state: EinweiserHud | null): void;
  /** Whether his mouse look holds the pointer lock, which says how to release it; a no-op in the driver's role. */
  setMouseLocked(locked: boolean): void;
  onAction(cb: (a: HudAction) => void): void;
  dispose(): void;
};

/** The coupling and turntable limits, radians; a rigid trailer has no turntable, the truck solo no angles to show. */
type PivotOptions =
  | { couplingLimit: number; turntableLimit: number }
  | { couplingLimit: number; rigid: true }
  | { solo: true };

export type HudOptions = PivotOptions & {
  mode: 'exercise' | 'yard';
  /** Title and brief shown for an exercise run, and its task row, which takes the brief's place where the brief folds. */
  exercise: { title: string; brief: string; tasks: readonly GoalTask[] } | null;
  aids: AidFlags;
  /** The Einweiser's sight areas; absent means none. */
  sight?: SightFlags;
  topDown: TopDownMode;
  /** Offers the chase view; the preset's `chaseView` flag. */
  chase: boolean;
  /** Draws the mirror housings; the preset's `cockpitInterior` flag. */
  interior: boolean;
  /** Offers looking around in the cockpit; the preset's `interiorGlb` flag with the interior. */
  look?: boolean;
  collapsed: CollapsedPanels;
  /** No top-down pane: its brief and counters move into the cockpit, and its views, aids and gauges are gone. */
  mirrorsOnly?: boolean;
  /** The stop button and lever column, which the toolbar stays clear of; absent where there are no controls. */
  pedalsBox?: () => DOMRect;
  /** A coupling run: the goal card's head holds the uncouple button, which shows whether the truck is coupled. */
  hitch?: boolean;
  /**
   * A driver's run with a swap body: the card holds the button for its next step and the step's name. The
   * free yard has no exercise to fill the card, so there it shows its title and that row alone.
   */
  swap?: 'exercise' | 'yard';
  /** The run ends with the swap body carried (`offeredStep`). */
  pickUpOnly?: boolean;
  /**
   * Whose key legend it lists, the driver's when absent. The Einweiser's band holds the sign bar, and
   * the sight cue takes the cockpit label's place; he has no gear or speed readout, no gauges and no
   * target arrow.
   */
  role?: Role;
  /** The Einweiser's sign set for the sign bar and legend; tail direction when absent. */
  signalling?: SignallingMode;
};

export type { EinweiserHud };

export type HudOffers = {
  readonly chase: boolean;
  readonly interior: boolean;
  readonly look: boolean;
};

const VIEW_OF: Partial<Record<Action, TopDownMode>> = {
  viewFollow: 'follow',
  viewYard: 'yard',
  viewChase: 'chase',
};
/** Aids drawn in the top-down view only; the outside view shows none of them. */
const TOP_DOWN_AIDS: readonly (keyof AidFlags)[] = ['path', 'tracks', 'ghost'];
/**
 * Cockpit widths below which the legend drops to one column: it must fit right of the wheel and
 * gears, and where the cockpit reaches the screen's right edge, left of the lever as well.
 */
const COMPACT_WIDTH = 720;
const COMPACT_WIDTH_WITH_LEVER = 840;
/**
 * Cockpit heights below which the legend opens to the drive keys only: the full list takes the
 * mirrors' room. At 1280 wide the full list keeps class IV from this height; the e2e test
 * `class IV gives way to the full key legend` pins it.
 */
const SHORT_HEIGHT = 740;
/**
 * Screen heights (CSS px) below which the brief collapses on the first drive input, the key and
 * aid legends are overlays (one at a time) that close on the next one, and the counters stand
 * beside the angle gauges.
 */
const SHORT_SCREEN = 700;

export function createHud(root: HTMLElement, opts: HudOptions): Hud {
  const abort = new AbortController();
  const { signal } = abort;
  const listeners: ((a: HudAction) => void)[] = [];
  const emit = (a: HudAction): void => {
    for (const cb of listeners) cb(a);
  };

  const role = opts.role ?? 'driver';
  const driver = role === 'driver';
  const solo = 'solo' in opts;
  const steps = opts.swap !== undefined ? 'swap' : opts.hitch === true ? 'hitch' : null;
  root.insertAdjacentHTML(
    'beforeend',
    MARKUP(
      opts.mode,
      opts.chase,
      opts.look,
      opts.mirrorsOnly === true,
      role,
      solo,
      steps,
      opts.signalling ?? 'tail',
    ),
  );
  const hud = query(root, 'root', HTMLElement);
  hud.dataset['role'] = role;
  hud.toggleAttribute('data-interior', opts.interior);
  applyMessages(hud);

  const cockpit = query(hud, 'cockpit', HTMLElement);
  const legend = query(hud, 'legend', HTMLElement);
  const keysList = query(hud, 'keys', HTMLElement);
  const mirrors = MIRROR_KEYS.map((key) => query(hud, key, HTMLElement));
  const toastWrap = query(hud, 'toastWrap', HTMLElement);
  const toast = createToast(query(hud, 'toast', HTMLElement));
  const topDown = query(hud, 'topDown', HTMLElement);
  const infoRow = query(hud, 'info', HTMLElement);
  const toolbar = query(hud, 'toolbar', HTMLElement);
  // the driver's only; the gauges also need a trailer
  const gaugeBox = hud.querySelector<HTMLElement>('[data-hud="gauges"]');
  const arrow = hud.querySelector<HTMLElement>('[data-hud="targetArrow"]');
  // the Einweiser's alone
  const einweiser = createEinweiserReadout(hud);
  const actions = query(hud, 'actions', HTMLElement);
  const goalCue = query(hud, 'goalCue', HTMLElement);
  const goalCueView = createGoalCueView(goalCue);
  const goal = query(hud, 'goal', HTMLElement);
  const goalTasks = createGoalTasksView(
    query(hud, 'goalTasks', HTMLElement),
    opts.exercise?.tasks ?? [],
  );
  if (opts.exercise !== null) {
    query(hud, 'goalTitle', HTMLElement).textContent = opts.exercise.title;
    query(hud, 'goalBrief', HTMLElement).textContent = opts.exercise.brief;
    setHidden(goal, false);
  } else if (opts.swap === 'yard') {
    query(hud, 'goalTitle', HTMLElement).textContent = t('swapBody');
    setHidden(goal, false);
  }
  const mirrorsOnly = opts.mirrorsOnly === true;
  hud.toggleAttribute('data-mirrors', mirrorsOnly);
  if (mirrorsOnly) {
    // The pane is gone: the brief floats over the cockpit and the counters join the readouts in its band.
    setHidden(topDown, true);
    cockpit.append(goal);
    const counters = hud.querySelector('[data-hud="counters"]');
    if (counters !== null) query(hud, 'band', HTMLElement).append(counters);
  }
  const briefToggle = query(hud, 'briefToggle', HTMLButtonElement);
  briefToggle.title = t('briefToggle');
  briefToggle.setAttribute('aria-label', t('briefToggle'));

  const gauges =
    gaugeBox !== null && !('solo' in opts)
      ? createGaugePanel(gaugeBox, {
          coupling: opts.couplingLimit,
          turntable: 'turntableLimit' in opts ? opts.turntableLimit : null,
        })
      : null;

  const counters = createCounters(hud);
  const gearSpeed = createGearSpeed(hud);

  let view = opts.topDown;
  /** The view a preset without the outside view falls back to. */
  let lastOther: TopDownMode = view === 'chase' ? 'follow' : view;
  const aids = { ...opts.aids };
  const sight = { top: opts.sight?.top === true, ground: opts.sight?.ground === true };
  const allViewButtons = [...hud.querySelectorAll<HTMLElement>('[data-view]')];
  const chaseSegment = query(hud, 'views', HTMLElement).querySelector<HTMLElement>(
    '[data-view="chase"]',
  );
  const segmentGroup = chaseSegment?.parentElement ?? null;
  /** A button over the pane's bottom edge, only in the outside view: the toolbar keeps its two rows. */
  const freeCameraButton = hud.querySelector<HTMLButtonElement>('[data-hud="freeCamera"]');
  const paneToolsBox = hud.querySelector<HTMLElement>('[data-hud="paneTools"]');
  // Without the outside view its segment and the pane tools leave the DOM: the segments' CSS keys on `:last-child`.
  let chaseOffered = opts.chase;
  let viewButtons = allViewButtons;
  let freeCamera = freeCameraButton;
  let paneTools = paneToolsBox;
  const syncChaseOffer = (): void => {
    viewButtons = chaseOffered ? allViewButtons : allViewButtons.filter((b) => b !== chaseSegment);
    freeCamera = chaseOffered ? freeCameraButton : null;
    paneTools = chaseOffered ? paneToolsBox : null;
    if (!chaseOffered) {
      chaseSegment?.remove();
      paneToolsBox?.remove();
      return;
    }
    if (chaseSegment !== null && !chaseSegment.isConnected) segmentGroup?.append(chaseSegment);
    if (paneToolsBox !== null && !paneToolsBox.isConnected) (arrow ?? actions).before(paneToolsBox);
  };
  syncChaseOffer();
  const aidButtons = [...hud.querySelectorAll<HTMLButtonElement>('[data-aid]')];
  const sightButtons = [...hud.querySelectorAll<HTMLButtonElement>('[data-sight]')];
  const panelButtons = [...hud.querySelectorAll<HTMLButtonElement>('[data-panel]')];
  const collapsed = { ...opts.collapsed };
  const aidsBox = query(hud, 'aids', HTMLElement);
  const legendItems = new Map(
    (solo ? SOLO_AIDS : AIDS).map(([aid]) => {
      const li = hud.querySelector<HTMLElement>(`[data-aid-legend="${aid}"]`);
      if (li === null) throw new Error(`no legend item for ${aid}`);
      return [aid, li] as const;
    }),
  );
  const keysToggle = query(hud, 'keysToggle', HTMLButtonElement);
  const legendToggle = query(hud, 'aidLegendToggle', HTMLButtonElement);
  const aidLegend = query(hud, 'aidLegend', HTMLElement);
  legendToggle.title = t('aidLegend');
  legendToggle.setAttribute('aria-label', t('aidLegend'));
  // On a short cockpit the chevron flips between the drive keys and the full list; not persisted.
  let shortCockpit = false;
  let allKeys = false;
  // On a short screen the brief and the key legend each have a state of their own; not persisted.
  let shortScreen = false;
  /** The brief folds away on the first drive input: on a short screen, and where it floats over the cockpit. */
  const foldsBrief = (): boolean => opts.swap !== 'yard' && (shortScreen || mirrorsOnly);
  let briefOpen = true;
  let briefDone = false;
  let keysOpen = false;
  let aidOpen = false;
  /** Set by `syncAidSpill`: the open aid legend, in flow, would push the panels out of the default pane. */
  let aidSpills = false;
  /** Where the open aid legend stands over the top view instead of in the panels' flow. */
  const aidOverlay = (): boolean => shortScreen || aidSpills;
  /** Whether the pane has a corner for the free camera button: set by `fitFreeCamera`. */
  let freeCameraFits = true;
  const syncFreeCamera = (): void => {
    if (freeCamera === null) return;
    setHidden(freeCamera, view !== 'chase' || !freeCameraFits);
    // An open key list of a short screen or aid legend overlay opens over the corner: the button steps aside but keeps its box, so the framing stays.
    freeCamera.toggleAttribute(
      'data-covered',
      (shortScreen && keysOpen) || (aidOverlay() && aidOpen),
    );
  };
  /**
   * The button stands over the pane's bottom edge, in the divider's reserve, or at the pane's own edge
   * where no divider is shown. Where the panels still reach it, it has no corner, so it stays away; K still toggles.
   */
  const fitFreeCamera = (): void => {
    if (freeCamera === null) return;
    setHidden(freeCamera, view !== 'chase');
    if (freeCamera.hidden) return;
    const box = freeCamera.getBoundingClientRect();
    freeCameraFits = ![...root.querySelectorAll(CHROME_SELECTOR)].some((el) => {
      if (el === freeCamera) return false;
      const r = el.getBoundingClientRect();
      return (
        r.width > 0 &&
        r.left < box.right &&
        box.left < r.right &&
        r.top < box.bottom &&
        box.top < r.bottom
      );
    });
    syncFreeCamera();
  };
  /** What the key legend lists over a cockpit shorter than `SHORT_HEIGHT` (`short`) or not. */
  const setLegendState = (short: boolean): void => {
    legend.toggleAttribute('data-collapsed', shortScreen ? !keysOpen : !short && collapsed.keys);
    legend.toggleAttribute('data-drive-only', !shortScreen && short && !allKeys);
  };
  const syncToggles = (): void => {
    for (const b of viewButtons) b.setAttribute('aria-pressed', String(b.dataset['view'] === view));
    syncFreeCamera();
    for (const b of aidButtons) {
      const aid = b.dataset['aid'] as keyof AidFlags;
      b.setAttribute('aria-pressed', String(aids[aid]));
      b.disabled = view === 'chase' && TOP_DOWN_AIDS.includes(aid);
      const item = legendItems.get(aid);
      if (item === undefined) throw new Error(`no legend item for ${aid}`);
      item.toggleAttribute('data-disabled', b.disabled);
      if (b.disabled) b.title = t('aidTopViewOnly');
      else b.removeAttribute('title');
    }
    for (const b of sightButtons) {
      b.setAttribute('aria-pressed', String(sight[b.dataset['sight'] as keyof SightFlags]));
    }
    for (const b of panelButtons) {
      const panel = b.dataset['panel'] as keyof CollapsedPanels;
      // The angle readouts show only with the angle display aid.
      b.disabled = panel === 'gauges' && !aids.pivots;
      b.setAttribute('aria-expanded', String(!b.disabled && !collapsed[panel]));
      if (b.disabled) b.title = t('panelGaugesNeedsAid');
      else b.removeAttribute('title');
    }
    const keysExpanded = shortScreen ? keysOpen : shortCockpit ? allKeys : !collapsed.keys;
    keysToggle.setAttribute('aria-expanded', String(keysExpanded));
    legend.toggleAttribute('data-overlay', shortScreen);
    setLegendState(shortCockpit);
    topDown.toggleAttribute('data-short', shortScreen);
    topDown.toggleAttribute('data-aid-overlay', aidOverlay());
    setHidden(aidLegend, !aidOpen);
    legendToggle.setAttribute('aria-expanded', String(aidOpen));
    setHidden(briefToggle, !foldsBrief());
    briefToggle.setAttribute('aria-expanded', String(briefOpen));
    goal.toggleAttribute('data-folds', foldsBrief());
    goal.toggleAttribute('data-collapsed', foldsBrief() && !briefOpen);
    goalTasks.fit();
    setHidden(aidsBox, collapsed.aids);
    if (gaugeBox !== null) setHidden(gaugeBox, !aids.pivots || collapsed.gauges);
  };
  syncToggles();
  /** Runs before anything measures the panels: the brief's state is part of their height. */
  const syncShortScreen = (): void => {
    const now = root.clientHeight < SHORT_SCREEN;
    if (now === shortScreen) return;
    shortScreen = now;
    keysOpen = false;
    aidOpen = false;
    briefOpen = !briefDone;
    syncToggles();
  };
  const syncReserve = (): void =>
    syncToolbarReserve(root, topDown, toolbar, opts.pedalsBox, aidOverlay());
  /**
   * Runs before anything measures the panels, after `syncShortScreen`. Judged at the default share
   * alone, the one the split falls back to with panels too tall for it, so the legend does not flip
   * as the divider moves.
   */
  const syncAidSpill = (): void => {
    aidSpills = false;
    if (aidOpen && !shortScreen) {
      const width = root.clientWidth;
      const height = root.clientHeight;
      const share = DEFAULT_TOP_DOWN_LAYOUT[orientationOf(width, height)];
      // rounded as `computeViewports` rounds it
      const pane =
        width >= height
          ? { width: Math.round(share * width), height }
          : { width, height: height - Math.round((1 - share) * height) };
      topDown.removeAttribute('data-aid-overlay');
      const panels = measurePanelsBottom(topDown, infoRow, pane.width, syncReserve);
      aidSpills = panels + (parseFloat(getComputedStyle(topDown).paddingBottom) || 0) > pane.height;
    }
    topDown.toggleAttribute('data-aid-overlay', aidOverlay());
  };

  const selectView = (mode: TopDownMode): void => {
    view = mode;
    if (mode !== 'chase') lastOther = mode;
    syncToggles();
    emit({ type: 'topDown', mode });
  };
  for (const b of allViewButtons) {
    b.addEventListener('click', () => selectView(b.dataset['view'] as TopDownMode), { signal });
  }
  for (const b of aidButtons) {
    b.addEventListener(
      'click',
      () => {
        const aid = b.dataset['aid'] as keyof AidFlags;
        aids[aid] = !aids[aid];
        syncToggles();
        emit({ type: 'aid', aid, on: aids[aid] });
      },
      { signal },
    );
  }
  for (const b of sightButtons) {
    b.addEventListener(
      'click',
      () => {
        const flag = b.dataset['sight'] as keyof SightFlags;
        sight[flag] = !sight[flag];
        syncToggles();
        emit({ type: 'sight', flag, on: sight[flag] });
      },
      { signal },
    );
  }
  const togglePanel = (panel: keyof CollapsedPanels): void => {
    collapsed[panel] = !collapsed[panel];
    syncToggles();
    emit({ type: 'collapse', panel, collapsed: collapsed[panel] });
  };
  for (const b of panelButtons) {
    b.addEventListener('click', () => togglePanel(b.dataset['panel'] as keyof CollapsedPanels), {
      signal,
    });
  }
  legendToggle.addEventListener(
    'click',
    () => {
      aidOpen = !aidOpen;
      if (aidOpen && shortScreen) keysOpen = false;
      syncToggles();
      // A hidden list keeps its scroll; it opens at the top.
      if (aidOpen) aidLegend.scrollTop = 0;
      emit({ type: 'aidLegend' });
    },
    { signal },
  );
  keysToggle.addEventListener(
    'click',
    () => {
      if (shortScreen) {
        keysOpen = !keysOpen;
        if (keysOpen) aidOpen = false;
        syncToggles();
        // A hidden list keeps its scroll; it opens at the top.
        if (keysOpen) keysList.scrollTop = 0;
      } else if (shortCockpit) {
        allKeys = !allKeys;
        syncToggles();
      } else togglePanel('keys');
    },
    { signal },
  );
  briefToggle.addEventListener(
    'click',
    () => {
      briefOpen = !briefOpen;
      syncToggles();
      emit({ type: 'brief' });
    },
    { signal },
  );
  const resetView = query(hud, 'resetView', HTMLButtonElement);
  resetView.title = t('resetView');
  resetView.setAttribute('aria-label', t('resetView'));
  resetView.addEventListener('click', () => emit({ type: 'resetView' }), { signal });
  /** Another view switches to the outside view first, so the segments follow. */
  const toggleFree = (): void => {
    if (view !== 'chase') selectView('chase');
    emit({ type: 'freeCamera' });
  };
  if (freeCameraButton !== null) {
    const label = `${t('freeCamera')} (K)`;
    freeCameraButton.title = label;
    freeCameraButton.setAttribute('aria-label', label);
    freeCameraButton.addEventListener('click', toggleFree, { signal });
  }
  const pauseButton = query(actions, 'action', HTMLElement);
  pauseButton.title = `${t('pause')} (${t('keyEsc')})`;
  pauseButton.setAttribute('aria-label', t('pause'));
  pauseButton.addEventListener('click', () => emit({ type: 'pause' }), { signal });
  const restartButton = query(hud, 'restart', HTMLElement);
  restartButton.title = t('restart');
  restartButton.setAttribute('aria-label', t('restart'));
  restartButton.addEventListener('click', () => emit({ type: 'restart' }), { signal });
  const hitch = createHitchButton(hud, 'rigid' in opts, {
    emit,
    signal,
    pickUpOnly: opts.pickUpOnly === true,
  });

  const split = query(hud, 'split', HTMLElement);
  const splitReset = query(hud, 'splitReset', HTMLButtonElement);
  const divider = createSplitDivider(
    { root, split, handle: query(hud, 'splitHandle', HTMLElement), reset: splitReset },
    { emit, signal },
  );
  let splitState: TopDownSplit | null = null;
  let hasCockpit = false;
  /** Without a divider there is no strip to stand beside; true when that changed the button's corner. */
  const syncFlush = (): boolean => {
    const flush = split.hidden === true;
    if (paneTools === null || paneTools.hasAttribute('data-flush') === flush) return false;
    paneTools.toggleAttribute('data-flush', flush);
    return true;
  };

  const keyboardLike = matchMedia('(hover: hover) and (pointer: fine)');
  let typed = false;
  const syncLegend = (): void => setHidden(legend, !keyboardLike.matches && !typed);
  syncLegend();
  keyboardLike.addEventListener('change', syncLegend, { signal });
  // Registered after the controls' keyboard listener, so defaultPrevented marks a key it handled.
  window.addEventListener(
    'keydown',
    (e) => {
      const viewAction = actionFor('view', e);
      const mode = viewAction === undefined ? undefined : VIEW_OF[viewAction];
      if (
        isAction('splitReset', e) &&
        !split.hidden &&
        !splitReset.disabled &&
        !e.defaultPrevented &&
        !e.repeat &&
        !isFormField(e.target) &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        emit({ type: 'splitReset' });
        e.preventDefault();
      }
      if (
        freeCamera !== null &&
        viewAction === 'freeCamera' &&
        !e.defaultPrevented &&
        !e.repeat &&
        !isFormField(e.target) &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        toggleFree();
        e.preventDefault();
      }
      if (
        mode !== undefined &&
        !mirrorsOnly &&
        (mode !== 'chase' || chaseOffered) &&
        !e.defaultPrevented &&
        !e.repeat &&
        !isFormField(e.target) &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        selectView(mode);
        e.preventDefault();
      }
      if (typed || !e.defaultPrevented) return;
      typed = true;
      syncLegend();
    },
    { signal },
  );

  /** A gear other than P has been selected: the start hint is done. */
  let started = false;

  let lastControl: SimSnapshot['control'] | null = null;
  /** On a short screen the first drive input collapses the brief, and any later change closes the open overlay. */
  const onControl = (c: SimSnapshot['control']): void => {
    const changed =
      lastControl !== null &&
      (c.steer !== lastControl.steer ||
        c.lever !== lastControl.lever ||
        c.brake !== lastControl.brake ||
        c.gear !== lastControl.gear);
    lastControl = c;
    // his snapshot's control is the AI driver's, not an input of his
    if (driver && ((shortScreen && keysOpen) || (aidOverlay() && aidOpen)) && changed) {
      keysOpen = false;
      aidOpen = false;
      syncToggles();
    }
    if (briefDone || !isDrivingInput(c)) return;
    briefDone = true;
    if (foldsBrief() && briefOpen) {
      briefOpen = false;
      syncToggles();
      emit({ type: 'brief' });
    }
  };

  const laidOutLegend = (): Required<Omit<MeasuredLegend, 'states'>> | null => {
    const r = legend.getBoundingClientRect();
    if (r.width === 0) return null;
    const stage = root.getBoundingClientRect();
    return { right: r.right - stage.left, height: stage.bottom - r.top, boxHeight: r.height };
  };
  const legendBox = (): Required<MeasuredLegend> | null => {
    const box = laidOutLegend();
    if (box === null) return null;
    let other = box.boxHeight;
    // The compact and overlay states hold at any cockpit height; the other is put back before it paints.
    if (!shortScreen && !cockpit.hasAttribute('data-compact')) {
      setLegendState(!shortCockpit);
      other = legend.getBoundingClientRect().height;
      setLegendState(shortCockpit);
    }
    const [short, tall] = shortCockpit ? [box.boxHeight, other] : [other, box.boxHeight];
    return { ...box, states: { below: SHORT_HEIGHT, short, tall } };
  };

  return {
    update(s, ahead = null) {
      onControl(s.control);
      gearSpeed.update(s);
      if (s.control.gear !== 'P') started = true;
      gauges?.update(s);

      hitch.update(s);

      const warning = toastFor(s, ahead, started, driver);
      toast.show(warning);

      counters.update(s);
    },
    setRunTime(runSeconds) {
      counters.setRunTime(runSeconds);
    },
    layout(views) {
      const { cockpit: c } = views;
      syncShortScreen();
      const spansRight = (r: Rect): boolean => r.x + r.width >= root.clientWidth - 1;
      setHidden(cockpit, c === null);
      if (c) {
        place(cockpit, c);
        // with no wheel or gears beside it, his legend has the view's width; its one column would reach the sight cue
        const compact =
          driver && c.width < (spansRight(c) ? COMPACT_WIDTH_WITH_LEVER : COMPACT_WIDTH);
        cockpit.toggleAttribute('data-compact', compact);
        // The compact legend already drops the view rows.
        const short = !compact && c.height < SHORT_HEIGHT;
        if (short !== shortCockpit) {
          shortCockpit = short;
          syncToggles();
        }
      }
      placeMirrors(mirrors, views);
      const insets = readSafeInsets();
      if (c) einweiser.placeCue(c, insets);
      const column = messageColumn(views, laidOutLegend(), insets);
      toastWrap.style.left = `${column.x}px`;
      toastWrap.style.top = `${column.y}px`;
      toastWrap.style.width = `${column.width}px`;
      toastWrap.toggleAttribute('data-cue-yields', column.cueYields);
      if (hasTopDown(views)) {
        place(topDown, views.topDown);
        placeKeysList(root, legend, keysList, toolbar, views.topDown, shortScreen);
      }
      // The finish/menu button sits at the screen's top-right corner, below the display cut-out.
      toastWrap.toggleAttribute(
        'data-reserve',
        column.y < insets.top + 1 && column.x + column.width >= root.clientWidth - insets.right - 1,
      );
      topDown.toggleAttribute('data-reserve', spansRight(views.topDown));
      if (hasTopDown(views)) syncReserve();
      hasCockpit = c !== null;
      divider.set(splitState, hasCockpit);
      // After the reserves, which narrow the toolbar.
      if (hasTopDown(views)) {
        syncSegmentRows(viewButtons);
        placeAidOverlay(root, aidsBox, aidLegend, views.topDown, aidOverlay());
      }
      if (paneTools !== null && hasTopDown(views)) {
        const td = views.topDown;
        paneTools.style.left = `${td.x}px`;
        paneTools.style.top = `${td.y}px`;
        paneTools.style.width = `${td.width}px`;
        paneTools.style.height = `${td.height}px`;
        syncFlush();
        fitFreeCamera();
      }
      if (c) {
        const td = views.topDown;
        const landscape = root.clientWidth >= root.clientHeight;
        split.style.left = `${td.x}px`;
        split.style.top = `${td.y}px`;
        split.style.height = `${td.height}px`;
        split.style.width = landscape ? '' : `${td.width}px`;
      }
      goalTasks.fit();
    },
    setSplit(next) {
      splitState = next;
      divider.set(next, hasCockpit);
      // layout() ran before this state was final.
      if (syncFlush()) fitFreeCamera();
    },
    panelsBottom(paneWidth) {
      syncShortScreen();
      syncAidSpill();
      return measurePanelsBottom(topDown, infoRow, paneWidth, syncReserve);
    },
    legendBox,
    onLegendResize(cb) {
      const observer = new ResizeObserver(cb);
      observer.observe(legend);
      abort.signal.addEventListener('abort', () => observer.disconnect());
    },
    setViewChanged(changed) {
      if (resetView.disabled === changed) resetView.disabled = !changed;
    },
    setFree(on) {
      freeCameraButton?.setAttribute('aria-pressed', String(on));
    },
    setSight(flags) {
      Object.assign(sight, flags);
      syncToggles();
    },
    setOffers(next) {
      chaseOffered = next.chase;
      syncChaseOffer();
      hud.toggleAttribute('data-interior', next.interior);
      keysList.innerHTML = keyRows(
        next.chase,
        next.look,
        mirrorsOnly,
        role,
        steps,
        opts.signalling ?? 'tail',
      );
      applyMessages(keysList);
      if (!chaseOffered && view === 'chase') selectView(lastOther);
      else syncToggles();
    },
    setTargetArrow(next) {
      placeTargetArrow(arrow, next);
    },
    setGoal(cue) {
      goalCueView.set(cue);
      goalTasks.set(cue.tasks);
    },
    setEinweiser(state) {
      einweiser.set(state);
    },
    setMouseLocked(locked) {
      einweiser.setMouseLocked(locked);
    },
    onAction(cb) {
      listeners.push(cb);
    },
    dispose() {
      divider.dispose();
      counters.dispose();
      abort.abort();
      hud.remove();
    },
  };
}
