import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Box3, Color, Layers, Mesh, type Object3D, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { ScenePalette } from '../contracts/render';
import type { SimSnapshot } from '../contracts/sim';
import { TRAILER_IDS, TRUCK_IDS, type TrailerId } from '../contracts/vehicle';
import { truckAnchors } from '../vehicles/anchors';
import { trailerById, turntableTrailerById, truckById } from '../vehicles/registry';
import { resolveCombination, resolveHousing } from '../vehicles/resolve';
import { createSimulation } from '../sim/simulation';
import { RAIL_HALF_GAP, RAIL_WIDTH } from './body-dims';
import { FRAME_TOP, metres, RAIL_BOTTOM } from './cab-dims';
import { createMirror } from './mirror';
import { REALISM_HUES } from './realism-hues';
import {
  type AnyTrailerShell,
  isTurntableShell,
  parseAnyTrailerShell,
  parseTrailerShell,
  type Shells,
  startShells,
  TRAILER_SHELL_URLS,
  type TrailerShell,
} from './glb-shells';
import { TRAILER_LOOKS } from './livery';
import { KEYS } from './palette';
import { lookFor } from './look';
import { QUALITY_FLAGS, type QualityFlags } from './quality';
import {
  AIDS_LAYER,
  CHASE_LAYERS,
  COCKPIT_LAYERS,
  enableLayers,
  PERSPECTIVE_LAYER,
  TOP_DOWN_LAYERS,
} from './seams';
import {
  ARM_WIDTH,
  DRAWBAR_SHELL,
  JOCKEY,
  drawbarPitch,
  lowLoaderDeck,
  PLATE_RADIUS,
  SWING_MARGIN,
  TRAILER_WHEEL_WIDTH,
  rigidFrame,
  trailerFrame,
  trailerShellParams,
} from './trailer-dims';
import { trailerDetail } from './vehicle-detail';
import {
  HINGE_NAME,
  JOCKEY_NAME,
  proceduralTrailer,
  TILT_NAME,
  TWIN_NAME,
  WHEEL_SET_NAME,
} from './vehicle-visual';

const palette = Object.fromEntries(Object.keys(KEYS).map((k) => [k, 0x808080])) as ScenePalette;

const glb = (id: TrailerId): ArrayBuffer => {
  const bytes = readFileSync(join(import.meta.dirname, `assets/${id}-trailer.glb`));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};
const load = (id: TrailerId): Promise<TrailerShell> => parseTrailerShell(glb(id));
const TURNTABLE_IDS = TRAILER_IDS.filter((id) => trailerById(id).joint === 'turntable');
const RIGID_IDS = TRAILER_IDS.filter((id) => trailerById(id).joint === 'rigid');

/** Well below what the shells have, so only a lost part trips it. */
const MIN_VERTICES = { trailer: 600, dolly: 250, drawbar: 500 } as const;
/** Meshopt quantisation moves positions by a couple of millimetres. */
const TOLERANCE = 5e-3;
/** A mudguard's outer radius over its tyre's: `MUDGUARD` gap and thickness in `trailer_shell.py`. */
const MUDGUARD_REACH = 0.04;
const COLOUR_TOLERANCE = 1 / 255;
/** How far the jockey leg reaches up into its tube at the least. */
const LEG_OVERLAP = 0.05;
/** Above the jockey tube's radius, so no stowed face can slip between vertices into a rail. */
const RAIL_CLEARANCE = 0.05;
/** A lafette's container lock heads (`LOCK_CASTING`, `LOCK_HEAD` in trailer_shell.py), the only parts above its deck. */
const LOCK_TOP = 0.13;

/** Plan distance from (tx, 0) to the segment p-q, in three space (x, z). */
function planDistance(tx: number, p: Vector3, q: Vector3): number {
  const dx = q.x - p.x;
  const dz = q.z - p.z;
  const length2 = dx * dx + dz * dz;
  const t = length2 === 0 ? 0 : Math.min(1, Math.max(0, ((tx - p.x) * dx - p.z * dz) / length2));
  return Math.hypot(p.x + t * dx - tx, p.z + t * dz);
}

