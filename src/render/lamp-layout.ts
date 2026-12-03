import type { TrailerSpec, TruckSpec } from '../contracts/vehicle';
import { truckAnchors } from '../vehicles/anchors';
import {
  bodyFrontX,
  CONTOUR_STRIP as STRIP,
  FLOOR_TOP,
  MARKER_HEIGHT,
  MARKER_LENGTH,
  MARKER_SPACING,
  MARKING_END_MARGIN as END_MARGIN,
  BODY_SHELL,
  markingBand,
  TARP_TOP,
  BOX_TOP,
  TIPPER_RIM,
  TIPPER_SHELL,
  TIPPER_WALL_TOP,
} from './body-dims';
import { CAB_LENGTH, FRAME_TOP, hex, metres, RELIEF, round } from './cab-dims';
import { TRAILER_LOOKS, TRUCK_LOOKS } from './livery';
import { REALISM_HUES as HUE } from './realism-hues';
import {
  ARM_WIDTH,
  DRAWBAR_SPREAD,
  LAFETTE,
  lafetteGuard,
  PLATE_RADIUS,
  lowLoaderDeck,
  RAMP_GAP,
  RAMP_HEIGHT,
  RAMP_WIDTH,
  bodyFrame,
  trailerFrame,
} from './trailer-dims';

// No `three` import: scripts/glb-params.mjs loads this module under plain Node.

/*
 * Every vehicle lamp (UN R48), in the frame of the rigid part that carries it: the truck body frame
 * for `cab` and `body`, the trailer body frame for `trailer`, the dolly frame for `dolly`. The
 * procedural detail, the shells' lens objects and the R48 test all read these lists.
 */

export type LampFn =
  | 'dipped-beam'
  | 'front-position'
  | 'front-indicator'
  | 'side-indicator'
  | 'side-marker'
  | 'end-outline-front'
  | 'end-outline-rear'
  | 'rear-position'
  | 'stop'
  | 'rear-indicator'
  | 'reversing'
  | 'rear-fog'
  | 'rear-plate'
  | 'work';

export type LampColour = 'white' | 'red' | 'amber';

/** UN R48 5.15. */
export const LAMP_COLOURS: Readonly<Record<LampFn, LampColour>> = {
  'dipped-beam': 'white',
  'front-position': 'white',
  'front-indicator': 'amber',
  'side-indicator': 'amber',
  'side-marker': 'amber',
  'end-outline-front': 'white',
  'end-outline-rear': 'red',
  'rear-position': 'red',
  stop: 'red',
  'rear-indicator': 'amber',
  reversing: 'white',
  'rear-fog': 'red',
  'rear-plate': 'white',
  work: 'white',
};

/** An amber side marker that flashes with the same-side indicators (R48 6.18.7). */
const FLASHING_MARKER: readonly LampFn[] = ['side-marker', 'side-indicator'];

export type LampPart = 'cab' | 'body' | 'trailer' | 'dolly';
export type LampFacing = 'front' | 'rear' | 'left' | 'right';
export type Range = readonly [number, number];
export type Box3 = readonly [x: Range, y: Range, z: Range];

export type Lamp = {
  readonly id: string;
  /** One lens can carry several functions, such as a combined rear position and stop lamp. */
  readonly fns: readonly LampFn[];
  readonly side: -1 | 0 | 1;
  readonly part: LampPart;
  readonly facing: LampFacing;
  /** The lens; its face towards the part touches the surface it sits on. */
  readonly box: Box3;
  /** Unlit lens colour, sRGB. */
  readonly hue: number;
  /** With the shell on, the shell's lens object draws it; otherwise the procedural detail does. */
  readonly shell: boolean;
  /** What carries it: the part's own surface (a shell face or the procedural body), or a detail part. */
  readonly seat: 'part' | 'detail';
};

/** A carrier for lamps where the part has no face; drawn by whoever draws its lamps. */
export type Bracket = { readonly part: LampPart; readonly box: Box3; readonly shell: boolean };

export type LampLayout = { readonly lamps: readonly Lamp[]; readonly brackets: readonly Bracket[] };

