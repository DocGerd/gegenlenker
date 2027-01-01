import { type BufferGeometry, Color, Group } from 'three';
import type { ScenePalette } from '../contracts/render';
import type { SwapParams } from '../contracts/sim';
import type { TrailerSpec } from '../contracts/vehicle';
import { CONTOUR_STRIP as STRIP, MARKING_END_MARGIN as END_MARGIN } from './body-dims';
import { placePose } from './coords';
import { blobShadow } from './blob-shadow';
import { withSlot } from './lamp-lens';
import { REALISM_HUES as HUE } from './realism-hues';
import { AIDS_LAYER, type VehicleVisual } from './seams';
import { nightPalette } from './palette';
import { tint } from './tint';
import { carriesSwapBody, trailerFrame } from './trailer-dims';
import { box, merge } from './vehicle-geometry';
import type { VehicleEnvironment } from './vehicle-pbr';
import { swapBodySchematic } from './vehicle-schematic';
import { bodyBlob, resources, SHADOW_HEIGHT } from './vehicle-visual';
import { setWeatherFrame } from './vehicle-weathering';
import { SWAP_RELIEF, type SwapBox, swapBodyShell } from './yard-goods';

/*
 * The swap body a carrier bears. In a run with a swap body it follows the snapshot, on the carrier or
 * standing on its legs, in every view; otherwise it is always borne and drawn in the perspective views
 * only, since the top-down view keeps the trailer's body token. Body frame: the rear-end centre of its
 * floor is the origin, x forward, z up, the doors at the rear. It fills the trailer's body box, which
 * collision and sight already use, so its relief stands on a skin set back inside that box.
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

/**
 * Render estimates (m) of a standing leg: the foot plate, the arm it hangs from at the floor's edge, and
 * the brace up to a stub `reach` towards the body's middle. All of it keeps to the leg's own strip
 * beside the body, clear of the passage for the carrier.
 */
const STAND = {
  foot: { half: 0.12, height: 0.03 },
  arm: { half: 0.07, z: [0.02, 0.16] },
  brace: { size: 0.04, from: -0.75, reach: 0.65 },
} as const;

const BLOB = { alpha: 0.5, half: 0.16 } as const;

/** The centres of the legs down, in the body frame. */
export const legSpots = (swap: SwapParams): readonly (readonly [number, number])[] =>
  [swap.legInset, swap.length - swap.legInset].flatMap((x) =>
    [-1, 1].map((side) => [x, (side * (swap.legGap + swap.legSize)) / 2] as const),
  );

/** The body with its legs folded, or down to stand on with `legs`; `detail` adds the ribs, corner castings and door bars. */
export function swapBodyGeometry(
  { length, width, height }: SwapBodySize,
  hue: number,
  detail: boolean,
  legs?: SwapParams,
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
    if (legs !== undefined) continue;
    const y = across(side, inner, outer);
    for (const from of [LEG.inset, length - LEG.inset - LEG.length]) {
      const to = from + LEG.length;
      add([from, to], y, LEG.z, HUE.anthracite);
      for (const x of [from, to - LEG.strap])
        add([x, x + LEG.strap], y, [LEG.z[1], 0], HUE.anthracite);
    }
  }
  if (legs !== undefined) {
    const { foot, arm, brace } = STAND;
    const half = legs.legSize / 2;
    const ground = -legs.standHeight;
    for (const [x, y] of legSpots(legs)) {
      const side = Math.sign(y);
      const strip = [y - half, y + half] as const;
      const hung = across(side, skin, Math.abs(y) + half);
      add([x - half, x + half], strip, [ground + foot.height, arm.z[0]], HUE.whiteAluminium);
      add([x - foot.half, x + foot.half], strip, [ground, ground + foot.height], HUE.chevronBlack);
      add([x - arm.half, x + arm.half], hung, arm.z, HUE.anthracite);
      const end = x + Math.sign(length / 2 - x) * brace.reach;
      add([end - arm.half, end + arm.half], hung, arm.z, HUE.anthracite);
      const rise = arm.z[0] - brace.from;
      const bar = box(
        [-Math.hypot(rise, brace.reach) / 2, Math.hypot(rise, brace.reach) / 2],
        [-brace.size / 2, brace.size / 2],
        [-brace.size / 2, brace.size / 2],
      )
        .rotateZ(Math.atan2(rise, end - x))
        .translate((x + end) / 2, (brace.from + arm.z[0]) / 2, -y);
      parts.push(withSlot(tint(bar, new Color(HUE.anthracite))));
    }
  }
  return merge(parts);
}

