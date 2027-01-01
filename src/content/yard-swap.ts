import type { Role } from '../contracts/exercise';
import type { Pose2, StartState } from '../contracts/sim';
import type { TrailerSpec } from '../contracts/vehicle';
import { swapParamsOf } from '../vehicles/swap-body';

/** The same in every free yard: clear of what each holds, its approach lane running east. */
export const YARD_SWAP_BODY: Pose2 = { x: 5.275, y: 26, heading: 0 };

/** The swap body a driver finds standing in a free yard when the trailer behind the truck carries one. */
export function yardSwap(trailer: TrailerSpec | null, role: Role): StartState['swap'] {
  if (trailer === null || role !== 'driver') return undefined;
  const params = swapParamsOf(trailer.id);
  return params === null ? undefined : { params, body: YARD_SWAP_BODY };
}