describe.each(TURNTABLE_IDS)('trailer shell asset of %s', (id) => {
  const spec = turntableTrailerById(id);
  const f = trailerFrame(spec);
  const params = trailerShellParams(spec);

  it('keeps the trailer inside its footprint and fills it', async () => {
    const { mesh } = (await load(id)).trailer;
    const box = new Box3().setFromObject(mesh);
    const top = params.lowLoader?.rampTop ?? f.deck + LOCK_TOP;
    expect(mesh.geometry.getAttribute('position').count).toBeGreaterThanOrEqual(
      MIN_VERTICES.trailer,
    );
    expect(box.min.x).toBeGreaterThanOrEqual(f.a.rearX - TOLERANCE);
    expect(box.min.x).toBeCloseTo(f.a.rearX, 2);
    expect(box.max.x).toBeLessThanOrEqual(f.a.frontX + TOLERANCE);
    expect(box.max.x).toBeCloseTo(f.a.frontX, 2);
    expect(Math.max(-box.min.z, box.max.z)).toBeLessThanOrEqual(f.hw + TOLERANCE);
    expect(Math.max(-box.min.z, box.max.z)).toBeCloseTo(f.hw, 2);
    expect(box.min.y).toBeGreaterThanOrEqual(f.axleZ[0] - TOLERANCE);
    expect(box.min.y).toBeCloseTo(f.axleZ[0], 2);
    expect(box.max.y).toBeLessThanOrEqual(top + TOLERANCE);
    expect(box.max.y).toBeCloseTo(top, 2);
  });

  it.runIf(TRAILER_LOOKS[id].kind === 'lafette')(
    'keeps its rear end at or below the deck, for the swap body set down over it',
    async () => {
      const { mesh } = (await load(id)).trailer;
      mesh.updateWorldMatrix(true, false);
      const positions = mesh.geometry.getAttribute('position');
      const point = new Vector3();
      let top = -Infinity;
      for (let i = 0; i < positions.count; i++) {
        point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
        // behind the rear container locks, which stand 0.5 m from the frame end (Krone drawing)
        if (point.x <= f.a.rearX + 0.35) top = Math.max(top, point.y);
      }
      expect(top).toBeCloseTo(f.deck, 2);
      expect(top).toBeLessThanOrEqual(f.deck + TOLERANCE);
    },
  );

  it.runIf(TRAILER_LOOKS[id].kind === 'low-loader')(
    'folds the ramps up to every cockpit eye, and runs from the sloped rear deck up to the raised front',
    async () => {
      const deck = params.lowLoader;
      if (deck === undefined) throw new Error('no low-loader deck');
      for (const truck of TRUCK_IDS) {
        expect(deck.rampTop).toBeGreaterThanOrEqual(truckAnchors(truckById(truck)).eye.z);
      }
      // the lamps sit on the carrier, above the underrun guard's reach below the underside
      expect(deck.rearDeck + spec.tailLamp.sill.value / 1000).toBeGreaterThanOrEqual(f.underside);

      const { mesh } = (await load(id)).trailer;
      mesh.updateWorldMatrix(true, false);
      const positions = mesh.geometry.getAttribute('position');
      const point = new Vector3();
      // whether the deck has a surface at height y inside the side members, within a window in x
      const hasSurface = (x0: number, x1: number, y: number, tolerance: number): boolean => {
        for (let i = 0; i < positions.count; i++) {
          point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
          if (
            point.x >= x0 &&
            point.x <= x1 &&
            Math.abs(point.z) < f.hw - 0.1 &&
            Math.abs(point.y - y) <= tolerance
          ) {
            return true;
          }
        }
        return false;
      };
      // the grating starts at the rear deck's height just behind the ramps' foot, and the raised front begins at its own
      expect(hasSurface(deck.slopeEnd + 0.03, deck.slopeEnd + 0.05, deck.rearDeck, 0.02)).toBe(
        true,
      );
      expect(
        hasSurface(
          deck.frontStart - TOLERANCE,
          deck.frontStart + TOLERANCE,
          deck.frontDeck,
          TOLERANCE,
        ),
      ).toBe(true);
    },
  );

  /** Within the body's swing, behind the hinge, nothing rises above the plate, so it clears the deck. */
  const expectBelowPlate = (mesh: Mesh): void => {
    const positions = mesh.geometry.getAttribute('position');
    const point = new Vector3();
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
      if (point.x <= f.kink - TOLERANCE) {
        expect(point.y, `vertex ${i}`).toBeLessThanOrEqual(f.plateTop + TOLERANCE);
      }
    }
  };

  it('keeps the dolly between its axle, the turntable and the drawbar hinge', async () => {
    const { mesh } = (await load(id)).dolly;
    const box = new Box3().setFromObject(mesh);
    expect(mesh.geometry.getAttribute('position').count).toBeGreaterThanOrEqual(MIN_VERTICES.dolly);
    expect(box.min.x).toBeCloseTo(-PLATE_RADIUS, 2); // the turntable plate
    const [knuckle] = DRAWBAR_SHELL.knuckle;
    expect(box.max.x).toBeLessThanOrEqual(f.kink + knuckle + TOLERANCE);
    expect(box.max.x).toBeCloseTo(f.kink + knuckle, 2);
    expect(Math.max(-box.min.z, box.max.z)).toBeCloseTo(f.track / 2, 2);
    expect(box.min.y).toBeCloseTo(f.axleZ[0], 2);
    expect(box.max.y).toBeCloseTo(f.plateTop, 2);
    expectBelowPlate(mesh);
  });

  it('keeps the drawbar between its hinge and the eye, which sits level at the jaw height', async () => {
    const { mesh } = (await load(id)).drawbar;
    const box = new Box3().setFromObject(mesh);
    expect(mesh.geometry.getAttribute('position').count).toBeGreaterThanOrEqual(
      MIN_VERTICES.drawbar,
    );
    const [, coil, wire] = DRAWBAR_SHELL.spring;
    const rim = spec.eye.width.value / 2000;
    // the Haltefeder wound about the hinge pin, and the eye's rim
    expect(box.min.x).toBeGreaterThanOrEqual(f.kink - coil - wire - TOLERANCE);
    expect(box.max.x).toBeLessThanOrEqual(f.a.eye.x + rim + TOLERANCE);
    expect(box.max.x).toBeCloseTo(f.a.eye.x + rim, 2);
    // ahead of the shank's end lies the ring alone
    const ring = new Box3();
    const positions = mesh.geometry.getAttribute('position');
    const point = new Vector3();
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
      if (point.x >= f.a.eye.x - rim + DRAWBAR_SHELL.shankOverlap + TOLERANCE) {
        ring.expandByPoint(point);
      }
    }
    const thickness = spec.eye.thickness.value / 1000;
    expect(ring.min.y).toBeCloseTo(f.a.eye.z - thickness / 2, 2);
    expect(ring.max.y).toBeCloseTo(f.a.eye.z + thickness / 2, 2);
    expect(Math.max(-ring.min.z, ring.max.z)).toBeCloseTo(rim, 2);
    expectBelowPlate(mesh);
  });

  it('keeps everything below the underside out of the swing of the dolly tyres', async () => {
    const { mesh } = (await load(id)).trailer;
    const { geometry } = mesh;
    const positions = geometry.getAttribute('position');
    const index = geometry.getIndex();
    const reach =
      Math.hypot(f.radius + Math.abs(f.a.frontAxle.x), f.track / 2 + TRAILER_WHEEL_WIDTH / 2) +
      SWING_MARGIN;
    const corners = (triangle: number): Vector3[] =>
      [0, 1, 2].map((k) =>
        new Vector3()
          .fromBufferAttribute(positions, index ? index.getX(triangle * 3 + k) : triangle * 3 + k)
          .applyMatrix4(mesh.matrixWorld),
      );
    const triangles = index ? index.count / 3 : positions.count / 3;
    let low = 0;
    for (let t = 0; t < triangles; t++) {
      const [a, b, c] = corners(t);
      if (a === undefined || b === undefined || c === undefined) continue;
      // three space: y is up, the plan is x and z, and the turntable sits on the x axis
      if (Math.min(a.y, b.y, c.y) >= f.underside - TOLERANCE) continue;
      low++;
      for (const [p, q] of [
        [a, b],
        [b, c],
        [c, a],
      ] as const) {
        expect(
          planDistance(f.a.turntable.x, p, q),
          `triangle ${t} reaches the dolly tyres' swing`,
        ).toBeGreaterThanOrEqual(reach - TOLERANCE);
      }
    }
    expect(low).toBeGreaterThan(0);
  });

  it.each(['trailer', 'dolly', 'drawbar'] as const)(
    'keeps every %s vertex colour on a livery hue, linear as tint() does',
    async (name) => {
      const { mesh } = (await load(id))[name];
      const hues = Object.values(params.hues).map((hex) => new Color(hex));
      expect(hues.length).toBeGreaterThan(0);
      const colours = mesh.geometry.getAttribute('color');
      const distinct = new Map<string, Color>();
      for (let i = 0; i < colours.count; i++) {
        const c = new Color(colours.getX(i), colours.getY(i), colours.getZ(i));
        distinct.set(c.getHexString(), c);
      }
      const near = (a: Color, b: Color): boolean =>
        Math.abs(a.r - b.r) <= COLOUR_TOLERANCE &&
        Math.abs(a.g - b.g) <= COLOUR_TOLERANCE &&
        Math.abs(a.b - b.b) <= COLOUR_TOLERANCE;
      for (const [hex, colour] of distinct) {
        expect(
          hues.some((hue) => near(colour, hue)),
          `${id} ${name} colour ${hex} is no livery hue`,
        ).toBe(true);
      }
      // the trailer shows every hue the livery declares; the dolly and drawbar at least the base colour
      for (const hue of name === 'trailer' ? hues : hues.slice(0, 1)) {
        expect(
          [...distinct.values()].some((c) => near(c, hue)),
          `${id} ${name} lacks the hue ${hue.getHexString()}`,
        ).toBe(true);
      }
    },
  );
});

