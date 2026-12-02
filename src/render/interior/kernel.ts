import type { TruckSpec } from '../../contracts/vehicle';
import { truckAnchors } from '../../vehicles/anchors';
import { CAB_HEIGHT, cabShellParams, CREW_GLASS, FRAME_TOP, metres, round } from '../cab-dims';
import type { RealismHueKey } from '../realism-hues';
import type { InteriorSurface } from './interior-style';

// No `three` import: scripts/glb-params.mjs loads these modules under plain Node.

/*
 * The cab interior of `tools/blender/interior_shell.py`, derived in this folder and only exported
 * there. The parts are authored in the sim body frame (metres, +X forward, +Y left, +Z up), sized
 * from the driver's eye so the cockpit view keeps its sight cone and mirror lines
 * (cockpit-interior.test.ts). The cockpit camera's field of view, pitch and the cone are copies of the
 * camera's and the overlay's own, pinned by interior-dims.test.ts: those modules import `three`.
 */

export const VIEW_FOV_DEG = 55;
export const VIEW_PITCH_DEG = 6; // the camera looks this far below the horizon
export const CLEAR_CONE_HALF_DEG = 12;

export type Vec3 = readonly [number, number, number];
export type Solid = {
  readonly hue: RealismHueKey;
  readonly verts: readonly Vec3[];
  readonly faces: readonly (readonly number[])[];
  /** One unit normal per vertex for a round surface; flat shading where absent. */
  readonly normals?: readonly Vec3[];
  /** How it shades; by its hue where absent (`surfaceOfHue`). */
  readonly surface?: InteriorSurface;
};
/** `header` holds the shade band, headliner and visor, and `pillars` both A-pillars. */
export type InteriorMeshName = 'interior' | 'wheel' | 'header' | 'pillars';

export const rad = (deg: number): number => (deg * Math.PI) / 180;
export const TAN_V = Math.tan(rad(VIEW_FOV_DEG / 2));
export const PITCH = rad(VIEW_PITCH_DEG);

/** Metres from the cab's side wall to its inner trim face; the door tops and walls are this thick. */
export const DOOR_THICKNESS = 0.12;
/** Metres the dash and header stand off the windscreen's inner face. */
export const GLASS_SETBACK = 0.06;
export const DASH_BOTTOM = 1.6;

/** Metres the highest the roof lining sits under the cab roof. */
export const ROOF_LINING = 0.1;

/**
 * The cab behind the forward view, for looking around (#258): the B-pillar stands at the rear edge of
 * the shell's side glass, so the side window reaches back to it from the A-pillar. The parts added lie
 * behind the eye plane, under the dash and door tops, or (rail, roof lining) a lap past the plane where
 * no ray of the forward view reaches them (pinned by interior-look-around.test.ts).
 */
export const B_PILLAR = { depth: 0.12, inset: 0.05 } as const;
/** Metres the rail and roof lining reach ahead of the eye plane, so a ray along it meets them. */
export const EYE_PLANE_LAP = 0.02;
/** Metres the added parts stand inside the cab's skin. */
export const SKIN_GAP = 0.01;
/** Metres thick the rear wall and the floor are. */
export const REAR_WALL = 0.1;
export const FLOOR = 0.04;
export const CEILING = CAB_HEIGHT - ROOF_LINING;
/** The top of the roof lining, where the side rail and the rear wall end. */
export const ROOF_TOP = CEILING + 0.02;
export const FLOOR_TOP = FRAME_TOP + FLOOR;

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const mean = (points: readonly Vec3[]): Vec3 =>
  mul(
    points.reduce<Vec3>((s, p) => add(s, p), [0, 0, 0]),
    1 / points.length,
  );

/** The camera's axes in the body frame, at pitch `VIEW_PITCH_DEG` below the horizon. */
export const AXES = {
  forward: [Math.cos(PITCH), 0, -Math.sin(PITCH)] as Vec3,
  right: [0, -1, 0] as Vec3,
  up: [Math.sin(PITCH), 0, Math.cos(PITCH)] as Vec3,
};

/** The point `depth` metres ahead of `eye` along the view axis, `across` to its right and `up` above it. */
export function viewPoint(eye: Vec3, depth: number, across: number, up: number): Vec3 {
  return add(eye, add(mul(AXES.forward, depth), add(mul(AXES.right, across), mul(AXES.up, up))));
}

/** `point` in the camera's frame: metres to its right, above and ahead along the view axis. */
export function viewCoords(eye: Vec3, point: Vec3): { across: number; up: number; depth: number } {
  const rel = sub(point, eye);
  return { across: dot(rel, AXES.right), up: dot(rel, AXES.up), depth: dot(rel, AXES.forward) };
}

/** Metres above the view axis at `depth` for NDC y `ndc`. */
export const heightAt = (ndc: number, depth: number): number => ndc * TAN_V * depth;

