import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Box3,
  BufferGeometry,
  Float32BufferAttribute,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  Ray,
  Raycaster,
  Vector3,
} from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { truckAnchors } from '../vehicles/anchors';
import { cabGlass, sillAt } from '../vehicles/cab';
import { trucks } from '../vehicles/registry';
import { CAB_HEIGHT, cabShellParams, FRAME_TOP } from './cab-dims';
import { cabOpenings } from './cab-shadow';
import { COCKPIT_FOV, COCKPIT_PITCH } from './cockpit-camera';
import { parseMeshes } from './glb-shells';
import { interiorShellFrom } from './interior-glb';
import {
  DOOR_THICKNESS,
  GLASS_SETBACK,
  interiorShellParams,
  type InteriorMeshName,
  lookAroundSolids,
  type Solid,
  type Vec3,
} from './interior-dims';
import { computeViewports } from './viewports';

/*
 * The cab interior for looking around (#258): from the driver's eye, every ray of a camera yawed up to
 * LOOK_YAW either way hits an interior part, unless it leaves through glass the cab shell has. The
 * checks run in the body frame from the eye, not through the cockpit camera: the interior follows
 * that camera's heading, so yawing it and placing the interior again would test nothing.
 */

const LOOK_YAW = 100;
/** The camera's yaw step and its NDC grid. */
const YAW_STEP = 5;
const GRID_STEPS = 24;
/** The look-around's pitch range, read both against the horizon and against the forward view's pitch. */
const LOOK_PITCH = 10;
const BASE_PITCH = -MathUtils.radToDeg(COCKPIT_PITCH);
const AXIS_ELEVATIONS = [
  -BASE_PITCH - LOOK_PITCH,
  -LOOK_PITCH,
  -BASE_PITCH,
  0,
  LOOK_PITCH - BASE_PITCH,
  LOOK_PITCH,
];
const WINDOWS: readonly (readonly [number, number])[] = [
  [1920, 1080],
  [1350, 600],
  [1920, 360],
  [844, 390],
  [390, 844],
];

/**
 * A part's front faces in three space as flat vertex triples, under a box tree split at the median
 * centroid down to `LEAF` triangles: the ray tests walk plain vectors, not `Raycaster`, which rebuilds
 * the ray in each mesh's frame for every ray, and the baked interior's faces are cut too finely for a
 * flat list of boxes.
 */
const LEAF = 8;
type Node = {
  readonly box: Box3;
  readonly from: number;
  readonly to: number;
  readonly kids: readonly Node[];
};
type Part = { readonly triangles: readonly Vector3[]; readonly root: Node };

const partOf = (flat: readonly Vector3[]): Part => {
  const triangles: Vector3[] = [];
  const build = (list: (readonly Vector3[])[]): Node => {
    const from = triangles.length;
    const box = new Box3().setFromPoints(list.flat());
    if (list.length <= LEAF) {
      for (const t of list) triangles.push(...t);
      return { box, from, to: triangles.length, kids: [] };
    }
    const centre = (t: readonly Vector3[]): Vector3 =>
      (t[0] as Vector3)
        .clone()
        .add(t[1] as Vector3)
        .add(t[2] as Vector3);
    const size = new Box3().setFromPoints(list.map(centre)).getSize(new Vector3());
    const axis = size.x >= size.y && size.x >= size.z ? 'x' : size.y >= size.z ? 'y' : 'z';
    const sorted = list
      .map((t) => ({ t, at: centre(t)[axis] }))
      .sort((a, b) => a.at - b.at)
      .map(({ t }) => t);
    const half = sorted.length >> 1;
    const kids = [build(sorted.slice(0, half)), build(sorted.slice(half))];
    return { box, from, to: triangles.length, kids };
  };
  const list = Array.from({ length: flat.length / 3 }, (_, i) => flat.slice(3 * i, 3 * i + 3));
  return { triangles, root: build(list) };
};

const meshPart = (mesh: Mesh): Part => {
  mesh.updateMatrixWorld(true);
  const position = mesh.geometry.getAttribute('position');
  const index = mesh.geometry.getIndex();
  const count = index?.count ?? position.count;
  const found: Vector3[] = [];
  for (let i = 0; i < count; i++) {
    found.push(
      new Vector3()
        .fromBufferAttribute(position, index ? index.getX(i) : i)
        .applyMatrix4(mesh.matrixWorld),
    );
  }
  // a mirroring transform flips the winding, which the renderer culls by in the mesh's own frame
  if (mesh.matrixWorld.determinant() < 0) {
    for (let i = 0; i < found.length; i += 3) {
      [found[i + 1], found[i + 2]] = [found[i + 2] as Vector3, found[i + 1] as Vector3];
    }
  }
  return partOf(found);
};

