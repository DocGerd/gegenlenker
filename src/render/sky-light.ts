import { Light, SphericalHarmonics3, Vector3 } from 'three';
import { getShIrradianceAt, normalWorld, renderGroup, uniformArray } from 'three/tsl';
import { AnalyticLightNode, type Node, type NodeBuilder, type NodeFrame } from 'three/webgpu';

/**
 * Diffuse sky light from nine SH coefficients. three has no equivalent since r188: its
 * `LightProbeGrid` bakes the SH into a texture, which costs every lit program a sampler the night
 * ground cannot spare, and lights only inside its bounds.
 */
export class SkyLight extends Light {
  readonly sh: SphericalHarmonics3;

  constructor(sh = new SphericalHarmonics3(), intensity = 1) {
    super(undefined, intensity);
    this.sh = sh;
  }
}

class SkyLightNode extends AnalyticLightNode<SkyLight> {
  static get type(): string {
    return 'SkyLightNode';
  }

  private readonly coefficients = Array.from({ length: 9 }, () => new Vector3());
  private readonly uniforms = uniformArray(this.coefficients).setGroup(renderGroup);

  override update(frame: NodeFrame): undefined {
    super.update(frame);
    const { light } = this;
    if (light === null) return;
    this.coefficients.forEach((c, i) => {
      const source = light.sh.coefficients[i];
      if (source !== undefined) c.copy(source).multiplyScalar(light.intensity);
    });
  }

  override setup(builder: NodeBuilder): undefined {
    const { irradiance } = builder.context as { readonly irradiance: Node<'vec3'> };
    irradiance.addAssign(getShIrradianceAt(normalWorld, this.uniforms) as Node<'vec3'>);
  }
}

SkyLight.registerNode(SkyLightNode);