/** Reorders each face of a solid so that its normal points away from `inside`, or towards it when `towards`. */
export function orient(
  verts: readonly Vec3[],
  faces: readonly (readonly number[])[],
  reference: Vec3,
  towards: boolean,
): number[][] {
  return faces.map((face) => {
    const points = face.map((i) => verts[i] as Vec3);
    const normal = cross(
      sub(points[1] as Vec3, points[0] as Vec3),
      sub(points[2] as Vec3, points[0] as Vec3),
    );
    const outward = dot(normal, sub(mean(points), reference));
    const flip = towards ? outward > 0 : outward < 0;
    return flip ? [...face].reverse() : [...face];
  });
}

const rounded = (v: Vec3): Vec3 => [round(v[0]), round(v[1]), round(v[2])];

export function solid(
  hue: RealismHueKey,
  verts: readonly Vec3[],
  faces: readonly (readonly number[])[],
): Solid {
  return { hue, verts: verts.map(rounded), faces };
}

/** `part` shading as `surface`, whatever its hue stands for. */
export const finish = (surface: InteriorSurface, part: Solid): Solid => ({ ...part, surface });

export const unit = (v: Vec3): Vec3 => mul(v, 1 / Math.hypot(...v));
/** Normals go into the params at 4 decimals: zero or at least 1e-4, as the glb build requires. */
const fixed = (v: Vec3): Vec3 => [
  Math.round(v[0] * 1e4) / 1e4 + 0,
  Math.round(v[1] * 1e4) / 1e4 + 0,
  Math.round(v[2] * 1e4) / 1e4 + 0,
];
const key = (p: Vec3, n: Vec3): string =>
  `${p.map((c) => c.toFixed(6)).join()}|${fixed(unit(n)).join()}`;

export type Corner = { readonly p: Vec3; readonly n: Vec3 };

/** Triangles with a smooth normal per vertex, welded where position and normal agree. */
export class Surface {
  private readonly verts: Vec3[] = [];
  private readonly normals: Vec3[] = [];
  private readonly faces: number[][] = [];
  private readonly index = new Map<string, number>();

  private readonly hue: RealismHueKey;

  constructor(hue: RealismHueKey) {
    this.hue = hue;
  }

  private vertex({ p, n }: Corner): number {
    const k = key(p, n);
    let i = this.index.get(k);
    if (i === undefined) {
      i = this.verts.push(p) - 1;
      this.normals.push(fixed(unit(n)));
      this.index.set(k, i);
    }
    return i;
  }

  /** A triangle wound so that it faces the way its corner normals do; degenerate ones are dropped. */
  tri(c0: Corner, c1: Corner, c2: Corner): void {
    const geometric = cross(sub(c1.p, c0.p), sub(c2.p, c0.p));
    if (Math.hypot(...geometric) < 1e-12) return;
    const [i, j, k] = [this.vertex(c0), this.vertex(c1), this.vertex(c2)];
    const facing = dot(geometric, add(c0.n, add(c1.n, c2.n)));
    this.faces.push(facing >= 0 ? [i, j, k] : [i, k, j]);
  }

  /** Quads between two rings of equal length, closed round. */
  band(lower: readonly Corner[], upper: readonly Corner[]): void {
    const m = lower.length;
    for (let j = 0; j < m; j++) {
      const [a, b] = [lower[j] as Corner, lower[(j + 1) % m] as Corner];
      const [c, d] = [upper[(j + 1) % m] as Corner, upper[j] as Corner];
      this.tri(a, b, c);
      this.tri(a, c, d);
    }
  }

  solid(): Solid {
    return { ...solid(this.hue, this.verts, this.faces), normals: this.normals };
  }
}

/** The body frame's axes, for solids that lie along the cab. */
export const BODY_AXES: readonly [Vec3, Vec3, Vec3] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

const CUBE_FACES = [
  [0, 1, 2, 3],
  [4, 5, 6, 7],
  [0, 1, 5, 4],
  [1, 2, 6, 5],
  [2, 3, 7, 6],
  [3, 0, 4, 7],
];

/** A hexahedron from its bottom ring and top ring, each a convex quad in the same order; faces point outward. */
export function hexahedron(
  hue: RealismHueKey,
  bottom: readonly Vec3[],
  top: readonly Vec3[],
): Solid {
  const verts = [...bottom, ...top];
  return solid(hue, verts, orient(verts, CUBE_FACES, mean(verts), false));
}

/** `CUBE_FACES` index of the face at the lower and upper end of each axis, for `box`'s `omit`. */
export const FACE = { z0: 0, z1: 1, y0: 2, x1: 3, y1: 4, x0: 5 } as const;

