import { Color, Mesh, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { SIGN_IDS, type SignId } from '../contracts/einweiser';
import { SIGN_POSES } from '../einweiser/sign-poses';
import {
  armPoints,
  createEinweiserArms,
  handPose,
  placeViewModelCamera,
  SIGN_BLEND,
  SIGN_CYCLE,
  wristOf,
} from './einweiser-arms';
import { GLOVE_BACK, GLOVE_PALM, handGeometry, PALM_LENGTH } from './einweiser-hands';
import { bandTopNdc, computeViewports } from './viewports';

const SIDES = ['left', 'right'] as const;
/** Colours equal within float32 storage. */
const near = (a: Color, b: Color): boolean =>
  Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b)) < 1e-6;
/** Every key and the slerps between them, past the press blend. */
const PHASES = Array.from({ length: 8 }, (_, i) => SIGN_BLEND + (i / 8) * SIGN_CYCLE);

/** The hand's back, fingers and the eye's direction from the wrist, for `side` in `sign` at `phase`. */
function hand(sign: SignId | null, side: 'left' | 'right', phase: number) {
  const p = armPoints(sign, phase, side);
  const q = new Quaternion();
  const shape = handPose(sign, side, p.fore, q);
  const wrist = wristOf(p);
  return {
    shape,
    wrist,
    back: new Vector3(0, 0, 1).applyQuaternion(q),
    fingers: new Vector3(0, 1, 0).applyQuaternion(q),
    toEye: wrist.clone().negate().normalize(),
  };
}

