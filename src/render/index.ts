import {
  DEFAULT_GRAPHICS,
  DEFAULT_LIGHTING,
  type ExtraMirrors,
  type GraphicsPreset,
  type LightingMode,
} from '../contracts/render';
import type { SceneRenderer } from './scene-renderer';
export type { SceneRenderer };
import type { Texture } from 'three';
import { proceduralAids } from './aids';
import { proceduralEnvironment } from './environment';
import {
  anyTrailerShellFrom,
  BODY_SHELL_URLS,
  CAB_SHELL_URLS,
  COUPLING_URLS,
  couplingShellFrom,
  startGlbAsset,
  startShells,
  TRAILER_SHELL_URLS,
} from './glb-shells';
import { createGradeCheck, precompileGrade } from './grade';
import { lampLitSample } from './lamp-light';
import { floodLitSample } from './yard-lights';
import { createRetroCheck, retroLitSample } from './retro';
import { createInteriorCheck } from './interior-material';
import { createGlbInterior, INTERIOR_URLS, interiorShellFrom } from './interior-glb';
import { pbrGroundNightSample, startGroundPbrTextures } from './ground-pbr';
import { startGroundTextures } from './ground-texture';
import { readBackendRequest, requestGpuDevice, type BackendRequest } from './gpu-backend';
import { ATTACHMENTS, type AttachmentKey } from './asset-registry';
import { lookFor } from './look';
import { QUALITY_FLAGS } from './quality';
import { startSkyTexture } from './sky-texture';
import { skylineGradeSample } from './skyline';
import type { GovernorTrace } from './governor';
import { perfRequested } from './perf-overlay';
import { createThreeSceneRenderer } from './three-renderer';
import { proceduralSwapBody } from './swap-body-visual';
import { createVehicleEnvironment } from './vehicle-pbr';
import { KIT_SHADOW_SAMPLES, startYardKit } from './yard-kit';
import { proceduralTrailer, proceduralTruck } from './vehicle-visual';

export { chaseViewAvailable, lookAroundAvailable } from './quality';

/** The mirrors beyond class II that the preset draws; `computeViewports` makes room for them. Class IV also needs the setting. */
export const extraMirrors = (preset: GraphicsPreset, wideMirrors: boolean): ExtraMirrors => ({
  front: QUALITY_FLAGS[preset].frontMirror,
  wide: QUALITY_FLAGS[preset].wideMirrors && wideMirrors,
  close: QUALITY_FLAGS[preset].closeMirror,
});

/** Whether the preset draws the cab interior and the mirror housings. */
export const interiorAvailable = (preset: GraphicsPreset): boolean =>
  QUALITY_FLAGS[preset].cockpitInterior;

declare global {
  interface Window {
    /** Under `?perf=1`: what the resolution governor did, read by the tablet harness. */
    __governor?: { trace: () => GovernorTrace };
  }
}

