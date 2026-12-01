import { Euler, Mesh, Vector3, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { ScenePalette } from '../contracts/render';
import type { ControlVector, SimSnapshot } from '../contracts/sim';
import type { RigParams } from '../contracts/vehicle';
import { createSimulation } from '../sim/simulation';
import { truckAnchors } from '../vehicles/anchors';
import { avsDw50De15 as avs } from '../vehicles/avs-dw-50-de-15';
import { truckById, turntableTrailerById } from '../vehicles/registry';
import { maxRoadWheelAngle, resolveCombination } from '../vehicles/resolve';
import { RIGID_KINDS, rigidParams, rigidSpec } from '../vehicles/rigid-fixture';
import { TRUCK_WHEEL_RADIUS } from './cab-dims';
import { lookFor } from './look';
import { KEYS } from './palette';
import { QUALITY_FLAGS } from './quality';
import { rigidFrame, trailerFrame } from './trailer-dims';
import { proceduralTrailer, proceduralTruck, WHEEL_SET_NAME } from './vehicle-visual';
import { createOdometer, rollAngle, steerYaw } from './wheel-roll';

const palette = Object.fromEntries(Object.keys(KEYS).map((k) => [k, 0x808080])) as ScenePalette;
const HIGH = lookFor(QUALITY_FLAGS.high, 'day');
const START = { truck: { x: 0, y: 0, heading: 0 } };
const truck = truckById('man-tgm-18-290-gkw');
const trailer = turntableTrailerById('krone-azw-18');

const heading = (angle: number) => ({ x: 0, y: 0, heading: angle });
const wheelSets = (root: Object3D): Mesh[] => {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof Mesh && o.name === WHEEL_SET_NAME && o.visible) out.push(o as Mesh);
  });
  return out;
};
/** Where the top of a tyre goes under the mesh's roll, relative to the hub, in Three space. */
const tyreTop = (mesh: Mesh, radius: number): Vector3 =>
  new Vector3(0, radius, 0).applyEuler(new Euler(0, 0, mesh.rotation.z));

function drive(params: RigParams, control: Partial<ControlVector>, steps: number): SimSnapshot[] {
  const sim = createSimulation(params, START, () => null);
  const shots = [sim.snapshot()];
  for (let i = 0; i < steps; i++) {
    shots.push(sim.step({ steer: 0, lever: 0.6, brake: false, gear: 'D', ...control }));
  }
  return shots;
}

describe('rollAngle', () => {
  it('turns the top of the tyre forward, and backward in reverse', () => {
    const R = 0.5;
    const top = (distance: number): Vector3 =>
      new Vector3(0, R, 0).applyEuler(new Euler(0, 0, rollAngle(distance, R)));
    expect(top(0.01).x).toBeGreaterThan(0);
    expect(top(-0.01).x).toBeLessThan(0);
    expect(top(0.01).x).toBeCloseTo(R * Math.sin(0.01 / R), 12);
  });

  it('is the distance over the radius, and wraps at one turn', () => {
    expect(rollAngle(1, 0.5)).toBeCloseTo(-2, 12);
    expect(rollAngle(2 * Math.PI * 0.5, 0.5)).toBeCloseTo(0, 12);
    expect(rollAngle(-0.25, 0.5)).toBeCloseTo(0.5, 12);
  });
});

describe('steerYaw', () => {
  it('keeps an angle within the limit and clamps the rest, either way', () => {
    expect(steerYaw(0.1, 0.5)).toBe(0.1);
    expect(steerYaw(-0.1, 0.5)).toBe(-0.1);
    expect(steerYaw(2, 0.5)).toBe(0.5);
    expect(steerYaw(-2, 0.5)).toBe(-0.5);
  });
});

