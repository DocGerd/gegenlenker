import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SWAP_TASKS, type SimSnapshot, type SwapTask } from '../contracts/sim';
import { en } from '../i18n/en';
import { setLanguage } from '../i18n/i18n';
import { createHitchButton } from './hitch-button';

class FakeButton extends EventTarget {
  title = '';
  innerHTML = '';
  disabled = true;
  label = '';
  setAttribute(name: string, value: string): void {
    if (name === 'aria-label') this.label = value;
  }
}

/** A swap-body run's button: its card has no coupling status. */
function swapButton(): { el: FakeButton; update: (next: SwapTask | null, speed?: number) => void } {
  const el = new FakeButton();
  const hud = {
    querySelector: (selector: string) => (selector.includes('uncouple') ? el : null),
  } as unknown as HTMLElement;
  const button = createHitchButton(hud, false, {
    emit: () => undefined,
    signal: new AbortController().signal,
  });
  return {
    el,
    update: (next, speed = 0) => button.update({ speed, swap: { next } } as SimSnapshot),
  };
}

describe('the step button of a swap-body run', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { documentElement: {} });
    setLanguage('en');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('names each step and never the coupling', () => {
    const { el, update } = swapButton();
    update(null);
    expect([el.label, el.disabled]).toEqual([en.swapKey, true]);
    const labels = SWAP_TASKS.map((task) => {
      update(task);
      return el.label;
    });
    expect(labels).toEqual([
      en.stepLower,
      en.stepRaise,
      en.stepLock,
      en.stepUnlock,
      en.stepLegsUp,
      en.stepLegsDown,
      en.stepLevel,
    ]);
    expect(el.title).toBe(`${en.stepLevel} (U)`);
  });

  it('offers a step at a standstill only', () => {
    const { el, update } = swapButton();
    update('lower', -0.4);
    expect(el.disabled).toBe(true);
    update('lower');
    expect(el.disabled).toBe(false);
  });
});
