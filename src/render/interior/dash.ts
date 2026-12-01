import { round } from '../cab-dims';
import type { RealismHueKey } from '../realism-hues';
import type { InteriorStyle } from './interior-style';
import {
  add,
  type Anchors,
  CLEAR_CONE_HALF_DEG,
  cross,
  DASH_BOTTOM,
  dot,
  finish,
  heightAt,
  mean,
  mul,
  orient,
  orientedBox,
  rad,
  solid,
  type Solid,
  sub,
  type Vec3,
  VIEW_PITCH_DEG,
  viewPoint,
} from './kernel';

/** The dash's rear edge: metres ahead of the eye along the view axis, and its NDC y beside and ahead of the driver. */
export const DASH = { depth: 0.8, edge: -0.52, flank: 0.06, flankScale: 0.9 } as const;
/** The instrument binnacle straight ahead of the driver, in metres across the view at `DASH.depth`. */
export const HUMP = { halfWidth: 0.3, top: -0.475, drop: 0.12 } as const;
/** The dash's rear edge, hump and top at the glass stay this far (degrees) under the sight cone's lower edge; the crown (`CROWN`) rises into the margin but stays under the cone. */
export const CONE_MARGIN_DEG = 1.5;

/** NDC y of the dash's rear edge at `across` metres to the right of the eye, binnacle included. */
export function dashEdgeNdc(across: number): number {
  const flank = DASH.edge + DASH.flank * (across / DASH.flankScale) ** 2;
  const hump = HUMP.top - HUMP.drop * (Math.abs(across) / HUMP.halfWidth) ** 4;
  return Math.max(flank, hump);
}

/** Half the binnacle's width in metres across the view: where the hump's edge meets the flank's. */
const HOOD_HALF = (() => {
  let low: number = 0;
  let high: number = HUMP.halfWidth;
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2;
    const flank = DASH.edge + DASH.flank * (mid / DASH.flankScale) ** 2;
    const hump = HUMP.top - HUMP.drop * (mid / HUMP.halfWidth) ** 4;
    if (hump > flank) low = mid;
    else high = mid;
  }
  return Math.round(low * 1e3) / 1e3;
})();

/** The dash top's soft crown above the straight line from the edge to the glass, fading out beside the binnacle. */
const CROWN = { height: 0.011, fadeFrom: 0.4, fadeTo: 0.8, columns: 7 } as const;
/** The rolled edge's lip front under the crown, and how far the binnacle's cluster stands back behind it. */
const HOOD = { lip: 0.014, recess: 0.045 } as const;
/**
 * Defroster slots along the dash top: pitch and width across, the share of the top's depth they cover
 * (on the crown, the only part of the top the driver sees: beyond it the top falls away behind the
 * edge) and how far across the view they reach.
 */
const DEFROSTER = {
  pitch: 0.03,
  width: 0.014,
  from: 0.06,
  to: 0.3,
  lift: 0.0015,
  reach: 0.75,
} as const;

