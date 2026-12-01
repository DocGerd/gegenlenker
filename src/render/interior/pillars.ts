import { FRAME_TOP } from '../cab-dims';
import { sweep } from './header';
import type { InteriorStyle } from './interior-style';
import {
  type Anchors,
  B_PILLAR,
  box,
  CEILING,
  EYE_PLANE_LAP,
  FACE,
  lane,
  ROOF_TOP,
  SKIN_GAP,
  type Solid,
  type Vec3,
} from './kernel';

/** Metres the A-pillars reach back from the glass. */
export const PILLAR_DEPTH = 0.09;
/** Metres the pillar's edges round off, and the headliner-covered head below the roof lining. */
const FILLET = 0.035;
const HEAD = 0.17;
/** Metres the seam between trim and head is cut into the pillar, and thick it is. */
const SEAM = 0.012;

/** The sweep faces on the glass line, on the cab's skin and on the first facet round the corner by it, which face away from the cab. */
const OUTSIDE = [2, 3, 4];

type Point2 = readonly [number, number];

const toward = (from: Point2, to: Point2, by: number): Point2 => {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  return [from[0] + ((to[0] - from[0]) * by) / length, from[1] + ((to[1] - from[1]) * by) / length];
};

const mean2 = (points: readonly Point2[]): Point2 => [
  points.reduce((s, p) => s + p[0], 0) / points.length,
  points.reduce((s, p) => s + p[1], 0) / points.length,
];

/** The corner `at` between `before` and `after`, cut into a rounded run of points inside it. */
function fillet(before: Point2, at: Point2, after: Point2): Point2[] {
  const a = toward(at, before, FILLET);
  const b = toward(at, after, FILLET);
  const bend = (t: number): Point2 => [
    (1 - t) ** 2 * a[0] + 2 * t * (1 - t) * at[0] + t ** 2 * b[0],
    (1 - t) ** 2 * a[1] + 2 * t * (1 - t) * at[1] + t ** 2 * b[1],
  ];
  return [a, bend(1 / 3), bend(2 / 3), b];
}

/** Both A-pillars: trim with rounded edges from the dash to a headliner-covered head,  */
export function pillars(a: Anchors, style: InteriorStyle): Solid[] {
  const bottom = a.sill - 0.1;
  const top = CEILING;
  const seam = top - HEAD;
  return ([-1, 1] as const).flatMap((side) => {
    const p0: Point2 = [a.glass, side * a.screen];
    const p1: Point2 = [a.sideFront, side * a.half];
    const p2: Point2 = [a.sideFront - PILLAR_DEPTH, side * a.half];
    const p3: Point2 = [a.glass - PILLAR_DEPTH, side * a.screen];
    const section = [p0, p1, ...fillet(p1, p2, p3), ...fillet(p2, p3, p0)];
    const middle = mean2(section);
    const ring = (z: number, scale = 1): Vec3[] =>
      section.map(([x, y]): Vec3 => [
        middle[0] + (x - middle[0]) * scale,
        middle[1] + (y - middle[1]) * scale,
        z,
      ]);
    const rise = (from: number, to: number, scale = 1): [Vec3[], Vec3] => [
      ring(from, scale),
      [0, 0, to - from],
    ];
    const parts: Solid[] = [
      sweep(style.pillars.trim, ...rise(bottom, seam - SEAM / 2), [0, 1, ...OUTSIDE]),
      sweep(style.pillars.seal, ...rise(seam - SEAM / 2 - 0.001, seam + SEAM / 2 + 0.001, 0.86), [
        0,
        1,
        ...OUTSIDE,
      ]),
      sweep(style.pillars.cap, ...rise(seam + SEAM / 2, top), [1, ...OUTSIDE]),
    ];
    return parts;
  });
}

/** Each side's B-pillar post and the rail over the side window, back from the eye plane. */
export function pillarsAround(a: Anchors, style: InteriorStyle): Solid[] {
  const [ex] = a.eye;
  const bPillar = a.sideRear;
  const quarterFront = bPillar - B_PILLAR.depth;
  const outer = a.half - SKIN_GAP;
  const parts: Solid[] = [];
  for (const side of [-1, 1] as const) {
    const lining = lane(side, a.inner, outer);
    const post = lane(side, a.inner - B_PILLAR.inset, outer);
    const skin = [side > 0 ? FACE.y1 : FACE.y0]; // the side facing the cab's skin
    parts.push(
      box(style.pillars.trim, [quarterFront, bPillar], post, [FRAME_TOP, ROOF_TOP], skin),
      // the rail over the side window, back from the eye plane; ahead of it the forward view keeps its sky
      box(style.pillars.trim, [bPillar, ex + EYE_PLANE_LAP], lining, [a.glassTop, ROOF_TOP], skin),
    );
  }
  return parts;
}