export const LENS_DEPTH = 0.05; // rear and side lenses stand this far proud
export const FRONT_LENS_DEPTH = 0.02; // front lenses stay behind the front plate
/** Headlamp unit chambers, outboard first, as shares of `cab.headlampWidth`. */
export const HEADLAMP_CHAMBERS = [
  [['front-indicator'], 0.2],
  [['front-position'], 0.15],
  [['dipped-beam'], 0.65],
] as const satisfies readonly (readonly [readonly LampFn[], number])[];
/** Rear cluster chambers, outboard first, as shares of `tailLamp.width`; reversing keeps fog and stop apart. */
export const TAIL_CHAMBERS = [
  [['rear-indicator'], 0.25],
  [['rear-position', 'stop'], 0.25],
  [['reversing'], 0.3],
  [['rear-fog'], 0.2],
] as const satisfies readonly (readonly [readonly LampFn[], number])[];
export const SMALL_LAMP = { width: 0.08, height: 0.05 } as const; // end-outline markers, repeaters
const FRONT_MARKER_INSET = 0.13; // cab front end-outline marker, clear of the chamfered corners
const FRONT_MARKER_ABOVE_GLASS = 0.015;
const REPEATER = { behindFront: 1.75, aboveFrame: 0.25 } as const; // cat 6 side indicator
const CAB_MARKER_BEHIND_FRONT = 2.9; // rear edge, inside R48 6.18.4.3's 3 m
const SIDE_MARKER_REACH = 3; // R48 6.18.4.3, foremost marker from the front
const TRAILER_FRONT = { bracket: 0.1, inset: 0.005, gap: 0.01 } as const;
/** Width (m) above which end-outline markers may be fitted: R48 6.13.1, StVZO §51b(2) with §49a(1). */
const END_OUTLINE_FROM = 1.8;
const DOLLY_MARKER = { bracket: 0.05, relief: 0.02 } as const;
/**
 * A front position lamp on the front mudguard of wheels outboard of the body: `reach` is the
 * mudguard's outer radius over the tyre's (gap and thickness of `MUDGUARD` in `trailer_shell.py`), and
 * the bracket stands `along` that radius ahead of the axle, `rise` above the arch.
 */
const MUDGUARD_LAMP = { reach: 0.04, along: 0.7, rise: 0.08, depth: 0.04, inset: 0.02 } as const;
const REAR_CORNER = { length: 0.3, width: 0.1, height: 0.12 } as const; // lafette rear side marker block
const PLATE_LAMP = { halfWidth: 0.06, height: 0.03, belowGuardTop: 0.01 } as const;
/**
 * Rear work floodlights, not an R48 function. A pair on posts over the truck body's front wall (see
 * `truckWorkSill`), on a housing's rear edge `belowTop` under its top, or on a swap-body carrier's
 * lamp bar under its deck. A low-loader has none: its ramps carry no lamps, and its lamp carrier has
 * no room above the clusters. `housing` is the lamp box's depth, `lateral` its centre off the
 * centreline.
 */
export const WORK_LAMP = {
  width: 0.3,
  height: 0.12,
  lateral: 0.6,
  housing: 0.11,
  belowTop: 0.3,
  post: { halfWidth: 0.04, behindFront: [0.09, 0.02] },
} as const;
/** A swap-body carrier's rear lamps stay this far under its deck, which the swap body sets down over. */
const UNDER_DECK = 0.02;
const CARRIER_RELIEF = 0.01;

/**
 * The height the truck's work lamps stand on: a tarp's or a box's roof, or a tipper's wall top, which
 * is also above its shell's headboard rim. `glb-shells.test.ts` holds both to the shells.
 */
export function truckWorkSill(spec: TruckSpec): number {
  switch (TRUCK_LOOKS[spec.id].body.kind) {
    case 'tarp':
      return TARP_TOP;
    case 'box':
      return BOX_TOP;
    case 'tipper':
      return Math.max(TIPPER_WALL_TOP, FLOOR_TOP + TIPPER_SHELL.headboardHeight + TIPPER_RIM);
  }
}

/**
 * The white half of a stalk lamp at a rear top corner (R48 6.13.2(a), combined with the red one as
 * 6.13.9 allows): a lens facing forward on a short bracket standing out beside the body, so the main
 * mirrors see it past the body's side (a model choice).
 */
const REAR_VIEW = { out: 0.06, depth: 0.05, margin: 0.03, lift: 0.02 } as const;
/** End-outline lamps are excluded from the width, within 100 mm: (EU) 1230/2012 Annex I App. 1 Table II, item 6.1. */
const MAX_PROTRUSION = 0.095;
/**
 * The truck body's rear top corner: the lens top above the floor, how far the shell stands out past
 * the body's side there, how far the bracket reaches inboard to the shell's top, and how far forward
 * of the rear face the shell's top starts.
 */
function truckRearCorner(spec: TruckSpec): {
  top: number;
  edge: number;
  reach: number;
  setback: number;
} {
  const hw = metres(spec.width) / 2;
  const kind = TRUCK_LOOKS[spec.id].body.kind;
  if (kind === 'tipper' || kind === 'box') {
    // on the corner post, outboard of it
    return {
      top: kind === 'box' ? BOX_TOP : FLOOR_TOP + TIPPER_SHELL.wallHeight + TIPPER_RIM,
      edge: hw + BODY_SHELL.postProud,
      reach: 0,
      setback: 0,
    };
  }
  // at the tarpaulin's top, outboard of its side, on a bracket from the crown
  return {
    top: TARP_TOP,
    edge: hw - BODY_SHELL.tarpInset,
    reach: BODY_SHELL.tarpCrown,
    setback: BODY_SHELL.tarpSetback,
  };
}

