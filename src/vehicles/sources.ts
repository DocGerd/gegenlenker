import type { Param } from '../contracts/vehicle';

export const SOURCES = {
  A: 'https://defence.mercedes-benz-trucks.com/fileadmin/Defence/Downloads/D_Technische-Daten_Arocs_ENG_screen.pdf',
  B: 'https://mbpassion.de/2017/04/thw-uebernimmt-41-mercedes-benz-arocs-allradkipper/',
  D: 'https://www.codeready.org/trucks/man-trucks/man-le-18-280-off-road-truck',
  EMPL_MZGW:
    'https://hulpverleningsdiensten.nl/wp-content/uploads/2022/07/A-EMPL-THW-2022-06-23-THW-92-468-MzGW-EMPL-01.pdf',
  K: 'https://www.krone-trailer.com/fileadmin/media/downloads/DE/Wechselsysteme/Datenblaetter/Box_Carrier/AZW_18_eL3B9_DE.pdf',
  H: 'https://www.thw-hamburg-nord.de/kfz/90793.htm',
  DPD: 'https://www.dpd.com/wp-content/uploads/sites/59/2023/07/Definition-Standard-Wechselbrucke_DE.pdf',
  JOST: 'https://erny.ch/wp-content/uploads/2021/04/JOST_Containertechnik.pdf',
  WIHAG: 'https://www.wihag.de/en/products/chassis-components/support-legs',
  R55: 'https://www.boe.es/doue/2006/181/L00053-00110.pdf',
  RF4040:
    'https://www.ringfeder-rf.com/globalassets/inriver/resources/ringfeder-coupling-4040-g150-a---info-drawing-14996314.pdf',
  RO50: 'https://www.traficom.fi/sites/default/files/20808-RO_50_MuB_ZDE19988252_04-2014_GB.pdf',
  TGM_4X4_BB:
    'https://storage.mtender.gov.md/get/bb1e0d48-1f75-4a63-936c-a6af847942d0-1769697605097',
  THW_TGM: 'https://www.eurotransport.de/fahrzeuge/lkw/einsatzfahrzeuge-thw-setzt-auf-man/',
  STVZO43: 'https://www.gesetze-im-internet.de/stvzo_2012/__43.html',
  THW_DLE:
    'https://www.thw.de/SharedDocs/Ausstattung/DE/Fahrzeuge/anhaenger_drucklufterzeugung.html',
  THW_CRAILSHEIM_DLE:
    'https://ov-crailsheim.thw.de/unser-thw-ortsverband/fahrzeuge/lkw-kipper/anhaenger-dle',
  THW_SE:
    'https://www.thw-se.de/neue-ausstattung-netzersatzanlage-50-kva-nea-50-mit-lichtmast-fgr-n/',
} as const;

export const sourced = (value: number, src: (typeof SOURCES)[keyof typeof SOURCES]): Param => ({
  value,
  status: 'sourced',
  source: src,
});

export const estimate = (value: number, basis: string): Param => ({
  value,
  status: 'estimate',
  source: basis,
});
