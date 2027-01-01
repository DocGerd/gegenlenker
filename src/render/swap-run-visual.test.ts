import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Box3, type Color, Matrix4, Mesh, type Object3D, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { LightingMode, ScenePalette } from '../contracts/render';
import type { ChassisHeight, SimSnapshot, SwapState } from '../contracts/sim';
import { createSimulation } from '../sim/simulation';
import { truckById, turntableTrailerById } from '../vehicles/registry';
import { resolveCombination } from '../vehicles/resolve';
import { swapParamsOf } from '../vehicles/swap-body';
import { type AnyTrailerShell, parseAnyTrailerShell, type Shells } from './glb-shells';
import { lookFor } from './look';
import { KEYS, nightPalette } from './palette';
import { QUALITY_FLAGS } from './quality';
import { AIDS_LAYER, PERSPECTIVE_LAYER, type VehicleVisual } from './seams';
import { proceduralSwapBody } from './swap-body-visual';
import { trailerFrame } from './trailer-dims';
import { HINGE_NAME, proceduralTrailer, SHADOW_NAME } from './vehicle-visual';

const palette = Object.fromEntries(
  Object.keys(KEYS).map((k, i) => [k, 0x010101 * (i + 1)]),
) as ScenePalette;
const spec = turntableTrailerById('krone-azw-18');
const f = trailerFrame(spec);
const found = swapParamsOf('krone-azw-18');
if (found === null) throw new Error('the Krone carries no swap body');
const swap = found;
const PRESETS = ['low', 'balanced', 'high'] as const;
type Preset = (typeof PRESETS)[number];

const base = createSimulation(
  resolveCombination(truckById('man-le-18-280'), spec),
  { truck: { x: 0, y: 0, heading: 0 } },
  () => null,
).snapshot();
const BODY = { x: 30, y: -4, heading: Math.PI / 2 };
const at = (over: Partial<SwapState>): SimSnapshot => ({
  ...base,
  swap: {
    body: { ...base.trailerRear, heading: base.trailer.heading },
    carried: true,
    under: false,
    seated: false,
    height: 'ride',
    locked: true,
    legsDown: false,
    clear: 0,
    strike: null,
    next: null,
    faults: {} as SwapState['faults'],
    ...over,
  },
});
const STANDING = { carried: false, legsDown: true, locked: false, body: BODY } as const;
const lift = (height: ChassisHeight): number => swap.heights[height] - swap.heights.ride;

/** What a camera that sees the default layer and `layer` draws below `root`, blob shadows aside. */
function seen(root: Object3D, layer: number): Mesh[] {
  const out: Mesh[] = [];
  root.traverseVisible((o) => {
    if (o instanceof Mesh && o.name !== SHADOW_NAME && (o.layers.mask & ((1 << layer) | 1)) !== 0)
      out.push(o as Mesh);
  });
  return out;
}

/** The corners of `mesh` in `frame` (x forward, y up, z right). */
function pointsIn(mesh: Mesh, frame: Matrix4): Vector3[] {
  mesh.updateWorldMatrix(true, false);
  const to = frame.clone().invert().multiply(mesh.matrixWorld);
  const position = mesh.geometry.getAttribute('position');
  return Array.from({ length: position.count }, (_, i) =>
    new Vector3().fromBufferAttribute(position, i).applyMatrix4(to),
  );
}
const boxOf = (mesh: Mesh, frame = new Matrix4()): Box3 =>
  new Box3().setFromPoints(pointsIn(mesh, frame));

/** Every mesh the top-down camera draws, as it draws it. */
const tokenOf = (visual: VehicleVisual) =>
  seen(visual.object, AIDS_LAYER).map((m) => ({
    box: boxOf(m),
    order: m.renderOrder,
    colour: (m.material as unknown as { color: Color }).color.getHex(),
  }));

