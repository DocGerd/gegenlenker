// Data in mm, degrees, turns per second.
export type ParamStatus = 'sourced' | 'estimate';
export type Param = {
  readonly value: number;
  readonly status: ParamStatus;
  readonly source: string; // URL if sourced, basis if estimated
};
export const TRUCK_IDS = [
  'man-le-18-280',
  'arocs-1835-ak',
  'man-tgm-18-290-gkw',
  'man-tgm-18-290-mzgw',
] as const;
export const TRAILER_IDS = [
  'krone-azw-18',
  'hueffermann-hpa-24-81-l',
  'avs-dw-50-de-15',
  'kaeser-m42-thw',
] as const;
export type TruckId = (typeof TRUCK_IDS)[number];
export type TrailerId = (typeof TRAILER_IDS)[number];
/** Perspective-only detail, millimetres. */
export type MudflapSpec = {
  readonly gap: Param; // behind the tyre
  readonly clearance: Param; // lower edge above the road
  readonly height: Param;
};
export type TailLampSpec = {
  readonly inset: Param; // outer edge to body side
  readonly width: Param;
  readonly sill: Param; // lower edge from the reference face, negative below it
  readonly height: Param;
};
export type TruckBody = 'platform' | 'tipper' | 'box';
export type TrailerBody = 'box' | 'low-loader' | 'light-mast' | 'compressor';
export type TruckSpec = {
  readonly id: TruckId;
  readonly name: string;
  readonly body: TruckBody;
  readonly wheelbase: Param;
  readonly frontOverhang: Param; // front axle → bumper
  readonly rearOverhang: Param; // rear axle → rear end
  readonly length?: Param;
  readonly width: Param;
  readonly frontTrack: Param;
  readonly rearTrack: Param;
  readonly couplingOffset: Param; // rear axle → coupling pin, rearward
  /** The automatic coupling: funnel mouth, its lip to the pin, the angle cap and the jaw height. */
  readonly coupling: {
    readonly mouthWidth: Param;
    readonly mouthHeight: Param;
    readonly mouthToPin: Param; // funnel lip → pin, along the jaw
    readonly catchAngle: Param;
    readonly friction: Param; // μ of the greased jaw wall on the eye; its angle atan(μ) is the margin inside the wall's limit
    readonly pinPlay: Param; // radial play of the pin in the drawbar eye's bore
    readonly height: Param; // jaw centre above the road
  };
  readonly turningRadius: Param; // outer front wheel, full lock
  readonly frameTop: Param; // chassis top and floor of cab and body, above the road
  readonly bodyTop: Param; // load body top above the road
  readonly eye: {
    readonly height: Param;
    readonly behindBumper: Param;
    readonly leftOfCentre: Param;
  };
  readonly mirror: {
    readonly lateral: Param; // pivot from centreline
    readonly glassOutboard: Param;
    readonly behindBumper: Param;
    readonly height: Param;
    readonly wideBelow: Param; // class IV glass below the class II pivot
  };
  readonly steering: { readonly lockToLockTurns: Param; readonly maxRate: Param };
  readonly cab: {
    readonly height: Param; // roof above the road
    readonly windscreenInset: Param; // glass edge to cab side
    readonly glassSill: Param; // above the frame top
    readonly glassHeight: Param;
    readonly sideGlassSetback: Param; // from the cab front
    readonly sideGlassLength: Param;
    /** The side glass's lower edge above the frame top, at its rear and front ends; it drops `dip` more over its front `dipLength`, by the mirror. */
    readonly sideSill: {
      readonly rear: Param;
      readonly front: Param;
      readonly dip: Param;
      readonly dipLength: Param;
    };
    readonly armrestUnderSill: Param; // door armrest top under the side glass's lower edge at the eye
    readonly grilleWidth: Param;
    readonly grilleSill: Param;
    readonly grilleHeight: Param;
    readonly headlampInset: Param; // outer edge to cab side
    readonly headlampWidth: Param;
    readonly lampSill: Param; // from the frame top, negative below it
    readonly lampHeight: Param;
  };
  readonly bumperInset: Param; // bumper end to cab side
  readonly tailLamp: TailLampSpec; // sill from the frame top
  readonly mudflap: MudflapSpec;
};
type TrailerBase = {
  readonly id: TrailerId;
  readonly name: string;
  readonly body: TrailerBody;
  /** The drawbar eye (ISO 8755 / DIN 74054). */
  readonly eye: {
    readonly bore: Param;
    readonly thickness: Param;
    readonly width: Param; // across the eye ring
    readonly heightRange: Param; // vertical adjustment of the drawbar, ± about its rest height
    readonly shank: Param; // drawbar tip behind the eye that enters the funnel
  };
  readonly rearAxleCount: Param;
  readonly rearAxleSpacing?: Param;
  readonly lengthToEye?: Param;
  readonly width: Param;
  readonly track: Param;
  readonly deckHeight: Param;
  readonly rampHeight?: Param; // folded loading ramps' top above the road; low-loaders only
  readonly swapBodyHeight?: Param; // above the deck; box bodies only
  readonly housingHeight?: Param; // housing top above the road (mast stowed); light-mast and compressor bodies only
  readonly housingWidth?: Param; // across the housing walls, where the wheels stand outboard of it; light-mast only
  readonly mudguardLength?: Param; // over each outboard wheel, the only part out to `width`; with `housingWidth` only
  readonly mudguardHeight?: Param; // their top above the road, which the sight check reads; with `housingWidth` only
  readonly couplingLimit: Param;
  readonly underrunGuard: {
    readonly depth: Param;
    readonly inset: Param; // bar end to body side
    readonly lowerEdge: Param; // above the road
    readonly height: Param;
    readonly strutOffset: Param; // centreline to inner strut edge
    readonly strutWidth: Param;
  };
  readonly tailLamp: TailLampSpec; // sill from the deck
  readonly mudflap: MudflapSpec;
};
/** The drawbar turns on a turntable ahead of the rear axle group. */
export type TurntableTrailerSpec = TrailerBase & {
  readonly joint: 'turntable';
  readonly drawbar: Param; // eye → turntable centre
  readonly wheelbase: Param; // turntable → effective rear axle
  readonly frontOverhang: Param; // turntable → body front
  readonly rearOverhang: Param; // effective rear axle → body rear
  readonly turntableLimit: Param;
};
/** The drawbar is fixed to the body, which turns about its effective axle (the centre of the axle group). */
export type RigidTrailerSpec = TrailerBase & {
  readonly joint: 'rigid';
  readonly drawbar: Param; // eye → effective axle: the theoretical drawbar length (UN R55)
  readonly frontOverhang: Param; // effective axle → body front
  readonly rearOverhang: Param; // effective axle → body rear
};
export type TrailerSpec = TurntableTrailerSpec | RigidTrailerSpec;
/** Metres and radians; distances positive; steerRate in steer units (−1…1) per second. */
export type TruckParams = {
  readonly wheelbase: number;
  readonly couplingOffset: number;
  readonly maxRoadWheelAngle: number;
  readonly steerRate: number;
  readonly frontTrack: number;
  readonly truckFront: number; // rear axle → bumper
  readonly truckRear: number; // rear axle → rear end
  readonly truckWidth: number;
};
/**
 * A body narrower than `trailerWidth`, standing between its wheels: only the mudguards over the axle
 * group, `guardLength` centred on the effective axle, reach `trailerWidth`. Absent for a full-width body.
 */