const lateral = (side: number, from: number, to: number): Range =>
  side > 0 ? [from, to] : [-to, -from];
const r = ([a, b]: Range): Range => [round(a), round(b)];
const boxOf = (x: Range, y: Range, z: Range): Box3 => [r(x), r(y), r(z)];
const SIDES = [1, -1] as const;
const sideName = (side: number): string => (side > 0 ? 'left' : 'right');

/** The forward-facing white lamps at a rear corner, beside `edge` (the red end-outline lamp's outer side), over `z`. */
function rearViewLamps(
  sink: Sink,
  part: 'body' | 'trailer',
  rear: number,
  hw: number,
  edge: number,
  z: Range,
  reach = 0,
  setback = 0,
): void {
  const out = Math.min(REAR_VIEW.out, hw + MAX_PROTRUSION - edge);
  const height: Range = [z[0] - REAR_VIEW.margin, z[1] + REAR_VIEW.lift];
  for (const side of SIDES) {
    const across = lateral(side, edge, edge + out);
    sink.brackets.push({
      part,
      box: boxOf([rear - REAR_VIEW.depth, rear], lateral(side, edge - reach, edge + out), height),
      shell: false,
    });
    // inboard of the lens, the bracket runs on to a shell that starts ahead of the rear face
    if (setback > 0 && reach > 0) {
      sink.brackets.push({
        part,
        box: boxOf([rear, rear + setback], lateral(side, edge - reach, edge), height),
        shell: false,
      });
    }
    sink.lamps.push({
      id: `end-outline-view-${sideName(side)}`,
      fns: ['end-outline-front'],
      side,
      part,
      facing: 'front',
      box: boxOf([rear, rear + FRONT_LENS_DEPTH], across, z),
      hue: HUE.plateWhite,
      shell: false,
      seat: 'detail',
    });
  }
}

/** A work floodlight pair: lens boxes behind `housing` (an x range), at `z`, each side on `y` from the centreline. */
function workPair(
  sink: Sink,
  part: LampPart,
  housing: Range,
  z: Range,
  extra: (side: number) => Bracket[],
  centre: number = WORK_LAMP.lateral,
): void {
  const w = WORK_LAMP.width;
  for (const side of SIDES) {
    const y = lateral(side, centre - w / 2, centre + w / 2);
    sink.brackets.push(...extra(side), { part, box: boxOf(housing, y, z), shell: false });
    sink.lamps.push({
      id: `work-${sideName(side)}`,
      fns: ['work'],
      side,
      part,
      facing: 'rear',
      box: boxOf([housing[0] - LENS_DEPTH, housing[0]], y, z),
      hue: HUE.plateWhite,
      shell: false,
      seat: 'detail',
    });
  }
}

/** Marker centres along [x0, x1], as the procedural side marking spaces them. */
export function markerXs(x0: number, x1: number): number[] {
  const count = Math.max(2, Math.ceil((x1 - x0) / MARKER_SPACING) + 1);
  return Array.from(
    { length: count },
    (_, i) => x0 + MARKER_LENGTH + ((x1 - x0 - 2 * MARKER_LENGTH) * i) / (count - 1),
  );
}

/** Height offset along x: linear between [x, dz] breakpoints sorted by x, constant beyond them. */
export type Profile = readonly (readonly [number, number])[];

export function offsetAt(profile: Profile, x: number): number {
  const first = profile[0];
  if (first === undefined) return 0;
  let [px, pz] = first;
  if (x <= px) return pz;
  for (const [qx, qz] of profile.slice(1)) {
    if (x <= qx) return pz + ((qz - pz) * (x - px)) / (qx - px);
    [px, pz] = [qx, qz];
  }
  return pz;
}

/** A side contour run: its span, centre height, the room it has and the slope it follows. */
export type SideRun = {
  readonly span: Range;
  readonly zc: number;
  readonly room: number;
  readonly profile: Profile;
};

type Sink = { lamps: Lamp[]; brackets: Bracket[] };

function addChambers(
  sink: Sink,
  prefix: string,
  chambers: readonly (readonly [readonly LampFn[], number])[],
  outer: number,
  width: number,
  base: Omit<Lamp, 'id' | 'fns' | 'side' | 'box'>,
  x: Range,
  z: Range,
): void {
  for (const side of SIDES) {
    let from = outer;
    chambers.forEach(([fns, share], i) => {
      const to = from - width * share;
      sink.lamps.push({
        ...base,
        id: `${prefix}-${i}-${sideName(side)}`,
        fns,
        side,
        box: boxOf(x, lateral(side, to, from), z),
      });
      from = to;
    });
  }
}

