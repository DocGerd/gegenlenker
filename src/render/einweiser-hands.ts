import {
  type BufferGeometry,
  CapsuleGeometry,
  Color,
  Float32BufferAttribute,
  LatheGeometry,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector2,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SignId } from '../contracts/einweiser';
import { SIGN_POSES } from '../einweiser/sign-poses';

/*
 * The Einweiser's first-person sleeves and gloved hands. The glove is a knit work glove with a
 * nitrile-coated palm: its back and cuff are hi-vis orange, its palm side dark, so every view shows
 * which side faces the eye. A hand's frame: origin at the wrist, +y along the fingers, +z out of its
 * back, −z out of its palm; the right thumb on −x, the left on +x. Measures are estimates.
 */

const DEG = Math.PI / 180;

/** Wrist to the middle of the palm (m): `FOREARM` ends at the palm, the sleeve and the hand meet here. */
export const WRIST_TO_PALM = 0.05;
/** Wrist to the knuckles (m): the palm, which shows which side of the hand faces the eye. */
export const PALM_LENGTH = 0.095;
/** The most the wrist bends off the forearm to turn the palm where the sign wants it (wrist flexion and extension reach about 70°). */
const MAX_WRIST_BEND = 70 * DEG;
/** How much a forearm that points along the palm's facing lifts the fingers instead (a raised "stop" hand). */
const FINGERS_UP = 0.35;

/** Hi-vis sleeve (EN ISO 20471 fluorescent yellow), its retro-reflective band, and the glove (sRGB). */
export const SLEEVE = 0xd2e000;
const BAND = 0xb4b7b9;
export const GLOVE_BACK = 0xf0701e;
export const GLOVE_PALM = 0x34363a;

export type HandShape = 'open' | 'relaxed' | 'grip';

/** The steering signs grip an imagined wheel; every other sign shows a flat hand. */
const SIGN_SHAPE: Readonly<Record<SignId, HandShape>> = {
  achtung: 'open',
  halt: 'open',
  haltGefahr: 'open',
  abfahren: 'open',
  herkommen: 'open',
  entfernen: 'open',
  links: 'open',
  rechts: 'open',
  abstand: 'open',
  lenkenLinks: 'grip',
  lenkenLinksVoll: 'grip',
  lenkenGerade: 'grip',
  lenkenRechts: 'grip',
  lenkenRechtsVoll: 'grip',
};

/**
 * Sets `palm` to where `side`'s palm faces in the view (x right, y up, z toward the eye) for `sign`
 * and returns the hand's shape. `SIGN_POSES` palms: forward and outward face the driver ahead, so he
 * sees the back of his hand; inward faces himself, so he sees the palm; facing turns the palms toward
 * each other. Where the source names none (Links/Rechts fahren) the palm faces down; a lowered arm's
 * hand hangs relaxed, its palm toward the body.
 */
export function handTarget(sign: SignId | null, side: 'left' | 'right', palm: Vector3): HandShape {
  const s = side === 'right' ? 1 : -1;
  if (sign === null || !SIGN_POSES[sign].arms.includes(side)) {
    palm.set(-s, 0, 0);
    return 'relaxed';
  }
  switch (SIGN_POSES[sign].palm) {
    case 'forward':
    case 'outward':
      palm.set(0, 0, -1);
      break;
    case 'inward':
      palm.set(0, 0, 1);
      break;
    case 'facing':
      palm.set(-s, 0, 0);
      break;
    case null:
      palm.set(0, -1, 0);
      break;
  }
  return SIGN_SHAPE[sign];
}

const UP = new Vector3(0, 1, 0);
const F = new Vector3();
const D = new Vector3();
const X = new Vector3();
const T = new Vector3();
const BASIS = new Matrix4();

/** `v` without its component along the unit `n`, into `out`. */
const reject = (v: Vector3, n: Vector3, out: Vector3): Vector3 =>
  out.copy(v).addScaledVector(n, -v.dot(n));

/**
 * The hand's rotation for a forearm along `fore` and a palm that should face `palm` (unit vectors):
 * the fingers carry on along the forearm as far as the palm allows, the wrist bending at most
 * `MAX_WRIST_BEND`; past that the palm turns less.
 */
export function handFrame(palm: Vector3, fore: Vector3, out: Quaternion): Quaternion {
  const along = fore.dot(palm);
  reject(fore, palm, F).addScaledVector(reject(UP, palm, T), FINGERS_UP * along * along);
  if (F.lengthSq() < 1e-10) reject(Math.abs(palm.x) < 0.9 ? X.set(1, 0, 0) : UP, palm, F);
  F.normalize();
  if (F.angleTo(fore) > MAX_WRIST_BEND) {
    reject(F, fore, T).normalize();
    F.copy(fore)
      .multiplyScalar(Math.cos(MAX_WRIST_BEND))
      .addScaledVector(T, Math.sin(MAX_WRIST_BEND));
  }
  reject(D.copy(palm).negate(), F, D).normalize();
  X.crossVectors(F, D);
  return out.setFromRotationMatrix(BASIS.makeBasis(X, F, D));
}

