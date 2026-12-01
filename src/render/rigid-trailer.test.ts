import { Camera, Mesh, Vector3, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { ScenePalette } from '../contracts/render';
import type { SimSnapshot } from '../contracts/sim';
import { TRUCK_IDS, type TruckId } from '../contracts/vehicle';
import { createSimulation } from '../sim/simulation';
import { hingeX, truckAnchors } from '../vehicles/anchors';
import { truckById } from '../vehicles/registry';
import { RIGID_KINDS, rigidParams, rigidSpec } from '../vehicles/rigid-fixture';
import { drawbarGap, trailerLampLight } from './lamp-light';
import { trailerLamps, trailerSideRun } from './lamp-layout';
import { KEYS } from './palette';
import { lookFor } from './look';
import { QUALITY_FLAGS } from './quality';
import { AIDS_LAYER, PERSPECTIVE_LAYER } from './seams';
import { rigidFrame, rigidPitch } from './trailer-dims';
import {
  GLOW_NAME,
  HINGE_NAME,
  proceduralTrailer,
  SHADOW_NAME,
  TILT_NAME,
  TWIN_NAME,
} from './vehicle-visual';

const palette = Object.fromEntries(Object.keys(KEYS).map((k) => [k, 0x808080])) as ScenePalette;

const meshes = (root: Object3D): Mesh[] => {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof Mesh) out.push(o as Mesh);
  });
  return out;
};

const topDown = new Camera();
topDown.layers.enable(AIDS_LAYER);
const perspective = new Camera();
perspective.layers.enable(PERSPECTIVE_LAYER);

const shown = (o: Object3D): boolean => o.visible && (o.parent === null || shown(o.parent));
/** What `camera` draws of `root`. */
const seenBy = (root: Object3D, camera: Camera): Mesh[] =>
  meshes(root).filter((m) => m.layers.test(camera.layers) && shown(m));

const looks = [
  ['day', QUALITY_FLAGS.high],
  ['night', QUALITY_FLAGS.high],
  ['day', QUALITY_FLAGS.balanced],
  ['night', QUALITY_FLAGS.low],
] as const;

const atRest = (kind: (typeof RIGID_KINDS)[number], truck: TruckId = TRUCK_IDS[0]): SimSnapshot =>
  createSimulation(
    rigidParams(truckById(truck), kind),
    { truck: { x: 0, y: 0, heading: 0 } },
    () => null,
  ).snapshot();

const parked = (base: SimSnapshot, eyeHeight: number): SimSnapshot => ({
  ...base,
  hitch: {
    coupled: false,
    eye: base.coupling,
    eyeHeight,
    jawOpen: true,
    strike: null,
    couplingSpeed: null,
    checked: false,
    connected: false,
    next: null,
    faults: { unchecked: 0, unconnected: 0 },
  },
});

