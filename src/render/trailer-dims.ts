import type { RigidTrailerSpec, TrailerSpec, TurntableTrailerSpec } from '../contracts/vehicle';
import { trailerAnchors } from '../vehicles/anchors';
import {
  CONTOUR_STRIP,
  MARKER_HEIGHT,
  MARKER_LENGTH,
  MARKER_SPACING,
  MARKING_END_MARGIN,
  RAIL_HALF_GAP,
  RAIL_WIDTH,
} from './body-dims';
import { hex, metres, round, TRUCK_WHEEL_RADIUS } from './cab-dims';
import { TRAILER_LOOKS, type TrailerLook } from './livery';
import { REALISM_HUES } from './realism-hues';

// No `three` import: scripts/glb-params.mjs loads this module under plain Node.

export const TRAILER_WHEEL_WIDTH = 0.3;
export const SWAP_BODY_HEIGHT = 2.7;
export const RAMP_HEIGHT = 1.2;
export const RAMP_WIDTH = 0.9;
export const RAMP_GAP = 0.15; // from the centreline to the inner ramp edge
export const RAMP_THICKNESS = 0.1;
export const DECK_PLATE = 0.1; // low-loader deck slab
export const BOX_FRAME_DEPTH = 0.25; // rails under a swap body
export const WHEEL_CLEARANCE = 0.02;
export const DRAWBAR_SPREAD = 0.45; // arm spacing at the turntable end
export const ARM_WIDTH = 0.12;
export const ARM_HEIGHT = 0.1;
export const PLATE_RADIUS = 0.5;
export const PLATE_THICKNESS = 0.1;
export const POST_HALF_WIDTH = 0.15;
export const AXLE_HALF_THICKNESS = 0.07;
export const SWING_MARGIN = 0.1;
/** The drawbar eye's block, in the dolly frame: reach behind and ahead of the eye, half width and half height. */
export const EYE_BLOCK = { back: 0.15, front: 0.05, halfWidth: 0.1, halfHeight: 0.07 } as const;
/**
 * The shell drawbar's render estimates (m), not Params: hinge knuckles (radius, half width) and pin,
 * head (length, half width, half height), damper sleeve (length, radius), shank, and the Haltefeder
 * wound about the pin (length, coil radius, wire radius, turns).
 */
export const DRAWBAR_SHELL = {
  knuckle: [0.05, 0.065],
  hingeRadius: 0.025,
  head: [0.12, 0.08, 0.06],
  sleeve: [0.1, 0.04],
  shankRadius: 0.021,
  shankOverlap: 0.01,
  spring: [0.12, 0.04, 0.008, 4],
} as const;

/** What a body needs whatever its joint. Body frame: the effective rear axle is the origin. */
export function bodyFrame(spec: TrailerSpec) {
  const a = trailerAnchors(spec);
  // a light-mast housing stands between its wheels, narrower than the overall width
  const outerHw = spec.width.value / 2000;
  const hw = (spec.housingWidth ?? spec.width).value / 2000;
  const look: TrailerLook = TRAILER_LOOKS[spec.id];
  const wheelWidth = look.wheelWidth ?? TRAILER_WHEEL_WIDTH;
  const track = spec.track.value / 1000;
  const deck = spec.deckHeight.value / 1000;
  // a closed body on the deck: a swap body, a light-mast housing or a compressor canopy
  const isBox = spec.body !== 'low-loader';
  const bodyHeight =
    spec.housingHeight === undefined
      ? isBox
        ? SWAP_BODY_HEIGHT
        : 0
      : spec.housingHeight.value / 1000 - deck;
  // Wheels, axles, plate and drawbar all stay below the deck's underside.
  const underside = deck - (isBox ? BOX_FRAME_DEPTH : DECK_PLATE);
  const radius = Math.min(TRUCK_WHEEL_RADIUS, (underside - WHEEL_CLEARANCE) / 2);
  const axleZ: readonly [number, number] = [
    radius - AXLE_HALF_THICKNESS,
    radius + AXLE_HALF_THICKNESS,
  ];
  return { a, hw, outerHw, track, wheelWidth, deck, isBox, bodyHeight, underside, radius, axleZ };
}