function bodyVisual(preset: Preset = 'high', mode: LightingMode = 'day'): VehicleVisual {
  const visual = proceduralSwapBody(spec, palette, undefined, swap);
  if (visual === null) throw new Error('no swap body');
  visual.setLook(lookFor(QUALITY_FLAGS[preset], mode));
  return visual;
}
function bodyMesh(visual: VehicleVisual): Mesh {
  const [mesh, ...rest] = seen(visual.object, PERSPECTIVE_LAYER);
  if (mesh === undefined || rest.length > 0) throw new Error('the body is not one mesh');
  return mesh;
}

describe('the swap body of a swap run', () => {
  it.each(['low', 'ride', 'high'] as const)('rides on the carrier at %s', (height) => {
    const visual = bodyVisual();
    visual.update(at({ height }));
    const box = boxOf(bodyMesh(visual));
    expect(box.min.x).toBeCloseTo(base.trailerRear.x, 4);
    expect(box.max.y).toBeCloseTo(f.deck + lift(height) + f.bodyHeight, 4);
    visual.dispose();
  });

  it('stands where the snapshot says, on legs that reach the ground and leave the carrier its gap', () => {
    const visual = bodyVisual();
    visual.update(at(STANDING));
    const mesh = bodyMesh(visual);
    const world = boxOf(mesh);
    expect(world.min.y).toBeCloseTo(0, 4);
    expect(world.max.y).toBeCloseTo(swap.standHeight + f.bodyHeight, 4);
    // heading north: body x runs along world y, which is -z in three space
    expect(world.max.z).toBeCloseTo(-BODY.y, 4);
    expect(world.min.z).toBeCloseTo(-(BODY.y + swap.length), 4);
    expect((world.min.x + world.max.x) / 2).toBeCloseTo(BODY.x, 4);

    const legs = pointsIn(mesh, visual.object.matrixWorld).filter(
      (p) => p.y < swap.standHeight - 0.01,
    );
    const reach = legs.map((p) => Math.abs(p.z));
    expect(Math.min(...reach)).toBeCloseTo(swap.legGap / 2, 4);
    expect(Math.max(...reach)).toBeCloseTo(swap.legGap / 2 + swap.legSize, 4);
    const feet = legs.filter((p) => p.y < 1e-3);
    for (const x of [swap.legInset, swap.length - swap.legInset])
      for (const side of [-1, 1])
        expect(feet.some((p) => Math.abs(p.x - x) < 0.2 && p.z * side > 0)).toBe(true);
    visual.dispose();
  });

  it('lifts the legs off the ground with the chassis, then folds them under its floor', () => {
    const visual = bodyVisual();
    visual.update(at({ legsDown: true, height: 'high' }));
    expect(boxOf(bodyMesh(visual)).min.y).toBeCloseTo(f.deck + lift('high') - swap.standHeight, 4);
    visual.update(at({ legsDown: false }));
    expect(boxOf(bodyMesh(visual)).min.y).toBeGreaterThan(f.deck - 0.2);
    visual.dispose();
  });

  it.each(['day', 'night'] as const)('draws one top-down token on every preset by %s', (mode) => {
    const [low, ...others] = PRESETS.map((preset) => {
      const visual = bodyVisual(preset, mode);
      visual.update(at(STANDING));
      const token = tokenOf(visual);
      visual.dispose();
      return token;
    });
    const { body, parked } = mode === 'night' ? nightPalette(palette) : palette;
    const colours = low?.map((t) => t.colour);
    expect(colours).toContain(parked);
    expect(colours).not.toContain(body);
    for (const token of others) expect(token).toEqual(low);
  });

  it.each(['day', 'night'] as const)('wears the body token again once carried by %s', (mode) => {
    const visual = bodyVisual('low', mode);
    visual.update(at(STANDING));
    visual.update(at({}));
    const { body } = mode === 'night' ? nightPalette(palette) : palette;
    expect(tokenOf(visual).map((t) => t.colour)).toEqual([body]);
    visual.dispose();
  });

  it('shows the legs while they are down and the guide until the trailer is at the stop', () => {
    const visual = bodyVisual();
    const count = (over: Partial<SwapState>): number => {
      visual.update(at(over));
      return tokenOf(visual).length;
    };
    const folded = count({});
    const down = count({ legsDown: true });
    expect(down).toBeGreaterThan(folded);
    expect(count({ ...STANDING, under: true })).toBeGreaterThan(down);
    expect(count({ ...STANDING, under: true, seated: true })).toBe(down);
    expect(count({})).toBe(folded);
    visual.dispose();
  });
});

