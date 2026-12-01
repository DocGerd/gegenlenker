import type { BodyFootprint, BodyId, Obb, SimSnapshot, Vec2 } from '../contracts/sim';
import { hasTrailer, hasTurntable, type RigParams } from '../contracts/vehicle';
import { DRAWBAR_WIDTH } from './constants';

/** Box from `front` to `rear` along `heading`. */
function span(front: Vec2, rear: Vec2, heading: number, width: number): Obb {
  return {
    cx: (front.x + rear.x) / 2,
    cy: (front.y + rear.y) / 2,
    halfLength: Math.hypot(front.x - rear.x, front.y - rear.y) / 2,
    halfWidth: width / 2,
    heading,
  };
}

const along = (from: Vec2, length: number, heading: number): Vec2 => ({
  x: from.x + length * Math.cos(heading),
  y: from.y + length * Math.sin(heading),
});

/** Solo: the truck's footprint only. A housing between its wheels adds a second trailer box across its mudguards. */
export function bodyFootprints(
  params: RigParams,
  s: Pick<SimSnapshot, 'truck' | 'coupling' | 'dolly' | 'trailer'>,
): BodyFootprint[] {
  const { truck, coupling, dolly, trailer } = s;
  const footprint = (body: BodyId, obb: Obb): BodyFootprint => ({ body, obb });
  const truckBox = footprint(
    'truck',
    span(
      along(truck, params.truckFront, truck.heading),
      along(truck, -params.truckRear, truck.heading),
      truck.heading,
      params.truckWidth,
    ),
  );
  if (!hasTrailer(params)) return [truckBox];
  const bodyFront = along(dolly, params.trailerFrontOverhang, trailer.heading);
  const housing = params.trailerHousing;
  return [
    truckBox,
    // rigid: the A-frame ends at the body front, not at the axle under the body
    footprint(
      'drawbar',
      span(coupling, hasTurntable(params) ? dolly : bodyFront, dolly.heading, DRAWBAR_WIDTH),
    ),
    footprint(
      'trailer',
      span(
        bodyFront,
        along(trailer, -params.trailerRearOverhang, trailer.heading),
        trailer.heading,
        housing?.width ?? params.trailerWidth,
      ),
    ),
    // after the body, which stays the first trailer box: the mudguards across the effective axle
    ...(housing === undefined
      ? []
      : [
          footprint(
            'trailer',
            span(
              along(trailer, housing.guardLength / 2, trailer.heading),
              along(trailer, -housing.guardLength / 2, trailer.heading),
              trailer.heading,
              params.trailerWidth,
            ),
          ),
        ]),
  ];
}