const camera = (ids: readonly number[]): Layers => {
  const layers = new Layers();
  enableLayers(layers, ids);
  return layers;
};
const sees = {
  cockpit: camera(COCKPIT_LAYERS),
  chase: camera(CHASE_LAYERS),
  topDown: camera(TOP_DOWN_LAYERS),
  mirror: createMirror().camera.layers,
};

type Deferred = {
  shells: Shells<AnyTrailerShell>;
  apply: () => void;
  attached: [string, boolean][];
};

/** A shell that applies on demand, so a test sees the groups before and after the swap. */
function deferred(shell: AnyTrailerShell): Deferred {
  let pending: (() => void) | null = null;
  const attached: [string, boolean][] = [];
  return {
    shells: {
      setEnabled: () => undefined,
      attached: (key, on) => attached.push([key, on]),
      onLoaded: (_key, cb) => {
        pending = () => {
          cb(shell);
        };
        return () => undefined;
      },
    },
    apply: () => {
      pending?.();
    },
    attached,
  };
}

/** Balanced with only the shells switching: `wheelDetail` rebakes the shell detail (tested apart). */
const BALANCED: QualityFlags = { ...QUALITY_FLAGS.balanced, wheelDetail: false };
const maskOf = (group: Object3D) => group.children.map((m) => [m, m.layers.mask] as const);
const stateOf = (root: Object3D) => root.children.map((part) => maskOf(part));
const meshesOf = (group: Object3D): Mesh[] =>
  group.children.filter((m): m is Mesh => m instanceof Mesh);
/** Every mesh below `root`, the drawbar's inside its hinge included. */
const meshesIn = (root: Object3D): Mesh[] => {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof Mesh) out.push(o as Mesh);
  });
  return out;
};
const seenBy = (root: Object3D, layers: Layers): Object3D[] =>
  meshesIn(root).filter((m) => layers.test(m.layers));
const partsOf = (visual: { object: Object3D }) => {
  const [dolly, trailer] = visual.object.children;
  const drawbar = dolly?.getObjectByName(HINGE_NAME)?.children[0];
  if (dolly === undefined || trailer === undefined || drawbar === undefined)
    throw new Error('trailer lacks its groups');
  return { dolly, trailer, drawbar };
};

