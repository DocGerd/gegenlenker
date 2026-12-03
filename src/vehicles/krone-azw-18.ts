import type { TurntableTrailerSpec } from '../contracts/vehicle';
import { SOURCES, estimate, sourced } from './sources';

const typical = 'typical for the vehicle class, no source found';
const eyeBasis =
  'typical proportions of a 40 mm Zugöse (ISO 8755 / DIN 74054) and its shank; no measured source';
const heightBasis =
  "UN R55 annex 5 5.3.2 requires at least 300 mm up and down; the trailer's own range is not published";
const limitBasis = 'mechanical stop near 90°: drawbar meets frame or truck rear corner';

export const kroneAzw18: TurntableTrailerSpec = {
  id: 'krone-azw-18',
  name: 'Krone AZW 18',
  body: 'box',
  joint: 'turntable',
  // The drawing's eye → drawbar hinge 2,200 (its "Zuggabellänge") plus hinge → turntable 750.
  drawbar: sourced(2950, SOURCES.K),
  eye: {
    bore: sourced(40, SOURCES.K),
    thickness: estimate(30, eyeBasis),
    width: estimate(90, eyeBasis),
    heightRange: estimate(300, heightBasis),
    shank: estimate(500, eyeBasis),
  },
  wheelbase: sourced(5170, SOURCES.K),
  rearAxleCount: sourced(1, SOURCES.K),
  frontOverhang: estimate(
    1355,
    'a 7.45 m swap body ending flush with the frame end; the datasheet (SOURCES.K) lays the frame out for a 7.15 m body flush at the rear, with its front stop 1,060 mm ahead of the turntable',
  ),
  rearOverhang: estimate(
    925,
    'length to eye − drawbar − wheelbase: the frame end in the datasheet drawing (SOURCES.K), taken as the swap body rear',
  ),
  lengthToEye: sourced(9045, SOURCES.K),
  width: estimate(2550, typical),
  track: estimate(2040, typical),
  deckHeight: estimate(1280, 'midpoint of 1,190–1,370 frame height'),
  swapBodyHeight: estimate(2700, 'typical for a 7.45 m swap body, no source found'),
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
    inset: estimate(150, typical),
    width: estimate(360, typical),
    sill: estimate(
      -480,
      "below the frame, chosen inside UN R48 6.4.4.2's 1,200 mm; no source found",
    ),
    height: estimate(200, typical),
  },
  mudflap: {
    gap: estimate(100, typical),
    clearance: estimate(125, typical),
    height: estimate(825, typical),
  },
};
