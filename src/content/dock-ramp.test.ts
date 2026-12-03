import { describe, expect, it } from 'vitest';
import type { ControlVector, SimSnapshot } from '../contracts/sim';
import type { TrailerId } from '../contracts/vehicle';
import { createRunTracker, targetError } from '../scoring/score';
import { DOCK_SPEED } from '../sim/constants';
import { predictCombination, warnAhead } from '../sim/predict';
import { createSimulation } from '../sim/simulation';
import { RAMP } from './layouts/logistics';
import { resolveRun } from './run';

const OFFSET = 0.25; // beside the bay's centre: docked, the rear stands just inside the position tolerance
const RUN_UP = 5;
const HOLD_STEPS = 60; // R held on after the stop
const MAX_STEPS = 5000;
const LOOK_AFTER = 30; // steps under way before the prediction is read
const SIDE_GAP = 0.2; // the solo truck's flank to the ramp face

const drive = (lever: number, gear: 'D' | 'R' = 'R', steer = 0): ControlVector => ({
  steer,
  lever,
  brake: false,
  gear,
});

function dockRamp(trailerId: TrailerId | null) {
  const ids = { layoutId: 'logistics', exerciseId: 'dock-ramp', truckId: 'man-le-18-280' } as const;
  const run = resolveRun({ ...ids, trailerId, role: 'driver' });
  const { exercise } = run;
  if (exercise === null) throw new Error('exercise expected');
  return { run, exercise };
}

/** The rig `turn` off square to the ramp, its rear end `runUp` short of the target and `OFFSET` beside it. */
function atRamp(trailerId: TrailerId | null, runUp = RUN_UP, turn = 0) {
  const { run, exercise } = dockRamp(trailerId);
  const pose = { ...exercise.target.pose, heading: exercise.target.pose.heading + turn };
  const rig = createSimulation(run.params, { truck: pose }, run.contacts).snapshot();
  const truck = {
    x: pose.x + OFFSET + rig.truck.x - rig.trailerRear.x,
    y: pose.y - runUp + rig.truck.y - rig.trailerRear.y,
    heading: pose.heading,
  };
  return { run, exercise, sim: createSimulation(run.params, { truck }, run.contacts) };
}

/** Drives `sim` at `control` until it stops, then holds the control on; `impact` is the speed it stopped from. */
function stopAt(
  sim: ReturnType<typeof createSimulation>,
  control: ControlVector,
  each?: (s: SimSnapshot) => void,
) {
  let s = sim.snapshot();
  let impact = 0;
  for (let i = 0; i < MAX_STEPS && impact === 0; i++) {
    const before = s.speed;
    s = sim.step(control);
    each?.(s);
    if (before !== 0 && s.speed === 0) impact = Math.abs(before);
  }
  let deepest = s.trailerRear.y;
  for (let i = 0; i < HOLD_STEPS; i++) {
    s = sim.step(control);
    deepest = Math.max(deepest, s.trailerRear.y);
  }
  return { s, impact, deepest };
}

/** What the prediction expects `LOOK_AFTER` steps into `control`, and where `control` stops `sim`. */
function meet(
  sim: ReturnType<typeof createSimulation>,
  trailerId: TrailerId | null,
  control: ControlVector,
) {
  const { run } = dockRamp(trailerId);
  let s = sim.snapshot();
  for (let i = 0; i < LOOK_AFTER; i++) s = sim.step(control);
  const { blocked } = predictCombination(run.params, s, run.contacts);
  return { blocked, ...stopAt(sim, control) };
}

function dock(trailerId: TrailerId | null, lever: number) {
  const { exercise, sim } = atRamp(trailerId);
  const tracker = createRunTracker(exercise);
  let reached = false;
  const stop = stopAt(sim, drive(lever), (s) => {
    reached ||= tracker.update(s);
  });
  return { ...stop, reached, error: targetError(stop.s, exercise.target).position };
}