describe.each(TURNTABLE_IDS)('trailer shell swap of %s', (id) => {
  const spec = turntableTrailerById(id);
  const isBox = spec.body === 'box';

  it('moves the procedural body and frame to the top-down view, swaps the dolly and drawbar copies for the shells and shows them to the perspective views', async () => {
    const d = deferred(await load(id));
    const visual = proceduralTrailer(spec, palette, d.shells);
    const { dolly, trailer, drawbar } = partsOf(visual);
    const before = new Map(meshesIn(visual.object).map((m) => [m, m.layers.mask] as const));
    const topDownBefore = seenBy(visual.object, sees.topDown);
    // the perspective casters of the dolly and drawbar: their frame, arms and rims
    const copies = [dolly, drawbar].map((group) =>
      meshesOf(group).filter((m) => m.castShadow && m.layers.mask === 1 << PERSPECTIVE_LAYER),
    );
    d.apply();

    const moved = meshesOf(trailer).filter((m) => before.has(m) && before.get(m) !== m.layers.mask);
    expect(moved.length).toBeGreaterThan(0);
    for (const m of moved) expect(m.layers.mask).toBe(1 << AIDS_LAYER);
    for (const group of [trailer, dolly, drawbar]) {
      const added = meshesOf(group).filter((m) => !before.has(m));
      expect(added.length).toBeGreaterThan(0);
      for (const mesh of added) {
        expect(mesh.layers.mask).toBe(1 << PERSPECTIVE_LAYER);
        expect(sees.cockpit.test(mesh.layers)).toBe(true);
        expect(sees.chase.test(mesh.layers)).toBe(true);
        expect(sees.mirror.test(mesh.layers)).toBe(true);
        expect(sees.topDown.test(mesh.layers)).toBe(false);
      }
    }
    // the dolly's frame and the drawbar leave the perspective views to their shells
    for (const [i, group] of [dolly, drawbar].entries()) {
      const gone = copies[i] ?? [];
      expect(gone.length).toBeGreaterThan(0);
      expect(meshesOf(group).filter((m) => gone.includes(m))).toEqual([]);
    }
    // what the top-down camera draws is the same set of meshes
    expect(seenBy(visual.object, sees.topDown)).toEqual(topDownBefore);
  });

  it('draws the night twins top-down in place of the tokens, whether or not the shell has taken them', async () => {
    const d = deferred(await load(id));
    const visual = proceduralTrailer(spec, palette, d.shells);
    d.apply();
    const parts = meshesIn(visual.object);
    const twins = parts.filter((m) => m.name === TWIN_NAME);
    expect(twins).toHaveLength(3);
    const tokens = twins.map((t) => parts.find((m) => m !== t && m.geometry === t.geometry));
    // the dolly chassis token keeps the drawbar at rest: perspective copies or the shell always stand in for it
    const { dolly } = partsOf(visual);
    // a swap body is a part of its own in the perspective views (`swap-body-visual.ts`)
    const isSwapBody = (token: Mesh): boolean =>
      isBox && new Box3().setFromObject(token).max.y > trailerFrame(spec).deck + 1;
    for (const shelled of [false, true]) {
      for (const night of [false, true]) {
        visual.setLook(
          lookFor({ ...QUALITY_FLAGS.balanced, vehicleGlb: shelled }, night ? 'night' : 'day'),
        );
        const label = `shelled ${String(shelled)}, night ${String(night)}`;
        const topDown = seenBy(visual.object, sees.topDown);
        for (const [i, twin] of twins.entries()) {
          const token = tokens[i];
          expect(token, label).toBeDefined();
          if (token === undefined) continue;
          expect(topDown.includes(twin) && twin.visible, label).toBe(night);
          expect(topDown.includes(token), label).toBe(!night);
          for (const view of ['cockpit', 'mirror', 'chase'] as const) {
            expect(seenBy(visual.object, sees[view]).includes(token), `${label} ${view}`).toBe(
              !shelled && token.parent !== dolly && !isSwapBody(token),
            );
            expect(sees[view].test(twin.layers)).toBe(false);
          }
        }
      }
    }
  });

  it(
    isBox
      ? 'replaces the detail by one without the side markers on the swap body, and adds the shell'
      : 'replaces the detail by one that follows the deck, and adds the shell',
    async () => {
      const shell = await load(id);
      const d = deferred(shell);
      const visual = proceduralTrailer(spec, palette, d.shells);
      const { trailer } = partsOf(visual);
      const perspective = (): Mesh[] =>
        meshesOf(trailer).filter((m) => m.layers.mask === 1 << PERSPECTIVE_LAYER);
      const before = perspective();
      d.apply();
      const after = perspective();
      const added = after.filter((m) => !before.includes(m));
      const removed = before.filter((m) => !after.includes(m));
      expect(removed).toHaveLength(1);
      // the shell with the detail baked in, and the lafette's lens mesh
      expect(added).toHaveLength(isBox ? 2 : 1);
      const vertices = (m: Mesh): number => m.geometry.getAttribute('position').count;
      const detail = vertices(added[0] ?? shell.trailer.mesh) - vertices(shell.trailer.mesh);
      const full = vertices(removed[0] ?? shell.trailer.mesh);
      expect(added[0]?.castShadow).toBe(true);
      expect(detail).toBeGreaterThan(0);
      // the side markers over the swap body drop out of the box trailer's detail
      if (isBox) expect(detail).toBeLessThan(full);
    },
  );

  it.runIf(!isBox)(
    'puts the tail lamps and side contour on the low-loader deck in the shell detail',
    () => {
      const f = trailerFrame(spec);
      const deck = lowLoaderDeck(spec);
      const { shellGeometry } = trailerDetail({
        spec,
        halfWidth: f.hw,
        rearX: f.a.rearX,
        frontX: f.a.frontX,
        deck: f.deck,
        underside: f.underside,
        bodyTop: f.deck,
        isBox: false,
        radius: f.radius,
        track: f.track,
        wheelWidth: TRAILER_WHEEL_WIDTH,
        rearAxleXs: f.a.rearAxles.map((axle) => axle.x),
        axleTop: f.axleZ[1],
        wheelDetail: false,
        shellDeck: deck,
      });
      if (shellGeometry === null) throw new Error('a low-loader has shell detail');
      const heights = (hue: number, xMax: number, reach = Infinity): number[] => {
        const wanted = new Color(hue);
        const colours = shellGeometry.getAttribute('color');
        const positions = shellGeometry.getAttribute('position');
        const out: number[] = [];
        for (let i = 0; i < positions.count; i++) {
          const same =
            Math.abs(colours.getX(i) - wanted.r) < COLOUR_TOLERANCE &&
            Math.abs(colours.getY(i) - wanted.g) < COLOUR_TOLERANCE &&
            Math.abs(colours.getZ(i) - wanted.b) < COLOUR_TOLERANCE;
          const inside = positions.getX(i) <= xMax && Math.abs(positions.getZ(i)) <= reach + 1e-6;
          if (same && inside) out.push(positions.getY(i));
        }
        return out;
      };
      const sill = spec.tailLamp.sill.value / 1000;
      // the clusters, without the end-outline markers outboard of them
      const lamp = heights(
        REALISM_HUES.tailLamp,
        Infinity,
        f.hw - spec.tailLamp.inset.value / 1000,
      );
      expect(lamp.length).toBeGreaterThan(0);
      expect(Math.min(...lamp)).toBeCloseTo(deck.rearDeck + sill, 3);
      expect(Math.max(...lamp)).toBeCloseTo(
        deck.rearDeck + sill + spec.tailLamp.height.value / 1000,
        3,
      );
      // behind the slope the contour strip sits as far below the flat deck's as the rear deck does
      const strip = heights(REALISM_HUES.contourSide, deck.slopeEnd + 1e-3);
      expect(strip.length).toBeGreaterThan(0);
      expect(Math.min(...strip)).toBeCloseTo(
        (f.deck + f.underside) / 2 +
          deck.rearDeck -
          f.deck -
          trailerShellParams(spec).marking.strip / 2,
        3,
      );
    },
  );

  it('restores the procedural meshes, layers and order in both groups when switched off, follows vehicleGlb only, and logs no three.js error', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const d = deferred(await load(id));
    const visual = proceduralTrailer(spec, palette, d.shells);
    const procedural = stateOf(visual.object);
    d.apply();
    const shown = stateOf(visual.object);
    expect(shown).not.toEqual(procedural);

    visual.setLook(lookFor(QUALITY_FLAGS.low, 'day'));
    expect(stateOf(visual.object)).toEqual(procedural);
    visual.setLook(lookFor(BALANCED, 'day'));
    expect(stateOf(visual.object)).toEqual(shown);
    visual.setLook(lookFor({ ...BALANCED, cabGlb: true, vehicleGlb: false }, 'day'));
    expect(stateOf(visual.object)).toEqual(procedural);
    visual.setLook(lookFor({ ...BALANCED, cabGlb: false, vehicleGlb: true }, 'day'));
    expect(stateOf(visual.object)).toEqual(shown);
    visual.setLook(lookFor(QUALITY_FLAGS.low, 'day'));
    visual.dispose();
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('leaves the groups unchanged when the shell loads after Low was chosen, and swaps on the next switch on', async () => {
    const d = deferred(await load(id));
    const visual = proceduralTrailer(spec, palette, d.shells);
    const procedural = stateOf(visual.object);
    visual.setLook(lookFor(QUALITY_FLAGS.low, 'day'));
    d.apply();
    expect(stateOf(visual.object)).toEqual(procedural);
    expect(d.attached).toEqual([]);

    visual.setLook(lookFor(BALANCED, 'day'));
    expect(stateOf(visual.object)).not.toEqual(procedural);
    visual.setLook(lookFor(QUALITY_FLAGS.low, 'day'));
    expect(stateOf(visual.object)).toEqual(procedural);
  });

  it('reports the shell once when it attaches, not when it merely loads, and clears it on detach and dispose', async () => {
    const d = deferred(await load(id));
    const visual = proceduralTrailer(spec, palette, d.shells);
    visual.setLook(lookFor(QUALITY_FLAGS.low, 'day'));
    d.apply();
    expect(d.attached).toEqual([]);

    const key = `${id}-trailer`;
    visual.setLook(lookFor(BALANCED, 'day'));
    expect(d.attached).toEqual([[key, true]]);
    visual.setLook(lookFor(QUALITY_FLAGS.low, 'day'));
    expect(d.attached.slice(1)).toEqual([[key, false]]);
    visual.setLook(lookFor(BALANCED, 'day'));
    visual.dispose();
    expect(d.attached.slice(3)).toEqual([[key, false]]);
  });

  it('rebakes every part for the wheels the look shows, reporting no change of state', async () => {
    const d = deferred(await load(id));
    const visual = proceduralTrailer(spec, palette, d.shells);
    visual.setLook(lookFor(BALANCED, 'day'));
    d.apply();
    const skins = (): number[] =>
      Object.values(partsOf(visual)).map((part) => {
        const casting = meshesOf(part).filter(
          (m) =>
            m.layers.mask === 1 << PERSPECTIVE_LAYER && m.castShadow && m.name !== WHEEL_SET_NAME,
        );
        expect(casting).toHaveLength(1);
        return casting[0]?.geometry.getAttribute('position').count ?? 0;
      });
    // the detailed wheels are meshes of their own, outside each part's baked skin
    const wheels = (): number[] =>
      Object.values(partsOf(visual)).map((part) =>
        meshesOf(part)
          .filter((m) => m.visible && m.name === WHEEL_SET_NAME)
          .reduce((n, m) => n + m.geometry.getAttribute('position').count, 0),
      );
    const discs = skins();
    const reported = [...d.attached];
    visual.setLook(lookFor({ ...BALANCED, wheelDetail: true }, 'day'));
    const detailed = skins();
    const rolling = wheels();
    // the dolly and trailer swap their discs for richer wheels; the drawbar has none to detail
    const [dollyDiscs, trailerDiscs, drawbarDiscs] = discs;
    expect((detailed[0] ?? 0) + (rolling[0] ?? 0)).toBeGreaterThan(dollyDiscs ?? Infinity);
    expect((detailed[1] ?? 0) + (rolling[1] ?? 0)).toBeGreaterThan(trailerDiscs ?? Infinity);
    expect(detailed[2]).toBe(drawbarDiscs);
    expect(rolling[2]).toBe(0);
    visual.setLook(lookFor(BALANCED, 'day'));
    expect(skins()).toEqual(discs);
    expect(d.attached).toEqual(reported);
    // switched while the shell is off, the next switch on shows the detailed wheels
    visual.setLook(lookFor({ ...QUALITY_FLAGS.low, wheelDetail: true }, 'day'));
    visual.setLook(lookFor(QUALITY_FLAGS.balanced, 'day'));
    expect(skins()).toEqual(detailed);
  });

  it('reverts the pair and warns when switching it on fails midway, then succeeds on the next try', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const d = deferred(await load(id));
    const visual = proceduralTrailer(spec, palette, d.shells);
    const procedural = stateOf(visual.object);
    visual.setLook(lookFor(QUALITY_FLAGS.low, 'day'));
    d.apply();
    const { dolly } = partsOf(visual);
    const stuck = vi.spyOn(dolly, 'add').mockImplementationOnce(() => {
      throw new Error('stuck');
    });
    visual.setLook(lookFor(BALANCED, 'day'));
    expect(warn).toHaveBeenCalledOnce();
    expect(stateOf(visual.object)).toEqual(procedural);
    expect(d.attached).toEqual([]);

    stuck.mockRestore();
    visual.setLook(lookFor(BALANCED, 'day'));
    expect(stateOf(visual.object)).not.toEqual(procedural);
    expect(d.attached).toEqual([[`${id}-trailer`, true]]);
    warn.mockRestore();
  });

  it('loads through startShells, reports the shell once both halves show, and clears it on dispose', async () => {
    const key = `${id}-trailer`;
    const attached: [string, boolean][] = [];
    const shells = startShells<AnyTrailerShell>(TRAILER_SHELL_URLS, {
      load: (url, loaded) => {
        expect(url).toBe(TRAILER_SHELL_URLS[loaded as keyof typeof TRAILER_SHELL_URLS]);
        const owner = TRAILER_IDS.find((other) => `${other}-trailer` === loaded);
        if (owner === undefined) throw new Error(`no trailer for ${loaded}`);
        return parseAnyTrailerShell(glb(owner));
      },
      onAttached: (loaded, on) => attached.push([loaded, on]),
    });
    const visual = proceduralTrailer(spec, palette, shells);
    const procedural = stateOf(visual.object);
    await vi.waitFor(() => expect(attached).toEqual([[key, true]]));
    expect(stateOf(visual.object)).not.toEqual(procedural);
    visual.dispose();
    expect(attached).toEqual([
      [key, true],
      [key, false],
    ]);
    expect(stateOf(visual.object)).toEqual(procedural);
  });

  it('keeps the procedural meshes when the dolly fails to apply, after the trailer has applied', async () => {
    const shell = await load(id);
    Object.defineProperty(shell.dolly.mesh, 'geometry', {
      get: () => {
        throw new Error('broken shell');
      },
    });
    const d = deferred(shell);
    const visual = proceduralTrailer(spec, palette, d.shells);
    const before = stateOf(visual.object);
    expect(() => {
      d.apply();
    }).toThrow('broken shell');
    expect(stateOf(visual.object)).toEqual(before);
    expect(d.attached.filter(([, on]) => on).length).toBe(
      d.attached.filter(([, on]) => !on).length,
    );
  });

  it('keeps every part procedural and warns when the shell fails to load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const visual = proceduralTrailer(
      spec,
      palette,
      startShells<TrailerShell>(
        { [`${id}-trailer`]: 'trailer' },
        { load: () => Promise.reject(new Error('offline')) },
      ),
    );
    const before = stateOf(visual.object);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(stateOf(visual.object)).toEqual(before);
    warn.mockRestore();
  });

  it('stops waiting for the shell when disposed', () => {
    const cancel = vi.fn();
    const waiting: Shells<TrailerShell> = {
      onLoaded: () => cancel,
      attached: () => undefined,
      setEnabled: () => undefined,
    };
    proceduralTrailer(spec, palette, waiting).dispose();
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe.each(RIGID_IDS)('rigid trailer shell of %s', (id) => {
  const spec = trailerById(id);
  if (spec.joint !== 'rigid') throw new Error('a rigid trailer expected');
  const f = rigidFrame(spec);
  const key = `${id}-trailer`;
  const bodyOf = (visual: { object: Object3D }): Object3D => {
    const body = visual.object.getObjectByName(TILT_NAME)?.children[0];
    if (body === undefined) throw new Error('rigid trailer lacks its body group');
    return body;
  };

  it('is the body alone, inside the housing and the A-frame, and fills them', async () => {
    const shell = await parseAnyTrailerShell(glb(id));
    expect(isTurntableShell(shell)).toBe(false);
    const { mesh } = shell.trailer;
    const box = new Box3().setFromObject(mesh);
    const eyeRim = f.a.eye.x + spec.eye.width.value / 2000;
    const top = f.deck + f.bodyHeight;
    expect(mesh.geometry.getAttribute('position').count).toBeGreaterThanOrEqual(
      MIN_VERTICES.trailer,
    );
    expect(box.min.x).toBeGreaterThanOrEqual(f.a.rearX - TOLERANCE);
    expect(box.min.x).toBeCloseTo(f.a.rearX, 2);
    expect(box.max.x).toBeLessThanOrEqual(eyeRim + TOLERANCE);
    expect(box.max.x).toBeCloseTo(eyeRim, 2);
    expect(Math.max(-box.min.z, box.max.z)).toBeLessThanOrEqual(f.outerHw + TOLERANCE);
    expect(Math.max(-box.min.z, box.max.z)).toBeCloseTo(f.outerHw, 2);
    // only mudguards over outboard wheels pass the housing's half width, which the housing fills
    const arch = f.radius + MUDGUARD_REACH + TOLERANCE;
    const v = new Vector3();
    const position = mesh.geometry.getAttribute('position');
    let housing = 0;
    let guardReach = 0;
    let guardTop = 0;
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      if (v.y > f.deck) housing = Math.max(housing, Math.abs(v.z));
      if (Math.abs(v.z) <= f.hw + TOLERANCE) continue;
      expect(f.a.rearAxles.some((axle) => Math.abs(v.x - axle.x) <= arch)).toBe(true);
      expect(v.y).toBeLessThanOrEqual(f.radius + arch);
      guardReach = Math.max(guardReach, Math.abs(v.x));
      guardTop = Math.max(guardTop, v.y);
    }
    expect(housing).toBeCloseTo(f.hw, 2);
    // the collision footprint: the housing box, and across the axles only the drawn mudguards' length
    const { trailerHousing } = resolveHousing(spec);
    if (trailerHousing === undefined) {
      expect(guardReach).toBe(0);
    } else {
      expect(trailerHousing.width / 2).toBeCloseTo(f.hw, 9);
      expect(guardReach).toBeCloseTo(trailerHousing.guardLength / 2, 1);
      expect(guardReach).toBeLessThanOrEqual(trailerHousing.guardLength / 2 + TOLERANCE);
      expect(f.radius).toBeLessThanOrEqual(trailerHousing.guardLength / 2);
      // the sight check's mudguard top is the drawn crown
      if (spec.mudguardHeight === undefined) throw new Error('no mudguard height');
      expect(Math.abs(metres(spec.mudguardHeight) - guardTop)).toBeLessThanOrEqual(TOLERANCE);
    }
    expect(box.min.y).toBeGreaterThan(0);
    expect(box.max.y).toBeLessThanOrEqual(top + TOLERANCE);
    expect(box.max.y).toBeCloseTo(top, 2);
  });

  it('swaps the pitched body, frame, A-frame and detail for the shell in perspective, keeps the top-down view, and reports it', async () => {
    const d = deferred(await parseAnyTrailerShell(glb(id)));
    const visual = proceduralTrailer(spec, palette, d.shells);
    visual.setLook(lookFor(BALANCED, 'day'));
    const body = bodyOf(visual);
    const before = meshesOf(body);
    const topDownBefore = seenBy(visual.object, sees.topDown);
    d.apply();
    const after = meshesOf(body);
    expect(before.filter((m) => !after.includes(m))).toHaveLength(4);
    const added = after.filter((m) => !before.includes(m));
    expect(added).toHaveLength(1);
    for (const mesh of added) {
      expect(mesh.layers.mask).toBe(1 << PERSPECTIVE_LAYER);
      expect(mesh.castShadow).toBe(true);
      for (const view of ['cockpit', 'chase', 'mirror'] as const) {
        expect(sees[view].test(mesh.layers)).toBe(true);
      }
    }
    expect(seenBy(visual.object, sees.topDown)).toEqual(topDownBefore);
    expect(d.attached).toEqual([[key, true]]);

    visual.setLook(lookFor({ ...BALANCED, vehicleGlb: false }, 'day'));
    expect(new Set(meshesOf(body))).toEqual(new Set(before));
    visual.dispose();
    expect(d.attached).toEqual([
      [key, true],
      [key, false],
    ]);
  });

  it('keeps the procedural trailer when handed a turntable shell', async () => {
    const d = deferred(await load(TURNTABLE_IDS[0] ?? 'krone-azw-18'));
    const visual = proceduralTrailer(spec, palette, d.shells);
    const before = stateOf(visual.object);
    expect(() => {
      d.apply();
    }).toThrow('has a dolly');
    expect(stateOf(visual.object)).toEqual(before);
    expect(d.attached).toEqual([]);
    visual.dispose();
  });

  describe('jockey wheel', () => {
    const base = createSimulation(
      resolveCombination(truckById(TRUCK_IDS[0]), spec),
      { truck: { x: 0, y: 0, heading: 0 } },
      () => null,
    ).snapshot();
    const range = spec.eye.heightRange.value / 1000;
    const parked = (eyeHeight: number): SimSnapshot => ({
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
    const rig = async () => {
      const d = deferred(await parseAnyTrailerShell(glb(id)));
      const visual = proceduralTrailer(spec, palette, d.shells);
      visual.setLook(lookFor(BALANCED, 'day'));
      d.apply();
      const pivot = visual.object.getObjectByName(JOCKEY_NAME);
      if (pivot === undefined) throw new Error('no jockey pivot');
      const [tube, leg] = pivot.children.map((group) => meshesIn(group));
      if (tube?.length !== 1 || leg?.length !== 1) throw new Error('jockey lacks its tube or leg');
      /** The meshes' box in `frame` (three axes). */
      const boxIn = (meshes: readonly Mesh[], frame: Object3D): Box3 => {
        visual.object.updateMatrixWorld(true);
        const box = new Box3();
        for (const mesh of meshes) {
          const toFrame = frame.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
          const position = mesh.geometry.getAttribute('position');
          for (let i = 0; i < position.count; i++) {
            box.expandByPoint(new Vector3().fromBufferAttribute(position, i).applyMatrix4(toFrame));
          }
        }
        return box;
      };
      return { visual, pivot, tube, leg, both: [...tube, ...leg], boxIn };
    };

    it('stands on the ground uncoupled at every eye height, and stows over the A-frame coupled', async () => {
      const { visual, both, boxIn } = await rig();
      for (const mesh of both) expect(mesh.layers.mask).toBe(1 << PERSPECTIVE_LAYER);
      for (const dz of [-range, -range / 3, 0, range / 3, range]) {
        visual.update(parked(f.a.eye.z + dz));
        const { min } = boxIn(both, visual.object);
        expect(min.y, `eye ${dz.toFixed(2)} m off rest`).toBeGreaterThanOrEqual(-TOLERANCE);
        expect(min.y, `eye ${dz.toFixed(2)} m off rest`).toBeLessThanOrEqual(TOLERANCE);
      }
      visual.update(base);
      const stowed = boxIn(both, bodyOf(visual));
      expect(stowed.min.y).toBeGreaterThanOrEqual(f.underside);
      expect(stowed.min.x).toBeGreaterThan(f.a.frontX);
      expect(stowed.max.x).toBeLessThan(f.a.eye.x);
      expect(Math.max(-stowed.min.z, stowed.max.z)).toBeLessThan(f.armSpread + ARM_WIDTH / 2);
      visual.dispose();
    });

    it('keeps the leg in its tube and the foot below it, parked at every eye height and wound up', async () => {
      const { visual, pivot, tube, leg, boxIn } = await rig();
      const poses = [-range, 0, range].map((dz) => parked(f.a.eye.z + dz));
      for (const snapshot of [...poses, base]) {
        visual.update(snapshot);
        const sleeve = boxIn(tube, pivot);
        const { min, max } = boxIn(leg, pivot);
        expect(max.y).toBeLessThanOrEqual(JOCKEY.crank);
        expect(max.y).toBeGreaterThanOrEqual(sleeve.min.y + LEG_OVERLAP);
        expect(min.y + 2 * JOCKEY.wheelRadius + JOCKEY.foot).toBeLessThanOrEqual(sleeve.min.y);
      }
      visual.dispose();
    });

    it.each(TRUCK_IDS)(
      'stows clear of the chassis rails of %s, folded either way up to the coupling limit',
      async (truckId) => {
        const { visual, both } = await rig();
        const truck = truckById(truckId);
        const a = truckAnchors(truck);
        const combination = resolveCombination(truck, spec);
        const rails = [1, -1].map(
          (side) =>
            new Box3(
              new Vector3(a.rearX, RAIL_BOTTOM, side * RAIL_HALF_GAP - RAIL_WIDTH / 2),
              new Vector3(a.frontX, FRAME_TOP, side * RAIL_HALF_GAP + RAIL_WIDTH / 2),
            ),
        );
        for (const step of [0, 5, 10, 15, 20]) {
          for (const sign of [-1, 1]) {
            const couplingAngle = sign * (combination.couplingLimit - (step * Math.PI) / 180);
            const snapshot = createSimulation(
              combination,
              { truck: { x: 0, y: 0, heading: 0 }, couplingAngle },
              () => null,
            ).snapshot();
            expect(snapshot.coupling.x).toBeCloseTo(a.coupling.x, 9);
            visual.update(snapshot);
            visual.object.updateMatrixWorld(true);
            let clearance = Infinity;
            for (const mesh of both) {
              const position = mesh.geometry.getAttribute('position');
              for (let i = 0; i < position.count; i++) {
                const point = new Vector3()
                  .fromBufferAttribute(position, i)
                  .applyMatrix4(mesh.matrixWorld);
                for (const rail of rails)
                  clearance = Math.min(clearance, rail.distanceToPoint(point));
              }
            }
            expect(clearance, `coupling angle ${couplingAngle.toFixed(3)}`).toBeGreaterThanOrEqual(
              RAIL_CLEARANCE,
            );
          }
        }
        visual.dispose();
      },
    );
  });
});

/** A glb with one coloured triangle per name, for the shapes `parseTrailerShell` must refuse. */
function glbOf(names: readonly string[]): ArrayBuffer {
  const data = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  const json = JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: names.map((_, i) => i) }],
    nodes: names.map((name, i) => ({ name, mesh: i })),
    meshes: names.map((name) => ({
      name,
      primitives: [{ attributes: { POSITION: 0, COLOR_0: 1 } }],
    })),
    buffers: [{ byteLength: data.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 36 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [1, 1, 0],
      },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
    ],
  });
  const text = new TextEncoder().encode(json.padEnd(Math.ceil(json.length / 4) * 4, ' '));
  const out = new Uint8Array(12 + 8 + text.length + 8 + data.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, text.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  view.setUint32(20 + text.length, data.byteLength, true);
  view.setUint32(24 + text.length, 0x004e4942, true);
  out.set(new Uint8Array(data.buffer), 28 + text.length);
  return out.buffer;
}

