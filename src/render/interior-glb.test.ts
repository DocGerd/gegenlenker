import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Box3,
  DataTexture,
  Group,
  Matrix4,
  type Mesh,
  MeshBasicMaterial,
  type Texture,
  Vector3,
} from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import type { Rect, ScenePalette } from '../contracts/render';
import { trucks } from '../vehicles/registry';
import { truckAnchors } from '../vehicles/anchors';
import { cabShellParams } from './cab-dims';
import { createCockpitCamera, placeCockpitCamera } from './cockpit-camera';
import { placePose } from './coords';
import { gradeDisabled } from './grade';
import { type Shells, parseMeshes } from './glb-shells';
import type { VehicleEnvironment } from './vehicle-pbr';
import {
  createGlbInterior,
  INTERIOR_URLS,
  interiorParts,
  type InteriorShell,
  interiorShellFrom,
  STILL_BEHIND,
  wheelAxis,
} from './interior-glb';
import { interiorShellParams, WHEEL, wheelPivot } from './interior-dims';
import { anchorsOf, dot, sub, type Vec3 } from './interior/kernel';
import { NIGHT_AMBIENT, NIGHT_TINT } from './light-rig';
import { INTERIOR_BACKLIGHT, lookFor } from './look';
import {
  createInteriorCheck,
  type InteriorCheck,
  InteriorLambertMaterial,
  InteriorNodeMaterial,
  type InteriorVerdict,
  NIGHT_GLOW,
  OCCLUSION_ATTRIBUTE,
  SURFACE_ATTRIBUTE,
  takesOcclusion,
} from './interior-material';
import { SURFACES } from './interior/interior-style';
import { QUALITY_FLAGS } from './quality';
import { INTERIOR_LAYER } from './seams';
import { computeViewports } from './viewports';

const glb = async (id: string): Promise<InteriorShell> => {
  const bytes = readFileSync(join(import.meta.dirname, `assets/${id}-interior.glb`));
  const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return interiorShellFrom(await parseMeshes(data));
};

describe('interior asset', () => {
  it('keys one glb per truck', () => {
    expect(Object.keys(INTERIOR_URLS).sort()).toEqual(trucks.map((t) => `${t.id}-interior`).sort());
  });

  it.each(trucks)('decodes into the four coloured meshes for $id', async (spec) => {
    const shell = await glb(spec.id);
    for (const mesh of Object.values(shell)) {
      expect(mesh.geometry.hasAttribute('color'), mesh.name).toBe(true);
      expect(mesh.geometry.getAttribute('position').count, mesh.name).toBeGreaterThan(0);
    }
  });

  it('refuses a glb whose meshes are not the interior', async () => {
    const shell = await glb(trucks[0]?.id ?? '');
    expect(() => interiorShellFrom([shell.interior, shell.wheel])).toThrow(/expected/);
  });
});

