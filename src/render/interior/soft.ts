import type { RealismHueKey } from '../realism-hues';
import { add, cross, dot, mul, solid, type Solid, sub, type Vec3 } from './kernel';

/** Normals go into the params at 4 decimals: zero or at least 1e-4, as the glb build requires. */
const fixed = (v: Vec3): Vec3 => [
  Math.round(v[0] * 1e4) / 1e4 + 0,
  Math.round(v[1] * 1e4) / 1e4 + 0,
  Math.round(v[2] * 1e4) / 1e4 + 0,
];

const clamp = (v: number, limit: number): number => Math.max(-limit, Math.min(limit, v));

/** Grid coordinates along an axis of half size `half`: each face's corner and where its rounded edge meets the flat. */
function grid(half: number, radius: number): number[] {
  const low = [-half, radius - half];
  return [...new Set([...low, ...low.map((c) => -c).reverse()])];
}

/** A face of a pillow: its axis and the end of it. */
export type Face = `${'x' | 'y' | 'z'}${'-' | '+'}`;

/**
 * A box with rounded edges and a smooth normal per vertex: a pad, bolster or bar. It is centred at
 * `centre`, has half sizes `half` along the orthonormal `axes`, and its edges are rounded by `radius`
 * (at most the smallest half size). Faces named in `omit` (`x-` for the one at the low end of the
 * first axis, `z+` for the top, and so on) are left out where nothing sees them.
 */
export function pillow(
  hue: RealismHueKey,
  centre: Vec3,
  axes: readonly [Vec3, Vec3, Vec3],
  half: Vec3,
  radius: number,
  omit: readonly Face[] = [],
): Solid {
  const r = Math.min(radius, ...half);
  const verts: Vec3[] = [];
  const normals: Vec3[] = [];
  const faces: number[][] = [];
  const index = new Map<string, number>();
  const toWorld = (local: Vec3): Vec3 =>
    add(centre, add(mul(axes[0], local[0]), add(mul(axes[1], local[1]), mul(axes[2], local[2]))));
  const direction = (local: Vec3): Vec3 =>
    add(mul(axes[0], local[0]), add(mul(axes[1], local[1]), mul(axes[2], local[2])));
  const vertex = (s: readonly number[]): number => {
    const c = s.map((v, m) => clamp(v, (half[m] as number) - r));
    const d = s.map((v, m) => v - (c[m] as number));
    const length = Math.hypot(...d);
    const n: Vec3 = [
      (d[0] as number) / length,
      (d[1] as number) / length,
      (d[2] as number) / length,
    ];
    const p: Vec3 = [
      (c[0] as number) + r * n[0],
      (c[1] as number) + r * n[1],
      (c[2] as number) + r * n[2],
    ];
    const world = toWorld(p);
    const normal = fixed(direction(n));
    const key = `${world.map((v) => v.toFixed(5)).join()}|${normal.join()}`;
    let i = index.get(key);
    if (i === undefined) {
      i = verts.push(world) - 1;
      normals.push(normal);
      index.set(key, i);
    }
    return i;
  };
  const tri = (a: number, b: number, c: number): void => {
    const [p, q, s] = [verts[a] as Vec3, verts[b] as Vec3, verts[c] as Vec3];
    const geometric = cross(sub(q, p), sub(s, p));
    if (Math.hypot(...geometric) < 1e-12) return;
    const facing = dot(
      geometric,
      add(normals[a] as Vec3, add(normals[b] as Vec3, normals[c] as Vec3)),
    );
    faces.push(facing >= 0 ? [a, b, c] : [a, c, b]);
  };
  for (let k = 0; k < 3; k++) {
    const [i, j] = [(k + 1) % 3, (k + 2) % 3];
    const us = grid(half[i] as number, r);
    const vs = grid(half[j] as number, r);
    for (const sign of [-1, 1] as const) {
      if (omit.includes(`${'xyz'[k] as 'x'}${sign < 0 ? '-' : '+'}`)) continue;
      const at = (u: number, v: number): number => {
        const s = [0, 0, 0];
        s[k] = sign * (half[k] as number);
        s[i] = u;
        s[j] = v;
        return vertex(s);
      };
      for (let a = 0; a + 1 < us.length; a++) {
        for (let b = 0; b + 1 < vs.length; b++) {
          const [u0, u1, v0, v1] = [us[a], us[a + 1], vs[b], vs[b + 1]] as number[] as [
            number,
            number,
            number,
            number,
          ];
          const [p00, p10, p11, p01] = [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)];
          tri(p00, p10, p11);
          tri(p00, p11, p01);
        }
      }
    }
  }
  return { ...solid(hue, verts, faces), normals };
}