const unit = (v: Vec3): Vec3 => mul(v, 1 / Math.hypot(...v));
/** Normals go into the params at 4 decimals: zero or at least 1e-4, as the glb build requires. */
const fixed = (v: Vec3): Vec3 => [
  Math.round(v[0] * 1e4) / 1e4 + 0,
  Math.round(v[1] * 1e4) / 1e4 + 0,
  Math.round(v[2] * 1e4) / 1e4 + 0,
];
const smoothstep = (from: number, to: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** A solid whose components are 0 or at least 1e-4 (the params' rule), as `solid` rounds only to 1e-6. */
function snapped(made: Solid): Solid {
  const snap = (v: Vec3): Vec3 => [
    Math.abs(v[0]) < 1e-4 ? 0 : v[0],
    Math.abs(v[1]) < 1e-4 ? 0 : v[1],
    Math.abs(v[2]) < 1e-4 ? 0 : v[2],
  ];
  return { ...made, verts: made.verts.map(snap) };
}

/**
 * A smooth surface over a grid of points, `rows[i][j]`, open or `closed` round the rows: one normal per
 * vertex from the grid's neighbours, all on the side that mostly faces `eye`.
 */
function surface(
  hue: RealismHueKey,
  rows: readonly (readonly Vec3[])[],
  eye: Vec3,
  closed = false,
): Solid {
  const m = rows.length;
  const n = rows[0]?.length ?? 0;
  const point = (i: number, j: number): Vec3 =>
    (rows[closed ? (i + m) % m : Math.min(m - 1, Math.max(0, i))] as readonly Vec3[])[
      Math.min(n - 1, Math.max(0, j))
    ] as Vec3;
  const verts: Vec3[] = [];
  const raw: Vec3[] = [];
  let towardsEye = 0;
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) {
      const p = point(i, j);
      const normal = unit(
        cross(sub(point(i + 1, j), point(i - 1, j)), sub(point(i, j + 1), point(i, j - 1))),
      );
      towardsEye += dot(normal, sub(eye, p));
      raw.push(normal);
      verts.push(p);
    }
  }
  // One side for the whole surface: a per-vertex flip would split a face's normals where it grazes the eye.
  const normals = raw.map((normal) => fixed(towardsEye < 0 ? mul(normal, -1) : normal));
  const faces: number[][] = [];
  const triangle = (a: number, b: number, c: number): void => {
    const geometric = cross(
      sub(verts[b] as Vec3, verts[a] as Vec3),
      sub(verts[c] as Vec3, verts[a] as Vec3),
    );
    if (Math.hypot(...geometric) < 1e-12) return;
    const facing = dot(
      geometric,
      add(normals[a] as Vec3, add(normals[b] as Vec3, normals[c] as Vec3)),
    );
    faces.push(facing >= 0 ? [a, b, c] : [a, c, b]);
  };
  for (let i = 0; i < (closed ? m : m - 1); i++) {
    const next = (i + 1) % m;
    for (let j = 0; j < n - 1; j++) {
      const [a, b, c, d] = [i * n + j, i * n + j + 1, next * n + j + 1, next * n + j];
      triangle(a, b, c);
      triangle(a, c, d);
    }
  }
  return { ...snapped(solid(hue, verts, faces)), normals };
}

/** Lateral samples (metres right of the eye) from `left` to `right`: fine across the binnacle, coarser beside it. */
function samples(left: number, right: number): number[] {
  const found = new Set<number>([left, right, -HOOD_HALF, HOOD_HALF]);
  for (let a = -0.45; a <= 0.45 + 1e-9; a += 0.05) found.add(round(a));
  for (let a = -1.2; a <= 2 + 1e-9; a += 0.2) if (a > left && a < right) found.add(round(a));
  return [...found].filter((a) => a >= left && a <= right).sort((a, b) => a - b);
}

/** The dash's rear edge `across` metres right of the eye. */
const dashEdge = (a: Anchors, across: number): Vec3 =>
  viewPoint(a.eye, DASH.depth, across, heightAt(dashEdgeNdc(across), DASH.depth));

/** The height the dash top meets the glass: under the cone's lower edge, and the sill. */
function frontZ(a: Anchors): number {
  const [ex, , ez] = a.eye;
  const front = a.glass - ex;
  const coneFront =
    ez - front * Math.tan(rad(CLEAR_CONE_HALF_DEG + VIEW_PITCH_DEG + CONE_MARGIN_DEG));
  return Math.min(a.sill, coneFront);
}

/** Metres the windscreen reaches under where the dash top meets it, so no ray slips between them. */
const SCREEN_FOOT = 0.1;

/** The windscreen, which the cab shell draws: here a face that only shades the interior's ambient occlusion. */
export function windscreen(a: Anchors): Vec3[] {
  const foot = frontZ(a) - SCREEN_FOOT;
  return [
    [a.glass, -a.screen, foot],
    [a.glass, a.screen, foot],
    [a.glass, a.screen, a.glassTop],
    [a.glass, -a.screen, a.glassTop],
  ];
}

/**
 * The dash top at `across` metres right of the eye, `u` of the way from its rolled rear edge to the glass:
 * the straight line plus a crown that rises steeply from the edge (so the edge rolls over into the face)
 * and falls back to meet the glass.
 */
function topPoint(a: Anchors, across: number, u: number): Vec3 {
  const rear = dashEdge(a, across);
  const front: Vec3 = [a.glass, rear[1], frontZ(a)];
  const crown = CROWN.height * (1 - smoothstep(CROWN.fadeFrom, CROWN.fadeTo, Math.abs(across)));
  const bump = (Math.sqrt(u) * (1 - u)) / (2 / (3 * Math.sqrt(3)));
  const p = add(rear, mul(sub(front, rear), u));
  return [p[0], p[1], p[2] + crown * bump];
}