function sideMarkers(
  sink: Sink,
  prefix: string,
  run: SideRun,
  hw: number,
  fns: readonly LampFn[],
  part: LampPart,
  shell: boolean,
  relief = LENS_DEPTH,
  y = hw,
): void {
  const half = Math.min(MARKER_HEIGHT, run.room) / 2;
  const xs = markerXs(...run.span);
  for (const side of SIDES) {
    xs.forEach((x, i) => {
      // on a slope the box rises to its higher end, so it stays on the sloped face
      const z =
        run.zc +
        Math.max(
          offsetAt(run.profile, x - MARKER_LENGTH / 2),
          offsetAt(run.profile, x + MARKER_LENGTH / 2),
        );
      sink.lamps.push({
        id: `${prefix}-${i}-${sideName(side)}`,
        fns,
        side,
        part,
        facing: side > 0 ? 'left' : 'right',
        box: boxOf([x - MARKER_LENGTH / 2, x + MARKER_LENGTH / 2], lateral(side, y, y + relief), [
          z - half,
          z + half,
        ]),
        hue: HUE.sideMarker,
        shell,
        seat: 'part',
      });
    });
  }
}

/** The truck body's side marking; `cabLength` is the cab it sits behind. */
export function truckSideRun(spec: TruckSpec, cabLength = CAB_LENGTH): SideRun {
  const a = truckAnchors(spec);
  const band = markingBand();
  return {
    span: [a.rearX + END_MARGIN, bodyFrontX(a.frontX, cabLength) - END_MARGIN],
    zc: (band.zLow + band.zHigh) / 2,
    room: FLOOR_TOP - FRAME_TOP,
    profile: [],
  };
}

