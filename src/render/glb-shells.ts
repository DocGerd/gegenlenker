import {
  BufferGeometry,
  type Group,
  Float32BufferAttribute,
  type Material,
  Matrix3,
  type Matrix4,
  Mesh,
  type Object3D,
  Uint32BufferAttribute,
  Vector3,
} from 'three';
import type { TrailerId, TruckId } from '../contracts/vehicle';
import hueffermannUrl from './assets/hueffermann-hpa-24-81-l-trailer.glb?url';
import kroneUrl from './assets/krone-azw-18-trailer.glb?url';
import avsUrl from './assets/avs-dw-50-de-15-trailer.glb?url';
import kaeserUrl from './assets/kaeser-m42-thw-trailer.glb?url';
import couplingUrl from './assets/coupling.glb?url';
import arocsBodyUrl from './assets/arocs-1835-ak-body.glb?url';
import arocsCabUrl from './assets/arocs-1835-ak-cab.glb?url';
import manBodyUrl from './assets/man-le-18-280-body.glb?url';
import manCabUrl from './assets/man-le-18-280-cab.glb?url';
import gkwBodyUrl from './assets/man-tgm-18-290-gkw-body.glb?url';
import gkwCabUrl from './assets/man-tgm-18-290-gkw-cab.glb?url';
import mzgwBodyUrl from './assets/man-tgm-18-290-mzgw-body.glb?url';
import mzgwCabUrl from './assets/man-tgm-18-290-mzgw-cab.glb?url';
import { DARK_SLOT, SLOT_ATTRIBUTE } from './lamp-lens';
import { AIDS_LAYER } from './seams';
import { releaseGlassRole } from './vehicle-pbr';

/*
 * Blender shells (tools/blender, issues #68 and #133): one vertex-coloured mesh per rigid group, a
 * `<group>-glass` mesh with its windows where the shell has any (they cast no sun shadow, #159), and
 * a `<group>-lens` mesh with its lamp lenses where the shell carries any (lamp-layout.ts), shown in
 * the perspective views only. The top-down view keeps the procedural token meshes, moved
 * onto AIDS_LAYER while a shell is in place. Colours are linear in the glb, like `tint()`.
 */

export type ShellKind = 'cab' | 'body';

/** `<truck id>-<kind>`: the keys of the asset list in tools/blender/glb-build.ts. */
export const CAB_SHELL_URLS = {
  'arocs-1835-ak-cab': arocsCabUrl,
  'man-le-18-280-cab': manCabUrl,
  'man-tgm-18-290-gkw-cab': gkwCabUrl,
  'man-tgm-18-290-mzgw-cab': mzgwCabUrl,
} as const satisfies Record<`${TruckId}-cab`, string>;
export const BODY_SHELL_URLS = {
  'arocs-1835-ak-body': arocsBodyUrl,
  'man-le-18-280-body': manBodyUrl,
  'man-tgm-18-290-gkw-body': gkwBodyUrl,
  'man-tgm-18-290-mzgw-body': mzgwBodyUrl,
} as const satisfies Record<`${TruckId}-body`, string>;

export const TRAILER_SHELL_URLS = {
  'hueffermann-hpa-24-81-l-trailer': hueffermannUrl,
  'krone-azw-18-trailer': kroneUrl,
  'avs-dw-50-de-15-trailer': avsUrl,
  'kaeser-m42-thw-trailer': kaeserUrl,
} as const satisfies Record<`${TrailerId}-trailer`, string>;

/** The bolt coupling every truck shares (`coupling-dims.ts`). */
export const COUPLING_URLS = { coupling: couplingUrl } as const;

/** Mesh prototypes carrying the glTF node transforms; visuals share their geometry. */
export type Shell = {
  readonly mesh: Mesh;
  readonly glass: Mesh | null;
  readonly lens: Mesh | null;
};

/** A trailer asset holds three rigid groups: the body, the dolly, and the drawbar that pitches on its hinge. */
export type TrailerShell = {
  readonly trailer: Shell;
  readonly dolly: Shell;
  readonly drawbar: Shell;
};

/** A rigid trailer's asset holds the body, its drawbar included, and the jockey wheel's tube that swings on it with the leg that telescopes out of it. */
export type RigidTrailerShell = {
  readonly trailer: Shell;
  readonly jockey: Shell;
  readonly jockeyLeg: Shell;
};

export type AnyTrailerShell = TrailerShell | RigidTrailerShell;

