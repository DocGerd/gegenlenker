import type { TrailerId, TruckId } from '../../contracts/vehicle';
import type { MessageKey } from '../../i18n/en';
import { trailerById, truckById } from '../../vehicles/registry';
import {
  estimatedTurning,
  TRAILER_TURNING_PARAMS,
  TRUCK_TURNING_PARAMS,
  type TrailerTurningParam,
  type TruckTurningParam,
} from '../../vehicles/turning-estimates';

const TRUCK_PARAM_NAME: Readonly<Record<TruckTurningParam, MessageKey>> = {
  wheelbase: 'paramWheelbase',
  frontOverhang: 'paramFrontOverhang',
  rearOverhang: 'paramRearOverhang',
  couplingOffset: 'paramCouplingOffset',
  turningRadius: 'paramTurningRadius',
  frontTrack: 'paramFrontTrack',
};
const TRAILER_PARAM_NAME: Readonly<Record<TrailerTurningParam, MessageKey>> = {
  drawbar: 'paramDrawbar',
  wheelbase: 'paramTurntableWheelbase',
  frontOverhang: 'paramFrontOverhang',
  rearOverhang: 'paramRearOverhang',
  couplingLimit: 'paramCouplingLimit',
  turntableLimit: 'paramTurntableLimit',
};

export type EstimateFlag = {
  /** Vehicle names are data, not translated. */
  readonly vehicle: string;
  readonly params: readonly MessageKey[];
};

/** The chosen vehicles with estimated turning geometry and which parameters are; sourced ones are not listed. */
export function estimateFlags(truckId: TruckId, trailerId: TrailerId | null): EstimateFlag[] {
  const truck = truckById(truckId);
  const flags: EstimateFlag[] = [
    {
      vehicle: truck.name,
      params: estimatedTurning(truck, TRUCK_TURNING_PARAMS).map((k) => TRUCK_PARAM_NAME[k]),
    },
  ];
  if (trailerId !== null) {
    const trailer = trailerById(trailerId);
    flags.push({
      vehicle: trailer.name,
      params: estimatedTurning(trailer, TRAILER_TURNING_PARAMS).map((k) => TRAILER_PARAM_NAME[k]),
    });
  }
  return flags.filter((f) => f.params.length > 0);
}
