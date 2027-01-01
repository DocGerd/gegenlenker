import { type BufferGeometry, Color, Group } from 'three';
import type { ScenePalette } from '../contracts/render';
import type { Pose2 } from '../contracts/sim';
import type { TrailerSpec } from '../contracts/vehicle';
import { CONTOUR_STRIP as STRIP, MARKING_END_MARGIN as END_MARGIN } from './body-dims';
import { placePose } from './coords';
import { withSlot } from './lamp-lens';
import { REALISM_HUES as HUE } from './realism-hues';
import type { VehicleVisual } from './seams';
import { tint } from './tint';
import { carriesSwapBody, trailerFrame } from './trailer-dims';
import { box, merge } from './vehicle-geometry';
import type { VehicleEnvironment } from './vehicle-pbr';
import { resources } from './vehicle-visual';
import { setWeatherFrame } from './vehicle-weathering';
import { SWAP_RELIEF, type SwapBox, swapBodyShell } from './yard-goods';

/*
 * The swap body a carrier bears, in the perspective views only: the top-down view keeps the trailer's
 * body token. Body frame: the rear-end centre of its floor is the origin, x forward, z up, the doors at
 * the rear. It fills the trailer's body box, which collision and sight already use, so its relief
 * stands on a skin set back inside that box.
 */

export type SwapBodySize = {
  readonly length: number;
  readonly width: number;
  readonly height: number;
};

/** The side skin is set back a little more than a rib's relief, so the contour strips cover the ribs. */
const SIDE_INSET = SWAP_RELIEF.rib + 0.005;
/**
 * Folded support legs under the floor's edge, render estimates (m): beside the carrier's outriggers and
 * above its side guard and every tyre. `inset` is the hinge's distance from the body's end.
 */
const LEG = {
  inset: 0.96,
  length: 1.1,
  y: [0.08, 0.005], // in from the half width
  z: [-0.125, -0.045],
  strap: 0.04,
} as const;

/** The body with its legs folded; `detail` adds the ribs, corner castings and door bars. */
export function swapBodyGeometry(
  { length, width, height }: SwapBodySize,
  hue: number,
  detail: boolean,
): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const add: SwapBox = (x, y, z, c, shade = 1) => {
    parts.push(withSlot(tint(box(x, y, z), new Color(c).multiplyScalar(shade))));
  };
  const hw = width / 2;
  const skin = hw - SIDE_INSET;
  const { door, casting } = SWAP_RELIEF;
  if (detail) {
    // the shell is centred in plan with its doors ahead: turned about, its relief ends flush with the box
    const centre = (door + length - casting) / 2;
    swapBodyShell(
      ([x0, x1], y, z, c, shade) => {
        add([centre - x1, centre - x0], y, z, c, shade);
      },
      length - door - casting,
      2 * skin,
      casting,
      height - casting,
      hue,
    );
  } else {
    add([door, length], [-skin, skin], [0, height], hue);
  }

  const rear = [0, door] as const;
  for (const z of [STRIP, height - STRIP]) {
    const strip = [z - STRIP / 2, z + STRIP / 2] as const;
    add(rear, [-(hw - STRIP), hw - STRIP], strip, HUE.contourRear);
    for (const side of [-1, 1]) {
      add([END_MARGIN, length - END_MARGIN], across(side, skin, hw), strip, HUE.contourSide);
    }
  }
  const [inner, outer] = [hw - LEG.y[0], hw - LEG.y[1]];
  for (const side of [-1, 1]) {
    add(rear, across(side, hw - 2 * STRIP, hw - STRIP), [STRIP, height - STRIP], HUE.contourRear);
    const y = across(side, inner, outer);
    for (const from of [LEG.inset, length - LEG.inset - LEG.length]) {
      const to = from + LEG.length;
      add([from, to], y, LEG.z, HUE.anthracite);
      for (const x of [from, to - LEG.strap])
        add([x, x + LEG.strap], y, [LEG.z[1], 0], HUE.anthracite);
    }
  }
  return merge(parts);
}

const across = (side: number, from: number, to: number): readonly [number, number] =>
  side > 0 ? [from, to] : [-to, -from];

export interface SwapBodyVisual extends VehicleVisual {
  /** Poses the body by its rear-end centre, its floor `floor` metres above the ground. */
  place(rear: Pose2, floor: number): void;
}

/** The swap body on `spec`'s carrier, or null for a trailer that carries none. */
export function proceduralSwapBody(
  spec: TrailerSpec,
  palette: ScenePalette,
  env?: VehicleEnvironment,
): SwapBodyVisual | null {
  if (!carriesSwapBody(spec)) return null;
  const { a, hw, deck, bodyHeight, radius } = trailerFrame(spec);
  const size = { length: a.frontX - a.rearX, width: 2 * hw, height: bodyHeight };
  const res = resources(palette, env);
  const plain = swapBodyGeometry(size, palette.body, false);
  let detailed: BufferGeometry | null = null;
  const mesh = res.detail(plain);
  const object = new Group();
  object.add(mesh);
  setWeatherFrame(object, { axles: [], wheelRadius: radius });
  const place = (rear: Pose2, floor: number): void => {
    placePose(object, rear);
    mesh.position.y = floor;
  };
  return {
    object,
    place,
    update({ trailer, trailerRear }) {
      place({ ...trailerRear, heading: trailer.heading }, deck);
    },
    setLook({ flags, grade, mode }) {
      mesh.geometry = flags.swapBodyDetail
        ? (detailed ??= res.own(swapBodyGeometry(size, HUE.thwBlue, true)))
        : plain;
      res.setGrade(grade.on);
      res.setPbr(object, flags.pbr, mode, flags.vehicleWeathering);
    },
    dispose: () => {
      res.dispose();
    },
  };
}
