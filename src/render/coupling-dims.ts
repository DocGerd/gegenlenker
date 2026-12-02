import type { Param } from '../contracts/vehicle';
import { sharedJawHeight } from '../vehicles/anchors';
import { trailers, trucks } from '../vehicles/registry';
import { RAIL_HALF_GAP, RAIL_WIDTH } from './body-dims';
import { FRAME_TOP, hex, metres, round } from './cab-dims';
import { REALISM_HUES } from './realism-hues';

// No `three` import: scripts/glb-params.mjs loads this module under plain Node.

/*
 * The automatic bolt coupling of coupling.glb (issue #647), one asset for every truck. Its frame:
 * origin on the pin axis at the jaw centre (`truckAnchors().coupling`), +x toward the truck, +y left,
 * +z up. Mouth and lip-to-pin are the trucks' `coupling` Params; the rest is read off the Ringfeder
 * 4040/G150 drawing (`SOURCES.RF4040`) as render estimates, outside `dataFingerprint`.
 */

/** How far the bolt and its indicator pin rise while the jaw is open: the bolt's foot clears the eye's slot. */
export const BOLT_LIFT = 0.075;
/** The hand lever's pivot, in the coupling frame. */
export const LEVER_PIVOT = { x: 0.065, y: -0.07, z: 0.09 } as const;
/** The lever's swing toward the mouth while the jaw is open (the drawing's ca. 60°). */
export const LEVER_SWING = Math.PI / 3;

/**
 * How far the coupling head swivels about its pin either side of the truck's axis. A render estimate:
 * the sim's `couplingLimit` estimate for every trailer (80°), where it blocks, so the head follows
 * the drawbar over the whole reachable range; no source gives the Ringfeder 4040's swivel range.
 */
export const COUPLING_SWIVEL_LIMIT = (80 * Math.PI) / 180;

/** The head's yaw against the truck: with the drawbar while coupled, within the swivel range, else centred. */
export function couplingHeadYaw(coupled: boolean, couplingAngle: number): number {
  if (!coupled) return 0;
  return Math.max(-COUPLING_SWIVEL_LIMIT, Math.min(COUPLING_SWIVEL_LIMIT, -couplingAngle));
}

/** The head's fastest swivel (rad/s): quicker than any drawbar swing, so it only softens the jump where the jaw closes or opens. */
export const COUPLING_HEAD_SLEW = 8;

/** `yaw` moved toward `target` by at most the slew over `dt` s; no time passed or a negative `dt` (a replay seeking back) lands on it. */
export function slewHeadYaw(yaw: number, target: number, dt: number): number {
  if (dt <= 0) return target;
  const step = COUPLING_HEAD_SLEW * dt;
  return yaw + Math.max(-step, Math.min(step, target - yaw));
}

const SLOT_CLEARANCE = 0.005;

/** One value shared by every truck, else the single asset cannot fit them all. */
function shared(name: string, values: readonly Param[]): number {
  const [first, ...rest] = values;
  if (first === undefined || rest.some((p) => p.value !== first.value)) {
    throw new Error(`coupling.glb needs one ${name} for every truck`);
  }
  return metres(first);
}

const largest = (values: readonly Param[]): number => Math.max(...values.map((p) => metres(p)));

/** The params of `tools/blender/coupling_shell.py`, in metres. */
export function couplingShellParams() {
  const mouth = {
    width: shared(
      'mouth width',
      trucks.map((t) => t.coupling.mouthWidth),
    ),
    height: shared(
      'mouth height',
      trucks.map((t) => t.coupling.mouthHeight),
    ),
    depth: shared(
      'lip-to-pin distance',
      trucks.map((t) => t.coupling.mouthToPin),
    ),
  };
  const eyeWidth = largest(trailers.map((t) => t.eye.width));
  const eyeThickness = largest(trailers.map((t) => t.eye.thickness));
  const slot = {
    halfWidth: round(eyeWidth / 2 + SLOT_CLEARANCE),
    halfHeight: round(eyeThickness / 2 + SLOT_CLEARANCE),
    // the coupled eye's ring ends half its width ahead of the pin
    back: round(eyeWidth / 2 + 3 * SLOT_CLEARANCE),
  };
  return {
    schema: 1,
    mouth,
    funnel: { wall: 0.012, chamfer: 0.05, throatX: -0.05, throatChamfer: 0.01 },
    slot,
    jaw: { back: 0.09, halfWidth: 0.08, bottom: -0.06, top: 0.07 },
    housing: {
      x: [-0.045, 0.075],
      halfWidth: 0.055,
      top: 0.15,
      cap: { x: [-0.03, 0.06], halfWidth: 0.045, top: 0.165 },
      sleeve: { radius: 0.01, top: 0.18 },
    },
    boss: { radius: 0.035, bottom: -0.095, nutRadius: 0.024, nutBottom: -0.115 },
    shank: { radius: 0.055, flange: 0.177 },
    flange: { thickness: 0.018, halfWidth: 0.1, halfHeight: 0.07 },
    bolts: { halfY: 0.08, halfZ: 0.05, radius: 0.013, length: 0.012 },
    spring: { collar: [0.045, 0.04], can: [0.065, 0.05], cap: [0.05, 0.02] },
    // the frame's coupling crossmember between the rails, up to the frame top
    crossmember: {
      thickness: 0.02,
      halfWidth: round(RAIL_HALF_GAP - RAIL_WIDTH / 2),
      bottom: -0.09,
      top: round(FRAME_TOP - sharedJawHeight()),
    },
    bolt: {
      radius: 0.019,
      bottom: -0.05,
      top: 0.085,
      head: { radius: 0.026, height: 0.015 },
      // closed and locked, its end is flush with the sleeve
      indicator: { radius: 0.006, proud: 0 },
      lift: BOLT_LIFT,
    },
    lever: {
      pivot: [LEVER_PIVOT.x, LEVER_PIVOT.y, LEVER_PIVOT.z],
      hubRadius: 0.018,
      hubWidth: 0.02,
      tilt: round(Math.PI / 12),
      arm: [0.075, 0.009],
      knob: [0.03, 0.016],
    },
    hues: {
      body: hex(REALISM_HUES.anthracite),
      dark: hex(REALISM_HUES.chevronBlack),
      steel: hex(REALISM_HUES.whiteAluminium),
      indicator: hex(REALISM_HUES.contourRear),
      // the air coupling heads' covers: red supply line, yellow control line
      supply: hex(REALISM_HUES.contourRear),
      control: hex(REALISM_HUES.signalYellow),
    },
  };
}

export type CouplingShellParams = ReturnType<typeof couplingShellParams>;
