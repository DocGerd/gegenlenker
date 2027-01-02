import {
  DEFAULT_GRAPHICS,
  DEFAULT_LIGHTING,
  DEFAULT_TOP_DOWN_LAYOUT,
  GRAPHICS_PRESETS,
  LIGHTING_MODES,
  TOP_DOWN_SHARE_LIMITS,
  type AidFlags,
  type CollapsedPanels,
  type GraphicsPreset,
  type LightingMode,
  type DrivingView,
  type Orientation,
  type TopDownLayout,
} from '../contracts/render';
import {
  DEFAULT_FOV,
  DEFAULT_SIGNALLING,
  FOV_CHOICES,
  MOUSE_SENSITIVITIES,
  SIGNALLING_MODES,
  type Fov,
  type MouseSensitivity,
  type SignallingMode,
} from '../contracts/einweiser';
import { EXERCISE_IDS, ROLES } from '../contracts/exercise';
import { LAYOUT_IDS } from '../contracts/layout';
import { TRAILER_IDS, TRUCK_IDS, type TrailerId, type TruckId } from '../contracts/vehicle';
import type { Lang } from '../i18n/i18n';
import type { EntryRef } from './menu/catalogue';
import type { SightFlags } from '../render/scene-renderer';
import { swapParamsOf } from '../vehicles/swap-body';
import { SETTINGS_KEY, writeText } from './storage';

export type Settings = {
  readonly version: 1;
  readonly language: Lang;
  readonly theme: 'system' | 'light' | 'dark';
  readonly truckId: TruckId;
  readonly trailerId: TrailerId;
  /** The truck without a trailer, in either role; `trailerId` keeps the last trailer. */
  readonly solo: boolean;
  readonly aids: AidFlags;
  /** The Einweiser's sight areas: in the top view, and on the ground of his first-person view. */
  readonly sight: SightFlags;
  readonly topDown: DrivingView;
  readonly topDownLayout: TopDownLayout;
  readonly collapsed: CollapsedPanels;
  readonly graphics: GraphicsPreset;
  readonly lighting: LightingMode;
  readonly wideMirrors: boolean;
  /** Drives without the top-down view; chosen in the menu like the lighting. */
  readonly mirrorsOnly: boolean;
  /** What the last drive was, so the title can offer to continue it. */
  readonly lastEntry: EntryRef | null;
  /** The Einweiser's first-person field of view, horizontal degrees at 16:9. */
  readonly fov: Fov;
  readonly mouseSensitivity: MouseSensitivity;
  /** Mouse up looks down. */
  readonly invertMouse: boolean;
  /** How the Einweiser signals a turn; chosen in the setup like the lighting. */
  readonly signalling: SignallingMode;
};

const DEFAULT_AIDS: AidFlags = { pivots: true, path: true, tracks: false, ghost: true };
export const NO_SIGHT: SightFlags = { top: false, ground: false };
const DEFAULT_COLLAPSED: CollapsedPanels = { aids: false, gauges: false, keys: false };
const LANGS: readonly Lang[] = ['de', 'en'];
const THEMES: readonly Settings['theme'][] = ['system', 'light', 'dark'];
const TOP_DOWN: readonly DrivingView[] = ['follow', 'yard'];

const pick = <T extends string | number>(ids: readonly T[], v: unknown, fallback: T): T =>
  ids.find((id) => id === v) ?? fallback;

/** A finite number clamped to the orientation's limits; anything else is the default. */
const share = (orientation: Orientation, v: unknown): number => {
  const { min, max } = TOP_DOWN_SHARE_LIMITS[orientation];
  return typeof v === 'number' && Number.isFinite(v)
    ? Math.min(max, Math.max(min, v))
    : DEFAULT_TOP_DOWN_LAYOUT[orientation];
};

const flag = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Role, kind and id must all be known; anything else is no last entry. */
const entryRef = (v: unknown): EntryRef | null => {
  if (!isRecord(v)) return null;
  const { role: stored, kind, id } = v;
  const role = ROLES.find((r) => r === stored);
  if (role === undefined) return null;
  if (kind === 'exercise') {
    const known = EXERCISE_IDS.find((e) => e === id);
    return known === undefined ? null : { role, kind, id: known };
  }
  if (kind === 'yard') {
    const known = LAYOUT_IDS.find((l) => l === id);
    return known === undefined ? null : { role, kind, id: known };
  }
  return null;
};

