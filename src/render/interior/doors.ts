import { sillAt } from '../../vehicles/cab';
import { FRAME_TOP } from '../cab-dims';
import type { RealismHueKey } from '../realism-hues';
import type { InteriorStyle } from './interior-style';
import {
  type Anchors,
  B_PILLAR,
  box,
  EYE_PLANE_LAP,
  FACE,
  finish,
  lane,
  mean,
  orient,
  REAR_WALL,
  ROOF_TOP,
  SKIN_GAP,
  type Solid,
  solid,
  unit,
  type Vec3,
} from './kernel';
import { type Face, pillow } from './soft';

/** Metres the forward door's rear end is behind the eye; it stops at the B-pillar if that is nearer. */
const DOOR_BACK = 0.2;
const DOOR_BOTTOM = 1.55;
export const DOOR_TOP_OVER_SILL = 0.07;

/** Height of the door tops: just over the side glass's lower edge. */
const doorTop = (a: Anchors, x: number): number => sillAt(a.sideSill, x) + DOOR_TOP_OVER_SILL;

const doorBack = (a: Anchors): number => Math.max(a.eye[0] - DOOR_BACK, a.sideRear);

/** `from`, `to` and every bend of the side glass's lower edge between them. */
const bends = (a: Anchors, from: number, to: number): number[] => [
  from,
  ...a.sideSill.map(([x]) => x).filter((x) => x > from + 1e-6 && x < to - 1e-6),
  to,
];

/** A bar along `xs` across the lane `y`, from `bottom(x)` up to `top(x)`, straight between the `xs`. */
function ridge(
  hue: RealismHueKey,
  xs: readonly number[],
  y: readonly [number, number],
  bottom: (x: number) => number,
  top: (x: number) => number,
): Solid {
  const verts = xs.flatMap((x): Vec3[] => [
    [x, y[0], bottom(x)],
    [x, y[1], bottom(x)],
    [x, y[1], top(x)],
    [x, y[0], top(x)],
  ]);
  const ring = (i: number): number[] => [4 * i, 4 * i + 1, 4 * i + 2, 4 * i + 3];
  const faces: number[][] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const [a, b] = [ring(i), ring(i + 1)];
    const quads = [0, 1, 2, 3].map((k) => [
      a[k] as number,
      b[k] as number,
      b[(k + 1) % 4] as number,
      a[(k + 1) % 4] as number,
    ]);
    const caps = [...(i === 0 ? [a] : []), ...(i + 2 === xs.length ? [b] : [])];
    // each piece is convex, so its own centre tells out from in where a bend would mislead
    faces.push(
      ...orient(verts, [...quads, ...caps], mean([...a, ...b].map((v) => verts[v] as Vec3)), false),
    );
  }
  return solid(hue, verts, faces);
}

/** The door cards: the armrest top under the side glass's lower edge, and how far the parts stand off the door. */
const DOOR_CARD = {
  armrestHeight: 0.07,
  armrestProud: 0.09,
  /** The lighter upper panel stays this far under the door top. */
  topGap: 0.04,
  /** The map pocket reaches from this far over the door bottom to this far under the armrest. */
  pocket: { overDoorBottom: 0.03, underArmrest: 0.11, proud: 0.05, lipProud: 0.068 },
  /** The pull grip hangs this far under the armrest, standing this far off the card. */
  handle: { underArmrest: 0.04, proud: 0.07, radius: 0.015 },
  /** The window switches on the armrest: their plate and keys. */
  switches: { plateProud: 0.075, keys: 4, pitch: 0.04 },
  /** The door release in the upper panel ahead of the armrest and clear of the sill's step down: its plate (metres ahead of the eye, and under the panel's top) and the lever on it. */
  release: { from: 0.4, to: 0.51, under: [0.09, 0.036], plateProud: 0.011, leverProud: 0.028 },
} as const;

/**
 * The window seal lies between `from` and `to` metres inside the cab's skin, in a groove `groove` deep
 * sunk in the door top: the mirrors' lines of sight graze the door top, so nothing may stand above it.
 * The rail's seal hangs `rail` under the roof lining and the B-pillar's stands `edge` off its front face.
 */