export const isTurntableShell = (shell: AnyTrailerShell): shell is TrailerShell => 'dolly' in shell;

/** A vertex attribute a glb must carry on every mesh. */
export type GlbAttribute = 'color' | 'uv';

export type GlbOptions = {
  /** Attributes every mesh must have; the default is the shells' `color`. */
  readonly require?: readonly GlbAttribute[];
};

/** Decodes a glb into its meshes, each checked for the `require`d attributes. */
export async function parseMeshes(
  data: ArrayBuffer,
  require: readonly GlbAttribute[] = ['color'],
): Promise<Mesh[]> {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(data, '');
  gltf.scene.updateMatrixWorld(true);
  const meshes: Mesh[] = [];
  gltf.scene.traverse((o) => {
    if (o instanceof Mesh) meshes.push(o as Mesh);
  });
  for (const mesh of meshes) {
    for (const attribute of require) {
      if (!mesh.geometry.hasAttribute(attribute))
        throw new Error(`glb mesh "${mesh.name}" has no ${attribute}`);
    }
  }
  return meshes;
}

async function fetchData(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.arrayBuffer();
}

/** Fetches and decodes a glb into its meshes, each checked for the `require`d attributes. */
export async function loadGlb(url: string, { require }: GlbOptions = {}): Promise<Mesh[]> {
  return parseMeshes(await fetchData(url), require);
}

const lensName = (group: string): string => `${group}-lens`;
const glassName = (group: string): string => `${group}-glass`;

/** The meshes of `groups`, each with its glass and lens meshes when there are any; anything else is refused. */
function groupMeshes(meshes: readonly Mesh[], groups: readonly string[]): Map<string, Shell> {
  const known = groups.flatMap((g) => [g, glassName(g), lensName(g)]);
  const names = meshes.map((m) => m.name).sort();
  const unique = new Set(names).size === names.length;
  if (
    !unique ||
    !names.every((n) => known.includes(n)) ||
    !groups.every((g) => names.includes(g))
  ) {
    throw new Error(
      `shell has meshes [${names.join(', ')}], expected [${[...groups].sort().join(', ')}] and their glass and lenses`,
    );
  }
  const byName = (name: string): Mesh | null => meshes.find((m) => m.name === name) ?? null;
  const glasses = groups.map(glassName);
  for (const mesh of meshes) if (!glasses.includes(mesh.name)) releaseGlassRole(mesh);
  return new Map(
    groups.map(
      (g) =>
        [
          g,
          { mesh: byName(g) as Mesh, glass: byName(glassName(g)), lens: byName(lensName(g)) },
        ] as const,
    ),
  );
}

/** Decodes one shell; `kind` is the node name the Blender script gives it, so a swapped URL fails. */
export async function parseShell(data: ArrayBuffer, kind: ShellKind): Promise<Shell> {
  return shellFrom(await parseMeshes(data), kind);
}

/** The shell of `kind` among already decoded meshes. */
export function shellFrom(meshes: readonly Mesh[], kind: ShellKind): Shell {
  const shell = groupMeshes(meshes, [kind]).get(kind);
  if (shell === undefined) throw new Error(`shell lacks "${kind}"`);
  return shell;
}

/** Decodes a trailer asset: the meshes `trailer`, `dolly` and `drawbar`, and their lenses. */
export async function parseTrailerShell(data: ArrayBuffer): Promise<TrailerShell> {
  return trailerShellFrom(await parseMeshes(data));
}

/** The trailer, dolly and drawbar shells among already decoded meshes. */
export function trailerShellFrom(meshes: readonly Mesh[]): TrailerShell {
  const groups = groupMeshes(meshes, ['trailer', 'dolly', 'drawbar']);
  const find = (name: string): Shell => {
    const shell = groups.get(name);
    if (shell === undefined) throw new Error(`trailer shell lacks "${name}"`);
    return shell;
  };
  return { trailer: find('trailer'), dolly: find('dolly'), drawbar: find('drawbar') };
}

/** The rigid trailer's body, jockey tube and jockey leg among already decoded meshes. */
export function rigidTrailerShellFrom(meshes: readonly Mesh[]): RigidTrailerShell {
  const groups = groupMeshes(meshes, ['trailer', 'jockey', 'jockey-leg']);
  const trailer = groups.get('trailer');
  const jockey = groups.get('jockey');
  const jockeyLeg = groups.get('jockey-leg');
  if (trailer === undefined || jockey === undefined || jockeyLeg === undefined)
    throw new Error('rigid trailer shell lacks "trailer", "jockey" or "jockey-leg"');
  return { trailer, jockey, jockeyLeg };
}

