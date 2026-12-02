import type { RealismHueKey } from '../realism-hues';
import type { InteriorStyle } from './interior-style';
import {
  type Anchors,
  BODY_AXES,
  box,
  FACE,
  finish,
  FLOOR_TOP,
  hexahedron,
  type Solid,
  type Vec3,
} from './kernel';
import { type Face, pillow } from './soft';

/**
 * The seats: the cushion top sits `cushionBelowEye` under the eye and the hip `hip` behind it; the
 * backrest's front face starts `backFront` behind the hip. The driver's and the passenger's seat
 * mirror each other across the cab; a crew bench stands at the rear wall where the cab leaves
 * `benchRoom` behind the front seats.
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
  /** A bench place's half width; the places stand `BENCH_PLACES` apart. */
  benchHalfWidth: 0.33,
} as const;

/** The seams that quilt the fabric inserts: how many cross the backrest and the cushion, their width, how far they stand off the insert and end short of its sides. */
const CHANNELS = { back: 3, cushion: 2, width: 0.008, proud: 0.002, inset: 0.004 } as const;

const SEAT_LEAN = SEAT.recline / SEAT.backHeight;
const LEAN_LENGTH = Math.hypot(1, SEAT_LEAN);
/** The backrest's axes: its forward normal, across the cab and up its face. */
const BACK_AXES: readonly [Vec3, Vec3, Vec3] = [
  [1 / LEAN_LENGTH, 0, SEAT_LEAN / LEAN_LENGTH],
  [0, 1, 0],
  [-SEAT_LEAN / LEAN_LENGTH, 0, 1 / LEAN_LENGTH],
];

/** One place: its centre line `y`, half width `w`, the cushion's top and x span, and where the backrest's front face stands at the cushion's top. */
type Place = {
  readonly y: number;
  readonly w: number;
  readonly cushion: number;
  readonly cushionX: readonly [number, number];
  readonly front: number;
  /** The side of the cab the place is nearer to, whose faces no one sees: 0 for the middle of the bench. */
  readonly outer: 1 | 0 | -1;
};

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

/** The rearmost x of a seat's backrest, at its top, for a seat with its hip at `hip`. */
const seatBackRear = (hip: number): number => hip - SEAT.backFront - SEAT.recline - SEAT.backDepth;

/** A pad on the backrest: `half` is its half width across, `z` its extent in height, standing `proud` ahead of the backrest's front face and `thick` deep. */
function backPad(
  hue: RealismHueKey,
  p: Place,
  y: number,
  half: number,
  z: readonly [number, number],
  proud: number,
  thick: number,
  radius: number,
  omit: readonly Face[],
): Solid {
  const mid = (z[0] + z[1]) / 2;
  const x = p.front - SEAT_LEAN * (mid - p.cushion) + (proud - thick / 2) * BACK_AXES[0][0];
  const zc = mid + (proud - thick / 2) * BACK_AXES[0][2];
  return pillow(
    hue,
    [x, y, zc],
    BACK_AXES,
    [thick / 2, half, ((z[1] - z[0]) / 2) * LEAN_LENGTH],
    radius,
    ['x-', 'z-', ...omit], // the back and the underside, which the cab never shows
  );
}