describe.each(trucks)('interior of $id on the presets', (spec) => {
  it('shows the flat overlay until the asset is in place, then only the asset', async () => {
    const attached = vi.fn();
    const shells = {
      attached,
      onLoaded: () => () => undefined,
    } as unknown as Shells<InteriorShell>;
    const interior = createGlbInterior(spec, { shells });
    interior.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    expect(interior.drawn).toBe(false);
    expect(interior.flat.object.visible).toBe(true);
    interior.attach(await glb(spec.id));
    expect(interior.drawn).toBe(true);
    expect(interior.flat.object.visible).toBe(false);
    expect(attached).toHaveBeenLastCalledWith(`${spec.id}-interior`, true);
    interior.detach();
    expect(interior.drawn).toBe(false);
    expect(interior.flat.object.visible).toBe(true);
    expect(attached).toHaveBeenLastCalledWith(`${spec.id}-interior`, false);
  });

  it('draws the asset on Balanced and High, and nothing on Low, asset or not', async () => {
    const interior = createGlbInterior(spec);
    interior.attach(await glb(spec.id));
    for (const flags of [QUALITY_FLAGS.balanced, QUALITY_FLAGS.high]) {
      interior.setLook(lookFor(flags, 'day'));
      expect(interior.drawn).toBe(true);
      expect(interior.looksAround).toBe(true);
      expect(interior.flat.object.visible).toBe(false);
    }
    interior.setLook(lookFor(QUALITY_FLAGS.low, 'day'));
    expect(interior.drawn).toBe(false);
    expect(interior.looksAround).toBe(false);
    expect(interior.flat.object.visible).toBe(false);
  });

  it('takes the asset from the shells once they deliver it', async () => {
    const shell = await glb(spec.id);
    let deliver: ((shell: InteriorShell) => void) | null = null;
    const shells: Shells<InteriorShell> = {
      attached: () => undefined,
      setEnabled: () => undefined,
      onLoaded: (_key, apply) => {
        deliver = apply;
        return () => undefined;
      },
    };
    const interior = createGlbInterior(spec, { shells });
    interior.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    expect(interior.drawn).toBe(false);
    (deliver as unknown as (shell: InteriorShell) => void)(shell);
    expect(interior.drawn).toBe(true);
  });

  it('sits inside the cab at any heading, on the interior layer, casting no shadow', async () => {
    const interior = createGlbInterior(spec);
    interior.attach(await glb(spec.id));
    interior.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    const { cockpit, mirrorLeft, mirrorRight } = computeViewports(1350, 600, { mode: 'drive' });
    const cab = cabShellParams(spec);
    const anchors = truckAnchors(spec);
    for (const heading of [0, 0.7, 2.9]) {
      const pose = { x: 12, y: -7, heading };
      const scene = new Group();
      scene.matrixWorldAutoUpdate = false;
      const truck = new Group();
      placePose(truck, pose);
      scene.add(truck, interior.object);
      const camera = createCockpitCamera();
      placeCockpitCamera(camera, pose, anchors.eye, cockpit as Rect);
      scene.updateMatrixWorld();
      interior.place({
        camera,
        heading,
        steer: 0,
        cockpit: cockpit as Rect,
        mirrorLeft,
        mirrorRight,
      });
      truck.updateMatrixWorld(true);
      const inverse = truck.matrixWorld.clone().invert();
      for (const merged of interior.meshes) {
        expect(merged.layers.mask).toBe(1 << INTERIOR_LAYER);
        expect(merged.castShadow).toBe(false);
        merged.updateWorldMatrix(true, false);
      }
      for (const mesh of interior.meshes.flatMap(interiorParts)) {
        const box = new Box3();
        const position = mesh.geometry.getAttribute('position');
        for (let i = 0; i < position.count; i++) {
          box.expandByPoint(
            new Vector3()
              .fromBufferAttribute(position, i)
              .applyMatrix4(mesh.matrixWorld)
              .applyMatrix4(inverse),
          );
        }
        // three space is x, z = -y, y up
        const rear = anchors.frontX - cab.cabLength;
        expect(box.min.x, mesh.name).toBeGreaterThanOrEqual(rear - 5e-3);
        expect(box.max.x, mesh.name).toBeLessThanOrEqual(anchors.frontX + 5e-3);
        expect(Math.max(-box.min.z, box.max.z), mesh.name).toBeLessThanOrEqual(
          cab.width / 2 + 5e-3,
        );
        const centre = box.getCenter(new Vector3());
        expect(centre.y, mesh.name).toBeGreaterThan(cab.frameTop);
      }
    }
  });
});

describe.each(trucks)('merged interior of $id', (spec) => {
  it('draws as a merged mesh and the wheel that turns, each placed as its node places it', async () => {
    const shell = await glb(spec.id);
    const interior = createGlbInterior(spec);
    interior.attach(shell);
    interior.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    expect(interior.meshes.map((m) => m.name)).toEqual(['interior-merged', 'wheel']);
    const [merged, turning] = interior.meshes;
    if (merged === undefined || turning === undefined) throw new Error('no mesh');
    interior.object.updateMatrixWorld(true);
    const parts = [...interiorParts(merged), turning];
    expect(parts.map((p) => p.name).sort()).toEqual([
      'header',
      'interior',
      'pillars',
      'wheel',
      'wheel-column',
    ]);
    const boxOf = (part: Mesh): Box3 =>
      new Box3().setFromObject(part, true).applyMatrix4(part.matrixWorld.clone().invert());
    const indices = (m: Mesh): number =>
      m.geometry.getIndex()?.count ?? m.geometry.getAttribute('position').count;
    for (const source of Object.values(shell)) source.updateWorldMatrix(true, false);
    for (const part of parts) {
      if (part.name.startsWith('wheel')) continue;
      const source = shell[part.name as keyof InteriorShell];
      expect(part.geometry.getAttribute('position').count, part.name).toBe(
        source.geometry.getAttribute('position').count,
      );
      expect(indices(part), part.name).toBe(indices(source));
      // the node matrices undo the optimiser's quantisation, so the bound is the part's own to a hair
      const want = new Box3().setFromObject(source, true);
      const got = boxOf(part);
      for (const [x, y] of [
        [got.min, want.min],
        [got.max, want.max],
      ] as const) {
        expect(x.distanceTo(y), part.name).toBeLessThan(2e-3);
      }
    }
    // the wheel's mesh is split in two: the turning part, and the column and stalks that stand still
    const wheelParts = parts.filter((p) => p.name.startsWith('wheel'));
    expect(wheelParts.reduce((sum, p) => sum + indices(p), 0)).toBe(indices(shell.wheel));
    const whole = wheelParts.reduce((box, p) => box.union(boxOf(p)), new Box3());
    const want = new Box3().setFromObject(shell.wheel, true);
    expect(whole.min.distanceTo(want.min)).toBeLessThan(2e-3);
    expect(whole.max.distanceTo(want.max)).toBeLessThan(2e-3);
  });
});

