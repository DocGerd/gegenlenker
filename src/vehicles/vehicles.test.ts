import { describe, expect, it } from 'vitest';
import { hasTurntable, TRAILER_IDS, TRUCK_IDS } from '../contracts/vehicle';
import type { Param, TrailerSpec, TurntableTrailerSpec } from '../contracts/vehicle';
import { trailerAnchors, truckAnchors } from './anchors';
import { trailerById, trailers, truckById, trucks } from './registry';
import { maxRoadWheelAngle, resolveCombination, resolveCoupling } from './resolve';
import { RIGID_KINDS, rigidSpec } from './rigid-fixture';
import { estimate } from './sources';
import { swapBodies, swapParamsOf } from './swap-body';
import { validatePair, validateTrailer, validateTruck } from './validate';

const man = truckById('man-le-18-280');
const arocs = truckById('arocs-1835-ak');
const turntable = (t: TrailerSpec): TurntableTrailerSpec => {
  if (t.joint !== 'turntable') throw new Error(`${t.id} has no turntable`);
  return t;
};
const krone = turntable(trailerById('krone-azw-18'));
const hueffermann = turntable(trailerById('hueffermann-hpa-24-81-l'));

const deg = (rad: number): number => (rad * 180) / Math.PI;

function params(node: unknown): Param[] {
  if (typeof node !== 'object' || node === null) return [];
  if ('value' in node && 'status' in node && 'source' in node) return [node as Param];
  return Object.values(node).flatMap(params);
}