/** The seat belt of a front seat: the sash hanging from the shoulder guide on the outer side, and the buckle stalk on the inner side. */
function belt(p: Place, outer: 1 | -1, style: InteriorStyle): Solid[] {
  const s = style.seats;
  const backTop = p.cushion + SEAT.backHeight;
  const at = (z: number): number => p.front - SEAT_LEAN * (z - p.cushion);
  const sashY = p.y + outer * (p.w - 0.085);
  const buckleY = p.y - outer * (p.w - 0.05);
  const guide: [number, number] = [backTop - 0.16, backTop - 0.08];
  const tongue = p.cushion + 0.2;
  return [
    // the shoulder guide the webbing leaves the seat through
    leaning(s.post, sashY, 0.04, at(guide[0]) + 0.026, 0.026, guide, SEAT_LEAN),
    // the sash hangs down the backrest's front, the tongue at its end
    finish(
      'fabric',
      leaning(
        s.webbing,
        sashY,
        0.024,
        at(tongue) + 0.03,
        0.008,
        [tongue, guide[0] + 0.01],
        SEAT_LEAN,
      ),
    ),
    leaning(
      s.tongue,
      sashY,
      0.022,
      at(tongue - 0.07) + 0.03,
      0.012,
      [tongue - 0.07, tongue + 0.005],
      SEAT_LEAN,
    ),
    // the buckle stalk on the inner bolster: strap, housing and release button
    finish(
      'fabric',
      box(
        s.webbing,
        [p.front + 0.06, p.front + 0.1],
        [buckleY - 0.012, buckleY + 0.012],
        [p.cushion + 0.02, p.cushion + 0.13],
      ),
    ),
    box(
      s.post,
      [p.front + 0.05, p.front + 0.11],
      [buckleY - 0.02, buckleY + 0.02],
      [p.cushion + 0.12, p.cushion + 0.19],
    ),
    box(
      s.release,
      [p.front + 0.11, p.front + 0.115],
      [buckleY - 0.01, buckleY + 0.01],
      [p.cushion + 0.14, p.cushion + 0.17],
    ),
  ];
}

/** A shaped place: cushion with bolsters, backrest with bolsters and fabric insert, headrest on its posts. */
function place(p: Place, style: InteriorStyle): Solid[] {
  const s = style.seats;
  const { y, w, cushion } = p;
  const backTop = cushion + SEAT.backHeight;
  const at = (z: number): number => p.front - SEAT_LEAN * (z - cushion);
  const [x0, x1] = p.cushionX;
  const insertZ: [number, number] = [cushion + 0.08, backTop - 0.1];
  const cushionInsert: [number, number] = [x0 + 0.1 + 0.02, x1 - 0.05];
  const bolster = 0.04;
  const wall: readonly Face[] = p.outer === 0 ? [] : [p.outer > 0 ? 'y+' : 'y-'];
  const fabric = (part: Solid): Solid => finish('fabric', part);
  const parts: Solid[] = [
    pillow(
      s.cushion,
      [(x0 + x1) / 2, y, cushion - 0.05],
      BODY_AXES,
      [(x1 - x0) / 2, w, 0.05],
      0.04,
      ['z-', ...wall],
    ),
    box(s.insert, cushionInsert, [y - (w - 0.075), y + (w - 0.075)], [cushion, cushion + 0.012]),
    backPad(s.back, p, y, w, [cushion, backTop], 0, SEAT.backDepth, 0.045, wall),
    leaning(s.insert, y, w - 0.1, at(insertZ[0]) + 0.012, 0.012, insertZ, SEAT_LEAN),
    // the headrest, on two posts
    backPad(s.headrest, p, y, 0.135, [backTop + 0.045, backTop + 0.245], -0.01, 0.09, 0.04, wall),
  ].map(fabric);
  for (let k = 1; k <= CHANNELS.back; k++) {
    const z = insertZ[0] + ((insertZ[1] - insertZ[0]) * k) / (CHANNELS.back + 1);
    parts.push(
      fabric(
        leaning(
          s.seam,
          y,
          w - 0.1 - CHANNELS.inset,
          at(z - CHANNELS.width / 2) + 0.012 + CHANNELS.proud,
          CHANNELS.proud + 0.001,
          [z - CHANNELS.width / 2, z + CHANNELS.width / 2],
          SEAT_LEAN,
        ),
      ),
    );
  }
  for (let k = 1; k <= CHANNELS.cushion; k++) {
    const x =
      cushionInsert[0] + ((cushionInsert[1] - cushionInsert[0]) * k) / (CHANNELS.cushion + 1);
    parts.push(
      fabric(
        box(
          s.seam,
          [x - CHANNELS.width / 2, x + CHANNELS.width / 2],
          [y - (w - 0.075 - CHANNELS.inset), y + (w - 0.075 - CHANNELS.inset)],
          [cushion + 0.011, cushion + 0.012 + CHANNELS.proud],
          [FACE.z0],
        ),
      ),
    );
  }
  for (const side of [-1, 1]) {
    const edge = y + side * (w - bolster);
    const hidden = side === p.outer ? wall : [];
    parts.push(
      ...[
        pillow(
          s.bolster,
          [(x0 + 0.05 + x1 - 0.02) / 2, edge, cushion + 0.005],
          BODY_AXES,
          [(x1 - x0 - 0.07) / 2, bolster, 0.025],
          0.025,
          ['z-', ...hidden],
        ),
        backPad(
          s.bolster,
          p,
          edge,
          bolster,
          [cushion + 0.06, backTop - 0.1],
          0.03,
          SEAT.backDepth - 0.03,
          0.03,
          hidden,
        ),
      ].map(fabric),
      box(
        s.post,
        [at(backTop) - 0.06, at(backTop) - 0.04],
        [y + side * 0.06 - 0.01, y + side * 0.06 + 0.01],
        [backTop - 0.01, backTop + 0.06],
      ),
    );
  }
  return parts;
}

