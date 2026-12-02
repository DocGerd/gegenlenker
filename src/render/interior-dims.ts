import type { TruckSpec } from '../contracts/vehicle';
import { hex } from './cab-dims';
import { cabin, rearWallFace } from './interior/cabin';
import { dash, instruments, windscreen } from './interior/dash';
import { doorCards, doorLinings, doors } from './interior/doors';
import { header, headerAround } from './interior/header';
import {
  interiorStyle,
  type InteriorStyle,
  SURFACES,
  surfaceAlpha,
  surfaceOfHue,
} from './interior/interior-style';
import { type Anchors, anchorsOf, type InteriorMeshName, type Solid } from './interior/kernel';
import { pillars, pillarsAround } from './interior/pillars';
import { seats } from './interior/seats';
import { wheel } from './interior/wheel';
import { REALISM_HUES } from './realism-hues';

// No `three` import: scripts/glb-params.mjs loads this module under plain Node.

// Authored per part in ./interior/: the kernel holds the shared geometry, `interior-style.ts` the per-truck hues.
export { CONE_MARGIN_DEG, DASH, dashEdgeNdc, HUMP } from './interior/dash';
export { DOOR_TOP_OVER_SILL } from './interior/doors';
export { HEADER, VISOR } from './interior/header';
export type { InteriorStyle, InteriorSurface } from './interior/interior-style';
export {
  B_PILLAR,
  CLEAR_CONE_HALF_DEG,
  DOOR_THICKNESS,
  GLASS_SETBACK,
  type InteriorMeshName,
  type Solid,
  type Vec3,
  VIEW_FOV_DEG,
  VIEW_PITCH_DEG,
  viewCoords,
  viewPoint,
} from './interior/kernel';
export { PILLAR_DEPTH } from './interior/pillars';
export { WHEEL, wheelPivot } from './interior/wheel';

/**
 * The cab behind the forward view, as extra solids of the four meshes: the door lining on to the
 * B-pillar and the rear quarter panel behind it, the rail above the side window, the sill panel,
 * floor and bulkhead, the rear wall and the roof lining on to it, and the seats. The
 * window above the door and ahead of the B-pillar stays open, like the glass of the cab shell.
 */
function lookAround(a: Anchors, style: InteriorStyle): Record<InteriorMeshName, Solid[]> {
  return {
    interior: [...doorLinings(a, style), ...cabin(a, style), ...seats(a, rearWallFace(a), style)],
    wheel: [],
    header: headerAround(a, style),
    pillars: pillarsAround(a, style),
  };
}

export type InteriorShellParams = ReturnType<typeof interiorShellParams>;

/** The solids `lookAround` adds to each mesh, which come after those of the forward view. */
export function lookAroundSolids(spec: TruckSpec): Record<InteriorMeshName, readonly Solid[]> {
  return lookAround(anchorsOf(spec), interiorStyle(spec));
}

const finished = (solids: readonly Solid[]): Solid[] =>
  solids.map((s) => ({ ...s, surface: s.surface ?? surfaceOfHue(s.hue) }));

/**
 * Inputs of `tools/blender/interior_shell.py`; see `InteriorMeshName` for the meshes it exports. Every
 * solid names its surface, which the glb carries as the alpha byte `surfaces` gives it. The eye and the
 * `glass` faces only steer the baked ambient occlusion: which faces are seen, and what else shades them.
 */
export function interiorShellParams(spec: TruckSpec) {
  const a = anchorsOf(spec);
  const style = interiorStyle(spec);
  const around = lookAround(a, style);
  const meshes: Record<InteriorMeshName, Solid[]> = {
    interior: finished([
      ...dash(a, style),
      ...instruments(a, style),
      ...doors(a, style),
      ...doorCards(a, style),
      ...around.interior,
    ]),
    wheel: finished([...wheel(a, style), ...around.wheel]),
    header: finished([...header(a, style), ...around.header]),
    pillars: finished([...pillars(a, style), ...around.pillars]),
  };
  const surfaces = Object.fromEntries(SURFACES.map((s) => [s, surfaceAlpha(s)]));
  const hues = Object.fromEntries(
    [...new Set(Object.values(meshes).flatMap((m) => m.map((s) => s.hue)))]
      .sort()
      .map((key) => [key, hex(REALISM_HUES[key])]),
  );
  return { id: spec.id, schema: 3, hues, surfaces, meshes, eye: a.eye, glass: [windscreen(a)] };
}
