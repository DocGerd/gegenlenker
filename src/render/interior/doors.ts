import { FRAME_TOP } from '../cab-dims';
import type { InteriorStyle } from './interior-style';
import {
  type Anchors,
  B_PILLAR,
  box,
  FACE,
  hexahedron,
  lane,
  REAR_WALL,
  ROOF_TOP,
  SKIN_GAP,
  type Solid,
  type Vec3,
} from './kernel';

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
  pocket: { overDoorBottom: 0.03, underArmrest: 0.11 },
} as const;

/** Both door cards: a lighter upper panel, the armrest with its pull and the map pocket. */
export function doorCards(a: Anchors, style: InteriorStyle): Solid[] {
  const [ex, , ez] = a.eye;
  const back = doorBack(a);
  const armTop = ez - DOOR_CARD.armrestBelowEye;
  const armBottom = armTop - DOOR_CARD.armrestHeight;
  const panel: [number, number] = [back + 0.03, ex + 0.6];
  const parts: Solid[] = [];
  for (const side of [-1, 1] as const) {
    const strip = (proud: number): [number, number] =>
      side > 0 ? [a.inner - proud, a.inner] : [-a.inner, -a.inner + proud];
    const [y0, y1] = strip(0.008);
    const ring = (z: (x: number) => number): Vec3[] => [
      [panel[0], y0, z(panel[0])],
      [panel[1], y0, z(panel[1])],
      [panel[1], y1, z(panel[1])],
      [panel[0], y1, z(panel[0])],
    ];
    parts.push(
      hexahedron(
        style.doors.panel,
        ring(() => armTop),
        ring((x) => doorEdge(a, x) - DOOR_CARD.topGap),
      ),
      box(
        style.doors.armrest,
        [Math.max(back + 0.02, ex - 0.08), ex + 0.38],
        strip(DOOR_CARD.armrestProud),
        [armBottom, armTop],
      ),
      box(style.doors.pull, [ex + 0.22, ex + 0.36], strip(0.04), [armTop + 0.03, armTop + 0.05]),
      box(style.doors.pocket, [ex + 0.1, a.glass - 0.15], strip(0.05), [
        DOOR_BOTTOM + DOOR_CARD.pocket.overDoorBottom,
        armBottom - DOOR_CARD.pocket.underArmrest,
      ]),
    );
  }
  return parts;
}

export function doors(a: Anchors, style: InteriorStyle): Solid[] {
  const back = doorBack(a);
  return ([-1, 1] as const).map((side) => {
    const y: [number, number] = side > 0 ? [a.inner, a.half] : [-a.half, -a.inner];
    const ring = (x: number, z: number): Vec3[] => [
      [x, y[0], z],
      [x, y[1], z],
    ];
    const lo = (x: number): Vec3[] => ring(x, DOOR_BOTTOM);
    const hi = (x: number): Vec3[] => ring(x, doorTop(a, x));
    return hexahedron(
      style.doors.shell,
      [...lo(back), ...[...lo(a.glass)].reverse()],
      [...hi(back), ...[...hi(a.glass)].reverse()],
    );
  });
}

/** Behind the forward view, per side: the door on to the B-pillar, the sill panel and the rear quarter panel. */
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
    if (back > bPillar) {
      // the door on to the B-pillar, level with the forward door where they meet
      parts.push(box(hue, [bPillar, back], lining, [DOOR_BOTTOM, doorTop(a, back)], skin));
    }
    parts.push(
      // the sill panel under the door, which the forward door leaves open below its bottom
      box(hue, [bPillar, a.glass], lining, [FRAME_TOP, DOOR_BOTTOM], skin),
      // the rear quarter panel behind the B-pillar, floor to roof lining
      box(hue, [wall, quarterFront], lining, [FRAME_TOP, ROOF_TOP], skin),
    );
  }
  return parts;
}
