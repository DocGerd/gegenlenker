import type { RigidTrailerSpec } from '../contracts/vehicle';
import { SOURCES, estimate, sourced } from './sources';

const typical = 'typical for the vehicle class, no source found';
const eyeBasis =
  'typical proportions of a 40 mm Zugöse (ISO 8755 / DIN 74054) and its shank; no measured source';
const family = 'https://www.avs-aggregatebau.de/produkte/40-125-fahrbar/';
const split =
  'a 3.5 m housing and a 1.75 m A-frame drawbar splitting the 5,250 mm length to eye; no source found';
const flap = 'below the mudguards over the outboard tyres (render model); no source found';

/** THW Fachgruppe N light-mast generator (NEA 50 kVA): a central single axle on a rigid A-frame drawbar. */
export const avsDw50De15: RigidTrailerSpec = {
  id: 'avs-dw-50-de-15',
  name: 'AVS DW 50 DE 15 Lichtmast',
  body: 'light-mast',
  joint: 'rigid',
  drawbar: estimate(3600, 'length to eye − rear overhang'),
  eye: {
    bore: estimate(
      40,
      'standard drawbar eye of ISO 8755 / DIN 74054, taken from the support load and the height-adjustable drawbar; no datasheet found',
    ),
    thickness: estimate(30, eyeBasis),
    width: estimate(90, eyeBasis),
    heightRange: estimate(
      300,
      `height-adjustable drawbar on the maker's units (${family}); range taken as UN R55 annex 5 5.3.2's 300 mm, not published`,
    ),
    shank: estimate(500, eyeBasis),
  },
  rearAxleCount: estimate(
    1,
    `one wheel each side in every photo at ${SOURCES.THW_SE}, unlike the tandem of the maker's mobile 20–125 kVA units (${family}); not stated for this unit`,
  ),
  frontOverhang: estimate(1850, `the housing length less the rear overhang; ${split}`),
  rearOverhang: estimate(
    1650,
    `axle 0.1 m behind the housing's middle, so the drawbar carries the 150 kg support load (${SOURCES.THW_SE}); ${split}`,
  ),
  lengthToEye: estimate(
    5250,
    `overall length 5,250 mm (${SOURCES.THW_SE}), taken as eye to body rear: the page does not say whether it includes the drawbar`,
  ),
  width: sourced(2350, SOURCES.THW_SE),
  track: estimate(
    2080,
    `the wheels stand outboard of the housing (photos at ${SOURCES.THW_SE}); their mudguards end at the overall width; no source found`,
  ),
  deckHeight: estimate(900, 'housing floor over the chassis frame; no source found'),
  housingHeight: sourced(2550, SOURCES.THW_SE),
  housingWidth: estimate(
    1800,
    `the overall width less a wheel and mudguard each side, which stand outboard of the housing in the photos at ${SOURCES.THW_SE}; the rear lamps at its corners keep UN R48 6.5.4's 400 mm from the overall width; no source found`,
  ),
  mudguardLength: estimate(
    700,
    `the mudguard over each wheel, out to the overall width (photos at ${SOURCES.THW_SE}): a tyre of about 630 mm plus its clearance; no source found`,
  ),
  mudguardHeight: estimate(
    670,
    "crown of the render model's mudguard (trailer_shell.py): over a tyre of about 630 mm with a 30 mm gap and a 10 mm shell; no source found",
  ),
  couplingLimit: estimate(80, 'mechanical stop near 90°: A-frame meets the truck frame end'),
  underrunGuard: {
    depth: estimate(50, typical),
    inset: estimate(100, typical),
    lowerEdge: estimate(300, typical),
    height: estimate(250, typical),
    strutOffset: estimate(640, typical),
    strutWidth: estimate(100, typical),
  },
  tailLamp: {
    inset: estimate(
      20,
      `at the housing's rear corners (photos at ${SOURCES.THW_SE}), inside UN R48 6.5.4's 400 mm from the overall width`,
    ),
    width: estimate(360, typical),
    sill: estimate(
      100,
      "on the housing's rear face, chosen inside UN R48 6.4.4.2's 1,200 mm; no source found",
    ),
    height: estimate(200, typical),
  },
  mudflap: {
    gap: estimate(100, typical),
    clearance: estimate(150, flap),
    height: estimate(450, flap),
  },
};