export type TrailerHousing = { readonly width: number; readonly guardLength: number };
/** The keys keep their order, which the data fingerprint hashes. */
export type TurntableTrailerParams = {
  readonly drawbar: number;
  readonly trailerWheelbase: number;
  readonly trailerFrontOverhang: number;
  readonly trailerRearOverhang: number;
  readonly trailerWidth: number;
  readonly couplingLimit: number;
  readonly turntableLimit: number;
  readonly trailerHousing?: TrailerHousing;
};
/** `drawbar` runs to the effective axle, and the trailer's heading is the drawbar's. */
export type RigidTrailerParams = {
  readonly drawbar: number;
  readonly trailerFrontOverhang: number;
  readonly trailerRearOverhang: number;
  readonly trailerWidth: number;
  readonly couplingLimit: number;
  readonly trailerHousing?: TrailerHousing;
};
export type TrailerParams = TurntableTrailerParams | RigidTrailerParams;
export type TurntableVehicleParams = TruckParams & TurntableTrailerParams;
export type RigidVehicleParams = TruckParams & RigidTrailerParams;
/** A truck with its drawbar trailer. */
export type VehicleParams = TurntableVehicleParams | RigidVehicleParams;
/** What a run drives: a truck with its trailer, or the truck alone (solo). */
export type RigParams = VehicleParams | TruckParams;
export const hasTrailer = (p: RigParams): p is VehicleParams => 'drawbar' in p;
export const hasTurntable = (p: RigParams): p is TurntableVehicleParams => 'turntableLimit' in p;
/** From the bumper to the body rear, straight. */
export const rigReach = (p: VehicleParams): number =>
  p.truckFront +
  p.couplingOffset +
  p.drawbar +
  (hasTurntable(p) ? p.trailerWheelbase : 0) +
  p.trailerRearOverhang;
/** A mirror on the truck, named by the mount its camera sits at. */
export type MirrorId = 'mirrorLeft' | 'mirrorRight' | 'wideLeft' | 'wideRight' | 'front' | 'close';
export type Vec3 = { readonly x: number; readonly y: number; readonly z: number };
/** Truck body frame, metres. */
export type TruckAnchors = {
  readonly frontAxle: Vec3;
  readonly rearAxle: Vec3;
  readonly coupling: Vec3;
  readonly eye: Vec3;
  readonly mirrorLeft: Vec3;
  readonly mirrorRight: Vec3;
  /** The class IV mirrors, below the class II ones. */
  readonly wideLeft: Vec3;
  readonly wideRight: Vec3;
  readonly frontX: number;
  readonly rearX: number;
};
/** Anchors every trailer has, in the trailer body frame (the effective rear axle is the origin). */
type TrailerBodyAnchors = {
  readonly rearAxles: readonly Vec3[];
  readonly frontX: number;
  readonly rearX: number;
};
/** `eye` and `frontAxle` in the dolly frame (the turntable centre is the origin); the rest in the body frame. */
export type TurntableTrailerAnchors = TrailerBodyAnchors & {
  readonly joint: 'turntable';
  readonly eye: Vec3;
  readonly frontAxle: Vec3;
  readonly turntable: Vec3;
};
/** Everything in the body frame: the drawbar is fixed to the body, so `eye` is a body anchor too. */
export type RigidTrailerAnchors = TrailerBodyAnchors & {
  readonly joint: 'rigid';
  readonly eye: Vec3;
};
export type TrailerAnchors = TurntableTrailerAnchors | RigidTrailerAnchors;