/** Field by field: one bad value falls back alone instead of resetting every choice. */
export function loadSettings(raw: string | null, detected: Lang): Settings {
  let data: unknown;
  try {
    data = raw === null ? null : JSON.parse(raw);
  } catch {
    data = null;
  }
  const s = isRecord(data) && data['version'] === 1 ? data : {};
  const aids = isRecord(s['aids']) ? s['aids'] : {};
  const sight = isRecord(s['sight']) ? s['sight'] : {};
  const collapsed = isRecord(s['collapsed']) ? s['collapsed'] : {};
  const layout = isRecord(s['topDownLayout']) ? s['topDownLayout'] : {};
  return {
    version: 1,
    language: pick(LANGS, s['language'], detected),
    theme: pick(THEMES, s['theme'], 'system'),
    truckId: pick(TRUCK_IDS, s['truckId'], TRUCK_IDS[0]),
    trailerId: pick(TRAILER_IDS, s['trailerId'], TRAILER_IDS[0]),
    solo: flag(s['solo'], false),
    aids: {
      pivots: flag(aids['pivots'], DEFAULT_AIDS.pivots),
      path: flag(aids['path'], DEFAULT_AIDS.path),
      tracks: flag(aids['tracks'], DEFAULT_AIDS.tracks),
      ghost: flag(aids['ghost'], DEFAULT_AIDS.ghost),
    },
    sight: {
      top: flag(sight['top'], NO_SIGHT.top),
      ground: flag(sight['ground'], NO_SIGHT.ground),
    },
    topDown: pick(TOP_DOWN, s['topDown'], 'follow'),
    topDownLayout: {
      landscape: share('landscape', layout['landscape']),
      portrait: share('portrait', layout['portrait']),
    },
    collapsed: {
      aids: flag(collapsed['aids'], DEFAULT_COLLAPSED.aids),
      gauges: flag(collapsed['gauges'], DEFAULT_COLLAPSED.gauges),
      keys: flag(collapsed['keys'], DEFAULT_COLLAPSED.keys),
    },
    graphics: pick(GRAPHICS_PRESETS, s['graphics'], DEFAULT_GRAPHICS),
    lighting: pick(LIGHTING_MODES, s['lighting'], DEFAULT_LIGHTING),
    wideMirrors: flag(s['wideMirrors'], true),
    mirrorsOnly: flag(s['mirrorsOnly'], false),
    lastEntry: entryRef(s['lastEntry']),
    fov: pick(FOV_CHOICES, s['fov'], DEFAULT_FOV),
    mouseSensitivity: pick(MOUSE_SENSITIVITIES, s['mouseSensitivity'], 'medium'),
    invertMouse: flag(s['invertMouse'], false),
    signalling: pick(SIGNALLING_MODES, s['signalling'], DEFAULT_SIGNALLING),
  };
}

/** Which trailers an entry runs with: any or none, always one, or one that carries a swap body. */
export type Towing = 'any' | 'trailer' | 'swapBody';

/** The trailers an entry offers. */
export const towable = (towing: Towing): readonly TrailerId[] =>
  towing === 'swapBody' ? TRAILER_IDS.filter((id) => swapParamsOf(id) !== null) : TRAILER_IDS;

/** The trailer a run starts with; null: the truck solo. Where the entry does not take the stored choice, its first one. */
export function runTrailer(settings: Settings, towing: Towing): TrailerId | null {
  if (towing === 'any' && settings.solo) return null;
  const offered = towable(towing);
  return offered.includes(settings.trailerId) ? settings.trailerId : (offered[0] ?? null);
}

// Held in memory as well, so choices survive the session when storage is unavailable.
let current: Settings | null = null;

export function initSettings(settings: Settings): void {
  current = settings;
}

export function currentSettings(): Settings {
  if (current === null) throw new Error('settings not initialised');
  return current;
}

const graphicsListeners = new Set<(graphics: GraphicsPreset) => void>();

/** Called after the saved graphics preset changes; returns the unsubscribe. */
export function onGraphicsChange(listener: (graphics: GraphicsPreset) => void): () => void {
  graphicsListeners.add(listener);
  return () => graphicsListeners.delete(listener);
}

export function updateSettings(patch: Partial<Omit<Settings, 'version'>>): Settings {
  const before = currentSettings().graphics;
  current = { ...currentSettings(), ...patch };
  writeText(SETTINGS_KEY, JSON.stringify(current));
  if (current.graphics !== before) {
    for (const listener of graphicsListeners) listener(current.graphics);
  }
  return current;
}
