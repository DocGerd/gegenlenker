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
import { trailerLamps } from './lamp-layout';
import { KEYS } from './palette';
import { lookFor } from './look';
import { QUALITY_FLAGS } from './quality';
import { AIDS_LAYER, PERSPECTIVE_LAYER } from './seams';
import { rigidFrame, rigidPitch } from './trailer-dims';
import { GLOW_NAME, HINGE_NAME, proceduralTrailer, SHADOW_NAME, TILT_NAME } from './vehicle-visual';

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

  it('has no dolly: one group, no hinge, and the dolly lamps are gone', () => {
    const visual = proceduralTrailer(spec, palette);
    expect(visual.object.children).toHaveLength(1);
    expect(visual.object.getObjectByName(HINGE_NAME)).toBeUndefined();
    const { lamps } = trailerLamps(spec, 'procedural');
    expect(lamps.length).toBeGreaterThan(0);
    expect(lamps.some((l) => l.part === 'dolly')).toBe(false);
    visual.dispose();
  });

  it('has no shell lamps yet', () => {
    expect(() => trailerLamps(spec, 'shell')).toThrow(/no shell/);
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
      const reach = Math.hypot(f.a.eye.x, f.a.eye.z - f.radius);
      for (const h of heights) {
        const pitch = rigidPitch(f, h);
        expect(Math.sign(pitch)).toBe(Math.sign(h - f.a.eye.z));
        const [x, z] = [f.a.eye.x, f.a.eye.z - f.radius];
        const eyeZ = f.radius + x * Math.sin(pitch) + z * Math.cos(pitch);
        expect(eyeZ).toBeCloseTo(h, 9);
        expect(Math.hypot(x * Math.cos(pitch) - z * Math.sin(pitch), eyeZ - f.radius)).toBeCloseTo(
          reach,
          9,
        );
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
        for (const h of heights) {
          visual.update(parked(base, h));
          visual.object.updateMatrixWorld(true);
          expect(matrices()).toEqual(level);
          // nothing the top-down camera draws pitches with the body
          for (const m of drawn())
            expect(m.parent === tilt || tilt.getObjectById(m.id)).toBeFalsy();
        }
        // the level tokens stay out of perspective: it draws the pitched parts, the ground blobs and the marker pool
        for (const m of seenBy(visual.object, perspective)) {
          const outside = tilt.getObjectById(m.id) === undefined;
          if (outside) expect([SHADOW_NAME, GLOW_NAME]).toContain(m.name);
        }
        visual.dispose();
      },
    );
  });
});
