import {
  type BufferAttribute,
  type BufferGeometry,
  Color,
  DynamicDrawUsage,
  Group,
  Mesh,
  PerspectiveCamera,
  Quaternion,
  Vector3,
} from 'three';
import { clamp, normalView, uniform, vertexColor } from 'three/tsl';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import type { SignId } from '../contracts/einweiser';
import type { EinweiserVisual, Rect } from '../contracts/render';
import { LOOP_RECOGNITION } from '../einweiser/signs';
import {
  type ArmPose,
  type BodyPose,
  FOREARM,
  type Segment,
  SIGN_POSES,
  UPPER_ARM,
} from '../einweiser/sign-poses';
import {
  foreSleeveGeometry,
  handFrame,
  handGeometry,
  type HandShape,
  handTarget,
  upperSleeveGeometry,
  WRIST_TO_PALM,
} from './einweiser-hands';
import { NIGHT_AMBIENT, NIGHT_TINT } from './light-rig';
import type { Look } from './look';
import { VIEWMODEL_LAYER } from './seams';

/*
 * The Einweiser's own arms in his first-person view (`docs/einweiser-spike.md` §3.3): a view model
 * drawn by a camera of its own after his view, over a cleared depth, so they never clip into the
 * scene and keep their framing whatever his field of view. The poses are first-person versions of
 * `SIGN_POSES`: the source poses point sideways or straight up, out of any usable frame. Achtung stays
 * straight up: its shoulder stands out in front (`RAISED_SHOULDER`) so the vertical arm fits the frame.
 */

/** Vertical field of view (degrees) of the view-model camera; estimate. */
const VIEWMODEL_FOV = 60;
/** The least horizontal half-angle (degrees): a narrower pane widens the vertical FOV instead. */
const VIEWMODEL_MIN_HALF_WIDTH = 30;
/** How far (NDC) the view offset lifts the picture, so the hands sit above the HUD band. */
const VIEWMODEL_LIFT = 0.35;
const VIEWMODEL_NEAR = 0.02;
const VIEWMODEL_FAR = 3;

/** One loop of a looping sign (s): the driver reads it after half of one (`LOOP_RECOGNITION`). */
export const SIGN_CYCLE = 2 * LOOP_RECOGNITION;
/** How long a press or release blends from the arms as drawn into the new sign (s; spike §1); estimate. */
export const SIGN_BLEND = 0.15;

/**
 * The view rig's shoulders from the eye (m; x ahead, y to that side, z up), estimates: a view-model
 * cheat ahead of the true shoulder, so the forearms and hands reach the frame from below its edges.
 */
const VIEW_SHOULDER = { ahead: 0.1, side: 0.2, up: -0.18 } as const;

/**
 * The shoulder of a straight-up arm (Achtung): far enough ahead that its elbow and hand rise inside the
 * frame, and low enough that its base lies behind the HUD band, so the arm rises out of the band's edge;
 * the same kind of cheat as `VIEW_SHOULDER`, estimates.
 */
const RAISED_SHOULDER = { ahead: 0.7, side: 0.3, up: -0.9 } as const;

/** The sleeve and glove at night: the night ambient, lifted a little by the yard's lamps; estimate. */
const NIGHT_LIFT = 3;

const DEG = Math.PI / 180;
const seg = (out: number, up: number): Segment => ({ out: out * DEG, up: up * DEG });
const arm = (upper: Segment, fore: Segment): ArmPose => ({ upper, fore });

/** An arm that gives no sign: lowered, its hand at the frame's lower edge. */
const LOWERED = arm(seg(0, -65), seg(-15, 40));

/** Both hands on an imagined wheel before him, turned by `turn` degrees toward his left. */
const wheel = (turn: number): BodyPose => ({
  left: arm(seg(5, -25), seg(-15, 30 - turn)),
  right: arm(seg(5, -25), seg(-15, 30 + turn)),
});

/**
 * The signing arms' first-person keys, one per `SIGN_POSES` key, for the arms that give the sign: one
 * pose for each signing arm, or a pose per arm.
 */