describe('parseTrailerShell', () => {
  it('accepts exactly a trailer, a dolly and a drawbar', async () => {
    const shell = await parseTrailerShell(glbOf(['dolly', 'drawbar', 'trailer']));
    expect([shell.trailer.mesh.name, shell.dolly.mesh.name, shell.drawbar.mesh.name]).toEqual([
      'trailer',
      'dolly',
      'drawbar',
    ]);
    expect([shell.trailer.lens, shell.dolly.lens, shell.drawbar.lens]).toEqual([null, null, null]);
  });

  it('accepts a lens mesh for the trailer', async () => {
    const shell = await parseTrailerShell(glbOf(['dolly', 'drawbar', 'trailer', 'trailer-lens']));
    expect(shell.trailer.lens?.name).toBe('trailer-lens');
  });

  it.each([
    ['only a trailer', ['trailer']],
    ['only a dolly', ['dolly']],
    ['no drawbar', ['trailer', 'dolly']],
    ['an extra mesh', ['trailer', 'dolly', 'drawbar', 'extra']],
    ['a lens twice', ['trailer', 'dolly', 'drawbar', 'trailer-lens', 'trailer-lens']],
    ['another asset', ['cab']],
  ])('rejects a glb with %s', async (_label, names) => {
    await expect(parseTrailerShell(glbOf(names))).rejects.toThrow(
      'expected [dolly, drawbar, trailer]',
    );
  });
});