describe.each(trucks)('steering wheel of $id', (spec) => {
  const turns = spec.steering.lockToLockTurns.value;
  const { centre, axis } = wheelAxis(spec);
  const anchors = truckAnchors(spec);
  const { cockpit, mirrorLeft, mirrorRight } = computeViewports(1350, 600, { mode: 'drive' });

  const setup = async () => {
    const interior = createGlbInterior(spec);
    interior.attach(await glb(spec.id));
    interior.setLook(lookFor(QUALITY_FLAGS.high, 'day'));
    const camera = createCockpitCamera();
    placeCockpitCamera(camera, { x: 0, y: 0, heading: 0 }, anchors.eye, cockpit as Rect);
    const turning = interior.meshes.find((m) => m.name === 'wheel');
    if (turning === undefined) throw new Error('no wheel');
    const steer = (value: number): Mesh => {
      interior.place({
        camera,
        heading: 0,
        steer: value,
        cockpit: cockpit as Rect,
        mirrorLeft,
        mirrorRight,
      });
      return turning;
    };
    return { interior, turning, steer };
  };

  const positions = (mesh: Mesh): Vector3[] => {
    const position = mesh.geometry.getAttribute('position');
    return Array.from({ length: position.count }, (_, i) =>
      new Vector3().fromBufferAttribute(position, i),
    );
  };

  /** The rim's farthest vertex from the centre, where the wheel is straight. */
  const rimPoint = (mesh: Mesh): Vector3 =>
    positions(mesh).reduce((a, b) => (b.distanceTo(centre) > a.distanceTo(centre) ? b : a));

  /** Counter-clockwise radians the wheel has turned as the driver sees it, in (-pi, pi]. */
  const turned = (mesh: Mesh, from: Vector3): number => {
    const before = from.clone().sub(centre);
    const after = from.clone().applyMatrix4(mesh.matrix).sub(centre);
    return Math.atan2(new Vector3().crossVectors(before, after).dot(axis), before.dot(after));
  };

  it('stays straight with the steering, and turns anticlockwise for the driver to the left', async () => {
    const { steer, turning } = await setup();
    const from = rimPoint(turning);
    expect(turned(steer(0), from)).toBeCloseTo(0, 9);
    expect(turned(steer(0.05), from)).toBeGreaterThan(0);
    expect(turned(steer(-0.05), from)).toBeLessThan(0);
  });

  it('turns by the steering times half the lock-to-lock turns, full lock being half of them each way', async () => {
    const { steer, turning } = await setup();
    const from = rimPoint(turning);
    // a quarter turn at the steering that is half a turn of the wheel from straight
    expect(turned(steer(0.5 / turns), from)).toBeCloseTo(Math.PI / 2, 6);
    expect(turned(steer(-0.5 / turns), from)).toBeCloseTo(-Math.PI / 2, 6);
    for (const full of [1, -1]) {
      const angle = full * turns * Math.PI;
      const got = turned(steer(full), from);
      expect(Math.cos(got), `${full}`).toBeCloseTo(Math.cos(angle), 6);
      expect(Math.sin(got), `${full}`).toBeCloseTo(Math.sin(angle), 6);
    }
  });

  it('takes no more than full lock', async () => {
    const { steer } = await setup();
    for (const full of [1, -1]) {
      const lock = steer(full).matrix.clone();
      expect(steer(3 * full).matrix.equals(lock), `${full}`).toBe(true);
    }
  });

  it('turns about its centre: the hub and the axis stay, the rim keeps its place in the plane', async () => {
    const { steer, turning } = await setup();
    const from = rimPoint(turning);
    const onAxis = centre.clone().addScaledVector(axis, 0.3);
    for (const value of [-1, -0.37, 0.2, 1]) {
      const { matrix } = steer(value);
      expect(centre.clone().applyMatrix4(matrix).distanceTo(centre), `${value}`).toBeLessThan(1e-9);
      expect(onAxis.clone().applyMatrix4(matrix).distanceTo(onAxis), `${value}`).toBeLessThan(1e-9);
      const after = from.clone().applyMatrix4(matrix).sub(centre);
      const before = from.clone().sub(centre);
      expect(after.length()).toBeCloseTo(before.length(), 9);
      expect(after.dot(axis)).toBeCloseTo(before.dot(axis), 9);
    }
  });

  /** The wheel's source solids in build order: rim, three spokes, hub and pad turn; column and two stalks stand still. */
  const TURNING_SOLIDS = 6;
  const source = interiorShellParams(spec).meshes.wheel;

  it('cuts the wheel mesh between the solids that turn and those that stand still, by a clear margin', () => {
    expect(source).toHaveLength(TURNING_SOLIDS + 3);
    const { centre: bodyCentre, axis: bodyAxis } = wheelPivot(anchorsOf(spec));
    source.forEach((solid, i) => {
      for (const face of solid.faces) {
        const sum = face.reduce<Vec3>(
          (a, v) => {
            const p = solid.verts[v] as Vec3;
            return [a[0] + p[0], a[1] + p[1], a[2] + p[2]];
          },
          [0, 0, 0],
        );
        const c: Vec3 = [sum[0] / face.length, sum[1] / face.length, sum[2] / face.length];
        const behind = -dot(sub(c, bodyCentre), bodyAxis);
        const side = i < TURNING_SOLIDS ? STILL_BEHIND - behind : behind - STILL_BEHIND;
        expect(
          side,
          `solid ${String(i)} (${solid.hue}) at ${behind.toFixed(4)} m behind`,
        ).toBeGreaterThan(1e-3);
      }
    });
  });

  it('splits the glb mesh as the source solids are, triangle for triangle', async () => {
    const { interior, turning } = await setup();
    const triangles = (faces: typeof source) => faces.reduce((n, s) => n + s.faces.length, 0);
    const merged = interior.meshes.find((m) => m.name === 'interior-merged');
    const still =
      merged === undefined
        ? undefined
        : interiorParts(merged).find((m) => m.name === 'wheel-column');
    if (still === undefined) throw new Error('no column');
    const count = (m: Mesh): number => (m.geometry.getIndex()?.count ?? 0) / 3;
    expect(count(turning)).toBe(triangles(source.slice(0, TURNING_SOLIDS)));
    expect(count(still)).toBe(triangles(source.slice(TURNING_SOLIDS)));
  });

  it('is built about that pivot, and leaves the column and stalks still', async () => {
    const { interior, turning } = await setup();
    const own = positions(turning);
    // the rim is round about the centre, and the hub lies behind it
    const middle = new Box3().setFromPoints(own).getCenter(new Vector3()).sub(centre);
    expect(middle.addScaledVector(axis, -middle.dot(axis)).length()).toBeLessThan(5e-3);
    expect(Math.max(...own.map((p) => p.distanceTo(centre)))).toBeCloseTo(WHEEL.radius, 2);
    const merged = interior.meshes.find((m) => m.name === 'interior-merged');
    if (merged === undefined) throw new Error('no merged mesh');
    const still = interiorParts(merged).find((m) => m.name === 'wheel-column');
    if (still === undefined) throw new Error('no column');
    const kept = positions(still).map((p) => p.sub(centre));
    expect(Math.max(...kept.map((p) => p.dot(axis)))).toBeLessThan(-0.08);
    // the stalks reach out of the shroud
    expect(
      Math.max(...kept.map((p) => p.addScaledVector(axis, -p.dot(axis)).length())),
    ).toBeGreaterThan(0.1);
    expect(merged.matrix.equals(new Matrix4())).toBe(true);
  });
});

