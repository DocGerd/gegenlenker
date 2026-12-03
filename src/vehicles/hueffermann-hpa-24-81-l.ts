import type { TurntableTrailerSpec } from '../contracts/vehicle';
import { SOURCES, estimate, sourced } from './sources';

const typical = 'typical for the vehicle class, no source found';
const eyeBasis =
  'typical proportions of a 40 mm Zugöse (ISO 8755 / DIN 74054) and its shank; no measured source';
const heightBasis =
  "UN R55 annex 5 5.3.2 requires at least 300 mm up and down; the trailer's own range is not published";
const limitBasis = 'mechanical stop near 90°: drawbar meets frame or truck rear corner';
const photo =
  'measured on the side photo of the THW Itzehoe HPA 24.81 L (https://bos-fahrzeuge.info/einsatzfahrzeuge/227953/Heros_Itzehoe_41Anh-Tieflader/photo/773809), scaled by the sourced 3,060 mm ramp height and corrected for the rims shrinking towards the rear; turntable over the front axle; about ±4 %';

export const hueffermannHpa2481L: TurntableTrailerSpec = {
  id: 'hueffermann-hpa-24-81-l',
  name: 'Hüffermann HPA 24.81 L',
  body: 'low-loader',
  joint: 'turntable',
  drawbar: estimate(2600, 'from comparable model HPA 20.67 LT'),
  eye: {
    bore: estimate(40, 'standard drawbar eye of ISO 8755 / DIN 74054; no datasheet found'),
    thickness: estimate(30, eyeBasis),
    width: estimate(90, eyeBasis),
    heightRange: estimate(300, heightBasis),
    shank: estimate(500, eyeBasis),
  },
  wheelbase: estimate(5250, `front axle to the middle of the spread tandem, ${photo}`),
  rearAxleCount: estimate(2, 'inferred from 24 t gross weight and model family'),
  rearAxleSpacing: estimate(1900, `spread tandem with a tool box between the axles, ${photo}`),
  frontOverhang: estimate(500, `the deck front just ahead of the front tyre, ${photo}`),
  rearOverhang: estimate(
    2570,
    `fitted to sourced overall length; the photo gives about 2,540 mm (${photo})`,
  ),
  lengthToEye: sourced(10420, SOURCES.H),
  width: sourced(2550, SOURCES.H),
  track: estimate(2040, typical),
  deckHeight: estimate(700, typical),
  rampHeight: sourced(3060, SOURCES.H),
  couplingLimit: estimate(80, limitBasis),
  turntableLimit: estimate(85, limitBasis),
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
      250,
      "on the rear lamp carrier, chosen inside UN R48 6.10.4.1's 400 mm; no source found",
    ),
    width: estimate(540, 'on the rear lamp carrier, no source found'),
    sill: estimate(100, typical),
    height: estimate(200, typical),
  },
  mudflap: {
    gap: estimate(100, typical),
    clearance: estimate(125, typical),
    height: estimate(825, typical),
  },
};