const FIRST_PERSON: Readonly<Record<SignId, readonly (ArmPose | BodyPose)[]>> = {
  // straight up, never raised forward at an angle
  achtung: [arm(seg(0, 90), seg(0, 90))],
  // hands out to the sides at about ±25° azimuth, not straight sideways
  halt: [arm(seg(5, -15), seg(15, 15))],
  haltGefahr: [arm(seg(5, -15), seg(15, 15)), arm(seg(5, -15), seg(-10, 0))],
  // raised steeply, the hand above the elbow, swinging side to side: never an arm held out forward
  abfahren: [arm(seg(10, -10), seg(15, 60)), arm(seg(-15, -10), seg(-25, 60))],
  herkommen: [arm(seg(10, -35), seg(0, 10)), arm(seg(10, -35), seg(0, 60))],
  entfernen: [arm(seg(10, -35), seg(0, 60)), arm(seg(10, -35), seg(0, 10))],
  links: [arm(seg(0, -25), seg(20, 15)), arm(seg(0, -25), seg(-15, 15))],
  rechts: [arm(seg(0, -25), seg(20, 15)), arm(seg(0, -25), seg(-15, 15))],
  abstand: [arm(seg(5, -25), seg(10, 5)), arm(seg(5, -25), seg(-20, 5))],
  lenkenLinks: [wheel(0), wheel(12)],
  lenkenLinksVoll: [wheel(0), wheel(28)],
  lenkenGerade: [wheel(0)],
  lenkenRechts: [wheel(0), wheel(-12)],
  lenkenRechtsVoll: [wheel(0), wheel(-28)],
};

const ARMS_DOWN_KEYS: readonly BodyPose[] = [{ left: LOWERED, right: LOWERED }];

/** The first-person keys of `sign` (null: arms down): the signing arms as `FIRST_PERSON`, the others lowered. */
export function firstPersonKeys(sign: SignId | null): readonly BodyPose[] {
  if (sign === null) return ARMS_DOWN_KEYS;
  const { arms } = SIGN_POSES[sign];
  return FIRST_PERSON[sign].map((pose) => {
    const of = (side: 'left' | 'right'): ArmPose => ('left' in pose ? pose[side] : pose);
    return {
      left: arms.includes('left') ? of('left') : LOWERED,
      right: arms.includes('right') ? of('right') : LOWERED,
    };
  });
}

/** Where between which keys `phase` s into `sign` falls: a loop cycles once per `SIGN_CYCLE`, `once` plays its keys in half of one. */
function keyAt(sign: SignId | null, phase: number): { from: number; to: number; t: number } {
  const count = firstPersonKeys(sign).length;
  if (sign === null || count === 1) return { from: 0, to: 0, t: 0 };
  const motion = SIGN_POSES[sign].motion;
  if (motion === 'once') {
    const u = Math.min(Math.max(phase, 0) / LOOP_RECOGNITION, 1) * (count - 1);
    const from = Math.min(Math.floor(u), count - 2);
    return { from, to: from + 1, t: u - from };
  }
  const cycles = Math.max(phase, 0) / SIGN_CYCLE;
  const u = (cycles - Math.floor(cycles)) * count;
  const from = Math.floor(u) % count;
  return { from, to: (from + 1) % count, t: u - Math.floor(u) };
}

/** A segment's unit direction in the view: x right, y up, z toward the eye (Three's camera frame). */
function direction(s: Segment, side: 1 | -1, out: Vector3): Vector3 {
  const ahead = Math.cos(s.up) * Math.cos(s.out);
  const across = side * Math.cos(s.up) * Math.sin(s.out);
  return out.set(across, Math.sin(s.up), -ahead);
}

const smooth = (t: number): number => t * t * (3 - 2 * t);

/** Slerps the unit vectors `a` toward `b` by `t` into `a`. */
function slerp(a: Vector3, b: Vector3, t: number): Vector3 {
  const angle = a.angleTo(b);
  if (angle < 1e-6) return a;
  const s = Math.sin(angle);
  const wa = Math.sin((1 - t) * angle) / s;
  const wb = Math.sin(t * angle) / s;
  return a.multiplyScalar(wa).addScaledVector(b, wb);
}

/** The view-space joints of one arm (camera at the origin looking down −z). */
export type ArmPoints = {
  readonly shoulder: Vector3;
  readonly elbow: Vector3;
  readonly upper: Vector3;
  readonly fore: Vector3;
  /** The middle of the palm, `FOREARM` from the elbow. */
  readonly hand: Vector3;
};

/**
 * The joints of `side`'s arm at `phase` s into `sign` (null: arms down), slerped between its keys;
 * with `blendFrom`, the arm as drawn when the sign cut in, blended from it over `SIGN_BLEND`.
 */
export function armPoints(
  sign: SignId | null,
  phase: number,
  side: 'left' | 'right',
  blendFrom?: Pick<ArmPoints, 'shoulder' | 'upper' | 'fore'>,
): ArmPoints {
  const keys = firstPersonKeys(sign);
  const { from, to, t } = keyAt(sign, phase);
  const s = side === 'right' ? 1 : -1;
  const a = keys[from]?.[side];
  const b = keys[to]?.[side];
  if (a === undefined || b === undefined)
    throw new Error(`no key ${String(from)} of ${String(sign)}`);
  const k = smooth(t);
  const upper = slerp(
    direction(a.upper, s, new Vector3()),
    direction(b.upper, s, new Vector3()),
    k,
  );
  const fore = slerp(direction(a.fore, s, new Vector3()), direction(b.fore, s, new Vector3()), k);
  const rig =
    sign === 'achtung' && SIGN_POSES.achtung.arms.includes(side) ? RAISED_SHOULDER : VIEW_SHOULDER;
  const shoulder = new Vector3(s * rig.side, rig.up, -rig.ahead);
  if (blendFrom !== undefined && phase < SIGN_BLEND) {
    const j = smooth(Math.max(phase, 0) / SIGN_BLEND);
    upper.copy(slerp(blendFrom.upper.clone(), upper, j));
    fore.copy(slerp(blendFrom.fore.clone(), fore, j));
    shoulder.lerpVectors(blendFrom.shoulder, shoulder, j);
  }
  const elbow = shoulder.clone().addScaledVector(upper, UPPER_ARM);
  const hand = elbow.clone().addScaledVector(fore, FOREARM);
  return { shoulder, elbow, upper, fore, hand };
}