/**
 * Dimensions both the procedural turntable trailer and its shell derive from the Params. Dolly
 * frame: the turntable centre is the origin.
 */
export function trailerFrame(spec: TurntableTrailerSpec) {
  const body = bodyFrame(spec);
  const { hw, underside } = body;
  const a = trailerAnchors(spec);
  const plateTop = underside - WHEEL_CLEARANCE;
  const plateBottom = plateTop - PLATE_THICKNESS;
  const plateMid = (plateTop + plateBottom) / 2;
  // clear of the deck front as the body swings over the arms
  const kink = Math.min(
    Math.hypot(a.frontX - a.turntable.x, hw) + SWING_MARGIN,
    a.eye.x - SWING_MARGIN,
  );
  return { ...body, a, plateTop, plateBottom, plateMid, kink };
}

export type TrailerFrame = ReturnType<typeof trailerFrame>;

/** Whether the trailer's body is a swap body, a part of its own in the perspective views (`swap-body-visual.ts`). */
export const carriesSwapBody = (spec: TrailerSpec): spec is TurntableTrailerSpec =>
  spec.joint === 'turntable' && spec.body === 'box';

/** A rigid trailer's A-frame arms reach this far back under the body front. */
export const A_FRAME_OVERLAP = 0.2;

/**
 * A rigid trailer's A-frame, in the body frame: two arms hang under the deck front and narrow to the
 * eye. The drawbar is part of the body, so the eye stands at `a.eye.z` while the trailer is level.
 */
export function rigidFrame(spec: RigidTrailerSpec) {
  const body = bodyFrame(spec);
  const a = trailerAnchors(spec);
  return {
    ...body,
    a,
    armSpread: Math.min(DRAWBAR_SPREAD, body.hw - ARM_WIDTH / 2),
    armStart: a.frontX - A_FRAME_OVERLAP,
    armZ: body.underside - ARM_HEIGHT / 2,
  };
}

export type RigidFrame = ReturnType<typeof rigidFrame>;

/**
 * The pitch (rad, positive raises the eye) about the effective axle that puts a rigid trailer's eye at
 * `eyeHeight`; 0 at its level eye height, a render estimate that stays out of the fingerprint. The
 * eye stays at its reach in the body frame, so off that height it leaves its level reach in plan.
 */
export function rigidPitch(f: RigidFrame, eyeHeight: number): number {
  const reach = Math.hypot(f.a.eye.x, f.a.eye.z - f.radius);
  const elevation = (z: number): number =>
    Math.asin(Math.min(1, Math.max(-1, (z - f.radius) / reach)));
  return elevation(eyeHeight) - elevation(f.a.eye.z);
}

/** The shell A-frame's overrun coupling body behind the eye block (m): length, half width, half height. */
export const RIGID_COUPLER = { length: 0.45, halfWidth: 0.07, halfHeight: 0.06 } as const;

/**
 * The shell A-frame's jockey wheel (Stützrad), render estimates (m): its clamp `behind` the eye on the
 * right arm, tube and wheel sizes, the tube's reach above (`crank`) and below (`sleeve`) the clamp, the
 * leg telescoping out of it (its top `legTop` below the clamp, its `foot` above the wheel), and the
 * `travel` the leg winds up by before the tube swings back flat over the arm. Telescoping keeps the
 * stowed crank short of the truck's rails at full lock.
 */
export const JOCKEY = {
  behind: 0.9,
  tubeRadius: 0.03,
  wheelRadius: 0.1,
  wheelWidth: 0.06,
  crank: 0.25,
  sleeve: 0.35,
  legRadius: 0.022,
  legTop: 0.05,
  foot: 0.02,
  travel: 0.25,
} as const;

