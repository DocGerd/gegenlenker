import type { TruckSpec } from '../contracts/vehicle';
import { tgm4x4Chassis } from './man-tgm-4x4-chassis';
import { SOURCES, estimate, sourced } from './sources';

const typical = 'typical for the vehicle class, no source found';
const crewCab =
  "the render model's crew cab, as on the MAN LE 18.280, scaled to the 2.5 m cab width; no source found";
const eyeAboveFloor =
  'cab floor 1.1 m above ground (render model), seated eye 1.25 m above it: seat height plus sitting eye height; no source found';
const mirrorHeight =
  'class II glass from mid-window to near the roof line on THW photos (https://commons.wikimedia.org/wiki/File:MAN_LE_18-280_THW.jpg); no measured source';
const mirrorArms =
  "housing 0.3 m clear of the cab side, on arms straight out from the A-pillar (render model); the sibling TGM 18.320 4x4 BB drawing's 2981 mm over the mirrors would put the pivot at 1490 mm, not followed; no source found";
const mirrorPillar =
  'arms meet the cab between its front corner and the side window, so the heads stand beside the A-pillar (render model); no source found';
const inBumper = "in the bumper, chosen inside UN R48 6.2.4.2's 1,200 mm; no source found";
const onFloor =
  "on the floor's rear face, chosen inside UN R48 6.4.4.2's 1,200 mm; no source found";

const levelSill =
  'level lower edge on photos of the LE (https://commons.wikimedia.org/wiki/File:Arcobr%C3%A4u_Bierlaster_-_MAN_LE_18.280.jpg) and the TGM (https://commons.wikimedia.org/wiki/File:THW_Sinsheim_-_MAN_TGM_18-290_-_THW_90256_-_2018-07-29_14-59-25.jpg), at the windscreen sill; no measured source';
const mirrorDip =
  'step down at the front by the mirror on the same photos, sized by eye; no measured source';
const armrest =
  'door card 0.15 m or less over the armrest on a MAN TG interior photo (https://commons.wikimedia.org/wiki/File:MAN_interior454.jpg); unmeasured';

export const manTgm18290Mzgw: TruckSpec = {
  id: 'man-tgm-18-290-mzgw',
  name: 'MAN TGM 18.290 4x4 MzGW',
  body: 'platform',
  wheelbase: sourced(4500, SOURCES.EMPL_MZGW),
  ...tgm4x4Chassis,
  rearOverhang: estimate(
    1800,
    'frame end 2325 mm behind the rear axle in the sibling TGM 18.320 4x4 BB drawing (SOURCES.TGM_4X4_BB), not an MzGW figure: fitted so the truck work lamps still light as far back as the reversing lamps (lamp-light.test.ts), the tail lift not added; the Empl data sheet (SOURCES.EMPL_MZGW) gives no body length',
  ),
  couplingOffset: estimate(
    1900,
    'frame end plus coupling crossmember, kept low enough that the slalom start stays outside its target with the longest trailer (content.test.ts); the sibling TGM 18.320 4x4 BB drawing (SOURCES.TGM_4X4_BB) has the coupling tip 2696 mm behind the axle; no source found',
  ),
  width: estimate(
    2500,
    '4x4 BB bodies at the 2.5 m limit, e.g. https://www.idf.nrw.de/aktuelles/dokumente/2018/steckbrief_lf_kats_nrw.pdf; not published for the THW truck',
  ),
  bodyTop: estimate(
    2750,
    'tarpaulin top of the body shell (render model); the Empl data sheet (SOURCES.EMPL_MZGW) gives side boards of about 1,000 mm and a headboard of about 1,700 mm above the deck, not the frame height',
  ),
  eye: {
    height: estimate(2350, eyeAboveFloor),
    behindBumper: estimate(1000, typical),
    leftOfCentre: estimate(600, 'about 0.65 m inboard of the 2.5 m cab side; no source found'),
  },
  mirror: {
    lateral: estimate(1470, mirrorArms),
    glassOutboard: estimate(200, typical),
    behindBumper: estimate(215, mirrorPillar),
    height: estimate(2550, mirrorHeight),
    wideBelow: estimate(400, 'class IV glass stacked under the class II, no source found'),
  },
  cab: {
    height: estimate(
      2900,
      'cab roof of the render model, shared by every truck; the sibling TGM 18.320 4x4 BB drawing (SOURCES.TGM_4X4_BB) gives 3091 mm for the new-generation double cab, not used',
    ),
    windscreenInset: estimate(150, typical),
    glassSill: estimate(900, typical),
    glassHeight: estimate(756, typical),
    sideGlassSetback: estimate(176, typical),
    sideGlassLength: estimate(924, crewCab),
    sideSill: {
      rear: estimate(900, levelSill),
      front: estimate(900, levelSill),
      dip: estimate(100, mirrorDip),
      dipLength: estimate(300, mirrorDip),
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
};
