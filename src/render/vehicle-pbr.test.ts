import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Color,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Object3D,
  type RenderTarget,
  Texture,
} from 'three';
import {
  AttributeNode,
  LightingContextNode,
  LightingModel,
  LightsNode,
  MeshLambertNodeMaterial,
  type Node,
  PhysicalLightingModel,
  VertexColorNode,
  type WebGPURenderer,
} from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LightingMode, ScenePalette } from '../contracts/render';
import { TRAILER_IDS, TRUCK_IDS, type TrailerId, type TruckId } from '../contracts/vehicle';
import { trailerById, truckById } from '../vehicles/registry';
import {
  couplingShellFrom,
  isTurntableShell,
  parseAnyTrailerShell,
  parseMeshes,
  parseShell,
  type ShellKind,
  startShells,
} from './glb-shells';
import { GRADE_SHADER_MARKER, setGradeDisabled } from './grade';
import { GLASS_SLOT, SLOT_ATTRIBUTE } from './lamp-lens';
import { KEYS } from './palette';
import { lookFor } from './look';
import { QUALITY_FLAGS } from './quality';
import { REALISM_HUES } from './realism-hues';
import { AIDS_LAYER, CAB_LAYER, PERSPECTIVE_LAYER } from './seams';
import {
  createVehicleEnvironment,
  METAL_HUE,
  replaceMaterial,
  ROLE_TOLERANCE,
  type VehicleEnvironment,
  type VehicleEnvironmentState,
  VEHICLE_SHADER_MARKER,
  VehicleLightingModel,
  VehicleNodeMaterial,
  vehicleShaderCompiles,
} from './vehicle-pbr';
import { proceduralTrailer, proceduralTruck } from './vehicle-visual';
import { GRIME_MARKER } from './vehicle-weathering';

const palette = Object.fromEntries(Object.keys(KEYS).map((k) => [k, 0x808080])) as ScenePalette;

afterEach(() => vi.restoreAllMocks());

function meshes(root: Object3D): Mesh[] {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof Mesh) out.push(o as Mesh);
  });
  return out;
}

const materialsOf = (root: Object3D): Map<Mesh, Material> =>
  new Map(meshes(root).map((m) => [m, m.material as Material]));

const standardOf = (root: Object3D): VehicleNodeMaterial[] =>
  meshes(root)
    .map((m) => m.material)
    .filter((m): m is VehicleNodeMaterial => m instanceof VehicleNodeMaterial);

const environment = (texture: VehicleEnvironment['texture']): VehicleEnvironment => ({
  attach: () => undefined,
  texture,
  onChange: () => () => undefined,
  reportApplied: () => undefined,
  setSky: () => undefined,
  dispose: () => undefined,
});
const fixed = (texture: Texture | null): VehicleEnvironment => environment(() => texture);

describe('vehicle material', () => {
  it('builds the roles and lights through the vehicle model', () => {
    const material = new VehicleNodeMaterial(new Texture());
    expect(material.vertexColors).toBe(false);
    for (const node of [material.colorNode, material.roughnessNode, material.metalnessNode]) {
      expect(node).not.toBeNull();
    }
    expect(material.setupLightingModel()).toBeInstanceOf(VehicleLightingModel);
    expect(material.type).toBe('VehicleNodeMaterial');
  });

  it('relies on lighting internals this three still has', () => {
    for (const method of ['start', 'indirectSpecular'] as const) {
      expect(Object.hasOwn(PhysicalLightingModel.prototype, method), method).toBe(true);
    }
    expect(Object.hasOwn(LightingModel.prototype, 'indirect')).toBe(true);
    const context = new LightingContextNode(new LightsNode()).getContext() as unknown as Record<
      string,
      unknown
    >;
    expect(context).toHaveProperty('iblIrradiance');
    expect(context['reflectedLight']).toHaveProperty('directSpecular');
    expect(context['reflectedLight']).toHaveProperty('indirectSpecular');
  });
});