/** The jockey wheel's clamp in the body frame: on top of the right arm, beside it; the leg swings about it, along y. */
export function jockeyPivot(f: RigidFrame) {
  const r = ARM_HEIGHT / 2;
  const end = {
    x: f.a.eye.x - EYE_BLOCK.back - RIGID_COUPLER.length + r,
    y: RIGID_COUPLER.halfWidth - r,
  };
  const x = f.a.eye.x - JOCKEY.behind;
  const t = (x - f.armStart) / (end.x - f.armStart);
  const armY = f.armSpread + t * (end.y - f.armSpread);
  const armZ = f.armZ + t * (f.a.eye.z - f.armZ);
  return {
    x: round(x),
    y: round(-(armY + r + JOCKEY.tubeRadius + 0.01)),
    z: round(armZ + r + JOCKEY.tubeRadius),
  };
}

/**
 * The jockey wheel's pose against its authored one (upright, the wheel on level ground): the leg's
 * `slide` (m) up its tube and the tube's `swing` (rad) about the clamp, positive raising the wheel ahead.
 * Coupled it is wound up and swung back over the arm; uncoupled it stands on the ground under the pitch
 * `eyeHeight` gives.
 */
export function jockeyPose(
  f: RigidFrame,
  coupled: boolean,
  eyeHeight: number,
): { slide: number; swing: number } {
  if (coupled) return { slide: JOCKEY.travel, swing: -Math.PI / 2 };
  const pitch = rigidPitch(f, eyeHeight);
  const x = jockeyPivot(f).x;
  const centre = f.radius + (JOCKEY.wheelRadius - f.radius - x * Math.sin(pitch)) / Math.cos(pitch);
  return { slide: centre - JOCKEY.wheelRadius, swing: 0 };
}

/**
 * The pitch (rad, positive raises the eye) about the drawbar's hinge (`kink`, `plateMid`, lateral)
 * that puts the eye at `eyeHeight`; 0 at the eye's rest height. The bar is rigid, so off that height
 * the eye leaves its rest reach in plan.
 */
export function drawbarPitch(f: TrailerFrame, eyeHeight: number): number {
  const reach = Math.hypot(f.a.eye.x - f.kink, f.a.eye.z - f.plateMid);
  const elevation = (z: number): number =>
    Math.asin(Math.min(1, Math.max(-1, (z - f.plateMid) / reach)));
  return elevation(eyeHeight) - elevation(f.a.eye.z);
}

/**
 * The low-loader shell's machine deck, and the procedural detail that follows it in perspective.
 * Render estimates, not Params: the procedural deck and the top-down view keep the flat deck.
 */
export const LOW_LOADER = {
  carrierDepth: 0.08, // rear lamp carrier, ahead of rearX
  slopeLength: 0.95, // rear section sloping down to the ramps
  slopeDrop: 0.2,
  frontLength: 1.5, // raised front section over the dolly, ending ahead of its tyres' swing (trailer_shell.py)
  frontRise: 0.15,
} as const;

/** Where the low-loader shell's deck breaks, in the trailer body frame. */
export function lowLoaderDeck(spec: TrailerSpec) {
  const { a, deck } = bodyFrame(spec);
  const rearDeck = deck - LOW_LOADER.slopeDrop;
  const lampTop = rearDeck + metres(spec.tailLamp.sill) + metres(spec.tailLamp.height);
  const slopeEnd = a.rearX + LOW_LOADER.carrierDepth + RAMP_THICKNESS; // ramps fold up in between
  if (spec.rampHeight === undefined) {
    throw new Error(`lowLoaderDeck: ${spec.id} has no ramp height`);
  }
  return {
    carrierX: round(a.rearX + LOW_LOADER.carrierDepth),
    slopeEnd: round(slopeEnd),
    slopeStart: round(slopeEnd + LOW_LOADER.slopeLength),
    rearDeck: round(rearDeck),
    contourZ: round(lampTop + CONTOUR_STRIP),
    carrierTop: round(lampTop + 2 * CONTOUR_STRIP),
    frontStart: round(a.frontX - LOW_LOADER.frontLength),
    frontDeck: round(deck + LOW_LOADER.frontRise),
    rampTop: metres(spec.rampHeight),
  };
}