/** The dash: its top with the rolled edge, the face under it, the binnacle's recess and the defroster slots. */
export function dash(a: Anchors, style: InteriorStyle): Solid[] {
  const left = -(a.inner - a.eye[1]);
  const right = a.inner + a.eye[1];
  const across = samples(left, right);
  const columns = Array.from({ length: CROWN.columns + 1 }, (_, j) => (j / CROWN.columns) ** 2);
  const top = surface(
    style.dash.top,
    across.map((s) => columns.map((u) => topPoint(a, s, u))),
    a.eye,
  );
  const edges = across.map((s) => dashEdge(a, s));
  const drop = (p: Vec3, z: number): Vec3 => [p[0], p[1], z];
  const hue = style.dash.face;
  const flank = (from: number, to: number): Solid =>
    surface(
      hue,
      across
        .map((s, i) => ({ s, p: edges[i] as Vec3 }))
        .filter(({ s }) => s >= from - 1e-9 && s <= to + 1e-9)
        .map(({ p }) => [p, drop(p, p[2] - HOOD.lip), drop(p, DASH_BOTTOM)]),
      a.eye,
    );
  const binnacle = across
    .map((s, i) => ({ s, p: edges[i] as Vec3 }))
    .filter(({ s }) => Math.abs(s) <= HOOD_HALF + 1e-9);
  const lipFront = surface(
    hue,
    binnacle.map(({ p }) => [p, drop(p, p[2] - HOOD.lip)]),
    a.eye,
  );
  const recess = surface(
    hue,
    binnacle.map(({ p }) => [
      [p[0] + HOOD.recess, p[1], p[2] - HOOD.lip],
      [p[0] + HOOD.recess, p[1], DASH_BOTTOM],
    ]),
    a.eye,
  );
  const cheek = (side: 1 | -1): Solid => {
    const p = dashEdge(a, side * HOOD_HALF);
    return surface(
      hue,
      [0, HOOD.recess].map((back) => [
        [p[0] + back, p[1], p[2] - HOOD.lip],
        [p[0] + back, p[1], DASH_BOTTOM],
      ]),
      a.eye,
    );
  };
  return [
    top,
    flank(left, -HOOD_HALF),
    flank(HOOD_HALF, right),
    lipFront,
    recess,
    cheek(-1),
    cheek(1),
    ...defroster(a, style, Math.max(left, -DEFROSTER.reach), Math.min(right, DEFROSTER.reach)),
  ];
}

/** Slots across the dash top as thin dark strips on the crown, over `from` to `to` metres right of the eye. */
function defroster(a: Anchors, style: InteriorStyle, from: number, to: number): Solid[] {
  const slots: Solid[] = [];
  const middle = (DEFROSTER.from + DEFROSTER.to) / 2;
  for (let s = Math.ceil(from / DEFROSTER.pitch) * DEFROSTER.pitch; s < to; s += DEFROSTER.pitch) {
    const centre = round(s);
    const verts: Vec3[] = [];
    for (const side of [-1, 1]) {
      for (const u of [DEFROSTER.from, middle, DEFROSTER.to]) {
        const p = topPoint(a, round(centre + (side * DEFROSTER.width) / 2), u);
        verts.push([p[0], p[1], p[2] + DEFROSTER.lift]);
      }
    }
    const faces = [
      [0, 1, 4, 3],
      [1, 2, 5, 4],
    ];
    slots.push(snapped(solid(style.dash.defroster, verts, orient(verts, faces, a.eye, true))));
  }
  return slots;
}

/** A frame on the dash or console face: `origin` is the top corner, `along` runs to the passenger, `normal` faces the driver. */
type Frame = { readonly origin: Vec3; readonly along: Vec3; readonly normal: Vec3 };
const UP: Vec3 = [0, 0, 1];

/** A box on `frame` from `left` to `right` metres along it and `top` to `bottom` below its origin, standing `proud` off it. */
function onFrame(
  hue: RealismHueKey,
  frame: Frame,
  [left, right]: readonly [number, number],
  [top, bottom]: readonly [number, number],
  proud: number,
  lift = 0,
): Solid {
  const centre = add(
    add(frame.origin, mul(frame.along, (left + right) / 2)),
    add(mul(frame.normal, lift + proud / 2), mul(UP, -(top + bottom) / 2)),
  );
  return snapped(
    orientedBox(
      hue,
      centre,
      [frame.normal, frame.along, UP],
      [proud / 2, (right - left) / 2, (bottom - top) / 2],
    ),
  );
}

