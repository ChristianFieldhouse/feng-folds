import { EarConfig, LayoutOverrides, PressingProject } from './types';

export const DEFAULT_EAR_CONFIG: EarConfig = {
  outerRadius: 5,
  holeRadius: 2.5,
  neckWidth: 4,
  neckLength: 4,
};

export const DEFAULT_LAYOUT: LayoutOverrides = {
  profileOffsetX: 0,
  profileOffsetY: 0,
  flatOffsetX: 0,
  flatOffsetY: 0,
  bendDimOffsets: {},
  totalHeightDimOffset: 0,
  totalWidthDimOffset: 0,
};

export const MATERIAL_PRESETS: Array<{ name: string; density: number; kFactor: number }> = [
  { name: 'Aluminium 1060', density: 2705, kFactor: 0.38333 },
  { name: 'Aluminium 1050A', density: 2705, kFactor: 0.38333 },
  { name: 'Aluminium 5251', density: 2690, kFactor: 0.4 },
  { name: 'Mild Steel (CR4)', density: 7850, kFactor: 0.42 },
  { name: 'Stainless Steel 304', density: 8000, kFactor: 0.44 },
  { name: 'Galvanised Steel', density: 7850, kFactor: 0.42 },
];

export const RAL_COLORS: Record<string, string> = {
  'PPC Ral 7016': '#383E42', // Anthracite Grey
  'PPC Ral 9005': '#161618', // Jet Black
  'PPC Ral 9010': '#F1EFE7', // Pure White
  'PPC Ral 7015': '#4F5358', // Slate Grey
  'PPC Ral 7035': '#C8CBC7', // Light Grey
  'PPC Ral 6005': '#1F4032', // Moss Green
  'PPC Ral 5011': '#1D2939', // Steel Blue
  'Mill Finish': '#BFC6CE',
};

export function todayFormatted(): string {
  const d = new Date();
  const day = d.getDate();
  const month = d.toLocaleString('en-GB', { month: 'long' });
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
}

export interface PresetDefinition {
  id: string;
  name: string;
  subtitle: string;
  project: PressingProject;
}