describe('metal hue', () => {
  it('is matched by no other livery or detail hue', () => {
    const metal = new Color(METAL_HUE);
    for (const [name, hex] of Object.entries(REALISM_HUES)) {
      if (hex === METAL_HUE) continue;
      const c = new Color(hex);
      expect(Math.hypot(c.r - metal.r, c.g - metal.g, c.b - metal.b), name).toBeGreaterThanOrEqual(
        ROLE_TOLERANCE[1],
      );
    }
  });
});

describe('glass role', () => {
  const glassVertices = (mesh: Mesh): number => {
    if (!mesh.geometry.hasAttribute(SLOT_ATTRIBUTE)) return 0;
    const slots = mesh.geometry.getAttribute(SLOT_ATTRIBUTE);
    let n = 0;
    for (let i = 0; i < slots.count; i++) if (slots.getX(i) === GLASS_SLOT) n++;
    return n;
  };
  const bytesOf = (file: string): ArrayBuffer => {
    const bytes = readFileSync(join(import.meta.dirname, `assets/${file}.glb`));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  };
  /** Every mesh of a shell, however nested. */
  const meshesOf = (value: unknown): Mesh[] =>
    value instanceof Mesh
      ? [value as Mesh]
      : value !== null && typeof value === 'object'
        ? Object.values(value as Record<string, unknown>).flatMap(meshesOf)
        : [];
  /** Glass vertices among the meshes that wear the reflective material. */
  const reflectiveGlass = (root: Object3D): number =>
    meshes(root)
      .filter((m) => m.material instanceof VehicleNodeMaterial)
      .reduce((sum, m) => sum + glassVertices(m), 0);

  it('is selected by the glass slot, never by the vertex colour', () => {
    const graph = (root: Node | null): Node[] => {
      const found: Node[] = [];
      const walk = (node: Node): void => {
        found.push(node);
        for (const child of node.getChildren()) walk(child);
      };
      if (root !== null) walk(root);
      return found;
    };
    const material = new VehicleNodeMaterial(new Texture());
    const glass = graph(material.glass);
    expect(
      glass.some((n) => n instanceof AttributeNode && Object.values(n).includes(SLOT_ATTRIBUTE)),
    ).toBe(true);
    expect(glass.some((n) => n instanceof VertexColorNode)).toBe(false);
    const { colorNode, roughnessNode, metalnessNode, specularShare } = material;
    for (const role of [colorNode, roughnessNode, metalnessNode, specularShare]) {
      expect(graph(role)).toContain(material.glass);
    }
  });

  it('marks every glb window and no other glb mesh', async () => {
    const shells: unknown[] = [couplingShellFrom(await parseMeshes(bytesOf('coupling')))];
    for (const id of TRUCK_IDS) {
      shells.push(await parseShell(bytesOf(`${id}-cab`), 'cab'));
      shells.push(await parseShell(bytesOf(`${id}-body`), 'body'));
    }
    for (const id of TRAILER_IDS) shells.push(await parseAnyTrailerShell(bytesOf(`${id}-trailer`)));
    const all = shells.flatMap(meshesOf);
    const windows = all.filter((m) => m.name.endsWith('-glass'));
    expect(windows.length).toBeGreaterThan(0);
    for (const mesh of all) {
      const glass = mesh.name.endsWith('-glass') ? mesh.geometry.getAttribute('position').count : 0;
      expect(glassVertices(mesh), mesh.name).toBe(glass);
    }
  });

  it.each(TRUCK_IDS)(
    'reaches only the windows of the %s at high, detailed wheels included',
    async (id) => {
      expect(QUALITY_FLAGS.high.wheelDetail).toBe(true);
      const bare = proceduralTruck(truckById(id), palette, undefined, fixed(new Texture()));
      bare.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
      const cabFront = meshes(bare.object).filter((m) => m.layers.isEnabled(CAB_LAYER));
      expect(cabFront).toHaveLength(1);
      const front = cabFront.reduce((sum, m) => sum + glassVertices(m), 0);
      expect(front).toBeGreaterThan(0);
      // the cab front's windows are its only anthracite parts
      const anthracite = new Color(REALISM_HUES.anthracite);
      for (const { geometry } of cabFront) {
        const [colors, slots] = [
          geometry.getAttribute('color'),
          geometry.getAttribute(SLOT_ATTRIBUTE),
        ];
        let mismatched = 0;
        for (let i = 0; i < colors.count; i++) {
          const c = new Color(colors.getX(i), colors.getY(i), colors.getZ(i));
          const onWindow =
            Math.hypot(c.r - anthracite.r, c.g - anthracite.g, c.b - anthracite.b) < 1e-3;
          if (onWindow !== (slots.getX(i) === GLASS_SLOT)) mismatched++;
        }
        expect(mismatched).toBe(0);
      }
      expect(reflectiveGlass(bare.object)).toBe(front);
      bare.dispose();

      const { visual } = await truckWithShells(id, fixed(new Texture()), 'high');
      const windows = (await shell(id, 'cab')).glass;
      expect(windows).not.toBeNull();
      expect(reflectiveGlass(visual.object)).toBe(windows?.geometry.getAttribute('position').count);
      visual.dispose();
    },
  );

  it.each(TRAILER_IDS)('reaches nothing of the %s at high, shell or not', async (id) => {
    const bare = proceduralTrailer(trailerById(id), palette, undefined, fixed(new Texture()));
    bare.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    expect(standardOf(bare.object).length).toBeGreaterThan(0);
    expect(reflectiveGlass(bare.object)).toBe(0);
    bare.dispose();
    const loaded = await parseAnyTrailerShell(bytesOf(`${id}-trailer`));
    const shelled = proceduralTrailer(
      trailerById(id),
      palette,
      {
        setEnabled: () => undefined,
        attached: () => undefined,
        onLoaded: (_key, apply) => {
          apply(loaded);
          return () => undefined;
        },
      },
      fixed(new Texture()),
    );
    shelled.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    expect(standardOf(shelled.object).length).toBeGreaterThan(1);
    expect(reflectiveGlass(shelled.object)).toBe(0);
    shelled.dispose();
  });
});

