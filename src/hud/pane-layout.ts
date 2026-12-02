import type { Rect, ViewRects } from '../contracts/render';
import { place, setHidden } from './dom';

/** A wrapped view control rounds each visual row's ends: its segments carry `data-row-start` / `data-row-end`. */
export const syncSegmentRows = (viewButtons: readonly HTMLElement[]): void => {
  viewButtons.forEach((b, i) => {
    const prev = viewButtons[i - 1];
    const next = viewButtons[i + 1];
    b.toggleAttribute('data-row-start', prev === undefined || prev.offsetTop !== b.offsetTop);
    b.toggleAttribute('data-row-end', next === undefined || next.offsetTop !== b.offsetTop);
  });
};

/**
 * Landscape, the lever column stands at the screen's right edge, which the pane's right edge meets
 * under `data-reserve`: the toolbar stops short of it only where, unreserved, it would come within
 * `--space-3` of it. When only the aid rows below the view row would reach it, only they stop short
 * (`data-aids-reserve`), so the view row keeps its width and wraps less.
 */
export const syncToolbarReserve = (
  root: HTMLElement,
  topDown: HTMLElement,
  toolbar: HTMLElement,
  pedalsBox: (() => DOMRect) | undefined,
  shortScreen: boolean,
): void => {
  topDown.removeAttribute('data-toolbar-reserve');
  topDown.removeAttribute('data-aids-reserve');
  if (!topDown.hasAttribute('data-reserve') || root.clientWidth < root.clientHeight) return;
  const lever = pedalsBox?.();
  if (lever === undefined || lever.width === 0) return;
  const gap = parseFloat(getComputedStyle(root).getPropertyValue('--space-3')) || 12;
  const pane = topDown.getBoundingClientRect();
  const leverLeft = pane.right - (root.getBoundingClientRect().right - lever.left) - gap;
  const reaches = (selector: string): boolean =>
    [...toolbar.querySelectorAll(selector)].some((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right > leverLeft && r.bottom > lever.top - gap;
    });
  if (reaches('[data-hud="views"] .hud-toggle')) {
    topDown.setAttribute('data-toolbar-reserve', '');
    return;
  }
  // A short screen's open aid legend is an overlay: it must not move the reserve or the panels.
  const aidSelector = shortScreen
    ? '.hud-aids .hud-toggle'
    : '.hud-aids .hud-toggle, .hud-aid-legend';
  if (reaches(aidSelector)) topDown.setAttribute('data-aids-reserve', '');
};

/**
 * The open key list of a short screen stands in the top-down pane, which no mirror reaches; hud.css
 * keeps it clear of the lever and the finish button there. Offsets are from the legend's padding box.
 */
export const placeKeysList = (
  root: HTMLElement,
  legend: HTMLElement,
  keysList: HTMLElement,
  toolbar: HTMLElement,
  pane: Rect,
  shortScreen: boolean,
): void => {
  if (!shortScreen) return;
  const box = legend.getBoundingClientRect();
  if (box.width === 0) return;
  const stage = root.getBoundingClientRect();
  const left = box.left - stage.left + legend.clientLeft;
  const bottom = box.bottom - stage.top - legend.clientTop;
  keysList.style.setProperty('--pane-left', `${pane.x - left}px`);
  keysList.style.setProperty('--pane-bottom', `${bottom - pane.y - pane.height}px`);
  keysList.style.setProperty('--pane-width', `${pane.width}px`);
  keysList.style.setProperty('--pane-height', `${pane.height}px`);
  // The list grows up from the pane's bottom: it stops under the toolbar's lowest row.
  const rows = [...toolbar.querySelectorAll('.hud-group')].map((g) => g.getBoundingClientRect());
  const low = Math.max(...rows.filter((r) => r.width > 0).map((r) => r.bottom), 0);
  const gap = parseFloat(getComputedStyle(root).getPropertyValue('--space-2')) || 8;
  keysList.style.setProperty('--keys-top', `${low - stage.top - pane.y + gap}px`);
};

/** The aid legend of a short screen opens over the top view, below the aids chips (hud.css); the offset is from the pane's top. */
export const placeAidOverlay = (
  root: HTMLElement,
  aidsBox: HTMLElement,
  aidLegend: HTMLElement,
  pane: Rect,
  shortScreen: boolean,
): void => {
  if (!shortScreen) return;
  const group = aidsBox.querySelector('.hud-group');
  if (group === null) return;
  const gap = parseFloat(getComputedStyle(root).getPropertyValue('--space-2')) || 8;
  const top = group.getBoundingClientRect().bottom - root.getBoundingClientRect().top - pane.y;
  aidLegend.style.setProperty('--aid-top', `${top + gap}px`);
};

/**
 * The bottom edge of the top view's panels, px below its top, were it `paneWidth` wide, with the
 * pane's width and reserve attributes put back; `Infinity` where the counter row sticks out sideways.
 * `syncReserve` re-measures the toolbar reserve at the trial width.
 */
export const measurePanelsBottom = (
  topDown: HTMLElement,
  infoRow: HTMLElement,
  paneWidth: number,
  syncReserve: () => void,
): number => {
  const previous = topDown.style.width;
  const reserved = ['data-toolbar-reserve', 'data-aids-reserve'].filter((a) =>
    topDown.hasAttribute(a),
  );
  topDown.style.width = `${paneWidth}px`;
  syncReserve();
  const top = topDown.getBoundingClientRect().top;
  let bottom = top;
  for (const child of topDown.children) {
    if (child instanceof HTMLElement && !child.hidden) {
      bottom = Math.max(bottom, child.getBoundingClientRect().bottom);
    }
  }
  // A counter row that cannot wrap narrower overflows into the lever column instead of growing taller.
  const infoStyle = getComputedStyle(infoRow);
  const infoRight =
    infoRow.getBoundingClientRect().right - (parseFloat(infoStyle.paddingRight) || 0);
  const overflows = [...infoRow.children].some(
    (el) => el.getBoundingClientRect().right > infoRight + 0.5,
  );
  topDown.style.width = previous;
  for (const a of ['data-toolbar-reserve', 'data-aids-reserve']) {
    topDown.toggleAttribute(a, reserved.includes(a));
  }
  return overflows ? Infinity : bottom - top;
};

/** The mirror views, in the order the HUD draws them. */
export const MIRROR_KEYS = [
  'mirrorLeft',
  'mirrorRight',
  'wideLeft',
  'wideRight',
  'front',
  'close',
] as const;

export const placeMirrors = (mirrors: readonly HTMLElement[], views: ViewRects): void => {
  // a class IV mirror hangs from the arm of the class II mirror above it
  const hung = { wideLeft: views.mirrorLeft, wideRight: views.mirrorRight } as const;
  MIRROR_KEYS.forEach((key, i) => {
    const el = mirrors[i];
    const r = views[key];
    if (el === undefined) return;
    setHidden(el, !r);
    if (r) place(el, r);
    const above = key === 'wideLeft' || key === 'wideRight' ? hung[key] : null;
    if (r && above) {
      el.style.setProperty('--hud-above-gap', `${r.y - above.y - above.height}px`);
      el.style.setProperty('--hud-above-height', `${above.height}px`);
    }
  });
};
