import type { RealismHueKey } from '../realism-hues';
import { DASH, dashEdgeNdc } from './dash';
import type { InteriorStyle } from './interior-style';
import {
  add,
  type Anchors,
  AXES,
  type Corner,
  cross,
  finish,
  heightAt,
  mul,
  rad,
  type Solid,
  Surface,
  unit,
  type Vec3,
  viewPoint,
} from './kernel';

/** The steering wheel as the cab's driver sees it, in the camera's frame: ahead, with the rim's top at `topNdc`. */
export const WHEEL = {
  depth: 0.5,
  topNdc: -0.545,
  radius: 0.23,
  tubeRadius: 0.017,
  tilt: rad(40),
  segments: 56,
} as const;

/** Metres the hub sits behind the rim's plane, away from the driver. */
const DISH = 0.05;
/** Faces meeting at less than this angle share their corner normals. */
const CREASE = rad(40);
const COLUMN_RADIUS = 0.052;

type Frame = ReturnType<typeof frame>;

function frame(a: Anchors) {
  const { depth, radius, tilt } = WHEEL;
  // Rim top at `topNdc` at its own depth: hub height follows from the tilt.
  const topDepth = depth + radius * Math.sin(tilt);
  const topUp = heightAt(WHEEL.topNdc, topDepth);
  const centre = viewPoint(a.eye, depth, 0, topUp - radius * Math.cos(tilt));
  const right = AXES.right;
  // In-plane "up" tilts away from the driver by `tilt`; the plane's normal faces the driver.
  const up = add(mul(AXES.up, Math.cos(tilt)), mul(AXES.forward, Math.sin(tilt)));
  return { centre, right, up, axis: cross(right, up) };
}

/** What the wheel turns about: its centre in the body frame and the column axis, a unit vector towards the driver. */
export function wheelPivot(a: Anchors): { readonly centre: Vec3; readonly axis: Vec3 } {
  const { centre, axis } = frame(a);
  return { centre, axis };
}

type Pose = { readonly origin: Vec3; readonly axis: Vec3; readonly e1: Vec3; readonly e2: Vec3 };
/** A point of a profile: metres from the axis and along it. */
type Pt = readonly [number, number];

const poseOf = (origin: Vec3, axis: Vec3, e1: Vec3): Pose => ({
  origin,
  axis,
  e1,
  e2: cross(axis, e1),
});

/**
 * A body of revolution about the pose's axis. `profile` is its outline walked with the body on the left
 * (r to the right, w up), open or `closed`; faces meeting at an edge share its normals unless they
 * differ by more than `CREASE`.
 */
function revolve(
  hue: RealismHueKey,
  pose: Pose,
  profile: readonly Pt[],
  sides: number,
  closed = false,
): Solid {
  const surface = new Surface(hue);
  const count = profile.length;
  const normalOf = (k: number): Pt => {
    const [r0, w0] = profile[k % count] as Pt;
    const [r1, w1] = profile[(k + 1) % count] as Pt;
    const length = Math.hypot(r1 - r0, w1 - w0);
    return [(w1 - w0) / length, -(r1 - r0) / length];
  };
  const blend = (own: Pt, other: Pt | null): Pt => {
    if (other === null || own[0] * other[0] + own[1] * other[1] < Math.cos(CREASE)) return own;
    const length = Math.hypot(own[0] + other[0], own[1] + other[1]);
    return [(own[0] + other[0]) / length, (own[1] + other[1]) / length];
  };
  const ring = (point: Pt, normal: Pt): Corner[] =>
    Array.from({ length: sides }, (_, j) => {
      const t = (2 * Math.PI * j) / sides;
      const dir = add(mul(pose.e1, Math.cos(t)), mul(pose.e2, Math.sin(t)));
      return {
        p: add(pose.origin, add(mul(dir, point[0]), mul(pose.axis, point[1]))),
        n: add(mul(dir, normal[0]), mul(pose.axis, normal[1])),
      };
    });
  const segments = closed ? count : count - 1;
  for (let k = 0; k < segments; k++) {
    const own = normalOf(k);
    const before = closed || k > 0 ? normalOf((k + count - 1) % count) : null;
    const after = closed || k < segments - 1 ? normalOf((k + 1) % count) : null;
    surface.band(
      ring(profile[k] as Pt, blend(own, before)),
      ring(profile[(k + 1) % count] as Pt, blend(own, after)),
    );
  }
  return surface.solid();
}