describe('vehicle environment', () => {
  const renderer = (lost = { value: false }): WebGPURenderer =>
    ({ getContext: () => ({ isContextLost: () => lost.value }) }) as unknown as WebGPURenderer;
  const disposed = (t: RenderTarget | undefined): unknown =>
    (t as unknown as { dispose: unknown }).dispose;
  const target = (): RenderTarget =>
    ({ texture: new Texture(), dispose: vi.fn() }) as unknown as RenderTarget;
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
  const setup = (
    parts: { generate?: () => RenderTarget; compiles?: () => Promise<boolean> } = {},
  ) => {
    const states: VehicleEnvironmentState[] = [];
    const generate = vi.fn(parts.generate ?? target);
    const compiles = vi.fn(parts.compiles ?? (() => Promise.resolve(true)));
    const env = createVehicleEnvironment((state) => states.push(state), { generate, compiles });
    const changes = vi.fn();
    env.onChange(changes);
    return { env, states, generate, compiles, changes };
  };
  /** The map once its check has passed. */
  const ready = async (
    env: VehicleEnvironment,
    p: ScenePalette = palette,
    mode: LightingMode = 'day',
  ) => {
    env.texture(p, mode);
    await settle();
    return env.texture(p, mode);
  };

  it('has no map until a renderer is attached, and disposes without one', () => {
    const { env } = setup();
    expect(env.texture(palette, 'day')).toBeNull();
    expect(() => {
      env.dispose();
    }).not.toThrow();
  });

  it('hands out the map only once its shader check passed, and says so', async () => {
    let pass: (ok: boolean) => void = () => undefined;
    const { env, changes, compiles } = setup({
      compiles: () =>
        new Promise((resolve) => {
          pass = resolve;
        }),
    });
    env.attach(renderer());
    expect(env.texture(palette, 'day')).toBeNull();
    expect(env.texture(palette, 'day')).toBeNull();
    expect(compiles).toHaveBeenCalledOnce();
    expect(changes).not.toHaveBeenCalled();
    pass(true);
    await settle();
    expect(changes).toHaveBeenCalledOnce();
    expect(env.texture(palette, 'day')).not.toBeNull();
  });

  it('generates once per palette, reuses it, and replaces it when the palette changes', async () => {
    const made: RenderTarget[] = [];
    const { env, generate } = setup({
      generate: () => made[made.push(target()) - 1] as never,
    });
    env.attach(renderer());
    const first = await ready(env);
    expect(first).not.toBeNull();
    expect(env.texture(palette, 'day')).toBe(first);
    expect(generate).toHaveBeenCalledOnce();
    const other = { ...palette, sky: 0x123456 };
    const second = await ready(env, other);
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(disposed(made[0])).toHaveBeenCalledOnce();
  });

  it('replaces the map when the lighting mode changes', async () => {
    const made: RenderTarget[] = [];
    const { env, generate } = setup({
      generate: () => made[made.push(target()) - 1] as never,
    });
    env.attach(renderer());
    const day = await ready(env);
    const night = await ready(env, palette, 'night');
    expect(night).not.toBeNull();
    expect(night).not.toBe(day);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(disposed(made[0])).toHaveBeenCalledOnce();
  });

  it('gives each lighting mode its own capture when a listener still asks for the old mode on release', async () => {
    const made: RenderTarget[] = [];
    const { env, generate } = setup({
      generate: () => made[made.push(target()) - 1] as never,
    });
    env.attach(renderer());
    const day = await ready(env);
    let stale = true;
    // a vehicle that has not been given the night look yet re-asks for the day map when told of the release
    env.onChange(() => {
      if (!stale) return;
      stale = false;
      env.texture(palette, 'day');
    });
    const night = await ready(env, palette, 'night');
    expect(generate.mock.calls.map((call) => (call as unknown[])[3])).toEqual(['day', 'night']);
    expect(night).toBe(made[1]?.texture);
    expect(night).not.toBe(day);
    const again = await ready(env, palette, 'day');
    expect(generate.mock.calls.map((call) => (call as unknown[])[3])).toEqual([
      'day',
      'night',
      'day',
    ]);
    expect(again).toBe(made[2]?.texture);
  });

  it('captures the night dome without the HDRI, whatever sky the day map follows', async () => {
    const sky = new Texture();
    const { env, generate } = setup();
    env.attach(renderer());
    env.setSky(sky);
    await ready(env, palette, 'night');
    expect(generate.mock.calls.at(-1)?.slice(2)).toEqual([null, 'night']);
    // no regeneration for the night map when the day sky changes
    env.setSky(new Texture());
    await ready(env, palette, 'night');
    expect(generate).toHaveBeenCalledTimes(1);
    await ready(env, palette, 'day');
    expect(generate.mock.calls.at(-1)?.slice(2)).toEqual([expect.any(Texture), 'day']);
  });

  it('warns once, reports failure and stays plain when the map cannot be built', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { env, states, generate } = setup({
      generate: () => {
        throw new Error('no float targets');
      },
    });
    env.attach(renderer());
    expect(env.texture(palette, 'day')).toBeNull();
    expect(env.texture(palette, 'day')).toBeNull();
    expect(generate).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
    expect(states.at(-1)).toBe('failed');
  });

  it.each([
    ['does not compile', () => Promise.resolve(false)],
    ['check rejects', () => Promise.reject(new Error('pipeline'))],
  ])('discards the map when the shader %s', async (_, compiles) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const made = target();
    const { env, states, changes } = setup({ generate: () => made, compiles });
    env.attach(renderer());
    expect(await ready(env)).toBeNull();
    expect(disposed(made)).toHaveBeenCalledOnce();
    expect(states.at(-1)).toBe('failed');
    expect(changes).not.toHaveBeenCalled();
  });

  it('drops a check that a newer palette or renderer overtook', async () => {
    const made = [target(), target(), target()];
    let n = 0;
    const { env, generate } = setup({ generate: () => made[n++] as RenderTarget });
    env.attach(renderer());
    env.texture(palette, 'day');
    env.texture({ ...palette, sky: 0x123456 }, 'day');
    env.attach(renderer());
    expect(disposed(made[0])).toHaveBeenCalledOnce();
    expect(disposed(made[1])).toHaveBeenCalledOnce();
    expect(await ready(env)).toBe(made[2]?.texture);
    expect(generate).toHaveBeenCalledTimes(3);
  });

  it('reports on only while a vehicle wears the reflective material, which it puts on once ready', async () => {
    const { env, states } = setup();
    env.attach(renderer());
    const visual = proceduralTruck(truckById(TRUCK_IDS[0]), palette, undefined, env);
    visual.setLook(lookFor(QUALITY_FLAGS.balanced, 'day'));
    expect(states.at(-1)).toBeNull();
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    expect(standardOf(visual.object)).toHaveLength(0);
    await settle();
    expect(states.at(-1)).toBe('on');
    expect(standardOf(visual.object).length).toBeGreaterThan(0);
    visual.setLook(lookFor(QUALITY_FLAGS.balanced, 'day'));
    expect(states.at(-1)).toBeNull();
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    expect(states.at(-1)).toBe('on');
    visual.dispose();
    expect(states.at(-1)).toBeNull();
  });

  it('drops the map and a failure when a new renderer replaces a lost one', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const made = target();
    const { env, states, generate, changes } = setup({ generate: () => made });
    env.attach(renderer());
    await ready(env);
    expect(changes).toHaveBeenCalledOnce();
    env.attach(renderer());
    expect(disposed(made)).toHaveBeenCalledOnce();
    expect(changes).toHaveBeenCalledTimes(2);
    expect(states.at(-1)).toBeNull();
    env.texture(palette, 'day');
    expect(generate).toHaveBeenCalledTimes(2);

    const failing = setup({
      generate: vi
        .fn<() => RenderTarget>()
        .mockImplementationOnce(() => {
          throw new Error('lost');
        })
        .mockImplementation(target),
    });
    failing.env.attach(renderer());
    expect(failing.env.texture(palette, 'day')).toBeNull();
    failing.env.attach(renderer());
    expect(await ready(failing.env)).not.toBeNull();
  });

  it('drops a check that settled on a lost context without failing, and checks again on the next renderer', async () => {
    const lost = { value: false };
    const made = target();
    const { env, states } = setup({
      generate: () => made,
      compiles: () => {
        lost.value = true;
        return Promise.resolve(true);
      },
    });
    env.attach(renderer(lost));
    expect(await ready(env)).toBeNull();
    expect(disposed(made)).toHaveBeenCalledOnce();
    expect(states).not.toContain('failed');
    lost.value = false;
    env.attach(renderer());
    expect(await ready(env)).not.toBeNull();
  });

  it('generates nothing while the context is lost', async () => {
    const lost = { value: true };
    const { env, generate } = setup();
    env.attach(renderer(lost));
    expect(env.texture(palette, 'day')).toBeNull();
    expect(generate).not.toHaveBeenCalled();
    lost.value = false;
    expect(await ready(env)).not.toBeNull();
  });

  it('moves to a different renderer without keeping the old map', async () => {
    const made = target();
    const { env, generate } = setup({ generate: () => made });
    const first = renderer();
    env.attach(first);
    await ready(env);
    env.attach(first);
    expect(disposed(made)).not.toHaveBeenCalled();
    env.attach(renderer());
    expect(disposed(made)).toHaveBeenCalledOnce();
    env.texture(palette, 'day');
    expect(generate).toHaveBeenCalledTimes(2);
  });
});

