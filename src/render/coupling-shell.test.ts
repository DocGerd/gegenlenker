import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Box3, Layers, Mesh, type Object3D, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { ScenePalette } from '../contracts/render';
import type { SimSnapshot } from '../contracts/sim';
import { TRAILER_IDS, TRUCK_IDS } from '../contracts/vehicle';
import { createSimulation } from '../sim/simulation';
import { truckAnchors } from '../vehicles/anchors';
import { trailerById, truckById } from '../vehicles/registry';
import { resolveCombination } from '../vehicles/resolve';
import { FRAME_TOP } from './cab-dims';
import {
  BOLT_LIFT,
  COUPLING_SWIVEL_LIMIT,
  couplingShellParams,
  LEVER_PIVOT,
  LEVER_SWING,
} from './coupling-dims';
import { type CouplingShell, couplingShellFrom, parseMeshes, type Shells } from './glb-shells';
import { lookFor } from './look';
import { createMirror } from './mirror';
import { KEYS } from './palette';
import { QUALITY_FLAGS } from './quality';
import {
  AIDS_LAYER,
  CHASE_LAYERS,
  COCKPIT_LAYERS,
  EINWEISER_LAYERS,
  enableLayers,
  PERSPECTIVE_LAYER,
  TOP_DOWN_LAYERS,
} from './seams';
import { COUPLING_NAMES, proceduralTruck } from './vehicle-visual';

const palette = Object.fromEntries(Object.keys(KEYS).map((k) => [k, 0x808080])) as ScenePalette;
const params = couplingShellParams();
/** Meshopt quantisation moves positions by a couple of millimetres. */
const TOLERANCE = 5e-3;

const load = async (): Promise<CouplingShell> => {
  const bytes = readFileSync(join(import.meta.dirname, 'assets/coupling.glb'));
  const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return couplingShellFrom(await parseMeshes(data));
};

/** Body-frame box of a node: three's (x, y, z) back to (x, -z, y). */
function bodyBox(mesh: Mesh): { x: [number, number]; y: [number, number]; z: [number, number] } {
  const b = new Box3().setFromBufferAttribute(mesh.geometry.getAttribute('position') as never);
  b.applyMatrix4(mesh.matrixWorld);
  return { x: [b.min.x, b.max.x], y: [-b.max.z, -b.min.z], z: [b.min.y, b.max.y] };
}

/** Body-frame points of a node. */
function bodyPoints(mesh: Mesh): Vector3[] {
  const p = mesh.geometry.getAttribute('position');
  const out: Vector3[] = [];
  for (let i = 0; i < p.count; i++) {
    const v = new Vector3().fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
    out.push(new Vector3(v.x, -v.z, v.y));
  }
  return out;
}

describe('coupling asset', () => {
  it('opens the funnel to the mouth the trucks share, its lip the lip-to-pin distance behind the pin', async () => {
    const { housing } = await load();
    const { mouth } = params;
    const lip = bodyPoints(housing.mesh).filter((v) => Math.abs(v.x + mouth.depth) < TOLERANCE);
    // the lip's inner corners sit on the mouth's edges: nothing of the housing stands further back
    expect(bodyBox(housing.mesh).x[0]).toBeCloseTo(-mouth.depth, 2);
    const inner = lip.filter(
      (v) =>
        Math.abs(v.y) <= mouth.width / 2 + TOLERANCE &&
        Math.abs(v.z) <= mouth.height / 2 + TOLERANCE,
    );
    expect(Math.max(...inner.map((v) => Math.abs(v.y)))).toBeCloseTo(mouth.width / 2, 2);
    expect(Math.max(...inner.map((v) => Math.abs(v.z)))).toBeCloseTo(mouth.height / 2, 2);
  });

  it('keeps every eye clear of the slot while the bolt is lifted, and closes it with the bolt down', async () => {
    const { bolt } = await load();
    const foot = bodyBox(bolt.mesh).z[0];
    const thickest = Math.max(
      ...TRAILER_IDS.map((id) => trailerById(id).eye.thickness.value / 2000),
    );
    expect(foot).toBeLessThan(-thickest);
    expect(foot + BOLT_LIFT).toBeGreaterThan(thickest);
    const { y } = bodyBox(bolt.mesh);
    expect(Math.max(-y[0], y[1])).toBeLessThan(params.slot.halfWidth);
  });

  it('hangs the lever on its pivot and keeps every part under the frame top, the lever swung or not', async () => {
    const { housing, lever } = await load();
    const hub = bodyBox(lever.mesh);
    for (const [axis, at] of [
      ['x', LEVER_PIVOT.x],
      ['y', LEVER_PIVOT.y],
      ['z', LEVER_PIVOT.z],
    ] as const) {
      expect(hub[axis][0]).toBeLessThan(at);
      expect(hub[axis][1]).toBeGreaterThan(at);
    }
    const swung = bodyPoints(lever.mesh).map((v) => {
      const [dx, dz] = [v.x - LEVER_PIVOT.x, v.z - LEVER_PIVOT.z];
      return LEVER_PIVOT.z + dx * Math.sin(LEVER_SWING) + dz * Math.cos(LEVER_SWING);
    });
    const jaw = truckAnchors(truckById(TRUCK_IDS[0])).coupling.z;
    const top = FRAME_TOP - jaw + TOLERANCE;
    expect(Math.max(...swung)).toBeLessThan(top);
    for (const mesh of [housing.mesh, lever.mesh]) expect(bodyBox(mesh).z[1]).toBeLessThan(top);
  });
});

