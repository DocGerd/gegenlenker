import type { TruckSpec } from '../../contracts/vehicle';
import type { RealismHueKey } from '../realism-hues';

// No `three` import: scripts/glb-params.mjs loads this module under plain Node.

/** The hue of each interior part, per truck: perspective-only render estimates, like `livery.ts`. */
export type InteriorStyle = {
  readonly dash: {
    readonly top: RealismHueKey;
    readonly face: RealismHueKey;
    /** The defroster slots along the windscreen. */
    readonly defroster: RealismHueKey;
  };
  /** The dial, display and lamp hues package G keys the night glow on: no other part draws the display or lamp hues (the dial and redline ones are shared within the cluster). */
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
    /** The look-around door, sill and quarter panels. */
    readonly lining: RealismHueKey;
  };
  readonly header: { readonly lining: RealismHueKey; readonly visor: RealismHueKey };
  readonly wheel: {
    readonly rim: RealismHueKey;
    readonly spoke: RealismHueKey;
    readonly hub: RealismHueKey;
    readonly column: RealismHueKey;
    readonly stalk: RealismHueKey;
  };
  readonly pillars: { readonly trim: RealismHueKey };
  readonly cabin: {
    readonly rearWall: RealismHueKey;
    readonly floor: RealismHueKey;
    readonly bulkhead: RealismHueKey;
  };
  readonly seats: {
    readonly base: RealismHueKey;
    readonly cushion: RealismHueKey;
    readonly insert: RealismHueKey;
    readonly back: RealismHueKey;
    readonly headrest: RealismHueKey;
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
    lining: 'anthracite',
  },
  header: { lining: 'headliner', visor: 'anthracite' },
  wheel: {
    rim: 'anthracite',
    spoke: 'anthracite',
    hub: 'chevronBlack',
    column: 'anthracite',
    stalk: 'chevronBlack',
  },
  pillars: { trim: 'anthracite' },
  cabin: { rearWall: 'headliner', floor: 'anthracite', bulkhead: 'anthracite' },
  seats: {
    base: 'chevronBlack',
    cushion: 'anthracite',
    insert: 'headliner',
    back: 'anthracite',
    headrest: 'anthracite',
  },
};

/** Truck ids whose interior differs from `SHARED`. */
const BY_TRUCK: Readonly<Partial<Record<string, InteriorStyle>>> = {};

export const interiorStyle = (spec: TruckSpec): InteriorStyle => BY_TRUCK[spec.id] ?? SHARED;
