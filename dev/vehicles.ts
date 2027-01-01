import '../src/styles/fonts';
import '../src/styles/tokens.css';
import '../src/styles/base.css';
import { layouts } from '../src/content/registry';
import { resolveLayout } from '../src/content/resolve-layout';
import {
  DEFAULT_LIGHTING,
  GRAPHICS_PRESETS,
  LIGHTING_MODES,
  type RenderFrame,
  type TopDownMode,
  type ViewMode,
} from '../src/contracts/render';
import type { Pose2, SimSnapshot, SwapState } from '../src/contracts/sim';
import { hasTurntable, TRAILER_IDS, TRUCK_IDS, type VehicleParams } from '../src/contracts/vehicle';
import { NO_PREDICTION } from '../src/sim/predict';
import { createSceneRenderer, extraMirrors } from '../src/render';
import { mountPerfOverlay } from '../src/render/perf-overlay';
import { proceduralSwapBody } from '../src/render/swap-body-visual';
import { createThreeSceneRenderer } from '../src/render/three-renderer';
import { proceduralTrailer, proceduralTruck } from '../src/render/vehicle-visual';
import { computeViewports } from '../src/render/viewports';
import { trailerById, truckById } from '../src/vehicles/registry';
import { resolveCombination } from '../src/vehicles/resolve';
import { swapParamsOf } from '../src/vehicles/swap-body';
import { placeholderLayout, placeholderParts } from './placeholder';

const STEER_PERIOD = 11;
const COUPLING_PERIOD = 17;
const TURNTABLE_PERIOD = 23;

const stage = document.querySelector<HTMLElement>('#stage');
if (!stage) throw new Error('harness markup missing');

/**
 * `?truck=&trailer=` ids; `?t=<seconds>` freezes the sweep; `?pose=<steer>,<coupling>,<turntable>`
 * pins each to a fraction of its range (−1…1); `?view=replay` gives the top-down the whole page.
 * `?swap=<state of SWAP_STATES>` stands the rig straight at a swap body in the depot, drawn by the
 * shipped renderer with `?preset=`, `?light=`, `?topdown=follow|yard|chase` and, in the whole page,
 * `?cam=<x>,<y>,<z>,<yaw>,<pitch>` (from the body's rear end; degrees). `&plain` draws that pose as a
 * run without a swap body.
 */
const query = new URLSearchParams(location.search);
const truck = truckById(TRUCK_IDS.find((id) => id === query.get('truck')) ?? TRUCK_IDS[0]);
const trailer = trailerById(
  TRAILER_IDS.find((id) => id === query.get('trailer')) ?? TRAILER_IDS[0],
);
const parsedTime = parseFloat(query.get('t') ?? '');
const fixedTime = Number.isFinite(parsedTime) ? parsedTime : null;
const mode: ViewMode = query.get('view') === 'replay' ? 'replay' : 'drive';
/** Unparsable or missing entries stay on the sweep. */
const pinned = (query.get('pose') ?? '').split(',').map((v) => {
  const fraction = parseFloat(v);
  return Number.isFinite(fraction) ? Math.max(-1, Math.min(1, fraction)) : undefined;
});
const params = resolveCombination(truck, trailer);

/** `ahead`: metres from the body's rear end to the trailer's. */
const SWAP_STATES = {
  approach: {
    ahead: 10.5,
    carried: false,
    under: false,
    seated: false,
    height: 'low',
    legsDown: true,
  },
  under: { ahead: 3.5, carried: false, under: true, seated: false, height: 'low', legsDown: true },
  seated: { ahead: 0, carried: false, under: true, seated: true, height: 'low', legsDown: true },
  raised: { ahead: 0, carried: true, under: false, seated: false, height: 'high', legsDown: true },
  carried: {
    ahead: 0,
    carried: true,
    under: false,
    seated: false,
    height: 'ride',
    legsDown: false,
  },
  clear: { ahead: 20, carried: false, under: false, seated: false, height: 'ride', legsDown: true },
} as const satisfies Record<
  string,
  Pick<SwapState, 'carried' | 'under' | 'seated' | 'height' | 'legsDown'> & { ahead: number }
>;
const BODY: Pose2 = { x: 8, y: 20, heading: 0 };
const swapName = Object.keys(SWAP_STATES).find((k) => k === query.get('swap')) as
  keyof typeof SWAP_STATES | undefined;
const swapParams = swapName === undefined ? null : swapParamsOf(trailer.id);
const swapState = swapName === undefined || swapParams === null ? null : SWAP_STATES[swapName];
const preset = GRAPHICS_PRESETS.find((p) => p === query.get('preset')) ?? 'high';
const cam = (query.get('cam') ?? '').split(',').map(Number);
const freeCamera = cam.length === 5 && cam.every(Number.isFinite);
const topDown: TopDownMode = freeCamera
  ? 'chase'
  : ((['yard', 'chase'] as const).find((m) => m === query.get('topdown')) ?? 'follow');