/** A box; its faces named in `omit` are left out, where nothing ever sees them from the cab. */
export function box(
  hue: RealismHueKey,
  x: readonly [number, number],
  y: readonly [number, number],
  z: readonly [number, number],
  omit: readonly number[] = [],
): Solid {
  const ring = (w: number): Vec3[] => [
    [x[0], y[0], w],
    [x[1], y[0], w],
    [x[1], y[1], w],
    [x[0], y[1], w],
  ];
  const bottom = ring(z[0]);
  const top = ring(z[1]);
  const verts = [...bottom, ...top];
  const faces = orient(verts, CUBE_FACES, mean(verts), false).filter((_, i) => !omit.includes(i));
  return solid(hue, verts, faces);
}

/** A box centred at `centre` with half sizes along the orthonormal `axes`. */
export function orientedBox(
  hue: RealismHueKey,
  centre: Vec3,
  axes: readonly [Vec3, Vec3, Vec3],
  half: Vec3,
): Solid {
  const corner = (a: number, b: number, c: number): Vec3 =>
    add(
      centre,
      add(mul(axes[0], a * half[0]), add(mul(axes[1], b * half[1]), mul(axes[2], c * half[2]))),
    );
  return hexahedron(
    hue,
    [corner(-1, -1, -1), corner(1, -1, -1), corner(1, 1, -1), corner(-1, 1, -1)],
    [corner(-1, -1, 1), corner(1, -1, 1), corner(1, 1, 1), corner(-1, 1, 1)],
  );
}

const along = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/** Outward-facing faces of a convex solid, whose caps may have collinear leading vertices. */
function outwardFaces(verts: readonly Vec3[], faces: readonly (readonly number[])[]): number[][] {
  const centre = mean(verts);
  return faces.map((face) => {
    const points = face.map((i) => verts[i] as Vec3);
    let normal: Vec3 = [0, 0, 0];
    points.forEach((p, i) => {
      normal = add(normal, cross(p, points[(i + 1) % points.length] as Vec3));
    });
    return dot(normal, sub(mean(points), centre)) < 0 ? [...face].reverse() : [...face];
  });
}

/**
 * The convex `ring` swept by `by`: a prism whose sides are planar. `hidden` lists faces nothing sees
 * from the cab: 0 and 1 are the caps at the start and the end, 2 + i the side on edge i of the ring.
 */
export function sweep(
  hue: RealismHueKey,
  ring: readonly Vec3[],
  by: Vec3,
  hidden: readonly number[] = [],
): Solid {
  const n = ring.length;
  const verts = [...ring, ...ring.map((p) => add(p, by))].map((p): Vec3 => [
    Math.round(p[0] * 1e4) / 1e4,
    Math.round(p[1] * 1e4) / 1e4,
    Math.round(p[2] * 1e4) / 1e4,
  ]);
  const faces = [along(n), along(n).map((i) => n + i)];
  for (let i = 0; i < n; i++) faces.push([i, (i + 1) % n, n + ((i + 1) % n), n + i]);
  return solid(
    hue,
    verts,
    outwardFaces(verts, faces).filter((_, i) => !hidden.includes(i)),
  );
}

/** A regular polygon of `sides` corners and `radius` in the plane through `centre` spanned by `u` and `v`. */
export function polygon(centre: Vec3, u: Vec3, v: Vec3, radius: number, sides: number): Vec3[] {
  return along(sides).map((i) => {
    const angle = (2 * Math.PI * (i + 0.5)) / sides;
    return add(centre, add(mul(u, radius * Math.cos(angle)), mul(v, radius * Math.sin(angle))));
  });
}

export type Anchors = ReturnType<typeof anchorsOf>;

export function anchorsOf(spec: TruckSpec) {
  const { eye, frontX } = truckAnchors(spec);
  const cab = cabShellParams(spec);
  const half = cab.width / 2;
  const sill = FRAME_TOP + cab.cab.glassSill;
  const sideRear = frontX - cab.cab.sideGlassSetback - cab.cab.sideGlassLength;
  const [gap, length] = CREW_GLASS;
  return {
    eye: [eye.x, eye.y, eye.z] as Vec3,
    front: frontX,
    glass: frontX - GLASS_SETBACK,
    half,
    screen: half - cab.cab.windscreenInset,
    sideFront: frontX - cab.cab.sideGlassSetback,
    sideRear,
    /** The crew cab's rear side window along x; null on a day cab. */
    rearPane: cab.style === 'crew' ? ([sideRear - gap - length, sideRear - gap] as const) : null,
    inner: half - DOOR_THICKNESS,
    sill,
    sideSill: cab.cab.sideSill,
    armrestUnderSill: metres(spec.cab.armrestUnderSill),
    glassTop: sill + cab.cab.glassHeight,
    rear: frontX - cab.cabLength,
  };
}

/** The y span of the side `side` between `from` and `to` metres off the centre line. */
export const lane = (side: 1 | -1, from: number, to: number): [number, number] =>
  side > 0 ? [from, to] : [-to, -from];
