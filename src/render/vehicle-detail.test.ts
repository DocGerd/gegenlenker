import type { BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import type { TruckSpec } from '../contracts/vehicle';
import { truckAnchors } from '../vehicles/anchors';
import { sillAt } from '../vehicles/cab';
import { trucks } from '../vehicles/registry';
import { bodyFrontX, FLOOR_TOP, rearTyreSet, TRUCK_WHEEL_WIDTH } from './body-dims';
import { cabShellParams, FRAME_TOP, RAIL_BOTTOM, TRUCK_WHEEL_RADIUS } from './cab-dims';
import { GLASS_SLOT, SLOT_ATTRIBUTE } from './lamp-lens';
import { truckDetail } from './vehicle-detail';

const EPS = 1e-4;

function cabFront(spec: TruckSpec): BufferGeometry {
  const a = truckAnchors(spec);
  return truckDetail({
    spec,
    halfWidth: spec.width.value / 2000,
    frontX: a.frontX,
    rearX: a.rearX,
    bodyFront: bodyFrontX(a.frontX),
    frameTop: FRAME_TOP,
    floorTop: FLOOR_TOP,
    railBottom: RAIL_BOTTOM,
    rearAxleX: a.rearAxle.x,
    rearTrack: spec.rearTrack.value / 1000,
    rearTyres: rearTyreSet('single'),
    wheelRadius: TRUCK_WHEEL_RADIUS,
    frontAxleX: a.frontAxle.x,
    frontHub: TRUCK_WHEEL_RADIUS + a.frontAxle.z,
    frontTrack: spec.frontTrack.value / 1000,
    frontWheelWidth: TRUCK_WHEEL_WIDTH,
    wheelDetail: false,
  }).cabFront;
}

describe('procedural cab side glass', () => {
  it.each(trucks)(
    '$id: its lower edge follows the sill line, its top the windscreen top',
    (spec) => {
      const geometry = cabFront(spec);
      const position = geometry.getAttribute('position');
      const slot = geometry.getAttribute(SLOT_ATTRIBUTE);
      const { cab, frameTop } = cabShellParams(spec);
      const top = frameTop + cab.glassSill + cab.glassHeight;
      const half = spec.width.value / 2000;
      const lowest = new Map<number, number>();
      let highest = -Infinity;
      for (let i = 0; i < position.count; i++) {
        // Three space: z = -y, so only the side panes lie at |z| >= half; the windscreen is at the front
        if (slot.getX(i) !== GLASS_SLOT || Math.abs(position.getZ(i)) < half) continue;
        const [x, y] = [position.getX(i), position.getY(i)];
        const key = Math.round(x * 1e4);
        lowest.set(key, Math.min(lowest.get(key) ?? Infinity, y));
        highest = Math.max(highest, y);
      }
      expect(lowest.size).toBeGreaterThan(1);
      for (const [key, y] of lowest) {
        expect(Math.abs(y - sillAt(cab.sideSill, key / 1e4))).toBeLessThan(EPS);
      }
      expect(highest).toBeCloseTo(top, 4);
    },
  );
});