describe('replaceMaterial', () => {
  it('skips and reports a mesh the top-down camera sees', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const from = new MeshLambertMaterial();
    const to = new MeshBasicMaterial();
    const hidden = new Mesh(undefined, from);
    hidden.layers.set(PERSPECTIVE_LAYER);
    const seen = new Mesh(undefined, from);
    seen.layers.set(AIDS_LAYER);
    replaceMaterial([hidden, seen], [from], to);
    expect(hidden.material).toBe(to);
    expect(seen.material).toBe(from);
    expect(warn).toHaveBeenCalledOnce();
  });
});

type Make = (env: VehicleEnvironment) => ReturnType<typeof proceduralTruck>;
const makers: readonly (readonly [string, Make])[] = [
  ['truck', (env) => proceduralTruck(truckById(TRUCK_IDS[0]), palette, undefined, env)],
  ['trailer', (env) => proceduralTrailer(trailerById(TRAILER_IDS[0]), palette, undefined, env)],
];

describe.each(makers)('reflective detail of the %s', (_kind, make) => {
  it('swaps the detail material at high and restores the very same materials after', () => {
    const visual = make(fixed(new Texture()));
    // the detailed wheels are meshes of their own, built the first time a look shows them
    visual.setLook(lookFor(QUALITY_FLAGS.balanced, 'day'));
    const before = materialsOf(visual.object);
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    const high = materialsOf(visual.object);
    const swapped = [...high].filter(([m, material]) => before.get(m) !== material);
    expect(swapped.length).toBeGreaterThan(0);
    for (const [, material] of swapped) expect(material).toBeInstanceOf(VehicleNodeMaterial);
    visual.setLook(lookFor(QUALITY_FLAGS.balanced, 'day'));
    expect(materialsOf(visual.object)).toEqual(before);
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    expect(materialsOf(visual.object)).toEqual(high);
  });

  it('asks for the reflection map of the lighting mode of the look', () => {
    const asked: LightingMode[] = [];
    const visual = make(
      environment((_palette, mode) => {
        asked.push(mode);
        return new Texture();
      }),
    );
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'night'));
    expect(asked.at(0)).toBe('day');
    expect(asked.at(-1)).toBe('night');
  });

  it('never touches a mesh the top-down camera sees', () => {
    const visual = make(fixed(new Texture()));
    const seen = meshes(visual.object).filter((m) => m.layers.isEnabled(AIDS_LAYER));
    expect(seen.length).toBeGreaterThan(0);
    const before = seen.map((m) => m.material);
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    expect(seen.map((m) => m.material)).toEqual(before);
  });

  it('keeps the Lambert look without a map', () => {
    const visual = make(fixed(null));
    visual.setLook(lookFor(QUALITY_FLAGS.balanced, 'day'));
    const before = materialsOf(visual.object);
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    expect(materialsOf(visual.object)).toEqual(before);
  });

  it('follows the map the environment hands out, and drops it when the environment fails', () => {
    let map: Texture | null = new Texture();
    const visual = make(environment(() => map));
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    const first = map;
    map = new Texture();
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    expect(standardOf(visual.object).length).toBeGreaterThan(0);
    for (const material of standardOf(visual.object)) {
      expect(material.envMap).toBe(map);
      expect(material.envMap).not.toBe(first);
    }
    const [material] = standardOf(visual.object);
    map = null;
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    expect(standardOf(visual.object)).toHaveLength(0);
    expect(material?.envMap).toBeNull();
  });

  it('disposes its own material and leaves the shared map to its owner', () => {
    const map = new Texture();
    const visual = make(fixed(map));
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    const [material] = standardOf(visual.object);
    const materialDisposed = vi.fn();
    material?.addEventListener('dispose', materialDisposed);
    const mapDisposed = vi.fn();
    map.addEventListener('dispose', mapDisposed);
    visual.dispose();
    expect(materialDisposed).toHaveBeenCalledOnce();
    expect(mapDisposed).not.toHaveBeenCalled();
  });
});

