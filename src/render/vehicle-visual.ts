import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Object3D,
  type Texture,
} from 'three';
import { MeshLambertNodeMaterial } from 'three/webgpu';
import { DEFAULT_LIGHTING, type LightingMode, type ScenePalette } from '../contracts/render';
import type { ControlVector, SwapParams } from '../contracts/sim';
import type { RigidTrailerSpec, TrailerSpec, TruckSpec } from '../contracts/vehicle';
import { truckAnchors } from '../vehicles/anchors';
import { type Blob, blobShadow } from './blob-shadow';
import {
  bodyFrontX,
  FLOOR_TOP,
  RAIL_HALF_GAP,
  RAIL_WIDTH,
  rearTyreSet,
  TIPPER_WALL_TOP,
  BOX_TOP,
  TRUCK_WHEEL_WIDTH,
  TWIN_OFFSET,
  TWIN_WHEEL_WIDTH,
  WALL_THICKNESS,
} from './body-dims';
import { cabShadowCaster } from './cab-shadow';
import { CAB_HEIGHT, CAB_LENGTH, FRAME_TOP, RAIL_BOTTOM, TRUCK_WHEEL_RADIUS } from './cab-dims';
import { BOLT_LIFT, couplingHeadYaw, LEVER_PIVOT, LEVER_SWING, slewHeadYaw } from './coupling-dims';
import {
  type AnyTrailerShell,
  applyShell,
  type CouplingShell,
  type RigidTrailerShell,
  isTurntableShell,
  type Shell,
  type Shells,
  type TrailerShell,
  type TruckShells,
} from './glb-shells';
import { gradeDisabled, setGraded } from './grade';
import { type Lamp, type LampFn, trailerLamps, truckLamps } from './lamp-layout';
import { createDetailMaterial, createLampEmission, slotShell } from './lamp-lens';
import {
  createLampLights,
  type LampLights,
  type LampLightSpec,
  trailerLampLight,
  truckLampLights,
} from './lamp-light';
import { DAY, lampState, type LampState, lensLevel, type LampToggles } from './lamp-state';
import { markerGlowGeometry } from './marker-glow';
import { TRAILER_LOOKS, TRUCK_LOOKS } from './livery';
import { maxRoadWheelAngle } from '../vehicles/resolve';
import { placePose } from './coords';
import { REALISM_HUES } from './realism-hues';
import {
  AIDS_LAYER,
  CAB_LAYER,
  DEFAULT_LAYER,
  PERSPECTIVE_LAYER,
  SHADOW_ONLY_LAYER,
  type VehicleVisual,
} from './seams';
import { nightPalette } from './palette';
import { placeToken } from './token-copy';
import {
  ARM_HEIGHT,
  ARM_WIDTH,
  AXLE_HALF_THICKNESS,
  DRAWBAR_SPREAD,
  EYE_BLOCK,
  PLATE_RADIUS,
  PLATE_THICKNESS,
  POST_HALF_WIDTH,
  RAMP_GAP,
  RAMP_HEIGHT,
  RAMP_THICKNESS,
  RAMP_WIDTH,
  TRAILER_WHEEL_WIDTH,
  carriesSwapBody,
  drawbarPitch,
  jockeyPivot,
  jockeyPose,
  lowLoaderDeck,
  rigidFrame,
  rigidPitch,
  trailerFrame,
} from './trailer-dims';
import {
  type AxleWheels,
  dollyDetail,
  detailedDollyWheels,
  frontWheelDetail,
  plateGeometry,
  plateTexture,
  trailerDetail,
  detailedTrailerWheels,
  truckDetail,
  detailedTruckWheels,
  type TruckDetailParams,
  type PlateSpot,
} from './vehicle-detail';
import { box, merge, WHEEL_SEGMENTS, wheelGeometry } from './vehicle-geometry';
import {
  createVehicleMaterial,
  replaceMaterial,
  type VehicleEnvironment,
  type VehicleNodeMaterial,
} from './vehicle-pbr';
import {
  carrierSchematic,
  dollySchematic,
  rigidTrailerSchematic,
  trailerSchematic,
  truckSchematic,
} from './vehicle-schematic';
import { setWeatherFrame } from './vehicle-weathering';
import { createOdometer, rollAngle, steerYaw } from './wheel-roll';

/** The mesh name of a night twin: top-down only, so never a caster. */
export const TWIN_NAME = 'night-twin';
export const SHADOW_NAME = 'blob-shadow';
/** The mesh name of one axle's detailed wheels, which roll about its hub. */
export const WHEEL_SET_NAME = 'wheel-set';
/** Share of the contact blobs' opacity kept while the sun casts a shadow. */
const BLOB_OPACITY_UNDER_SUN = 0.5;
export const SHADOW_HEIGHT = 0.02; // above the markings
export const GLOW_NAME = 'marker-glow';
const GLOW_LIFT = 0.002; // above the contact blobs
const BODY_SHADOW = { alpha: 0.5, squareness: 4, margin: 0.7 } as const;
const WHEEL_SHADOW = { alpha: 0.6, squareness: 2, growX: 1.3, growY: 1.4 } as const;
const DRAWBAR_SHADOW_HALF_WIDTH = 0.3;
const DRAWBAR_SHADOW_ALPHA = 0.25;
/** The group a trailer's drawbar pitches in, at its hinge. */
export const HINGE_NAME = 'drawbar-hinge';
/** The group a rigid trailer pitches in, about its axle; its only child is the body frame. */
export const TILT_NAME = 'trailer-tilt';
/** The group a rigid trailer's jockey wheel swings in, at its clamp in the body frame. */
export const JOCKEY_NAME = 'jockey-pivot';
/** The truck's Blender coupling: its mount at the pin, the head that swivels and in it the bolt's group that lifts and the lever's that swings. */
export const COUPLING_NAMES = {
  mount: 'coupling',
  head: 'coupling-head',
  bolt: 'coupling-bolt',
  lever: 'coupling-lever',
} as const;
const COUPLING_KEY = 'coupling';
/** A parked trailer's controls: no brake, no reverse lamp. */
const PARKED: ControlVector = { steer: 0, lever: 0, brake: false, gear: 'P' };

type Point3 = readonly [x: number, y: number, z: number];

/** A square-ended bar between two body-frame points, `width` across and `height` tall. */
function strut(
  [x0, y0, z0]: Point3,
  [x1, y1, z1]: Point3,
  width: number,
  height: number,
): BufferGeometry {
  const run = Math.hypot(x1 - x0, y1 - y0);
  return new BoxGeometry(Math.hypot(run, z1 - z0), height, width)
    .rotateZ(Math.atan2(z1 - z0, run))
    .rotateY(Math.atan2(y1 - y0, x1 - x0))
    .translate((x0 + x1) / 2, (z0 + z1) / 2, -(y0 + y1) / 2);
}

/** Soft footprint over `[x0, x1]` by `[y0, y1]` in the body frame. */
export function bodyBlob(x0: number, x1: number, y0: number, y1: number, alpha: number): Blob {
  return {
    x: (x0 + x1) / 2,
    y: (y0 + y1) / 2,
    rx: (x1 - x0) / 2 + BODY_SHADOW.margin,
    ry: (y1 - y0) / 2 + BODY_SHADOW.margin,
    alpha,
    squareness: BODY_SHADOW.squareness,
  };
}

/** Contact patch of one wheel, or of a twin pair when `span` is the lateral extent. */
function wheelBlob(radius: number, span: number, x: number, y: number): Blob {
  return {
    x,
    y,
    rx: radius * WHEEL_SHADOW.growX,
    ry: (span / 2) * WHEEL_SHADOW.growY,
    alpha: WHEEL_SHADOW.alpha,
    squareness: WHEEL_SHADOW.squareness,
  };
}

function wheelAt(radius: number, width: number, x: number, y: number): BufferGeometry {
  return wheelGeometry(radius, width).translate(x, radius, -y);
}

/**
 * The `wheelDetail` wheels replace the base wheels in the perspective views, whose sharp edges would
 * stand through the rounded tyres; top-down still draws the base wheels.
 */
function setWheelLayers(wheels: readonly Mesh[], detailed: boolean): void {
  for (const mesh of wheels) mesh.layers.set(detailed ? AIDS_LAYER : DEFAULT_LAYER);
}