describe('Einweiser hands', () => {
  it('show the eye the side of the hand each sign turns toward him', () => {
    const misses: string[] = [];
    for (const sign of SIGN_IDS) {
      const { palm, arms } = SIGN_POSES[sign];
      for (const side of arms) {
        const s = side === 'right' ? 1 : -1;
        for (const phase of PHASES) {
          const { back, toEye } = hand(sign, side, phase);
          const label = `${sign} ${side} t=${phase.toFixed(2)}`;
          const seen = back.dot(toEye);
          // forward and outward face the driver, so he sees the back; inward faces him, so the palm
          if ((palm === 'forward' || palm === 'outward') && seen < 0.3)
            misses.push(`${label}: back ${seen.toFixed(2)}`);
          if (palm === 'inward' && seen > -0.3) misses.push(`${label}: palm ${seen.toFixed(2)}`);
          // the palms turn toward the other hand
          if (palm === 'facing' && -back.x * -s < 0.5)
            misses.push(`${label}: facing ${(-back.x * -s).toFixed(2)}`);
        }
      }
    }
    expect(misses).toEqual([]);
  });

  it('turn the palm, not the forearm: the wrist bends at most 70°', () => {
    for (const sign of [null, ...SIGN_IDS]) {
      for (const side of SIDES) {
        for (const phase of PHASES) {
          const { fingers } = hand(sign, side, phase);
          const { fore } = armPoints(sign, phase, side);
          expect(fingers.angleTo(fore), `${String(sign)} ${side}`).toBeLessThanOrEqual(
            (70 * Math.PI) / 180 + 1e-9,
          );
        }
      }
    }
  });

  it('keep the whole palm of the signing hands in frame and above the HUD band, so its side reads', () => {
    const arms = createEinweiserArms();
    const band = bandTopNdc();
    const misses: string[] = [];
    const insets = { top: 0, right: 0, bottom: 0, left: 0 };
    // the arm test's sweep: landscape and portrait, tablet to desktop, in both Einweiser layouts
    for (let w = 600; w <= 2560; w += 160) {
      for (let h = 500; h <= 1440; h += 120) {
        for (const mode of ['drive', 'mirrors'] as const) {
          const { cockpit } = computeViewports(w, h, { mode, insets, role: 'einweiser' });
          if (cockpit === null) continue;
          placeViewModelCamera(arms.camera, cockpit);
          for (const sign of SIGN_IDS) {
            for (const side of SIGN_POSES[sign].arms) {
              for (const phase of PHASES) {
                const { wrist, fingers } = hand(sign, side, phase);
                const knuckles = wrist.addScaledVector(fingers, PALM_LENGTH).project(arms.camera);
                if (Math.abs(knuckles.x) > 1 || knuckles.y > 1 || knuckles.y < band)
                  misses.push(
                    `${String(w)}x${String(h)} ${mode} ${sign} ${side} (${knuckles.x.toFixed(2)}, ${knuckles.y.toFixed(2)})`,
                  );
              }
            }
          }
        }
      }
    }
    expect(misses).toEqual([]);
  });

  it('grip the imagined wheel in the steering signs and hang relaxed on an arm that gives no sign', () => {
    expect(hand('lenkenGerade', 'left', SIGN_BLEND).shape).toBe('grip');
    expect(hand('halt', 'right', SIGN_BLEND).shape).toBe('open');
    expect(hand('achtung', 'left', SIGN_BLEND).shape).toBe('relaxed');
    expect(hand(null, 'right', 0).shape).toBe('relaxed');
  });

  it('colour the back knit and the palm coated, with the thumb on its own side of each hand', () => {
    const backColour = new Color(GLOVE_BACK);
    const palmColour = new Color(GLOVE_PALM);
    const counts = new Set<number>();
    for (const shape of ['open', 'relaxed', 'grip'] as const) {
      for (const side of SIDES) {
        const g = handGeometry(shape, side);
        const position = g.getAttribute('position');
        const normal = g.getAttribute('normal');
        const color = g.getAttribute('color');
        counts.add(position.count);
        const c = new Color();
        for (let i = 0; i < normal.count; i++) {
          // the palm and the knuckles, clear of the thumb, which turns its pad toward the fingers
          const awayFromThumb = (side === 'right' ? 1 : -1) * position.getX(i);
          if (shape !== 'open' || position.getY(i) > 0.09 || awayFromThumb < 0) continue;
          c.fromBufferAttribute(color, i);
          const z = normal.getZ(i);
          if (z > 0.8) expect(near(c, backColour), `back ${String(i)}`).toBe(true);
          if (z < -0.8) expect(near(c, palmColour), `palm ${String(i)}`).toBe(true);
        }
        g.computeBoundingBox();
        const box = g.boundingBox;
        if (box === null) throw new Error('no bounds');
        // seen from its back with the fingers up, a right thumb points left
        const thumbSide = side === 'right' ? -box.min.x - box.max.x : box.max.x + box.min.x;
        expect(thumbSide, `${shape} ${side}`).toBeGreaterThan(0.01);
        g.dispose();
      }
    }
    // every shape has the same vertices, so a press blends between them
    expect(counts.size).toBe(1);
  });

  it('turn a hand from palm to back over the press blend without a jump', () => {
    const arms = createEinweiserArms();
    const show = (sign: SignId, phase: number): void => {
      arms.update({ pose: { x: 0, y: 0, heading: 0 }, pitch: 0, sign, phase });
    };
    const handMesh = arms.object.children[2];
    if (!(handMesh instanceof Mesh)) throw new Error('no hand');
    const backSeen = (): number => new Vector3(0, 0, 1).applyQuaternion(handMesh.quaternion).z;
    show('herkommen', 0.3);
    const palmSide = backSeen();
    expect(palmSide).toBeLessThan(0);
    show('entfernen', 0);
    expect(backSeen()).toBeCloseTo(palmSide, 9);
    show('entfernen', SIGN_BLEND / 2);
    const mid = backSeen();
    expect(Number.isFinite(mid)).toBe(true);
    expect(mid).toBeGreaterThan(palmSide);
    show('entfernen', SIGN_BLEND);
    expect(backSeen()).toBeGreaterThan(0);
    arms.dispose();
  });
});