async function krone(): Promise<Shells<AnyTrailerShell>> {
  const bytes = readFileSync(join(import.meta.dirname, 'assets/krone-azw-18-trailer.glb'));
  const shell = await parseAnyTrailerShell(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
  return {
    setEnabled: () => undefined,
    attached: () => undefined,
    onLoaded: (_key, cb) => {
      cb(shell);
      return () => undefined;
    },
  };
}

describe.each(['procedural', 'shell'] as const)('the bare carrier, %s', (kind) => {
  const make = async (preset: Preset): Promise<VehicleVisual> => {
    const shells = kind === 'shell' ? await krone() : undefined;
    const visual = proceduralTrailer(spec, palette, shells, undefined, swap);
    visual.setLook(lookFor(QUALITY_FLAGS[preset], 'day'));
    return visual;
  };
  const boxes = (visual: VehicleVisual): Box3[] =>
    seen(visual.object, PERSPECTIVE_LAYER).map((m) => boxOf(m));

  it('moves its chassis by the height, with the tyres on the road and the eye in the jaw', async () => {
    const visual = await make('balanced');
    const measure = (height: ChassisHeight) => {
      visual.update(at({ ...STANDING, height }));
      const all = boxes(visual);
      const hinge = visual.object.getObjectByName(HINGE_NAME);
      if (hinge === undefined) throw new Error('no hinge');
      hinge.updateWorldMatrix(true, false);
      const pivot = new Vector3().setFromMatrixPosition(hinge.matrixWorld);
      return {
        top: Math.max(...all.map((b) => b.max.y)),
        ground: Math.min(...all.map((b) => b.min.y)),
        eye: pivot.y + Math.tan(hinge.rotation.z) * (f.a.eye.x - f.kink),
      };
    };
    const ride = measure('ride');
    for (const height of ['low', 'high'] as const) {
      const now = measure(height);
      expect(now.top - ride.top).toBeCloseTo(lift(height), 4);
      expect(now.ground).toBeCloseTo(ride.ground, 4);
      expect(now.eye).toBeCloseTo(ride.eye, 2);
    }
    visual.dispose();
  });

  it.each(PRESETS)('fits between the legs at %s', async (preset) => {
    const visual = await make(preset);
    visual.update(at(STANDING));
    const trailer = visual.object.children[1];
    if (trailer === undefined) throw new Error('no trailer group');
    trailer.updateWorldMatrix(true, false);
    const solid = seen(trailer, PERSPECTIVE_LAYER).filter((m) => m.castShadow || m.receiveShadow);
    expect(solid.length).toBeGreaterThan(0);
    for (const mesh of solid) {
      const { min, max } = boxOf(mesh, trailer.matrixWorld);
      expect(Math.max(-min.z, max.z)).toBeLessThan(swap.legGap / 2);
    }
    visual.dispose();
  });

  it('draws one top-down token on every preset, outlined only while the body is off', async () => {
    const [low, ...others] = await Promise.all(
      PRESETS.map(async (preset) => {
        const visual = await make(preset);
        visual.update(at({}));
        const carried = tokenOf(visual).length;
        visual.update(at(STANDING));
        const bare = tokenOf(visual);
        visual.dispose();
        expect(bare.length).toBeGreaterThan(carried);
        return bare;
      }),
    );
    for (const token of others) expect(token).toEqual(low);
  });
});
