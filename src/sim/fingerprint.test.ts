import { describe, expect, it } from 'vitest';
import { pairedRun, resolveRun } from '../content/run';
import type { Obstacle } from '../contracts/layout';
import { TRAILER_IDS, TRUCK_IDS } from '../contracts/vehicle';
import { SCORING_THRESHOLDS } from '../scoring/score';
import { swapParamsOf } from '../vehicles/swap-body';
import { dataFingerprint, type RunData } from './fingerprint';

const ids = {
  layoutId: 'logistics',
  exerciseId: 'reverse-bay',
  truckId: 'man-le-18-280',
  trailerId: 'krone-azw-18',
  role: 'driver',
} as const;
const run = pairedRun(ids);
const { exercise } = run;
if (exercise === null) throw new Error('exercise expected');
const data: RunData = {
  params: run.params,
  obstacles: run.layout.obstacles,
  start: run.start.truck,
  exercise,
  scoring: SCORING_THRESHOLDS,
};
const base = run.fingerprint;

const editFirst = (edit: (o: Obstacle) => Obstacle): readonly Obstacle[] =>
  data.obstacles.map((o, i) => (i === 0 ? edit(o) : o));

describe('data fingerprint', () => {
  it('is what resolveRun reports, and stable for the same ids', () => {
    expect(dataFingerprint(data)).toBe(base);
    expect(resolveRun({ ...ids }).fingerprint).toBe(base);
  });

  // Changes only with the data or SIM_REVISION; an accidental key reorder in the hashed constants would show here.
  it('is pinned for one combination', () => {
    expect(base).toBe('30250e4d');
  });

  // A coupling run also changes with its catch and COUPLING_REVISION, which no other run hashes.
  it('is pinned for one coupling run', () => {
    expect(resolveRun({ ...ids, layoutId: 'depot', exerciseId: 'coupling' }).fingerprint).toBe(
      '14c5e125',
    );
  });

  // A swap-body run also changes with its data and SWAP_REVISION, which no other run hashes.
  it('is pinned for the swap-body runs', () => {
    const swap = { ...ids, layoutId: 'depot' } as const;
    expect([
      resolveRun({ ...swap, exerciseId: 'swap-pickup' }).fingerprint,
      resolveRun({ ...swap, exerciseId: 'swap-setdown' }).fingerprint,
    ]).toEqual(['b78f2beb', 'd03caf56']);
  });

  // The low-loader's turntable runs, with a bent start and a swung parked trailer.
  it('is pinned for the Hüffermann trailer', () => {
    const huff = { ...ids, trailerId: 'hueffermann-hpa-24-81-l' } as const;
    const depot = { ...huff, layoutId: 'depot' } as const;
    expect([
      resolveRun(huff).fingerprint,
      resolveRun({ ...depot, exerciseId: 'coupling' }).fingerprint,
      resolveRun({ ...depot, exerciseId: 'straight-reverse' }).fingerprint,
      resolveRun({ ...depot, exerciseId: 'coupling-offcentre' }).fingerprint,
    ]).toEqual(['4e422bc7', '1b54b334', '45526c95', '2510979b']);
  });

  // the procedure differs from the in-line coupling it repeats only in its start and its required steps
  it('hashes the coupling procedure apart from the coupling', () => {
    const coupling = { ...ids, layoutId: 'depot', exerciseId: 'coupling' } as const;
    const procedure = { ...coupling, exerciseId: 'coupling-procedure' } as const;
    expect(resolveRun(procedure).fingerprint).not.toBe(resolveRun(coupling).fingerprint);
  });

  it('differs per vehicle pair, exercise and layout', () => {
    const others = [
      { ...ids, trailerId: 'hueffermann-hpa-24-81-l' },
      { ...ids, truckId: 'arocs-1835-ak' },
      { ...ids, exerciseId: null },
      { ...ids, layoutId: 'depot', exerciseId: null },
    ] as const;
    for (const other of others) expect(resolveRun(other).fingerprint).not.toBe(base);
  });

  it('differs between every truck solo and each of its combinations', () => {
    const rigs = TRUCK_IDS.flatMap((truckId) =>
      [...TRAILER_IDS, null].map((trailerId) => resolveRun({ ...ids, truckId, trailerId })),
    );
    expect(new Set(rigs.map((r) => r.fingerprint)).size).toBe(rigs.length);
  });

  it('ignores visual-only content', () => {
    const stop = { kind: 'stop', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, width: 0.3 } as const;
    const markings = [...exercise.markings, { ...stop, dashed: false }];
    expect(dataFingerprint({ ...data, exercise: { ...exercise, markings } })).toBe(base);
    const taller = editFirst((o) => ({
      ...o,
      id: 'renamed-1',
      height: o.height + 1,
      kind: 'wall',
    }));
    expect(dataFingerprint({ ...data, obstacles: taller })).toBe(base);
  });

  it('depends on obstacle order, which decides the first contact', () => {
    const [first, second, ...rest] = data.obstacles;
    if (!first || !second) throw new Error('two obstacles expected');
    expect(dataFingerprint({ ...data, obstacles: [second, first, ...rest] })).not.toBe(base);
  });

  it('changes with what moves the run or its score', () => {
    const moved = editFirst((o) => ({ ...o, obb: { ...o.obb, cx: o.obb.cx + 0.01 } }));
    const soft = editFirst((o) => ({ ...o, soft: true }));
    const dock = editFirst((o) => ({ ...o, dock: true }));
    const tolerances = { ...exercise.tolerances, position: exercise.tolerances.position + 0.1 };
    const variants: RunData[] = [
      { ...data, params: { ...run.params, drawbar: run.params.drawbar + 0.001 } },
      { ...data, obstacles: moved },
      { ...data, obstacles: soft },
      { ...data, obstacles: dock },
      { ...data, exercise: { ...exercise, tolerances } },
      { ...data, start: { ...data.start, x: data.start.x + 0.001 } },
      { ...data, exercise: { ...exercise, startArticulation: { coupling: 0, turntable: 0.01 } } },
      { ...data, scoring: { ...data.scoring, WAYPOINT_RADIUS: 4 } },
    ];
    for (const variant of variants) expect(dataFingerprint(variant)).not.toBe(base);
  });

  it('hashes a swap body, where it stands and whether it is carried', () => {
    const params = swapParamsOf('krone-azw-18');
    if (params === null) throw new Error('the Krone carries a swap body');
    const body = { x: 8, y: 20, heading: 0 };
    const variants: RunData['swap'][] = [
      undefined,
      { params, body: null },
      { params, body },
      { params, body: { ...body, x: 8.01 } },
      { params: { ...params, capture: params.capture + 0.01 }, body },
    ];
    const hashes = variants.map((swap) =>
      dataFingerprint({ ...data, ...(swap === undefined ? {} : { swap }) }),
    );
    expect(hashes[0]).toBe(base);
    expect(new Set(hashes).size).toBe(variants.length);
  });

  it('hashes which way the starting bend goes', () => {
    const bent = (turntable: number): RunData => ({
      ...data,
      exercise: { ...exercise, startArticulation: { coupling: 0, turntable } },
    });
    expect(dataFingerprint(bent(0.01))).not.toBe(dataFingerprint(bent(-0.01)));
  });
});
