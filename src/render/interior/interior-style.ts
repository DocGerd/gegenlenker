import type { TruckSpec } from '../../contracts/vehicle';
import type { RealismHueKey } from '../realism-hues';

// No `three` import: scripts/glb-params.mjs loads this module under plain Node.

/**
 * How a part's surface shades in `interior-material.ts`: its grain, sheen and night glow. `glow` is
 * backlit (marks, needles, displays, switch symbols), `telltale` a dimmer lamp or button.
 */
export const SURFACES = [
  'plastic',
  'fabric',
  'grip',
  'rubber',
  'metal',
  'glow',
  'telltale',
] as const;
export type InteriorSurface = (typeof SURFACES)[number];

/** The surface of a part that names none: by its hue. */
const HUE_SURFACE: Readonly<Partial<Record<RealismHueKey, InteriorSurface>>> = {
  headliner: 'fabric',
  whiteAluminium: 'metal',
  dialMark: 'glow',
  needleOrange: 'glow',
  displayGlow: 'glow',
  warnRed: 'glow',
  radioGlow: 'glow',
  hazardRed: 'telltale',
};

export const surfaceOfHue = (hue: RealismHueKey): InteriorSurface => HUE_SURFACE[hue] ?? 'plastic';

/**
 * The glb carries each surface as its vertex colour's alpha byte: plastic opaque, the others in steps
 * an 8-bit quantisation keeps apart.
 */
export const ALPHA_STEP = 16;
export const surfaceAlpha = (surface: InteriorSurface): number =>
  255 - ALPHA_STEP * SURFACES.indexOf(surface);

/** The index into `SURFACES` of a decoded vertex alpha (0 to 1). */
export const surfaceIndex = (alpha: number): number =>
  Math.min(SURFACES.length - 1, Math.max(0, Math.round((255 - alpha * 255) / ALPHA_STEP)));

/** The hue of each interior part, per truck: perspective-only render estimates, like `livery.ts`. */
export type InteriorStyle = {
  readonly dash: {
    readonly top: RealismHueKey;
    readonly face: RealismHueKey;
    /** The defroster slots along the windscreen. */
    readonly defroster: RealismHueKey;
  };
  /** The cluster's hues, which the night glow keys on (`HUE_SURFACE`): no other part draws the display or lamp hues; the mark hue also lights the rocker symbols. */
  readonly cluster: {
    readonly dialRim: RealismHueKey;
    readonly dialFace: RealismHueKey;
    readonly mark: RealismHueKey;
    readonly redline: RealismHueKey;
    readonly needle: RealismHueKey;
    readonly display: RealismHueKey;
    readonly displayInk: RealismHueKey;
    readonly lamps: readonly [RealismHueKey, RealismHueKey, RealismHueKey, RealismHueKey];
  };
  readonly console: {
    readonly body: RealismHueKey;
    readonly panel: RealismHueKey;
    readonly knob: RealismHueKey;
    readonly rocker: RealismHueKey;
    readonly hazard: RealismHueKey;
    /** The backlit symbol on each rocker. */
    readonly glyph: RealismHueKey;
    /** The radio's display: its own hue, so the cluster's glow keys stay the cluster's. */
    readonly radioDisplay: RealismHueKey;
  };
  readonly instruments: {
    readonly ventFrame: RealismHueKey;
    readonly ventSlat: RealismHueKey;
    readonly gloveLid: RealismHueKey;
    readonly gloveHandle: RealismHueKey;
  };
  readonly doors: {
    readonly shell: RealismHueKey;
    readonly panel: RealismHueKey;
    readonly armrest: RealismHueKey;
    readonly pull: RealismHueKey;
    readonly pocket: RealismHueKey;
    /** The window seals and the pocket's cavity: rubber. */
    readonly seal: RealismHueKey;
    readonly standoff: RealismHueKey;
    readonly switchPlate: RealismHueKey;
    readonly switchKey: RealismHueKey;
    /** The B-pillar's trim cover. */
    readonly cover: RealismHueKey;
    /** The look-around door, sill and quarter panels. */
    readonly lining: RealismHueKey;
  };
  readonly header: {
    readonly lining: RealismHueKey;
    /** The visors' padded faces. */
    readonly visor: RealismHueKey;
    /** The visors' piping and hinge rods, and the crown's seal and seam strips. */
    readonly piping: RealismHueKey;
    /** The visors' hinge brackets. */
    readonly hardware: RealismHueKey;
  };
  readonly wheel: {
    readonly rim: RealismHueKey;
    readonly spoke: RealismHueKey;
    readonly hub: RealismHueKey;
    readonly column: RealismHueKey;
    readonly stalk: RealismHueKey;
  };
  readonly pillars: {
    readonly trim: RealismHueKey;
    /** The headliner-covered head, where the trim blends into the header. */
    readonly cap: RealismHueKey;
    /** The seam between trim and head. */
    readonly seal: RealismHueKey;
    /** The grab handle's bar and its stand-offs. */
    readonly grab: RealismHueKey;
    readonly grabMount: RealismHueKey;
  };
  readonly cabin: {
    readonly rearWall: RealismHueKey;
    readonly floor: RealismHueKey;
    readonly bulkhead: RealismHueKey;
  };
  readonly seats: {
    readonly base: RealismHueKey;
    readonly cushion: RealismHueKey;
    readonly insert: RealismHueKey;
    /** The seams across the inserts. */
    readonly seam: RealismHueKey;
    readonly back: RealismHueKey;
    readonly headrest: RealismHueKey;
    readonly bolster: RealismHueKey;
    readonly post: RealismHueKey;
    readonly webbing: RealismHueKey;
    readonly tongue: RealismHueKey;
    readonly release: RealismHueKey;
  };
};

