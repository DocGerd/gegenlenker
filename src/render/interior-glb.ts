import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Uint32BufferAttribute,
  Vector3,
} from 'three';
import type { ScenePalette } from '../contracts/render';
import type { TruckId, TruckSpec } from '../contracts/vehicle';
import { truckAnchors } from '../vehicles/anchors';
import { createCockpitInterior, type FlatInterior } from './cockpit-interior';
import arocsUrl from './assets/arocs-1835-ak-interior.glb?url';
import manUrl from './assets/man-le-18-280-interior.glb?url';
import gkwUrl from './assets/man-tgm-18-290-gkw-interior.glb?url';
import mzgwUrl from './assets/man-tgm-18-290-mzgw-interior.glb?url';
import { SLOT_ATTRIBUTE } from './lamp-lens';
import { type InteriorSurface, SURFACES, surfaceIndex } from './interior/interior-style';
import { anchorsOf } from './interior/kernel';
import { type InteriorMeshName, wheelPivot } from './interior-dims';
import {
  glowFor,
  type InteriorCheck,
  InteriorLambertMaterial,
  InteriorNodeMaterial,
  type InteriorVerdict,
  OCCLUSION_ATTRIBUTE,
  SURFACE_ATTRIBUTE,
  takesOcclusion,
} from './interior-material';
import type { Look } from './look';
import { INTERIOR_LAYER, type CockpitInterior } from './seams';
import { type BakePart, bakeGeometry, type Shells } from './glb-shells';
import { setGraded } from './grade';
import type { VehicleEnvironment } from './vehicle-pbr';

/*
 * The cab interior as a Blender asset (tools/blender/interior_shell.py, #159): the dashboard with its
 * binnacle, dials, vents and glovebox, the doors with their cards, the A-pillars at the windscreen's
 * corners, the header band with the roof lining and the stowed visor, the steering wheel, and for
 * looking around the cab behind the eye with its seats, all in the truck's frame. They are depth
 * tested, so each hides what lies behind it. Where the preset lights the perspective views they wear
 * the lit material and take the sun's shadow; Balanced's Lambert material takes the legacy lights.
 * Until the asset is in place, and wherever the preset does not draw it, the flat overlay shows.
 */

/** `<truck id>-interior`: the keys of the asset list in tools/blender/glb-build.ts. */
export const INTERIOR_URLS = {
  'arocs-1835-ak-interior': arocsUrl,
  'man-le-18-280-interior': manUrl,
  'man-tgm-18-290-gkw-interior': gkwUrl,
  'man-tgm-18-290-mzgw-interior': mzgwUrl,
} as const satisfies Record<`${TruckId}-interior`, string>;

/** Mesh prototypes carrying the glTF node transforms; visuals share their geometry. */
export type InteriorShell = Readonly<Record<InteriorMeshName, Mesh>>;

const NAMES: readonly InteriorMeshName[] = ['interior', 'wheel', 'header', 'pillars'];

/** The interior's meshes among decoded ones; any other set is refused. */
export function interiorShellFrom(meshes: readonly Mesh[]): InteriorShell {
  const names = meshes.map((m) => m.name).sort();
  if (names.join() !== [...NAMES].sort().join()) {
    throw new Error(
      `interior has meshes [${names.join(', ')}], expected [${[...NAMES].sort().join(', ')}]`,
    );
  }
  const byName = (name: InteriorMeshName): Mesh => meshes.find((m) => m.name === name) as Mesh;
  return {
    interior: byName('interior'),
    wheel: byName('wheel'),
    header: byName('header'),
    pillars: byName('pillars'),
  };
}

/** One source mesh's slice of the merged geometry: its vertices, and its triangles in the index. */
export type InteriorPartRange = {
  readonly name: InteriorMeshName | 'wheel-column';
  readonly vertexStart: number;
  readonly vertexCount: number;
  readonly indexStart: number;
  readonly indexCount: number;
};

/** What the steering wheel turns about, in the frame of the shell's node matrices (three space). */
export type WheelAxis = { readonly centre: Vector3; readonly axis: Vector3 };

