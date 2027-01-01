export type Vec2 = { readonly x: number; readonly y: number };
export type Pose2 = { readonly x: number; readonly y: number; readonly heading: number };
export type Gear = 'P' | 'R' | 'N' | 'D';
/** The walk-round steps at the coupling before and after it closes (`checklist.ts`); uncoupling is `uncouple`. */
export const HITCH_TASKS = ['open', 'height', 'check', 'connect'] as const;
export type HitchTask = (typeof HITCH_TASKS)[number];
/** The step the coupling button and U take next. */
export type HitchStep = HitchTask | 'uncouple';
/** Towed off with the indicator pin not checked, or with the lines not connected. */
export const COUPLING_FAULTS = ['unchecked', 'unconnected'] as const;
export type CouplingFault = (typeof COUPLING_FAULTS)[number];
export type CouplingFaults = Readonly<Record<CouplingFault, number>>;
/** The steps of picking up and setting down a swap body. */
export const SWAP_TASKS = [
  'lower',
  'raise',
  'lock',
  'unlock',
  'legsUp',
  'legsDown',
  'level',
] as const;
export type SwapTask = (typeof SWAP_TASKS)[number];
/** Pulled off with the locks open, the legs down or not at ride height. */
export const SWAP_FAULTS = ['unlocked', 'legsDown', 'notLevel'] as const;
export type SwapFault = (typeof SWAP_FAULTS)[number];
export type SwapFaults = Readonly<Record<SwapFault, number>>;
export type SwapStrike = 'notLowered' | 'offCentre' | 'leg' | 'hardStop';
export type ChassisHeight = 'low' | 'ride' | 'high';
/** A swap body and the trailer that carries it: metres, radians. */
export type SwapParams = {
  readonly length: number;
  readonly width: number;
  /** The unladen trailer, against the legs. */
  readonly carrierWidth: number;
  /** Clear between the left and right legs; the legs stand outside `width`. */
  readonly legGap: number;
  /** From either body end to the centres of its legs. */
  readonly legInset: number;
  /** The side of a leg's square section. */
  readonly legSize: number;
  /** The underside above the road, standing on the legs. */
  readonly standHeight: number;
  /** The trailer's frame above the road. */
  readonly heights: Readonly<Record<ChassisHeight, number>>;
  /** Either side of the body's axis, how far off the trailer's rear may enter. */
  readonly capture: number;
  /** The most the headings may differ as it enters. */
  readonly captureAngle: number;
  /** From the body's front end, the length over which `capture` narrows to `play`. */
  readonly funnel: number;
  /** Either side, the room the centring guide has in the guide tunnel. */
  readonly play: number;
};
/** steer: target wheel position, −1 full right … 1 full left; lever: 0 … 1 of the speed cap. */
export type ControlVector = {
  readonly steer: number;
  readonly lever: number;
  readonly brake: boolean;
  readonly gear: Gear;
  /** Takes the lines off and opens the coupling on this step: a stopped truck leaves the trailer it coupled to. Absent otherwise. */
  readonly uncouple?: true;
  /** Does this walk-round or swap-body step on this step, at a standstill. Absent otherwise. */
  readonly task?: HitchTask | SwapTask;
};
export type BodyId = 'truck' | 'drawbar' | 'trailer';
export type BlockReason = 'coupling' | 'turntable' | 'contact';
export type Obb = {
  readonly cx: number;
  readonly cy: number;
  readonly halfLength: number; // along heading
  readonly halfWidth: number;
  readonly heading: number;
};
export type BodyFootprint = { readonly body: BodyId; readonly obb: Obb };
/** The drawbar eye meeting the coupling where it cannot enter: above or below the funnel mouth, or the jaw shut. */
export type Strike = 'eyeHigh' | 'eyeLow' | 'jawClosed';
/** `obstacleId` 'self': truck against trailer body. `point` is where the boxes overlap, on the ground. */
export type SimContact = {
  readonly body: BodyId;
  readonly obstacleId: string;
  readonly point: Vec2;
  /** The eye struck the coupling. */
  readonly strike?: Strike;
  /** The trailer or truck struck the swap body. */
  readonly swapStrike?: SwapStrike;
  /** The bodies touch only soft obstacles (`Obstacle.soft`): every one of them, `obstacleId` first. */
  readonly soft?: readonly string[];
  /** `obstacleId` is a dock (`Obstacle.dock`) that `body` meets with its rear end, and the bodies touch nothing harder. */
  readonly dock?: true;
};
/** A hard contact, where there is one, before a dock, before a soft one. */
export type ContactQuery = (bodies: readonly BodyFootprint[]) => SimContact | null;
/** The automatic coupling's funnel as it catches a drawbar eye (`resolveCoupling`), in the truck's frame: metres, radians. */
export type JawCatch = {
  /** Either side of the jaw's axis, how far off the eye's centre may enter the mouth; the funnel narrows to the pin. */
  readonly width: number;
  /** The most the truck's heading may differ from the drawbar's once coupled; an eye enters the mouth `yaw` per metre off the axis inside it. */
  readonly angle: number;
  /** Per metre off the axis, how far the near wall swings the drawbar guiding the eye onto it, rad/m. */
  readonly yaw: number;
  /** The most the headings may differ as an eye enters beyond `play` off the axis away from the turntable's side: the far wall jams a steeper drawbar. */
  readonly farAngle: number;
  /** Either side of the axis, how far off the eye's centre the pin takes it: there it meets no wall. */
  readonly play: number;
  /** From the mouth to the pin, along the jaw. */
  readonly depth: number;
  /** Closed, how far behind the pin the jaw stops the eye's centre. */
  readonly closedDepth: number;
  /** The jaw's centre above the road. */
  readonly height: number;
  /** Above and below `height`, how far off the eye's centre may enter the mouth. */
  readonly rise: number;
  /** The drawbar behind the eye that enters the funnel, as wide as the eye: the frame end stands clear of it. */
  readonly shank: number;
  /** Across the eye ring. */
  readonly eyeWidth: number;
  /** Above and below its parked height, how far the drawbar's height adjuster sets the eye. */
  readonly eyeRange: number;
};
/** A trailer standing uncoupled: its drawbar eye, the drawbar's heading toward it, and the turntable angle (drawbar − trailer heading). */
export type ParkedTrailer = {
  readonly eye: Vec2;
  readonly heading: number;
  readonly turntable: number;
  /** The eye above the road; absent, at the jaw's height. */
  readonly eyeHeight?: number;
};
export type StartState = {
  readonly truck: Pose2;
  readonly couplingAngle?: number;
  readonly turntableAngle?: number;
  /** The truck starts uncoupled from this trailer, its jaw open unless `jawOpen` is false; ignored solo. */
  readonly parked?: {
    readonly trailer: ParkedTrailer;
    readonly jaw: JawCatch;
    readonly jawOpen?: boolean;
  };
  /** The run has a swap body: standing with its rear-end centre at `body`, or carried where null. */
  readonly swap?: { readonly params: SwapParams; readonly body: Pose2 | null };
};
/** Present exactly in a run that starts with `StartState.swap`. */
export type SwapState = {
  /** The body's rear-end centre and heading. */
  readonly body: Pose2;
  readonly carried: boolean;
  /** The trailer is under the standing body. */
  readonly under: boolean;
  /** The trailer is against the front stop. */
  readonly seated: boolean;
  readonly height: ChassisHeight;
  readonly locked: boolean;
  readonly legsDown: boolean;
  /** Metres from the body's front end to the trailer's rear; 0 while carried or under. */
  readonly clear: number;
  /** What was struck, while that blocks the truck. */
  readonly strike: SwapStrike | null;
  /** The step the sequence waits for; null while there is none. */
  readonly next: SwapTask | null;
  /** The skipped steps the run drove off with. */
  readonly faults: SwapFaults;
};
/** Present exactly in a run that starts with a parked trailer. */
export type HitchState = {
  readonly coupled: boolean;
  /** The drawbar eye; coupled, the coupling point. */
  readonly eye: Vec2;
  /** The eye above the road: coupled, and once uncoupled, the jaw's height. */
  readonly eyeHeight: number;
  /** Open, the jaw takes an eye; coupled, it is closed on one. */
  readonly jawOpen: boolean;
  /** What the eye struck, while that blocks the truck. */
  readonly strike: Strike | null;
  /** The fastest a coupling closed at (m/s), axially: the jaw's approach along the drawbar; null before the first. */
  readonly couplingSpeed: number | null;
  /** Coupled: the indicator pin was checked since the jaw closed. */
  readonly checked: boolean;
  /** Coupled: air, electrics and EBS are on and the trailer's parking brake is released. */
  readonly connected: boolean;
  /** The step the checklist waits for; null while there is none (uncoupled, ready to back on). */
  readonly next: HitchStep | null;
  /** The steps the run skipped so far, counted each time the coupled truck first pulled forward without them. */
  readonly faults: CouplingFaults;
};
/**
 * Solo, `dolly`, `trailer` and `trailerRear` describe the truck as the rear body (`joints`) and both angles stay 0.
 * Uncoupled (`hitch`), they describe the parked trailer, and `couplingAngle` is the truck's heading against the drawbar's.
 */