export type LowLoaderDeck = ReturnType<typeof lowLoaderDeck>;

/**
 * The lafette shell's rear lamp bar and white side guard, which carries the side marking. The bar
 * spans the frame's depth, underside to deck: nothing at the rear stands above the deck, which the
 * swap body sets down over.
 */
export const LAFETTE = {
  lampBar: { depth: 0.06 },
  guardBars: [
    [0.58, 0.68],
    [0.78, 0.88],
  ],
  guardY: [0.08, 0.03], // inner and outer inset from the half width
  startGap: 0.15, // ahead of the rear tyres
  endGap: 0.4, // behind the deck front
  markRelief: [0.01, 0.02], // contour strip and marker lamps off the guard's outer face
} as const;

/** The centre height of a lafette shell's rear contour, at the lamp bar's foot below its lamps; null for other looks. */
export function lafetteRearContour(spec: TrailerSpec): number | null {
  if (TRAILER_LOOKS[spec.id].kind !== 'lafette') return null;
  return round(bodyFrame(spec).underside + CONTOUR_STRIP / 2 + 0.01);
}

/** Plan radius about the turntable of the dolly tyres' corners, which sweep as the body turns. */
export function swingRadius(spec: TurntableTrailerSpec): number {
  const f = trailerFrame(spec);
  return Math.hypot(Math.abs(f.a.frontAxle.x) + f.radius, f.track / 2 + TRAILER_WHEEL_WIDTH / 2);
}

/** Where the lafette's side guard runs: from the rear tyres to clear of the dolly tyres' swing. */
export function lafetteGuard(spec: TurntableTrailerSpec) {
  const { a, radius } = trailerFrame(spec);
  const start = Math.max(...a.rearAxles.map((axle) => axle.x)) + radius + LAFETTE.startGap;
  const end = Math.min(a.frontX - LAFETTE.endGap, a.turntable.x - swingRadius(spec) - SWING_MARGIN);
  return { span: [round(start), round(end)] as const };
}

const HUES = {
  'low-loader': {
    base: hex(REALISM_HUES.thwBlue),
    wood: hex(REALISM_HUES.deckWood),
    black: hex(REALISM_HUES.chevronBlack),
    silver: hex(REALISM_HUES.whiteAluminium),
    red: hex(REALISM_HUES.contourRear),
    yellow: hex(REALISM_HUES.signalYellow),
  },
  lafette: {
    base: hex(REALISM_HUES.chevronBlack),
    white: hex(REALISM_HUES.liveryWhite),
    silver: hex(REALISM_HUES.whiteAluminium),
    red: hex(REALISM_HUES.contourRear),
    yellow: hex(REALISM_HUES.signalYellow),
    contour: hex(REALISM_HUES.contourSide),
  },
  'light-mast': {
    base: hex(REALISM_HUES.thwBlue),
    black: hex(REALISM_HUES.chevronBlack),
    grey: hex(REALISM_HUES.anthracite),
    silver: hex(REALISM_HUES.whiteAluminium),
    lens: hex(REALISM_HUES.plateWhite),
  },
  compressor: {
    base: hex(REALISM_HUES.thwBlue),
    black: hex(REALISM_HUES.chevronBlack),
    grey: hex(REALISM_HUES.anthracite),
    silver: hex(REALISM_HUES.whiteAluminium),
    lens: hex(REALISM_HUES.plateWhite),
  },
} as const;