describe.each(RIGID_KINDS)('rigid %s trailer', (kind) => {
  const spec = rigidSpec(kind);
  const f = rigidFrame(spec);

  it('keeps the eye in the body frame, with the A-frame under the body front', () => {
    expect(f.a.joint).toBe('rigid');
    expect(hingeX(f.a)).toBe(0);
    expect(f.a.eye.x).toBeCloseTo(spec.drawbar.value / 1000, 12);
    expect(f.armStart).toBeLessThan(f.a.frontX);
    expect(f.armStart).toBeGreaterThan(f.a.rearX);
    expect(f.armStart).toBeLessThan(f.a.eye.x);
    expect(f.armSpread).toBeLessThanOrEqual(f.hw);
    expect(f.armZ).toBeLessThan(f.underside);
  });

  it('stands on the snapshot the sim keeps for it: gap, drawbar and heading', () => {
    for (const id of TRUCK_IDS) {
      const truck = truckAnchors(truckById(id));
      const s = atRest(kind, id);
      expect(s.trailer.heading).toBe(s.dolly.heading);
      // the straight rig: the body front stands where drawbarGap puts it
      expect(s.coupling.x - s.trailer.x).toBeCloseTo(f.a.eye.x, 9);
      const gap = s.truck.x + truck.rearX - (s.trailer.x + f.a.frontX);
      expect(gap).toBeCloseTo(drawbarGap(truckById(id), spec), 9);
    }
  });

  it('has no dolly: no hinge, and no dolly lamps or brackets', () => {
    const visual = proceduralTrailer(spec, palette);
    expect(visual.object.getObjectByName(HINGE_NAME)).toBeUndefined();
    const { lamps, brackets } = trailerLamps(spec, 'procedural');
    expect(lamps.length).toBeGreaterThan(0);
    expect(lamps.some((l) => l.part === 'dolly')).toBe(false);
    expect(brackets.some((b) => b.part === 'dolly')).toBe(false);
    visual.dispose();
  });

  it('carries the procedural lamps on its shell, whatever the look of its id', () => {
    expect(trailerLamps(spec, 'shell')).toEqual(trailerLamps(spec, 'procedural'));
    expect(trailerSideRun(spec, 'shell')).toEqual(trailerSideRun(spec, 'procedural'));
    expect(trailerLampLight(spec).position.x).toBeLessThan(f.a.rearX);
  });

  it('draws the top-down view from the body, the A-frame to the eye and the rear wheels', () => {
    const visual = proceduralTrailer(spec, palette);
    visual.object.updateMatrixWorld(true);
    const xs: number[] = [];
    const ys: number[] = [];
    for (const m of seenBy(visual.object, topDown)) {
      const position = m.geometry.getAttribute('position');
      for (let i = 0; i < position.count; i++) {
        const v = new Vector3().fromBufferAttribute(position, i).applyMatrix4(m.matrixWorld);
        xs.push(v.x);
        ys.push(-v.z);
      }
    }
    // the eye block ends the A-frame: nothing, no ring or tick, stands ahead of it
    expect(Math.max(...xs)).toBeGreaterThanOrEqual(f.a.eye.x);
    expect(Math.max(...xs)).toBeLessThan(f.a.eye.x + 0.5);
    const rearmost = Math.min(...f.a.rearAxles.map((a) => a.x)) - f.radius;
    expect(Math.min(...xs)).toBeLessThanOrEqual(rearmost);
    expect(Math.max(...ys)).toBeLessThanOrEqual(Math.max(f.hw, f.track / 2 + 0.3));
    visual.dispose();
  });

  describe('pitch', () => {
    const range = spec.eye.heightRange.value / 1000;
    const heights = [-range, -range / 3, 0, range / 3, range].map((dz) => f.a.eye.z + dz);

    it('is level at the level eye height and puts the eye at every height of its range', () => {
      expect(rigidPitch(f, f.a.eye.z)).toBe(0);
      for (const h of heights) {
        const pitch = rigidPitch(f, h);
        expect(Math.sign(pitch)).toBe(Math.sign(h - f.a.eye.z));
        const [x, z] = [f.a.eye.x, f.a.eye.z - f.radius];
        const eyeZ = f.radius + x * Math.sin(pitch) + z * Math.cos(pitch);
        expect(eyeZ).toBeCloseTo(h, 9);
      }
    });

    it('pitches the body to the hitch eye height', () => {
      const base = atRest(kind);
      const visual = proceduralTrailer(spec, palette);
      const body = visual.object.getObjectByName(TILT_NAME)?.children[0];
      if (body === undefined) throw new Error('missing tilt group');
      for (const h of heights) {
        visual.update(parked(base, h));
        visual.object.updateMatrixWorld(true);
        expect(body.localToWorld(new Vector3(f.a.eye.x, f.a.eye.z, 0)).y).toBeCloseTo(h, 9);
      }
      visual.dispose();
    });

    it.each(looks)(
      'keeps the top-down view level and the pitched parts out of it (%s, %#)',
      (mode, flags) => {
        const base = atRest(kind);
        const visual = proceduralTrailer(spec, palette);
        visual.setLook(lookFor(flags, mode));
        const tilt = visual.object.getObjectByName(TILT_NAME);
        if (tilt === undefined) throw new Error('missing tilt group');
        const drawn = (): Mesh[] => seenBy(visual.object, topDown);
        const matrices = (): number[][] => drawn().map((m) => [...m.matrixWorld.elements]);
        visual.update(parked(base, f.a.eye.z));
        visual.object.updateMatrixWorld(true);
        const level = matrices();
        expect(level.length).toBeGreaterThan(0);
        // by night the twins stand in for the body and chassis tokens
        const twins = drawn().filter((m) => m.name === TWIN_NAME);
        expect(twins.length > 0).toBe(mode === 'night');
        const twinned = new Set(twins.map((m) => m.geometry));
        expect(drawn().some((m) => m.name !== TWIN_NAME && twinned.has(m.geometry))).toBe(false);
        for (const h of heights) {
          visual.update(parked(base, h));
          visual.object.updateMatrixWorld(true);
          expect(matrices()).toEqual(level);
        }
        // perspective draws the pitched parts, and of what stands outside the pitch only the ground blobs and the marker pool
        const inPerspective = seenBy(visual.object, perspective);
        const pitched = inPerspective.filter((m) => tilt.getObjectById(m.id) !== undefined);
        expect(pitched.length).toBeGreaterThan(0);
        for (const m of inPerspective.filter((m) => !pitched.includes(m))) {
          expect([SHADOW_NAME, GLOW_NAME]).toContain(m.name);
        }
        visual.dispose();
      },
    );

    it('swaps the pitched wheel discs for one detailed mesh per axle, whose level tokens stay', () => {
      const count = (flags: typeof QUALITY_FLAGS.high): [number, number] => {
        const visual = proceduralTrailer(spec, palette);
        visual.setLook(lookFor(flags, 'day'));
        const tilt = visual.object.getObjectByName(TILT_NAME);
        const pitched = seenBy(visual.object, perspective).filter(
          (m) => tilt?.getObjectById(m.id) !== undefined,
        ).length;
        const level = seenBy(visual.object, topDown).length;
        visual.dispose();
        return [pitched, level];
      };
      expect(QUALITY_FLAGS.high.wheelDetail).toBe(true);
      expect(QUALITY_FLAGS.low.wheelDetail).toBe(false);
      const [highPitched, highLevel] = count(QUALITY_FLAGS.high);
      const [lowPitched, lowLevel] = count(QUALITY_FLAGS.low);
      expect(highPitched).toBe(lowPitched - 1 + rigidFrame(spec).a.rearAxles.length);
      expect(highLevel).toBe(lowLevel);
    });
  });
});