export type SimSnapshot = {
  readonly step: number;
  readonly time: number;
  readonly truck: Pose2;
  readonly coupling: Vec2;
  readonly dolly: Pose2;
  readonly trailer: Pose2;
  readonly trailerRear: Vec2;
  readonly couplingAngle: number;
  readonly turntableAngle: number;
  readonly steer: number;
  readonly roadWheelAngle: number;
  readonly speed: number;
  readonly control: ControlVector;
  readonly blocked: BlockReason | null;
  /** The touching body and contact point while `blocked` is 'contact'; `self`: truck against trailer. */
  readonly contact: {
    readonly body: BodyId;
    readonly point: Vec2;
    readonly self: boolean;
  } | null;
  readonly contacts: number;
  /** Of `contacts`, the soft obstacles touched, each once a run; absent while none. */
  readonly softContacts?: number;
  readonly jackknifes: number;
  readonly directionChanges: number;
  readonly hitch?: HitchState;
  readonly swap?: SwapState;
};
export type Simulation = {
  step(control: ControlVector): SimSnapshot;
  snapshot(): SimSnapshot;
};
export type InputChange = { readonly step: number; readonly control: ControlVector };

/**
 * Predicted ground paths at constant target steer: the two corners of the leading end, sampled
 * together, so `left[k]` and `right[k]` lie on one cross-section. They stop where the simulation would block.
 */
export type Prediction = {
  /** The rear end when reversing (the trailer's, solo the truck's), the truck's front when driving forward; null when nothing is predicted. */
  readonly lead: 'trailer' | 'truck' | null;
  readonly left: readonly Vec2[];
  readonly right: readonly Vec2[];
  /** `dock`: the rear end meets a dock slowly enough to stop there without a contact (`DOCK_SPEED`). */
  readonly blocked: BlockReason | 'dock' | null;
  /** Path length (m) travelled before the block; null when not blocked. */
  readonly blockedAt: number | null;
};
