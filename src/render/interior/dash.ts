import { round } from '../cab-dims';
import type { RealismHueKey } from '../realism-hues';
import type { InteriorStyle } from './interior-style';
import {
  add,
  type Anchors,
  box,
  CLEAR_CONE_HALF_DEG,
  cross,
  DASH_BOTTOM,
  heightAt,
  mean,
  orient,
  orientedBox,
  rad,
  solid,
  type Solid,
  type Vec3,
  VIEW_PITCH_DEG,
  viewPoint,
} from './kernel';

/** The dash's rear edge: metres ahead of the eye along the view axis, and its NDC y beside and ahead of the driver. */
export const DASH = { depth: 0.8, edge: -0.52, flank: 0.06, flankScale: 0.9 } as const;
/** The instrument binnacle straight ahead of the driver, in metres across the view at `DASH.depth`. */
export const HUMP = { halfWidth: 0.3, top: -0.475, drop: 0.12 } as const;
/** The dash and hump stay this far (degrees) under the sight cone's lower edge. */
export const CONE_MARGIN_DEG = 1.5;

/** NDC y of the dash's rear edge at `across` metres to the right of the eye, binnacle included. */
export function dashEdgeNdc(across: number): number {
  const flank = DASH.edge + DASH.flank * (across / DASH.flankScale) ** 2;
  const hump = HUMP.top - HUMP.drop * (Math.abs(across) / HUMP.halfWidth) ** 4;
  return Math.max(flank, hump);
}

/** Lateral samples (metres right of the eye) from `left` to `right`: fine across the binnacle, coarser beside it. */
function samples(left: number, right: number): number[] {
  const found = new Set<number>([left, right]);
  for (let a = -0.45; a <= 0.45 + 1e-9; a += 0.05) found.add(round(a));
  for (let a = -1.2; a <= 2 + 1e-9; a += 0.2) if (a > left && a < right) found.add(round(a));
  return [...found].filter((a) => a >= left && a <= right).sort((a, b) => a - b);
}

export function dash(a: Anchors, style: InteriorStyle): Solid[] {
  const [ex, ey, ez] = a.eye;
  const left = -(a.inner - ey);
  const right = a.inner + ey;
  const across = samples(left, right);
  const rear = across.map((s) =>
    viewPoint(a.eye, DASH.depth, s, heightAt(dashEdgeNdc(s), DASH.depth)),
  );
  // The front stays under the cone's lower edge, and the sill.
  const front = a.glass - ex;
  const coneFront =
    ez - front * Math.tan(rad(CLEAR_CONE_HALF_DEG + VIEW_PITCH_DEG + CONE_MARGIN_DEG));
  const frontZ = Math.min(a.sill, coneFront);
  const top: Vec3[] = [];
  const topFaces: number[][] = [];
  const faceFaces: number[][] = [];
  const face: Vec3[] = [];
  rear.forEach((r, i) => {
    top.push(r, [a.glass, r[1], frontZ]);
    face.push(r, [r[0], r[1], DASH_BOTTOM]);
    if (i === 0) return;
    const k = 2 * i;
    topFaces.push([k - 2, k - 1, k + 1], [k - 2, k + 1, k]);
    faceFaces.push([k - 2, k - 1, k + 1], [k - 2, k + 1, k]);
  });
  return [
    solid(style.dash.top, top, orient(top, topFaces, a.eye, true)),
    solid(style.dash.face, face, orient(face, faceFaces, a.eye, true)),
  ];
}

/** The dash's rear edge `across` metres right of the eye. */
const dashEdge = (a: Anchors, across: number): Vec3 =>
  viewPoint(a.eye, DASH.depth, across, heightAt(dashEdgeNdc(across), DASH.depth));

/** The dash face over `from` to `to` metres right of the eye: its nearest x, its edge's lowest z and the span in y. */
function dashSpan(a: Anchors, from: number, to: number) {
  const edge: Vec3[] = [dashEdge(a, to)];
  for (let s = from; s < to; s += 0.01) edge.push(dashEdge(a, s));
  const ey = a.eye[1];
  return {
    x: Math.min(...edge.map((p) => p[0])) - 0.001,
    z: Math.min(...edge.map((p) => p[2])),
    y: [ey - to, ey - from] as [number, number],
  };
}