describe('parseAnyTrailerShell', () => {
  const RIGID_NAMES = 'expected [jockey, jockey-leg, trailer]';
  it('reads a glb without a dolly as a rigid trailer with its jockey wheel', async () => {
    const shell = await parseAnyTrailerShell(
      glbOf(['jockey', 'jockey-leg', 'trailer', 'trailer-lens']),
    );
    if (isTurntableShell(shell)) throw new Error('a rigid trailer expected');
    expect([shell.trailer.mesh.name, shell.jockey.mesh.name, shell.jockeyLeg.mesh.name]).toEqual([
      'trailer',
      'jockey',
      'jockey-leg',
    ]);
  });

  it.each([
    ['no jockey wheel', ['trailer'], RIGID_NAMES],
    ['no jockey leg', ['trailer', 'jockey'], RIGID_NAMES],
    ['only a jockey wheel', ['jockey', 'jockey-leg'], RIGID_NAMES],
    ['an extra mesh', ['trailer', 'jockey', 'jockey-leg', 'extra'], RIGID_NAMES],
    ['a dolly and a jockey wheel', ['trailer', 'dolly', 'drawbar', 'jockey'], 'expected [dolly'],
  ])('rejects a glb with %s', async (_label, names, message) => {
    await expect(parseAnyTrailerShell(glbOf(names))).rejects.toThrow(message);
  });
});