/** Truck lamps with the body behind a cab of `cabLength`: the top-down cab, or a longer shell cab. */
export function truckLamps(spec: TruckSpec, cabLength = CAB_LENGTH): LampLayout {
  const a = truckAnchors(spec);
  const hw = metres(spec.width) / 2;
  const { cab, tailLamp } = spec;
  const front = a.frontX;
  const rear = a.rearX;
  const sink: Sink = { lamps: [], brackets: [] };
  const cabLamp = { part: 'cab', facing: 'front', shell: true, seat: 'part' } as const;

  // headlamp units in the bumper, whose face is at front + RELIEF
  const lampZ: Range = [
    FRAME_TOP + metres(cab.lampSill),
    FRAME_TOP + metres(cab.lampSill) + metres(cab.lampHeight),
  ];
  addChambers(
    sink,
    'headlamp',
    HEADLAMP_CHAMBERS,
    hw - metres(cab.headlampInset),
    metres(cab.headlampWidth),
    // clear lenses over silver reflectors, apart from the white bumper
    { ...cabLamp, hue: HUE.whiteAluminium },
    [front + RELIEF, front + RELIEF + FRONT_LENS_DEPTH],
    lampZ,
  );

  const glassTop = FRAME_TOP + metres(cab.glassSill) + metres(cab.glassHeight);
  const markerTop = glassTop + FRONT_MARKER_ABOVE_GLASS;
  for (const side of SIDES) {
    const outer = hw - FRONT_MARKER_INSET;
    sink.lamps.push({
      ...cabLamp,
      id: `end-outline-front-${sideName(side)}`,
      fns: ['end-outline-front'],
      side,
      box: boxOf(
        [front, front + RELIEF + FRONT_LENS_DEPTH],
        lateral(side, outer - SMALL_LAMP.width, outer),
        [markerTop - SMALL_LAMP.height, markerTop],
      ),
      hue: HUE.plateWhite,
    });
    const z = FRAME_TOP + REPEATER.aboveFrame;
    sink.lamps.push({
      ...cabLamp,
      id: `side-indicator-${sideName(side)}`,
      fns: ['side-indicator'],
      side,
      facing: side > 0 ? 'left' : 'right',
      box: boxOf(
        [front - REPEATER.behindFront, front - REPEATER.behindFront + SMALL_LAMP.width],
        lateral(side, hw, hw + LENS_DEPTH),
        [z, z + SMALL_LAMP.height],
      ),
      hue: HUE.sideMarker,
    });
  }

  const run = truckSideRun(spec, cabLength);
  sideMarkers(sink, 'side-marker', run, hw, FLASHING_MARKER, 'body', false);
  const foremost = Math.max(...markerXs(...run.span)) - MARKER_LENGTH / 2;
  if (front - foremost > SIDE_MARKER_REACH) {
    // a long cab pushes the body back: one more marker on the cab side
    const x0 = front - CAB_MARKER_BEHIND_FRONT;
    if (x0 < front - cabLength) throw new Error(`truckLamps: no cab side for ${spec.id}'s marker`);
    const half = Math.min(MARKER_HEIGHT, run.room) / 2;
    for (const side of SIDES) {
      sink.lamps.push({
        ...cabLamp,
        id: `side-marker-cab-${sideName(side)}`,
        fns: FLASHING_MARKER,
        side,
        facing: side > 0 ? 'left' : 'right',
        box: boxOf([x0, x0 + MARKER_LENGTH], lateral(side, hw, hw + LENS_DEPTH), [
          run.zc - half,
          run.zc + half,
        ]),
        hue: HUE.sideMarker,
      });
    }
  }

  const bodyLamp = { part: 'body', facing: 'rear', shell: false, seat: 'part' } as const;
  const rearX: Range = [rear - LENS_DEPTH, rear];
  addChambers(
    sink,
    'tail',
    TAIL_CHAMBERS,
    hw - metres(tailLamp.inset),
    metres(tailLamp.width),
    { ...bodyLamp, hue: HUE.tailLamp },
    rearX,
    [
      FRAME_TOP + metres(tailLamp.sill),
      FRAME_TOP + metres(tailLamp.sill) + metres(tailLamp.height),
    ],
  );
  for (const side of SIDES) {
    const outer = hw - STRIP;
    sink.lamps.push({
      ...bodyLamp,
      id: `end-outline-rear-${sideName(side)}`,
      fns: ['end-outline-rear'],
      side,
      box: boxOf(rearX, lateral(side, outer - SMALL_LAMP.width, outer), [
        FLOOR_TOP - STRIP / 2 - SMALL_LAMP.height,
        FLOOR_TOP - STRIP / 2,
      ]),
      hue: HUE.tailLamp,
    });
  }

  const corner = truckRearCorner(spec);
  const top = corner.top - REAR_VIEW.lift;
  rearViewLamps(
    sink,
    'body',
    rear,
    hw,
    corner.edge,
    [top - SMALL_LAMP.height, top],
    corner.reach,
    corner.setback,
  );

  // posts through the front wall (a tipper's headboard, a tarp's front) carry the work lamps over the body
  const bodyFront = bodyFrontX(front, cabLength);
  const [post0, post1] = WORK_LAMP.post.behindFront;
  const housing: Range = [bodyFront - WORK_LAMP.housing - 0.01, bodyFront - 0.01];
  const sill = truckWorkSill(spec);
  workPair(sink, 'body', housing, [sill, sill + WORK_LAMP.height], (side) => [
    {
      part: 'body',
      box: boxOf(
        [bodyFront - post0, bodyFront - post1],
        lateral(
          side,
          WORK_LAMP.lateral - WORK_LAMP.post.halfWidth,
          WORK_LAMP.lateral + WORK_LAMP.post.halfWidth,
        ),
        [FLOOR_TOP, sill],
      ),
      shell: false,
    },
  ]);
  return sink;
}

export type LampVariant = 'procedural' | 'shell';

/** Whether `variant` takes a turntable shell's own layout; a rigid trailer's shell carries the procedural lamps. */
const ownShellLayout = (spec: TrailerSpec, variant: LampVariant): boolean =>
  variant === 'shell' && spec.joint === 'turntable';

/** The trailer's side marking in `variant`: on the swap body, the deck slab or the lafette's side guard. */
export function trailerSideRun(spec: TrailerSpec, variant: LampVariant): SideRun {
  const f = bodyFrame(spec);
  const kind = TRAILER_LOOKS[spec.id].kind;
  const shell = ownShellLayout(spec, variant);
  if (shell && kind === 'lafette' && spec.joint === 'turntable') {
    const guard = lafetteGuard(spec);
    const [b0, b1] = LAFETTE.guardBars[1];
    return {
      span: [guard.span[0] + END_MARGIN, guard.span[1] - END_MARGIN],
      zc: (b0 + b1) / 2,
      room: MARKER_HEIGHT,
      profile: [],
    };
  }
  const deck = shell && kind === 'low-loader' ? lowLoaderDeck(spec) : null;
  return {
    span: [f.a.rearX + END_MARGIN, f.a.frontX - END_MARGIN],
    zc: f.isBox ? f.deck + STRIP : (f.deck + f.underside) / 2,
    room: f.isBox ? f.bodyHeight : f.deck - f.underside,
    profile:
      deck === null
        ? []
        : [
            [deck.slopeEnd, deck.rearDeck - f.deck],
            [deck.slopeStart, 0],
          ],
  };
}