/** Owns what a visual allocates so `dispose` releases it exactly once. */
export function resources(palette: ScenePalette, env?: VehicleEnvironment) {
  const geometries = new Set<BufferGeometry>();
  const materials: Material[] = [];
  const textures: Texture[] = [];
  const detailMeshes: Mesh[] = [];
  const lamps = createLampEmission();
  let detailMaterial: MeshLambertNodeMaterial | null = null;
  const plateMaterials: MeshLambertNodeMaterial[] = [];
  let gradeOn = false;
  let pbrMaterial: VehicleNodeMaterial | null = null;
  let pbrRoot: Object3D | null = null;
  const pbrToken = {};
  let pbrWanted = false;
  let pbrMode: LightingMode = DEFAULT_LIGHTING;
  let pbrWeathered = false;
  let pbrOn = false;
  let shadowMaterial: MeshBasicMaterial | null = null;
  let sunShadowed = false;
  let lampsDefault: LampToggles = DAY;
  let lampLights: LampLights | null = null;
  type Glow = {
    readonly mesh: Mesh;
    readonly material: MeshBasicMaterial;
    readonly fns: readonly LampFn[];
  };
  const glows: Glow[] = [];
  const twins: { token: Mesh; shelled: () => boolean; twin: Mesh }[] = [];
  let twinsOn = false;
  let glowOn = false;
  let glowState: LampState | null = null;
  const syncGlow = (): void => {
    for (const { mesh, material, fns } of glows) {
      const level = glowState === null ? 0 : lensLevel(glowState, fns);
      material.color.setScalar(level);
      mesh.visible = glowOn && level > 0;
    }
  };
  /** Puts each token and its twin on the layers the shell and night states call for; a hidden token hides its twin. */
  const syncTwins = (): void => {
    for (const { token, shelled, twin } of twins) {
      placeToken(token, shelled(), twinsOn);
      twin.visible = twinsOn && token.visible;
    }
  };
  const track = <M extends Material>(material: M): M => {
    materials.push(material);
    return material;
  };
  // the map is checked asynchronously: wear it once it is ready, and drop it when it goes
  const stopWatching = env?.onChange(() => {
    if (pbrRoot !== null) setPbr(pbrRoot);
  });
  /**
   * Reflective shading (#69), weathered (#556) when `weathered`, for everything below `root` and for
   * the detail meshes a shell swap has taken out of it; without `on` it repeats the last request, for
   * shells that attach later.
   */
  const setPbr = (
    root: Object3D,
    on = pbrWanted,
    mode = pbrMode,
    weathered = pbrWeathered,
  ): void => {
    pbrRoot = root;
    pbrWanted = on;
    pbrMode = mode;
    pbrWeathered = weathered;
    const map = on ? (env?.texture(palette, mode) ?? null) : null;
    if (map !== null) {
      if (pbrMaterial === null) {
        pbrMaterial = track(createVehicleMaterial(map, lamps));
        setGraded(pbrMaterial, gradeOn);
      }
      pbrMaterial.envMap = map;
      pbrMaterial.setWeathering(weathered);
    } else if (pbrMaterial !== null) {
      pbrMaterial.envMap = null;
    }
    pbrOn = map !== null;
    env?.reportApplied(pbrToken, pbrOn);
    if (detailMaterial === null || pbrMaterial === null) return;
    replaceMaterial(
      [root, ...detailMeshes],
      [detailMaterial, pbrMaterial],
      pbrOn ? pbrMaterial : detailMaterial,
    );
  };
  return {
    /** Takes `geometry` for `dispose`, for one a mesh only wears later. */
    own(geometry: BufferGeometry): BufferGeometry {
      geometries.add(geometry);
      return geometry;
    },
    /** `discs` (worn now), or the `wheelDetail` build, made on first use. */
    wheelVariants(discs: BufferGeometry, build: () => BufferGeometry) {
      let detailed: BufferGeometry | null = null;
      return (on: boolean): BufferGeometry => (on ? (detailed ??= this.own(build())) : discs);
    },
    material(color: number): MeshLambertMaterial {
      return track(new MeshLambertMaterial({ color }));
    },
    /** A mesh that casts and takes the sun's shadow; the flags only matter in the perspective views. */
    mesh(geometry: BufferGeometry, material: Material): Mesh {
      geometries.add(geometry);
      const mesh = new Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    },
    /**
     * A top-down-only copy of `token` in `material`, drawn at night in its place; `shelled` says
     * whether a shell has taken the token's perspective drawing.
     */
    twin(token: Mesh, material: Material, shelled: () => boolean = () => false): Mesh {
      const mesh = this.mesh(token.geometry, material);
      mesh.castShadow = false;
      mesh.name = TWIN_NAME;
      mesh.layers.set(AIDS_LAYER);
      mesh.visible = false;
      twins.push({ token, shelled, twin: mesh });
      return mesh;
    },
    syncTwins,
    /** Night: the top-down view draws the twins and the tokens leave it. */
    setNight(night: boolean): void {
      twinsOn = night;
      syncTwins();
    },
    /** Perspective-only detail: vertex colours in one shared material, off the top-down camera. */
    detail(geometry: BufferGeometry): Mesh {
      const mesh = this.mesh(geometry, this.detailMaterial());
      mesh.layers.set(PERSPECTIVE_LAYER);
      detailMeshes.push(mesh);
      return mesh;
    },
    /**
     * The `wheelDetail` wheels of `parent`, one perspective-only mesh per axle so each rolls about
     * its own hub; built on the first `show(true)`, hidden again by `show(false)`.
     */
    wheelSet(parent: Object3D, build: () => readonly AxleWheels[]) {
      let meshes: Mesh[] | null = null;
      let shown = false;
      let angle = 0;
      const sync = (): void => {
        for (const mesh of meshes ?? []) {
          mesh.visible = shown;
          mesh.rotation.z = shown ? angle : 0;
        }
      };
      return {
        show: (on: boolean): void => {
          shown = on;
          meshes ??= on
            ? build().map(({ x, z, geometry }) => {
                const mesh = this.detail(geometry);
                mesh.name = WHEEL_SET_NAME;
                mesh.position.set(x, z, 0);
                parent.add(mesh);
                return mesh;
              })
            : null;
          sync();
        },
        /** `angle` about the axle, from `rollAngle`. */
        roll: (next: number): void => {
          angle = next;
          sync();
        },
      };
    },
    /** The material of every `detail` mesh; shells use it too, so a swap adds no state change. */
    detailMaterial(): Material {
      if (detailMaterial === null) {
        detailMaterial = track(createDetailMaterial(lamps));
        setGraded(detailMaterial, gradeOn);
      }
      return pbrOn && pbrMaterial !== null ? pbrMaterial : detailMaterial;
    },
    setPbr,
    /** The perspective grade (`grade.ts`) on the perspective-only detail, plate and reflective materials. */
    setGrade(on: boolean): void {
      gradeOn = on;
      for (const material of plateMaterials) setGraded(material, on);
      if (detailMaterial !== null) setGraded(detailMaterial, on);
      if (pbrMaterial !== null) setGraded(pbrMaterial, on);
    },
    /** The contact blobs pale while the sun's shadow draws the real one. */
    setSunShadow(on: boolean): void {
      sunShadowed = on;
      this.syncBlobs();
    },
    /** Follows a grade failure, which also stops the sun casting; call each frame. */
    syncBlobs(): void {
      if (shadowMaterial !== null) shadowMaterial.opacity = this.blobOpacity();
    },
    blobOpacity(): number {
      return sunShadowed && !gradeDisabled() ? BLOB_OPACITY_UNDER_SUN : 1;
    },
    /** The lamp lenses of the detail and the shells, switched per snapshot. */
    lamps,
    /** The switches when the frame sets none: the look's night lamp functions, or none by day. */
    setLamps(night: boolean): void {
      lampsDefault = night ? { lights: true, hazard: false } : DAY;
    },
    updateLamps(snapshot: Parameters<typeof lampState>[0], switches?: LampToggles): void {
      const state = lampState(snapshot, switches ?? lampsDefault);
      lamps.update(state);
      lampLights?.update(state);
      glowState = state;
      syncGlow();
    },
    /**
     * The ground pool under the side markers of `lamps`: perspective only, shown while the lamps
     * light the ground and lit as the markers' lenses are, so it flashes with an indicator they share.
     */
    markerGlow(lamps: readonly Lamp[]): Mesh | null {
      const markers = lamps.filter((l) => l.fns.includes('side-marker'));
      const [first] = markers;
      if (first === undefined) return null;
      const fns = first.fns;
      if (markers.some((l) => l.fns.join() !== fns.join())) {
        throw new Error('markerGlow: the side markers of one part differ in function');
      }
      const geometry = markerGlowGeometry(markers, SHADOW_HEIGHT + GLOW_LIFT);
      if (geometry === null) return null;
      geometries.add(geometry);
      const material = track(
        new MeshBasicMaterial({
          vertexColors: true,
          transparent: true,
          blending: AdditiveBlending,
          depthWrite: false,
          side: DoubleSide,
          // one pass: the decal is additive, so no back-then-front ordering is needed
          forceSinglePass: true,
          polygonOffset: true,
          polygonOffsetFactor: -6,
          polygonOffsetUnits: -6,
        }),
      );
      const mesh = new Mesh(geometry, material);
      mesh.layers.set(PERSPECTIVE_LAYER);
      mesh.visible = false;
      mesh.name = GLOW_NAME;
      glows.push({ mesh, material, fns });
      return mesh;
    },
    /** The lamps' lights, children of `parent`; they stay off until `setLampLight`. */
    attachLampLights(specs: readonly LampLightSpec[], parent: Object3D): void {
      lampLights = createLampLights(specs, parent);
    },
    /** Switches the lamps' lights, and their casting, on or off; it changes the light set, so call it on a look change only. */
    setLampLight(on: boolean, shadow = false): void {
      lampLights?.setEnabled(on, shadow);
      glowOn = on;
      syncGlow();
    },
    /** Cab front: lit like detail, but off the cockpit camera, whose eye is inside the cab. */
    cabFront(geometry: BufferGeometry): Mesh {
      const mesh = this.detail(geometry);
      mesh.layers.set(CAB_LAYER);
      return mesh;
    },
    /** A caster only the sun's shadow camera sees; nothing draws it. */
    shadowCaster(geometry: BufferGeometry): Mesh {
      const mesh = this.mesh(geometry, this.material(0));
      mesh.receiveShadow = false;
      mesh.layers.set(SHADOW_ONLY_LAYER);
      return mesh;
    },
    /** Perspective-only contact shadow; the geometry's vertex alpha carries the softness. */
    shadow(geometry: BufferGeometry): Mesh {
      shadowMaterial ??= track(
        new MeshBasicMaterial({
          color: 0x000000,
          vertexColors: true,
          transparent: true,
          depthWrite: false,
          side: DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        }),
      );
      shadowMaterial.opacity = this.blobOpacity();
      const mesh = this.mesh(geometry, shadowMaterial);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.name = SHADOW_NAME;
      mesh.layers.set(PERSPECTIVE_LAYER);
      return mesh;
    },
    plate(spot: PlateSpot): Mesh {
      const texture = plateTexture();
      if (texture !== null) textures.push(texture);
      const material = track(
        new MeshLambertNodeMaterial(
          texture === null ? { color: REALISM_HUES.plateWhite } : { map: texture },
        ),
      );
      plateMaterials.push(material);
      setGraded(material, gradeOn);
      const mesh = this.mesh(plateGeometry(spot), material);
      mesh.castShadow = false;
      mesh.layers.set(PERSPECTIVE_LAYER);
      return mesh;
    },
    dispose(): void {
      stopWatching?.();
      lampLights?.dispose();
      env?.reportApplied(pbrToken, false);
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}

export function proceduralTruck(
  spec: TruckSpec,
  palette: ScenePalette,
  shells?: TruckShells,
  env?: VehicleEnvironment,
): VehicleVisual {
  const a = truckAnchors(spec);
  const hw = spec.width.value / 2000;
  const rearTrack = spec.rearTrack.value / 1000;
  const frontTrack = spec.frontTrack.value / 1000;
  const look = TRUCK_LOOKS[spec.id];
  const cabRear = a.frontX - CAB_LENGTH;
  const bodyFront = bodyFrontX(a.frontX);
  const res = resources(palette, env);

  const cab = [box([cabRear, a.frontX], [-hw, hw], [FRAME_TOP, CAB_HEIGHT])];

  const chassis = [
    box(
      [a.rearX, a.frontX],
      [RAIL_HALF_GAP - RAIL_WIDTH / 2, RAIL_HALF_GAP + RAIL_WIDTH / 2],
      [RAIL_BOTTOM, FRAME_TOP],
    ),
    box(
      [a.rearX, a.frontX],
      [-RAIL_HALF_GAP - RAIL_WIDTH / 2, -RAIL_HALF_GAP + RAIL_WIDTH / 2],
      [RAIL_BOTTOM, FRAME_TOP],
    ),
    box([a.frontX - 0.12, a.frontX], [-(hw - 0.1), hw - 0.1], [RAIL_BOTTOM, FRAME_TOP]),
  ];
  const couplingToken = (): BufferGeometry =>
    box(
      [a.coupling.x - 0.05, Math.max(a.rearX, a.coupling.x) + 0.3],
      [-0.12, 0.12],
      [a.coupling.z - 0.08, a.coupling.z + 0.08],
    );

  const floorTop = FLOOR_TOP;
  const body = [box([a.rearX, bodyFront], [-hw, hw], [FRAME_TOP, floorTop])];
  if (spec.body === 'tipper') {
    body.push(
      box([a.rearX, bodyFront], [-hw, -hw + WALL_THICKNESS], [floorTop, TIPPER_WALL_TOP]),
      box([a.rearX, bodyFront], [hw - WALL_THICKNESS, hw], [floorTop, TIPPER_WALL_TOP]),
      box([bodyFront - WALL_THICKNESS, bodyFront], [-hw, hw], [floorTop, TIPPER_WALL_TOP]),
      box([a.rearX, a.rearX + WALL_THICKNESS], [-hw, hw], [floorTop, TIPPER_WALL_TOP]),
    );
  } else if (spec.body === 'box') {
    body.push(box([a.rearX, bodyFront], [-hw, hw], [floorTop, BOX_TOP]));
  }

  // the wheel mesh is hidden under the body top-down, where the schematic draws twins for every look
  const rearTyres = rearTyreSet(look.body.rearTyres);
  const rearWheels: BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    for (const offset of rearTyres.offsets) {
      rearWheels.push(
        wheelAt(TRUCK_WHEEL_RADIUS, rearTyres.width, a.rearAxle.x, (side * rearTrack) / 2 + offset),
      );
    }
  }

  const cabMaterial = res.material(palette.cab);
  const chassisMaterial = res.material(palette.chassis);
  const bodyMaterial = res.material(palette.body);
  const wheelMaterial = res.material(palette.wheel);

  const schematic = truckSchematic(palette, {
    rearAxleX: a.rearAxle.x,
    rearTrack,
    twinOffset: TWIN_OFFSET,
    twinWidth: TWIN_WHEEL_WIDTH,
    frontWheelWidth: TRUCK_WHEEL_WIDTH,
    wheelRadius: TRUCK_WHEEL_RADIUS,
    couplingX: a.coupling.x,
    frontOverhang: a.frontX - a.frontAxle.x,
  });

  const detailParams: TruckDetailParams = {
    spec,
    halfWidth: hw,
    frontX: a.frontX,
    rearX: a.rearX,
    bodyFront,
    frameTop: FRAME_TOP,
    floorTop,
    railBottom: RAIL_BOTTOM,
    rearAxleX: a.rearAxle.x,
    rearTrack,
    rearTyres,
    wheelRadius: TRUCK_WHEEL_RADIUS,
    frontAxleX: a.frontAxle.x,
    frontHub: TRUCK_WHEEL_RADIUS + a.frontAxle.z,
    frontTrack,
    frontWheelWidth: TRUCK_WHEEL_WIDTH,
    wheelDetail: false,
  };
  const detail = truckDetail(detailParams);
  let wheelDetail = false;

  const bodyDetail = res.wheelVariants(detail.geometry, () => {
    const detailed = truckDetail({ ...detailParams, wheelDetail: true });
    detailed.cabFront.dispose();
    return detailed.geometry;
  });

  const wheelSpan = 2 * Math.max(...rearTyres.offsets.map(Math.abs)) + rearTyres.width;
  const truckBlobs = [
    bodyBlob(a.rearX, a.frontX, -hw, hw, BODY_SHADOW.alpha),
    ...[-1, 1].map((side) =>
      wheelBlob(TRUCK_WHEEL_RADIUS, wheelSpan, a.rearAxle.x, (side * rearTrack) / 2),
    ),
    ...[-1, 1].map((side) =>
      wheelBlob(TRUCK_WHEEL_RADIUS, TRUCK_WHEEL_WIDTH, a.frontAxle.x, (side * frontTrack) / 2),
    ),
  ];

  const cabBox = res.mesh(merge(cab), cabMaterial);
  const cabFront = res.cabFront(detail.cabFront);
  // The coupling's box rides in the chassis until the Blender coupling shows; then the chassis drops
  // it and a token of its own takes it top-down, so a preset without the glb draws what it always did.
  const chassisWithCoupling = merge([...chassis.map((g) => g.clone()), couplingToken()]);
  const chassisWithoutCoupling = res.own(merge(chassis));
  const chassisBox = res.mesh(chassisWithCoupling, chassisMaterial);
  const couplingBox = res.mesh(couplingToken(), chassisMaterial);
  couplingBox.visible = false;
  const bodyBox = res.mesh(merge(body), bodyMaterial);
  const detailMesh = res.detail(detail.geometry);
  const rearWheelMesh = res.mesh(merge(rearWheels), wheelMaterial);
  const group = new Group();
  const rearWheelSet = res.wheelSet(group, () =>
    detailedTruckWheels({ ...detailParams, wheelDetail: true }),
  );
  const odometer = createOdometer();
  const steerLimit = maxRoadWheelAngle(spec);
  setWeatherFrame(group, {
    axles: [a.frontAxle.x, a.rearAxle.x],
    wheelRadius: TRUCK_WHEEL_RADIUS,
    ...(look.body.kind === 'tarp' && {
      fabric: { front: bodyFrontX(a.frontX, look.cab.length), floor: FLOOR_TOP },
    }),
  });
  res.attachLampLights(truckLampLights(spec), group);
  const glow = res.markerGlow(truckLamps(spec, look.cab.length).lamps);
  if (glow !== null) group.add(glow);
  group.add(
    schematic.rear,
    res.shadow(blobShadow(truckBlobs, SHADOW_HEIGHT)),
    cabBox,
    chassisBox,
    couplingBox,
    bodyBox,
    rearWheelMesh,
    detailMesh,
    cabFront,
    res.plate(detail.plate),
  );
  let cabShown = false;
  let bodyShown = false;
  let couplingShown = false;
  let rebaking = false;
  const night = nightPalette(palette);
  const nightChassis = res.material(night.chassis);
  const chassisTwin = res.twin(chassisBox, nightChassis);
  group.add(
    res.twin(cabBox, res.material(night.cab), () => cabShown),
    chassisTwin,
    res.twin(couplingBox, nightChassis, () => couplingShown),
    res.twin(bodyBox, res.material(night.body), () => bodyShown),
  );

  // coupling frame (coupling-dims.ts): origin on the pin at the jaw centre
  const couplingMount = new Group();
  couplingMount.name = COUPLING_NAMES.mount;
  couplingMount.position.set(a.coupling.x, a.coupling.z, -a.coupling.y);
  const couplingHead = new Group();
  couplingHead.name = COUPLING_NAMES.head;
  let headTime = Number.NEGATIVE_INFINITY;
  const boltMount = new Group();
  boltMount.name = COUPLING_NAMES.bolt;
  const leverPivot = new Group();
  leverPivot.name = COUPLING_NAMES.lever;
  leverPivot.position.set(LEVER_PIVOT.x, LEVER_PIVOT.z, -LEVER_PIVOT.y);
  const leverMount = new Group();
  leverMount.position.set(-LEVER_PIVOT.x, -LEVER_PIVOT.z, LEVER_PIVOT.y);
  leverPivot.add(leverMount);
  couplingHead.add(boltMount, leverPivot);
  couplingMount.add(couplingHead);
  group.add(couplingMount);

  // each front wheel yaws about its own kingpin, so the two share one geometry; the detailed rims face out, one each
  const frontWheel = wheelGeometry(TRUCK_WHEEL_RADIUS, TRUCK_WHEEL_WIDTH);
  const frontDetail = frontWheelDetail(TRUCK_WHEEL_RADIUS, TRUCK_WHEEL_WIDTH);
  const wheelMeshes = [rearWheelMesh];
  const frontRims: { mesh: Mesh; variant: (on: boolean) => BufferGeometry }[] = [];
  const kingpin = (side: -1 | 1): Group => {
    const pivot = new Group();
    pivot.position.set(a.frontAxle.x, TRUCK_WHEEL_RADIUS + a.frontAxle.z, (-side * frontTrack) / 2);
    const wheel = res.mesh(frontWheel, wheelMaterial);
    const rims = res.detail(frontDetail);
    wheelMeshes.push(wheel);
    frontRims.push({
      mesh: rims,
      variant: res.wheelVariants(frontDetail, () =>
        frontWheelDetail(TRUCK_WHEEL_RADIUS, TRUCK_WHEEL_WIDTH, true, side),
      ),
    });
    pivot.add(wheel, rims, schematic.front());
    group.add(pivot);
    return pivot;
  };
  const pivotLeft = kingpin(1);
  const pivotRight = kingpin(-1);

  /*
   * A longer perspective cab pushes the body, and with it the side marking, back from where the
   * top-down body ends. Cab and body then swap as one, so the cab never overlaps the procedural body.
   */
  const linked = look.cab.length !== CAB_LENGTH;
  type Applied = ReturnType<typeof applyShell>;
  let cabShell: Applied | null = null;
  let bodyShell: Applied | null = null;
  let cabGlb = true;
  let vehicleGlb = true;
  const loadedShells: { cab: Shell | null; body: Shell | null } = { cab: null, body: null };
  const cabKey = `${spec.id}-cab`;
  const bodyKey = `${spec.id}-body`;
  const cabOn = (): boolean => (linked ? cabGlb && vehicleGlb : cabGlb);
  const bodyOn = (): boolean => (linked ? cabGlb && vehicleGlb : vehicleGlb);

  const attachCab = (shell: Shell): void => {
    slotShell(
      shell,
      truckLamps(spec, look.cab.length).lamps.filter((l) => l.part === 'cab'),
    );
    cabShell = applyShell(
      group,
      shell,
      {
        toAids: [cabBox],
        remove: [cabFront],
        add: [res.shadowCaster(cabShadowCaster(spec))],
        layer: CAB_LAYER,
      },
      {
        material: res.detailMaterial(),
        enabled: cabOn(),
        onChange: (on) => {
          cabShown = on;
          res.syncTwins();
          shells?.cab.attached(cabKey, on);
        },
      },
    );
    res.setPbr(group);
  };
  const attachBody = (shell: Shell): void => {
    slotShell(shell, []);
    // the marking is part of the detail, so a longer cab bakes the shortened one into the shell
    const shortened = linked
      ? truckDetail({
          ...detailParams,
          bodyFront: bodyFrontX(a.frontX, look.cab.length),
          wheelDetail,
        })
      : null;
    shortened?.cabFront.dispose();
    bodyShell = applyShell(
      group,
      shell,
      {
        toAids: [bodyBox],
        remove: [detailMesh],
        detail: shortened?.geometry ?? bodyDetail(wheelDetail),
        layer: PERSPECTIVE_LAYER,
      },
      {
        material: res.detailMaterial(),
        enabled: bodyOn(),
        onChange: (on) => {
          bodyShown = on;
          res.syncTwins();
          if (!rebaking) shells?.body.attached(bodyKey, on);
        },
      },
    );
    shortened?.geometry.dispose();
    res.setPbr(group);
  };
  /** Swaps in the discs or the detailed wheels, and rebakes an attached body shell's detail. */
  const setWheelDetail = (on: boolean): void => {
    if (on === wheelDetail) return;
    wheelDetail = on;
    detailMesh.geometry = bodyDetail(on);
    for (const { mesh, variant } of frontRims) mesh.geometry = variant(on);
    rearWheelSet.show(on);
    setWheelLayers(wheelMeshes, on);
    if (bodyShell === null || loadedShells.body === null) return;
    // a rebake reports only a change of state
    const was = bodyShown;
    rebaking = true;
    try {
      bodyShell.dispose();
      bodyShell = null;
      attachBody(loadedShells.body);
    } catch (error) {
      console.warn(`Shell ${bodyKey} could not be rebaked; keeping the procedural body`, error);
      if (linked) {
        cabShell?.dispose();
        cabShell = null;
      }
    } finally {
      rebaking = false;
    }
    if (bodyShown !== was) shells?.body.attached(bodyKey, bodyShown);
  };
  const attachBoth = (): void => {
    if (loadedShells.cab === null || loadedShells.body === null) return;
    attachCab(loadedShells.cab);
    try {
      attachBody(loadedShells.body);
    } catch (error) {
      cabShell?.dispose();
      cabShell = null;
      throw error;
    }
  };
  const cancelCab = shells?.cab.onLoaded(cabKey, (loaded) => {
    loadedShells.cab = loaded;
    if (linked) attachBoth();
    else attachCab(loaded);
  });
  const cancelBody = shells?.body.onLoaded(bodyKey, (loaded) => {
    loadedShells.body = loaded;
    if (linked) attachBoth();
    else attachBody(loaded);
  });

  let couplingGlb = false;
  let couplingParts: Applied[] | null = null;
  const showCoupling = (on: boolean): void => {
    const next = on && couplingParts !== null;
    if (next === couplingShown) return;
    for (const part of couplingParts ?? []) part.setEnabled(next);
    // small and mostly inside the housing: their shadow passes would buy nothing
    for (const mount of [boltMount, leverMount]) {
      for (const child of mount.children) child.castShadow = false;
    }
    couplingShown = next;
    chassisBox.geometry = chassisTwin.geometry = next
      ? chassisWithoutCoupling
      : chassisWithCoupling;
    couplingBox.visible = next;
    res.syncTwins();
    shells?.coupling?.attached(COUPLING_KEY, next);
  };
  const attachCoupling = (shell: CouplingShell): void => {
    const material = res.detailMaterial();
    const nodes = [
      [couplingMount, shell.mount, []],
      [couplingHead, shell.housing, [couplingBox]],
      [boltMount, shell.bolt, []],
      [leverMount, shell.lever, []],
    ] as const;
    const parts: Applied[] = [];
    try {
      for (const [mount, node, toAids] of nodes) {
        slotShell(node, []);
        parts.push(
          applyShell(
            mount,
            node,
            { toAids, remove: [], layer: PERSPECTIVE_LAYER },
            { material, enabled: false },
          ),
        );
      }
    } catch (error) {
      for (const part of parts) part.dispose();
      throw error;
    }
    couplingParts = parts;
    showCoupling(couplingGlb);
    res.setPbr(group);
  };
  const cancelCoupling = shells?.coupling?.onLoaded(COUPLING_KEY, attachCoupling);

  return {
    object: group,
    update(snapshot, switches) {
      placePose(group, snapshot.truck);
      const yaw = steerYaw(snapshot.roadWheelAngle, steerLimit);
      pivotRight.rotation.y = yaw;
      pivotLeft.rotation.y = yaw;
      odometer.advance(snapshot.step, snapshot.truck, yaw);
      rearWheelSet.roll(rollAngle(odometer.distance, TRUCK_WHEEL_RADIUS));
      // the discs are bodies of revolution: only the detailed rims show a roll
      const frontRoll = wheelDetail ? rollAngle(odometer.steered, TRUCK_WHEEL_RADIUS) : 0;
      for (const { mesh } of frontRims) mesh.rotation.z = frontRoll;
      // coupled, solo or without a parked trailer, the jaw is closed
      const open = snapshot.hitch?.jawOpen ?? false;
      boltMount.position.y = open ? BOLT_LIFT : 0;
      leverPivot.rotation.z = open ? LEVER_SWING : 0;
      // without a parked trailer the truck is coupled (or solo, where the angle is 0)
      couplingHead.rotation.y = slewHeadYaw(
        couplingHead.rotation.y,
        couplingHeadYaw(snapshot.hitch?.coupled ?? true, snapshot.couplingAngle),
        snapshot.time - headTime,
      );
      headTime = snapshot.time;
      res.updateLamps(snapshot, switches);
      res.syncBlobs();
    },
    setLook({ flags, grade, mode, shadow, lamps, lampLight, lampShadow }) {
      cabGlb = flags.cabGlb;
      vehicleGlb = flags.vehicleGlb;
      couplingGlb = flags.couplingGlb;
      setWheelDetail(flags.wheelDetail);
      cabShell?.setEnabled(cabOn());
      bodyShell?.setEnabled(bodyOn());
      showCoupling(couplingGlb);
      res.setGrade(grade.on);
      res.setSunShadow(shadow);
      res.setLamps(lamps);
      res.setLampLight(lampLight, lampShadow);
      res.setPbr(group, flags.pbr, mode, flags.vehicleWeathering);
      res.setNight(mode === 'night');
    },
    dispose() {
      cancelCab?.();
      cancelBody?.();
      cancelCoupling?.();
      cabShell?.dispose();
      bodyShell?.dispose();
      showCoupling(false);
      for (const part of couplingParts ?? []) part.dispose();
      res.dispose();
      schematic.dispose();
    },
  };
}

/**
 * With `swap` the trailer is the bare carrier of a swap body, a part of its own in every view
 * (`swap-body-visual.ts`): the sprung parts follow the chassis height, the wheels and axles stay. The
 * shell carries its axle and springs in its frame's mesh, so there they ride along.
 */
export function proceduralTrailer(
  spec: TrailerSpec,
  palette: ScenePalette,
  shells?: Shells<AnyTrailerShell>,
  env?: VehicleEnvironment,
  swap?: SwapParams,
): VehicleVisual {
  if (spec.joint === 'rigid') return proceduralRigidTrailer(spec, palette, shells, env);
  const frame = trailerFrame(spec);
  const {
    a,
    hw,
    track,
    deck,
    isBox,
    bodyHeight,
    underside,
    radius,
    axleZ,
    plateBottom,
    plateMid,
    kink,
  } = frame;
  const res = resources(palette, env);

  // Dolly frame: the turntable centre is the origin; eye and front axle are read as given.
  const armPath = (side: number): [Point3, Point3, Point3] => [
    [0, side * DRAWBAR_SPREAD, plateMid],
    [kink, side * DRAWBAR_SPREAD * (1 - kink / a.eye.x), plateMid],
    [a.eye.x, 0, a.eye.z],
  ];
  // the dolly's frame ends at the drawbar's hinge, at the bend
  const rearArm = (side: number): BufferGeometry => {
    const [start, bend] = armPath(side);
    return strut(start, bend, ARM_WIDTH, ARM_HEIGHT);
  };
  const frontArm = (side: number): BufferGeometry => {
    const [, bend, end] = armPath(side);
    return strut(bend, end, ARM_WIDTH, ARM_HEIGHT);
  };
  const eyeBlock = (): BufferGeometry =>
    box(
      [a.eye.x - EYE_BLOCK.back, a.eye.x + EYE_BLOCK.front],
      [-EYE_BLOCK.halfWidth, EYE_BLOCK.halfWidth],
      [a.eye.z - EYE_BLOCK.halfHeight, a.eye.z + EYE_BLOCK.halfHeight],
    );
  const axleBeam = (): BufferGeometry =>
    box(
      [a.frontAxle.x - AXLE_HALF_THICKNESS, a.frontAxle.x + AXLE_HALF_THICKNESS],
      [-track / 2, track / 2],
      axleZ,
    );
  // the post reaches into the beam by `sink`, so a raised chassis does not lift it off
  const turntable = (sink = 0): BufferGeometry[] => [
    new CylinderGeometry(PLATE_RADIUS, PLATE_RADIUS, PLATE_THICKNESS, WHEEL_SEGMENTS).translate(
      0,
      plateMid,
      0,
    ),
    box(
      [a.frontAxle.x - POST_HALF_WIDTH, a.frontAxle.x + POST_HALF_WIDTH],
      [-POST_HALF_WIDTH, POST_HALF_WIDTH],
      [axleZ[1] - sink, plateBottom],
    ),
  ];
  // the top-down token keeps the drawbar at rest; the perspective views draw it pitched
  const dollyChassis = [
    rearArm(-1),
    frontArm(-1),
    rearArm(1),
    frontArm(1),
    eyeBlock(),
    ...turntable(),
    axleBeam(),
  ];
  const dollyFrame = [
    rearArm(-1),
    rearArm(1),
    ...(swap === undefined ? [...turntable(), axleBeam()] : turntable(axleZ[1] - axleZ[0])),
  ];
  const drawbarParts = [frontArm(-1), frontArm(1), eyeBlock()];
  const dollyWheels = [-1, 1].map((side) =>
    wheelAt(radius, TRAILER_WHEEL_WIDTH, a.frontAxle.x, (side * track) / 2),
  );

  // Body frame: the effective rear axle is the origin.
  const rails = isBox
    ? [-1, 1].map((side) =>
        box(
          [a.rearX, a.frontX],
          [side * RAIL_HALF_GAP - RAIL_WIDTH / 2, side * RAIL_HALF_GAP + RAIL_WIDTH / 2],
          [underside, deck],
        ),
      )
    : [];
  const axleBeams = a.rearAxles.map((axle) =>
    box(
      [axle.x - AXLE_HALF_THICKNESS, axle.x + AXLE_HALF_THICKNESS],
      [-track / 2, track / 2],
      axleZ,
    ),
  );
  const bodyParts: BufferGeometry[] = [];
  if (isBox) {
    bodyParts.push(box([a.rearX, a.frontX], [-hw, hw], [deck, deck + bodyHeight]));
  } else {
    bodyParts.push(box([a.rearX, a.frontX], [-hw, hw], [underside, deck]));
    for (const side of [-1, 1]) {
      const [y0, y1] =
        side < 0 ? [-RAMP_GAP - RAMP_WIDTH, -RAMP_GAP] : [RAMP_GAP, RAMP_GAP + RAMP_WIDTH];
      bodyParts.push(
        box([a.rearX, a.rearX + RAMP_THICKNESS], [y0, y1], [deck, deck + RAMP_HEIGHT]),
      );
    }
  }
  const trailerWheels = a.rearAxles.flatMap((axle) =>
    [-1, 1].map((side) => wheelAt(radius, TRAILER_WHEEL_WIDTH, axle.x, (side * track) / 2)),
  );

  const chassisMaterial = res.material(palette.chassis);
  const bodyMaterial = res.material(palette.body);
  const wheelMaterial = res.material(palette.wheel);

  const dollyPlan = dollySchematic(palette, {
    frontAxleX: a.frontAxle.x,
    track,
    wheelRadius: radius,
    wheelWidth: TRAILER_WHEEL_WIDTH,
    ringRadius: PLATE_RADIUS,
    arms: [-1, 1].map((side) => armPath(side).map(([x, y]) => [x, y] as const)),
  });
  const trailerPlan = trailerSchematic(palette, {
    rearAxleXs: a.rearAxles.map((axle) => axle.x),
    track,
    wheelRadius: radius,
    wheelWidth: TRAILER_WHEEL_WIDTH,
    turntableX: a.turntable.x,
    ringRadius: PLATE_RADIUS,
    frontX: a.frontX,
  });

  const dollyRig = (on: boolean): BufferGeometry =>
    dollyDetail(
      radius,
      TRAILER_WHEEL_WIDTH,
      a.frontAxle.x,
      track,
      trailerLamps(spec, 'procedural'),
      on || swap !== undefined,
    );
  const dollyRims = dollyRig(false);
  const rigParams = {
    spec,
    halfWidth: hw,
    rearX: a.rearX,
    frontX: a.frontX,
    deck,
    underside,
    bodyTop: isBox ? deck + bodyHeight : deck,
    isBox,
    radius,
    track,
    wheelWidth: TRAILER_WHEEL_WIDTH,
    rearAxleXs: a.rearAxles.map((axle) => axle.x),
    axleTop: axleZ[1],
    shellDeck: TRAILER_LOOKS[spec.id].kind === 'low-loader' ? lowLoaderDeck(spec) : null,
    bareCarrier: swap !== undefined,
  };
  const trailerRig = trailerDetail({ ...rigParams, wheelDetail: false });
  // each attach bakes its own shell detail, for the wheels it shows
  trailerRig.shellGeometry?.dispose();
  let wheelDetail = false;
  const rigDetail = res.wheelVariants(
    trailerRig.geometry,
    () => trailerDetail({ ...rigParams, wheelDetail: true }).geometry,
  );
  const rimsDetail = res.wheelVariants(dollyRims, () => dollyRig(true));

  const dollyBlobs = [
    {
      ...bodyBlob(
        Math.min(0, a.eye.x),
        Math.max(0, a.eye.x),
        -DRAWBAR_SHADOW_HALF_WIDTH,
        DRAWBAR_SHADOW_HALF_WIDTH,
        DRAWBAR_SHADOW_ALPHA,
      ),
      squareness: 2,
    },
    ...[-1, 1].map((side) =>
      wheelBlob(radius, TRAILER_WHEEL_WIDTH, a.frontAxle.x, (side * track) / 2),
    ),
  ];
  const trailerBlobs = [
    bodyBlob(a.rearX, a.frontX, -hw, hw, BODY_SHADOW.alpha),
    ...a.rearAxles.flatMap((axle) =>
      [-1, 1].map((side) => wheelBlob(radius, TRAILER_WHEEL_WIDTH, axle.x, (side * track) / 2)),
    ),
  ];

  const dollyChassisMesh = res.mesh(merge(dollyChassis), chassisMaterial);
  dollyChassisMesh.layers.set(AIDS_LAYER);
  const dollyFrameMesh = res.mesh(merge(dollyFrame), chassisMaterial);
  const drawbarMesh = res.mesh(merge(drawbarParts), chassisMaterial);
  for (const mesh of [dollyFrameMesh, drawbarMesh]) mesh.layers.set(PERSPECTIVE_LAYER);
  const bodyMesh = res.mesh(merge(bodyParts), bodyMaterial);
  const swapBody = carriesSwapBody(spec);
  // a swap body is a part of its own in the perspective views; the box stays its top-down token
  if (swapBody) bodyMesh.layers.set(AIDS_LAYER);
  const frameMesh = res.mesh(
    merge(swap === undefined ? [...rails, ...axleBeams] : rails),
    chassisMaterial,
  );
  const detailMesh = res.detail(trailerRig.geometry);
  const rimsMesh = res.detail(dollyRims);
  const wheelMeshes = [
    res.mesh(merge(dollyWheels), wheelMaterial),
    res.mesh(merge(trailerWheels), wheelMaterial),
  ] as const;
  // the drawbar group sits in the dolly frame; its hinge pitches it about the lateral axis there
  const drawbar = new Group();
  drawbar.position.set(-kink, -plateMid, 0);
  drawbar.add(drawbarMesh);
  const hinge = new Group();
  hinge.name = HINGE_NAME;
  hinge.position.set(kink, plateMid, 0);
  hinge.add(drawbar);
  const dolly = new Group();
  dolly.add(
    res.shadow(blobShadow(dollyBlobs, SHADOW_HEIGHT)),
    dollyChassisMesh,
    dollyFrameMesh,
    wheelMeshes[0],
    dollyPlan.mesh,
    rimsMesh,
    hinge,
  );
  const trailer = new Group();
  const blobMesh = res.shadow(blobShadow(trailerBlobs, SHADOW_HEIGHT));
  const plateMesh = res.plate(trailerRig.plate);
  trailer.add(
    blobMesh,
    trailerPlan.mesh,
    bodyMesh,
    frameMesh,
    wheelMeshes[1],
    detailMesh,
    plateMesh,
  );
  const carrier =
    swap === undefined
      ? null
      : {
          swap,
          plan: carrierSchematic(palette, {
            rearX: a.rearX,
            frontX: a.frontX,
            width: swap.carrierWidth,
          }),
          beams: res.mesh(merge(axleBeams), chassisMaterial),
          dollyBeam: res.mesh(axleBeam(), chassisMaterial),
          rims: res.detail(
            merge(
              a.rearAxles.map((axle) => dollyDetail(radius, TRAILER_WHEEL_WIDTH, axle.x, track)),
            ),
          ),
          dollyRims: res.detail(dollyDetail(radius, TRAILER_WHEEL_WIDTH, a.frontAxle.x, track)),
          sprung: new Group(),
          dollySprung: new Group(),
        };
  // what rides on the springs; a trailer that keeps its height has no groups of its own for it
  const sprung = carrier?.sprung ?? trailer;
  const dollySprung = carrier?.dollySprung ?? dolly;
  if (carrier !== null) {
    bodyMesh.visible = false;
    carrier.dollyBeam.layers.set(PERSPECTIVE_LAYER);
    sprung.add(frameMesh, detailMesh, plateMesh);
    dollySprung.add(dollyFrameMesh, rimsMesh, hinge);
    trailer.add(carrier.plan.mesh, carrier.beams, carrier.rims, sprung);
    dolly.add(carrier.dollyBeam, carrier.dollyRims, dollySprung);
  }
  let shown = false;
  const night = nightPalette(palette);
  const nightChassis = res.material(night.chassis);
  trailer.add(
    res.twin(bodyMesh, res.material(night.body), () => shown || swapBody),
    res.twin(frameMesh, nightChassis, () => shown),
  );
  if (carrier !== null) trailer.add(res.twin(carrier.beams, nightChassis, () => shown));
  // the token never draws in perspective: the dolly frame and drawbar meshes, or the shell, do
  dolly.add(res.twin(dollyChassisMesh, nightChassis, () => true));
  setWeatherFrame(dolly, { axles: [a.frontAxle.x], wheelRadius: radius });
  setWeatherFrame(trailer, { axles: a.rearAxles.map((axle) => axle.x), wheelRadius: radius });
  const group = new Group();
  group.add(dolly, trailer);
  const trailerWheelSet = res.wheelSet(trailer, () =>
    detailedTrailerWheels({ ...rigParams, wheelDetail: true }),
  );
  const dollyWheelSet = res.wheelSet(dolly, () => [
    detailedDollyWheels(radius, TRAILER_WHEEL_WIDTH, a.frontAxle.x, track),
  ]);
  const trailerOdometer = createOdometer();
  const dollyOdometer = createOdometer();
  res.attachLampLights([trailerLampLight(spec)], sprung);
  const trailerGlow = res.markerGlow(
    trailerLamps(spec, 'procedural').lamps.filter((l) => l.part === 'trailer'),
  );
  if (trailerGlow !== null) trailer.add(trailerGlow);
  const dollyGlow = res.markerGlow(
    trailerLamps(spec, 'procedural').lamps.filter((l) => l.part === 'dolly'),
  );
  if (dollyGlow !== null) dolly.add(dollyGlow);

  type Applied = ReturnType<typeof applyShell>;
  /** The body, dolly and drawbar shells, applied. */
  let applied: readonly Applied[] | null = null;
  let vehicleGlb = true;
  let loaded: TrailerShell | null = null;
  const key = `${spec.id}-trailer`;
  /** The parts switch together or not at all; the shell counts as attached only while all show. */
  const showShell = (on: boolean, report = true): void => {
    if (applied === null || on === shown) return;
    const parts = applied;
    try {
      for (const part of parts) part.setEnabled(on);
    } catch (error) {
      console.warn(`Shell ${key} could not be switched; keeping the previous state`, error);
      try {
        for (const part of parts) part.setEnabled(shown);
      } catch (undoError) {
        console.warn(`Shell ${key} could not be restored`, undoError);
      }
      res.syncTwins();
      return;
    }
    shown = on;
    res.syncTwins();
    if (report) shells?.attached(key, on);
  };
  /** Bakes every part, switched off, for the wheels the look shows. */
  const bake = (shell: TrailerShell): void => {
    const shellLamps = trailerLamps(spec, 'shell').lamps;
    slotShell(
      shell.trailer,
      shellLamps.filter((l) => l.shell && l.part === 'trailer'),
    );
    slotShell(shell.dolly, []);
    slotShell(shell.drawbar, []);
    const material = res.detailMaterial();
    // a lafette's lamps and markings move to its frame; a low-loader's detail follows its deck
    // both start off, so a failure here leaves the groups as they were
    const rig = trailerDetail({ ...rigParams, wheelDetail });
    rig.geometry.dispose();
    let onBody: Applied;
    try {
      onBody = applyShell(
        sprung,
        shell.trailer,
        {
          toAids: [bodyMesh, frameMesh, ...(carrier === null ? [] : [carrier.beams])],
          remove: [detailMesh],
          detail: rig.shellGeometry ?? rigDetail(wheelDetail),
          layer: PERSPECTIVE_LAYER,
        },
        { material, enabled: false },
      );
    } finally {
      rig.shellGeometry?.dispose();
    }
    const parts = [onBody];
    try {
      // the dolly chassis token is top-down only already: the shells replace its perspective copies
      parts.push(
        applyShell(
          dollySprung,
          shell.dolly,
          {
            toAids: [],
            remove: [dollyFrameMesh, rimsMesh],
            detail: rimsDetail(wheelDetail),
            layer: PERSPECTIVE_LAYER,
          },
          { material, enabled: false },
        ),
      );
      parts.push(
        applyShell(
          drawbar,
          shell.drawbar,
          { toAids: [], remove: [drawbarMesh], layer: PERSPECTIVE_LAYER },
          { material, enabled: false },
        ),
      );
    } catch (error) {
      for (const part of parts) part.dispose();
      throw error;
    }
    applied = parts;
  };
  const attach = (shell: TrailerShell): void => {
    loaded = shell;
    bake(shell);
    showShell(vehicleGlb);
    res.setPbr(group);
  };
  const cancel = shells?.onLoaded(key, (shell) => {
    if (!isTurntableShell(shell)) throw new Error(`${key} has no dolly or drawbar`);
    attach(shell);
  });
  /** Swaps in the discs or the detailed wheels, and rebakes an attached shell's detail. */
  const setWheelDetail = (on: boolean): void => {
    if (on === wheelDetail) return;
    wheelDetail = on;
    detailMesh.geometry = rigDetail(on);
    rimsMesh.geometry = rimsDetail(on);
    trailerWheelSet.show(on);
    dollyWheelSet.show(on);
    setWheelLayers(wheelMeshes, on);
    for (const mesh of carrier === null ? [] : [carrier.rims, carrier.dollyRims])
      mesh.visible = !on;
    if (applied === null || loaded === null) return;
    // a rebake reports only a change of state
    const was = shown;
    for (const part of applied) part.dispose();
    applied = null;
    shown = false;
    try {
      bake(loaded);
      showShell(was, false);
    } catch (error) {
      console.warn(`Shell ${key} could not be rebaked; keeping the procedural trailer`, error);
    }
    res.syncTwins();
    if (shown !== was) shells?.attached(key, shown);
    res.setPbr(group);
  };

  return {
    object: group,
    update(snapshot, switches) {
      placePose(dolly, snapshot.dolly);
      placePose(trailer, snapshot.trailer);
      dollyOdometer.advance(snapshot.step, snapshot.dolly);
      trailerOdometer.advance(snapshot.step, snapshot.trailer);
      dollyWheelSet.roll(rollAngle(dollyOdometer.distance, radius));
      trailerWheelSet.roll(rollAngle(trailerOdometer.distance, radius));
      let lift = 0;
      if (carrier !== null) {
        const { heights } = carrier.swap;
        lift = heights[snapshot.swap?.height ?? 'ride'] - heights.ride;
        sprung.position.y = dollySprung.position.y = lift;
        carrier.plan.mesh.visible = snapshot.swap?.carried === false;
        carrier.dollyBeam.visible = !shown;
      }
      hinge.rotation.z = drawbarPitch(frame, (snapshot.hitch?.eyeHeight ?? a.eye.z) - lift);
      // uncoupled, nothing feeds its lamps
      if (snapshot.hitch?.coupled === false) res.updateLamps({ ...snapshot, control: PARKED }, DAY);
      else res.updateLamps(snapshot, switches);
      res.syncBlobs();
    },
    setLook({ flags, grade, mode, shadow, lamps, lampLight, lampShadow }) {
      vehicleGlb = flags.vehicleGlb;
      setWheelDetail(flags.wheelDetail);
      showShell(vehicleGlb);
      res.setGrade(grade.on);
      res.setSunShadow(shadow);
      res.setLamps(lamps);
      res.setLampLight(lampLight, lampShadow);
      res.setPbr(group, flags.pbr, mode, flags.vehicleWeathering);
      res.setNight(mode === 'night');
    },
    dispose() {
      cancel?.();
      showShell(false);
      for (const part of applied ?? []) part.dispose();
      res.dispose();
      dollyPlan.dispose();
      trailerPlan.dispose();
      carrier?.plan.dispose();
    },
  };
}

/**
 * A rigid-drawbar trailer: its drawbar is part of the body, so one group stands on the effective axle
 * and the eye height pitches the body, A-frame and wheels about it (`rigidPitch`). Its ground contact,
 * top-down token and marker pool stay level. Its shell is a body-frame mesh that pitches with them,
 * and a jockey wheel stowed while coupled and standing on the ground while not (`jockeyPose`).
 */
function proceduralRigidTrailer(
  spec: RigidTrailerSpec,
  palette: ScenePalette,
  shells?: Shells<AnyTrailerShell>,
  env?: VehicleEnvironment,
): VehicleVisual {
  const frame = rigidFrame(spec);
  const {
    a,
    hw,
    track,
    wheelWidth,
    deck,
    isBox,
    bodyHeight,
    underside,
    radius,
    axleZ,
    armSpread,
    armStart,
    armZ,
  } = frame;
  const res = resources(palette, env);

  // Body frame: the effective axle is the origin, and the A-frame narrows from the body front to the eye.
  const armPath = (side: number): [Point3, Point3] => [
    [armStart, side * armSpread, armZ],
    [a.eye.x, 0, a.eye.z],
  ];
  const aFrameParts = (): BufferGeometry[] => [
    ...[-1, 1].map((side) => strut(...armPath(side), ARM_WIDTH, ARM_HEIGHT)),
    box(
      [a.eye.x - EYE_BLOCK.back, a.eye.x + EYE_BLOCK.front],
      [-EYE_BLOCK.halfWidth, EYE_BLOCK.halfWidth],
      [a.eye.z - EYE_BLOCK.halfHeight, a.eye.z + EYE_BLOCK.halfHeight],
    ),
  ];
  const rails = isBox
    ? [-1, 1].map((side) =>
        box(
          [a.rearX, a.frontX],
          [side * RAIL_HALF_GAP - RAIL_WIDTH / 2, side * RAIL_HALF_GAP + RAIL_WIDTH / 2],
          [underside, deck],
        ),
      )
    : [];
  const axleBeams = a.rearAxles.map((axle) =>
    box(
      [axle.x - AXLE_HALF_THICKNESS, axle.x + AXLE_HALF_THICKNESS],
      [-track / 2, track / 2],
      axleZ,
    ),
  );
  const bodyParts: BufferGeometry[] = [];
  if (isBox) {
    bodyParts.push(box([a.rearX, a.frontX], [-hw, hw], [deck, deck + bodyHeight]));
  } else {
    bodyParts.push(box([a.rearX, a.frontX], [-hw, hw], [underside, deck]));
    for (const side of [-1, 1]) {
      const [y0, y1] =
        side < 0 ? [-RAMP_GAP - RAMP_WIDTH, -RAMP_GAP] : [RAMP_GAP, RAMP_GAP + RAMP_WIDTH];
      bodyParts.push(
        box([a.rearX, a.rearX + RAMP_THICKNESS], [y0, y1], [deck, deck + RAMP_HEIGHT]),
      );
    }
  }
  const wheels = a.rearAxles.flatMap((axle) =>
    [-1, 1].map((side) => wheelAt(radius, wheelWidth, axle.x, (side * track) / 2)),
  );

  const chassisMaterial = res.material(palette.chassis);
  const bodyMaterial = res.material(palette.body);
  const wheelMaterial = res.material(palette.wheel);

  const plan = rigidTrailerSchematic(palette, {
    rearAxleXs: a.rearAxles.map((axle) => axle.x),
    track,
    wheelRadius: radius,
    wheelWidth,
    arms: [-1, 1].map((side) => armPath(side).map(([x, y]) => [x, y] as const)),
  });

  const rigParams = {
    spec,
    halfWidth: hw,
    rearX: a.rearX,
    frontX: a.frontX,
    deck,
    underside,
    bodyTop: isBox ? deck + bodyHeight : deck,
    isBox,
    radius,
    track,
    wheelWidth,
    rearAxleXs: a.rearAxles.map((axle) => axle.x),
    axleTop: axleZ[1],
    shellDeck: null,
  };
  const rig = trailerDetail({ ...rigParams, wheelDetail: false });
  rig.shellGeometry?.dispose();
  const rigDetail = res.wheelVariants(
    rig.geometry,
    () => trailerDetail({ ...rigParams, wheelDetail: true }).geometry,
  );

  const blobs = [
    {
      ...bodyBlob(
        armStart,
        a.eye.x,
        -DRAWBAR_SHADOW_HALF_WIDTH,
        DRAWBAR_SHADOW_HALF_WIDTH,
        DRAWBAR_SHADOW_ALPHA,
      ),
      squareness: 2,
    },
    bodyBlob(a.rearX, a.frontX, -hw, hw, BODY_SHADOW.alpha),
    ...a.rearAxles.flatMap((axle) =>
      [-1, 1].map((side) => wheelBlob(radius, wheelWidth, axle.x, (side * track) / 2)),
    ),
  ];

  /**
   * The parts that pitch are perspective-only; each has a level top-down token on the aids layer
   * (`shelled` for good, so a night twin replaces it and it never draws in perspective).
   */
  const night = nightPalette(palette);
  const nightBody = res.material(night.body);
  const nightChassis = res.material(night.chassis);
  const tokens: Mesh[] = [];
  const part = (parts: BufferGeometry[], material: Material, twin?: Material): Mesh => {
    const pitched = res.mesh(merge(parts), material);
    pitched.layers.set(PERSPECTIVE_LAYER);
    const token = res.mesh(pitched.geometry, material);
    token.layers.set(AIDS_LAYER);
    tokens.push(token);
    if (twin !== undefined) tokens.push(res.twin(token, twin, () => true));
    return pitched;
  };
  const aFrameMesh = part(aFrameParts(), chassisMaterial, nightChassis);
  const bodyMesh = part(bodyParts, bodyMaterial, nightBody);
  const frameMesh = part([...rails, ...axleBeams], chassisMaterial, nightChassis);
  const wheelMesh = part(wheels, wheelMaterial);
  const detailMesh = res.detail(rig.geometry);

  // `body` is the body frame again, hung from the axle so that `tilt` pitches about it
  const body = new Group();
  body.position.y = -radius;
  body.add(aFrameMesh, bodyMesh, frameMesh, wheelMesh, detailMesh, res.plate(rig.plate));
  const wheelSet = res.wheelSet(body, () =>
    detailedTrailerWheels({ ...rigParams, wheelDetail: true }),
  );
  const odometer = createOdometer();
  const tilt = new Group();
  tilt.name = TILT_NAME;
  tilt.position.y = radius;
  tilt.add(body);
  const trailer = new Group();
  trailer.add(res.shadow(blobShadow(blobs, SHADOW_HEIGHT)), plan.mesh, ...tokens, tilt);
  setWeatherFrame(body, { axles: a.rearAxles.map((axle) => axle.x), wheelRadius: radius });
  // the jockey shells are authored in the body frame: `jockeyTube` and `jockeySlide` undo the clamp's offset
  const pivot = jockeyPivot(frame);
  const jockeyMount = new Group();
  jockeyMount.name = JOCKEY_NAME;
  jockeyMount.position.set(pivot.x, pivot.z, -pivot.y);
  const jockeyTube = new Group();
  jockeyTube.position.set(-pivot.x, -pivot.z, pivot.y);
  const jockeySlide = new Group();
  jockeySlide.position.copy(jockeyTube.position);
  jockeyMount.add(jockeyTube, jockeySlide);
  body.add(jockeyMount);
  res.attachLampLights([trailerLampLight(spec)], body);
  const glow = res.markerGlow(trailerLamps(spec, 'procedural').lamps);
  if (glow !== null) trailer.add(glow);

  let wheelDetail = false;
  const group = new Group();
  group.add(trailer);

  // the shell replaces the pitched body, frame and A-frame, carries the procedural detail and adds the jockey wheel
  type Applied = ReturnType<typeof applyShell>;
  let applied: Applied[] | null = null;
  let loaded: RigidTrailerShell | null = null;
  let shown = false;
  let vehicleGlb = true;
  const key = `${spec.id}-trailer`;
  /** The parts switch together or not at all. */
  const showShell = (on: boolean, report = true): void => {
    if (applied === null || on === shown) return;
    const parts = applied;
    try {
      for (const part of parts) part.setEnabled(on);
    } catch (error) {
      console.warn(`Shell ${key} could not be switched; keeping the previous state`, error);
      try {
        for (const part of parts) part.setEnabled(shown);
      } catch (undoError) {
        console.warn(`Shell ${key} could not be restored`, undoError);
      }
      return;
    }
    shown = on;
    if (report) shells?.attached(key, on);
  };
  const bake = (shell: RigidTrailerShell): void => {
    slotShell(shell.trailer, []);
    slotShell(shell.jockey, []);
    slotShell(shell.jockeyLeg, []);
    const material = res.detailMaterial();
    const parts = [
      applyShell(
        body,
        shell.trailer,
        {
          toAids: [],
          remove: [aFrameMesh, bodyMesh, frameMesh, detailMesh],
          detail: rigDetail(wheelDetail),
          layer: PERSPECTIVE_LAYER,
        },
        { material, enabled: false },
      ),
    ];
    try {
      for (const [group, part] of [
        [jockeyTube, shell.jockey],
        [jockeySlide, shell.jockeyLeg],
      ] as const) {
        parts.push(
          applyShell(
            group,
            part,
            { toAids: [], remove: [], layer: PERSPECTIVE_LAYER },
            { material, enabled: false },
          ),
        );
      }
    } catch (error) {
      for (const part of parts) part.dispose();
      throw error;
    }
    applied = parts;
  };
  const cancel = shells?.onLoaded(key, (shell) => {
    if (isTurntableShell(shell)) throw new Error(`${key} is a rigid trailer's, yet has a dolly`);
    loaded = shell;
    bake(loaded);
    showShell(vehicleGlb);
    res.setPbr(group);
  });

  const setWheelDetail = (on: boolean): void => {
    if (on === wheelDetail) return;
    wheelDetail = on;
    detailMesh.geometry = rigDetail(on);
    // the detailed wheels replace the discs in perspective; the level token keeps the top-down ones
    wheelMesh.visible = !on;
    wheelSet.show(on);
    if (applied === null || loaded === null) return;
    const was = shown;
    for (const part of applied) part.dispose();
    applied = null;
    shown = false;
    try {
      bake(loaded);
      showShell(was, false);
    } catch (error) {
      console.warn(`Shell ${key} could not be rebaked; keeping the procedural trailer`, error);
    }
    if (shown !== was) shells?.attached(key, shown);
    res.setPbr(group);
  };

  return {
    object: group,
    update(snapshot, switches) {
      placePose(trailer, snapshot.trailer);
      odometer.advance(snapshot.step, snapshot.trailer);
      wheelSet.roll(rollAngle(odometer.distance, radius));
      const eyeHeight = snapshot.hitch?.eyeHeight ?? a.eye.z;
      tilt.rotation.z = rigidPitch(frame, eyeHeight);
      const jockey = jockeyPose(frame, snapshot.hitch?.coupled ?? true, eyeHeight);
      jockeyMount.rotation.z = jockey.swing;
      jockeySlide.position.set(-pivot.x, jockey.slide - pivot.z, pivot.y);
      // uncoupled, nothing feeds its lamps
      if (snapshot.hitch?.coupled === false) res.updateLamps({ ...snapshot, control: PARKED }, DAY);
      else res.updateLamps(snapshot, switches);
      res.syncBlobs();
    },
    setLook({ flags, grade, mode, shadow, lamps, lampLight, lampShadow }) {
      vehicleGlb = flags.vehicleGlb;
      setWheelDetail(flags.wheelDetail);
      showShell(vehicleGlb);
      res.setGrade(grade.on);
      res.setSunShadow(shadow);
      res.setLamps(lamps);
      res.setLampLight(lampLight, lampShadow);
      res.setPbr(group, flags.pbr, mode, flags.vehicleWeathering);
      res.setNight(mode === 'night');
    },
    dispose() {
      cancel?.();
      showShell(false);
      for (const part of applied ?? []) part.dispose();
      res.dispose();
      plan.dispose();
    },
  };
}
