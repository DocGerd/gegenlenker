import type {
  TrailerId,
  TrailerSpec,
  TruckId,
  TruckSpec,
  TurntableTrailerSpec,
} from '../contracts/vehicle';
import { arocs1835Ak } from './arocs-1835-ak';
import { avsDw50De15 } from './avs-dw-50-de-15';
import { kaeserM42Thw } from './kaeser-m42-thw';
import { hueffermannHpa2481L } from './hueffermann-hpa-24-81-l';
import { kroneAzw18 } from './krone-azw-18';
import { manLe18280 } from './man-le-18-280';
import { manTgm18290Gkw } from './man-tgm-18-290-gkw';
import { manTgm18290Mzgw } from './man-tgm-18-290-mzgw';

export const trucks: readonly TruckSpec[] = [
  manLe18280,
  arocs1835Ak,
  manTgm18290Gkw,
  manTgm18290Mzgw,
];
export const trailers: readonly TrailerSpec[] = [
  kroneAzw18,
  hueffermannHpa2481L,
  avsDw50De15,
  kaeserM42Thw,
];

export function truckById(id: TruckId): TruckSpec {
  const spec = trucks.find((t) => t.id === id);
  if (spec === undefined) throw new Error(`Unknown truck ${id}`);
  return spec;
}

export function trailerById(id: TrailerId): TrailerSpec {
  const spec = trailers.find((t) => t.id === id);
  if (spec === undefined) throw new Error(`Unknown trailer ${id}`);
  return spec;
}

/** For what only a turntable trailer has so far: the glb shells and their dolly. */
export function turntableTrailerById(id: TrailerId): TurntableTrailerSpec {
  const spec = trailerById(id);
  if (spec.joint !== 'turntable') throw new Error(`Trailer ${id} has no turntable`);
  return spec;
}
