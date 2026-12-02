import {
  BoxGeometry,
  DirectionalLight,
  Float32BufferAttribute,
  HemisphereLight,
  LightProbe,
  Mesh,
  PerspectiveCamera,
  Scene,
  SpotLight,
  type Texture,
} from 'three';
import {
  abs,
  attribute,
  float,
  mx_noise_float,
  positionLocal,
  step,
  uniform,
  vertexColor,
} from 'three/tsl';
import {
  MeshLambertNodeMaterial,
  MeshStandardNodeMaterial,
  type Node,
  type WebGPURenderer,
} from 'three/webgpu';
import type { LightingMode } from '../contracts/render';
import { GRADE, GRADE_SHADER_MARKER, gradeDisabled, setGraded } from './grade';
import {
  buildSerially,
  compileShader,
  watchShaderErrors,
  wgslAccepted,
  type Compiled,
} from './shader-check';
import { gpuLost } from './seams';
import { type InteriorSurface, SURFACES } from './interior/interior-style';
import { VehicleLightingModel } from './vehicle-pbr';

/*
 * The cab interior's lit materials (#159, #692): High's PBR one, and Balanced's Lambert one under the legacy
 * lights. Each vertex carries its part's surface (`SURFACE_ATTRIBUTE`, from the glb's colour alpha): the
 * surface picks the grain, roughness, metalness, specular share and night glow. The grain (`interiorGrain`)
 * is noise in the mesh's own frame, so it rides with the cab and the turning wheel and needs no UVs or
 * samplers; without it the program has no noise at all. The baked ambient occlusion
 * (`OCCLUSION_ATTRIBUTE`) darkens the albedo only, never the glow. Unlike the
 * vehicle shell's, the PBR material has no glass role: the dash is anthracite, which the shell reads as a
 * mirror. The sky map goes on the material, never on `scene.environment`.
 */

/** The per-vertex surface index into `SURFACES`, which `interior-glb.ts` decodes from the glb. */
export const SURFACE_ATTRIBUTE = 'interiorSurface';
/** The per-vertex ambient occlusion, 1 where open, which `interior-glb.ts` takes from the glb's `_AO`. */
export const OCCLUSION_ATTRIBUTE = 'interiorOcclusion';

type Finish = {
  /** Share of its hue the surface keeps. */
  readonly tone: number;
  /** Linear reflectance added to the hue: no moulding is as black as the darkest hues, and the grain needs something to show on. */
  readonly lift?: number;
  /** Albedo variation of the fine grain and the broad mottle, as shares of the hue. */
  readonly grain: number;
  readonly mottle: number;
  readonly roughness: number;
  readonly metalness: number;
  /** Share of the reflections and sun highlight the surface keeps. */
  readonly specular: number;
  /** Share of its hue the surface emits at night. */
  readonly glow: number;
};

const FINISH: Readonly<Record<InteriorSurface, Finish>> = {
  plastic: {
    tone: 1.5,
    lift: 0.035,
    grain: 0.2,
    mottle: 0.12,
    roughness: 0.65,
    metalness: 0,
    specular: 0.3,
    glow: 0,
  },
  fabric: {
    tone: 1,
    grain: 0.2,
    mottle: 0.12,
    roughness: 0.95,
    metalness: 0,
    specular: 0.04,
    glow: 0,
  },
  grip: {
    tone: 0.75,
    grain: 0.05,
    mottle: 0.05,
    roughness: 0.5,
    metalness: 0,
    specular: 0.35,
    glow: 0,
  },
  rubber: {
    tone: 1,
    grain: 0.22,
    mottle: 0.14,
    roughness: 0.9,
    metalness: 0,
    specular: 0.08,
    glow: 0,
  },
  metal: { tone: 1, grain: 0, mottle: 0.06, roughness: 0.35, metalness: 0.6, specular: 1, glow: 0 },
  glow: { tone: 1, grain: 0, mottle: 0, roughness: 0.4, metalness: 0, specular: 0.5, glow: 1 },
  telltale: {
    tone: 1,
    grain: 0,
    mottle: 0,
    roughness: 0.4,
    metalness: 0,
    specular: 0.5,
    glow: 0.35,
  },
};

/** Whether the baked occlusion may darken `surface`: never one that glows, so it reads alike day and night. */
export const takesOcclusion = (surface: InteriorSurface): boolean => FINISH[surface].glow === 0;

/** Per metre: the fine grain of moulded plastic and weave, and the broad mottle of a worn cab. */
const GRAIN_FREQUENCY = 140;
const MOTTLE_FREQUENCY = 9;
const ROUGHNESS_VARIATION = 0.12;

/** Share of its hue a glowing surface emits at night. */
export const NIGHT_GLOW = 0.6;

/** The glow the interior materials take in `mode`: a uniform, so day and night share one program. */
export const glowFor = (mode: LightingMode): number => (mode === 'night' ? NIGHT_GLOW : 0);