/** Decodes a trailer asset of either kind. */
export async function parseAnyTrailerShell(data: ArrayBuffer): Promise<AnyTrailerShell> {
  return anyTrailerShellFrom(await parseMeshes(data));
}

/** A turntable trailer's shell where the asset has a dolly, else a rigid trailer's. */
export function anyTrailerShellFrom(meshes: readonly Mesh[]): AnyTrailerShell {
  return meshes.some((m) => m.name === 'dolly')
    ? trailerShellFrom(meshes)
    : rigidTrailerShellFrom(meshes);
}

/** The coupling's rigid groups: the static mount, the head (housing) that swivels, and in it the bolt that lifts and the lever that swings. */
export type CouplingShell = {
  readonly mount: Shell;
  readonly housing: Shell;
  readonly bolt: Shell;
  readonly lever: Shell;
};

/** The mount, housing, bolt and lever shells among already decoded meshes. */
export function couplingShellFrom(meshes: readonly Mesh[]): CouplingShell {
  const groups = groupMeshes(meshes, ['mount', 'housing', 'bolt', 'lever']);
  const find = (name: string): Shell => {
    const shell = groups.get(name);
    if (shell === undefined) throw new Error(`coupling shell lacks "${name}"`);
    return shell;
  };
  return {
    mount: find('mount'),
    housing: find('housing'),
    bolt: find('bolt'),
    lever: find('lever'),
  };
}

async function fetchShell(url: string, key: string): Promise<Shell> {
  return shellFrom(await loadGlb(url), key.endsWith('-cab') ? 'cab' : 'body');
}

export interface Shells<S = Shell> {
  /**
   * Calls `apply` once the shell has loaded, never when it fails or `key` has none (that warns);
   * the returned function cancels. Always asynchronous, so a visual is built before it is called.
   */
  onLoaded(key: string, apply: (shell: S) => void): () => void;
  /** A visual reports that the shell of `key` now sits on it, or no longer does. */
  attached(key: string, on: boolean): void;
  /** Starts the loads on the first call with `true`, and retries the ones that failed. */
  setEnabled(on: boolean): void;
}

export type TruckShells = {
  readonly cab: Shells;
  readonly body: Shells;
  readonly coupling?: Shells<CouplingShell>;
};

type StartOptions<S> = {
  load?: (url: string, key: string) => Promise<S>;
  onAttached?: (key: string, attached: boolean) => void;
  enabled?: boolean;
};

/**
 * Loads every shell once enabled; a failure to load or to apply warns and leaves the procedural
 * mesh, and the next enable retries the load. `onAttached` reports a shell when its first visual
 * takes it and again when the last visual lets go, for tests and diagnostics.
 */
export function startShells(
  urls: Readonly<Record<string, string>>,
  options?: StartOptions<Shell>,
): Shells;
export function startShells<S>(
  urls: Readonly<Record<string, string>>,
  options: StartOptions<S> & { readonly load: (url: string, key: string) => Promise<S> },
): Shells<S>;
export function startShells<S>(
  urls: Readonly<Record<string, string>>,
  {
    load = fetchShell as unknown as (url: string, key: string) => Promise<S>,
    onAttached = () => undefined,
    enabled = true,
  }: StartOptions<S> = {},
): Shells<S> {
  type Waiter = { readonly key: string; readonly apply: (shell: S) => void };
  const loaded = new Map<string, S>();
  const loading = new Set<string>();
  const waiting = new Set<Waiter>();
  const users = new Map<string, number>();
  let on = enabled;

  const deliver = (key: string, shell: S): void => {
    for (const waiter of [...waiting].filter((w) => w.key === key)) {
      waiting.delete(waiter);
      try {
        waiter.apply(shell);
      } catch (error) {
        console.warn(`Shell ${key} could not be applied; keeping the procedural mesh`, error);
      }
    }
  };
  const request = (key: string, url: string): void => {
    if (!on || loading.has(key) || loaded.has(key)) return;
    loading.add(key);
    Promise.resolve()
      .then(() => load(url, key))
      .then(
        (shell) => {
          loaded.set(key, shell);
          deliver(key, shell);
        },
        (error: unknown) => {
          console.warn(`Shell ${key} failed to load; keeping the procedural mesh`, error);
        },
      )
      .finally(() => loading.delete(key));
  };
  const requestAll = (): void => {
    for (const [key, url] of Object.entries(urls)) request(key, url);
  };
  requestAll();

  return {
    setEnabled(next) {
      if (!next) return;
      on = true;
      requestAll();
    },
    attached(key, isOn) {
      const before = users.get(key) ?? 0;
      const after = Math.max(0, before + (isOn ? 1 : -1));
      users.set(key, after);
      if (isOn ? before === 0 : before === 1) onAttached(key, isOn);
    },
    onLoaded(key, apply) {
      const url = Object.hasOwn(urls, key) ? urls[key] : undefined;
      if (url === undefined) {
        console.warn(`Shell ${key} has no URL; keeping the procedural mesh`);
        return () => undefined;
      }
      const waiter: Waiter = { key, apply };
      waiting.add(waiter);
      const shell = loaded.get(key);
      if (shell === undefined) request(key, url);
      else {
        void Promise.resolve().then(() => {
          if (waiting.has(waiter)) deliver(key, shell);
        });
      }
      return () => {
        waiting.delete(waiter);
      };
    },
  };
}

