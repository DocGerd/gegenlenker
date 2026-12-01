import { MathUtils } from 'three';
import { describe, expect, it } from 'vitest';
import { truckAnchors } from '../vehicles/anchors';
import { trucks } from '../vehicles/registry';
import { cabShellParams, CAB_HEIGHT, FRAME_TOP } from './cab-dims';
import { COCKPIT_FOV, COCKPIT_PITCH } from './cockpit-camera';
import { CLEAR_CONE_DEG } from './cockpit-interior';
import {
  CLEAR_CONE_HALF_DEG,
  DOOR_THICKNESS,
  interiorShellParams,
  type Solid,
  type Vec3,
  VIEW_FOV_DEG,
  VIEW_PITCH_DEG,
  viewCoords,
  wheelPivot,
} from './interior-dims';
import { add, anchorsOf, cross, dot, sub } from './interior/kernel';

describe('the camera and cone copies', () => {
  it('equal the cockpit camera and the flat overlay', () => {
    expect(VIEW_FOV_DEG).toBe(COCKPIT_FOV);
    expect(VIEW_PITCH_DEG).toBeCloseTo(-MathUtils.radToDeg(COCKPIT_PITCH), 9);
    expect(CLEAR_CONE_HALF_DEG).toBe(CLEAR_CONE_DEG);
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

  it('shades the wheel smooth: a unit normal per vertex that agrees with every face', () => {
    for (const part of params.meshes.wheel) {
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

  it('turns the wheel about its centre, on an axis normal to the rim', () => {
    const { centre, axis } = wheelPivot(anchorsOf(spec));
    expect(Math.hypot(...axis)).toBeCloseTo(1, 9);
    const [rim] = params.meshes.wheel;
    const reach = (rim?.verts ?? []).map((v) => Math.hypot(...sub(v, centre)));
    for (const v of rim?.verts ?? [])
      expect(Math.abs(dot(sub(v, centre), axis))).toBeLessThan(0.0171);
    expect(Math.max(...reach)).toBeCloseTo(0.21, 3);
  });

  it('puts the door tops against the cab sides', () => {
    const half = cab.width / 2;
    const ys = vertices(params.meshes.interior).map(([, y]) => Math.abs(y));
    expect(Math.max(...ys)).toBeCloseTo(half, 6);
    expect(ys.some((y) => Math.abs(y - (half - DOOR_THICKNESS)) < 1e-6)).toBe(true);
  });
});
