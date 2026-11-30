import { describe, expect, it } from 'vitest';
import {
  jobCount,
  parseBlenderVersion,
  pythonExpr,
  runPool,
  selectKeys,
  versionMismatches,
} from './headless.ts';

describe('selectKeys', () => {
  const all = ['a', 'b', 'yard-kit'];
  it('builds everything without keys, and each named key once', () => {
    expect(selectKeys([], all)).toEqual(all);
    expect(selectKeys(['b', 'b', 'a'], all)).toEqual(['b', 'a']);
  });
  it('rejects an unknown key', () => {
    expect(() => selectKeys(['a', 'nope'], all)).toThrow('unknown key nope');
  });
});

it('caps jobs by keys, cores and four, unless overridden', () => {
  expect(jobCount(10, 32)).toBe(4);
  expect(jobCount(2, 32)).toBe(2);
  expect(jobCount(10, 3)).toBe(3);
  expect(jobCount(10, 32, 8)).toBe(8);
  expect(jobCount(0, 32)).toBe(1);
});

describe('Blender version guard', () => {
  it('reads the version from --version output', () => {
    expect(parseBlenderVersion('Blender 5.3.0\n\tbuild date: 2026-11-10')).toBe('5.3.0');
    expect(() => parseBlenderVersion('command not found')).toThrow('no Blender version');
  });
  it('lists only the recorded versions that differ', () => {
    expect(versionMismatches('5.3.0', ['5.3.0', '5.3.0'])).toEqual([]);
    expect(versionMismatches('5.3.0', ['5.2.1', '5.3.0', '5.2.1', '4.5.0'])).toEqual([
      '5.2.1',
      '4.5.0',
    ]);
  });
});

it('embeds the globals as a Python string literal that survives quotes and backslashes', () => {
  const expr = pythonExpr('/w/s.py', { P: 'a"b\\c', H: { k: 'v' } });
  expect(expr).toContain('runpy.run_path("/w/s.py"');
  const literal = /json\.loads\((".*")\)\)$/.exec(expr)?.[1] ?? '';
  expect(JSON.parse(JSON.parse(literal) as string)).toEqual({ P: 'a"b\\c', H: { k: 'v' } });
});

describe('runPool', () => {
  it('keeps at most the limit in flight and collects failures without stopping', async () => {
    let live = 0;
    let peak = 0;
    const done: number[] = [];
    const failures = await runPool([1, 2, 3, 4, 5, 6], 2, async (n) => {
      live++;
      peak = Math.max(peak, live);
      await new Promise((r) => setTimeout(r, 5));
      live--;
      if (n === 3) throw new Error('boom');
      done.push(n);
    });
    expect(peak).toBe(2);
    expect(done.sort()).toEqual([1, 2, 4, 5, 6]);
    expect(failures.map((f) => f.item)).toEqual([3]);
  });
});
