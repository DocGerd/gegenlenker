import { vec3 } from 'three/tsl';
import {
  EnvironmentNode,
  MeshStandardNodeMaterial,
  type Node,
  type NodeBuilder,
} from 'three/webgpu';
import { PlainOcclusionLightingModel } from './plain-occlusion';

type LightingContext = {
  irradiance: Node<'vec3'>;
  readonly reflectedLight: {
    readonly directSpecular: Node<'vec3'>;
    readonly indirectSpecular: Node<'vec3'>;
  };
};

/**
 * The sky map without its diffuse light: the sky light already is the ambient term, so the diffuse
 * shading stays the Lambert look and the map only adds reflections. three adds both lights to one
 * `irradiance`, in no fixed order, so the map's share goes to a variable nothing reads.
 */
class ReflectionNode extends EnvironmentNode {
  static get type(): string {
    return 'ReflectionNode';
  }

  override setup(builder: NodeBuilder): undefined {
    const context = builder.context as LightingContext;
    const { irradiance } = context;
    context.irradiance = vec3(0).toVar('unusedIrradiance');
    super.setup(builder);
    context.irradiance = irradiance;
  }
}

/** Both specular terms are scaled by `share`. Relies on three internals; reflective-material.test.ts pins them. */
export class VehicleLightingModel extends PlainOcclusionLightingModel {
  readonly share: Node<'float'>;

  constructor(share: Node<'float'>) {
    super();
    this.share = share;
  }

  override start(builder: NodeBuilder): void {
    super.start(builder);
    const { reflectedLight } = builder.context as LightingContext;
    reflectedLight.directSpecular.mulAssign(this.share);
    reflectedLight.indirectSpecular.mulAssign(this.share);
  }
}

/** A lit material whose `envMap` only adds reflections, scaled with the highlights by `specularShare`. */
export abstract class ReflectiveNodeMaterial extends MeshStandardNodeMaterial {
  abstract readonly specularShare: Node<'float'>;

  override setupEnvironment(builder: NodeBuilder): ReflectionNode | null {
    const environment = super.setupEnvironment(builder);
    return environment === null ? null : new ReflectionNode(environment.envNode);
  }

  override setupLightingModel(): VehicleLightingModel {
    return new VehicleLightingModel(this.specularShare);
  }
}
