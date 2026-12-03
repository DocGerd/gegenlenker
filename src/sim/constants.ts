export const DT = 1 / 60;
export const V_MAX = 5 / 3.6;
export const ACCEL = 0.5;
export const DECEL = 0.8;
export const BRAKE_DECEL = 2.5;
export const DRAWBAR_WIDTH = 0.6;
export const MAX_STEPS_PER_FRAME = 8;
export const PREDICT_STEP = 0.5;
export const PREDICT_DISTANCE = 30;
/** A predicted contact nearer than this (m) raises the first warning stage. */
export const CONTACT_WARN_DISTANCE = 3;
export const EVENT_CLEAR_DISTANCE = 0.5;
/** Minimum penetration depth (m) that counts as overlap; flush contact is not a contact. */
export const OVERLAP_EPSILON = 1e-6;
/**
 * Reversing onto a dock (`Obstacle.dock`) no faster than this (m/s, estimate: a crawl, as at the
 * coupling's `COUPLING_SPEED`, well under the walking-pace `V_MAX`), the rear end meets the bumpers
 * without a contact.
 */
export const DOCK_SPEED = 0.5;

/**
 * Hashed whole into the data fingerprint; order is part of the fingerprint. A literal, as namespace key
 * order differs between bundle and test runner. Display constants (`PREDICT_*`, `CONTACT_WARN_DISTANCE`,
 * `MAX_STEPS_PER_FRAME`) are left out on purpose.
 */
export const SIM_CONSTANTS = {
  DT,
  V_MAX,
  ACCEL,
  DECEL,
  BRAKE_DECEL,
  DRAWBAR_WIDTH,
  EVENT_CLEAR_DISTANCE,
  OVERLAP_EPSILON,
  DOCK_SPEED,
} as const;