/** `startShells` over glbs: each is fetched with `loadGlb` and turned into `S` by `parse`. */
export function startGlbAsset<S>(
  urls: Readonly<Record<string, string>>,
  parse: (meshes: Mesh[], key: string) => S,
  { require, ...options }: Omit<StartOptions<S>, 'load'> & GlbOptions = {},
): Shells<S> {
  return startShells(urls, {
    ...options,
    load: async (url, key) =>
      parse(await loadGlb(url, require === undefined ? {} : { require }), key),
  });
}

const homes = new WeakMap<Object3D, Map<Object3D, number>>();

/** Each child's first index, remembered per group so a swap that starts later still restores the original order. */
function homeOrder(group: Group): Map<Object3D, number> {
  let order = homes.get(group);
  if (order === undefined) {
    order = new Map();
    homes.set(group, order);
  }
  for (const child of group.children) if (!order.has(child)) order.set(child, order.size);
  return order;
}

export type BakePart = {
  readonly geometry: BufferGeometry;
  /** Places the part; the glTF node's matrix undoes the optimiser's quantisation. */
  readonly matrix?: Matrix4;
};

/**
 * One indexed geometry of several parts, each placed by its matrix: float position, normal, rgb colour
 * and `lampSlot`, whatever the part stores (quantised, RGBA, no slot: dark). A part without normal or
 * colour is refused.
 */
export function bakeGeometry(parts: readonly BakePart[]): BufferGeometry {
  const count = parts.reduce(
    (sum, { geometry }) => sum + geometry.getAttribute('position').count,
    0,
  );
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  const slot = new Float32Array(count).fill(DARK_SLOT);
  const index: number[] = [];
  const point = new Vector3();
  let first = 0;
  for (const { geometry, matrix } of parts) {
    if (!geometry.hasAttribute('normal') || !geometry.hasAttribute('color')) {
      throw new Error('a part to bake lacks normal or color');
    }
    const [p, n, c] = [
      geometry.getAttribute('position'),
      geometry.getAttribute('normal'),
      geometry.getAttribute('color'),
    ];
    const s = geometry.hasAttribute(SLOT_ATTRIBUTE) ? geometry.getAttribute(SLOT_ATTRIBUTE) : null;
    const normalMatrix = matrix === undefined ? null : new Matrix3().getNormalMatrix(matrix);
    for (let i = 0; i < p.count; i++) {
      const at = (first + i) * 3;
      point.fromBufferAttribute(p, i);
      if (matrix !== undefined) point.applyMatrix4(matrix);
      point.toArray(position, at);
      point.fromBufferAttribute(n, i);
      if (normalMatrix !== null) point.applyNormalMatrix(normalMatrix);
      point.normalize().toArray(normal, at);
      point.fromBufferAttribute(c, i).toArray(color, at);
      if (s !== null) slot[first + i] = s.getX(i);
    }
    // a mirroring matrix turns the triangles inside out, which three undoes per object, not per vertex
    const flip = matrix !== undefined && matrix.determinant() < 0;
    const length = geometry.index?.count ?? p.count;
    for (let i = 0; i < length; i += 3) {
      const corner = (k: number): number => first + (geometry.index?.getX(i + k) ?? i + k);
      index.push(corner(0), corner(flip ? 2 : 1), corner(flip ? 1 : 2));
    }
    first += p.count;
  }
  return new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute(position, 3))
    .setAttribute('normal', new Float32BufferAttribute(normal, 3))
    .setAttribute('color', new Float32BufferAttribute(color, 3))
    .setAttribute(SLOT_ATTRIBUTE, new Float32BufferAttribute(slot, 1))
    .setIndex(new Uint32BufferAttribute(index, 1));
}