const shell = (id: TruckId, kind: ShellKind) => {
  const bytes = readFileSync(join(import.meta.dirname, `assets/${id}-${kind}.glb`));
  const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return parseShell(data, kind);
};

/** A truck whose shells load while `preset` is applied, so the swap meets the meshes a real run has. */
async function truckWithShells(
  id: TruckId,
  env: VehicleEnvironment,
  preset: keyof typeof QUALITY_FLAGS,
) {
  const [cab, body] = await Promise.all([shell(id, 'cab'), shell(id, 'body')]);
  const attached = new Set<string>();
  const onAttached = (key: string, on: boolean): void => {
    if (on) attached.add(key);
    else attached.delete(key);
  };
  const shells = {
    cab: startShells({ [`${id}-cab`]: 'cab' }, { load: () => Promise.resolve(cab), onAttached }),
    body: startShells(
      { [`${id}-body`]: 'body' },
      { load: () => Promise.resolve(body), onAttached },
    ),
  };
  const visual = proceduralTruck(truckById(id), palette, shells, env);
  const procedural = materialsOf(visual.object);
  visual.setLook(lookFor(QUALITY_FLAGS[preset], 'day'));
  await vi.waitFor(() => {
    expect(attached.size).toBe(2);
  });
  return { visual, procedural };
}