/** The wheel's pivot from the body frame (x, y, z) into the glb's frame (x, z, -y). */
export function wheelAxis(truck: TruckSpec): WheelAxis {
  const { centre, axis } = wheelPivot(anchorsOf(truck));
  return {
    centre: new Vector3(centre[0], centre[2], -centre[1]),
    axis: new Vector3(axis[0], axis[2], -axis[1]),
  };
}

/**
 * Metres behind the wheel's centre (against its axis) from which a triangle of its mesh, by centroid, is
 * the column shroud or a stalk, which stand still while the rim, spokes and hub turn. It lies between the
 * hub's last triangle (0.087) and the shroud's first (0.091); the test against the source solids pins it.
 */
export const STILL_BEHIND = 0.089;

/** The merged geometry of a shell with each part's range, baked once per shell. */
type Merged = {
  readonly geometry: BufferGeometry;
  readonly ranges: readonly InteriorPartRange[];
  /** The part of the wheel that turns, in the same frame. */
  readonly wheel: BufferGeometry;
};

const merges = new WeakMap<InteriorShell, Merged>();
const rangesOf = new WeakMap<BufferGeometry, readonly InteriorPartRange[]>();

/** The triangles of `baked` that `keep` takes by centroid, with only the vertices they use. */
function subset(baked: BufferGeometry, keep: (centroid: Vector3) => boolean): BufferGeometry {
  const index = baked.getIndex();
  if (index === null) throw new Error('a baked interior part has an index');
  const names = [
    'position',
    'normal',
    'color',
    SLOT_ATTRIBUTE,
    SURFACE_ATTRIBUTE,
    OCCLUSION_ATTRIBUTE,
  ].filter((n) => baked.hasAttribute(n));
  const sizes = names.map((n) => baked.getAttribute(n).itemSize);
  const remap = new Map<number, number>();
  const picked: number[] = [];
  const corner = new Vector3();
  const centroid = new Vector3();
  const position = baked.getAttribute('position');
  for (let i = 0; i < index.count; i += 3) {
    centroid.set(0, 0, 0);
    for (let k = 0; k < 3; k++)
      centroid.add(corner.fromBufferAttribute(position, index.getX(i + k)));
    if (!keep(centroid.divideScalar(3))) continue;
    for (let k = 0; k < 3; k++) {
      const v = index.getX(i + k);
      if (!remap.has(v)) remap.set(v, remap.size);
      picked.push(remap.get(v) as number);
    }
  }
  const out = new BufferGeometry().setIndex(new Uint32BufferAttribute(picked, 1));
  names.forEach((name, n) => {
    const size = sizes[n] as number;
    const from = baked.getAttribute(name).array as Float32Array;
    const array = new Float32Array(remap.size * size);
    for (const [old, now] of remap)
      array.set(from.subarray(old * size, (old + 1) * size), now * size);
    out.setAttribute(name, new Float32BufferAttribute(array, size));
  });
  return out;
}

/** Each vertex's index into `SURFACES`: its own attribute, else decoded from its colour's alpha (plastic without one). */
function surfacesOf(geometry: BufferGeometry): Float32Array {
  if (geometry.hasAttribute(SURFACE_ATTRIBUTE)) {
    return Float32Array.from(geometry.getAttribute(SURFACE_ATTRIBUTE).array);
  }
  const colour = geometry.getAttribute('color');
  return Float32Array.from({ length: colour.count }, (_, i) =>
    colour.itemSize === 4 ? surfaceIndex(colour.getW(i)) : 0,
  );
}

/** The glb's per-corner ambient occlusion (`_AO`, which three lowercases); the wheel has none. */
const GLB_OCCLUSION = '_ao';

/** Each vertex's ambient occlusion: its own attribute, else the glb's, open without one and on glowing surfaces. */
function occlusionOf(geometry: BufferGeometry, surfaces: Float32Array): Float32Array {
  if (geometry.hasAttribute(OCCLUSION_ATTRIBUTE)) {
    return Float32Array.from(geometry.getAttribute(OCCLUSION_ATTRIBUTE).array);
  }
  const baked = geometry.hasAttribute(GLB_OCCLUSION) ? geometry.getAttribute(GLB_OCCLUSION) : null;
  return Float32Array.from(surfaces, (surface, i) =>
    baked !== null && takesOcclusion(SURFACES[surface] as InteriorSurface) ? baked.getX(i) : 1,
  );
}

