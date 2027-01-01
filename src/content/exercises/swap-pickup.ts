import type { ExerciseDefinition } from '../../contracts/exercise';

const LANE_Y = 20;

export const swapPickup: ExerciseDefinition = {
  id: 'swap-pickup',
  layout: 'depot',
  // ahead of the body, a little off its axis: the trailer has to be brought onto it in reverse
  start: { x: 42, y: LANE_Y + 0.5, heading: 0 },
  swapBody: { task: 'pickUp', body: { x: 8, y: LANE_Y, heading: 0 } },
  target: { pose: { x: 30, y: LANE_Y, heading: 0 }, length: 10, width: 3 },
  tolerances: { position: 0.5, angle: 3 },
  waypoint: null,
  obstacles: [],
  markings: [],
};
