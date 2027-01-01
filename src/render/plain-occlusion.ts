import { float } from 'three/tsl';
import { type Node, type NodeBuilder, PhysicalLightingModel } from 'three/webgpu';

/**
 * Occlusion dims the ambient light by its own value, whatever the albedo. three brightens it for
 * light bouncing inside a crevice, which washes out the authored occlusion of the ground and the
 * yard kit. Relies on three internals; reflective-material.test.ts pins them.
 */
export class PlainOcclusionLightingModel extends PhysicalLightingModel {
  override indirectDiffuse(builder: NodeBuilder): void {
    const context = builder.context as {
      readonly irradiance: Node<'vec3'>;
      ambientOcclusion: Node<'float'>;
    };
    const { ambientOcclusion } = context;
    context.irradiance.mulAssign(ambientOcclusion);
    // three's bounce term is 1 where nothing is occluded
    context.ambientOcclusion = float(1);
    super.indirectDiffuse(builder);
    context.ambientOcclusion = ambientOcclusion;
  }
}
