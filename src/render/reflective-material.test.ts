import { float, setCurrentStack, stack, vec3 } from 'three/tsl';
import {
  EnvironmentNode,
  LightingContextNode,
  LightingModel,
  LightsNode,
  type NodeBuilder,
  PhysicalLightingModel,
} from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlainOcclusionLightingModel } from './plain-occlusion';
import { ReflectiveNodeMaterial } from './reflective-material';

class LitMaterial extends ReflectiveNodeMaterial {
  readonly specularShare = float(1);
}

afterEach(() => vi.restoreAllMocks());

describe('reflective material', () => {
  it('keeps the plain occlusion under its scaled reflections', () => {
    expect(new LitMaterial().setupLightingModel()).toBeInstanceOf(PlainOcclusionLightingModel);
  });

  it('relies on lighting internals this three still has', () => {
    for (const method of ['start', 'indirectDiffuse'] as const) {
      expect(Object.hasOwn(PhysicalLightingModel.prototype, method), method).toBe(true);
    }
    expect(Object.hasOwn(LightingModel.prototype, 'indirect')).toBe(true);
    // a second occlusion of the diffuse light here would dim it twice
    const occlude = String(Reflect.get(PhysicalLightingModel.prototype, 'ambientOcclusion'));
    expect(occlude).toContain('indirectSpecular');
    expect(occlude).not.toContain('indirectDiffuse');
    const context = new LightingContextNode(new LightsNode()).getContext() as unknown as Record<
      string,
      unknown
    >;
    expect(context).toHaveProperty('irradiance');
    expect(context).toHaveProperty('ambientOcclusion');
    expect(context['reflectedLight']).toHaveProperty('directSpecular');
    expect(context['reflectedLight']).toHaveProperty('indirectSpecular');
  });

  describe('in a shader build', () => {
    beforeEach(() => {
      setCurrentStack(stack());
    });
    afterEach(() => {
      setCurrentStack(null);
    });

    it('takes the reflections of the map and not its diffuse light', () => {
      const material = new LitMaterial();
      material.envNode = vec3(1);
      const added = (node: { setup: (builder: NodeBuilder) => unknown }) => {
        const radiance = { addAssign: vi.fn() };
        const irradiance = { addAssign: vi.fn() };
        const context = { radiance, irradiance, lightingModel: {} };
        node.setup({ material: {}, context } as unknown as NodeBuilder);
        expect(context.irradiance).toBe(irradiance);
        return [radiance.addAssign.mock.calls.length, irradiance.addAssign.mock.calls.length];
      };
      // three's own node adds both: once it stops, `ReflectionNode` is not needed
      expect(added(new EnvironmentNode(vec3(1)))).toEqual([1, 1]);
      const reflection = material.setupEnvironment({} as unknown as NodeBuilder);
      if (reflection === null) throw new Error('no environment');
      expect(added(reflection)).toEqual([1, 0]);
    });

    it('dims the ambient light by the plain occlusion, once', () => {
      const ambientOcclusion = {};
      const irradiance = { mulAssign: vi.fn() };
      const context = { irradiance, ambientOcclusion };
      const diffuse = vi
        .spyOn(PhysicalLightingModel.prototype, 'indirectDiffuse')
        .mockImplementation(() => {
          expect(irradiance.mulAssign).toHaveBeenCalledExactlyOnceWith(ambientOcclusion);
          expect(context.ambientOcclusion).toMatchObject({ value: 1 });
        });
      new PlainOcclusionLightingModel().indirectDiffuse({ context } as unknown as NodeBuilder);
      expect(diffuse).toHaveBeenCalledOnce();
      expect(context.ambientOcclusion).toBe(ambientOcclusion);
    });
  });
});