/** A front seat on its pedestal, centred at `y`, with its hip at `hip` and its cushion top at `cushion`, belt included. */
function seat(y: number, hip: number, cushion: number, style: InteriorStyle): Solid[] {
  const s = style.seats;
  const front = hip - SEAT.backFront;
  const p: Place = {
    y,
    w: SEAT.halfWidth,
    cushion,
    cushionX: [hip - 0.18, hip + 0.35],
    front,
    outer: y > 0 ? 1 : -1,
  };
  return [
    box(
      s.base,
      [hip - 0.2, hip + 0.2],
      [y - 0.18, y + 0.18],
      [FLOOR_TOP, cushion - 0.1],
      [FACE.z0],
    ),
    ...place(p, style),
    // the sash hangs on the side of the nearer door
    ...belt(p, y > 0 ? 1 : -1, style),
  ];
}

/** Three places on the crew bench, metres either side of the cab's centre line. */
const BENCH_PLACES = [-0.7, 0, 0.7] as const;

/** The crew bench against the rear wall at `wall`, `inner` metres either side of the centre line. */
function bench(wall: number, inner: number, style: InteriorStyle): Solid[] {
  const s = style.seats;
  const cushion = FLOOR_TOP + 0.46;
  const half = inner - 0.02;
  const front = wall + 0.005 + SEAT.backDepth * LEAN_LENGTH + SEAT.recline;
  const parts: Solid[] = [
    box(
      s.base,
      [wall, wall + SEAT.benchDepth - 0.05],
      [-half, half],
      [FLOOR_TOP, cushion - 0.1],
      [FACE.z0, FACE.x0],
    ),
  ];
  for (const y of BENCH_PLACES) {
    parts.push(
      ...place(
        {
          y,
          w: SEAT.benchHalfWidth,
          cushion,
          cushionX: [wall + 0.02, wall + SEAT.benchDepth],
          front,
          outer: y > 0 ? 1 : y < 0 ? -1 : 0,
        },
        style,
      ),
    );
  }
  return parts;
}

/** The driver's and passenger's seats, and the crew bench against the rear wall's face at `wall` where the cab has room for it. */
export function seats(a: Anchors, wall: number, style: InteriorStyle): Solid[] {
  const [ex, ey, ez] = a.eye;
  const hip = ex - SEAT.hip;
  const cushion = ez - SEAT.cushionBelowEye;
  const parts = [...seat(-ey, hip, cushion, style), ...seat(ey, hip, cushion, style)];
  if (seatBackRear(hip) - wall >= SEAT.benchRoom) parts.push(...bench(wall, a.inner, style));
  return parts;
}
