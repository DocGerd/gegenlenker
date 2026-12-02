/** A restart asks first once the run clock has started (`RunStepper.startTime`); before that it throws nothing away. */
export const restartAsks = (clockStart: number | null): boolean => clockStart !== null;
