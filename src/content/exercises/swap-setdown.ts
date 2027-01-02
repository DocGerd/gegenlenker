import type { ExerciseDefinition } from '../../contracts/exercise';

export const swapSetdown: ExerciseDefinition = {
  id: 'swap-setdown',
  layout: 'depot',
  // beside the bay's lane, with room to straighten the rig before the bay
  start: { x: 22, y: 15, heading: 0 },
  swapBody: { task: 'setDown' },
  target: { pose: { x: 48, y: 20, heading: 0 }, length: 8, width: 3 },
  tolerances: { position: 0.5, angle: 3 },
  waypoint: null,
  obstacles: [],
  markings: [],
};