export type ShellSwap = {
  /** Procedural meshes that stay for the top-down view only while the shell shows. */
  readonly toAids: readonly Mesh[];
  /** Procedural meshes taken out of the group while the shell shows. */
  readonly remove: readonly Object3D[];
  /** Procedural stand-ins that join the shell while it shows. */
  readonly add?: readonly Mesh[];
  /**
   * Detail, in the group's frame, that the shell's mesh carries while it shows: one draw instead of two.
   * `remove` lists the detail mesh it replaces.
   */
  readonly detail?: BufferGeometry;
  readonly layer: number;
};

export type ShellOptions = {
  /** The visual's own detail material, shared with its procedural detail; the caller disposes it. */
  readonly material: Material;
  readonly enabled?: boolean;
  /** Called with the new state each time the shell attaches to or detaches from the group. */
  readonly onChange?: (attached: boolean) => void;
};

/**
 * Swaps procedural meshes for a shell in one step and back again, restoring layers and child order.
 * Everything that can throw runs under one guard that leaves the group as it was.
 */
export function applyShell(
  group: Group,
  shell: Shell,
  swap: ShellSwap,
  { material, enabled = true, onChange = () => undefined }: ShellOptions,
): { dispose(): void; setEnabled(on: boolean): void } {
  const masks = swap.toAids.map((m) => m.layers.mask);
  const order = homeOrder(group);
  const rank = (o: Object3D): number => order.get(o) ?? Number.MAX_SAFE_INTEGER;
  const baked: BufferGeometry[] = [];
  let added: Mesh[] = [];
  let on = false;
  const setEnabled = (next: boolean): void => {
    if (next === on) return;
    on = next;
    if (next) {
      swap.toAids.forEach((m) => m.layers.set(AIDS_LAYER));
      group.remove(...swap.remove);
      group.add(...added);
    } else {
      swap.toAids.forEach((m, i) => (m.layers.mask = masks[i] ?? m.layers.mask));
      group.remove(...added);
      // add() with no argument logs a three.js error
      if (swap.remove.length > 0) group.add(...swap.remove);
      group.children.sort((a, b) => rank(a) - rank(b));
    }
    onChange(next);
  };
  try {
    const place = (geometry: BufferGeometry, casts: boolean): Mesh => {
      const mesh = new Mesh(geometry, material);
      mesh.layers.set(swap.layer);
      mesh.castShadow = casts;
      mesh.receiveShadow = true;
      return mesh;
    };
    const bake = (...parts: BakePart[]): BufferGeometry => {
      const geometry = bakeGeometry(parts);
      baked.push(geometry);
      return geometry;
    };
    const asNode = (prototype: Mesh): BakePart => ({
      geometry: prototype.geometry,
      matrix: prototype.matrixWorld,
    });
    // a prototype keeps its shared geometry under its node transform
    const placeNode = (prototype: Mesh, casts: boolean): Mesh => {
      const mesh = place(prototype.geometry, casts);
      prototype.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale);
      return mesh;
    };
    // lenses and glass take the sun's shadow but never cast one: lenses are thin and lit by the lamps,
    // and a window must not shade the interior behind it
    const [glass, lens] = [shell.glass, shell.lens];
    const clear =
      glass !== null && lens !== null
        ? [place(bake(asNode(glass), asNode(lens)), false)]
        : [glass, lens].flatMap((m) => (m === null ? [] : [placeNode(m, false)]));
    const skin =
      swap.detail === undefined
        ? placeNode(shell.mesh, true)
        : place(bake(asNode(shell.mesh), { geometry: swap.detail }), true);
    added = [skin, ...clear, ...(swap.add ?? [])];
    setEnabled(enabled);
  } catch (error) {
    setEnabled(false);
    baked.forEach((g) => g.dispose());
    throw error;
  }
  return {
    dispose: () => {
      setEnabled(false);
      baked.forEach((g) => g.dispose());
    },
    setEnabled,
  };
}