/** Fits the view-model camera to `pane`: `VIEWMODEL_FOV` tall, widened where the pane is narrow, lifted by `VIEWMODEL_LIFT`. */
export function placeViewModelCamera(
  camera: PerspectiveCamera,
  pane: Pick<Rect, 'width' | 'height'>,
): void {
  const aspect = pane.width / pane.height;
  const halfHeight = Math.max(
    Math.tan((VIEWMODEL_FOV * DEG) / 2),
    Math.tan(VIEWMODEL_MIN_HALF_WIDTH * DEG) / aspect,
  );
  camera.fov = (2 * Math.atan(halfHeight)) / DEG;
  // the window slides down the full view by half the lift's share of its height: the picture moves up
  // (`setViewOffset` also sets the aspect)
  const { width, height } = pane;
  camera.setViewOffset(width, height, 0, (VIEWMODEL_LIFT / 2) * height, width, height);
  camera.updateMatrixWorld();
}

export function createViewModelCamera(): PerspectiveCamera {
  const camera = new PerspectiveCamera(VIEWMODEL_FOV, 1, VIEWMODEL_NEAR, VIEWMODEL_FAR);
  // `enableLayers` only adds, and every camera sees the default layer: the scene would draw again
  camera.layers.set(VIEWMODEL_LAYER);
  return camera;
}

export type EinweiserArms = {
  /** Both arms, in the view-model camera's frame; hidden without a visual. */
  readonly object: Group;
  readonly camera: PerspectiveCamera;
  /** Poses the arms for `visual`; hidden without one: a driver run or a replay. */
  update(visual: EinweiserVisual | undefined): void;
  setLook(look: Look): void;
  dispose(): void;
};

const ALONG = new Vector3(0, 1, 0);
const PALM = new Vector3();
const HAND = new Quaternion();

/** Where `side`'s hand starts, the wrist, for arm joints `p`: `WRIST_TO_PALM` short of the palm. */
export function wristOf(p: Pick<ArmPoints, 'hand' | 'fore'>): Vector3 {
  return p.hand.clone().addScaledVector(p.fore, -WRIST_TO_PALM);
}

/** The hand's shape and rotation for `side`'s forearm `fore` in `sign` (`handTarget`, `handFrame`). */
export function handPose(
  sign: SignId | null,
  side: 'left' | 'right',
  fore: Vector3,
  out: Quaternion,
): HandShape {
  const shape = handTarget(sign, side, PALM);
  handFrame(PALM, fore, out);
  return shape;
}

/** Linear interpolation of `from` toward `to` by `t` into `out`, element by element. */
function mix(out: Float32Array, from: Float32Array, to: Float32Array, t: number): void {
  for (let k = 0; k < out.length; k++) {
    const a = from[k] ?? 0;
    out[k] = a + ((to[k] ?? 0) - a) * t;
  }
}

type Arrays = readonly [position: Float32Array, normal: Float32Array];

const arraysOf = (g: BufferGeometry): Arrays => [
  g.getAttribute('position').array as Float32Array,
  g.getAttribute('normal').array as Float32Array,
];

/**
 * One hand: a mesh whose geometry holds every shape's vertices, so a press blends from the shape and
 * turn as drawn into the sign's over `SIGN_BLEND`, as the arms do.
 */