/** `backend` defaults to the page's `?backend=`. */
export function createSceneRenderer(backend?: BackendRequest): SceneRenderer {
  // The attach callbacks may fire before the renderer exists; a call made then is replayed once it does.
  const warm: { target: ((tag: string) => void) | null; pending: string | null } = {
    target: null,
    pending: null,
  };
  const warmUp = (tag: string): void => {
    if (warm.target === null) warm.pending = tag;
    else warm.target(tag);
  };
  // Before the renderer exists nothing has been drawn that could be stale.
  let staleFrame: (() => void) | null = null;
  // The attachment markers on `<html>` (`ATTACHMENTS`) are read by the e2e: the state while drawn,
  // `failed` once given up on, absent otherwise. A new state other than `failed` warms up.
  const publishState = (key: AttachmentKey): ((state: string | null) => void) => {
    const { marker } = ATTACHMENTS[key];
    let last: string | null = null;
    return (state) => {
      const root = document.documentElement;
      if (state === null) root.removeAttribute(marker);
      else {
        root.setAttribute(marker, state);
        if (state !== 'failed' && state !== last) warmUp(`attach:${key}`);
      }
      if (state !== last) staleFrame?.();
      last = state;
    };
  };
  // The shells now attached to a vehicle, sorted and space-separated. Each group loads on the first
  // preset that wants it.
  const attached = new Set<string>();
  const publishShells = publishState('shells');
  const onAttached = (key: string, on: boolean): void => {
    if (on) attached.add(key);
    else attached.delete(key);
    publishShells(attached.size > 0 ? [...attached].sort().join(' ') : null);
  };
  // `on` while a truck wears the Blender coupling; its own marker, so solo runs and the shells' count stay apart.
  const publishCoupling = publishState('coupling');
  const shells = {
    cab: startShells(CAB_SHELL_URLS, { onAttached, enabled: false }),
    body: startShells(BODY_SHELL_URLS, { onAttached, enabled: false }),
    trailer: startGlbAsset(TRAILER_SHELL_URLS, anyTrailerShellFrom, { onAttached, enabled: false }),
    coupling: startGlbAsset(COUPLING_URLS, couplingShellFrom, {
      onAttached: (_key, on) => publishCoupling(on ? 'on' : null),
      enabled: false,
    }),
  };
  // `on` while the Blender cockpit interior replaces the flat overlay.
  const publishInterior = publishState('interior');
  const interiorDrawn = new Set<string>();
  const interiorShells = startGlbAsset(INTERIOR_URLS, interiorShellFrom, {
    onAttached: (key, on) => {
      if (on) interiorDrawn.add(key);
      else interiorDrawn.delete(key);
      publishInterior(interiorDrawn.size > 0 ? 'on' : null);
    },
    enabled: false,
  });
  // The ground state is the transcoded format while the textured ground is drawn.
  const groundTextures = startGroundTextures(undefined, publishState('ground'));
  // The PBR ground draws over the detail ground; its state is the transcode target while it is drawn.
  const groundPbr = startGroundPbrTextures(undefined, publishState('groundPbr'));
  // `on` while the yard kit's surroundings are drawn.
  const yardKit = startYardKit(publishState('yardKit'));
  // `on` once the vehicle reflections are built, `failed` if they fell back.
  const vehicleEnvironment = createVehicleEnvironment(publishState('pbr'));
  // `on` while the HDRI sky is drawn.
  const skyTexture = startSkyTexture(undefined, publishState('sky'));
  // The vehicles reflect the HDRI sky once it has loaded; pbr and the HDRI are both High-only. The
  // capture is untoned, so without the grade they reflect the analytic sky instead.
  let skyMap: Texture | null = null;
  let gradeFailed = false;
  const syncReflection = (): void => {
    vehicleEnvironment.setSky(gradeFailed ? null : skyMap);
  };
  skyTexture.onLoaded(
    ({ sky }) => {
      skyMap = sky;
      syncReflection();
    },
    () => {
      skyMap = null;
      syncReflection();
    },
  );
  // whether the lit cab interior builds with the vehicles' sky map; it stays plain where it does not
  const interiorCheck = createInteriorCheck();
  // whether the reflector program builds on the live renderer, at any preset
  const retroCheck = createRetroCheck();
  // `on` once the perspective grade compiled while the preset grades, `failed` if it fell back.
  const publishGrade = publishState('grade');
  const gradeCheck = createGradeCheck(
    (state) => {
      gradeFailed = state === 'failed';
      syncReflection();
      publishGrade(state);
    },
    (gpu) =>
      precompileGrade(gpu, [
        skylineGradeSample,
        ...KIT_SHADOW_SAMPLES,
        lampLitSample,
        () => lampLitSample(true),
        pbrGroundNightSample,
        floodLitSample,
        retroLitSample,
      ]),
  );
  const renderer = createThreeSceneRenderer({
    onGovernor: (trace) => {
      if (perfRequested(location.search)) window.__governor = { trace };
    },
    gpuDevice: () => requestGpuDevice(backend ?? readBackendRequest(location.search)),
    onRenderer: (gpu) => {
      groundTextures.attach(gpu);
      groundPbr.attach(gpu);
      yardKit.attach(gpu);
      skyTexture.attach(gpu);
      vehicleEnvironment.attach(gpu);
      interiorCheck.attach(gpu);
      retroCheck.attach(gpu);
      gradeCheck.attach(gpu);
    },
    truck: (spec, palette) => proceduralTruck(spec, palette, shells, vehicleEnvironment),
    trailer: (spec, palette, swap) =>
      proceduralTrailer(spec, palette, shells.trailer, vehicleEnvironment, swap),
    swapBody: (spec, palette, swap) => proceduralSwapBody(spec, palette, vehicleEnvironment, swap),
    environment: (layout, palette) =>
      proceduralEnvironment(
        layout,
        palette,
        groundTextures,
        skyTexture,
        groundPbr,
        {
          kit: yardKit,
          reflections: vehicleEnvironment,
        },
        retroCheck,
      ),
    interior: (truck, palette) =>
      createGlbInterior(truck, {
        shells: interiorShells,
        env: vehicleEnvironment,
        palette,
        check: interiorCheck,
      }),
    aids: proceduralAids,
  });
  // Read by the e2e: the GPU API of the live renderer and why it is not WebGPU when that was asked
  // for, absent while there is no renderer.
  const marker = document.documentElement.dataset;
  const unmark = (): void => {
    delete marker['renderBackend'];
    delete marker['renderFallback'];
  };
  renderer.onLost(unmark);
  let quality = QUALITY_FLAGS[DEFAULT_GRAPHICS];
  let lighting: LightingMode = DEFAULT_LIGHTING;
  const { warmUp: warmTarget, attached: attachedTarget, ...sceneRenderer } = renderer;
  warm.target = warmTarget;
  staleFrame = attachedTarget;
  // Swaps that change no marker: the reflections re-captured, a shader check's verdict re-dressing a part.
  const stopRedress = [
    vehicleEnvironment.onChange(attachedTarget),
    interiorCheck.onChange(attachedTarget),
    retroCheck.onChange(attachedTarget),
  ];
  if (warm.pending !== null) warmTarget(warm.pending);
  return {
    ...sceneRenderer,
    async init(canvas) {
      await renderer.init(canvas);
      const { backend: drawn, webgpuFallback } = renderer.stats();
      marker['renderBackend'] = drawn;
      if (webgpuFallback === null) delete marker['renderFallback'];
      else marker['renderFallback'] = webgpuFallback;
    },
    setQuality(preset) {
      const flags = QUALITY_FLAGS[preset];
      shells.cab.setEnabled(flags.cabGlb);
      shells.body.setEnabled(flags.vehicleGlb);
      shells.trailer.setEnabled(flags.vehicleGlb);
      shells.coupling.setEnabled(flags.couplingGlb);
      interiorShells.setEnabled(flags.cockpitInterior && flags.interiorGlb);
      groundTextures.setEnabled(flags.groundTexture);
      groundPbr.setEnabled(flags.groundTexture && flags.groundPbr);
      yardKit.setEnabled(flags.yardKit);
      skyTexture.setEnabled(flags.hdriSky);
      quality = flags;
      gradeCheck.setWanted(lookFor(quality, lighting).grade.on);
      renderer.setQuality(preset);
    },
    setLighting(mode: LightingMode) {
      lighting = mode;
      gradeCheck.setWanted(lookFor(quality, lighting).grade.on);
      renderer.setLighting(mode);
    },
    dispose() {
      for (const stop of stopRedress) stop();
      unmark();
      renderer.dispose();
      groundTextures.dispose();
      groundPbr.dispose();
      yardKit.dispose();
      skyTexture.dispose();
      vehicleEnvironment.dispose();
      interiorCheck.dispose();
      retroCheck.dispose();
      gradeCheck.dispose();
    },
  };
}
