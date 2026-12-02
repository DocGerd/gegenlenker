import {
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  LatheGeometry,
  Vector2,
  Vector3,
} from 'three';
import { REALISM_HUES as HUE } from './realism-hues';
import { tint } from './tint';

/*
 * The `wheelDetail` wheel: a tyre with rounded shoulders, a bead rib, sidewall bulge, tread grooves and
 * notched lugs; a dished rim with a flange, hand holes, a valve and ten wheel nuts on a hub boss; and a
 * brake drum on the inboard side. Every proportion is a render estimate, not a vehicle Param; lengths
 * are fractions of the tyre radius unless in metres.
 */
export const WHEEL_LOOK = {
  segments: 24,
  bead: 0.6, // rim flange radius, where the tyre meets the rim
  shoulder: 0.045, // m
  bulge: 0.01, // m past the tread's half width: the discs' sidewall relief
  beadRib: { at: 0.07, lift: 0.007, dip: 0.11, dipLift: 0.002 }, // protector rib: radius past the bead, m off the bead plane
  grooves: [-0.4, 0.4], // centres, of the tread's half width
  grooveWidth: 0.02, // m
  grooveDepth: 0.012, // m
  lugDepth: 0.026, // m: every other tread column sits this far down
  dish: 0.12, // rim disc inset from the bead plane
  dishRim: 0.54, // where the dish reaches the disc face
  flange: { out: 0.05, in: 0.01, lift: 0.014 }, // rim lip: radius past and inside the bead, m off the bead plane
  boss: { outer: 0.4, lift: 0.03 }, // hub boss: radius, height off the disc face
  cap: 0.18, // hub cap radius
  capHeight: 0.16, // from the disc face
  nuts: { count: 10, at: 0.335, radius: 0.045, height: 0.035 }, // 10 studs on a 335 mm circle of a 1.0 m tyre
  holes: { count: 5, at: 0.48, radius: 0.05, relief: 0.004 }, // relief in m off the disc face
  valve: { radius: 0.02, height: 0.07 },
  drum: 0.42,
  drumDepth: 0.2, // inboard of the bead plane
  treadMix: 0.2, // tread hue: this share of dark grey over the sidewall's black, short of the glass role between them
} as const;

/** Body y (outward +y) to Three space, with the axle along body y; the profile's `h` is body y. */
const AXLE = -Math.PI / 2;

/** `lug` is how far a notched tread column drops at the point: 1 on the running surface, 0 off it. */
type ProfilePoint = {
  readonly r: number;
  readonly h: number;
  readonly color: Color;
  readonly lug?: number;
};

const linear = (hue: number): Color => new Color().set(hue);
const mix = (a: number, b: number, t: number): Color => linear(a).lerp(linear(b), t);

/** A surface of revolution about the axle, coloured per profile point. Ordered so the normals face out. */
function lathe(points: readonly ProfilePoint[]): BufferGeometry {
  const geometry = new LatheGeometry(
    points.map((p) => new Vector2(p.r, p.h)),
    WHEEL_LOOK.segments,
  );
  geometry.deleteAttribute('uv');
  const n = geometry.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const c = points[i % points.length]?.color;
    if (c !== undefined) c.toArray(colors, i * 3);
  }
  return geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
}

/**
 * The tyre as a lathe of `points` whose odd columns drop at the notched points (the lugs). Quads that
 * touch a notched point are shaded flat, with vertices of their own, so the lugs and groove walls keep
 * their edges; the smooth sidewall quads share theirs. Triangles and ordering follow `LatheGeometry`.
 */
