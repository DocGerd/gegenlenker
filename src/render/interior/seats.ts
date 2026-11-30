import type { InteriorStyle } from './interior-style';
import { type Anchors, box, FACE, FLOOR_TOP, hexahedron, type Solid, type Vec3 } from './kernel';
import type { RealismHueKey } from '../realism-hues';

/**
 * The seats: the cushion top sits `cushionBelowEye` under the eye and the hip `hip` behind it; the
 * backrest's front face starts `backFront` behind the hip. The passenger's seat mirrors the driver's
 * across the cab; a crew bench stands at the rear wall where the cab leaves `benchRoom` behind the
 * front seats.
 */
const SEAT = {
  cushionBelowEye: 0.78,
  hip: 0.1,
  halfWidth: 0.25,
  backFront: 0.16,
  backDepth: 0.12,
  backHeight: 0.62,
  recline: 0.14,
  benchRoom: 0.9,
  benchDepth: 0.5,
} as const;

/** A slab `half` metres either side of `y` whose front face stands at `x` at height `z[0]` and leans back by `lean` per metre up, `depth` deep. */
function leaning(
  hue: RealismHueKey,
  y: number,
  half: number,
  x: number,
  depth: number,
  z: readonly [number, number],
  lean: number,
): Solid {
  const ring = (h: number): Vec3[] => {
    const f = x - lean * (h - z[0]);
    return [
      [f - depth, y - half, h],
      [f, y - half, h],
      [f, y + half, h],
      [f - depth, y + half, h],
    ];
  };
  return hexahedron(hue, ring(z[0]), ring(z[1]));
}

const SEAT_LEAN = SEAT.recline / SEAT.backHeight;

/** The rearmost x of a seat's backrest, at its top, for a seat with its hip at `hip`. */
const seatBackRear = (hip: number): number => hip - SEAT.backFront - SEAT.recline - SEAT.backDepth;

/** A seat on its pedestal, centred at `y`, with its hip at `hip` and its cushion top at `cushion`. */
function seat(y: number, hip: number, cushion: number, style: InteriorStyle): Solid[] {
  const s = style.seats;
  const w = SEAT.halfWidth;
  const backTop = cushion + SEAT.backHeight;
  const front = hip - SEAT.backFront;
  const at = (z: number): number => front - SEAT_LEAN * (z - cushion);
  const insert: [number, number] = [cushion + 0.08, backTop - 0.1];
  return [
    box(
      s.base,
      [hip - 0.2, hip + 0.2],
      [y - 0.18, y + 0.18],
      [FLOOR_TOP, cushion - 0.1],
      [FACE.z0],
    ),
    box(s.cushion, [hip - 0.18, hip + 0.35], [y - w, y + w], [cushion - 0.1, cushion]),
    box(s.insert, [hip - 0.12, hip + 0.3], [y - 0.15, y + 0.15], [cushion, cushion + 0.015]),
    leaning(s.back, y, w, front, SEAT.backDepth, [cushion, backTop], SEAT_LEAN),
    leaning(s.insert, y, 0.15, at(insert[0]) + 0.012, 0.012, insert, SEAT_LEAN),
    box(
      s.headrest,
      [at(backTop) - 0.12, at(backTop) - 0.02],
      [y - 0.14, y + 0.14],
      [backTop + 0.04, backTop + 0.24],
    ),
  ];
}

/** Three places on the crew bench, metres either side of the cab's centre line. */
const BENCH_PLACES = [-0.7, 0, 0.7] as const;

/** The crew bench against the rear wall at `wall`, `inner` metres either side of the centre line. */
function bench(wall: number, inner: number, style: InteriorStyle): Solid[] {
  const s = style.seats;
  const cushion = FLOOR_TOP + 0.46;
  const backTop = cushion + SEAT.backHeight;
  const half = inner - 0.02;
  const depth = 0.1;
  const front = wall + 0.005 + depth + SEAT.recline;
  const at = (z: number): number => front - SEAT_LEAN * (z - cushion);
  const insert: [number, number] = [cushion + 0.08, backTop - 0.1];
  const seatFront = wall + SEAT.benchDepth;
  const parts: Solid[] = [
    box(
      s.base,
      [wall, seatFront - 0.05],
      [-half, half],
      [FLOOR_TOP, cushion - 0.1],
      [FACE.z0, FACE.x0],
    ),
    box(s.cushion, [wall, seatFront], [-half, half], [cushion - 0.1, cushion], [FACE.x0]),
    leaning(s.back, 0, half, front, depth, [cushion, backTop], SEAT_LEAN),
  ];
  for (const y of BENCH_PLACES) {
    parts.push(
      box(
        s.insert,
        [front + 0.04, seatFront - 0.05],
        [y - 0.22, y + 0.22],
        [cushion, cushion + 0.015],
      ),
      leaning(s.insert, y, 0.22, at(insert[0]) + 0.012, 0.012, insert, SEAT_LEAN),
      box(
        s.headrest,
        [wall + 0.005, wall + 0.09],
        [y - 0.13, y + 0.13],
        [backTop + 0.04, backTop + 0.22],
      ),
    );
  }
  return parts;
}

/** The passenger's seat, and the crew bench against the rear wall's face at `wall` where the cab has room for it. */
export function seats(a: Anchors, wall: number, style: InteriorStyle): Solid[] {
  const [ex, ey, ez] = a.eye;
  const hip = ex - SEAT.hip;
  const parts = seat(-ey, hip, ez - SEAT.cushionBelowEye, style);
  if (seatBackRear(hip) - wall >= SEAT.benchRoom) parts.push(...bench(wall, a.inner, style));
  return parts;
}