/** Named in the generated shader, so a shader error can be traced to this material. */
export const INTERIOR_SHADER_MARKER = 'interiorLit';
/** Named in the generated shader of a grained program only. */
export const INTERIOR_GRAIN_MARKER = 'interiorGrain';

/** The shading terms of each fragment's surface; noise only where `grained`, the broad mottle only where also `mottled`. */
function finishNodes(grained: boolean, mottled: boolean) {
  const surface = attribute<'float'>(SURFACE_ATTRIBUTE, 'float');
  const masks = SURFACES.map((_, i) => float(1).sub(step(0.5, abs(surface.sub(i)))));
  const per = (key: keyof Finish): Node<'float'> =>
    SURFACES.reduce<Node<'float'>>((sum, name, i) => {
      const value = FINISH[name][key] ?? 0;
      return value === 0 ? sum : sum.add((masks[i] as Node<'float'>).mul(value));
    }, float(0));
  const rgb = vertexColor().rgb;
  const grain = grained
    ? mx_noise_float(positionLocal.mul(GRAIN_FREQUENCY)).toVar(INTERIOR_GRAIN_MARKER)
    : null;
  let texture: Node<'float'> | null = null;
  if (grain !== null) texture = grain.mul(per('grain'));
  if (texture !== null && mottled) {
    texture = texture.add(mx_noise_float(positionLocal.mul(MOTTLE_FREQUENCY)).mul(per('mottle')));
  }
  const shade = texture === null ? per('tone') : per('tone').add(texture);
  const lift = texture === null ? per('lift') : per('lift').mul(texture.add(1));
  return {
    albedo: rgb.mul(shade).add(lift).mul(attribute<'float'>(OCCLUSION_ATTRIBUTE, 'float')),
    roughness:
      grain === null ? per('roughness') : per('roughness').add(grain.mul(ROUGHNESS_VARIATION)),
    metalness: per('metalness'),
    specular: per('specular'),
    glow: (strength: Node<'float'>) => rgb.mul(per('glow')).mul(strength),
  };
}

/** What a Lambert interior on Balanced adds: the night glow, and the grain where `grained`, over the vertex colour, lit by the legacy rig by day and the night ambient after dark. */
export class InteriorLambertMaterial extends MeshLambertNodeMaterial {
  static override get type(): string {
    return 'InteriorLambertMaterial';
  }

  /** `glowFor` the lighting mode. */
  readonly glow = uniform(0);
  readonly grained: boolean;

  constructor(grained: boolean) {
    // the vertex colour is folded into colorNode
    super({ vertexColors: false });
    this.grained = grained;
    const finish = finishNodes(grained, false);
    this.colorNode = finish.albedo.mul(GRADE.interiorLight).toVar(INTERIOR_SHADER_MARKER);
    this.emissiveNode = finish.glow(this.glow);
  }
}

export class InteriorNodeMaterial extends MeshStandardNodeMaterial {
  static override get type(): string {
    return 'InteriorNodeMaterial';
  }

  /** `glowFor` the lighting mode. */
  readonly glow = uniform(0);
  readonly grained: boolean;
  private readonly specularShare: Node<'float'>;

  constructor(grained: boolean, envMap: Texture | null = null) {
    // the vertex colour is folded into colorNode
    super({ vertexColors: false, envMap });
    this.grained = grained;
    const finish = finishNodes(grained, true);
    this.colorNode = finish.albedo.mul(GRADE.interiorLight).toVar(INTERIOR_SHADER_MARKER);
    this.roughnessNode = finish.roughness;
    this.metalnessNode = finish.metalness;
    this.specularShare = finish.specular;
    this.emissiveNode = finish.glow(this.glow);
  }

  override setupLightingModel(): VehicleLightingModel {
    return new VehicleLightingModel(this.specularShare);
  }
}

/**
 * Builds the interior material on `gpu` the way the cockpit draws it, `grained` or not: on High with `envMap`, graded
 * unless the grade is off, as a shadow receiver under a casting sun and a light probe; on Balanced
 * (`envMap` null) as the Lambert material under the legacy sun and hemisphere, a lamp's spot and the night probe.
 * Resolves whether it compiled. three swaps a material whose node graph throws for a plain one and
 * only logs it, so the built shader must carry the marker.
 */
export async function interiorShaderCompiles(
  gpu: WebGPURenderer,
  envMap: Texture | null,
  grained: boolean,
): Promise<boolean> {
  const built = await buildSerially(gpu, () => buildInteriorShader(gpu, envMap, grained));
  return built !== null && (await wgslAccepted(gpu, built, 'Interior shader'));
}