const SEAL = { from: 0.075, to: 0.025, groove: 0.02, rail: 0.03, edge: 0.012 } as const;
/** Metres the B-pillar's cover stands off the post. */
const COVER_PROUD = 0.012;

/** Both door cards: a lighter upper panel, the armrest with its switches and the pull grip under it, and the map pocket. */
export function doorCards(a: Anchors, style: InteriorStyle): Solid[] {
  const [ex] = a.eye;
  const back = doorBack(a);
  // the armrest lies along the window line at the elbow, beside the eye
  const slope = (sillAt(a.sideSill, ex + 0.05) - sillAt(a.sideSill, ex - 0.05)) / 0.1;
  const armTop = (x: number): number =>
    sillAt(a.sideSill, ex) - a.armrestUnderSill + slope * (x - ex);
  const along = unit([1, 0, slope]);
  const axes: [Vec3, Vec3, Vec3] = [along, [0, 1, 0], unit([-slope, 0, 1])];
  const cardTop = (x: number): number => doorTop(a, x) - DOOR_CARD.topGap;
  const panel = bends(a, back + 0.03, ex + 0.6);
  const arm: [number, number] = [Math.max(back + 0.02, ex - 0.08), ex + 0.38];
  const armBottom = Math.min(armTop(arm[0]), armTop(arm[1])) - DOOR_CARD.armrestHeight;
  const pocketTop = armBottom - DOOR_CARD.pocket.underArmrest;
  const pocketBottom = DOOR_BOTTOM + DOOR_CARD.pocket.overDoorBottom;
  const parts: Solid[] = [];
  for (const side of [-1, 1] as const) {
    const strip = (proud: number): [number, number] => lane(side, a.inner - proud, a.inner);
    // the faces against the door and under the parts, which nothing sees
    const onDoor: Face = side > 0 ? 'y+' : 'y-';
    const doorFace = side > 0 ? FACE.y1 : FACE.y0;
    const hidden = [FACE.z0, doorFace];
    const proudCentre = (proud: number): number => side * (a.inner - proud / 2);
    const onArm = (x: number, y: number, lift: number): Vec3 => [x, y, armTop(x) + lift];
    parts.push(
      ridge(style.doors.panel, panel, strip(0.008), armTop, cardTop),
      // the roll along the panel's top edge
      ridge(style.doors.armrest, panel, strip(0.02), (x) => cardTop(x) - 0.03, cardTop),
      pillow(
        style.doors.armrest,
        onArm(
          (arm[0] + arm[1]) / 2,
          proudCentre(DOOR_CARD.armrestProud),
          -DOOR_CARD.armrestHeight / 2,
        ),
        axes,
        [
          ((arm[1] - arm[0]) / 2) * Math.hypot(1, slope),
          DOOR_CARD.armrestProud / 2,
          DOOR_CARD.armrestHeight / 2,
        ],
        0.03,
        [onDoor, 'z-', 'x-'],
      ),
      // the window switches on the armrest, ahead of the driver's elbow
      ridge(
        style.doors.switchPlate,
        [ex + 0.12, ex + 0.12 + DOOR_CARD.switches.keys * DOOR_CARD.switches.pitch + 0.02],
        strip(DOOR_CARD.switches.plateProud),
        armTop,
        (x) => armTop(x) + 0.008,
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
        finish(
          'plastic',
          ridge(
            style.doors.switchKey,
            [x, x + 0.03],
            strip(DOOR_CARD.switches.plateProud - 0.012),
            (u) => armTop(u) + 0.008,
            (u) => armTop(u) + 0.02,
          ),
        ),
      );
    }
    const { release } = DOOR_CARD;
    parts.push(
      ridge(
        style.doors.switchPlate,
        bends(a, ex + release.from, ex + release.to),
        strip(release.plateProud),
        (x) => cardTop(x) - release.under[0],
        (x) => cardTop(x) - release.under[1],
      ),
      ridge(
        style.doors.pull,
        bends(a, ex + release.from + 0.012, ex + release.to - 0.02),
        strip(release.leverProud),
        (x) => cardTop(x) - release.under[0] + 0.014,
        (x) => cardTop(x) - release.under[1] - 0.014,
      ),
    );
    // the pull grip: a round bar on two stand-offs under the armrest
    const r = DOOR_CARD.handle.radius;
    const drop = -DOOR_CARD.armrestHeight - DOOR_CARD.handle.underArmrest;
    const handle: [number, number] = [ex - 0.02, ex + 0.3];
    parts.push(
      pillow(
        style.doors.pull,
        onArm((handle[0] + handle[1]) / 2, side * (a.inner - DOOR_CARD.handle.proud), drop),
        axes,
        [((handle[1] - handle[0]) / 2) * Math.hypot(1, slope), r, r],
        r,
        [onDoor, 'x-'],
      ),
    );
    for (const x of handle) {
      const z = armTop(x) + drop;
      parts.push(
        box(
          style.doors.standoff,
          [x - r, x + r],
          strip(DOOR_CARD.handle.proud),
          [z - r, z + r],
          [doorFace],
        ),
      );
    }
  }
  return parts;
}