/** Most the rigid drawbar's eye leaves its rest reach in plan over the eye's height range. */
const PLAN_DRIFT = 0.2;

describe.each(TURNTABLE_IDS)('drawbar pitch of %s', (id) => {
  const spec = turntableTrailerById(id);
  const f = trailerFrame(spec);
  const range = spec.eye.heightRange.value / 1000;
  const heights = [-range, -range / 3, 0, range / 3, range].map((dz) => f.a.eye.z + dz);
  const base = createSimulation(
    resolveCombination(truckById(TRUCK_IDS[0]), spec),
    { truck: { x: 0, y: 0, heading: 0 } },
    () => null,
  ).snapshot();
  const parked = (eyeHeight: number): SimSnapshot => ({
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
  /** The rest eye centre, carried by the drawbar's pitch, in the dolly frame (three axes). */
  const eyeIn = (dolly: Object3D, drawbar: Object3D): Vector3 => {
    dolly.updateMatrixWorld(true);
    return dolly.worldToLocal(
      new Vector3(f.a.eye.x, f.a.eye.z, 0).applyMatrix4(drawbar.matrixWorld),
    );
  };

  it('is level at the rest height and raises the eye to every height of its range', () => {
    expect(drawbarPitch(f, f.a.eye.z)).toBe(0);
    for (const h of heights) {
      const pitch = drawbarPitch(f, h);
      expect(Math.sign(pitch)).toBe(Math.sign(h - f.a.eye.z));
      const [dx, dz] = [f.a.eye.x - f.kink, f.a.eye.z - f.plateMid];
      expect(f.plateMid + dx * Math.sin(pitch) + dz * Math.cos(pitch)).toBeCloseTo(h, 9);
    }
  });

  it.each([false, true])(
    'pitches the drawbar (shell %s) to the hitch eye height and leaves the top-down view at rest',
    async (shelled) => {
      const d = deferred(await load(id));
      const visual = proceduralTrailer(spec, palette, d.shells);
      d.apply();
      visual.setLook(lookFor({ ...BALANCED, vehicleGlb: shelled }, 'day'));
      const { dolly, drawbar } = partsOf(visual);
      const drawn = meshesOf(drawbar).filter((m) => sees.cockpit.test(m.layers));
      expect(drawn).toHaveLength(1);
      const topDown = (): number[][] => {
        visual.object.updateMatrixWorld(true);
        return seenBy(visual.object, sees.topDown).map((m) => [...m.matrixWorld.elements]);
      };
      visual.update(base);
      const rest = topDown();
      expect(eyeIn(dolly, drawbar).y).toBeCloseTo(f.a.eye.z, 9);
      for (const h of heights) {
        visual.update(parked(h));
        const eye = eyeIn(dolly, drawbar);
        expect(eye.y).toBeCloseTo(h, 9);
        // a rigid bar: the eye swings on its arc about the hinge, off its rest reach in plan
        expect(Math.abs(eye.x - f.a.eye.x)).toBeLessThan(PLAN_DRIFT);
        expect(topDown()).toEqual(rest);
      }
      visual.dispose();
    },
  );
});