describe.each([['krone-azw-18' as const], [null]])(
  'docking at the ramp, trailer %s',
  (trailerId) => {
    it('touches it slowly at the edge of the tolerance without a contact', () => {
      const { s, impact, reached, deepest, error } = dock(trailerId, 0.3);
      expect(impact).toBeLessThanOrEqual(DOCK_SPEED);
      expect(s).toMatchObject({ contacts: 0, blocked: null, speed: 0 });
      expect(reached).toBe(true);
      expect(error).toBeGreaterThan(OFFSET);
      expect(deepest).toBeLessThanOrEqual(RAMP.minY);
      expect(deepest).toBeGreaterThan(RAMP.minY - 0.01);
    });

    it('counts a contact when it backs on too fast', () => {
      const { s, impact } = dock(trailerId, 1);
      expect(impact).toBeGreaterThan(DOCK_SPEED);
      expect(s).toMatchObject({ contacts: 1, blocked: 'contact' });
    });

    // the warning reads the speed it would arrive at, so a slow start with the lever up still warns
    it('warns of the ramp only where it would back on too fast', () => {
      const ahead = (lever: number) => {
        const { run, sim } = atRamp(trailerId, 2.5);
        let s = sim.step(drive(lever));
        for (let i = 0; i < 30; i++) s = sim.step(drive(lever));
        const gap = RAMP.minY - s.trailerRear.y;
        return { predicted: predictCombination(run.params, s, run.contacts), gap };
      };
      const slow = ahead(0.3);
      expect(slow.predicted.blocked).toBe('dock');
      expect(slow.predicted.blockedAt).toBeCloseTo(slow.gap, 1);
      expect(warnAhead(slow.predicted)).toBeNull();
      const fast = ahead(1);
      expect(fast.predicted.blocked).toBe('contact');
      expect(warnAhead(fast.predicted)).toBe('contact');
    });

    it('docks corner first at the angle tolerance', () => {
      const tolerance = (dockRamp(trailerId).exercise.tolerances.angle * Math.PI) / 180;
      const { sim } = atRamp(trailerId, RUN_UP, tolerance);
      const { blocked, s, impact } = meet(sim, trailerId, drive(0.3));
      expect(impact).toBeGreaterThan(0);
      expect(blocked).toBe('dock');
      expect(s).toMatchObject({ contacts: 0, blocked: null });
    });
  },
);

it('a truck driving into the ramp front first makes a contact, however slowly', () => {
  const { run, exercise } = dockRamp(null);
  const truck = {
    x: exercise.target.pose.x,
    y: RAMP.minY - RUN_UP - run.params.truckFront,
    heading: Math.PI / 2,
  };
  const sim = createSimulation(run.params, { truck }, run.contacts);
  const { s, impact } = stopAt(sim, drive(0.3, 'D'));
  expect(impact).toBeLessThanOrEqual(DOCK_SPEED);
  expect(s).toMatchObject({ contacts: 1, blocked: 'contact' });
});

// facing along the ramp, full left lock in R swings the rear into it at 0 and the front at PI
it.each([
  ['its rear flank', 0],
  ['its front corner', Math.PI],
])('a solo truck reversing slowly along the ramp makes a contact with %s', (_, heading) => {
  const { run } = dockRamp(null);
  const truck = { x: 40, y: RAMP.minY - run.params.truckWidth / 2 - SIDE_GAP, heading };
  const sim = createSimulation(run.params, { truck }, run.contacts);
  const { blocked, s, impact } = meet(sim, null, drive(0.3, 'R', 1));
  expect(impact).toBeLessThanOrEqual(DOCK_SPEED);
  expect(blocked).toBe('contact');
  expect(s).toMatchObject({ contacts: 1, blocked: 'contact' });
});

it('docks only at the ramp', () => {
  const { layout } = dockRamp(null).run;
  expect(layout.obstacles.filter((o) => o.dock === true).map((o) => o.kind)).toEqual(['ramp']);
});