function tyreLathe(points: readonly ProfilePoint[], notch: Color): BufferGeometry {
  const segments = WHEEL_LOOK.segments;
  const at = (j: number): ProfilePoint => points[j] as ProfilePoint;
  const lug = (j: number): number => at(j).lug ?? 0;
  const smooth = points.map((_, j) => {
    const n = new Vector2();
    for (const k of [j - 1, j]) {
      const [a, b] = [points[k], points[k + 1]];
      if (a !== undefined && b !== undefined) n.add(new Vector2(b.h - a.h, a.r - b.r).normalize());
    }
    return n.normalize();
  });
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const shared = new Map<number, number>();
  type Corner = readonly [column: number, point: number];
  const emit = (corners: readonly Corner[], flat: boolean): void => {
    const placed = corners.map(([i, j]) => {
      const point = at(j);
      const dropped = i % 2 === 1 ? lug(j) : 0;
      const r = point.r - WHEEL_LOOK.lugDepth * dropped;
      const phi = (2 * Math.PI * i) / segments;
      return {
        key: (i % segments) * points.length + j,
        phi,
        j,
        p: new Vector3(r * Math.sin(phi), point.h, r * Math.cos(phi)),
        c: dropped > 0 ? point.color.clone().lerp(notch, dropped) : point.color,
      };
    });
    const [a, b, c] = placed as [(typeof placed)[0], (typeof placed)[0], (typeof placed)[0]];
    const face = new Vector3().subVectors(b.p, a.p).cross(new Vector3().subVectors(c.p, a.p));
    face.normalize();
    for (const { key, phi, j, p, c: hue } of placed) {
      const known = flat ? undefined : shared.get(key);
      if (known !== undefined) {
        index.push(known);
        continue;
      }
      const s = smooth[j] as Vector2;
      const n = flat ? face : new Vector3(s.x * Math.sin(phi), s.y, s.x * Math.cos(phi));
      if (!flat) shared.set(key, position.length / 3);
      index.push(position.length / 3);
      position.push(p.x, p.y, p.z);
      normal.push(n.x, n.y, n.z);
      color.push(hue.r, hue.g, hue.b);
    }
  };
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < points.length - 1; j++) {
      const flat = lug(j) > 0 || lug(j + 1) > 0;
      emit(
        [
          [i, j],
          [i + 1, j],
          [i, j + 1],
        ],
        flat,
      );
      emit(
        [
          [i + 1, j + 1],
          [i, j + 1],
          [i + 1, j],
        ],
        flat,
      );
    }
  }
  return new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute(position, 3))
    .setAttribute('normal', new Float32BufferAttribute(normal, 3))
    .setAttribute('color', new Float32BufferAttribute(color, 3))
    .setIndex(index);
}

/** Tyre profile from the inboard bead over the tread to the outboard bead. */
export function tyreProfile(radius: number, width: number): ProfilePoint[] {
  const L = WHEEL_LOOK;
  const w = width / 2;
  const bead = radius * L.bead;
  const top = radius - L.shoulder;
  const sidewall = linear(HUE.chevronBlack);
  const tread = mix(HUE.chevronBlack, HUE.darkGrey, L.treadMix);
  const rib = L.beadRib;
  const half: ProfilePoint[] = [
    { r: bead, h: -(w - L.bulge), color: sidewall },
    { r: bead + rib.at * radius, h: -(w - L.bulge) - rib.lift, color: sidewall },
    { r: bead + rib.dip * radius, h: -(w - L.bulge) - rib.dipLift, color: sidewall },
    { r: bead + 0.55 * (top - bead), h: -(w + L.bulge), color: sidewall },
  ];
  for (const [deg, lug] of [
    [0, 0],
    [45, 0.6],
    [90, 1],
  ] as const) {
    const a = (deg * Math.PI) / 180;
    half.push({
      r: top + L.shoulder * Math.sin(a),
      h: -(w - L.shoulder) - L.shoulder * Math.cos(a),
      color: mix(HUE.chevronBlack, HUE.darkGrey, (L.treadMix * deg) / 90),
      lug,
    });
  }
  const grooves: ProfilePoint[] = [];
  const reach = w - L.shoulder;
  for (const at of L.grooves) {
    const c = at * reach;
    grooves.push(
      { r: radius, h: c - L.grooveWidth / 2, color: tread, lug: 1 },
      { r: radius - L.grooveDepth, h: c, color: sidewall, lug: 0 },
      { r: radius, h: c + L.grooveWidth / 2, color: tread, lug: 1 },
    );
  }
  const mirrored = half.map((p) => ({ ...p, h: -p.h })).reverse();
  return [...half, ...grooves, ...mirrored];
}

export type WheelOptions = {
  readonly radius: number;
  readonly width: number;
  /** Which way body y the outboard face looks. */
  readonly outward: 1 | -1;
  /** Dark rim with silver nuts; otherwise a silver rim with dark nuts. */
  readonly truck: boolean;
  /** Dished rim, hub and nuts on the outboard face; a plain disc closes it otherwise (hidden twin faces). */
  readonly rimFace: boolean;
  /** Brake drum on the inboard face; a plain disc closes it otherwise. */
  readonly drum: boolean;
};

/** A hexagonal nut or valve stem standing on y = 0, without its bottom face. */
function stud(radius: number, height: number, color: Color): BufferGeometry {
  const sides = 6;
  const geometry = new CylinderGeometry(radius * 0.85, radius, height, sides).translate(
    0,
    height / 2,
    0,
  );
  const index = geometry.getIndex();
  if (index !== null) geometry.setIndex(Array.from(index.array.slice(0, -sides * 3)));
  return tint(geometry, color);
}

