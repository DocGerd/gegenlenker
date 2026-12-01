import { FRAME_TOP } from '../cab-dims';
import type { InteriorStyle } from './interior-style';
import {
  type Anchors,
  box,
  DASH_BOTTOM,
  FACE,
  finish,
  FLOOR,
  REAR_WALL,
  ROOF_TOP,
  SKIN_GAP,
  type Solid,
} from './kernel';

/** The rear wall's face, where the roof lining and the seats end. */
export const rearWallFace = (a: Anchors): number => a.rear + SKIN_GAP + REAR_WALL;

/** The rear wall, the floor and the bulkhead under the dash. */
export function cabin(a: Anchors, style: InteriorStyle): Solid[] {
  const outer = a.half - SKIN_GAP;
  const rear = a.rear + SKIN_GAP;
  const front = a.front - SKIN_GAP;
  const wall = rearWallFace(a);
  return [
    box(
      style.cabin.rearWall,
      [rear, wall],
      [-outer, outer],
      [FRAME_TOP, ROOF_TOP],
      [FACE.x0, FACE.y0, FACE.y1],
    ),
    finish(
      'rubber',
      box(
        style.cabin.floor,
        [rear, front],
        [-a.inner, a.inner],
        [FRAME_TOP, FRAME_TOP + FLOOR],
        [FACE.x0, FACE.x1, FACE.z0],
      ),
    ),
    // the bulkhead under the dash, which the dash face leaves open below its bottom edge
    box(
      style.cabin.bulkhead,
      [a.glass, front],
      [-a.inner, a.inner],
      [FRAME_TOP, DASH_BOTTOM],
      [FACE.x1],
    ),
  ];
}