const sweep = (seconds: number, period: number): number =>
  Math.sin((2 * Math.PI * seconds) / period);
const step = (p: { x: number; y: number }, heading: number, distance: number) => ({
  x: p.x + Math.cos(heading) * distance,
  y: p.y + Math.sin(heading) * distance,
});

/** H = P₀ − c u(θ₀), P₁ = H − d u(θ₁), P₂ = P₁ − L₂ u(θ₂), θ₁ = θ₀ − coupling, θ₂ = θ₁ − turntable. */
function snapshotAt(seconds: number, v: VehicleParams): SimSnapshot {
  const at = (pin: number | undefined, period: number): number =>
    pin ?? (swapState === null ? sweep(seconds, period) : 0);
  const steer = at(pinned[0], STEER_PERIOD);
  const couplingAngle = v.couplingLimit * at(pinned[1], COUPLING_PERIOD);
  const turntableAngle = hasTurntable(v) ? v.turntableLimit * at(pinned[2], TURNTABLE_PERIOD) : 0;
  const reach =
    v.trailerRearOverhang +
    (hasTurntable(v) ? v.trailerWheelbase : 0) +
    v.drawbar +
    v.couplingOffset;
  const truckPose: Pose2 =
    swapState === null
      ? { x: 15, y: 0, heading: Math.PI / 2 } // inside the clear ring of the placeholder yard
      : { ...BODY, x: BODY.x + swapState.ahead + reach };
  const coupling = step(truckPose, truckPose.heading, -v.couplingOffset);
  const dollyHeading = truckPose.heading - couplingAngle;
  const dolly: Pose2 = { ...step(coupling, dollyHeading, -v.drawbar), heading: dollyHeading };
  const trailerHeading = dollyHeading - turntableAngle;
  const trailerPose: Pose2 = {
    ...step(dolly, trailerHeading, hasTurntable(v) ? -v.trailerWheelbase : 0),
    heading: trailerHeading,
  };
  const control = { steer, lever: 0, brake: false, gear: 'N' } as const;
  return {
    step: Math.round(seconds * 60),
    time: seconds,
    truck: truckPose,
    coupling,
    dolly,
    trailer: trailerPose,
    trailerRear: step(trailerPose, trailerHeading, -v.trailerRearOverhang),
    couplingAngle,
    turntableAngle,
    steer,
    roadWheelAngle: v.maxRoadWheelAngle * steer,
    speed: 0,
    control,
    blocked: null,
    contact: null,
    contacts: 0,
    jackknifes: 0,
    directionChanges: 0,
    ...(swapState !== null && {
      swap: {
        ...swapState,
        body: BODY,
        locked: swapState.carried && !swapState.legsDown,
        clear: 0,
        strike: null,
        next: null,
        faults: { unlocked: 0, legsDown: 0, notLevel: 0 },
      },
    }),
  };
}

const canvas = document.createElement('canvas');
canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block';
stage.append(canvas);

const renderer =
  swapState === null
    ? createThreeSceneRenderer({
        ...placeholderParts,
        truck: proceduralTruck,
        trailer: (spec, palette) => proceduralTrailer(spec, palette),
        swapBody: (spec, palette) => proceduralSwapBody(spec, palette),
      })
    : createSceneRenderer();
await renderer.init(canvas);
if (swapParams === null) renderer.setScene(placeholderLayout, truck, trailer);
else {
  renderer.setQuality(preset);
  renderer.setLighting(LIGHTING_MODES.find((m) => m === query.get('light')) ?? DEFAULT_LIGHTING);
  renderer.setScene(
    resolveLayout(layouts.depot, null),
    truck,
    trailer,
    query.has('plain') ? undefined : swapParams,
  );
}

let width = 0;
let height = 0;
const fit = (): void => {
  width = window.innerWidth;
  height = window.innerHeight;
  renderer.resize(width, height);
};
fit();
window.addEventListener('resize', fit);
mountPerfOverlay(stage, () => renderer.stats());

const frame = (now: number): void => {
  const renderFrame: RenderFrame = {
    snapshot: snapshotAt(fixedTime ?? now / 1000, params),
    views: computeViewports(width, height, {
      mode: freeCamera ? 'replay' : mode,
      ...(swapState !== null && { extra: extraMirrors(preset, true) }),
    }),
    topDown,
    ...(freeCamera && {
      freePose: {
        x: BODY.x + (cam[0] ?? 0),
        y: BODY.y + (cam[1] ?? 0),
        z: cam[2] ?? 0,
        yaw: ((cam[3] ?? 0) * Math.PI) / 180,
        pitch: ((cam[4] ?? 0) * Math.PI) / 180,
      },
    }),
    aids: { pivots: false, path: false, tracks: false, ghost: false },
    predicted: NO_PREDICTION,
  };
  renderer.render(renderFrame);
  requestAnimationFrame(frame);
};
requestAnimationFrame(frame);
