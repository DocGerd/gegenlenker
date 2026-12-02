import { MathUtils } from 'three';
import { describe, expect, it } from 'vitest';
import { truckAnchors } from '../vehicles/anchors';
import { cabGlass, sillAt } from '../vehicles/cab';
import { trucks } from '../vehicles/registry';
import { cabShellParams, CAB_HEIGHT, FRAME_TOP } from './cab-dims';
import { COCKPIT_FOV, COCKPIT_PITCH } from './cockpit-camera';
import { CLEAR_CONE_DEG } from './cockpit-interior';
import {
  CLEAR_CONE_HALF_DEG,
  DOOR_THICKNESS,
  DOOR_TOP_OVER_SILL,
  interiorShellParams,
  type Solid,
  type Vec3,
  VIEW_FOV_DEG,
  VIEW_PITCH_DEG,
  viewCoords,
  WHEEL,
  wheelPivot,
} from './interior-dims';
import {
  ALPHA_STEP,
  interiorStyle,
  SURFACES,
  surfaceAlpha,
  surfaceIndex,
} from './interior/interior-style';
import { add, anchorsOf, cross, dot, mul, sub } from './interior/kernel';
import { doorCards } from './interior/doors';
import { pillars } from './interior/pillars';

describe('the camera and cone copies', () => {
  it('equal the cockpit camera and the flat overlay', () => {
    expect(VIEW_FOV_DEG).toBe(COCKPIT_FOV);
    expect(VIEW_PITCH_DEG).toBeCloseTo(-MathUtils.radToDeg(COCKPIT_PITCH), 9);
    expect(CLEAR_CONE_HALF_DEG).toBe(CLEAR_CONE_DEG);
  });
});

describe('the surface alpha', () => {
  it('decodes every surface from any byte nearer its own than a neighbour’s', () => {
    const reach = ALPHA_STEP / 2 - 1;
    for (const surface of SURFACES) {
      for (let jitter = -reach; jitter <= reach; jitter++) {
        const byte = Math.min(255, surfaceAlpha(surface) + jitter);
        expect(SURFACES[surfaceIndex(byte / 255)], `${surface} ${jitter}`).toBe(surface);
      }
    }
    expect(surfaceAlpha('plastic')).toBe(255);
    expect(Math.min(...SURFACES.map(surfaceAlpha))).toBeGreaterThan(0);
  });
});

const vertices = (solids: readonly Solid[]): Vec3[] => solids.flatMap((s) => [...s.verts]);