describe('vehicle data', () => {
  it('gives every parameter a finite value and a source', () => {
    for (const spec of [...trucks, ...trailers, ...swapBodies]) {
      const all = params(spec);
      expect(all.length).toBeGreaterThan(0);
      for (const p of all) {
        expect(Number.isFinite(p.value)).toBe(true);
        if (p.status === 'sourced') expect(p.source).toMatch(/^https:\/\//);
        else expect(p.source.trim()).not.toBe('');
      }
    }
  });

  it('keeps sourced lengths consistent', () => {
    expect(arocs.frontOverhang.value + arocs.wheelbase.value + arocs.rearOverhang.value).toBe(
      arocs.length?.value,
    );
    expect(arocs.length?.value).toBe(6785);
    for (const [trailer, length] of [
      [krone, 9045],
      [hueffermann, 10420],
    ] as const) {
      expect(trailer.lengthToEye?.value).toBe(length);
      expect(trailer.drawbar.value + trailer.wheelbase.value + trailer.rearOverhang.value).toBe(
        length,
      );
    }
  });

  it('declares rear axle spacing exactly for multi-axle groups', () => {
    for (const r of trailers) {
      expect([1, 2]).toContain(r.rearAxleCount.value);
      expect(r.rearAxleSpacing !== undefined).toBe(r.rearAxleCount.value > 1);
    }
  });

  it('places the eye inside the cab and the mirrors outside the body', () => {
    for (const t of trucks) {
      expect(t.eye.leftOfCentre.value).toBeGreaterThan(0);
      expect(t.eye.leftOfCentre.value).toBeLessThan(t.width.value / 2);
      expect(t.eye.behindBumper.value).toBeLessThan(t.frontOverhang.value + t.wheelbase.value);
      expect(t.mirror.lateral.value).toBeGreaterThanOrEqual(t.width.value / 2);
    }
  });

  it('keeps pivot limits between 0 and 90 degrees', () => {
    for (const r of trailers) {
      const limits =
        r.joint === 'turntable' ? [r.couplingLimit, r.turntableLimit] : [r.couplingLimit];
      for (const { value: limit } of limits) {
        expect(limit).toBeGreaterThan(0);
        expect(limit).toBeLessThan(90);
      }
    }
  });

  it('leaves clearance between truck rear and trailer front for every pair', () => {
    for (const t of trucks) {
      for (const r of trailers) {
        const clearance =
          t.couplingOffset.value + r.drawbar.value - r.frontOverhang.value - t.rearOverhang.value;
        expect(clearance).toBeGreaterThanOrEqual(500);
      }
    }
  });
});

describe('resolution', () => {
  it('calibrates full lock from the turning radius', () => {
    expect(deg(maxRoadWheelAngle(man))).toBeCloseTo(34.01, 1);
    expect(deg(maxRoadWheelAngle(arocs))).toBeCloseTo(32.46, 1);
  });

  it('resolves a combination to metres and radians', () => {
    const p = resolveCombination(man, krone);
    if (!hasTurntable(p)) throw new Error('turntable trailer');
    expect(p).toMatchObject({
      wheelbase: 3.9,
      couplingOffset: 1.25,
      drawbar: 2.95,
      trailerWheelbase: 5.17,
      truckFront: 5.22,
      truckRear: 1.1,
      trailerFrontOverhang: 1.355,
      trailerRearOverhang: 0.925,
      steerRate: 0.6,
    });
    expect(p.couplingLimit).toBeCloseTo((80 * Math.PI) / 180, 12);
    expect(p.turntableLimit).toBeCloseTo((85 * Math.PI) / 180, 12);
  });

  it('keeps the far catch angle inside the funnel wall by the jaw friction angle', () => {
    const wall = Math.atan2(0.126, 0.135);
    expect(resolveCoupling(man, krone).farAngle).toBeCloseTo(wall - Math.atan(0.1), 12);
    const greasy = { ...man, coupling: { ...man.coupling, friction: estimate(0.2, 'test') } };
    expect(resolveCoupling(greasy, krone).farAngle).toBeCloseTo(wall - Math.atan(0.2), 12);
  });

  it("couples within R55's 50°, the near wall's yaw taken at the cap, and strikes a closed jaw at the eye's ring", () => {
    const cap = (50 * Math.PI) / 180;
    const jaw = resolveCoupling(man, krone);
    expect(jaw.angle).toBeCloseTo(cap, 12);
    expect(jaw.yaw).toBeCloseTo(1 / (2.95 * Math.cos(cap)), 12);
    expect(jaw.closedDepth).toBeCloseTo(0.045 + 0.02, 12);
    expect(jaw.play).toBeCloseTo(0.001, 12);
  });

  it('derives anchors from the data', () => {
    const eye = truckAnchors(man).eye;
    expect(eye.x).toBeCloseTo(4.22, 12);
    expect(eye.y).toBeCloseTo(0.6, 12);
    expect(eye.z).toBeCloseTo(2.35, 12);
    const mirrorRight = truckAnchors(man).mirrorRight;
    expect(mirrorRight.x).toBeCloseTo(5.005, 12);
    expect(mirrorRight.y).toBeCloseTo(-1.665, 12);
    expect(mirrorRight.z).toBeCloseTo(2.55, 12);
    const mirrorLeft = truckAnchors(arocs).mirrorLeft;
    expect(mirrorLeft.x).toBeCloseTo(5.135, 12);
    expect(mirrorLeft.y).toBeCloseTo(1.67, 12);
    expect(mirrorLeft.z).toBeCloseTo(2.55, 12);
    const axles = trailerAnchors(hueffermann).rearAxles.map((a) => a.x);
    expect(axles).toHaveLength(2);
    expect(axles[0]).toBeCloseTo(0.95, 12);
    expect(axles[1]).toBeCloseTo(-0.95, 12);
  });
});

describe('validation', () => {
  it('validates the registry', () => {
    for (const t of trucks) expect(validateTruck(t)).toEqual([]);
    for (const r of trailers) expect(validateTrailer(r)).toEqual([]);
    for (const t of trucks) for (const r of trailers) expect(validatePair(t, r)).toEqual([]);
    expect(trucks.map((t) => t.id)).toEqual([...TRUCK_IDS]);
    expect(trailers.map((r) => r.id)).toEqual([...TRAILER_IDS]);
  });

  it('reports broken rules', () => {
    const badTruck = {
      ...man,
      eye: { ...man.eye, leftOfCentre: { ...man.eye.leftOfCentre, value: 0 } },
    };
    expect(validateTruck(badTruck)).toEqual([
      'man-le-18-280: eye must lie left of centre and inside the body width',
    ]);
    const badTrailer = {
      ...krone,
      rearAxleSpacing: { value: 1310, status: 'estimate', source: 'x' } as const,
    };
    expect(validateTrailer(badTrailer)).toEqual([
      'krone-azw-18: rear axle spacing must be set exactly for multi-axle groups',
    ]);
    // either alone would resolve to the full-width box without a word
    const { mudguardLength, ...unguarded } = trailerById('avs-dw-50-de-15');
    if (mudguardLength === undefined) throw new Error('the AVS has mudguards');
    expect(validateTrailer(unguarded)).toEqual([
      'avs-dw-50-de-15: mudguard length must be set exactly with a housing width',
    ]);
    // without it the sight check would take the mudguards for housing-high
    const { mudguardHeight, ...topless } = trailerById('avs-dw-50-de-15');
    if (mudguardHeight === undefined) throw new Error('the AVS has mudguards');
    expect(validateTrailer(topless)).toEqual([
      'avs-dw-50-de-15: mudguard height must be set exactly with a housing width',
    ]);
    expect(validateTrailer({ ...krone, mudguardLength })).toEqual([
      'krone-azw-18: mudguard length must be set exactly with a housing width',
    ]);
    const tightTrailer = { ...krone, frontOverhang: { ...krone.frontOverhang, value: 2750 } };
    expect(validatePair(man, tightTrailer)).toEqual([
      'man-le-18-280 + krone-azw-18: rear clearance 350 mm is below 500 mm',
    ]);
  });
});

describe('swap body', () => {
  const swap = swapParamsOf('krone-azw-18');
  if (swap === null) throw new Error('the Krone carries a swap body');

  it('is carried by the Krone alone', () => {
    for (const id of TRAILER_IDS) expect(swapParamsOf(id) === null).toBe(id !== 'krone-azw-18');
  });

  it("fills the Krone's box", () => {
    const box = krone.frontOverhang.value + krone.wheelbase.value + krone.rearOverhang.value;
    expect(swap.length).toBeCloseTo(box / 1000, 12);
  });

  it('stands on legs within its length that the carrier passes between', () => {
    expect(swap.legInset - swap.legSize / 2).toBeGreaterThan(0);
    expect(swap.legInset + swap.legSize / 2).toBeLessThan(swap.length / 2);
    expect(swap.carrierWidth).toBeLessThan(swap.legGap);
  });

  it('stands between the lowered and the raised chassis', () => {
    expect(swap.heights.low).toBeLessThan(swap.standHeight);
    expect(swap.standHeight).toBeLessThan(swap.heights.high);
  });

  it('guides the carrier onto its axis before the front legs', () => {
    expect(swap.play).toBeGreaterThan(0);
    expect(swap.play).toBeLessThan(swap.capture);
    expect(swap.funnel).toBeLessThanOrEqual(swap.legInset - swap.legSize / 2);
  });
});

describe('rigid trailer', () => {
  it.each(RIGID_KINDS)('validates its %s fixture, and pairs it with every truck', (kind) => {
    const spec = rigidSpec(kind);
    expect(validateTrailer(spec)).toEqual([]);
    for (const t of trucks) expect(validatePair(t, spec)).toEqual([]);
  });

  it('reports the rules of its own joint', () => {
    const spec = rigidSpec('single');
    const front = { ...spec, frontOverhang: { ...spec.drawbar } };
    expect(validateTrailer(front)).toEqual([
      'krone-azw-18: body front must lie behind the drawbar eye',
    ]);
    const long = { ...spec, lengthToEye: estimate(1, 'test') };
    expect(validateTrailer(long)).toEqual([
      'krone-azw-18: drawbar and rear overhang do not add up to length to eye',
    ]);
    const tight = { ...spec, drawbar: { ...spec.drawbar, value: 500 } };
    expect(validatePair(man, tight)).toEqual([
      'man-le-18-280 + krone-azw-18: rear clearance 50 mm is below 500 mm',
    ]);
    const open = { ...spec, couplingLimit: estimate(90, 'test') };
    expect(validateTrailer(open)).toEqual([
      'krone-azw-18: coupling limit must be between 0 and 90 degrees',
    ]);
  });

  it('resolves without a wheelbase or turntable limit, in the order the fingerprint hashes', () => {
    const p = resolveCombination(man, rigidSpec('tandem'));
    expect(hasTurntable(p)).toBe(false);
    expect(Object.keys(p).slice(-5)).toEqual([
      'drawbar',
      'trailerFrontOverhang',
      'trailerRearOverhang',
      'trailerWidth',
      'couplingLimit',
    ]);
    expect(p).toMatchObject({ drawbar: 3.4, trailerFrontOverhang: 1.8, trailerRearOverhang: 3.3 });
    expect(Object.keys(resolveCombination(man, krone)).slice(-7)).toEqual([
      'drawbar',
      'trailerWheelbase',
      'trailerFrontOverhang',
      'trailerRearOverhang',
      'trailerWidth',
      'couplingLimit',
      'turntableLimit',
    ]);
  });

  it('measures the funnel yaw from the effective axle', () => {
    const jaw = resolveCoupling(man, rigidSpec('tandem'));
    expect(jaw.yaw).toBeCloseTo(1 / (3.4 * Math.cos(jaw.angle)), 12);
  });

  it('puts the body frame at the effective axle, the eye a drawbar ahead of it', () => {
    const single = trailerAnchors(rigidSpec('single'));
    expect(single.eye.x).toBeCloseTo(2.2, 12);
    expect(single.rearAxles).toEqual([{ x: 0, y: 0, z: 0 }]);
    expect([single.frontX, single.rearX]).toEqual([0.6, -2.2]);
    const tandem = trailerAnchors(rigidSpec('tandem'));
    expect(tandem.rearAxles.map((a) => a.x)).toEqual([0.655, -0.655]);
    expect(tandem.eye.x).toBeCloseTo(3.4, 12);
  });
});