describe.each(trucks)('lit interior of $id', (spec) => {
  const day = (flags: typeof QUALITY_FLAGS.high) => lookFor(flags, 'day');
  const palette = {} as ScenePalette;

  it('wears the lit node material and takes the sun shadow on High, casting none', async () => {
    const interior = createGlbInterior(spec);
    interior.attach(await glb(spec.id));
    interior.setLook(day(QUALITY_FLAGS.high));
    expect(interior.material).toBeInstanceOf(InteriorNodeMaterial);
    expect(interior.meshes.length).toBeGreaterThan(0);
    for (const mesh of interior.meshes) {
      expect(mesh.material, mesh.name).toBe(interior.material);
      expect(mesh.receiveShadow, mesh.name).toBe(true);
      expect(mesh.castShadow, mesh.name).toBe(false);
    }
  });

  it('is lit only while the preset lights the perspective views, and receives only while the sun casts', async () => {
    const interior = createGlbInterior(spec);
    interior.attach(await glb(spec.id));
    const unlit = { ...QUALITY_FLAGS.high, perspectiveLighting: false, sunShadow: false };
    interior.setLook(day(unlit));
    expect(interior.material).toBeInstanceOf(InteriorLambertMaterial);
    expect(interior.meshes.every((m) => !m.receiveShadow)).toBe(true);
    interior.setLook(day({ ...QUALITY_FLAGS.high, sunShadow: false }));
    expect(interior.material).toBeInstanceOf(InteriorNodeMaterial);
    expect(interior.meshes.every((m) => !m.receiveShadow)).toBe(true);
    interior.setLook(day(QUALITY_FLAGS.high));
    expect(interior.meshes.every((m) => m.receiveShadow)).toBe(true);
    interior.setLook(day(QUALITY_FLAGS.balanced));
    expect(interior.material).toBeInstanceOf(InteriorLambertMaterial);
    expect(interior.meshes.every((m) => !m.receiveShadow)).toBe(true);
  });

  it('builds the grain into the program only where the preset grains, and rebuilds when that changes', async () => {
    const interior = createGlbInterior(spec);
    interior.attach(await glb(spec.id));
    const grainOf = (flags: typeof QUALITY_FLAGS.high): boolean => {
      interior.setLook(day(flags));
      const { material } = interior;
      if (!(
        material instanceof InteriorNodeMaterial || material instanceof InteriorLambertMaterial
      )) {
        throw new Error('not a lit interior material');
      }
      expect(interior.meshes.every((m) => m.material === material)).toBe(true);
      return material.grained;
    };
    expect(grainOf(QUALITY_FLAGS.high)).toBe(true);
    expect(grainOf({ ...QUALITY_FLAGS.high, interiorGrain: false })).toBe(false);
    expect(grainOf(QUALITY_FLAGS.balanced)).toBe(false);
    expect(grainOf({ ...QUALITY_FLAGS.balanced, interiorGrain: true })).toBe(true);
  });

  it('multiplies the unlit interior, glb and flat overlay, by the backlit night ambient and by 1 by day', async () => {
    const dim = NIGHT_TINT.map((t) => t * NIGHT_AMBIENT * INTERIOR_BACKLIGHT);
    const flatColour = (i: { flat: { object: Group } }): number[] => {
      const colours = new Set<string>();
      i.flat.object.traverse((o) => {
        const m = (o as { material?: unknown }).material;
        if (m instanceof MeshBasicMaterial) {
          colours.add(m.color.toArray().join());
        }
      });
      expect(colours.size).toBe(1);
      return [...colours][0]?.split(',').map(Number) ?? [];
    };
    const unlit = createGlbInterior(spec);
    const failing = {
      verdict: () => 'failed',
      onChange: () => () => undefined,
    } as unknown as InteriorCheck;
    const plain = createGlbInterior(spec, { check: failing });
    plain.attach(await glb(spec.id));
    for (const [mode, want] of [
      ['night', dim],
      ['day', [1, 1, 1]],
    ] as const) {
      unlit.setLook(lookFor(QUALITY_FLAGS.balanced, mode));
      plain.setLook(lookFor(QUALITY_FLAGS.balanced, mode));
      const { material } = plain;
      if (!(material instanceof MeshBasicMaterial)) throw new Error('not the plain material');
      const glbColour = material.color.toArray();
      want.forEach((w, i) => {
        expect(flatColour(unlit)[i], `flat ${mode}`).toBeCloseTo(w, 6);
        expect(glbColour[i], `plain ${mode}`).toBeCloseTo(w, 6);
      });
    }
  });

  describe('with the vehicles sky map', () => {
    const map = new DataTexture(new Uint8Array(4), 1, 1);
    const setup = (verdict: InteriorVerdict | null) => {
      let ready: DataTexture | null = null;
      const listeners = new Set<() => void>();
      const env = {
        texture: () => ready,
        onChange: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      } as unknown as VehicleEnvironment;
      let state: InteriorVerdict = verdict ?? 'ok';
      const perMap = new Map<Texture, InteriorVerdict>();
      const checkListeners = new Set<() => void>();
      const check: InteriorCheck = {
        attach: () => undefined,
        verdict: (m) => (m === null ? undefined : perMap.get(m)) ?? state,
        onChange: (listener) => {
          checkListeners.add(listener);
          return () => checkListeners.delete(listener);
        },
        dispose: () => undefined,
      };
      return {
        env,
        check,
        listeners,
        checkListeners,
        deliver: (next: DataTexture = map) => {
          ready = next;
          listeners.forEach((listener) => listener());
        },
        settle: (next: InteriorVerdict, only?: Texture) => {
          if (only === undefined) state = next;
          else perMap.set(only, next);
          checkListeners.forEach((listener) => listener());
        },
      };
    };
    const lit = (interior: { material: unknown }): boolean =>
      interior.material instanceof InteriorNodeMaterial;
    const mapOf = (interior: { material: unknown }): unknown =>
      interior.material instanceof InteriorNodeMaterial ? interior.material.envMap : undefined;

    it('stays plain until the map is ready and has built the shader, then wears it on its own material', async () => {
      const t = setup('pending');
      const interior = createGlbInterior(spec, { env: t.env, palette, check: t.check });
      interior.attach(await glb(spec.id));
      interior.setLook(day(QUALITY_FLAGS.high));
      expect(lit(interior)).toBe(false);
      t.deliver();
      expect(lit(interior), 'checking').toBe(false);
      expect(interior.meshes.every((m) => !m.receiveShadow)).toBe(true);
      t.settle('ok');
      expect(lit(interior)).toBe(true);
      expect(mapOf(interior)).toBe(map);
      expect(interior.meshes.every((m) => m.receiveShadow)).toBe(true);
      interior.dispose();
      expect(t.listeners.size + t.checkListeners.size).toBe(0);
    });

    it('stays lit without a map while a new program is checked, and falls back only if it fails', async () => {
      const other = new DataTexture(new Uint8Array(16), 2, 2);
      const run = async (settleAs: InteriorVerdict) => {
        const t = setup('ok');
        const interior = createGlbInterior(spec, { env: t.env, palette, check: t.check });
        interior.attach(await glb(spec.id));
        interior.setLook(day(QUALITY_FLAGS.high));
        t.deliver();
        expect(mapOf(interior)).toBe(map);
        t.settle('pending', other);
        t.deliver(other);
        expect(lit(interior), 'checking').toBe(true);
        expect(mapOf(interior)).toBeNull();
        expect(interior.meshes.every((m) => m.receiveShadow)).toBe(true);
        t.settle(settleAs, other);
        return interior;
      };
      const ok = await run('ok');
      expect(mapOf(ok)).toBe(other);
      const failed = await run('failed');
      expect(lit(failed)).toBe(false);
      expect(failed.meshes.every((m) => !m.receiveShadow)).toBe(true);
    });

    it('falls back to the plain interior where the shader fails, leaving the grade and sun on', async () => {
      const t = setup('pending');
      const interior = createGlbInterior(spec, { env: t.env, palette, check: t.check });
      interior.attach(await glb(spec.id));
      interior.setLook(day(QUALITY_FLAGS.high));
      t.deliver();
      t.settle('failed');
      expect(interior.material).toBeInstanceOf(MeshBasicMaterial);
      expect(
        interior.meshes.every((m) => m.material === interior.material && !m.receiveShadow),
      ).toBe(true);
      expect(gradeDisabled()).toBe(false);
      expect(interior.flat.object.visible).toBe(false);
      expect(interior.drawn).toBe(true);
    });
  });
});