const back = new Color(GLOVE_BACK);
const coated = new Color(GLOVE_PALM);
const C = new Color();

/** Colours `geometry` (in its own frame) back on +z and coated on −z, blending over the sides like a dipped glove. */
function dipped(geometry: BufferGeometry): BufferGeometry {
  geometry.deleteAttribute('uv');
  const normal = geometry.getAttribute('normal');
  const colors = new Float32Array(normal.count * 3);
  for (let i = 0; i < normal.count; i++) {
    const w = Math.min(Math.max((-normal.getZ(i) - 0.1) / 0.3, 0), 1);
    C.copy(back)
      .lerp(coated, w)
      .toArray(colors, i * 3);
  }
  return geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
}

const rotX = (a: number): Matrix4 => new Matrix4().makeRotationX(a);
const move = (x: number, y: number, z: number): Matrix4 => new Matrix4().makeTranslation(x, y, z);

/** Capsules end to end from `start`, each bent `flex` (degrees) toward its palm side at its base. */
function digit(
  start: Matrix4,
  lengths: readonly number[],
  radii: readonly number[],
  flex: readonly number[],
): BufferGeometry[] {
  const m = start.clone();
  return lengths.map((length, i) => {
    m.multiply(rotX(-(flex[i] ?? 0) * DEG));
    const radius = radii[i] ?? 0.01;
    const g = dipped(new CapsuleGeometry(radius, length, 3, 8).translate(0, length / 2, 0));
    g.applyMatrix4(m);
    m.multiply(move(0, length, 0));
    return g;
  });
}

type Finger = {
  readonly base: readonly [number, number];
  /** Splay toward the thumb (degrees). */
  readonly splay: number;
  readonly radius: number;
  readonly lengths: readonly [number, number, number];
};

/** Index to little finger of the right hand: knuckle (x, y), splay, radius and phalanges (m). */
const FINGERS: readonly Finger[] = [
  { base: [-0.0315, 0.092], splay: 3, radius: 0.0112, lengths: [0.036, 0.022, 0.018] },
  { base: [-0.0105, 0.096], splay: 0, radius: 0.0118, lengths: [0.04, 0.025, 0.019] },
  { base: [0.0105, 0.093], splay: -2.5, radius: 0.0112, lengths: [0.037, 0.024, 0.018] },
  { base: [0.0305, 0.086], splay: -6, radius: 0.0102, lengths: [0.029, 0.018, 0.016] },
];
const TAPER = [1, 0.93, 0.86] as const;

/** Joint flexion (degrees) per shape: the fingers' three joints; the thumb's swing across the palm and its two joints. */
const POSE: Readonly<
  Record<HandShape, { fingers: readonly number[]; opposition: number; thumb: readonly number[] }>
> = {
  open: { fingers: [6, 8, 5], opposition: 18, thumb: [0, 8, 10] },
  relaxed: { fingers: [28, 38, 22], opposition: 35, thumb: [0, 15, 20] },
  grip: { fingers: [62, 78, 48], opposition: 55, thumb: [0, 25, 35] },
};

const PALM = { length: PALM_LENGTH, wide: 0.09, wristWide: 0.072, thick: 0.032 } as const;

function palmGeometry(): BufferGeometry {
  const box = new RoundedBoxGeometry(PALM.wide, PALM.length, PALM.thick, 3, 0.013);
  box.deleteAttribute('uv');
  // indexed and in one group, as the other parts, so they merge
  const g = mergeVertices(box).translate(0, PALM.length / 2, 0);
  g.clearGroups();
  box.dispose();
  const position = g.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const t = Math.min(Math.max(position.getY(i) / PALM.length, 0), 1);
    position.setX(
      i,
      position.getX(i) * (PALM.wristWide / PALM.wide + (1 - PALM.wristWide / PALM.wide) * t),
    );
  }
  return dipped(g);
}

/** Mirrors `geometry` across x, keeping its faces outward: the left hand from the right. */
function mirrored(geometry: BufferGeometry): BufferGeometry {
  const g = geometry.clone().scale(-1, 1, 1);
  const index = g.getIndex();
  if (index !== null) {
    for (let i = 0; i < index.count; i += 3) {
      const b = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, b);
    }
  }
  return g;
}

