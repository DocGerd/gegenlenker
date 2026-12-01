import { FRAME_TOP } from '../cab-dims';
import type { RealismHueKey } from '../realism-hues';
import type { InteriorStyle } from './interior-style';
import {
  type Anchors,
  B_PILLAR,
  box,
  EYE_PLANE_LAP,
  FACE,
  hexahedron,
  lane,
  REAR_WALL,
  ROOF_TOP,
  SKIN_GAP,
  type Solid,
  type Vec3,
} from './kernel';
import { type Face, pillow } from './soft';

/** Metres the forward door's rear end is behind the eye; it stops at the B-pillar if that is nearer. */
const DOOR_BACK = 0.2;
const DOOR_BOTTOM = 1.55;
/** The door tops rise from the sill at the windscreen to this much above it at the driver's end. */
export const DOOR_RISE = 0.4;
const DOOR_TOP_OVER_SILL = 0.07;

/** Height of the door tops: the sill, raised towards the driver but never above the eye. */
const doorTop = (a: Anchors, x: number): number =>
  Math.min(
    a.sill +
      DOOR_TOP_OVER_SILL +
      (DOOR_RISE * Math.max(0, a.glass - x)) / Math.max(1e-6, a.glass - a.eye[0] + 0.2),
    a.eye[2],
  );

const doorBack = (a: Anchors): number => Math.max(a.eye[0] - DOOR_BACK, a.sideRear);

/** The inner top edge of the door at `x`: the chord the door box draws between its ends. */
function doorEdge(a: Anchors, x: number): number {
  const back = doorBack(a);
  const t = (x - back) / (a.glass - back);
  return doorTop(a, back) + t * (doorTop(a, a.glass) - doorTop(a, back));
}

/** The door cards: metres under the eye of the armrest top, and how far the parts stand off the door. */
const DOOR_CARD = {
  armrestBelowEye: 0.45,
  armrestHeight: 0.07,
  armrestProud: 0.09,
  /** The lighter upper panel stays this far under the door top. */
  topGap: 0.04,
  /** The map pocket reaches from this far over the door bottom to this far under the armrest. */
  pocket: { overDoorBottom: 0.03, underArmrest: 0.11, proud: 0.05, lipProud: 0.068 },
  /** The grab handle rides this far over the armrest, standing this far off the card. */
  handle: { overArmrest: 0.12, proud: 0.07, radius: 0.015 },
  /** The window switches on the armrest: their plate and keys. */
  switches: { plateProud: 0.075, keys: 4, pitch: 0.04 },
} as const;

/**
 * The window seal runs this far from the cab's skin to this far, in a groove `groove` deep sunk in the
 * door top: the mirrors' lines of sight graze the door top, so nothing may stand above it. The rail's
 * seal hangs `rail` under the roof lining and the B-pillar's and A-pillar's stand `edge` off their faces.
 */
const SEAL = { from: 0.075, to: 0.025, groove: 0.02, rail: 0.03, edge: 0.012 } as const;
/** Metres the B-pillar's cover stands off the post. */
const COVER_PROUD = 0.012;

/** The body frame's axes, for pillows that lie along the door: length, across the cab, up. */
const AXES_FLAT: readonly [Vec3, Vec3, Vec3] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/** The span between two metres off the cab's centre line, on `side`. */
const off = (side: 1 | -1, from: number, to: number): [number, number] => lane(side, from, to);