/** The same triangles wound the other way: the faces a ray meets from inside a part. */
const backOf = ({ triangles }: Part): Part =>
  partOf(triangles.map((_, i) => triangles[i - (i % 3) + ((3 - (i % 3)) % 3)] as Vector3));

const solidPart = (solids: readonly Solid[]): Part => {
  const found: Vector3[] = [];
  for (const { verts, faces } of solids) {
    for (const face of faces) {
      for (let i = 1; i < face.length - 1; i++) {
        for (const k of [0, i, i + 1]) {
          const [x, y, z] = verts[face[k] as number] as Vec3;
          found.push(new Vector3(x, z, -y)); // body frame to three space, which keeps the winding
        }
      }
    }
  }
  return partOf(found);
};

const ray = new Ray();
const hit = new Vector3();

/** Calls `leaf` with each leaf's triangle range the ray's boxes lead to, until it returns true. */
const walk = (node: Node, leaf: (from: number, to: number) => boolean): boolean => {
  if (!ray.intersectsBox(node.box)) return false;
  if (node.kids.length === 0) return leaf(node.from, node.to);
  return node.kids.some((kid) => walk(kid, leaf));
};

/** The distance to the nearest front face along the ray, or null. */
const nearest = (parts: readonly Part[], origin: Vector3, direction: Vector3): number | null => {
  ray.set(origin, direction);
  let best: number | null = null;
  for (const { triangles, root } of parts) {
    walk(root, (from, to) => {
      for (let i = from; i < to; i += 3) {
        if (
          ray.intersectTriangle(
            triangles[i] as Vector3,
            triangles[i + 1] as Vector3,
            triangles[i + 2] as Vector3,
            true,
            hit,
          ) === null
        )
          continue;
        const distance = origin.distanceTo(hit);
        if (best === null || distance < best) best = distance;
      }
      return false;
    });
  }
  return best;
};

/** Whether the ray meets any front face; stops at the first. */
const hits = (parts: readonly Part[], origin: Vector3, direction: Vector3): boolean => {
  ray.set(origin, direction);
  return parts.some(({ triangles, root }) =>
    walk(root, (from, to) => {
      for (let i = from; i < to; i += 3) {
        if (
          ray.intersectTriangle(
            triangles[i] as Vector3,
            triangles[i + 1] as Vector3,
            triangles[i + 2] as Vector3,
            true,
            hit,
          ) !== null
        )
          return true;
      }
      return false;
    }),
  );
};

/** The body-frame direction at NDC (x, y) of a camera looking `yaw` to the left and `elevation` above the horizon, degrees. */
function direction(
  [x, y]: readonly [number, number],
  yaw: number,
  elevation: number,
  aspect: number,
): Vec3 {
  const tanV = Math.tan(MathUtils.degToRad(COCKPIT_FOV / 2));
  const forward = 1;
  const left = -x * tanV * aspect;
  const up = y * tanV;
  const e = MathUtils.degToRad(elevation);
  const a = MathUtils.degToRad(yaw);
  const pitchedX = forward * Math.cos(e) - up * Math.sin(e);
  const pitchedZ = forward * Math.sin(e) + up * Math.cos(e);
  return [
    pitchedX * Math.cos(a) - left * Math.sin(a),
    pitchedX * Math.sin(a) + left * Math.cos(a),
    pitchedZ,
  ];
}

const toThree = ([x, y, z]: Vec3): Vector3 => new Vector3(x, z, -y);

const grid = (steps: number): [number, number][] => {
  const found: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) found.push([-1 + (2 * i) / steps, -1 + (2 * j) / steps]);
  }
  return found;
};

const LOOK_GRID = grid(GRID_STEPS);
const FORWARD_GRID = grid(40);

const widest = Math.max(
  ...WINDOWS.map(([w, h]) => {
    const { cockpit } = computeViewports(w, h, { mode: 'drive' });
    return (cockpit?.width ?? 1) / (cockpit?.height ?? 1);
  }),
);

