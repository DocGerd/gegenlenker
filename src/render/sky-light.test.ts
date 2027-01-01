import { Vector3 } from 'three';
import { setCurrentStack, stack } from 'three/tsl';
import { type LightingNode, LightsNode, type NodeBuilder, NodeFrame } from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { NIGHT_AMBIENT, NIGHT_TINT, uniformSh } from './light-rig';
import { SkyLight } from './sky-light';

/** The node three builds for `light`; an unregistered light only warns and lights nothing. */
function nodeOf(light: SkyLight): LightingNode {
  const builder = { getDataFromNode: () => ({}), context: { materialLightings: [] } };
  const [node] = new LightsNode().setLights([light]).setupLightsNode(builder as never);
  if (node === undefined) throw new Error('three builds no node for the sky light');
  return node;
}

describe('sky light', () => {
  it('adds its light to the irradiance of a lit shader', () => {
    const irradiance = { addAssign: vi.fn() };
    setCurrentStack(stack());
    try {
      nodeOf(new SkyLight()).setup({ context: { irradiance } } as unknown as NodeBuilder);
    } finally {
      setCurrentStack(null);
    }
    expect(irradiance.addAssign).toHaveBeenCalledOnce();
  });

  it('uploads its current coefficients scaled by its current intensity', () => {
    const light = new SkyLight();
    const node = nodeOf(light);
    light.sh.copy(uniformSh(NIGHT_TINT));
    light.intensity = NIGHT_AMBIENT;
    node.update(new NodeFrame());
    const uniforms = Reflect.get(node, 'uniforms') as { array: readonly Vector3[] };
    const want = light.sh.coefficients.map((c) => c.clone().multiplyScalar(NIGHT_AMBIENT));
    expect(uniforms.array).toEqual(want);
    expect(want[0]?.length()).toBeGreaterThan(0);
  });
});