/** Both door cards: a lighter upper panel, the armrest with its switches, the pull handle and the map pocket, and the window seals ahead of the eye plane. */
export function doorCards(a: Anchors, style: InteriorStyle): Solid[] {
  const [ex, , ez] = a.eye;
  const back = doorBack(a);
  const armTop = ez - DOOR_CARD.armrestBelowEye;
  const armBottom = armTop - DOOR_CARD.armrestHeight;
  const panel: [number, number] = [back + 0.03, ex + 0.6];
  const arm: [number, number] = [Math.max(back + 0.02, ex - 0.08), ex + 0.38];
  const pocketTop = armBottom - DOOR_CARD.pocket.underArmrest;
  const pocketBottom = DOOR_BOTTOM + DOOR_CARD.pocket.overDoorBottom;
  const parts: Solid[] = [];
  for (const side of [-1, 1] as const) {
    const strip = (proud: number): [number, number] => off(side, a.inner - proud, a.inner);
    const [y0, y1] = strip(0.008);
    const ring = (z: (x: number) => number): Vec3[] => [
      [panel[0], y0, z(panel[0])],
      [panel[1], y0, z(panel[1])],
      [panel[1], y1, z(panel[1])],
      [panel[0], y1, z(panel[0])],
    ];
    const [r0, r1] = strip(0.02);
    const edge = (lift: number): Vec3[] => {
      const z = (x: number): number => doorEdge(a, x) - DOOR_CARD.topGap - lift;
      return [
        [panel[0], r0, z(panel[0])],
        [panel[1], r0, z(panel[1])],
        [panel[1], r1, z(panel[1])],
        [panel[0], r1, z(panel[0])],
      ];
    };
    // the faces against the door and under the parts, which nothing sees
    const onDoor: Face = side > 0 ? 'y+' : 'y-';
    const doorFace = side > 0 ? FACE.y1 : FACE.y0;
    const hidden = [FACE.z0, doorFace];
    const proudCentre = (proud: number): number => side * (a.inner - proud / 2);
    parts.push(
      hexahedron(
        style.doors.panel,
        ring(() => armTop),
        ring((x) => doorEdge(a, x) - DOOR_CARD.topGap),
      ),
      // the roll along the panel's top edge
      hexahedron(style.doors.armrest, edge(0.03), edge(0)),
      pillow(
        style.doors.armrest,
        [(arm[0] + arm[1]) / 2, proudCentre(DOOR_CARD.armrestProud), (armTop + armBottom) / 2],
        AXES_FLAT,
        [(arm[1] - arm[0]) / 2, DOOR_CARD.armrestProud / 2, DOOR_CARD.armrestHeight / 2],
        0.03,
        [onDoor, 'z-', 'x-'],
      ),
      // the window switches on the armrest, ahead of the driver's elbow
      box(
        style.doors.switchPlate,
        [ex + 0.12, ex + 0.12 + DOOR_CARD.switches.keys * DOOR_CARD.switches.pitch + 0.02],
        strip(DOOR_CARD.switches.plateProud),
        [armTop, armTop + 0.008],
        hidden,
      ),
      // the pocket's cavity, and the lip that rolls over its mouth
      box(
        style.doors.pocket,
        [ex + 0.1, a.glass - 0.15],
        strip(DOOR_CARD.pocket.proud),
        [pocketBottom, pocketTop],
        hidden,
      ),
      box(
        style.doors.armrest,
        [ex + 0.1, a.glass - 0.15],
        strip(DOOR_CARD.pocket.lipProud),
        [pocketTop - 0.01, pocketTop + 0.015],
        hidden,
      ),
    );
    for (let k = 0; k < DOOR_CARD.switches.keys; k++) {
      const x = ex + 0.14 + k * DOOR_CARD.switches.pitch;
      parts.push(
        box(
          style.doors.switchKey,
          [x, x + 0.03],
          strip(DOOR_CARD.switches.plateProud - 0.012),
          [armTop + 0.008, armTop + 0.02],
          hidden,
        ),
      );
    }
    // the pull handle: a round grip on two stand-offs above the armrest
    const handleZ = armTop + DOOR_CARD.handle.overArmrest;
    const handle: [number, number] = [ex - 0.02, ex + 0.3];
    parts.push(
      pillow(
        style.doors.pull,
        [(handle[0] + handle[1]) / 2, side * (a.inner - DOOR_CARD.handle.proud), handleZ],
        AXES_FLAT,
        [(handle[1] - handle[0]) / 2, DOOR_CARD.handle.radius, DOOR_CARD.handle.radius],
        DOOR_CARD.handle.radius,
        [onDoor, 'x-'],
      ),
    );
    for (const x of handle) {
      const r = DOOR_CARD.handle.radius;
      parts.push(
        box(
          style.doors.standoff,
          [x - r, x + r],
          strip(DOOR_CARD.handle.proud),
          [handleZ - r, handleZ + r],
          [doorFace],
        ),
      );
    }
  }
  return parts;
}