/** One gloved hand of `shape` in the hand frame; every shape has the same vertices in the same order. */
export function handGeometry(shape: HandShape, side: 'left' | 'right'): BufferGeometry {
  const pose = POSE[shape];
  const wrist = dipped(new SphereGeometry(1, 10, 8).scale(0.036, 0.026, 0.022));
  const fingers = FINGERS.flatMap((f) =>
    digit(
      move(f.base[0], f.base[1], 0).multiply(new Matrix4().makeRotationZ(f.splay * DEG)),
      f.lengths,
      TAPER.map((t) => f.radius * t),
      pose.fingers,
    ),
  );
  // the thumb leaves the heel of the palm toward its own side, swung in front of the palm, its pad turned toward the fingers
  const thumbBase = move(-0.027, 0.022, -0.006)
    .multiply(new Matrix4().makeRotationZ(50 * DEG))
    .multiply(rotX(-pose.opposition * DEG))
    .multiply(new Matrix4().makeRotationY(-55 * DEG));
  const thumb = digit(thumbBase, [0.034, 0.027, 0.022], [0.0145, 0.0128, 0.012], pose.thumb);
  const right = mergeGeometries([wrist, palmGeometry(), ...fingers, ...thumb]);
  for (const g of [wrist, ...fingers, ...thumb]) g.dispose();
  return side === 'right' ? right : mirrored(right);
}

/** A ring of a sleeve's profile: radius and height (m), and its colour. */
type Ring = { readonly r: number; readonly y: number; readonly color: number };

/** Turns `rings` (bottom to top) about y, coloured per ring. */
function lathe(rings: readonly Ring[], segments = 12): BufferGeometry {
  const g = new LatheGeometry(
    rings.map(({ r, y }) => new Vector2(r, y)),
    segments,
  );
  g.deleteAttribute('uv');
  const colors = new Float32Array(g.getAttribute('position').count * 3);
  for (let i = 0; i <= segments; i++) {
    rings.forEach(({ color }, j) => {
      C.set(color).toArray(colors, (i * rings.length + j) * 3);
    });
  }
  return g.setAttribute('color', new Float32BufferAttribute(colors, 3));
}

/** A quarter round of radius `r` closing a tube at `y`, toward `dir` (−1 down, 1 up), from the axis out (down) or in (up). */
function cap(r: number, y: number, dir: 1 | -1, color: number): Ring[] {
  const rings = [0, 30, 60].map((a) => ({
    r: r * Math.sin(a * DEG),
    y: y + dir * r * Math.cos(a * DEG),
    color,
  }));
  return dir === -1 ? rings : rings.reverse();
}

/** Where one colour gives way to the next along a sleeve: two rings a millimetre apart, so the edge stays sharp. */
function edge(r: number, y: number, below: number, above: number): Ring[] {
  return [
    { r, y: y - 0.0005, color: below },
    { r, y: y + 0.0005, color: above },
  ];
}

/** Radius at `y` of a sleeve tapering from `r0` at `y0` to `r1` at `y1`. */
const taper = (y: number, y0: number, r0: number, y1: number, r1: number): number =>
  r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);

/**
 * The upper sleeve, `length` long about its centre on y (shoulder at −y), tapering toward the elbow,
 * with its retro-reflective band; its rounded ends make the shoulder and elbow joints.
 */
export function upperSleeveGeometry(length: number): BufferGeometry {
  const [y0, y1, r0, r1] = [-length / 2, length / 2, 0.058, 0.05];
  const [b0, b1] = [0.02, 0.07];
  const r = (y: number): number => taper(y, y0, r0, y1, r1);
  return lathe([
    ...cap(r0, y0, -1, SLEEVE),
    { r: r0, y: y0, color: SLEEVE },
    ...edge(r(b0), b0, SLEEVE, BAND),
    ...edge(r(b1), b1, BAND, SLEEVE),
    { r: r1, y: y1, color: SLEEVE },
    ...cap(r1, y1, 1, SLEEVE),
  ]);
}

/**
 * The forearm, `length` long from the elbow (−y) to the wrist: the sleeve tapers toward its hem, with
 * a band above it, and the glove's knit cuff shows between the hem and the wrist.
 */
export function foreSleeveGeometry(length: number): BufferGeometry {
  const [y0, y1, r0, r1] = [-length / 2, length / 2, 0.05, 0.042];
  const hem = y1 - 0.03;
  const [b0, b1] = [hem - 0.11, hem - 0.06];
  const r = (y: number): number => taper(y, y0, r0, hem, r1);
  return lathe([
    ...cap(r0, y0, -1, SLEEVE),
    { r: r0, y: y0, color: SLEEVE },
    ...edge(r(b0), b0, SLEEVE, BAND),
    ...edge(r(b1), b1, BAND, SLEEVE),
    { r: r1, y: hem, color: SLEEVE },
    { r: 0.034, y: hem + 0.001, color: GLOVE_BACK },
    { r: 0.032, y: y1, color: GLOVE_BACK },
    // a flat end inside the hand's wrist
    { r: 0.022, y: y1 + 0.008, color: GLOVE_BACK },
    { r: 0, y: y1 + 0.011, color: GLOVE_BACK },
  ]);
}