/** The nuts, hand holes and valve on a rim face `face` along the axle; each is a part of its own. */
function hubFittings(o: WheelOptions, face: number): BufferGeometry[] {
  const L = WHEEL_LOOK;
  const R = o.radius;
  const parts: BufferGeometry[] = [];
  const nutHue = linear(o.truck ? HUE.whiteAluminium : HUE.darkGrey);
  for (let k = 0; k < L.nuts.count; k++) {
    const a = (2 * Math.PI * k) / L.nuts.count;
    parts.push(
      stud(L.nuts.radius * R, L.nuts.height * R, nutHue)
        .rotateY(a)
        .translate(
          L.nuts.at * R * Math.cos(a),
          face + L.boss.lift * R,
          L.nuts.at * R * Math.sin(a),
        ),
    );
  }
  const hole = linear(HUE.chevronBlack);
  for (let k = 0; k < L.holes.count; k++) {
    const a = (2 * Math.PI * (k + 0.5)) / L.holes.count;
    const [x, z] = [L.holes.at * R * Math.cos(a), L.holes.at * R * Math.sin(a)];
    const y = face + L.holes.relief;
    parts.push(
      tint(new CircleGeometry(L.holes.radius * R, 8).rotateX(AXLE).translate(x, y, z), hole),
    );
    if (k === 0) {
      const valve = stud(L.valve.radius * R, L.valve.height * R, linear(HUE.whiteAluminium));
      parts.push(valve.translate(x, y, z));
    }
  }
  return parts;
}

/**
 * One wheel at the origin with its axle along body y, in Three space, vertex-coloured and without
 * UVs. Nothing reaches below the tread's lowest point or past the bulge on the outboard side but the
 * hub cap; only the drum goes inboard of the tyre.
 */
export function detailedWheel(o: WheelOptions): BufferGeometry[] {
  const L = WHEEL_LOOK;
  const R = o.radius;
  const w = o.width / 2;
  const bead = R * L.bead;
  const plane = w - L.bulge;
  const rimHue = o.truck ? HUE.darkGrey : HUE.whiteAluminium;
  const rim = linear(rimHue);
  const dark = linear(HUE.chevronBlack);
  const parts: BufferGeometry[] = [tyreLathe(tyreProfile(R, o.width), dark)];

  if (o.rimFace) {
    const face = plane - L.dish * R;
    const flange = L.flange;
    const boss = face + L.boss.lift * R;
    parts.push(
      lathe([
        { r: bead + flange.out * R, h: plane - 0.002, color: rim },
        { r: bead + flange.out * R, h: plane + flange.lift, color: rim },
        { r: bead - flange.in * R, h: plane + flange.lift, color: rim },
        { r: R * L.dishRim, h: face, color: rim },
        { r: R * L.boss.outer, h: face, color: rim },
        { r: R * (L.boss.outer - 0.02), h: boss, color: rim },
        { r: R * L.cap, h: boss, color: rim },
        // a second point at the cap's edge keeps a silver rim from fading into the cap
        { r: R * L.cap, h: boss, color: dark },
        { r: R * L.cap * 0.8, h: face + R * L.capHeight, color: dark },
        { r: 0, h: face + R * L.capHeight, color: dark },
      ]),
      ...hubFittings(o, face),
    );
  } else {
    parts.push(
      lathe([
        { r: bead, h: plane, color: rim },
        { r: 0, h: plane, color: rim },
      ]),
    );
  }

  if (o.drum) {
    const back = -(w + L.drumDepth * R);
    const drum = linear(HUE.darkGrey);
    parts.push(
      lathe([
        { r: 0, h: back, color: drum },
        { r: R * L.drum, h: back, color: drum },
        { r: R * L.drum, h: -plane, color: drum },
        { r: bead, h: -plane, color: rim },
      ]),
    );
  } else {
    parts.push(
      lathe([
        { r: 0, h: -plane, color: rim },
        { r: bead, h: -plane, color: rim },
      ]),
    );
  }

  for (const part of parts) {
    part.rotateX(AXLE);
    if (o.outward < 0) part.rotateX(Math.PI);
  }
  return parts;
}

/** How far inboard of the wheel centre the drum's back reaches. */
export const drumReach = (radius: number, width: number): number =>
  width / 2 + WHEEL_LOOK.drumDepth * radius;
