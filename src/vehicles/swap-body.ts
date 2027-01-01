import type { ChassisHeight, SwapParams } from '../contracts/sim';
import type { Param, TrailerId } from '../contracts/vehicle';
import { SOURCES, estimate, sourced } from './sources';

/**
 * A swap body and the trailer that carries it: mm and degrees. Kept off `TrailerSpec`, whose resolved
 * parameters every stored run's fingerprint hashes.
 */
export type SwapBodySpec = {
  readonly trailerId: TrailerId;
  readonly name: string;
  readonly length: Param;
  readonly width: Param;
  readonly standHeight: Param; // underside above the road, standing on the legs
  readonly legSpacing: Param; // front to rear leg centres
  readonly legGap: Param; // clear between the left and right legs
  readonly legSize: Param; // square standing tube
  readonly carrierWidth: Param; // the unladen trailer
  readonly heights: Readonly<Record<ChassisHeight, Param>>; // trailer frame above the road
  readonly guideWidth: Param; // the trailer's centring guide
  readonly tunnelWidth: Param; // the guide tunnel under the body
  readonly capture: Param; // either side of the axis
  readonly captureAngle: Param;
  readonly funnel: Param;
};

const gameplay = 'gameplay window, far looser than the hardware';

export const swapBodies: readonly SwapBodySpec[] = [
  {
    trailerId: 'krone-azw-18',
    name: 'Krone AZW 18 swap body',
    length: sourced(7450, SOURCES.DPD),
    width: sourced(2550, SOURCES.DPD),
    standHeight: estimate(
      1270,
      'sources disagree: 1,270 (SOURCES.DPD), 1,320 (DIN EN 284 A2 legs in SOURCES.JOST and SOURCES.WIHAG), 1,220 to 1,320 (SOURCES.K); taken within the range of the carrier datasheet',
    ),
    legSpacing: sourced(5523, SOURCES.JOST),
    legGap: sourced(2640, SOURCES.WIHAG),
    legSize: sourced(100, SOURCES.JOST),
    carrierWidth: estimate(
      2440,
      'scaled from the front view of the datasheet drawing (SOURCES.K) against its 2,259 and 2,040 dimensions, without the parts that reach further out',
    ),
    heights: {
      low: sourced(1190, SOURCES.K),
      ride: sourced(1255, SOURCES.K),
      high: sourced(1370, SOURCES.K),
    },
    guideWidth: sourced(590, SOURCES.K),
    tunnelWidth: estimate(600, 'DIN EN 284 guide tunnel as commonly quoted; no source read'),
    capture: estimate(150, gameplay),
    captureAngle: estimate(8, gameplay),
    funnel: estimate(900, 'gameplay: narrows the window and ends just before the front legs'),
  },
];

const m = (p: Param): number => p.value / 1000;

/** Null where the trailer carries no swap body. */
export function swapParamsOf(id: TrailerId): SwapParams | null {
  const s = swapBodies.find((b) => b.trailerId === id);
  if (s === undefined) return null;
  return {
    length: m(s.length),
    width: m(s.width),
    carrierWidth: m(s.carrierWidth),
    legGap: m(s.legGap),
    legInset: (m(s.length) - m(s.legSpacing)) / 2,
    legSize: m(s.legSize),
    standHeight: m(s.standHeight),
    heights: { low: m(s.heights.low), ride: m(s.heights.ride), high: m(s.heights.high) },
    capture: m(s.capture),
    captureAngle: (s.captureAngle.value * Math.PI) / 180,
    funnel: m(s.funnel),
    play: (m(s.tunnelWidth) - m(s.guideWidth)) / 2,
  };
}