function createHand(side: 'left' | 'right', part: (geometry: BufferGeometry) => Mesh) {
  const shapes: Readonly<Record<HandShape, BufferGeometry>> = {
    open: handGeometry('open', side),
    relaxed: handGeometry('relaxed', side),
    grip: handGeometry('grip', side),
  };
  const geometry = shapes.open.clone();
  const attributes = [geometry.getAttribute('position'), geometry.getAttribute('normal')];
  for (const a of attributes) (a as BufferAttribute).setUsage(DynamicDrawUsage);
  const drawnArrays = arraysOf(geometry);
  const mesh = part(geometry);
  let drawn: HandShape | null = 'open';
  let cut: { arrays: Arrays; quaternion: Quaternion } | null = null;
  const changed = (): void => {
    for (const a of attributes) a.needsUpdate = true;
  };
  return {
    mesh,
    /** Keeps the hand as drawn to blend a new sign from. */
    cut() {
      cut = {
        arrays: [drawnArrays[0].slice(), drawnArrays[1].slice()],
        quaternion: mesh.quaternion.clone(),
      };
    },
    clearCut() {
      cut = null;
    },
    /** Draws `shape` turned by `quaternion`, blended from the cut by `blend` (null: no blend). */
    pose(shape: HandShape, quaternion: Quaternion, blend: number | null) {
      const goal = arraysOf(shapes[shape]);
      if (cut !== null && blend !== null) {
        mix(drawnArrays[0], cut.arrays[0], goal[0], blend);
        mix(drawnArrays[1], cut.arrays[1], goal[1], blend);
        changed();
        mesh.quaternion.slerpQuaternions(cut.quaternion, quaternion, blend);
        drawn = null;
        return;
      }
      if (drawn !== shape) {
        drawnArrays[0].set(goal[0]);
        drawnArrays[1].set(goal[1]);
        changed();
        drawn = shape;
      }
      mesh.quaternion.copy(quaternion);
    },
    dispose() {
      geometry.dispose();
      for (const g of Object.values(shapes)) g.dispose();
    },
  };
}

/** Places `mesh`, built along +y about its centre, from `from` along `dir` by `length`. */
function lay(mesh: Mesh, from: Vector3, dir: Vector3, length: number): void {
  mesh.position.copy(from).addScaledVector(dir, length / 2);
  mesh.quaternion.setFromUnitVectors(ALONG, dir);
}

export function createEinweiserArms(): EinweiserArms {
  const look = uniform(new Color(1, 1, 1));
  const shade = clamp(normalView.y.mul(0.2).add(normalView.z.mul(0.2)).add(0.7), 0, 1);
  const material = new MeshBasicNodeMaterial({ fog: false, toneMapped: false });
  material.colorNode = vertexColor().mul(shade).mul(look);

  const upperGeometry = upperSleeveGeometry(UPPER_ARM);
  const foreGeometry = foreSleeveGeometry(FOREARM - WRIST_TO_PALM);
  const part = (geometry: BufferGeometry): Mesh => {
    const mesh = new Mesh(geometry, material);
    mesh.layers.set(VIEWMODEL_LAYER);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    // posed every frame next to the eye: culling would only cost the bounds
    mesh.frustumCulled = false;
    return mesh;
  };
  const group = new Group();
  group.visible = false;
  const sides = (['left', 'right'] as const).map((side) => {
    const upper = part(upperGeometry);
    const fore = part(foreGeometry);
    const hand = createHand(side, part);
    group.add(upper, fore, hand.mesh);
    return { side, upper, fore, hand };
  });
  group.layers.set(VIEWMODEL_LAYER);
  const camera = createViewModelCamera();
  let shown: Pick<EinweiserVisual, 'sign' | 'phase'> | null = null;
  const drawn = new Map<'left' | 'right', ArmPoints>();
  const cutFrom = new Map<'left' | 'right', ArmPoints>();

  return {
    object: group,
    camera,
    update(visual) {
      group.visible = visual !== undefined;
      if (visual === undefined) {
        shown = null;
        return;
      }
      if (shown === null) {
        cutFrom.clear();
        for (const { hand } of sides) hand.clearCut();
      } else if (visual.sign !== shown.sign || visual.phase < shown.phase) {
        for (const [side, p] of drawn) cutFrom.set(side, p);
        for (const { hand } of sides) hand.cut();
      }
      const blend =
        visual.phase < SIGN_BLEND ? smooth(Math.max(visual.phase, 0) / SIGN_BLEND) : null;
      shown = { sign: visual.sign, phase: visual.phase };
      for (const { side, upper, fore, hand } of sides) {
        const p = armPoints(visual.sign, visual.phase, side, cutFrom.get(side));
        drawn.set(side, p);
        lay(upper, p.shoulder, p.upper, UPPER_ARM);
        lay(fore, p.elbow, p.fore, FOREARM - WRIST_TO_PALM);
        hand.mesh.position.copy(wristOf(p));
        hand.pose(handPose(visual.sign, side, p.fore, HAND), HAND, blend);
      }
    },
    setLook({ mode }) {
      const lift = mode === 'night' ? NIGHT_AMBIENT * NIGHT_LIFT : 1;
      const [r, g, b] = mode === 'night' ? NIGHT_TINT : [1, 1, 1];
      look.value.setRGB(r * lift, g * lift, b * lift);
    },
    dispose() {
      for (const g of [upperGeometry, foreGeometry]) g.dispose();
      for (const { hand } of sides) hand.dispose();
      material.dispose();
    },
  };
}
