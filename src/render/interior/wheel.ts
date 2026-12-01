import type { InteriorStyle } from './interior-style';
import {
  add,
  type Anchors,
  AXES,
  cross,
  heightAt,
  mul,
  orientedBox,
  rad,
  type Solid,
  viewPoint,
} from './kernel';

/** The steering wheel as the cab's driver sees it, in the camera's frame: ahead, with the rim's top at `topNdc`. */
export const WHEEL = {
  depth: 0.5,
  topNdc: -0.545,
  radius: 0.21,
  tubeRadius: 0.017,
  tilt: rad(40),
  segments: 20,
} as const;

export function wheel(a: Anchors, style: InteriorStyle): Solid[] {
  const { depth, radius, tubeRadius, tilt, segments } = WHEEL;
  // Rim top at `topNdc` at its own depth: hub height follows from the tilt.
  const topDepth = depth + radius * Math.sin(tilt);
  const topUp = heightAt(WHEEL.topNdc, topDepth);
  const hub = viewPoint(a.eye, depth, 0, topUp - radius * Math.cos(tilt));
  const right = AXES.right;
  // In-plane "up" tilts away from the driver by `tilt`; the plane's normal faces the driver.
  const planeUp = add(mul(AXES.up, Math.cos(tilt)), mul(AXES.forward, Math.sin(tilt)));
  const normal = cross(right, planeUp);
  const parts: Solid[] = [];
  const mid = radius - tubeRadius;
  const step = (2 * Math.PI) / segments;
  const chord = mid * Math.tan(step / 2);
  for (let i = 0; i < segments; i++) {
    const angle = i * step;
    const radial = add(mul(right, Math.cos(angle)), mul(planeUp, Math.sin(angle)));
    const tangent = add(mul(right, -Math.sin(angle)), mul(planeUp, Math.cos(angle)));
    parts.push(
      orientedBox(
        style.wheel.rim,
        add(hub, mul(radial, mid)),
        [radial, tangent, normal],
        [tubeRadius, chord + tubeRadius * 0.5, tubeRadius],
      ),
    );
  }
  for (const angle of [Math.PI / 2 + Math.PI / 3, Math.PI / 2 - Math.PI / 3, -Math.PI / 2]) {
    const radial = add(mul(right, Math.cos(angle)), mul(planeUp, Math.sin(angle)));
    const tangent = cross(normal, radial);
    parts.push(
      orientedBox(
        style.wheel.spoke,
        add(hub, mul(radial, mid / 2)),
        [radial, tangent, normal],
        [mid / 2, 0.012, 0.012],
      ),
    );
  }
  parts.push(orientedBox(style.wheel.hub, hub, [right, planeUp, normal], [0.05, 0.05, 0.03]));
  return parts;
}
