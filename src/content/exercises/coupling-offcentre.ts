import type { ExerciseDefinition } from '../../contracts/exercise';

const EYE = { x: 30, y: 20 };
// The drawbar swung 25° left of the trailer, which stands square to the lane.
const SWING = (25 * Math.PI) / 180;

export const couplingOffcentre: ExerciseDefinition = {
  id: 'coupling-offcentre',
  layout: 'depot',
  start: { x: 39, y: 23, heading: 0 },
  parkedTrailer: { eye: EYE, heading: SWING, turntable: SWING },
  target: { pose: { x: 40, y: 20, heading: 0 }, length: 10, width: 3 },
  tolerances: { position: 0.5, angle: 3 },
  waypoint: null,
  obstacles: [],
  markings: [],
};