/** `bakeGeometry` with the parts' surfaces and occlusion, which it does not carry, in its vertex order. */
function bakeWithFinish(parts: readonly BakePart[]): BufferGeometry {
  const baked = bakeGeometry(parts);
  const count = baked.getAttribute('position').count;
  const surfaces = new Float32Array(count);
  const occlusion = new Float32Array(count);
  let at = 0;
  for (const { geometry } of parts) {
    const own = surfacesOf(geometry);
    surfaces.set(own, at);
    occlusion.set(occlusionOf(geometry, own), at);
    at += own.length;
  }
  return baked
    .setAttribute(SURFACE_ATTRIBUTE, new Float32BufferAttribute(surfaces, 1))
    .setAttribute(OCCLUSION_ATTRIBUTE, new Float32BufferAttribute(occlusion, 1));
}

/**
 * The meshes as one geometry in the frame of the shell's node matrices; they share a material and never
 * move apart. The wheel's turning part is its own geometry, the rest of its mesh (column, stalks) joins them.
 */
function mergedGeometry(shell: InteriorShell, pivot: WheelAxis): Merged {
  const cached = merges.get(shell);
  if (cached !== undefined) return cached;
  const placed = (name: InteriorMeshName): BakePart => {
    const mesh = shell[name];
    mesh.updateWorldMatrix(true, false);
    return { geometry: mesh.geometry, matrix: mesh.matrixWorld };
  };
  const whole = bakeWithFinish([placed('wheel')]);
  const behind = (c: Vector3): number => -c.clone().sub(pivot.centre).dot(pivot.axis);
  const wheel = subset(whole, (c) => behind(c) <= STILL_BEHIND);
  const still = subset(whole, (c) => behind(c) > STILL_BEHIND);
  const parts = NAMES.map((name) => ({
    name,
    ...(name === 'wheel' ? { name: 'wheel-column' as const, geometry: still } : placed(name)),
  }));
  const geometry = bakeWithFinish(parts);
  const ranges: InteriorPartRange[] = [];
  let vertexStart = 0;
  let indexStart = 0;
  for (const { name, geometry: part } of parts) {
    const vertexCount = part.getAttribute('position').count;
    const indexCount = part.index?.count ?? vertexCount;
    ranges.push({ name, vertexStart, vertexCount, indexStart, indexCount });
    vertexStart += vertexCount;
    indexStart += indexCount;
  }
  const merged = { geometry, ranges, wheel };
  merges.set(shell, merged);
  rangesOf.set(geometry, ranges);
  return merged;
}

const views = new WeakMap<BufferGeometry, readonly BufferGeometry[]>();

/**
 * The merged mesh as one mesh per source part, for checks by part (not for drawing): same material, layers,
 * visibility and world matrix as `mesh` now, each with only its own vertices.
 */
export function interiorParts(mesh: Mesh): Mesh[] {
  const ranges = rangesOf.get(mesh.geometry);
  if (ranges === undefined) return [mesh];
  let geometries = views.get(mesh.geometry);
  if (geometries === undefined) {
    const { geometry } = mesh;
    const index = geometry.getIndex();
    if (index === null) throw new Error('a merged interior has an index');
    geometries = ranges.map((r) => {
      const slice = (name: string, size: number): Float32BufferAttribute =>
        new Float32BufferAttribute(
          (geometry.getAttribute(name).array as Float32Array).slice(
            r.vertexStart * size,
            (r.vertexStart + r.vertexCount) * size,
          ),
          size,
        );
      const own = new Uint32Array(r.indexCount);
      for (let i = 0; i < r.indexCount; i++) own[i] = index.getX(r.indexStart + i) - r.vertexStart;
      return new BufferGeometry()
        .setAttribute('position', slice('position', 3))
        .setAttribute('normal', slice('normal', 3))
        .setAttribute('color', slice('color', 3))
        .setAttribute(SURFACE_ATTRIBUTE, slice(SURFACE_ATTRIBUTE, 1))
        .setAttribute(OCCLUSION_ATTRIBUTE, slice(OCCLUSION_ATTRIBUTE, 1))
        .setIndex(new Uint32BufferAttribute(own, 1));
    });
    views.set(geometry, geometries);
  }
  return ranges.map((r, i) => {
    const part = new Mesh(geometries[i], mesh.material);
    part.name = r.name;
    part.layers.mask = mesh.layers.mask;
    part.visible = mesh.visible;
    part.castShadow = mesh.castShadow;
    part.receiveShadow = mesh.receiveShadow;
    part.matrixAutoUpdate = false;
    part.matrixWorldAutoUpdate = false;
    part.matrixWorld.copy(mesh.matrixWorld);
    return part;
  });
}

