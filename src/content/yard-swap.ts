import type { Role } from '../contracts/exercise';
import type { Layout } from '../contracts/layout';
import type { Pose2, StartState } from '../contracts/sim';
import type { TrailerSpec } from '../contracts/vehicle';
import { swapParamsOf } from '../vehicles/swap-body';

/**
 * Metres from the start lane to the body's, to the left: nearer, the body stands in the way of plain driving
 * along the lane; further, the rig needs more of the yard to come round onto the body's.
 */
const ASIDE = 6;
const REAR_X = 8;

/** Where the body stands in the free yard of `layout`: behind the start and beside its lane, its approach lane running east. */
export const yardSwapBody = ({ start }: Layout): Pose2 => ({
  x: REAR_X,
  y: start.y + ASIDE,
  heading: 0,
});

/** The swap body a driver finds standing in a free yard when the trailer behind the truck carries one. */
export function yardSwap(
  layout: Layout,
  trailer: TrailerSpec | null,
  role: Role,
): StartState['swap'] {
  if (trailer === null || role !== 'driver') return undefined;
  const params = swapParamsOf(trailer.id);
  return params === null ? undefined : { params, body: yardSwapBody(layout) };
}