const camera = (ids: readonly number[]): Layers => {
  const layers = new Layers();
  enableLayers(layers, ids);
  return layers;
};
const sees = {
  cockpit: camera(COCKPIT_LAYERS),
  chase: camera(CHASE_LAYERS),
  einweiser: camera(EINWEISER_LAYERS),
  topDown: camera(TOP_DOWN_LAYERS),
  mirror: createMirror().camera.layers,
};

const meshesIn = (root: Object3D): Mesh[] => {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof Mesh) out.push(o as Mesh);
  });
  return out;
};
const seenBy = (root: Object3D, layers: Layers): Mesh[] =>
  meshesIn(root).filter((m) => m.visible && layers.test(m.layers));
/** The visible meshes only the top-down camera draws. */
const topDownOnly = (root: Object3D): number =>
  meshesIn(root).filter((m) => m.visible && m.layers.mask === 1 << AIDS_LAYER).length;
/** What the meshes draw, as their sorted vertex positions: the same ground whichever mesh carries it. */
const drawnPoints = (meshes: readonly Mesh[]): string[] =>
  meshes
    .flatMap((m) => {
      const p = m.geometry.getAttribute('position');
      return Array.from({ length: p.count }, (_, i) =>
        [p.getX(i), p.getY(i), p.getZ(i)].map((c) => c.toFixed(4)).join(' '),
      );
    })
    .sort();

/** A coupling shell that applies on demand, so a test sees the truck before and after the swap. */
function deferred(shell: CouplingShell) {
  let pending: (() => void) | null = null;
  const attached: [string, boolean][] = [];
  const coupling: Shells<CouplingShell> = {
    setEnabled: () => undefined,
    attached: (key, on) => attached.push([key, on]),
    onLoaded: (_key, apply) => {
      pending = () => {
        apply(shell);
      };
      return () => undefined;
    },
  };
  const none: Shells = {
    setEnabled: () => undefined,
    attached: () => undefined,
    onLoaded: () => () => undefined,
  };
  return {
    shells: { cab: none, body: none, coupling },
    apply: () => pending?.(),
    attached,
  };
}

const look = (couplingGlb: boolean, night = false) =>
  lookFor({ ...QUALITY_FLAGS.balanced, wheelDetail: false, couplingGlb }, night ? 'night' : 'day');