/** One spoke: an elliptical section along a path from the hub's dish up to the rim's plane. */
function spoke(hue: RealismHueKey, f: Frame, angle: number): Solid {
  const radial = add(mul(f.right, Math.cos(angle)), mul(f.up, Math.sin(angle)));
  const side = cross(f.axis, radial);
  const inner = 0.045;
  const outer = WHEEL.radius - WHEEL.tubeRadius * 1.3;
  const rows = 8;
  const sides = 12;
  const at = (s: number) => ({
    r: inner + (outer - inner) * s,
    w: -DISH * (1 - s) ** 1.4,
    half: 0.021 + (0.0135 - 0.021) * s,
    thick: 0.011 + (0.008 - 0.011) * s,
  });
  const ring = (s: number): Corner[] => {
    const here = at(s);
    const ahead = at(Math.min(1, s + 0.01));
    const behind = at(Math.max(0, s - 0.01));
    const path = unit(add(mul(radial, ahead.r - behind.r), mul(f.axis, ahead.w - behind.w)));
    const lift = cross(side, path);
    return Array.from({ length: sides }, (_, j) => {
      const t = (2 * Math.PI * j) / sides;
      const [c, d] = [Math.cos(t), Math.sin(t)];
      return {
        p: add(
          f.centre,
          add(
            add(mul(radial, here.r), mul(f.axis, here.w)),
            add(mul(side, c * here.half), mul(lift, d * here.thick)),
          ),
        ),
        n: add(mul(side, c / here.half), mul(lift, d / here.thick)),
      };
    });
  };
  const surface = new Surface(hue);
  for (let i = 0; i < rows; i++) surface.band(ring(i / rows), ring((i + 1) / rows));
  return surface.solid();
}

/** Metres from the rim's plane back along the axis to where the column ends inside the dash. */
function columnLength(a: Anchors, f: Frame): number {
  const back = mul(f.axis, -1);
  const face = Math.max(
    ...[-COLUMN_RADIUS, 0, COLUMN_RADIUS].map(
      (across) =>
        viewPoint(a.eye, DASH.depth, across, heightAt(dashEdgeNdc(across), DASH.depth))[0],
    ),
  );
  // the end disc's nearest edge must lie inside the dash
  const slack = COLUMN_RADIUS * Math.hypot(back[1], back[2]) + 0.02;
  return (face + slack - f.centre[0]) / back[0];
}

/** The wheel (rim, spokes, hub with airbag pad), the column shroud and the two stalks, in the body frame. */
export function wheel(a: Anchors, style: InteriorStyle): Solid[] {
  const { radius, tubeRadius, segments } = WHEEL;
  const f = frame(a);
  const pose = poseOf(f.centre, f.axis, f.right);
  const rim: Pt[] = Array.from({ length: 14 }, (_, i) => {
    const t = (2 * Math.PI * i) / 14;
    return [radius - tubeRadius + tubeRadius * Math.cos(t), tubeRadius * Math.sin(t)];
  });
  const parts: Solid[] = [finish('grip', revolve(style.wheel.rim, pose, rim, segments, true))];
  for (const angle of [rad(188), rad(-8), rad(-90)]) {
    parts.push(spoke(style.wheel.spoke, f, angle));
  }
  const hub: Pt[] = [
    [0.056, -0.09],
    [0.06, -0.082],
    [0.06, -0.04],
  ];
  const pad: Pt[] = [
    [0.072, -0.04],
    [0.072, -0.032],
    [0.066, -0.02],
    [0.05, -0.012],
    [0.026, -0.0075],
    [0, -0.0075],
  ];
  // the shroud, with the switch housing the stalks come out of
  const column: Pt[] = [
    [COLUMN_RADIUS, -columnLength(a, f)],
    [COLUMN_RADIUS, -0.2],
    [0.066, -0.185],
    [0.068, -0.17],
    [0.068, -0.105],
    [0.062, -0.092],
    [0.056, -0.09],
  ];
  parts.push(
    revolve(style.wheel.hub, pose, hub, 28),
    revolve(style.wheel.hub, pose, pad, 32),
    revolve(style.wheel.column, pose, column, 28),
  );
  const stalk: Pt[] = [
    [0.0085, 0],
    [0.0075, 0.05],
    [0.0085, 0.072],
    [0.0115, 0.08],
    [0.0115, 0.104],
    [0.0095, 0.108],
    [0, 0.108],
  ];
  // the indicator stalk to the left and the wiper stalk to the right, angled down
  for (const side of [-1, 1]) {
    const out = unit(add(mul(f.right, side * Math.cos(rad(20))), mul(f.up, -Math.sin(rad(20)))));
    const origin = add(f.centre, add(mul(f.axis, -0.135), mul(out, 0.04)));
    parts.push(revolve(style.wheel.stalk, poseOf(origin, out, f.axis), stalk, 12));
  }
  return parts;
}
