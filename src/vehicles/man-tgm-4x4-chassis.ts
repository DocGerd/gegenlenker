import type { TruckSpec } from '../contracts/vehicle';
import { SOURCES, estimate, sourced } from './sources';

const drawing = 'the MAN TGM 18.320 4x4 BB dimension drawing (SOURCES.TGM_4X4_BB)';
const typical = 'typical for the vehicle class, no source found';
const couplingHeight =
  'jaw centre of the render model, inside the drawbar eye height range of UN R55 (released drawbar at least 200 mm above ground); no source found';
const catchAngleBasis =
  'UN R55 annex 7 1.3.4 requires coupling at 50° horizontally; taken as the cap, not a measured limit';
const jawFrictionBasis =
  'greased steel on steel, boundary lubrication: textbook range about 0.05 to 0.15, taken at 0.1; no source found for the coupling itself';
const pinPlayBasis =
  'a coupling pin about 2 mm under the 40 mm bore of ISO 8755 / DIN 74054, centred in it; unmeasured';
const jaw = `the Ringfeder 4040/G150 mouth (SOURCES.RF4040) every truck shares; the coupling fitted to the THW MAN TGM 4x4 is unverified`;

/** The 4x4 BB chassis values of the GKW that do not depend on its wheelbase, cab or body, shared by the GKW and the MzGW. */
export const tgm4x4Chassis = {
  frontOverhang: sourced(1250, SOURCES.TGM_4X4_BB),
  frontTrack: estimate(
    2005,
    `dimension line of ${drawing} of the sibling chassis; its assignment to the front axle is inferred`,
  ),
  rearTrack: sourced(1802, SOURCES.TGM_4X4_BB),
  coupling: {
    mouthWidth: estimate(360, jaw),
    mouthHeight: estimate(215, jaw),
    mouthToPin: estimate(126, jaw),
    catchAngle: estimate(50, catchAngleBasis),
    friction: estimate(0.1, jawFrictionBasis),
    pinPlay: estimate(1, pinPlayBasis),
    height: estimate(900, couplingHeight),
  },
  turningRadius: estimate(
    8000,
    'half the 16 m turning diameter of a TGM 18.340 4x4 BB fire truck (https://www.idf.nrw.de/aktuelles/dokumente/2018/steckbrief_lf_kats_nrw.pdf), wheelbase not stated there; not measured on the THW trucks',
  ),
  frameTop: estimate(
    1100,
    `chassis top and cab floor of the render model; ${drawing} gives about 870 mm (3091 mm cab height less 2217 mm), not used`,
  ),
  steering: {
    lockToLockTurns: estimate(5.0, typical),
    maxRate: estimate(1.5, typical),
  },
  mudflap: {
    gap: estimate(100, typical),
    clearance: estimate(125, typical),
    height: estimate(825, typical),
  },
} as const satisfies Partial<TruckSpec>;
