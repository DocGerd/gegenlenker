import type { TrailerId, TruckId } from '../contracts/vehicle';

// No `three` import: the Blender param scripts load this module under plain Node.

export type CabStyle = 'day' | 'crew';
export type TruckBodyKind = 'tipper' | 'tarp' | 'box';
/** Twin rear tyres per side, or one wide single (4x4 off-road tyres, as on the front axle). */
export type RearTyres = 'twin' | 'single';

/**
 * How a truck looks in the perspective views. Render estimates, not Params: the sim and the
 * top-down view keep the vehicle data's dimensions, so a longer crew cab or single rear tyres
 * change no fingerprint, and the top-down wheel tokens stay twins.
 */
export type TruckLook = {
  readonly cab: { readonly style: CabStyle; readonly length: number };
  readonly body: { readonly kind: TruckBodyKind; readonly rearTyres: RearTyres };
};

export const TRUCK_LOOKS = {
  'arocs-1835-ak': {
    cab: { style: 'day', length: 2.2 },
    body: { kind: 'tipper', rearTyres: 'twin' },
  },
  'man-le-18-280': {
    cab: { style: 'crew', length: 3 },
    body: { kind: 'tarp', rearTyres: 'single' },
  },
  'man-tgm-18-290-gkw': {
    cab: { style: 'crew', length: 3 },
    body: { kind: 'box', rearTyres: 'twin' },
  },
  'man-tgm-18-290-mzgw': {
    cab: { style: 'crew', length: 3 },
    body: { kind: 'tarp', rearTyres: 'twin' },
  },
} as const satisfies Record<TruckId, TruckLook>;

export type TrailerShellKind = 'low-loader' | 'lafette' | 'light-mast' | 'compressor';

/** The perspective look of a trailer: a Hüffermann low-loader in THW blue, a bare Krone swap-body chassis, an AVS light-mast generator or a Kaeser compressor. */
export type TrailerLook = {
  readonly kind: TrailerShellKind;
  /** Tyre width (m) where it differs from `TRAILER_WHEEL_WIDTH`. */
  readonly wheelWidth?: number;
};

export const TRAILER_LOOKS = {
  'hueffermann-hpa-24-81-l': { kind: 'low-loader' },
  'krone-azw-18': { kind: 'lafette' },
  // tyres about 215 mm wide in the THW-SE photos
  'avs-dw-50-de-15': { kind: 'light-mast', wheelWidth: 0.22 },
  'kaeser-m42-thw': { kind: 'compressor' },
} as const satisfies Record<TrailerId, TrailerLook>;
