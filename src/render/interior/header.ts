import { CAB_HEIGHT } from '../cab-dims';
import type { InteriorStyle } from './interior-style';
import {
  type Anchors,
  box,
  CEILING,
  EYE_PLANE_LAP,
  FACE,
  heightAt,
  PITCH,
  ROOF_LINING,
  ROOF_TOP,
  SKIN_GAP,
  type Solid,
  TAN_V,
  viewPoint,
} from './kernel';

/** The shade band's lower front edge at `bottomNdc`, but never above the glass top; the visor hangs ahead of the driver. */
export const HEADER = { bottomNdc: 0.86, thickness: 0.1 } as const;
export const VISOR = {
  bottomNdc: 0.72,
  depth: 0.7,
  thickness: 0.06,
  /** Metres right and left of the eye. */
  right: 0.05,
  left: 0.4,
} as const;

/** The shade band over the windscreen, the roof lining behind it and the stowed visor over the driver. */
export function header(a: Anchors, style: InteriorStyle): Solid[] {
  const [ex, ey] = a.eye;
  const ceiling = CAB_HEIGHT - ROOF_LINING;
  const ahead = a.front - ex;
  const edgeZ = a.eye[2] + ahead * Math.tan(Math.atan(HEADER.bottomNdc * TAN_V) - PITCH);
  const bottom = Math.min(edgeZ, a.glassTop);
  const parts: Solid[] = [
    box(style.header.lining, [ex - 0.4, a.front], [-a.inner, a.inner], [ceiling, ceiling + 0.02]),
  ];
  if (bottom < ceiling) {
    parts.push(
      box(
        style.header.lining,
        [a.front - HEADER.thickness, a.front],
        [-a.inner, a.inner],
        [bottom, ceiling],
      ),
    );
  }
  const visor = viewPoint(a.eye, VISOR.depth, 0, heightAt(VISOR.bottomNdc, VISOR.depth));
  if (visor[2] < ceiling) {
    parts.push(
      box(
        style.header.visor,
        [visor[0], visor[0] + VISOR.thickness],
        [ey - VISOR.right, ey + VISOR.left],
        [visor[2], ceiling],
      ),
    );
  }
  return parts;
}

/** The roof lining behind the forward view, out to the cab's sides over the rail. */
export function headerAround(a: Anchors, style: InteriorStyle): Solid[] {
  const [ex] = a.eye;
  const outer = a.half - SKIN_GAP;
  const rear = a.rear + SKIN_GAP;
  const lining = style.header.lining;
  return [
    box(lining, [rear, ex - 0.4], [-a.inner, a.inner], [CEILING, ROOF_TOP]),
    // the roof lining out to the cab's sides, over the rail; the forward view keeps its open corners
    box(lining, [rear, ex + EYE_PLANE_LAP], [-outer, -a.inner], [CEILING, ROOF_TOP], [FACE.y0]),
    box(lining, [rear, ex + EYE_PLANE_LAP], [a.inner, outer], [CEILING, ROOF_TOP], [FACE.y1]),
  ];
}