/** The dash face over `from` to `to` metres right of the eye: its nearest x, its edge's lowest z and the span in y. */
function dashSpan(a: Anchors, from: number, to: number) {
  const edge: Vec3[] = [dashEdge(a, to)];
  for (let s = from; s < to; s += 0.01) edge.push(dashEdge(a, s));
  const ey = a.eye[1];
  return {
    x: Math.min(...edge.map((p) => p[0])) - 0.001,
    z: Math.min(...edge.map((p) => p[2])),
    y: [ey - to, ey - from] as [number, number],
  };
}

/** A prism with the `footprint` (x, y) between heights `z0` and `z1`; convex footprints only. */
function prism(
  hue: RealismHueKey,
  footprint: readonly (readonly [number, number])[],
  z0: number,
  z1: number,
): Solid {
  const n = footprint.length;
  const verts: Vec3[] = [
    ...footprint.map(([x, y]): Vec3 => [x, y, z0]),
    ...footprint.map(([x, y]): Vec3 => [x, y, z1]),
  ];
  const ring = Array.from({ length: n }, (_, i) => i);
  const faces = [
    ring,
    ring.map((i) => i + n),
    ...ring.map((i) => [i, (i + 1) % n, ((i + 1) % n) + n, i + n]),
  ];
  return snapped(solid(hue, verts, orient(verts, faces, mean(verts), false)));
}

/** A regular `sides`-gon prism on the dash face, centred at `centre`, standing `proud` metres towards the driver. */
function disc(hue: RealismHueKey, centre: Vec3, radius: number, proud: number, sides = 16): Solid {
  const ring = (x: number): Vec3[] =>
    Array.from({ length: sides }, (_, i) => {
      const t = (2 * Math.PI * i) / sides;
      return [x, centre[1] + radius * Math.cos(t), centre[2] + radius * Math.sin(t)];
    });
  const verts = [...ring(centre[0]), ...ring(centre[0] - proud)];
  const all = Array.from({ length: sides }, (_, i) => i);
  const faces = [
    all,
    all.map((i) => i + sides),
    ...all.map((i) => [i, (i + 1) % sides, ((i + 1) % sides) + sides, i + sides]),
  ];
  return snapped(solid(hue, verts, orient(verts, faces, mean(verts), false)));
}

/** A round bezel: a smooth ring of outer `radius` and `width`, standing `proud` towards the driver. */
function bezel(
  hue: RealismHueKey,
  centre: Vec3,
  radius: number,
  width: number,
  proud: number,
  eye: Vec3,
): Solid {
  const inner = radius - width;
  const at = (r: number, lift: number) =>
    Array.from({ length: 24 }, (_, i): Vec3 => {
      const t = (2 * Math.PI * i) / 24;
      return [centre[0] - lift, centre[1] + r * Math.cos(t), centre[2] + r * Math.sin(t)];
    });
  const profile = [
    at(radius, 0),
    at(radius, proud * 0.7),
    at(radius - width * 0.35, proud),
    at(inner + width * 0.2, proud),
    at(inner, proud * 0.6),
    at(inner, 0),
  ];
  return surface(
    hue,
    profile[0]?.map((_, i) => profile.map((ring) => ring[i] as Vec3)) ?? [],
    eye,
    true,
  );
}

/** The dials, the display and the warning lamps in the binnacle's recess, under its lip. */
const CLUSTER = {
  dials: [-0.135, 0.135],
  radius: 0.047,
  displayHalf: 0.06,
  lamps: 7,
  lampPitch: 0.016,
} as const;
/** Needle angles (degrees clockwise from straight up) of the rev counter and the speedometer at rest. */
const NEEDLES = [-65, -88] as const;
const SWEEP_DEG = 120;
const TICKS = 9;
/** Air vents on the dash face and the console, metres right of the eye; the console takes the two nearest the middle. */
const SIDE_VENTS: readonly (readonly [number, number])[] = [
  [-0.5, -0.36],
  [1.5, 1.66],
];
const VENT = { below: 0.015, height: 0.05, slots: 3 } as const;
/** The centre console: its footprint across the view (metres right of the eye) and standing off the dash face. */
const CONSOLE = {
  footprint: [
    [0.42, 0],
    [0.42, 0.055],
    [0.64, 0.035],
    [0.82, 0],
  ],
  below: 0.012,
} as const;
/** The glovebox lid on the passenger side, down to `overDashBottom` metres above the dash face's bottom. */
const GLOVEBOX = { across: [1.0, 1.45], below: 0.06, overDashBottom: 0.12 } as const;