/** Inputs of `tools/blender/trailer_shell.py`; the first hue is the livery's base colour. */
export function trailerShellParams(
  spec: TurntableTrailerSpec,
  look: TrailerLook = TRAILER_LOOKS[spec.id],
) {
  const f = trailerFrame(spec);
  const { a } = f;
  return {
    id: spec.id,
    schema: 4,
    kind: look.kind,
    width: metres(spec.width),
    rearX: round(a.rearX),
    frontX: round(a.frontX),
    deck: round(f.deck),
    underside: round(f.underside),
    track: round(f.track),
    wheelRadius: round(f.radius),
    axleZ: f.axleZ.map(round),
    wheelWidth: TRAILER_WHEEL_WIDTH,
    swingMargin: SWING_MARGIN,
    axleHalf: AXLE_HALF_THICKNESS,
    rearAxleXs: a.rearAxles.map((axle) => round(axle.x)),
    rail: { halfGap: RAIL_HALF_GAP, width: RAIL_WIDTH },
    ramp: { gap: RAMP_GAP, width: RAMP_WIDTH },
    marking: {
      strip: CONTOUR_STRIP,
      markerLength: MARKER_LENGTH,
      markerHeight: MARKER_HEIGHT,
      spacing: MARKER_SPACING,
      endMargin: MARKING_END_MARGIN,
    },
    guard: {
      depth: metres(spec.underrunGuard.depth),
      inset: metres(spec.underrunGuard.inset),
    },
    tailLamp: {
      inset: metres(spec.tailLamp.inset),
      width: metres(spec.tailLamp.width),
      sill: metres(spec.tailLamp.sill),
      height: metres(spec.tailLamp.height),
    },
    dolly: {
      eyeX: round(a.eye.x),
      eyeZ: round(a.eye.z),
      eyeBlock: EYE_BLOCK,
      turntableX: round(a.turntable.x),
      spread: DRAWBAR_SPREAD,
      armRadius: round(ARM_HEIGHT / 2),
      kink: round(f.kink),
      plateRadius: PLATE_RADIUS,
      plateTop: round(f.plateTop),
      plateBottom: round(f.plateBottom),
      plateMid: round(f.plateMid),
      postHalf: POST_HALF_WIDTH,
      axleX: round(a.frontAxle.x),
    },
    drawbar: {
      ...DRAWBAR_SHELL,
      eye: {
        bore: metres(spec.eye.bore),
        thickness: metres(spec.eye.thickness),
        width: metres(spec.eye.width),
        shank: metres(spec.eye.shank),
      },
    },
    ...(look.kind === 'low-loader' ? { lowLoader: lowLoaderDeck(spec) } : {}),
    ...(look.kind === 'lafette'
      ? { lafette: { ...LAFETTE, guardSpan: lafetteGuard(spec).span } }
      : {}),
    hues: HUES[look.kind],
  };
}

/** Inputs of the rigid branch of `tools/blender/trailer_shell.py`, in the body frame. */
export function rigidShellParams(
  spec: RigidTrailerSpec,
  look: TrailerLook = TRAILER_LOOKS[spec.id],
) {
  const f = rigidFrame(spec);
  const { a } = f;
  return {
    id: spec.id,
    schema: 4,
    kind: look.kind,
    width: metres(spec.width),
    housingWidth: round(2 * f.hw),
    rearX: round(a.rearX),
    frontX: round(a.frontX),
    deck: round(f.deck),
    top: round(f.deck + f.bodyHeight),
    underside: round(f.underside),
    track: round(f.track),
    wheelRadius: round(f.radius),
    axleZ: f.axleZ.map(round),
    wheelWidth: f.wheelWidth,
    axleHalf: AXLE_HALF_THICKNESS,
    rearAxleXs: a.rearAxles.map((axle) => round(axle.x)),
    rail: { halfGap: RAIL_HALF_GAP, width: RAIL_WIDTH },
    guard: {
      depth: metres(spec.underrunGuard.depth),
      inset: metres(spec.underrunGuard.inset),
    },
    aFrame: {
      start: round(f.armStart),
      spread: round(f.armSpread),
      z: round(f.armZ),
      width: ARM_WIDTH,
      height: ARM_HEIGHT,
      eyeX: round(a.eye.x),
      eyeZ: round(a.eye.z),
      eyeBlock: EYE_BLOCK,
      coupler: RIGID_COUPLER,
    },
    jockey: { ...JOCKEY, pivot: jockeyPivot(f) },
    eye: {
      bore: metres(spec.eye.bore),
      thickness: metres(spec.eye.thickness),
      width: metres(spec.eye.width),
    },
    hues: HUES[look.kind],
  };
}
