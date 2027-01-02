import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../i18n/en';
import { setLanguage } from '../i18n/i18n';
import type { GoalCue, GoalTask } from '../scoring/score';
import { goalCueTexts } from './goal-cue';

const outside = (distance: number, angleOk: boolean): GoalCue => ({
  state: 'outside',
  distance,
  positionOk: false,
  angleOk,
  tasks: [],
});

const inside = (open: readonly GoalTask[]): GoalCue => ({
  state: 'inside',
  distance: 0.2,
  positionOk: true,
  angleOk: true,
  tasks: (['position', 'angle', 'uncouple', 'driveAway', 'stop'] as const).map((task) => ({
    task,
    done: !open.includes(task),
  })),
});

describe('goalCueTexts', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { documentElement: {} });
    setLanguage('en');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the announced state still while the distance counts down', () => {
    const a = goalCueTexts(outside(2.43, true));
    const b = goalCueTexts(outside(2.31, true));
    expect(b.distance).not.toBe(a.distance);
    expect(b.state).toBe(a.state);
  });

  it('changes the state with the verdict, not with the distance', () => {
    const states = [
      goalCueTexts(outside(2, true)),
      goalCueTexts(outside(2, false)),
      goalCueTexts({ ...outside(0.2, false), positionOk: true }),
      goalCueTexts(inside([])),
    ].map((cue) => cue.state);
    expect(new Set(states).size).toBe(4);
  });

  it('formats the distance in the UI language', () => {
    setLanguage('de');
    expect(goalCueTexts(outside(2.43, true)).distance).toBe('2,4 m · ');
    setLanguage('en');
    expect(goalCueTexts(outside(2.43, true)).distance).toBe('2.4 m · ');
  });

  it('asks to uncouple, then to drive away, before the stop in a coupling run', () => {
    expect(goalCueTexts(inside(['uncouple', 'driveAway', 'stop'])).state).toBe(
      en.goalInsideUncouple,
    );
    expect(goalCueTexts(inside(['driveAway', 'stop'])).state).toBe(en.goalInsideDriveAway);
    expect(goalCueTexts(inside(['stop'])).state).toBe(en.goalInside);
  });

  it('asks a moving truck to stop for each set-down step, and names the step once it stands', () => {
    const order = ['swapSetdown', 'clear', 'level', 'stop'] as const;
    const states = (stopped: boolean): string[] =>
      order.map((_, done) => {
        const tasks = order.map((task, i) => ({ task, done: i < done }));
        return goalCueTexts({ ...inside([]), tasks, stopped }).state;
      });
    const { goalInside, goalInsideDriveAway, taskSwapSetdown, stepLevel } = en;
    expect(states(false)).toEqual([goalInside, goalInsideDriveAway, goalInside, goalInside]);
    expect(states(true)).toEqual([taskSwapSetdown, goalInsideDriveAway, stepLevel, goalInside]);
  });
});