/**
 * Trailer lamps in `variant`: the procedural trailer, or its shell (a lafette or a low-loader deck).
 * Amber side markers flash with the indicators (R48 6.18.7), which 6.5.3.1(c) accepts instead of an
 * O4's three category 5 lamps per side.
 */
export function trailerLamps(spec: TrailerSpec, variant: LampVariant): LampLayout {
  const f = bodyFrame(spec);
  const { a, hw, outerHw, deck, underside, isBox, bodyHeight } = f;
  const kind = TRAILER_LOOKS[spec.id].kind;
  const shell = ownShellLayout(spec, variant);
  // a swap-body carrier: its rear lamps stay on the frame, so it can drive out from under the body
  const carrier = kind === 'lafette';
  const lafette = shell && carrier;
  // the procedural low-loader's stand-in ramps carry no lamps either: they take the shell's carrier
  const lowDeck = kind === 'low-loader' ? lowLoaderDeck(spec) : null;
  const ownCarrier = !shell && (carrier || lowDeck !== null);
  const sink: Sink = { lamps: [], brackets: [] };
  const lamp = (l: Omit<Lamp, 'shell' | 'seat'> & Partial<Pick<Lamp, 'shell' | 'seat'>>): void => {
    sink.lamps.push({ shell: false, seat: 'part', ...l });
  };
  const outlined = 2 * outerHw > END_OUTLINE_FROM;
  const outboard = outerHw > hw;

  // front: position and end-outline markers side by side at each corner
  const frontZ: Range = isBox
    ? [deck - TRAILER_FRONT.bracket + 0.02, deck - 0.03]
    : [
        (deck + underside) / 2 - SMALL_LAMP.height / 2,
        (deck + underside) / 2 + SMALL_LAMP.height / 2,
      ];
  for (const side of SIDES) {
    if (isBox) {
      sink.brackets.push({
        part: 'trailer',
        box: boxOf(
          [a.frontX - TRAILER_FRONT.bracket, a.frontX],
          lateral(side, hw - TRAILER_FRONT.bracket, hw),
          [deck - TRAILER_FRONT.bracket, deck],
        ),
        shell: false,
      });
    }
    const seat = isBox ? 'detail' : 'part';
    const x: Range = [a.frontX, a.frontX + LENS_DEPTH];
    const outline = hw - TRAILER_FRONT.inset;
    const width = (TRAILER_FRONT.bracket - 2 * TRAILER_FRONT.inset - TRAILER_FRONT.gap) / 2;
    if (outlined) {
      lamp({
        id: `end-outline-front-${sideName(side)}`,
        fns: ['end-outline-front'],
        side,
        part: 'trailer',
        facing: 'front',
        box: boxOf(x, lateral(side, outline - width, outline), frontZ),
        hue: HUE.plateWhite,
        seat,
      });
    }
    if (outboard) {
      // within 150 mm of the overall width (6.9.4.1), which only the front mudguard reaches; the
      // THW-SE photos show the lamps inboard on the chassis, so this mount is a compliance choice
      const ax = Math.max(...a.rearAxles.map((axle) => axle.x));
      const reach = f.radius + MUDGUARD_LAMP.reach;
      const dx = MUDGUARD_LAMP.along * reach;
      const crown = f.radius + Math.sqrt(reach ** 2 - dx ** 2);
      const y = lateral(
        side,
        outerHw - MUDGUARD_LAMP.inset - SMALL_LAMP.width,
        outerHw - MUDGUARD_LAMP.inset,
      );
      const top = crown + MUDGUARD_LAMP.rise;
      sink.brackets.push({
        part: 'trailer',
        box: boxOf([ax + dx, ax + dx + MUDGUARD_LAMP.depth], y, [crown - MUDGUARD_LAMP.depth, top]),
        shell: false,
      });
      lamp({
        id: `front-position-${sideName(side)}`,
        fns: ['front-position'],
        side,
        part: 'trailer',
        facing: 'front',
        box: boxOf([ax + dx + MUDGUARD_LAMP.depth, ax + dx + MUDGUARD_LAMP.depth + LENS_DEPTH], y, [
          top - SMALL_LAMP.height,
          top,
        ]),
        hue: HUE.plateWhite,
        seat: 'detail',
      });
      continue;
    }
    const position = outline - width - TRAILER_FRONT.gap;
    lamp({
      id: `front-position-${sideName(side)}`,
      fns: ['front-position'],
      side,
      part: 'trailer',
      facing: 'front',
      box: boxOf(x, lateral(side, position - width, position), frontZ),
      hue: HUE.plateWhite,
      seat,
    });
  }

  // side markers, one on each drawbar arm, and on a lafette a block at each rear corner
  const run = trailerSideRun(spec, variant);
  if (lafette) {
    const outer = hw - LAFETTE.guardY[1];
    sideMarkers(
      sink,
      'side-marker',
      run,
      hw,
      FLASHING_MARKER,
      'trailer',
      true,
      LAFETTE.markRelief[1],
      outer,
    );
    for (const side of SIDES) {
      const x0 = a.rearX + LAFETTE.lampBar.depth;
      sink.brackets.push({
        part: 'trailer',
        box: boxOf([x0, x0 + REAR_CORNER.length], lateral(side, hw - REAR_CORNER.width, hw), [
          deck - REAR_CORNER.height,
          deck,
        ]),
        shell: true,
      });
      const pad = (REAR_CORNER.length - MARKER_LENGTH) / 2;
      const zPad = (REAR_CORNER.height - MARKER_HEIGHT) / 2;
      lamp({
        id: `side-marker-rear-${sideName(side)}`,
        fns: FLASHING_MARKER,
        side,
        part: 'trailer',
        facing: side > 0 ? 'left' : 'right',
        box: boxOf(
          [x0 + pad, x0 + pad + MARKER_LENGTH],
          lateral(side, hw, hw + LAFETTE.markRelief[1]),
          [deck - zPad - MARKER_HEIGHT, deck - zPad],
        ),
        hue: HUE.sideMarker,
        shell: true,
      });
    }
  } else {
    sideMarkers(sink, 'side-marker', run, hw, FLASHING_MARKER, 'trailer', false);
  }
  // a rigid drawbar belongs to the body, whose own side markers cover its length
  if (spec.joint === 'turntable') {
    const dollyFrame = trailerFrame(spec);
    // midway along the arms from the plate to the hinge, within R48 6.18.4's 3 m of the body's markers
    const xc = (PLATE_RADIUS + dollyFrame.kink) / 2;
    const armY = DRAWBAR_SPREAD * (1 - xc / a.eye.x) + ARM_WIDTH / 2;
    for (const side of SIDES) {
      const outer = armY + DOLLY_MARKER.bracket;
      const halfBracket = MARKER_LENGTH / 2 + 0.02;
      const halfZ = MARKER_HEIGHT / 2;
      sink.brackets.push({
        part: 'dolly',
        box: boxOf([xc - halfBracket, xc + halfBracket], lateral(side, armY, outer), [
          dollyFrame.plateMid - halfZ - 0.01,
          dollyFrame.plateMid + halfZ + 0.01,
        ]),
        shell: false,
      });
      lamp({
        id: `side-marker-dolly-${sideName(side)}`,
        fns: FLASHING_MARKER,
        side,
        part: 'dolly',
        facing: side > 0 ? 'left' : 'right',
        box: boxOf(
          [xc - MARKER_LENGTH / 2, xc + MARKER_LENGTH / 2],
          lateral(side, outer, outer + DOLLY_MARKER.relief),
          [dollyFrame.plateMid - halfZ, dollyFrame.plateMid + halfZ],
        ),
        hue: HUE.sideMarker,
        seat: 'detail',
      });
    }
  }

  // rear: the clusters, end-outline markers at the top and the plate lamp
  const { tailLamp, underrunGuard } = spec;
  const base = lowDeck === null ? deck : lowDeck.rearDeck;
  const tailZ: Range = [
    base + metres(tailLamp.sill),
    base + metres(tailLamp.sill) + metres(tailLamp.height),
  ];
  const outer = hw - metres(tailLamp.inset);
  const guardTop = metres(underrunGuard.lowerEdge) + metres(underrunGuard.height);
  // clusters below the deck hang on a bracket from the underrun guard's top to the underside
  const hung = tailZ[1] <= underside;
  if (hung) {
    if (tailZ[0] < guardTop)
      throw new Error(`trailerLamps: ${spec.id}'s tail lamps reach the underrun guard`);
    for (const side of SIDES) {
      sink.brackets.push({
        part: 'trailer',
        box: boxOf(
          [a.rearX, a.rearX + metres(underrunGuard.depth)],
          lateral(
            side,
            metres(underrunGuard.strutOffset) + metres(underrunGuard.strutWidth),
            outer + 0.03,
          ),
          [guardTop, underside],
        ),
        shell: false,
      });
    }
  }
  const rearX: Range = [a.rearX - LENS_DEPTH, a.rearX];
  addChambers(
    sink,
    'tail',
    TAIL_CHAMBERS,
    outer,
    metres(tailLamp.width),
    {
      part: 'trailer',
      facing: 'rear',
      hue: HUE.tailLamp,
      shell: false,
      seat: hung || ownCarrier ? 'detail' : 'part',
    },
    rearX,
    tailZ,
  );
  const bar: Range = [a.rearX, a.rearX + LAFETTE.lampBar.depth];
  // the shell draws the lamp bar or carrier; the procedural trailer needs it as a bracket
  if (ownCarrier) {
    sink.brackets.push({
      part: 'trailer',
      box:
        lowDeck === null
          ? boxOf(bar, [-hw, hw], [underside, deck])
          : // proud of the stand-in ramps' rear faces, so the two never share a plane
            boxOf(
              [a.rearX - CARRIER_RELIEF, lowDeck.carrierX],
              [-hw, hw],
              [deck, lowDeck.carrierTop],
            ),
      shell: false,
    });
  }
  const outlineAt = (): { y: (side: number) => Range; z: Range; edge: number } => {
    const near = (top: number, edge: number, width: number = SMALL_LAMP.width) => ({
      edge,
      y: (side: number) => lateral(side, edge - width, edge),
      z: [top - SMALL_LAMP.height - 0.02, top - 0.02] as Range,
    });
    if (carrier) return near(deck, hw - 0.02);
    if (lowDeck !== null) return near(lowDeck.carrierTop + 0.01, hw - 0.005, STRIP - 0.01);
    if (isBox) return near(deck + bodyHeight, hw - 0.005, STRIP - 0.01);
    return near(deck + RAMP_HEIGHT, RAMP_GAP + RAMP_WIDTH - 0.01);
  };
  if (outlined) {
    const outline = outlineAt();
    for (const side of SIDES) {
      lamp({
        id: `end-outline-rear-${sideName(side)}`,
        fns: ['end-outline-rear'],
        side,
        part: 'trailer',
        facing: 'rear',
        box: boxOf(rearX, outline.y(side), outline.z),
        hue: HUE.tailLamp,
        seat: ownCarrier ? 'detail' : 'part',
      });
    }
    rearViewLamps(sink, 'trailer', a.rearX, hw, outline.edge, outline.z);
  }
  if (carrier) {
    const top = deck - UNDER_DECK;
    workPair(
      sink,
      'trailer',
      [bar[1] - WORK_LAMP.housing, bar[1]],
      [top - WORK_LAMP.height, top],
      () => [],
    );
  } else if (isBox) {
    // a low, narrow body (a compressor canopy) takes them nearer its top and inside its width
    const z0 = deck + bodyHeight - Math.min(WORK_LAMP.belowTop, bodyHeight / 3);
    workPair(
      sink,
      'trailer',
      [a.rearX - WORK_LAMP.housing, a.rearX],
      [z0, z0 + WORK_LAMP.height],
      () => [],
      Math.min(WORK_LAMP.lateral, hw - WORK_LAMP.width / 2 - 0.05),
    );
  }
  lamp({
    id: 'rear-plate',
    fns: ['rear-plate'],
    side: 0,
    part: 'trailer',
    facing: 'rear',
    box: boxOf(
      rearX,
      [-PLATE_LAMP.halfWidth, PLATE_LAMP.halfWidth],
      [
        guardTop - PLATE_LAMP.belowGuardTop - PLATE_LAMP.height,
        guardTop - PLATE_LAMP.belowGuardTop,
      ],
    ),
    hue: HUE.plateWhite,
    seat: 'detail',
  });
  return sink;
}