describe('createOdometer', () => {
  it('sums the distance along the heading, signed, whichever way the body points', () => {
    const odometer = createOdometer();
    const turned = Math.PI / 2;
    odometer.advance(0, heading(turned));
    odometer.advance(1, { x: 0, y: 1, heading: turned });
    expect(odometer.distance).toBeCloseTo(1, 12);
    odometer.advance(2, { x: 0, y: -0.5, heading: turned });
    expect(odometer.distance).toBeCloseTo(-0.5, 12);
  });

  it('stands still with the pose and starts over when the step goes backwards', () => {
    const odometer = createOdometer();
    odometer.advance(0, heading(0));
    odometer.advance(1, { x: 2, y: 0, heading: 0 });
    odometer.advance(1, { x: 2, y: 0, heading: 0 });
    expect(odometer.distance).toBe(2);
    odometer.advance(0, heading(0));
    expect(odometer.distance).toBe(0);
  });

  it('sums the path of a body on a circle, not the chord from its start', () => {
    const odometer = createOdometer();
    const radius = 10;
    const steps = 50;
    for (let i = 0; i <= steps; i++) {
      const angle = ((Math.PI / 2) * i) / steps;
      odometer.advance(i, {
        x: radius * Math.sin(angle),
        y: radius * (1 - Math.cos(angle)),
        heading: angle,
      });
    }
    expect(odometer.distance).toBeCloseTo((Math.PI / 2) * radius, 2);
  });

  it('rolls a steered axle further than the axle midpoint', () => {
    const odometer = createOdometer();
    odometer.advance(0, heading(0), 0.4);
    odometer.advance(1, { x: 1, y: 0, heading: 0 }, 0.4);
    expect(odometer.steered).toBeCloseTo(1 / Math.cos(0.4), 12);
    expect(odometer.distance).toBe(1);
  });
});

describe('the truck wheels', () => {
  const params = resolveCombination(truck, trailer);
  const rear = (root: Object3D): Mesh[] => wheelSets(root);

  const driven = (control: Partial<ControlVector>) => {
    const visual = proceduralTruck(truck, palette);
    visual.setLook(HIGH);
    const shots = drive(params, control, 400);
    for (const shot of shots) visual.update(shot);
    return { visual, last: shots.at(-1) as SimSnapshot };
  };

  it('roll with the distance travelled, the top of the tyre moving forward', () => {
    const { visual, last } = driven({ gear: 'D' });
    const distance = last.truck.x;
    expect(distance).toBeGreaterThan(1);
    const [axle] = rear(visual.object);
    expect(rear(visual.object)).toHaveLength(1);
    const expected = -(distance / TRUCK_WHEEL_RADIUS) % (2 * Math.PI);
    expect((axle as Mesh).rotation.z).toBeCloseTo(expected, 6);
  });

  it('roll backwards in reverse', () => {
    const { visual, last } = driven({ gear: 'R' });
    expect(last.truck.x).toBeLessThan(-1);
    const expected = -(last.truck.x / TRUCK_WHEEL_RADIUS) % (2 * Math.PI);
    expect(expected).toBeGreaterThan(0);
    expect((rear(visual.object)[0] as Mesh).rotation.z).toBeCloseTo(expected, 6);
  });

  it('stand still with the truck', () => {
    const { visual, last } = driven({});
    const before = rear(visual.object).map((m) => m.rotation.z);
    visual.update(last);
    visual.update({ ...last, speed: 0 });
    expect(rear(visual.object).map((m) => m.rotation.z)).toEqual(before);
  });

  it('keep no roll without the detailed wheels', () => {
    const visual = proceduralTruck(truck, palette);
    visual.setLook(lookFor(QUALITY_FLAGS.low, 'day'));
    for (const shot of drive(params, {}, 30)) visual.update(shot);
    expect(wheelSets(visual.object)).toHaveLength(0);
  });

  describe('steering', () => {
    const limit = maxRoadWheelAngle(truck);
    const frontAxleX = truckAnchors(truck).frontAxle.x;
    const pivots = (root: Object3D): Object3D[] =>
      root.children.filter((c) => Math.abs(c.position.x - frontAxleX) < 1e-9 && c.position.z !== 0);
    const steered = (roadWheelAngle: number): Object3D[] => {
      const visual = proceduralTruck(truck, palette);
      visual.setLook(HIGH);
      const [first] = drive(params, {}, 0);
      visual.update({ ...(first as SimSnapshot), roadWheelAngle });
      return pivots(visual.object);
    };
    /** The sim-plane y of the direction a wheel rolls in: left is positive. */
    const leftness = (pivot: Object3D): number =>
      -new Vector3(1, 0, 0).applyEuler(pivot.rotation).z;

    it('yaws both front wheels left for a left road-wheel angle, and right for a right one', () => {
      expect(steered(0.2)).toHaveLength(2);
      for (const pivot of steered(0.2)) {
        expect(pivot.rotation.y).toBeCloseTo(0.2, 12);
        expect(leftness(pivot)).toBeGreaterThan(0);
      }
      for (const pivot of steered(-0.2)) expect(leftness(pivot)).toBeLessThan(0);
    });

    it('rolls the front rims by the path of the steered hub, further than the rear axle goes', () => {
      const visual = proceduralTruck(truck, palette);
      visual.setLook(HIGH);
      const shots = drive(params, { steer: 1, lever: 1 }, 150);
      for (const shot of shots) visual.update(shot);
      const last = shots.at(-1) as SimSnapshot;
      expect(last.roadWheelAngle).toBeGreaterThan(0.5);
      const hub = ({ truck: t }: SimSnapshot): [number, number] => [
        t.x + frontAxleX * Math.cos(t.heading),
        t.y + frontAxleX * Math.sin(t.heading),
      ];
      const travelled = (at: (s: SimSnapshot) => [number, number]): number =>
        shots.slice(1).reduce((sum, shot, i) => {
          const [x0, y0] = at(shots[i] as SimSnapshot);
          const [x1, y1] = at(shot);
          return sum + Math.hypot(x1 - x0, y1 - y0);
        }, 0);
      const path = travelled(hub);
      const rear = travelled(({ truck: t }) => [t.x, t.y]);
      // within one turn of the tyre, so the wrap does not hide a miss
      expect(path).toBeLessThan(2 * Math.PI * TRUCK_WHEEL_RADIUS);
      expect(path - rear).toBeGreaterThan(0.2);
      const rims = pivots(visual.object).flatMap((p) =>
        p.children.filter((c): c is Mesh => c instanceof Mesh && c.rotation.z !== 0),
      );
      expect(rims).toHaveLength(2);
      for (const rim of rims) expect(-rim.rotation.z * TRUCK_WHEEL_RADIUS).toBeCloseTo(path, 2);
    });

    it('never turns past the steer limit', () => {
      for (const pivot of steered(limit + 1)) expect(pivot.rotation.y).toBeCloseTo(limit, 12);
      for (const pivot of steered(-limit - 1)) expect(pivot.rotation.y).toBeCloseTo(-limit, 12);
    });
  });
});

