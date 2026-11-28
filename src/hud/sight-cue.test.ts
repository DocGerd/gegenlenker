import { describe, expect, it } from 'vitest';
import { sightCue } from './sight-cue';

describe('sightCue', () => {
  it('names direct sight before any mirror, and class II before class IV', () => {
    expect(sightCue({ direct: true, mirrors: ['mirrorLeft'] }, false, null)).toBe('direct');
    expect(sightCue({ direct: false, mirrors: ['wideRight', 'mirrorRight'] }, false, null)).toBe(
      'mirrorRight',
    );
    expect(sightCue({ direct: false, mirrors: ['front', 'close'] }, false, null)).toBe('close');
  });

  it('says out of sight with no path, and unclear over any sight', () => {
    expect(sightCue({ direct: false, mirrors: [] }, false, null)).toBe('none');
    expect(sightCue({ direct: true, mirrors: [] }, true, null)).toBe('unclear');
    expect(sightCue({ direct: false, mirrors: ['close'] }, true, null)).toBe('unclear');
    expect(sightCue({ direct: false, mirrors: [] }, true, null)).toBe('none');
  });

  it('says coupled over sight, below unclear and a refusal, and not over losing him', () => {
    expect(sightCue({ direct: false, mirrors: ['mirrorLeft'] }, false, null, true)).toBe('coupled');
    expect(sightCue({ direct: true, mirrors: [] }, true, null, true)).toBe('unclear');
    expect(sightCue({ direct: true, mirrors: [] }, false, 'halted', true)).toBe('halted');
    expect(sightCue({ direct: false, mirrors: [] }, false, null, true)).toBe('none');
  });

  it('names a refusal over sight and unclear, but not over losing him', () => {
    expect(sightCue({ direct: true, mirrors: [] }, false, 'cutBack')).toBe('cutBack');
    expect(sightCue({ direct: false, mirrors: ['front'] }, true, 'halted')).toBe('halted');
    expect(sightCue({ direct: false, mirrors: [] }, false, 'halted')).toBe('none');
  });
});
