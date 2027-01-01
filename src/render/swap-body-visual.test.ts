import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Box3, type BufferGeometry, Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { ScenePalette } from '../contracts/render';
import type { SimSnapshot } from '../contracts/sim';
import { TRAILER_IDS } from '../contracts/vehicle';
import { sightGeometry } from '../einweiser/sight';
import { trailerById, truckById, turntableTrailerById } from '../vehicles/registry';
import { parseTrailerShell } from './glb-shells';
import { lookFor } from './look';
import { KEYS } from './palette';
import { QUALITY_FLAGS } from './quality';
import { proceduralSwapBody, swapBodyGeometry } from './swap-body-visual';
import { trailerFrame } from './trailer-dims';

const palette = Object.fromEntries(Object.keys(KEYS).map((k) => [k, 0x808080])) as ScenePalette;
const spec = turntableTrailerById('krone-azw-18');
const f = trailerFrame(spec);
const size = { length: f.a.frontX - f.a.rearX, width: 2 * f.hw, height: f.bodyHeight };

/** The bounds of each triangle of `geometry` once `place` has moved its corners. */
function triangleBounds(geometry: BufferGeometry, place: (p: Vector3) => Vector3): Box3[] {
  const positions = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index?.count ?? positions.count;
  return Array.from({ length: count / 3 }, (_, t) =>
    new Box3().setFromPoints(
      [0, 1, 2].map((k) => {
        const i = t * 3 + k;
        return place(new Vector3().fromBufferAttribute(positions, index?.getX(i) ?? i));
      }),
    ),
  );
}

describe('the swap body on its carrier', () => {
  it.each(['low', 'high'] as const)(
    'fills the body box that collision and sight use, above its floor, at %s',
    (preset) => {
      const visual = proceduralSwapBody(spec, palette);
      if (visual === null) throw new Error('the Krone carries no swap body');
      visual.setLook(lookFor(QUALITY_FLAGS[preset], 'day'));
      visual.update({
        trailer: { x: 3, y: 4, heading: Math.PI / 2 },
        trailerRear: { x: 3, y: 4 + f.a.rearX },
      } as SimSnapshot);
      visual.object.updateMatrixWorld(true);
      const mesh = visual.object.children[0];
      if (!(mesh instanceof Mesh)) throw new Error('no mesh');
      const { matrixWorld } = mesh;
      const body = new Box3();
      for (const t of triangleBounds((mesh as Mesh).geometry, (p) => p.applyMatrix4(matrixWorld))) {
        if (t.min.y >= f.deck - 1e-4) body.union(t);
      }
      const top = sightGeometry(truckById('man-le-18-280'), spec).heights.trailer;
      // heading north: body x runs along world y, which is -z in three space
      const want = [
        [3 - f.hw, f.deck, -(4 + f.a.frontX)],
        [3 + f.hw, top, -(4 + f.a.rearX)],
      ];
      for (const [i, corner] of [body.min, body.max].entries()) {
        for (const [k, v] of corner.toArray().entries())
          expect(v).toBeCloseTo(want[i]?.[k] ?? NaN, 4);
      }
      visual.dispose();
    },
  );

  it('encloses what the carrier shell has above its deck and keeps the folded legs clear of it and of the tyres', async () => {
    const bytes = readFileSync(join(import.meta.dirname, 'assets/krone-azw-18-trailer.glb'));
    const { trailer } = await parseTrailerShell(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
    const shell = [trailer.mesh, trailer.lens].flatMap((m) =>
      m === null ? [] : triangleBounds(m.geometry, (p) => p.applyMatrix4(m.matrixWorld)),
    );
    const onCarrier = (p: Vector3): Vector3 => p.add(new Vector3(f.a.rearX, f.deck, 0));
    const parts = triangleBounds(swapBodyGeometry(size, 0, true), onCarrier);
    const inset = 0.03;
    const inside = new Box3(
      new Vector3(f.a.rearX + inset, f.deck - inset, -f.hw + inset),
      new Vector3(f.a.frontX - inset, f.deck + f.bodyHeight, f.hw - inset),
    );
    const above = shell.filter((t) => t.max.y > f.deck + 0.005);
    expect(above.length).toBeGreaterThan(0);
    for (const t of above) expect(inside.containsBox(t)).toBe(true);

    const legs = parts.filter((t) => t.max.y < f.deck - 0.01);
    expect(legs.length).toBeGreaterThan(0);
    for (const leg of legs) {
      expect(leg.min.y).toBeGreaterThan(Math.max(2 * f.radius, f.plateTop));
      expect(shell.some((t) => t.intersectsBox(leg))).toBe(false);
    }
  });

  it('is carried by the swap-body trailer alone', () => {
    const carriers = TRAILER_IDS.filter((id) => {
      const visual = proceduralSwapBody(trailerById(id), palette);
      visual?.dispose();
      return visual !== null;
    });
    expect(carriers).toEqual([spec.id]);
  });
});