describe.each(trucks)('Balanced interior of $id', (spec) => {
  const balanced = lookFor(QUALITY_FLAGS.balanced, 'day');
  const checkOf = (state: () => InteriorVerdict) => {
    const asked: (Texture | null)[] = [];
    const listeners = new Set<() => void>();
    const check = {
      attach: () => undefined,
      verdict: (m: Texture | null) => {
        asked.push(m);
        return state();
      },
      onChange: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      dispose: () => undefined,
    } as InteriorCheck;
    return { check, asked, settle: () => listeners.forEach((listener) => listener()) };
  };

  it('stays plain while the Lambert shader is checked and where it fails, and wears it once it builds', async () => {
    let state: InteriorVerdict = 'pending';
    const t = checkOf(() => state);
    const interior = createGlbInterior(spec, { check: t.check });
    interior.attach(await glb(spec.id));
    interior.setLook(balanced);
    expect(interior.material).toBeInstanceOf(MeshBasicMaterial);
    expect(interior.drawn).toBe(true);
    state = 'ok';
    t.settle();
    expect(interior.material).toBeInstanceOf(InteriorLambertMaterial);
    expect(interior.meshes.every((m) => m.material === interior.material)).toBe(true);
    state = 'failed';
    t.settle();
    expect(interior.material).toBeInstanceOf(MeshBasicMaterial);
    expect(interior.drawn).toBe(true);
    // the Balanced program has no sky map
    expect(new Set(t.asked)).toEqual(new Set([null]));
  });

  it('asks for no program on Low', async () => {
    const t = checkOf(() => 'ok');
    const interior = createGlbInterior(spec, { check: t.check });
    interior.attach(await glb(spec.id));
    interior.setLook(lookFor(QUALITY_FLAGS.low, 'day'));
    expect(t.asked).toEqual([]);
  });
});