function vent(
  frame: Frame,
  [from, to]: readonly [number, number],
  top: number,
  style: InteriorStyle,
): Solid[] {
  const s = style.instruments;
  const parts = [onFrame(s.ventFrame, frame, [from, to], [top, top + VENT.height], 0.006)];
  const pitch = VENT.height / (VENT.slots + 1);
  for (let k = 1; k <= VENT.slots; k++) {
    const mid = top + k * pitch;
    parts.push(
      onFrame(
        s.ventSlat,
        frame,
        [from + 0.01, to - 0.01],
        [mid - 0.004, mid + 0.004],
        0.003,
        0.006,
      ),
    );
  }
  return parts;
}

/** The instrument cluster, console, vents and glovebox on the dash face. */
export function instruments(a: Anchors, style: InteriorStyle): Solid[] {
  const parts: Solid[] = [];
  const ey = a.eye[1];
  const c = style.cluster;
  const face = dashSpan(a, -HOOD_HALF, HOOD_HALF);
  const floorX = face.x + 0.001 + HOOD.recess;
  const rowZ = face.z - HOOD.lip - 0.004;
  const faceFrame = (s: number, z: number): Frame => ({
    origin: [floorX, ey - s, z],
    along: [0, -1, 0],
    normal: [-1, 0, 0],
  });
  // dials: bezel, face, graduations, needle and hub
  CLUSTER.dials.forEach((across, i) => {
    const { radius } = CLUSTER;
    const centre: Vec3 = [floorX, ey - across, rowZ - radius];
    const reading = (angle: number): Vec3 => [0, -Math.sin(rad(angle)), Math.cos(rad(angle))];
    parts.push(
      bezel(c.dialRim, centre, radius, 0.006, 0.01, a.eye),
      disc(c.dialFace, centre, radius - 0.005, 0.005),
    );
    for (let k = 0; k < TICKS; k++) {
      const angle = -SWEEP_DEG + (2 * SWEEP_DEG * k) / (TICKS - 1);
      const radial = reading(angle);
      const hot = i === 0 && k >= TICKS - 2;
      parts.push(
        snapped(
          orientedBox(
            hot ? c.redline : c.mark,
            add(centre, add(mul(radial, radius * 0.78), [-0.0055, 0, 0])),
            [[1, 0, 0], radial, cross([1, 0, 0], radial)],
            [0.0008, radius * 0.1, 0.0016],
          ),
        ),
      );
    }
    const needle = reading(NEEDLES[i] as number);
    parts.push(
      snapped(
        orientedBox(
          c.needle,
          add(centre, add(mul(needle, radius * 0.35), [-0.0065, 0, 0])),
          [[1, 0, 0], needle, cross([1, 0, 0], needle)],
          [0.0007, radius * 0.5, 0.0016],
        ),
      ),
      disc(c.dialRim, add(centre, [-0.0055, 0, 0]), 0.007, 0.003),
    );
  });
  // display between the dials, warning lamps above it
  const display = faceFrame(0, rowZ);
  parts.push(
    onFrame(
      c.dialFace,
      display,
      [-CLUSTER.displayHalf - 0.004, CLUSTER.displayHalf + 0.004],
      [0.026, 0.07],
      0.004,
    ),
    onFrame(c.display, display, [-CLUSTER.displayHalf, CLUSTER.displayHalf], [0.03, 0.066], 0.005),
  );
  for (const [from, to, row] of [
    [-0.05, 0.02, 0.038],
    [-0.05, 0.03, 0.046],
    [-0.05, -0.005, 0.056],
  ] as const) {
    parts.push(onFrame(c.displayInk, display, [from, to], [row, row + 0.004], 0.006));
  }
  for (let k = 0; k < CLUSTER.lamps; k++) {
    const mid = (k - (CLUSTER.lamps - 1) / 2) * CLUSTER.lampPitch;
    parts.push(
      finish(
        'telltale',
        onFrame(
          c.lamps[k % c.lamps.length] as RealismHueKey,
          display,
          [mid - 0.0035, mid + 0.0035],
          [0.0085, 0.0155],
          0.006,
        ),
      ),
    );
  }
  parts.push(onFrame(c.displayInk, display, [-0.058, 0.058], [0.005, 0.019], 0.004));
  // side vents on the dash face
  for (const [from, to] of SIDE_VENTS) {
    const { x, z, y } = dashSpan(a, from, to);
    parts.push(
      ...vent(
        { origin: [x, y[1], z], along: [0, -1, 0], normal: [-1, 0, 0] },
        [0, to - from],
        VENT.below,
        style,
      ),
    );
  }
  parts.push(...centreConsole(a, style));
  const lid = dashSpan(a, GLOVEBOX.across[0], GLOVEBOX.across[1]);
  const lidFrame: Frame = {
    origin: [lid.x, lid.y[1], lid.z],
    along: [0, -1, 0],
    normal: [-1, 0, 0],
  };
  const width = GLOVEBOX.across[1] - GLOVEBOX.across[0];
  const lidBottom = lid.z - (DASH_BOTTOM + GLOVEBOX.overDashBottom);
  parts.push(
    onFrame(style.instruments.gloveLid, lidFrame, [0, width], [GLOVEBOX.below, lidBottom], 0.008),
    onFrame(
      style.instruments.gloveHandle,
      lidFrame,
      [width / 2 - 0.06, width / 2 + 0.06],
      [GLOVEBOX.below + 0.03, GLOVEBOX.below + 0.05],
      0.02,
    ),
  );
  return parts;
}