export type InteriorOptions = {
  /** Where the asset comes from; none keeps the flat overlay. */
  readonly shells?: Shells<InteriorShell>;
  /** The sky the PBR material reflects, with the palette it is made for. */
  readonly env?: VehicleEnvironment;
  readonly palette?: ScenePalette;
  /**
   * Whether the lit shader compiles with that map on the live renderer (Balanced's Lambert one without);
   * the plain material stays until it does, and for good where it fails. Without one, a ready map is trusted.
   */
  readonly check?: InteriorCheck;
};

export type GlbInterior = CockpitInterior & {
  readonly flat: FlatInterior;
  /** What is drawn when the asset shows: the wheel's turning part, and the rest merged into one mesh (`interiorParts` splits it). */
  readonly meshes: readonly Mesh[];
  /** Whether the asset, not the flat overlay, is what shows now. */
  readonly drawn: boolean;
  /** The material the parts wear now: PBR under perspective lighting, Lambert under the legacy rig, plain vertex colours until either builds or where it fails. */
  readonly material: Material;
  attach(shell: InteriorShell): void;
  detach(): void;
};

export function createGlbInterior(
  truck: TruckSpec,
  { shells, env, palette, check }: InteriorOptions = {},
): GlbInterior {
  const flat = createCockpitInterior(truck);
  const key = `${truck.id}-interior`;
  const { eye } = truckAnchors(truck);
  const object = new Group();
  object.name = 'cockpit-interior-glb';
  // Placed at the camera's eye with the truck's heading each frame: it stays put while the head turns.
  const standing = new Group();
  standing.name = 'interior-standing';
  // The meshes are authored in the body frame about the origin; the eye is the anchor.
  const frame = new Group();
  frame.position.set(-eye.x, -eye.z, eye.y);
  standing.add(frame);
  object.add(flat.object, standing);
  standing.visible = false;

  const plain = new MeshBasicMaterial({ vertexColors: true, fog: false });
  let lit: InteriorNodeMaterial | null = null;
  let lambert: InteriorLambertMaterial | null = null;
  let look: Look | null = null;
  const meshes: Mesh[] = [];
  const pivot = wheelAxis(truck);
  const turns = truck.steering.lockToLockTurns.value;
  let wheelMesh: Mesh | null = null;
  const turn = new Quaternion();
  const shift = new Vector3();
  let attached = false;
  let wanted = false;
  let drawn = false;

  let useLit = false;
  let useLambert = false;
  let grained = false;
  const current = (): Material => (useLit ? litMaterial() : useLambert ? lambertMaterial() : plain);
  // the grain is in the program, not a uniform, so a preset without it pays for no noise
  const litMaterial = (): InteriorNodeMaterial => {
    if (lit?.grained !== grained) {
      lit?.dispose();
      lit = new InteriorNodeMaterial(grained);
    }
    return lit;
  };
  const lambertMaterial = (): InteriorLambertMaterial => {
    if (lambert?.grained !== grained) {
      lambert?.dispose();
      lambert = new InteriorLambertMaterial(grained);
    }
    return lambert;
  };

  /**
   * Lit and sun-shadowed under perspective lighting once the sky map is ready and its program has
   * built the lit shader; plain until then and wherever that fails, which leaves the grade and the sun
   * to the rest. A map of a program not checked yet leaves a lit interior lit, without a map, until
   * the check settles. Where the preset does not light the perspective views, the Lambert material
   * takes the legacy lights once its own program has built, and the plain one stays until then and
   * where it fails.
   */
  const dress = (): void => {
    if (look === null) return;
    plain.color.setRGB(...look.interior.unlit);
    const on = look.flags.perspectiveLighting;
    const map = on && palette !== undefined ? (env?.texture(palette, look.mode) ?? null) : null;
    const wasGrained = grained;
    grained = look.flags.interiorGrain;
    const verdict: InteriorVerdict =
      map === null
        ? env === undefined
          ? 'ok'
          : 'pending'
        : (check?.verdict(map, grained) ?? 'ok');
    const lightable = on && (env === undefined || map !== null);
    useLit =
      lightable &&
      (verdict === 'ok' || (verdict === 'pending' && useLit && grained === wasGrained));
    useLambert = !on && look.flags.interiorGlb && (check?.verdict(null, grained) ?? 'ok') === 'ok';
    if (useLit) {
      const material = litMaterial();
      setGraded(material, look.grade.on);
      material.envMap = verdict === 'ok' ? map : null;
    }
    for (const mesh of meshes) {
      mesh.material = current();
      mesh.receiveShadow = useLit && look.flags.sunShadow;
    }
    for (const material of [lit, lambert]) {
      if (material !== null) material.glow.value = glowFor(look.mode);
    }
  };

  const place = (shell: InteriorShell): Mesh[] => {
    const { geometry, wheel } = mergedGeometry(shell, pivot);
    const made = [
      ['interior-merged', geometry],
      ['wheel', wheel],
    ] as const;
    return made.map(([name, shape]) => {
      const mesh = new Mesh(shape, current());
      mesh.name = name;
      mesh.layers.set(INTERIOR_LAYER);
      mesh.castShadow = false;
      meshes.push(mesh);
      if (name === 'wheel') wheelMesh = mesh;
      return mesh;
    });
  };

  const sync = (): void => {
    const next = wanted && attached;
    flat.object.visible = flat.object.visible && !next;
    standing.visible = next;
    if (next !== drawn) {
      drawn = next;
      shells?.attached(key, next);
    }
  };

  const apply = (): void => {
    if (look === null) return;
    flat.setLook(look);
    wanted = look.flags.cockpitInterior && look.flags.interiorGlb;
    dress();
    sync();
  };

  const clear = (): void => {
    frame.clear();
    meshes.length = 0;
    wheelMesh = null;
  };

  const attach = (shell: InteriorShell): void => {
    clear();
    frame.add(...place(shell));
    attached = true;
    apply();
  };
  const detach = (): void => {
    attached = false;
    clear();
    apply();
  };
  const cancel = shells?.onLoaded(key, attach);
  const stopEnv = env?.onChange(dress);
  const stopCheck = check?.onChange(dress);

  return {
    object,
    frame: 'eye',
    get looksAround() {
      return drawn;
    },
    flat,
    meshes,
    get drawn() {
      return drawn;
    },
    get material() {
      return current();
    },
    attach,
    detach,
    place(view) {
      if (flat.object.visible) flat.place(view);
      if (!drawn) return;
      const { camera, heading, steer } = view;
      if (wheelMesh !== null) {
        // positive steer is left: counter-clockwise for the driver, who looks down the axis against its direction
        turn.setFromAxisAngle(pivot.axis, Math.max(-1, Math.min(1, steer)) * turns * Math.PI);
        wheelMesh.quaternion.copy(turn);
        wheelMesh.position.copy(pivot.centre).sub(shift.copy(pivot.centre).applyQuaternion(turn));
      }
      standing.position.copy(camera.position);
      standing.rotation.set(0, heading, 0);
      standing.updateMatrixWorld(true);
    },
    setLook(next) {
      look = next;
      apply();
    },
    dispose() {
      cancel?.();
      stopEnv?.();
      stopCheck?.();
      if (drawn) shells?.attached(key, false);
      drawn = false;
      flat.dispose();
      plain.dispose();
      lit?.dispose();
      lambert?.dispose();
    },
  };
}