export const PRESETS: PresetDefinition[] = [
  {
    id: 'example-pressing',
    name: 'Example Pressing',
    subtitle: '3mm Al 1060 · 500mm · 4 sections (matches PDF)',
    project: {
      sections: [
        { id: 's1', length: 30, angle: 95 },
        { id: 's2', length: 150.57, angle: 265 },
        { id: 's3', length: 50, angle: 315 },
        { id: 's4', length: 30, angle: 0 },
      ],
      part: {
        material: 'Aluminium 1060',
        densityKgPerM3: 2705,
        finish: 'PPC Ral 7016',
        thickness: 3,
        bendRadius: 3,
        autoBendRadius: true,
        extrusionLength: 500,
        leftEndCut: 'square',
        rightEndCut: 'square',
        endCutAngle: 45,
        ears: 'top',
        earConfig: { ...DEFAULT_EAR_CONFIG },
        kFactor: 0.38333,
      },
      titleBlock: {
        title: 'Example Pressing',
        dwgNo: '',
        rev: '1',
        drawnBy: 'APF',
        checkedBy: 'DJF',
        approvedBy: 'APF',
        date: '21 December 2026',
        revisions: [
          {
            zone: '',
            rev: '1',
            description: 'FIRST RELEASE',
            date: '21 December 2026',
            approved: 'APF',
          },
        ],
      },
      drawing: {
        scaleMode: 'auto',
        breakLongView: true,
        showProfileDimensions: false,
        bendDimMode: 'nearest',
        showBendNotes: true,
        showWeight: false,
      },
      layout: { ...DEFAULT_LAYOUT, bendDimOffsets: {} },
    },
  },
  {
    id: 'site-sketch-2mm',
    name: 'Site Sketch (2mm Al)',
    subtitle: '2mm Al · 1000mm · 3-section drip flashing',
    project: {
      sections: [
        { id: 's1', length: 10, angle: 116.57 },
        { id: 's2', length: 22.36, angle: 243.43 },
        { id: 's3', length: 25, angle: 0 },
      ],
      part: {
        material: 'Aluminium 1060',
        densityKgPerM3: 2705,
        finish: 'PPC Ral 7016',
        thickness: 2,
        bendRadius: 2,
        autoBendRadius: true,
        extrusionLength: 1000,
        leftEndCut: 'square',
        rightEndCut: 'square',
        endCutAngle: 45,
        ears: 'top',
        earConfig: { ...DEFAULT_EAR_CONFIG },
        kFactor: 0.38333,
      },
      titleBlock: {
        title: 'Drip Flashing 2mm',
        dwgNo: 'FENG-002',
        rev: '1',
        drawnBy: 'APF',
        checkedBy: 'DJF',
        approvedBy: 'APF',
        date: todayFormatted(),
        revisions: [
          {
            zone: '',
            rev: '1',
            description: 'FIRST RELEASE',
            date: todayFormatted(),
            approved: 'APF',
          },
        ],
      },
      drawing: {
        scaleMode: 'auto',
        breakLongView: true,
        showProfileDimensions: true,
        bendDimMode: 'nearest',
        showBendNotes: true,
        showWeight: true,
      },
      layout: { ...DEFAULT_LAYOUT, bendDimOffsets: {} },
    },
  },
  {
    id: 'parapet-capping',
    name: 'Parapet Capping',
    subtitle: '3mm Al · 1500mm · 5-section roof coping',
    project: {
      sections: [
        { id: 's1', length: 20, angle: 315 },
        { id: 's2', length: 65, angle: 270 },
        { id: 's3', length: 280, angle: 270 },
        { id: 's4', length: 65, angle: 315 },
        { id: 's5', length: 20, angle: 0 },
      ],
      part: {
        material: 'Aluminium 1060',
        densityKgPerM3: 2705,
        finish: 'PPC Ral 7016',
        thickness: 3,
        bendRadius: 3,
        autoBendRadius: true,
        extrusionLength: 1500,
        leftEndCut: 'square',
        rightEndCut: 'square',
        endCutAngle: 45,
        ears: 'top',
        earConfig: { ...DEFAULT_EAR_CONFIG },
        kFactor: 0.38333,
      },
      titleBlock: {
        title: 'Parapet Coping 280mm',
        dwgNo: 'FENG-003',
        rev: '1',
        drawnBy: 'APF',
        checkedBy: 'DJF',
        approvedBy: 'APF',
        date: todayFormatted(),
        revisions: [
          {
            zone: '',
            rev: '1',
            description: 'FIRST RELEASE',
            date: todayFormatted(),
            approved: 'APF',
          },
        ],
      },
      drawing: {
        scaleMode: 'auto',
        breakLongView: true,
        showProfileDimensions: true,
        bendDimMode: 'nearest',
        showBendNotes: true,
        showWeight: true,
      },
      layout: { ...DEFAULT_LAYOUT, bendDimOffsets: {} },
    },
  },
  {
    id: 'z-flashing',
    name: 'Z-Flashing',
    subtitle: '3mm Al · 1200mm · 3-section Z profile',
    project: {
      sections: [
        { id: 's1', length: 40, angle: 90 },
        { id: 's2', length: 80, angle: 270 },
        { id: 's3', length: 40, angle: 0 },
      ],
      part: {
        material: 'Aluminium 1060',
        densityKgPerM3: 2705,
        finish: 'PPC Ral 9005',
        thickness: 3,
        bendRadius: 3,
        autoBendRadius: true,
        extrusionLength: 1200,
        leftEndCut: 'square',
        rightEndCut: 'square',
        endCutAngle: 45,
        ears: 'top',
        earConfig: { ...DEFAULT_EAR_CONFIG },
        kFactor: 0.38333,
      },
      titleBlock: {
        title: 'Z-Flashing 40x80x40',
        dwgNo: 'FENG-004',
        rev: '1',
        drawnBy: 'APF',
        checkedBy: 'DJF',
        approvedBy: 'APF',
        date: todayFormatted(),
        revisions: [
          {
            zone: '',
            rev: '1',
            description: 'FIRST RELEASE',
            date: todayFormatted(),
            approved: 'APF',
          },
        ],
      },
      drawing: {
        scaleMode: 'auto',
        breakLongView: true,
        showProfileDimensions: true,
        bendDimMode: 'nearest',
        showBendNotes: true,
        showWeight: true,
      },
      layout: { ...DEFAULT_LAYOUT, bendDimOffsets: {} },
    },
  },
];