/** The wraparound centre console: two facets turned towards the driver, with vents, a radio slot, knobs and switches. */
function centreConsole(a: Anchors, style: InteriorStyle): Solid[] {
  const k = style.console;
  const ey = a.eye[1];
  const span = dashSpan(a, CONSOLE.footprint[0][0], CONSOLE.footprint[3][0]);
  const top = span.z - CONSOLE.below;
  const at = ([s, p]: readonly [number, number]): readonly [number, number] => [span.x - p, ey - s];
  const foot = CONSOLE.footprint.map(at);
  const parts = [prism(k.body, foot, DASH_BOTTOM, top)];
  const facet = (from: readonly [number, number], to: readonly [number, number]): Frame => {
    const [x0, y0] = at(from);
    const [x1, y1] = at(to);
    const along = unit([x1 - x0, y1 - y0, 0]);
    return { origin: [x0, y0, top], along, normal: cross(along, UP) };
  };
  const [, wing, middle, front] = CONSOLE.footprint;
  const left = facet(wing, middle);
  const right = facet(middle, front);
  const length = (from: readonly [number, number], to: readonly [number, number]): number =>
    Math.hypot(at(to)[0] - at(from)[0], at(to)[1] - at(from)[1]);
  const leftWidth = length(wing, middle);
  const rightWidth = length(middle, front);
  parts.push(
    ...vent(left, [0.02, leftWidth - 0.02], 0.014, style),
    ...vent(right, [0.02, rightWidth - 0.02], 0.014, style),
    // radio slot with its display, two knobs
    onFrame(k.panel, left, [0.02, leftWidth - 0.02], [0.09, 0.14], 0.005),
    onFrame(k.radioDisplay, left, [0.04, leftWidth - 0.06], [0.1, 0.112], 0.007),
    onFrame(k.knob, left, [0.026, 0.044], [0.15, 0.168], 0.012),
    onFrame(k.knob, left, [leftWidth - 0.044, leftWidth - 0.026], [0.15, 0.168], 0.012),
  );
  // two rows of rocker switches, the hazard button in the middle of the upper one
  for (const [row, top] of [
    [0, 0.09],
    [1, 0.135],
  ] as const) {
    for (let i = 0; i < 4; i++) {
      const from = 0.02 + i * 0.038;
      const hazard = row === 0 && i === 1;
      parts.push(
        onFrame(k.panel, right, [from, from + 0.03], [top, top + 0.036], 0.004),
        onFrame(
          hazard ? k.hazard : k.rocker,
          right,
          [from + 0.004, from + 0.026],
          [top + 0.004, top + 0.02],
          0.009,
        ),
      );
      if (!hazard) {
        parts.push(
          onFrame(k.glyph, right, [from + 0.013, from + 0.017], [top + 0.008, top + 0.016], 0.0095),
        );
      }
    }
  }
  return parts;
}
