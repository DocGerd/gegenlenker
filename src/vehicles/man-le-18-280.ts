import type { TruckSpec } from '../contracts/vehicle';
import { SOURCES, estimate, sourced } from './sources';

const doorGlassRear =
  'rear edge 1.10 m behind the cab front, scaled from a side-view drawing of the LE compact cab (https://getoutlines.com/blueprints/car/man/man-le-4x2-8ton.gif) at its 1536 mm length (https://man.lauerbach.de/wiki/view.do?page=Geschichte); the front axle in the drawing is 0.1 m behind the glass, so measured from the axle it would be 1.22 m; front edge at the A-pillar setback; no manufacturer source found';
const eyeAboveFloor =
  'cab floor 1.1 m above ground (render model), seated eye 1.25 m above it: seat height plus sitting eye height; no source found';
const mirrorHeight =
  'class II glass from mid-window to near the roof line on THW photos (https://commons.wikimedia.org/wiki/File:Dossenheim_-_Mercedes_Benz_Arocs_1835_AK_-_Technisches_Hilfswerk_Mannheim_-_THW_81451_-_2016-05-08_16-03-18.jpg, https://commons.wikimedia.org/wiki/File:MAN_LE_18-280_THW.jpg); no measured source';
const mirrorArms =
  'housing 0.3 m clear of the cab side, as on the Arocs, on arms straight out from the A-pillar (render model); no source found';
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

const levelSill =
  'level lower edge on photos of the LE (https://commons.wikimedia.org/wiki/File:Arcobr%C3%A4u_Bierlaster_-_MAN_LE_18.280.jpg) and the TGM (https://commons.wikimedia.org/wiki/File:THW_Sinsheim_-_MAN_TGM_18-290_-_THW_90256_-_2018-07-29_14-59-25.jpg), at the windscreen sill; no measured source';
const mirrorDip =
  'step down at the front by the mirror on the same photos, sized by eye; no measured source';
const armrest =
  'door card 0.15 m or less over the armrest on a MAN TG interior photo (https://commons.wikimedia.org/wiki/File:MAN_interior454.jpg); unmeasured';

export const manLe18280: TruckSpec = {
  id: 'man-le-18-280',
  name: 'MAN LE 18.280',
  body: 'platform',
  wheelbase: estimate(3900, 'middle of three sourced wheelbase options'),
  frontOverhang: estimate(1320, 'derived from sourced chassis length'),
  rearOverhang: sourced(1100, SOURCES.D),
  width: sourced(2490, SOURCES.D),
  frontTrack: estimate(1950, typical),
  rearTrack: estimate(1800, typical),
  couplingOffset: estimate(1250, 'frame end plus coupling crossmember, no source found'),
  coupling: {
    mouthWidth: sourced(360, SOURCES.RF4040),
    mouthHeight: sourced(215, SOURCES.RF4040),
    mouthToPin: sourced(126, SOURCES.RF4040),
    catchAngle: estimate(50, catchAngleBasis),
    friction: estimate(0.1, jawFrictionBasis),
    pinPlay: estimate(1, pinPlayBasis),
    height: estimate(900, couplingHeight),
  },
  turningRadius: sourced(7800, SOURCES.D),
  frameTop: estimate(1100, 'chassis top and cab floor of the render model; no source found'),
  bodyTop: estimate(2750, 'tarpaulin top of the body shell (render model); no source found'),
  eye: {
    height: estimate(2350, eyeAboveFloor),
    behindBumper: estimate(1000, typical),
    leftOfCentre: estimate(600, 'about 0.65 m inboard of the 2.5 m cab side; no source found'),
  },
  mirror: {
    lateral: estimate(1465, mirrorArms),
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
    windscreenInset: estimate(149, typical),
    glassSill: estimate(900, typical),
    glassHeight: estimate(756, typical),
    sideGlassSetback: estimate(176, typical),
    sideGlassLength: estimate(924, doorGlassRear),
    sideSill: {
      rear: estimate(900, levelSill),
      front: estimate(900, levelSill),
      dip: estimate(100, mirrorDip),
      dipLength: estimate(300, mirrorDip),
    },
    armrestUnderSill: estimate(80, armrest),
    grilleWidth: estimate(1245, typical),
    grilleSill: estimate(144, typical),
    grilleHeight: estimate(540, typical),
    headlampInset: estimate(125, typical),
    headlampWidth: estimate(398, typical),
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