describe('the interior check', () => {
  const gpu = (): WebGPURenderer => ({ getContext: () => null }) as unknown as WebGPURenderer;
  const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
  /** Maps of one size share a program. */
  const map = (size = 1): Texture => new DataTexture(new Uint8Array(4 * size * size), size, size);

  it('is pending without a renderer, then checks a program once on the attached one', async () => {
    const compiles = vi.fn(() => Promise.resolve(true));
    const check = createInteriorCheck(compiles);
    const a = map();
    expect(check.verdict(a, true)).toBe('pending');
    expect(compiles).not.toHaveBeenCalled();
    const first = gpu();
    check.attach(first);
    const changed = vi.fn();
    check.onChange(changed);
    expect(check.verdict(a, true)).toBe('pending');
    expect(check.verdict(a, true)).toBe('pending');
    await settled();
    expect(compiles).toHaveBeenCalledTimes(1);
    expect(compiles).toHaveBeenCalledWith(first, a, true);
    expect(check.verdict(a, true)).toBe('ok');
    expect(changed).toHaveBeenCalledOnce();
    // another map of the same program needs no check: the HDRI sky replacing the analytic one
    expect(check.verdict(map(), true)).toBe('ok');
    expect(compiles).toHaveBeenCalledTimes(1);
    expect(check.verdict(map(2), true)).toBe('pending');
    expect(compiles).toHaveBeenCalledTimes(2);
  });

  it('fails a map whose shader did not build or threw, and drops every verdict with a new renderer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const compiles = vi
      .fn<(g: WebGPURenderer, m: Texture | null, grained: boolean) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('node graph'))
      .mockResolvedValue(true);
    const check = createInteriorCheck(compiles);
    check.attach(gpu());
    const [a, b] = [map(1), map(2)];
    check.verdict(a, true);
    check.verdict(b, true);
    await settled();
    expect([check.verdict(a, true), check.verdict(b, true)]).toEqual(['failed', 'failed']);
    check.attach(gpu());
    expect(check.verdict(a, true)).toBe('pending');
    await settled();
    expect(check.verdict(a, true)).toBe('ok');
    warn.mockRestore();
  });

  it('checks the grained and the plain program of one map apart', async () => {
    const compiles = vi.fn((_g: WebGPURenderer, _m: Texture | null, grained: boolean) =>
      Promise.resolve(!grained),
    );
    const check = createInteriorCheck(compiles);
    check.attach(gpu());
    for (const m of [map(), null]) {
      check.verdict(m, true);
      check.verdict(m, false);
    }
    await settled();
    expect(compiles).toHaveBeenCalledTimes(4);
    for (const m of [map(), null]) {
      expect([check.verdict(m, true), check.verdict(m, false)]).toEqual(['failed', 'ok']);
    }
  });

  it('ignores a verdict that arrives for a renderer that has been replaced', async () => {
    let finish: (ok: boolean) => void = () => undefined;
    const compiles = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    const check = createInteriorCheck(compiles);
    check.attach(gpu());
    const a = map();
    check.verdict(a, true);
    check.attach(gpu());
    finish(false);
    await settled();
    expect(check.verdict(a, true)).toBe('pending');
  });
});