describe.each(TRUCK_IDS)('coupling swap on %s', (id) => {
  const spec = truckById(id);
  const parts = (root: Object3D) => {
    const mount = root.getObjectByName(COUPLING_NAMES.mount);
    const bolt = root.getObjectByName(COUPLING_NAMES.bolt);
    const lever = root.getObjectByName(COUPLING_NAMES.lever);
    if (mount === undefined || bolt === undefined || lever === undefined)
      throw new Error('no coupling groups');
    return { mount, bolt, lever };
  };

  it('mounts the coupling at the pin, draws it in the perspective views only and leaves top-down unchanged, by day and night', async () => {
    const d = deferred(await load());
    const visual = proceduralTruck(spec, palette, d.shells);
    const { mount } = parts(visual.object);
    const a = truckAnchors(spec);
    expect(mount.position.distanceTo(new Vector3(a.coupling.x, a.coupling.z, -a.coupling.y))).toBe(
      0,
    );
    // loaded while the flag is off: nothing shows until a look asks for it
    d.apply();
    for (const night of [false, true]) {
      visual.setLook(look(false, night));
      const topDownBefore = drawnPoints(seenBy(visual.object, sees.topDown));
      const mirrorBefore = seenBy(visual.object, sees.mirror);
      const topDownOnlyBefore = topDownOnly(visual.object);
      const mirrorPointsBefore = drawnPoints(mirrorBefore).length;
      visual.setLook(look(true, night));
      const added = meshesIn(mount);
      expect(added).toHaveLength(4);
      for (const mesh of added) {
        expect(mesh.layers.mask).toBe(1 << PERSPECTIVE_LAYER);
        for (const view of ['cockpit', 'chase', 'einweiser', 'mirror'] as const)
          expect(sees[view].test(mesh.layers), view).toBe(true);
      }
      expect(drawnPoints(seenBy(visual.object, sees.topDown))).toEqual(topDownBefore);
      // the chassis hands the coupling's box to a top-down token: the perspective views lose its vertices
      const mirrorNow = seenBy(visual.object, sees.mirror).filter((m) => !added.includes(m));
      expect(mirrorNow).toEqual(mirrorBefore);
      expect(drawnPoints(mirrorNow).length).toBeLessThan(mirrorPointsBefore);
      if (!night) expect(topDownOnly(visual.object)).toBe(topDownOnlyBefore + 1);
      visual.setLook(look(false, night));
      expect(meshesIn(mount)).toEqual([]);
      expect(seenBy(visual.object, sees.mirror)).toEqual(mirrorBefore);
    }
    expect(d.attached).toEqual([
      ['coupling', true],
      ['coupling', false],
      ['coupling', true],
      ['coupling', false],
    ]);
    visual.dispose();
  });

  it('casts the mount and housing only and reports the coupling once it shows, clearing it on dispose', async () => {
    const d = deferred(await load());
    const visual = proceduralTruck(spec, palette, d.shells);
    visual.setLook(look(true));
    expect(d.attached).toEqual([]);
    d.apply();
    expect(d.attached).toEqual([['coupling', true]]);
    const { mount, bolt, lever } = parts(visual.object);
    expect(meshesIn(mount).filter((m) => m.castShadow)).toHaveLength(2);
    expect(
      meshesIn(bolt)
        .concat(meshesIn(lever))
        .some((m) => m.castShadow),
    ).toBe(false);
    visual.dispose();
    expect(d.attached).toEqual([
      ['coupling', true],
      ['coupling', false],
    ]);
  });

  it('lifts the bolt and swings the lever while the jaw is open, closed otherwise', async () => {
    const d = deferred(await load());
    const visual = proceduralTruck(spec, palette, d.shells);
    d.apply();
    visual.setLook(look(true));
    const base = createSimulation(
      resolveCombination(spec, trailerById(TRAILER_IDS[0])),
      { truck: { x: 0, y: 0, heading: 0 } },
      () => null,
    ).snapshot();
    const hitch = (jawOpen: boolean): SimSnapshot => ({
      ...base,
      hitch: {
        coupled: !jawOpen,
        eye: base.coupling,
        eyeHeight: truckAnchors(spec).coupling.z,
        jawOpen,
        strike: null,
        couplingSpeed: null,
        checked: false,
        connected: false,
        next: null,
        faults: { unchecked: 0, unconnected: 0 },
      },
    });
    const { bolt, lever } = parts(visual.object);
    visual.update(hitch(true));
    expect(bolt.position.y).toBe(BOLT_LIFT);
    expect(lever.rotation.z).toBe(LEVER_SWING);
    // the swing carries the knob toward the mouth
    lever.updateMatrixWorld(true);
    const knob = new Vector3(0, 0.1, 0).applyMatrix4(lever.matrix);
    expect(knob.x).toBeLessThan(LEVER_PIVOT.x);
    visual.update(hitch(false));
    expect([bolt.position.y, lever.rotation.z]).toEqual([0, 0]);
    visual.update(hitch(true));
    visual.update(base);
    expect([bolt.position.y, lever.rotation.z]).toEqual([0, 0]);
    visual.dispose();
  });

  describe('head swivel', () => {
    const rig = async () => {
      const d = deferred(await load());
      const visual = proceduralTruck(spec, palette, d.shells);
      d.apply();
      visual.setLook(look(true));
      const head = visual.object.getObjectByName(COUPLING_NAMES.head);
      const mount = visual.object.getObjectByName(COUPLING_NAMES.mount);
      if (head === undefined || mount === undefined) throw new Error('no coupling groups');
      const heading = (): number => {
        visual.object.updateMatrixWorld(true);
        const axis = new Vector3(1, 0, 0).transformDirection(head.matrixWorld);
        return Math.atan2(-axis.z, axis.x);
      };
      return { visual, head, mount, heading };
    };
    const coupledSim = (truckHeading: number, couplingAngle: number): SimSnapshot =>
      createSimulation(
        resolveCombination(spec, trailerById(TRAILER_IDS[0])),
        { truck: { x: 0, y: 0, heading: truckHeading }, couplingAngle },
        () => null,
      ).snapshot();
    const hitched = (base: SimSnapshot, coupled: boolean, time: number): SimSnapshot => ({
      ...base,
      time,
      hitch: {
        coupled,
        eye: base.coupling,
        eyeHeight: truckAnchors(spec).coupling.z,
        jawOpen: false,
        strike: null,
        couplingSpeed: null,
        checked: false,
        connected: false,
        next: null,
        faults: { unchecked: 0, unconnected: 0 },
      },
    });

    it('lines the head up with the simulated drawbar in a run without a parked trailer', async () => {
      const { visual, mount, heading } = await rig();
      for (const [truckHeading, couplingAngle] of [
        [0, 0.4],
        [0.3, -0.5],
        [-1, 0.9],
      ] as const) {
        const snapshot = coupledSim(truckHeading, couplingAngle);
        expect(snapshot.hitch).toBeUndefined();
        visual.update(snapshot);
        expect(heading()).toBeCloseTo(snapshot.dolly.heading, 9);
      }
      expect(mount.rotation.y).toBe(0);
      visual.dispose();
    });

    it('clamps at the swivel range and centres uncoupled, the mount staying on the truck', async () => {
      const { visual, head, mount, heading } = await rig();
      const base = coupledSim(0, 0);
      let time = 0;
      const show = (coupled: boolean, couplingAngle: number): void => {
        time += 10;
        visual.update(hitched({ ...base, couplingAngle }, coupled, time));
      };
      show(true, 2);
      expect(heading()).toBeCloseTo(-COUPLING_SWIVEL_LIMIT, 12);
      show(true, -2);
      expect(heading()).toBeCloseTo(COUPLING_SWIVEL_LIMIT, 12);
      show(false, 0.4);
      expect(head.rotation.y).toBe(0);
      expect(mount.rotation.y).toBe(0);
      visual.dispose();
    });

    it('eases the jump where the jaw closes or opens, and follows a swinging drawbar closely', async () => {
      const { visual, head } = await rig();
      const base = coupledSim(0, 0);
      visual.update(hitched(base, false, 0));
      // the jaw closes on a drawbar at 50 degrees: the head turns to it over several frames
      const angle = (50 * Math.PI) / 180;
      const closed = { ...base, couplingAngle: angle };
      visual.update(hitched(closed, true, 1 / 60));
      expect(Math.abs(head.rotation.y)).toBeGreaterThan(0);
      expect(Math.abs(head.rotation.y)).toBeLessThan(angle / 2);
      visual.update(hitched(closed, true, 1));
      expect(head.rotation.y).toBeCloseTo(-angle, 12);
      // a drawbar swinging at 1 rad/s stays within a frame's travel of it
      visual.update(hitched({ ...closed, couplingAngle: angle + 1 / 60 }, true, 1 + 1 / 60));
      expect(head.rotation.y).toBeCloseTo(-angle - 1 / 60, 12);
      // a replay seeking back lands on the state
      visual.update(hitched(base, true, 0));
      expect(head.rotation.y).toBeCloseTo(0, 12);
      visual.dispose();
    });
  });
});