/** Both doors, each in three columns: the door top, the seal's groove sunk in it, and the outer lip. */
export function doors(a: Anchors, style: InteriorStyle): Solid[] {
  const back = doorBack(a);
  return ([-1, 1] as const).flatMap((side) => {
    const column = (hue: RealismHueKey, from: number, to: number, drop: number): Solid => {
      const y = off(side, from, to);
      const ring = (x: number, z: number): Vec3[] => [
        [x, y[0], z],
        [x, y[1], z],
      ];
      const lo = (x: number): Vec3[] => ring(x, DOOR_BOTTOM);
      const hi = (x: number): Vec3[] => ring(x, doorTop(a, x) - drop);
      return hexahedron(
        hue,
        [...lo(back), ...[...lo(a.glass)].reverse()],
        [...hi(back), ...[...hi(a.glass)].reverse()],
      );
    };
    return [
      column(style.doors.shell, a.inner, a.half - SEAL.from, 0),
      column(style.doors.seal, a.half - SEAL.from, a.half - SEAL.to, SEAL.groove),
      column(style.doors.shell, a.half - SEAL.to, a.half, 0),
    ];
  });
}

/** Behind the forward view, per side: the door on to the B-pillar, the sill panel and the rear quarter panel, the window frame's seals and the pillar's cover. */
export function doorLinings(a: Anchors, style: InteriorStyle): Solid[] {
  const [ex] = a.eye;
  const bPillar = a.sideRear;
  const back = Math.max(ex - DOOR_BACK, bPillar);
  const quarterFront = bPillar - B_PILLAR.depth;
  // stand just inside the cab skin, which the sun shadow takes as the cab's own outside
  const outer = a.half - SKIN_GAP;
  const wall = a.rear + SKIN_GAP + REAR_WALL;
  const hue = style.doors.lining;
  const parts: Solid[] = [];
  for (const side of [-1, 1] as const) {
    const lining = lane(side, a.inner, outer);
    const skin = [side > 0 ? FACE.y1 : FACE.y0]; // the side facing the cab's skin
    const glassLane = off(side, a.half - SEAL.from, a.half - SEAL.to);
    if (back > bPillar) {
      // the door on to the B-pillar, level with the forward door where they meet
      parts.push(box(hue, [bPillar, back], lining, [DOOR_BOTTOM, doorTop(a, back)], skin));
    }
    // the window opening's rear edge: the seal up the B-pillar's front face, and the rail's under the roof
    const sillAtPillar = back > bPillar ? doorTop(a, back) : doorEdge(a, bPillar);
    parts.push(
      box(style.doors.seal, [bPillar, bPillar + SEAL.edge], glassLane, [sillAtPillar, a.glassTop]),
      box(style.doors.seal, [bPillar, ex + EYE_PLANE_LAP], glassLane, [
        a.glassTop - SEAL.rail,
        a.glassTop,
      ]),
      // the post's trim cover, from the door line to the roof lining
      box(
        style.doors.cover,
        [quarterFront + COVER_PROUD, bPillar - COVER_PROUD],
        lane(side, a.inner - B_PILLAR.inset - COVER_PROUD, a.inner - B_PILLAR.inset),
        [DOOR_BOTTOM, ROOF_TOP - 0.04],
      ),
      // the sill panel under the door, which the forward door leaves open below its bottom
      box(hue, [bPillar, a.glass], lining, [FRAME_TOP, DOOR_BOTTOM], skin),
      // the rear quarter panel behind the B-pillar, floor to roof lining
      box(hue, [wall, quarterFront], lining, [FRAME_TOP, ROOF_TOP], skin),
    );
  }
  return parts;
}