/** A regular `sides`-gon prism on the dash face, centred at `centre`, standing `proud` metres towards the driver. */
function disc(hue: RealismHueKey, centre: Vec3, radius: number, proud: number, sides = 12): Solid {
  const ring = (x: number): Vec3[] =>
    Array.from({ length: sides }, (_, i) => {
      const t = (2 * Math.PI * i) / sides;
      return [x, centre[1] + radius * Math.cos(t), centre[2] + radius * Math.sin(t)];
    });
  const verts = [...ring(centre[0]), ...ring(centre[0] - proud)];
  const all = Array.from({ length: sides }, (_, i) => i);
  const faces = [
    all,
    all.map((i) => i + sides),
    ...all.map((i) => [i, (i + 1) % sides, ((i + 1) % sides) + sides, i + sides]),
  ];
  return solid(hue, verts, orient(verts, faces, mean(verts), false));
}

/** Two dials in the binnacle and the vents along the dash face, metres right of the eye; all under the dash's rear edge. */
const DIALS = { across: [-0.13, 0.13], radius: 0.05, below: 0.012 } as const;
const VENTS: readonly (readonly [number, number])[] = [
  [-0.5, -0.36],
  [0.42, 0.56],
  [0.64, 0.78],
  [1.5, 1.66],
];
const VENT = { below: 0.015, height: 0.05, slots: 3 } as const;
/** The glovebox lid on the passenger side, down to `overDashBottom` metres above the dash face's bottom. */
const GLOVEBOX = { across: [1.0, 1.45], below: 0.06, overDashBottom: 0.12 } as const;

/** Instrument faces, vents and the glovebox on the dash face, in lighter hues than the dash. */
export function instruments(a: Anchors, style: InteriorStyle): Solid[] {
  const s = style.instruments;
  const parts: Solid[] = [];
  DIALS.across.forEach((across, i) => {
    const { radius, below } = DIALS;
    const span = dashSpan(a, across - radius, across + radius);
    const centre: Vec3 = [span.x, a.eye[1] - across, span.z - below - radius];
    const t = rad(i === 0 ? -40 : 40);
    const needle: Vec3 = [0, Math.sin(t), Math.cos(t)];
    parts.push(
      disc(s.dialRim, centre, radius, 0.004),
      disc(s.dialFace, centre, radius * 0.85, 0.007),
      orientedBox(
        s.needle,
        add(centre, [-0.008, needle[1] * 0.018, needle[2] * 0.018]),
        [[1, 0, 0], needle, cross([1, 0, 0], needle)],
        [0.001, 0.018, 0.0025],
      ),
    );
  });
  for (const [from, to] of VENTS) {
    const { x, z, y } = dashSpan(a, from, to);
    const top = z - VENT.below;
    parts.push(box(s.ventFrame, [x - 0.006, x], y, [top - VENT.height, top]));
    const pitch = VENT.height / (VENT.slots + 1);
    for (let k = 1; k <= VENT.slots; k++) {
      const mid = top - k * pitch;
      parts.push(
        box(s.ventSlat, [x - 0.009, x], [y[0] + 0.01, y[1] - 0.01], [mid - 0.004, mid + 0.004]),
      );
    }
  }
  const lid = dashSpan(a, GLOVEBOX.across[0], GLOVEBOX.across[1]);
  const lidTop = lid.z - GLOVEBOX.below;
  const mid = (lid.y[0] + lid.y[1]) / 2;
  parts.push(
    box(s.gloveLid, [lid.x - 0.008, lid.x], lid.y, [DASH_BOTTOM + GLOVEBOX.overDashBottom, lidTop]),
    box(
      s.gloveHandle,
      [lid.x - 0.02, lid.x],
      [mid - 0.06, mid + 0.06],
      [lidTop - 0.05, lidTop - 0.03],
    ),
  );
  return parts;
}