describe.each(trucks)('interior of $id', (spec) => {
  const { eye, frontX } = truckAnchors(spec);
  const eyePoint: Vec3 = [eye.x, eye.y, eye.z];
  const cab = cabShellParams(spec);
  const params = interiorShellParams(spec);
  const tanCone = Math.tan(MathUtils.degToRad(CLEAR_CONE_HALF_DEG));

  it('keeps the dash, door tops and wheel out of the forward sight cone', () => {
    for (const name of ['interior', 'wheel'] as const) {
      for (const v of vertices(params.meshes[name])) {
        const { across, up, depth } = viewCoords(eyePoint, v);
        if (depth <= 0 || Math.abs(across / depth) > tanCone) continue;
        expect(up / depth, `${name} ${v.join()}`).toBeLessThan(-tanCone);
      }
    }
  });

  it('keeps the dash top at or under the glass sill and every part in the cab', () => {
    const sill = FRAME_TOP + cab.cab.glassSill;
    const halfWidth = cab.width / 2;
    const rear = frontX - cab.cabLength;
    for (const name of ['interior', 'wheel', 'header', 'pillars'] as const) {
      for (const [x, y, z] of vertices(params.meshes[name])) {
        expect(x, name).toBeGreaterThanOrEqual(rear);
        expect(x, name).toBeLessThanOrEqual(frontX);
        expect(Math.abs(y), name).toBeLessThanOrEqual(halfWidth);
        expect(z, name).toBeGreaterThanOrEqual(FRAME_TOP);
        expect(z, name).toBeLessThanOrEqual(CAB_HEIGHT);
      }
    }
    const [top] = params.meshes.interior;
    const glassFace = Math.max(...(top?.verts.map((v) => v[0]) ?? []));
    for (const v of top?.verts ?? []) {
      if (v[0] === glassFace) expect(v[2]).toBeLessThanOrEqual(sill + 1e-6);
    }
  });

  it('seats the wheel at the eye, ahead of it', () => {
    const rim = vertices(params.meshes.wheel);
    const lateral = rim.map(([, y]) => y);
    expect((Math.max(...lateral) + Math.min(...lateral)) / 2).toBeCloseTo(eye.y, 2);
    expect(Math.min(...rim.map(([x]) => x))).toBeGreaterThan(eye.x);
  });

  it('shades every round part smooth: the wheel and the pads, with a unit normal per vertex that agrees with every face', () => {
    const round = Object.values(params.meshes).flatMap((m) => m.filter((s) => s.normals));
    expect(params.meshes.wheel.every((s) => s.normals)).toBe(true);
    expect(round.length).toBeGreaterThan(params.meshes.wheel.length);
    for (const part of round) {
      const { normals = [], verts, faces } = part;
      expect(normals, part.hue).toHaveLength(verts.length);
      for (const n of normals) expect(Math.hypot(...n)).toBeCloseTo(1, 3);
      for (const face of faces) {
        const [p, q, r] = face.map((v) => verts[v] as Vec3);
        const geometric = cross(sub(q as Vec3, p as Vec3), sub(r as Vec3, p as Vec3));
        const average = face.reduce<Vec3>((sum, v) => add(sum, normals[v] as Vec3), [0, 0, 0]);
        expect(dot(geometric, average)).toBeGreaterThan(0);
      }
    }
  });

  it('shades the dash top, its binnacle and the dial bezels smooth, with every vertex normal on the same side as its faces', () => {
    const smooth = params.meshes.interior.filter((part) => part.normals !== undefined);
    expect(smooth.length).toBeGreaterThan(8);
    for (const { normals = [], verts, faces, hue } of smooth) {
      expect(normals, hue).toHaveLength(verts.length);
      for (const n of normals) expect(Math.hypot(...n)).toBeCloseTo(1, 3);
      for (const face of faces) {
        const [p, q, r] = face.map((v) => verts[v] as Vec3);
        const geometric = cross(sub(q as Vec3, p as Vec3), sub(r as Vec3, p as Vec3));
        for (const v of face) expect(dot(geometric, normals[v] as Vec3), hue).toBeGreaterThan(0);
      }
    }
  });

  it('draws the dials, display and warning lamps in the hues the night glow keys on', () => {
    const { cluster } = interiorStyle(spec);
    const used = new Set(params.meshes.interior.map((part) => part.hue));
    for (const key of [
      cluster.dialFace,
      cluster.mark,
      cluster.redline,
      cluster.needle,
      cluster.display,
      ...cluster.lamps,
    ]) {
      expect(used.has(key), key).toBe(true);
      expect(params.hues).toHaveProperty(key);
    }
    expect(new Set(cluster.lamps).size).toBe(cluster.lamps.length);
  });

  it('names a surface for every solid and shades each part as what it is made of', () => {
    const all = Object.values(params.meshes).flat();
    expect(all.every((part) => part.surface !== undefined)).toBe(true);
    expect(params.meshes.wheel[0]?.surface).toBe('grip');
    const { cluster, console: panel } = interiorStyle(spec);
    const lit = new Set([
      cluster.mark,
      cluster.redline,
      cluster.needle,
      cluster.display,
      ...cluster.lamps,
      panel.glyph,
      panel.hazard,
      panel.radioDisplay,
    ]);
    const glowing = all.filter((part) => part.surface === 'glow' || part.surface === 'telltale');
    expect(glowing.length).toBeGreaterThan(0);
    for (const part of glowing) expect(lit.has(part.hue), part.hue).toBe(true);
    for (const surface of ['fabric', 'rubber', 'metal'] as const) {
      expect(
        all.some((part) => part.surface === surface),
        surface,
      ).toBe(true);
    }
  });

  it('turns the wheel about its centre, on an axis normal to the rim that points at the driver', () => {
    const { centre, axis } = wheelPivot(anchorsOf(spec));
    expect(Math.hypot(...axis)).toBeCloseTo(1, 9);
    expect(dot(axis, sub(eyePoint, centre))).toBeGreaterThan(0);
    const [rim] = params.meshes.wheel;
    const verts = rim?.verts ?? [];
    for (const v of verts)
      expect(Math.abs(dot(sub(v, centre), axis))).toBeLessThanOrEqual(WHEEL.tubeRadius + 1e-6);
    expect(Math.max(...verts.map((v) => Math.hypot(...sub(v, centre))))).toBeCloseTo(
      WHEEL.radius,
      3,
    );
  });

  it('gives the rim normals that point away from the tube, not into it', () => {
    const { centre, axis } = wheelPivot(anchorsOf(spec));
    const { verts = [], normals = [] } = params.meshes.wheel[0] ?? {};
    verts.forEach((v, i) => {
      const offset = sub(v, centre);
      const inPlane = sub(offset, mul(axis, dot(offset, axis)));
      const tubeCentre = add(
        centre,
        mul(inPlane, (WHEEL.radius - WHEEL.tubeRadius) / Math.hypot(...inPlane)),
      );
      expect(dot(normals[i] as Vec3, sub(v, tubeCentre)), `vertex ${String(i)}`).toBeGreaterThan(0);
    });
  });

  it('runs the door tops along the side glass, at most DOOR_TOP_OVER_SILL over its lower edge', () => {
    const { sideRear, sideSill } = cabGlass(spec);
    const a = anchorsOf(spec);
    const over = (x: number, z: number): number => z - sillAt(sideSill, x);
    // the doors outboard of the door cards, under the window frame's rail
    const door = vertices(params.meshes.interior).filter(
      ([x, y, z]) =>
        Math.abs(y) > a.inner + 1e-6 && x >= sideRear && x <= a.glass && z < a.glassTop - 0.1,
    );
    expect(door.length).toBeGreaterThan(0);
    for (const [x, , z] of door) {
      // the B-pillar's seal rests level on the door's rear end, over a falling sill
      expect(over(x, z), `x=${x}`).toBeLessThanOrEqual(DOOR_TOP_OVER_SILL + 0.005);
    }
    for (const [x] of sideSill) {
      const top = door.filter(([u]) => Math.abs(u - x) < 1e-5).map(([u, , z]) => over(u, z));
      expect(Math.max(...top), `x=${x}`).toBeCloseTo(DOOR_TOP_OVER_SILL, 5);
    }
  });

  it('puts the door tops against the cab sides', () => {
    const half = cab.width / 2;
    const ys = vertices(params.meshes.interior).map(([, y]) => Math.abs(y));
    expect(Math.max(...ys)).toBeCloseTo(half, 6);
    expect(ys.some((y) => Math.abs(y - (half - DOOR_THICKNESS)) < 1e-6)).toBe(true);
  });

  it('stands each grab handle inside its A-pillar as the driver sees it, so it hides nothing the pillar does not', () => {
    const yaw = (v: Vec3): number => Math.atan2(v[1] - eye.y, v[0] - eye.x);
    const pitch = (v: Vec3): number =>
      Math.atan2(v[2] - eye.z, Math.hypot(v[0] - eye.x, v[1] - eye.y));
    const margin = MathUtils.degToRad(0.5);
    const parts = pillars(anchorsOf(spec), interiorStyle(spec));
    for (const side of [-1, 1]) {
      const [trim, , , ...handle] = parts.filter(
        (part) => Math.sign(part.verts[0]?.[1] ?? 0) === side,
      );
      expect(handle).toHaveLength(3);
      expect(handle[0]?.surface).toBe('grip');
      const body = trim?.verts ?? [];
      const zs = body.map((v) => v[2]);
      const ring = (z: number): number[] => body.filter((v) => v[2] === z).map(pitch);
      const yaws = body.map(yaw);
      for (const v of vertices(handle)) {
        expect(yaw(v), v.join()).toBeGreaterThan(Math.min(...yaws) + margin);
        expect(yaw(v), v.join()).toBeLessThan(Math.max(...yaws) - margin);
        expect(pitch(v), v.join()).toBeGreaterThan(Math.max(...ring(Math.min(...zs))) + margin);
        expect(pitch(v), v.join()).toBeLessThan(Math.min(...ring(Math.max(...zs))) - margin);
      }
    }
  });

  it('keeps the door release on the upper panel, under its top roll, where the sill steps down', () => {
    const a = anchorsOf(spec);
    const { doors } = interiorStyle(spec);
    const cards = doorCards(a, interiorStyle(spec));
    for (const side of [-1, 1]) {
      const own = cards.filter((part) => Math.sign(part.verts[0]?.[1] ?? 0) === side);
      const panel = own.find((part) => part.hue === doors.panel);
      const column = (i: number): { x: number; bottom: number; top: number } => ({
        x: panel?.verts[4 * i]?.[0] ?? NaN,
        bottom: panel?.verts[4 * i]?.[2] ?? NaN,
        top: panel?.verts[4 * i + 2]?.[2] ?? NaN,
      });
      const columns = Array.from({ length: (panel?.verts.length ?? 0) / 4 }, (_, i) => column(i));
      const release = own.filter(
        (part) =>
          (part.hue === doors.switchPlate || part.hue === doors.pull) &&
          Math.min(...part.verts.map((v) => v[0])) > eye.x + 0.39,
      );
      expect(release).toHaveLength(2);
      for (const [x, , z] of vertices(release)) {
        const k = columns.findIndex((_, i) => x <= (columns[i + 1]?.x ?? Infinity));
        const [lo, hi] = [columns[k], columns[k + 1]];
        if (lo === undefined || hi === undefined) throw new Error(`no panel at x=${String(x)}`);
        const t = (x - lo.x) / (hi.x - lo.x);
        expect(z, `x=${x}`).toBeGreaterThan(lo.bottom + t * (hi.bottom - lo.bottom));
        expect(z, `x=${x}`).toBeLessThan(lo.top + t * (hi.top - lo.top) - 0.03);
      }
    }
  });
});
