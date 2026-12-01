import { describe, expect, it } from 'vitest';
import { cross, dot, sub, type Vec3 } from './kernel';
import { pillow } from './soft';

const AXES: readonly [Vec3, Vec3, Vec3] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];
const HALF: Vec3 = [0.3, 0.2, 0.05];
const CENTRE: Vec3 = [1, -2, 3];

/** How many faces meet at each undirected edge. */
function edgeCounts(faces: readonly (readonly number[])[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const face of faces) {
    face.forEach((v, i) => {
      const w = face[(i + 1) % face.length] as number;
      const key = v < w ? `${v}-${w}` : `${w}-${v}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
  }
  return counts;
}

describe('pillow', () => {
  const solid = pillow('anthracite', CENTRE, AXES, HALF, 0.03);
  const { verts, normals = [], faces } = solid;

  it('fills its box and rounds its corners', () => {
    for (const axis of [0, 1, 2]) {
      const values = verts.map((v) => v[axis] as number);
      expect(Math.max(...values)).toBeCloseTo((CENTRE[axis] as number) + (HALF[axis] as number), 3);
      expect(Math.min(...values)).toBeCloseTo((CENTRE[axis] as number) - (HALF[axis] as number), 3);
    }
    const corner = verts.some(
      (v) =>
        Math.abs(Math.abs(v[0] - CENTRE[0]) - HALF[0]) < 1e-3 &&
        Math.abs(Math.abs(v[1] - CENTRE[1]) - HALF[1]) < 1e-3 &&
        Math.abs(Math.abs(v[2] - CENTRE[2]) - HALF[2]) < 1e-3,
    );
    expect(corner).toBe(false);
  });

  it('carries a unit normal per vertex that agrees with every face', () => {
    expect(normals).toHaveLength(verts.length);
    for (const n of normals) expect(Math.hypot(...n)).toBeCloseTo(1, 3);
    for (const face of faces) {
      const [p, q, r] = face.map((i) => verts[i] as Vec3);
      const average = face.reduce(
        (sum, i) => sum.map((c, k) => c + (normals[i]?.[k] as number)),
        [0, 0, 0],
      ) as unknown as Vec3;
      expect(
        dot(cross(sub(q as Vec3, p as Vec3), sub(r as Vec3, p as Vec3)), average),
      ).toBeGreaterThan(0);
    }
  });

  it('is closed: every edge joins exactly two faces', () => {
    for (const count of edgeCounts(faces).values()) expect(count).toBe(2);
  });

  it('leaves out the faces it is told to, and the vertices only they used', () => {
    const open = pillow('anthracite', CENTRE, AXES, HALF, 0.03, ['z-', 'x-']);
    expect(open.faces.length).toBeLessThan(faces.length);
    expect(Math.min(...open.verts.map((v) => v[2]))).toBeGreaterThan(CENTRE[2] - HALF[2] + 0.005);
    expect(open.verts.length).toBeLessThan(verts.length);
  });

  it('refuses a radius or half size of zero, which has no normals', () => {
    expect(() => pillow('anthracite', CENTRE, AXES, HALF, 0)).toThrow();
    expect(() => pillow('anthracite', CENTRE, AXES, [0.3, 0, 0.05], 0.03)).toThrow();
  });
});
