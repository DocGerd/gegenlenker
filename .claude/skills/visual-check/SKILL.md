---
name: visual-check
description: 'Use when checking a rendering, HUD or layout change visually (screenshots, `pnpm shoot`, before/after comparison) or measuring performance for the reference tablet.'
---

# Visual and performance checks

## Visual check

- Headless Chromium screenshots of the real app work for visual checks (`pnpm exec playwright screenshot --lang de-DE <url> <png>`; scripts reuse the `@playwright/test` devDep); UI language defaults to the browser locale (`navigator.languages`) unless a saved setting overrides it; there is no URL parameter.
- Plain `playwright screenshot` can show a blank canvas under `.hud-band` (software compositing); e2e passes GPU-compositing SwiftShader args in `playwright.config.ts`. Read the canvas back before calling a blank region an app bug.
- `pnpm shoot` draws fixed poses, of the default rig unless `--truck`/`--trailer` say otherwise: cab fronts need Blender renders plus an owner device check.
- A `pnpm check` beside a shoot or other heavy run can hit 5 s vitest timeouts in untouched render tests: rerun alone before debugging.
- Compare before/after by hash only at standstill with `performance.now`/rAF pinned in the shoot script: the resolution governor and the sim both step on wall-clock time, so other shots differ run to run.
- Headless screenshots run on software GL and passed a see-through skyline; perspective realism changes need an owner device check before calling them done.
- `node scripts/shoot-views.mjs --out <dir> --diff <before-dir>` compares pinned shots per view (`pnpm shoot --out <dir>` takes them; `--truck <id>`, `--trailer <id|none>`, `--glance left|right|both` pick the vehicles and look-around cockpit shots, named per truck and glance); `?perf=1` fps is meaningless on SwiftShader.
- `pnpm shoot` covers only the `straight-reverse` exercise: for content or layout refactors that claim no visual change, also compare `yardProps` geometry (positions, colours, order) against main for every layout × exercise, including no exercise.

## Tablet perf check (manual, reference device: Android tablet, Chrome)

- Open https://docgerd.github.io/gegenlenker/?perf=1 and start a drive (`src/app/drive.ts` mounts the overlay only there); it shows fps, p95 frame ms, resolution scale, draw calls, GL renderer.
- Pass: at least 58 fps at resolution scale 1.00.
- Emulated locally: `pnpm perf:tablet [--throttle 6] [--functional]` (`e2e/perf/tablet-emulation.ts`, `docs/perf.md`; Chromium on a real GPU, aborts on SwiftShader/llvmpipe, exits non-zero below 58 fps at scale 1.00); host load makes it inconclusive, and a physical-tablet check still decides.
- `?probe` mounts `src/render/probe.ts`, which `pnpm test:perf` (`e2e/perf/four-views.perf.ts`; local only, not CI) uses; that spec owns the automated thresholds and skips on software GL (SwiftShader, llvmpipe), so only a real GPU measures fps.
- Also check: two-thumb touch (wheel and lever at once), Android back gesture (history handling in `src/app/app.ts`), offline install, mirror sides.
