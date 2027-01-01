import type { ExerciseId, Role } from '../contracts/exercise';
import type { LayoutId } from '../contracts/layout';
import type { MessageKey } from '../i18n/en';

/** The coupling exercises the Einweiser guides (`catalogue.ts`); the others that couple, and those with a swap body, are driven only. */
export const EINWEISER_COUPLING: ReadonlySet<string> = new Set<ExerciseId>(['coupling']);

export const LAYOUT_NAME: Readonly<Record<LayoutId, MessageKey>> = {
  depot: 'layoutDepot',
  logistics: 'layoutLogistics',
};

export const LAYOUT_BRIEF: Readonly<Record<Role, Readonly<Record<LayoutId, MessageKey>>>> = {
  driver: { depot: 'briefDepot', logistics: 'briefLogistics' },
  einweiser: { depot: 'guideBriefDepot', logistics: 'guideBriefLogistics' },
};

export const EXERCISE_TITLE: Readonly<Record<Role, Readonly<Record<ExerciseId, MessageKey>>>> = {
  driver: {
    'straight-reverse': 'exerciseStraightReverse',
    'reverse-bay': 'exerciseReverseBay',
    'reverse-corner': 'exerciseReverseCorner',
    coupling: 'exerciseCoupling',
    'coupling-offcentre': 'exerciseCouplingOffcentre',
    'coupling-angled': 'exerciseCouplingAngled',
    'coupling-procedure': 'exerciseCouplingProcedure',
    'swap-pickup': 'exerciseSwapPickup',
    'swap-setdown': 'exerciseSwapSetdown',
    'dock-ramp': 'exerciseDockRamp',
    slalom: 'exerciseSlalom',
  },
  einweiser: {
    'straight-reverse': 'guideStraightReverse',
    'reverse-bay': 'guideReverseBay',
    'reverse-corner': 'guideReverseCorner',
    coupling: 'guideCoupling',
    // driver only: the Einweiser catalogue leaves them out (`entries`)
    'coupling-offcentre': 'exerciseCouplingOffcentre',
    'coupling-angled': 'exerciseCouplingAngled',
    'coupling-procedure': 'exerciseCouplingProcedure',
    'swap-pickup': 'exerciseSwapPickup',
    'swap-setdown': 'exerciseSwapSetdown',
    'dock-ramp': 'guideDockRamp',
    slalom: 'guideSlalom',
  },
};

export const EXERCISE_BRIEF: Readonly<Record<Role, Readonly<Record<ExerciseId, MessageKey>>>> = {
  driver: {
    'straight-reverse': 'briefStraightReverse',
    'reverse-bay': 'briefReverseBay',
    'reverse-corner': 'briefReverseCorner',
    coupling: 'briefCoupling',
    'coupling-offcentre': 'briefCouplingOffcentre',
    'coupling-angled': 'briefCouplingAngled',
    'coupling-procedure': 'briefCouplingProcedure',
    'swap-pickup': 'briefSwapPickup',
    'swap-setdown': 'briefSwapSetdown',
    'dock-ramp': 'briefDockRamp',
    slalom: 'briefSlalom',
  },
  einweiser: {
    'straight-reverse': 'guideBriefStraightReverse',
    'reverse-bay': 'guideBriefReverseBay',
    'reverse-corner': 'guideBriefReverseCorner',
    coupling: 'guideBriefCoupling',
    'coupling-offcentre': 'briefCouplingOffcentre',
    'coupling-angled': 'briefCouplingAngled',
    'coupling-procedure': 'briefCouplingProcedure',
    'swap-pickup': 'briefSwapPickup',
    'swap-setdown': 'briefSwapSetdown',
    'dock-ramp': 'guideBriefDockRamp',
    slalom: 'guideBriefSlalom',
  },
};