/** A lens as the shell scripts draw it or check its face. */
const lensParams = (l: Lamp) => ({ id: l.id, box: l.box, facing: l.facing, hue: hex(l.hue) });

/** Lens objects and face checks for `tools/blender/cab_shell.py`. */
export function cabLampParams(spec: TruckSpec, cabLength: number) {
  const { lamps } = truckLamps(spec, cabLength);
  return { lenses: lamps.filter((l) => l.part === 'cab').map(lensParams) };
}

/** The detail lamps `tools/blender/body_shell.py` must give a face. */
export function bodyLampParams(spec: TruckSpec, cabLength: number) {
  const { lamps } = truckLamps(spec, cabLength);
  return {
    mounts: lamps.filter((l) => l.part === 'body' && l.seat === 'part').map(lensParams),
  };
}

/** The shell's own lenses and brackets, and the detail lamps it must give a face, for `trailer_shell.py`. */
export function trailerLampParams(spec: TrailerSpec) {
  const { lamps, brackets } = trailerLamps(spec, 'shell');
  const own = lamps.filter((l) => l.part === 'trailer');
  return {
    lenses: own.filter((l) => l.shell).map(lensParams),
    brackets: brackets.filter((b) => b.part === 'trailer' && b.shell).map((b) => b.box),
    mounts: own.filter((l) => !l.shell && l.seat === 'part').map(lensParams),
  };
}