/** Both trucks share one look today. */
const SHARED: InteriorStyle = {
  dash: { top: 'anthracite', face: 'chevronBlack', defroster: 'chevronBlack' },
  cluster: {
    dialRim: 'whiteAluminium',
    dialFace: 'dialBlack',
    mark: 'dialMark',
    redline: 'warnRed',
    needle: 'needleOrange',
    display: 'displayGlow',
    displayInk: 'dialBlack',
    lamps: ['warnRed', 'warnAmber', 'warnGreen', 'warnBlue'],
  },
  console: {
    body: 'anthracite',
    panel: 'chevronBlack',
    knob: 'whiteAluminium',
    rocker: 'anthracite',
    hazard: 'hazardRed',
    glyph: 'dialMark',
    radioDisplay: 'radioGlow',
  },
  instruments: {
    ventFrame: 'whiteAluminium',
    ventSlat: 'chevronBlack',
    gloveLid: 'anthracite',
    gloveHandle: 'whiteAluminium',
  },
  doors: {
    shell: 'anthracite',
    panel: 'headliner',
    armrest: 'anthracite',
    pull: 'whiteAluminium',
    pocket: 'chevronBlack',
    seal: 'chevronBlack',
    standoff: 'chevronBlack',
    switchPlate: 'chevronBlack',
    switchKey: 'headliner',
    cover: 'headliner',
    lining: 'anthracite',
  },
  header: {
    lining: 'headliner',
    visor: 'headliner',
    piping: 'anthracite',
    hardware: 'whiteAluminium',
  },
  wheel: {
    rim: 'anthracite',
    spoke: 'anthracite',
    hub: 'chevronBlack',
    column: 'anthracite',
    stalk: 'chevronBlack',
  },
  pillars: {
    trim: 'anthracite',
    cap: 'headliner',
    seal: 'chevronBlack',
    grab: 'headliner',
    grabMount: 'chevronBlack',
  },
  cabin: { rearWall: 'headliner', floor: 'anthracite', bulkhead: 'anthracite' },
  seats: {
    base: 'chevronBlack',
    cushion: 'anthracite',
    insert: 'headliner',
    seam: 'anthracite',
    back: 'anthracite',
    headrest: 'anthracite',
    bolster: 'anthracite',
    post: 'chevronBlack',
    webbing: 'chevronBlack',
    tongue: 'whiteAluminium',
    release: 'coneRed',
  },
};

/** Truck ids whose interior differs from `SHARED`. */
const BY_TRUCK: Readonly<Partial<Record<string, InteriorStyle>>> = {};

export const interiorStyle = (spec: TruckSpec): InteriorStyle => BY_TRUCK[spec.id] ?? SHARED;