/** Both doors, each in three columns: the door top, the seal's groove sunk in it, and the outer lip. */
export function doors(a: Anchors, style: InteriorStyle): Solid[] {
  const xs = bends(a, doorBack(a), a.glass);
  return ([-1, 1] as const).flatMap((side) => {
    const column = (hue: RealismHueKey, from: number, to: number, drop: number): Solid =>
      ridge(
        hue,
        xs,
        lane(side, from, to),
        () => DOOR_BOTTOM,
        (x) => doorTop(a, x) - drop,
      );
    return [
      column(style.doors.shell, a.inner, a.half - SEAL.from, 0),
      finish('rubber', column(style.doors.seal, a.half - SEAL.from, a.half - SEAL.to, SEAL.groove)),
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
    const glassLane = lane(side, a.half - SEAL.from, a.half - SEAL.to);
    if (back > bPillar) {
      // the door on to the B-pillar, level with the forward door where they meet
      parts.push(box(hue, [bPillar, back], lining, [DOOR_BOTTOM, doorTop(a, back)], skin));
    }
    // the window opening's rear edge: the seal up the B-pillar's front face, and the rail's under the roof
    const sillAtPillar = doorTop(a, back);
    parts.push(
      finish(
        'rubber',
        box(style.doors.seal, [bPillar, bPillar + SEAL.edge], glassLane, [
          sillAtPillar,
          a.glassTop,
        ]),
      ),
      finish(
        'rubber',
        box(style.doors.seal, [bPillar, ex + EYE_PLANE_LAP], glassLane, [
          a.glassTop - SEAL.rail,
          a.glassTop,
        ]),
      ),
      // the post's moulded trim cover, from the door line to the roof lining
      finish(
        'plastic',
        box(
          style.doors.cover,
          [quarterFront + COVER_PROUD, bPillar - COVER_PROUD],
          lane(side, a.inner - B_PILLAR.inset - COVER_PROUD, a.inner - B_PILLAR.inset),
          [DOOR_BOTTOM, ROOF_TOP - 0.04],
        ),
      ),
      // the sill panel under the door, which the forward door leaves open below its bottom
      box(hue, [bPillar, a.glass], lining, [FRAME_TOP, DOOR_BOTTOM], skin),
    );
    // the rear quarter panel behind the B-pillar, floor to roof lining, open at a crew cab's rear window
    if (a.rearPane === null) {
      parts.push(box(hue, [wall, quarterFront], lining, [FRAME_TOP, ROOF_TOP], skin));
    } else {
      const [x0, x1] = a.rearPane;
      const sill = (a.sideSill[0]?.[1] ?? a.sill) + DOOR_TOP_OVER_SILL;
      parts.push(
        box(hue, [wall, x0], lining, [FRAME_TOP, ROOF_TOP], skin),
        box(hue, [x0, x1], lining, [FRAME_TOP, sill], skin),
        box(hue, [x0, x1], lining, [a.glassTop, ROOF_TOP], skin),
        box(hue, [x1, quarterFront], lining, [FRAME_TOP, ROOF_TOP], skin),
      );
    }
  }
  return parts;
}