const across = (side: number, from: number, to: number): readonly [number, number] =>
  side > 0 ? [from, to] : [-to, -from];

/**
 * The body's top-down token, by day and at night, and its contact shadow while it stands. Standing it is an
 * obstacle, so the token then takes the hue of the parked trailers, which contrasts with the yard.
 */
function standingParts(
  res: ReturnType<typeof resources>,
  palette: ScenePalette,
  size: SwapBodySize,
  swap: SwapParams,
) {
  const hw = size.width / 2;
  const night = nightPalette(palette);
  const hues = {
    carried: { token: res.material(palette.body), twin: res.material(night.body) },
    parked: { token: res.material(palette.parked), twin: res.material(night.parked) },
  };
  const token = res.mesh(box([0, size.length], [-hw, hw], [0, size.height]), hues.carried.token);
  token.layers.set(AIDS_LAYER);
  const twin = res.twin(token, hues.carried.twin, () => true);
  const plan = swapBodySchematic(palette, {
    length: size.length,
    legGap: swap.legGap,
    legXs: [swap.legInset, size.length - swap.legInset],
  });
  const shadow = res.shadow(
    blobShadow(
      [
        bodyBlob(0, size.length, -hw, hw, BLOB.alpha),
        ...legSpots(swap).map(([x, y]) => ({
          x,
          y,
          rx: BLOB.half,
          ry: BLOB.half,
          alpha: BLOB.alpha,
          squareness: 2,
        })),
      ],
      SHADOW_HEIGHT,
    ),
  );
  return {
    token,
    twin,
    plan,
    shadow,
    setCarried(carried: boolean): void {
      const hue = carried ? hues.carried : hues.parked;
      token.material = hue.token;
      twin.material = hue.twin;
    },
  };
}

/** The swap body on `spec`'s carrier, or null for a trailer that carries none; with `swap` it follows `snapshot.swap`. */
export function proceduralSwapBody(
  spec: TrailerSpec,
  palette: ScenePalette,
  env?: VehicleEnvironment,
  swap?: SwapParams,
): VehicleVisual | null {
  if (!carriesSwapBody(spec)) return null;
  const { a, hw, deck, bodyHeight, radius } = trailerFrame(spec);
  const size = { length: a.frontX - a.rearX, width: 2 * hw, height: bodyHeight };
  const res = resources(palette, env);
  const geometries = new Map<string, BufferGeometry>();
  let detail = false;
  let legsDown = false;
  const geometry = (): BufferGeometry => {
    const key = `${String(detail)} ${String(legsDown)}`;
    let g = geometries.get(key);
    if (g === undefined) {
      g = res.own(
        swapBodyGeometry(
          size,
          detail ? HUE.thwBlue : palette.body,
          detail,
          legsDown ? swap : undefined,
        ),
      );
      geometries.set(key, g);
    }
    return g;
  };
  const mesh = res.detail(geometry());
  const object = new Group();
  object.add(mesh);
  const standing = swap === undefined ? null : standingParts(res, palette, size, swap);
  if (standing !== null) {
    const { token, twin, plan, shadow } = standing;
    object.add(shadow, token, twin, plan.guide, plan.legs);
  }
  setWeatherFrame(object, { axles: [], wheelRadius: radius });
  return {
    object,
    update({ trailer, trailerRear, swap: state }) {
      if (swap === undefined || standing === null) {
        placePose(object, { ...trailerRear, heading: trailer.heading });
        mesh.position.y = deck;
        return;
      }
      const carried = state?.carried ?? true;
      placePose(object, state?.body ?? { ...trailerRear, heading: trailer.heading });
      const floor = carried
        ? deck + swap.heights[state?.height ?? 'ride'] - swap.heights.ride
        : swap.standHeight;
      const { token, twin, plan, shadow } = standing;
      for (const m of [mesh, token, twin]) m.position.y = floor;
      standing.setCarried(carried);
      shadow.visible = !carried;
      plan.guide.visible = !carried && state?.seated !== true;
      plan.legs.visible = legsDown = state?.legsDown ?? false;
      mesh.geometry = geometry();
      res.syncBlobs();
    },
    setLook({ flags, grade, mode, shadow }) {
      detail = flags.swapBodyDetail;
      mesh.geometry = geometry();
      res.setGrade(grade.on);
      res.setSunShadow(shadow);
      res.setPbr(object, flags.pbr, mode, flags.vehicleWeathering);
      res.setNight(mode === 'night');
    },
    dispose: () => {
      res.dispose();
      standing?.plan.dispose();
    },
  };
}