/** The built program, or null when it failed. */
async function buildInteriorShader(
  gpu: WebGPURenderer,
  envMap: Texture | null,
  grained: boolean,
): Promise<Compiled | null> {
  const material =
    envMap === null
      ? new InteriorLambertMaterial(grained)
      : new InteriorNodeMaterial(grained, envMap);
  const graded = envMap !== null && !gradeDisabled();
  if (envMap !== null) setGraded(material, graded);
  const geometry = new BoxGeometry();
  geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(24 * 3), 3));
  geometry.setAttribute(SURFACE_ATTRIBUTE, new Float32BufferAttribute(new Float32Array(24), 1));
  geometry.setAttribute(
    OCCLUSION_ATTRIBUTE,
    new Float32BufferAttribute(new Float32Array(24).fill(1), 1),
  );
  const mesh = new Mesh(geometry, material);
  const sun = new DirectionalLight();
  const scene = new Scene();
  if (envMap === null) {
    scene.add(mesh, sun, new HemisphereLight(), new SpotLight(), new LightProbe());
  } else {
    mesh.receiveShadow = true;
    sun.castShadow = true;
    scene.add(mesh, sun, new LightProbe());
  }
  const verdict = { accepted: true };
  // only the WebGL 2 backend reports here; a node build error rejects the build on either
  const restore = watchShaderErrors(gpu, {
    matches: (source) => source?.includes(INTERIOR_SHADER_MARKER) === true,
    onMatch: (logs) => {
      verdict.accepted = false;
      console.warn('Interior shader failed', ...logs());
    },
    unwatchedLabel: 'Shader error',
  });
  try {
    const built = await compileShader(gpu, scene, new PerspectiveCamera(), mesh);
    const markers = graded
      ? [INTERIOR_SHADER_MARKER, GRADE_SHADER_MARKER]
      : [INTERIOR_SHADER_MARKER];
    if (!markers.every((marker) => built.fragment?.includes(marker) === true)) {
      console.warn('Interior shader failed to build');
      return null;
    }
    return verdict.accepted ? built : null;
  } catch (error) {
    console.warn('Interior shader failed', error);
    return null;
  } finally {
    restore();
    material.dispose();
    geometry.dispose();
    sun.shadow.dispose();
  }
}

export type InteriorVerdict = 'ok' | 'failed' | 'pending';

/**
 * What of a sky map can change the interior's program: three keys a material on its map's mapping,
 * encoding, filters, format and size, not on which texture it is. Two maps with one key build one
 * program, so the HDRI sky replacing the analytic one needs no new check. No map is Balanced's one program.
 */
export function programKey(map: Texture | null): string {
  if (map === null) return 'legacy';
  const { width, height } = map.image as { width?: number; height?: number };
  return [
    map.mapping,
    map.colorSpace,
    map.minFilter,
    map.magFilter,
    map.format,
    map.type,
    map.channel,
    map.isRenderTargetTexture,
    width,
    height,
  ].join('/');
}

/** Whether the lit interior compiles on the live renderer with the kind of sky map it will wear. */
export interface InteriorCheck {
  /** The renderer the checks run on; a different one drops every verdict. */
  attach(gpu: WebGPURenderer): void;
  /**
   * `ok` once a map of `map`'s program, `grained` or not, built the interior shader, `failed` if it did
   * not, `pending` while it is checked or without a renderer; no map asks for Balanced's Lambert
   * program. The first ask for a program starts its check.
   */
  verdict(map: Texture | null, grained: boolean): InteriorVerdict;
  /** `listener` runs when a verdict is settled; returns the unsubscribe. */
  onChange(listener: () => void): () => void;
  dispose(): void;
}

export function createInteriorCheck(
  compiles: (
    gpu: WebGPURenderer,
    map: Texture | null,
    grained: boolean,
  ) => Promise<boolean> = interiorShaderCompiles,
  keyOf: (map: Texture | null) => string = programKey,
): InteriorCheck {
  let renderer: WebGPURenderer | null = null;
  let verdicts = new Map<string, InteriorVerdict>();
  const listeners = new Set<() => void>();
  const settle = (gpu: WebGPURenderer, key: string, ok: boolean): void => {
    // a stale request, or a compile on a lost context, which passes vacuously
    if (renderer !== gpu || verdicts.get(key) !== 'pending') return;
    if (gpuLost(gpu)) {
      verdicts.delete(key);
      return;
    }
    verdicts.set(key, ok ? 'ok' : 'failed');
    for (const listener of [...listeners]) listener();
  };
  return {
    attach(gpu) {
      if (gpu === renderer) return;
      renderer = gpu;
      verdicts = new Map();
    },
    verdict(map, grained) {
      const gpu = renderer;
      if (gpu === null) return 'pending';
      const key = `${keyOf(map)}/${grained ? 'grained' : 'plain'}`;
      const known = verdicts.get(key);
      if (known !== undefined) return known;
      verdicts.set(key, 'pending');
      compiles(gpu, map, grained).then(
        (ok) => settle(gpu, key, ok),
        (error: unknown) => {
          console.warn('Interior shader failed', error);
          settle(gpu, key, false);
        },
      );
      return 'pending';
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      renderer = null;
      verdicts = new Map();
      listeners.clear();
    },
  };
}
