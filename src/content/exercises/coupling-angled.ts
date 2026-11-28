import type { ExerciseDefinition } from '../../contracts/exercise';

const EYE = { x: 30, y: 20 };
// The whole trailer parked 25° right of the lane, its drawbar in line with it.
const ANGLE = (-25 * Math.PI) / 180;

export const couplingAngled: ExerciseDefinition = {
  id: 'coupling-angled',
  layout: 'depot',
  start: { x: 39, y: 17, heading: 0 },
  parkedTrailer: { eye: EYE, heading: ANGLE, turntable: 0 },
  target: { pose: { x: 40, y: 20, heading: 0 }, length: 10, width: 3 },
  tolerances: { position: 0.5, angle: 3 },
  waypoint: null,
  obstacles: [],
  markings: [],
};
