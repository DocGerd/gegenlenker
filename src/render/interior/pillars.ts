import { FRAME_TOP } from '../cab-dims';
import type { InteriorStyle } from './interior-style';
import {
  type Anchors,
  B_PILLAR,
  box,
  CEILING,
  EYE_PLANE_LAP,
  FACE,
  hexahedron,
  lane,
  ROOF_TOP,
  SKIN_GAP,
  type Solid,
  type Vec3,
} from './kernel';

/** Metres the A-pillars reach back from the glass. */
export const PILLAR_DEPTH = 0.09;

/** Both A-pillars: from the windscreen's edge to the front edge of the side glass, floor to roof lining. */
export function pillars(a: Anchors, style: InteriorStyle): Solid[] {
  const bottom = a.sill - 0.1;
  const top = CEILING;
  return ([-1, 1] as const).map((side) => {
    const ring = (z: number): Vec3[] => [
      [a.glass, side * a.screen, z],
      [a.sideFront, side * a.half, z],
      [a.sideFront - PILLAR_DEPTH, side * a.half, z],
      [a.glass - PILLAR_DEPTH, side * a.screen, z],
    ];
    return hexahedron(style.pillars.trim, ring(bottom), ring(top));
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