describe.each(trucks)('interior surfaces of $id', (spec) => {
  it('lays every drawn triangle on a source face of its own surface, and covers every source face', async () => {
    const interior = createGlbInterior(spec);
    interior.attach(await glb(spec.id));
    // in the glb's frame (x, z, -y); a face counter-clockwise, by Newell's normal
    type Face = { surface: number; corners: Vector3[]; normal: Vector3; area: number };
    const faceOf = (surface: number, corners: Vector3[]): Face => {
      const sum = corners.reduce(
        (n, p, i) => n.add(p.clone().cross(corners[(i + 1) % corners.length] as Vector3)),
        new Vector3(),
      );
      return { surface, corners, area: sum.length() / 2, normal: sum.normalize() };
    };
    const faces: Face[] = [];
    for (const solids of Object.values(interiorShellParams(spec).meshes)) {
      for (const { verts, faces: own, surface } of solids) {
        const points = verts.map(([x, y, z]) => new Vector3(x, z, -y));
        for (const face of own) {
          const corners = face.map((i) => points[i] as Vector3);
          faces.push(faceOf(SURFACES.indexOf(surface ?? 'plastic'), corners));
        }
      }
    }
    const NEAR = 1e-3;
    const on = ({ corners, normal }: Face, p: Vector3): boolean =>
      Math.abs(
        p
          .clone()
          .sub(corners[0] as Vector3)
          .dot(normal),
      ) < NEAR &&
      corners.every((c, i) => {
        const edge = (corners[(i + 1) % corners.length] as Vector3).clone().sub(c);
        const length = edge.length();
        return length === 0 || edge.cross(p.clone().sub(c)).dot(normal) / length > -NEAR;
      });
    const CELL = 0.25;
    const cellKey = (x: number, y: number, z: number): string => `${x},${y},${z}`;
    const cellsOf = (list: readonly Face[]): ((p: Vector3) => Face[]) => {
      const cells = new Map<string, Face[]>();
      for (const face of list) {
        const box = new Box3().setFromPoints(face.corners).expandByScalar(NEAR);
        const [lo, hi] = [box.min, box.max].map((v) => v.clone().divideScalar(CELL).floor());
        if (lo === undefined || hi === undefined) continue;
        for (let x = lo.x; x <= hi.x; x++)
          for (let y = lo.y; y <= hi.y; y++)
            for (let z = lo.z; z <= hi.z; z++) {
              const k = cellKey(x, y, z);
              cells.set(k, [...(cells.get(k) ?? []), face]);
            }
      }
      return (p: Vector3): Face[] => {
        const at = p.clone().divideScalar(CELL).floor();
        return cells.get(cellKey(at.x, at.y, at.z)) ?? [];
      };
    };
    const sources = cellsOf(faces);
    const want: number[] = [];
    for (const { surface, area } of faces) want[surface] = (want[surface] ?? 0) + area;
    const got: number[] = [];
    const misses: string[] = [];
    const drawn: Face[] = [];
    for (const mesh of interior.meshes) {
      const index = mesh.geometry.getIndex();
      const surfaces = mesh.geometry.getAttribute(SURFACE_ATTRIBUTE);
      const position = mesh.geometry.getAttribute('position');
      if (index === null) throw new Error('no index');
      for (let i = 0; i < index.count; i += 3) {
        const own = [0, 1, 2].map((k) => surfaces.getX(index.getX(i + k)));
        expect(new Set(own).size).toBe(1);
        const surface = own[0] as number;
        const triangle = faceOf(
          surface,
          [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(position, index.getX(i + k))),
        );
        drawn.push(triangle);
        got[surface] = (got[surface] ?? 0) + triangle.area;
        const [a, b, c] = triangle.corners as [Vector3, Vector3, Vector3];
        const centroid = a.clone().add(b).add(c).divideScalar(3);
        if (!sources(centroid).some((f) => f.surface === surface && on(f, centroid))) {
          misses.push(`${mesh.name} triangle ${String(i / 3)} (${String(SURFACES[surface])})`);
        }
      }
    }
    expect(misses.slice(0, 5), `${String(misses.length)} misplaced`).toEqual([]);
    // the other way: a point inside each fan triangle of a source face lies on a drawn triangle of its
    // surface facing its way, so no face is lost, however small
    const shown = cellsOf(drawn);
    const lost: string[] = [];
    faces.forEach(({ surface, corners, normal }, n) => {
      const [first, ...rest] = corners as [Vector3, ...Vector3[]];
      for (let k = 0; k + 1 < rest.length; k++) {
        const p = first
          .clone()
          .add(rest[k] as Vector3)
          .add(rest[k + 1] as Vector3)
          .divideScalar(3);
        if (!shown(p).some((t) => t.surface === surface && t.normal.dot(normal) > 0 && on(t, p))) {
          lost.push(`face ${String(n)} (${String(SURFACES[surface])}) fan ${String(k)}`);
        }
      }
    });
    expect(lost.slice(0, 5), `${String(lost.length)} uncovered`).toEqual([]);
    // the glb's positions are quantised: a share of each surface's area, and a floor for the small ones
    SURFACES.forEach((name, i) => {
      const area = want[i] ?? 0;
      expect(Math.abs((got[i] ?? 0) - area), name).toBeLessThan(area * 2e-3 + 1e-4);
    });
    // every surface the params know is in the glb, so none collapses into another
    expect(want.filter((n) => n > 0)).toHaveLength(SURFACES.length);
  });

  it('glows at night only, on the lit and the Lambert material alike', async () => {
    const interior = createGlbInterior(spec);
    interior.attach(await glb(spec.id));
    for (const flags of [QUALITY_FLAGS.high, QUALITY_FLAGS.balanced]) {
      for (const mode of ['day', 'night'] as const) {
        interior.setLook(lookFor(flags, mode));
        const { material } = interior;
        if (!(
          material instanceof InteriorNodeMaterial || material instanceof InteriorLambertMaterial
        )) {
          throw new Error('not a lit interior material');
        }
        expect(material.glow.value, `${mode} ${material.type}`).toBe(
          mode === 'night' ? NIGHT_GLOW : 0,
        );
      }
    }
    expect(NIGHT_GLOW).toBeGreaterThan(0);
  });
});

describe.each(trucks)('ambient occlusion of $id', (spec) => {
  it('shades the interior from the glb, but never what glows or the wheel that turns', async () => {
    const interior = createGlbInterior(spec);
    interior.attach(await glb(spec.id));
    const wrong: string[] = [];
    let [shaded, total] = [0, 0];
    for (const mesh of interior.meshes) {
      const occlusion = mesh.geometry.getAttribute(OCCLUSION_ATTRIBUTE);
      const surfaces = mesh.geometry.getAttribute(SURFACE_ATTRIBUTE);
      for (let i = 0; i < occlusion.count; i++) {
        const ao = occlusion.getX(i);
        const surface = SURFACES[surfaces.getX(i)] ?? 'plastic';
        const open = mesh.name === 'wheel' || !takesOcclusion(surface);
        if (ao < 0 || ao > 1 || (open && ao !== 1)) {
          wrong.push(`${mesh.name} ${surface} ${String(ao)}`);
        }
        total++;
        if (ao < 0.8) shaded++;
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(shaded / total).toBeGreaterThan(0.1);
    expect(takesOcclusion('glow') || takesOcclusion('telltale')).toBe(false);
  });
});
