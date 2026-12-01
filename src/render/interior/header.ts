import type { InteriorStyle } from './interior-style';
import {
  add,
  type Anchors,
  box,
  CEILING,
  EYE_PLANE_LAP,
  FACE,
  mul,
  PITCH,
  polygon,
  ROOF_TOP,
  SKIN_GAP,
  type Solid,
  sweep,
  TAN_V,
  type Vec3,
} from './kernel';

/**
 * The header crown's lower front edge at `bottomNdc`, but never above the glass top; it slopes up
 * and back over `run` metres into the flat headliner.
 */
export const HEADER = { bottomNdc: 0.86, run: 0.42 } as const;
/** The driver's sun visor: `thickness` of padding, spanning metres right and left of the eye. */
export const VISOR = { thickness: 0.032, right: 0.03, left: 0.39 } as const;

/** Metres from the visor's hinge to its free edge, and the rod's radius. */
const VISOR_LENGTH = 0.22;
const ROD_RADIUS = 0.011;
/** Metres the hinge stands behind the windscreen's top edge. */
const HINGE_BEHIND = 0.16;
/** Metres of the crown's front lip that rounds off, and the proud strips' width and height. */
const LIP = 0.03;
const STRIP_WIDTH = 0.016;
const STRIP_PROUD = 0.004;
/** Metres the visor's pad stands proud of its piping, and the piping's width. */
const PAD_PROUD = 0.006;
const PIPING = 0.012;

type Point2 = readonly [number, number];

/** A rectangle's outline `y0`..`y1` by `s0`..`s1` with the corners at `s1` rounded by `radius` (and those at `s0` cut by a hair). */
function padOutline(y0: number, y1: number, s0: number, s1: number, radius: number): Point2[] {
  const hair = 0.006;
  const arc = (cy: number, cs: number, from: number): Point2[] =>
    [0, 1, 2, 3].map((k): Point2 => {
      const a = from + (k * Math.PI) / 6;
      return [cy + radius * Math.cos(a), cs + radius * Math.sin(a)];
    });
  return [
    [y0 + hair, s0],
    [y1 - hair, s0],
    [y1, s0 + hair],
    ...arc(y1 - radius, s1 - radius, 0),
    ...arc(y0 + radius, s1 - radius, Math.PI / 2),
    [y0, s0 + hair],
  ];
}

type Frame = { readonly origin: Vec3; readonly y: Vec3; readonly d: Vec3; readonly n: Vec3 };

const place = (f: Frame, [u, v]: Point2, k: number): Vec3 =>
  add(f.origin, add(mul(f.y, u), add(mul(f.d, v), mul(f.n, k))));

/**
 * One padded sun visor hung from a hinge rod along the header: the piping body with a fabric pad
 * on each face and the rod with its brackets. It lies stowed along a header that slopes up by `lean`.
 */
function visor(
  style: InteriorStyle,
  hinge: Vec3,
  centre: number,
  width: readonly [number, number],
  lean: number,
  crownZ: number,
): Solid[] {
  const frame: Frame = {
    origin: [hinge[0], centre, hinge[2]],
    y: [0, 1, 0],
    d: [-Math.cos(lean), 0, Math.sin(lean)],
    n: [Math.sin(lean), 0, Math.cos(lean)],
  };
  const [y0, y1] = [width[0] - centre, width[1] - centre];
  const t = VISOR.thickness;
  const body = padOutline(y0, y1, 0, VISOR_LENGTH, 0.05);
  const pad = padOutline(y0 + PIPING, y1 - PIPING, PIPING, VISOR_LENGTH - PIPING, 0.036);
  const ring = (outline: readonly Point2[], k: number): Vec3[] =>
    outline.map((p) => place(frame, p, k));
  const parts: Solid[] = [
    sweep(style.header.piping, ring(body, -t), mul(frame.n, t)),
    sweep(style.header.visor, ring(pad, 0), mul(frame.n, PAD_PROUD)),
    sweep(style.header.visor, ring(pad, -t), mul(frame.n, -PAD_PROUD)),
  ];
  const [x, , z] = hinge;
  const rodAxis = (y: number): Vec3 => [x, y, z];
  const around = (y: number): Vec3[] => polygon(rodAxis(y), [1, 0, 0], [0, 0, 1], ROD_RADIUS, 8);
  parts.push(
    sweep(style.header.piping, around(width[0] - 0.03), [0, width[1] - width[0] + 0.06, 0]),
  );
  for (const y of [width[0] - 0.03, width[1] + 0.01]) {
    // a bracket from the rod up into the crown
    parts.push(
      box(
        style.header.hardware,
        [x - 0.015, x + 0.015],
        [y, y + 0.02],
        [z - 0.002, crownZ + 0.012],
      ),
    );
  }
  return parts;
}

