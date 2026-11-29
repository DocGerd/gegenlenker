import type { ExerciseDefinition } from '../../contracts/exercise';
import { coupling } from './coupling';

/** The in-line coupling with every walk-round step: the jaw closed and the eye too low for the mouth. */
export const couplingProcedure: ExerciseDefinition = {
  ...coupling,
  id: 'coupling-procedure',
  procedure: { eyeLow: 0.15 },
};