describe('reflective shells', () => {
  const id = TRUCK_IDS[0];

  it('follows the preset through every toggle, detached swap-out meshes included', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { visual, procedural } = await truckWithShells(id, fixed(new Texture()), 'balanced');
    const detail = [...procedural].filter(
      ([, m]) => m instanceof MeshLambertNodeMaterial && m.vertexColors,
    );
    expect(detail.length).toBeGreaterThan(0);

    expect(standardOf(visual.object)).toHaveLength(0);
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    const withShells = standardOf(visual.object).length;
    expect(withShells).toBeGreaterThan(2);
    for (const [mesh] of detail) expect(mesh.material).toBeInstanceOf(VehicleNodeMaterial);
    for (const m of meshes(visual.object)) {
      if (m.material instanceof VehicleNodeMaterial)
        expect(m.layers.isEnabled(AIDS_LAYER)).toBe(false);
    }
    visual.setLook(lookFor(QUALITY_FLAGS.low, 'day'));
    expect(standardOf(visual.object)).toHaveLength(0);
    visual.setLook(lookFor(QUALITY_FLAGS.balanced, 'day'));
    expect(standardOf(visual.object)).toHaveLength(0);
    for (const [mesh, material] of detail) expect(mesh.material).toBe(material);
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    expect(standardOf(visual.object)).toHaveLength(withShells);
    visual.dispose();
    expect(error).not.toHaveBeenCalled();
  });

  it('puts a shell that loads at high straight on the reflective material', async () => {
    const { visual } = await truckWithShells(id, fixed(new Texture()), 'high');
    expect(standardOf(visual.object).length).toBeGreaterThan(2);
    visual.setLook(lookFor(QUALITY_FLAGS.balanced, 'day'));
    expect(standardOf(visual.object)).toHaveLength(0);
  });
});