describe.each(trucks)('cab interior for looking around, $id', (spec) => {
  const { eye, frontX } = truckAnchors(spec);
  const cab = cabShellParams(spec);
  const half = cab.width / 2;
  const inner = half - DOOR_THICKNESS;
  const sill = FRAME_TOP + cab.cab.glassSill;
  const glassTop = sill + cab.cab.glassHeight;
  const glass = frontX - GLASS_SETBACK;
  const { sideRear: bPillarFront, sideSill } = cabGlass(spec);
  const panes = cabOpenings(spec).sides;
  const origin = toThree([eye.x, eye.y, eye.z]);

  /**
   * Whether a ray the interior lets through leaves where the cab is open: the side windows (a crew
   * cab's rear one too) over their lower edge, or anywhere ahead of the eye, which is the forward
   * view's to keep (the second test pins that it does not change). That includes its open roof
   * corners, which an upward glance to the side can still reach.
   */
  const throughGlass = ([dx, dy, dz]: Vec3): boolean => {
    const at = (t: number): Vec3 => [eye.x + t * dx, eye.y + t * dy, eye.z + t * dz];
    if (dx > 0) {
      const [, y, z] = at((frontX - eye.x) / dx);
      if (Math.abs(y) <= half && z >= FRAME_TOP && z <= CAB_HEIGHT) return true;
    }
    if (dy !== 0) {
      const [x, , z] = at(((dy > 0 ? inner : -inner) - eye.y) / dy);
      const pane = panes.find((p) => x >= p.x[0] && x <= Math.min(p.x[1], eye.x));
      if (pane !== undefined && z >= sillAt(pane.sill, x) && z <= glassTop) return true;
      if (x > eye.x && x <= glass && z >= sillAt(sideSill, x)) return true;
    }
    return false;
  };

  let shell: Part[] = [];
  beforeAll(async () => {
    const bytes = readFileSync(join(import.meta.dirname, `assets/${spec.id}-interior.glb`));
    const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    shell = Object.values(interiorShellFrom(await parseMeshes(data))).map(meshPart);
  });

  it(`hits an interior part on every ray within ${LOOK_YAW} degrees of yaw and ${LOOK_PITCH} of pitch, except through the open window and the front`, () => {
    let checked = 0;
    let glass = 0;
    for (let yaw = -LOOK_YAW; yaw <= LOOK_YAW; yaw += YAW_STEP) {
      for (const elevation of AXIS_ELEVATIONS) {
        for (const ndc of LOOK_GRID) {
          const d = direction(ndc, yaw, elevation, widest);
          checked++;
          if (hits(shell, origin, toThree(d))) continue;
          glass++;
          expect(
            throughGlass(d),
            `yaw ${yaw}, axis ${elevation}, ndc ${ndc.join(', ')}: open to the outside`,
          ).toBe(true);
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
    // the side window is open to the look-around, so some rays do leave
    expect(glass).toBeGreaterThan(0);
  });

  it('never shows the inside of a part: the nearest face along every ray faces the eye', () => {
    const inside = shell.map(backOf);
    let checked = 0;
    for (let yaw = -LOOK_YAW; yaw <= LOOK_YAW; yaw += YAW_STEP) {
      for (const elevation of AXIS_ELEVATIONS) {
        for (const ndc of LOOK_GRID) {
          const d = toThree(direction(ndc, yaw, elevation, widest));
          const behind = nearest(inside, origin, d);
          checked++;
          if (behind === null) continue;
          const front = nearest(shell, origin, d);
          expect(
            front !== null && front <= behind + 1e-4,
            `yaw ${yaw}, axis ${elevation}, ndc ${ndc.join(', ')}: a face left out shows the inside of a part`,
          ).toBe(true);
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('opens the side window back to the rear edge of the shell glass and no further', () => {
    // between the eye and the glass top, well over the door top
    const z = (eye.z + glassTop) / 2;
    const open = (x: number): boolean =>
      !hits(shell, origin, toThree([x - eye.x, inner - eye.y, z - eye.z]));
    expect(bPillarFront).toBeLessThan(eye.x);
    expect(open(bPillarFront + 0.03)).toBe(true);
    expect(open(bPillarFront - 0.03)).toBe(false);
  });

  it('leaves the forward view unchanged: no ray of it meets an added part first', () => {
    const params = interiorShellParams(spec);
    const added = lookAroundSolids(spec);
    const names = Object.keys(added) as InteriorMeshName[];
    const base = names.map((n) =>
      solidPart(params.meshes[n].slice(0, params.meshes[n].length - added[n].length)),
    );
    const all = names.map((n) => solidPart(params.meshes[n]));
    for (const [w, h] of WINDOWS) {
      const { cockpit } = computeViewports(w, h, { mode: 'drive' });
      const aspect = (cockpit?.width ?? 1) / (cockpit?.height ?? 1);
      for (const ndc of FORWARD_GRID) {
        const d = toThree(direction(ndc, 0, -BASE_PITCH, aspect));
        expect(nearest(all, origin, d), `${w}x${h} ndc ${ndc.join(', ')}`).toBe(
          nearest(base, origin, d),
        );
      }
    }
  });
});

describe('meshPart', () => {
  it.each([1, -1])('culls like Raycaster under a scale of %i on x', (sx) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3), // faces +z
    );
    const mesh = new Mesh(geometry, new MeshBasicMaterial());
    mesh.scale.x = sx;
    mesh.updateMatrixWorld(true);
    const part = meshPart(mesh);
    for (const side of [1, -1]) {
      const origin = new Vector3(0.25 * sx, 0.25, side);
      const toward = new Vector3(0, 0, -side);
      const expected = new Raycaster(origin, toward).intersectObject(mesh).length > 0;
      expect(hits([part], origin, toward), `from z=${side}`).toBe(expected);
    }
  });
});
