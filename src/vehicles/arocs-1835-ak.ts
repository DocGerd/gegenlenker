import type { TruckSpec } from '../contracts/vehicle';
import { SOURCES, estimate, sourced } from './sources';

const doorGlassRear =
  'rear edge 43 mm ahead of the front axle centre, scaled from a side-view drawing of the Actros cab (https://getoutlines.com/blueprints/20263/mercedes-benz-actros-4x2-stream-space-semi-trailer-tractor-heavy-truck-blueprints; 1.36 m behind its bumper), as on a photo of an 8x4 Arocs (https://commons.wikimedia.org/wiki/File:Mercedes-Benz_Arocs_Hough_Green_Garage_(2).jpg); front edge at the A-pillar setback, about 0.25 m ahead of the real quarter glass; no manufacturer source found';
const eyeAboveFloor =
  'cab floor 1.1 m above ground (render model), seated eye 1.35 m above it (4x4 tipper seat sits higher than the MAN distribution cab); no source found';
const mirrorHeight =
  'class II glass from mid-window to near the roof line on THW photos (https://commons.wikimedia.org/wiki/File:Dossenheim_-_Mercedes_Benz_Arocs_1835_AK_-_Technisches_Hilfswerk_Mannheim_-_THW_81451_-_2016-05-08_16-03-18.jpg, https://commons.wikimedia.org/wiki/File:MAN_LE_18-280_THW.jpg); no measured source';
const mirrorArms =
  'housing 0.3 m clear of the cab side, on arms straight out from the A-pillar (render model); no source found';
const mirrorPillar =
  'arms meet the cab between its front corner and the side window, so the heads stand beside the A-pillar (render model); no source found';
const typical = 'typical for the vehicle class, no source found';
const couplingHeight =
  'jaw centre of the render model, inside the drawbar eye height range of UN R55 (released drawbar at least 200 mm above ground); no source found';
const catchAngleBasis =
  'UN R55 annex 7 1.3.4 requires coupling at 50° horizontally; taken as the cap, not a measured limit';
const jawFrictionBasis =
  'greased steel on steel, boundary lubrication: textbook range about 0.05 to 0.15, taken at 0.1; no source found for the coupling itself';
const pinPlayBasis =
  'a coupling pin about 2 mm under the 40 mm bore of ISO 8755 / DIN 74054, centred in it; unmeasured';
const inBumper = "in the bumper, chosen inside UN R48 6.2.4.2's 1,200 mm; no source found";
const onFloor =
  "on the floor's rear face, chosen inside UN R48 6.4.4.2's 1,200 mm; no source found";

const sillRear =
  '0.35 m under the seated eye at the B-pillar, as on the MAN cabs; no measured source';
const sillFall =
  'falls about 10° towards the front over the pane on a near side-on photo (https://commons.wikimedia.org/wiki/File:Mercedes-Benz_Arocs_Hough_Green_Garage_(2).jpg); medium confidence';
const mirrorDip =
  'dip at the mirror base on a photo (https://commons.wikimedia.org/wiki/File:Mercedes-Benz_Arocs_1835_der_TBK_(2022).jpg), sized by eye; no measured source';
const armrest = 'as on the MAN cabs (MAN TG interior photo); unverified for the Arocs';

export const arocs1835Ak: TruckSpec = {
  id: 'arocs-1835-ak',
  name: 'Mercedes-Benz Arocs 1835 AK',
  body: 'tipper',
  wheelbase: sourced(3900, SOURCES.B),
  frontOverhang: estimate(1450, 'derived from sourced overall length'),
  rearOverhang: estimate(1435, 'derived from sourced overall length'),
  length: sourced(6785, SOURCES.B),
  width: sourced(2500, SOURCES.A),
  frontTrack: estimate(2050, typical),
  rearTrack: estimate(1850, typical),
  couplingOffset: estimate(1500, 'frame end plus coupling crossmember, no source found'),
  coupling: {
    mouthWidth: sourced(360, SOURCES.RF4040),
    mouthHeight: sourced(215, SOURCES.RF4040),
    mouthToPin: sourced(126, SOURCES.RF4040),
    catchAngle: estimate(50, catchAngleBasis),
    friction: estimate(0.1, jawFrictionBasis),
    pinPlay: estimate(1, pinPlayBasis),
    height: estimate(900, couplingHeight),
  },
  turningRadius: sourced(8150, SOURCES.A),
  frameTop: estimate(1100, 'chassis top and cab floor of the render model; no source found'),
  bodyTop: estimate(2500, 'tipper wall top of the procedural body (render model); no source found'),
  eye: {
    height: estimate(2450, eyeAboveFloor),
    behindBumper: estimate(1300, typical),
    leftOfCentre: estimate(600, 'about 0.65 m inboard of the 2.5 m cab side; no source found'),
  },
  mirror: {
    lateral: estimate(1470, mirrorArms),
    glassOutboard: estimate(200, typical),
    behindBumper: estimate(215, mirrorPillar),
    height: estimate(2550, mirrorHeight),
    wideBelow: estimate(400, 'class IV glass stacked under the class II, no source found'),
  },
  steering: {
    lockToLockTurns: estimate(5.0, typical),
    maxRate: estimate(1.5, typical),
  },
  cab: {
    height: estimate(2900, 'cab roof of the render model; no source found'),
    windscreenInset: estimate(150, typical),
    glassSill: estimate(900, typical),
    glassHeight: estimate(756, typical),
    sideGlassSetback: estimate(176, typical),
    sideGlassLength: estimate(1231, doorGlassRear),
    sideSill: {
      rear: estimate(1000, sillRear),
      front: estimate(783, sillFall),
      dip: estimate(60, mirrorDip),
      dipLength: estimate(250, mirrorDip),
    },
    armrestUnderSill: estimate(80, armrest),
    grilleWidth: estimate(1250, typical),
    grilleSill: estimate(144, typical),
    grilleHeight: estimate(540, typical),
    headlampInset: estimate(125, typical),
    headlampWidth: estimate(400, typical),
    lampSill: estimate(-250, inBumper),
    lampHeight: estimate(200, inBumper),
  },
  bumperInset: estimate(100, typical),
  tailLamp: {
    inset: estimate(100, typical),
    width: estimate(
      420,
      'chambers for indicator, tail and stop, reversing and fog; no source found',
    ),
    sill: estimate(15, onFloor),
    height: estimate(80, onFloor),
  },
  mudflap: {
    gap: estimate(100, typical),
    clearance: estimate(125, typical),
    height: estimate(825, typical),
  },
};