describe('the trailer wheels', () => {
  const cases = [
    [
      'turntable trailer',
      resolveCombination(truck, trailer),
      trailerFrame(trailer).radius,
      () => proceduralTrailer(trailer, palette),
    ],
    [
      'AVS light-mast trailer',
      resolveCombination(truck, avs),
      rigidFrame(avs).radius,
      () => proceduralTrailer(avs, palette),
    ],
    ...RIGID_KINDS.map((kind) => {
      const spec = rigidSpec(kind);
      return [
        `rigid ${kind} trailer`,
        rigidParams(truck, kind),
        rigidFrame(spec).radius,
        () => proceduralTrailer(spec, palette),
      ] as const;
    }),
  ] as const;

  it.each(cases)(
    'every axle of the %s rolls with the distance, forward and in reverse',
    (_n, params, radius, make) => {
      for (const gear of ['D', 'R'] as const) {
        const visual = make();
        visual.setLook(HIGH);
        const shots = drive(params, { gear }, 400);
        for (const shot of shots) visual.update(shot);
        const distance =
          (shots.at(-1) as SimSnapshot).trailer.x - (shots[0] as SimSnapshot).trailer.x;
        expect(Math.sign(distance)).toBe(gear === 'D' ? 1 : -1);
        const sets = wheelSets(visual.object);
        expect(sets.length).toBeGreaterThanOrEqual(1);
        const expected = -(distance / radius) % (2 * Math.PI);
        for (const mesh of sets) {
          expect(mesh.rotation.z).toBeCloseTo(expected, 6);
        }
      }
    },
  );

  it.each(cases)(
    'the top of every tyre of the %s moves the way the trailer does',
    (_n, params, radius, make) => {
      for (const gear of ['D', 'R'] as const) {
        const visual = make();
        visual.setLook(HIGH);
        const shots = drive(params, { gear }, 6);
        for (const shot of shots) visual.update(shot);
        const first = shots[0] as SimSnapshot;
        const moved = (shots.at(-1) as SimSnapshot).trailer.x - first.trailer.x;
        expect(Math.abs(moved)).toBeGreaterThan(0);
        expect(Math.abs(moved)).toBeLessThan(radius);
        for (const mesh of wheelSets(visual.object)) {
          expect(Math.sign(tyreTop(mesh, radius).x)).toBe(Math.sign(moved));
        }
      }
    },
  );

  it('rolls the dolly wheels too', () => {
    const visual = proceduralTrailer(trailer, palette);
    visual.setLook(HIGH);
    for (const shot of drive(resolveCombination(truck, trailer), {}, 60)) visual.update(shot);
    const dolly = wheelSets(visual.object.children[0] as Object3D);
    const rest = wheelSets(visual.object.children[1] as Object3D);
    expect(dolly).toHaveLength(1);
    expect(rest.length).toBeGreaterThanOrEqual(1);
    expect((dolly[0] as Mesh).rotation.z).toBeLessThan(0);
  });
});