/** The sloped crown over the windscreen with the roof lining behind it, and both sun visors stowed against the slope. */
export function header(a: Anchors, style: InteriorStyle): Solid[] {
  const [ex, ey] = a.eye;
  const ceiling = CEILING;
  const ahead = a.front - ex;
  const edgeZ = a.eye[2] + ahead * Math.tan(Math.atan(HEADER.bottomNdc * TAN_V) - PITCH);
  const bottom = Math.min(edgeZ, a.glassTop);
  const parts: Solid[] = [
    box(style.header.lining, [ex - 0.4, a.front], [-a.inner, a.inner], [ceiling, ROOF_TOP]),
  ];
  if (bottom >= ceiling) return parts;

  // the crown: a lip rounded off at the windscreen's edge, then the slope up to the flat headliner
  const back = a.front - HEADER.run;
  const lip = a.front - LIP;
  const profile: [number, number][] = [
    [a.front, bottom + LIP],
    [a.front - LIP / 4, bottom + LIP / 4],
    [lip, bottom],
    [back, ceiling],
    [back, ROOF_TOP],
    [a.front, ROOF_TOP],
  ];
  const wide = a.inner;
  parts.push(
    sweep(
      style.header.lining,
      profile.map(([x, z]): Vec3 => [x, -wide, z]),
      [0, 2 * wide, 0],
      [0, 1, 5, 6, 7],
    ),
  );
  const slope = (x: number): number => bottom + ((lip - x) / (lip - back)) * (ceiling - bottom);
  const tangent = mul(
    [back - lip, 0, ceiling - bottom],
    1 / Math.hypot(back - lip, ceiling - bottom),
  );
  const normal: Vec3 = [-tangent[2], 0, tangent[0]]; // into the cab, below the slope
  const strip = (at: number): Solid => {
    const centre: Vec3 = [at, 0, slope(at)];
    const corner = (s: number, k: number): Vec3 =>
      add(centre, add(mul(tangent, s * STRIP_WIDTH), mul(normal, k)));
    const ring = [
      corner(-1, -0.002),
      corner(1, -0.002),
      corner(1, STRIP_PROUD),
      corner(-1, STRIP_PROUD),
    ];
    return sweep(
      style.header.piping,
      ring.map((p): Vec3 => [p[0], -wide + 0.03, p[2]]),
      [0, 2 * wide - 0.06, 0],
    );
  };
  // the windscreen's seal line near the lip and the seam where the crown meets the flat lining
  parts.push(strip(lip - 0.04), strip(back + 0.03));

  const hingeX = a.front - HINGE_BEHIND;
  const crownZ = slope(hingeX);
  const hinge: Vec3 = [hingeX, 0, crownZ - ROD_RADIUS - 0.002];
  const lean = Math.atan2(ceiling - bottom, lip - back);
  // both visors lie stowed against the slope: nothing hangs in the forward view or beside the mirrors
  const [m0, m1] = [ey - VISOR.right, ey + VISOR.left];
  for (const span of [[m0, m1] as const, [-m1, -m0] as const])
    parts.push(...visor(style, hinge, (span[0] + span[1]) / 2, span, lean, crownZ));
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