describe.each(TRAILER_IDS)('reflective trailer shell of %s', (id) => {
  const load = async (): Promise<Awaited<ReturnType<typeof parseAnyTrailerShell>>> => {
    const bytes = readFileSync(
      join(import.meta.dirname, `assets/${id satisfies TrailerId}-trailer.glb`),
    );
    return parseAnyTrailerShell(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
  };

  it('follows the preset with the shell and its bare detail swapped in and out', async () => {
    const loaded = await load();
    let attach = (): void => undefined;
    const shells = {
      setEnabled: () => undefined,
      attached: () => undefined,
      onLoaded: (_key: string, cb: (shell: typeof loaded) => void) => {
        attach = () => {
          cb(loaded);
        };
        return () => undefined;
      },
    };
    const visual = proceduralTrailer(trailerById(id), palette, shells, fixed(new Texture()));
    const detail = meshes(visual.object).filter(
      (m) => m.material instanceof MeshLambertNodeMaterial && m.material.vertexColors,
    );
    attach();
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    // the body shell, and a turntable trailer's dolly and drawbar shells
    expect(standardOf(visual.object).length).toBeGreaterThan(isTurntableShell(loaded) ? 1 : 0);
    visual.setLook(lookFor(QUALITY_FLAGS.balanced, 'day'));
    expect(standardOf(visual.object)).toHaveLength(0);
    visual.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    expect(detail.length).toBeGreaterThan(0);
    for (const mesh of detail) expect(mesh.material).toBeInstanceOf(VehicleNodeMaterial);
    for (const m of meshes(visual.object)) {
      if (m.material instanceof VehicleNodeMaterial)
        expect(m.layers.isEnabled(AIDS_LAYER)).toBe(false);
    }
  });
});

describe('vehicle shader check', () => {
  type Hook = NonNullable<WebGPURenderer['debug']['onShaderError']>;
  const gpu = (build: (hook: Hook | null) => Promise<string | null>) => {
    const debug: { onShaderError: Hook | null; getShaderAsync: () => Promise<object> } = {
      onShaderError: null,
      getShaderAsync: async () => ({ fragmentShader: await build(debug.onShaderError) }),
    };
    return { debug } as unknown as WebGPURenderer;
  };
  const report = (hook: Hook | null, fragment: string): void => {
    const context = {
      getShaderSource: (shader: unknown) => shader,
      getShaderInfoLog: () => 'log',
      getProgramInfoLog: () => 'log',
    } as unknown as WebGL2RenderingContext;
    hook?.(...([context, {}, 'vertex', fragment] as unknown as Parameters<Hook>));
  };
  const built = `float ${VEHICLE_SHADER_MARKER}; float ${GRIME_MARKER}; float ${GRADE_SHADER_MARKER};`;
  const ungraded = `float ${VEHICLE_SHADER_MARKER}; float ${GRIME_MARKER};`;

  it('passes a shader that built with the markers, and restores the hook', async () => {
    const g = gpu(() => Promise.resolve(built));
    expect(await vehicleShaderCompiles(g, new Texture())).toBe(true);
    expect(g.debug.onShaderError).toBeNull();
  });

  it('checks the graded variant unless the grade is off', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(
      await vehicleShaderCompiles(
        gpu(() => Promise.resolve(ungraded)),
        new Texture(),
      ),
    ).toBe(false);
    setGradeDisabled(true);
    try {
      expect(
        await vehicleShaderCompiles(
          gpu(() => Promise.resolve(ungraded)),
          new Texture(),
        ),
      ).toBe(true);
    } finally {
      setGradeDisabled(false);
      warn.mockRestore();
    }
  });

  it('fails when the GPU rejects the WGSL of a build that carries the markers', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const device = {
      pushErrorScope: () => undefined,
      createShaderModule: () => undefined,
      popErrorScope: () => Promise.resolve({ message: 'parse error' }),
    };
    const g = Object.assign(
      gpu(() => Promise.resolve(built)),
      { backend: { isWebGPUBackend: true, device } },
    );
    expect(await vehicleShaderCompiles(g, new Texture())).toBe(false);
    expect(warn).toHaveBeenCalled();
  });

  it.each([
    ['three swapped in a plain material', () => Promise.resolve('void main() {}')],
    [
      'the weathering was not built',
      () => Promise.resolve(`float ${VEHICLE_SHADER_MARKER}; float ${GRADE_SHADER_MARKER};`),
    ],
    [
      'its GLSL fails',
      (hook: Hook | null) => {
        report(hook, built);
        return Promise.resolve(built);
      },
    ],
    ['the build rejects', () => Promise.reject(new Error('pipeline'))],
  ])('fails when %s', async (_, build) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const g = gpu(build);
    expect(await vehicleShaderCompiles(g, new Texture())).toBe(false);
    expect(warn).toHaveBeenCalled();
    expect(g.debug.onShaderError).toBeNull();
  });
});
