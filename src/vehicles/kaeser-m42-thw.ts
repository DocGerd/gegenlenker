import type { RigidTrailerSpec } from '../contracts/vehicle';
import { SOURCES, estimate, sourced } from './sources';

const typical = 'typical for the vehicle class, no source found';
const eyeBasis =
  'typical proportions of a 40 mm Zugöse (ISO 8755 / DIN 74054) and its shank; no measured source';
const mannheim = 'https://www.thw-mannheim.de/unser-thw-ortsverband/unsere-fahrzeuge/fgr-r-dle/';
const split =
  'a 2.1 m canopy and a 1.71 m A-frame drawbar splitting the 3,810 mm length to eye; no source found';
const flap = 'below the canopy frame over small trailer tyres (render model); no source found';

/**
 * THW Anhänger Drucklufterzeuger (Anh DLE): a single-axle compressor on a rigid A-frame drawbar. OV
 * Crailsheim lists this unit as the Anh DLE, the THW type that `THW_DLE` puts on one axle.
 */
export const kaeserM42Thw: RigidTrailerSpec = {
  id: 'kaeser-m42-thw',
  name: 'Kaeser M42 Drucklufterzeuger',
  body: 'compressor',
  joint: 'rigid',
  drawbar: estimate(2810, 'length to eye − rear overhang'),
  eye: {
    bore: estimate(
      40,
      `a drawbar eye (owner, #682; ${mannheim} lists a coupling changeable between ball and eye), taken as the standard eye of ISO 8755 / DIN 74054; no datasheet found`,
    ),
    thickness: estimate(30, eyeBasis),
    width: estimate(90, eyeBasis),
    heightRange: estimate(
      300,
      "the jockey wheel's crank travel, taken as UN R55 annex 5 5.3.2's 300 mm; not published",
    ),
    shank: estimate(500, eyeBasis),
  },
  rearAxleCount: sourced(1, SOURCES.THW_DLE),
  frontOverhang: estimate(1100, `the canopy length less the rear overhang; ${split}`),
  rearOverhang: estimate(
    1000,
    `axle 0.05 m behind the canopy's middle, so the drawbar carries a support load; ${split}`,
  ),
  lengthToEye: estimate(
    3810,
    `overall length 3,810 mm at ${SOURCES.THW_CRAILSHEIM_DLE} (3,820 mm at ${mannheim}), taken as eye to body rear; the pages do not say where it is measured`,
  ),
  width: sourced(1500, SOURCES.THW_CRAILSHEIM_DLE),
  track: estimate(1150, 'tyres under the canopy, inside its width; no source found'),
  deckHeight: estimate(750, 'canopy floor over the frame and small trailer tyres; no source found'),
  housingHeight: sourced(1270, SOURCES.THW_CRAILSHEIM_DLE),
  couplingLimit: estimate(80, 'mechanical stop near 90°: A-frame meets the truck frame end'),
  underrunGuard: {
    depth: estimate(50, typical),
    inset: estimate(100, typical),
    lowerEdge: estimate(300, typical),
    height: estimate(150, typical),
    strutOffset: estimate(400, typical),
    strutWidth: estimate(100, typical),
  },
  tailLamp: {
    inset: estimate(100, typical),
    width: estimate(360, typical),
    sill: estimate(
      100,
      "on the canopy's rear face, chosen inside UN R48 6.4.4.2's 1,200 mm; no source found",
    ),
    height: estimate(200, typical),
  },
  mudflap: {
    gap: estimate(80, typical),
    clearance: estimate(120, flap),
    height: estimate(320, flap),
  },
};
