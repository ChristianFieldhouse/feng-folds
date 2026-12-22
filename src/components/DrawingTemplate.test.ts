import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { SheetMetalDrawingSVG } from './SheetMetalDrawingSVG';
import type { SheetMetalProject } from '../types';

it('renders imported parts with the FEng approval grid and both faces per part', () => {
  const project = {
    material: 'Aluminium 1060', finish: 'PPC Ral 7016', densityKgPerM3: 2700, kFactor: 0.4,
    titleBlock: {
      title: 'Example', dwgNo: '', rev: 'A', qty: 3, drawnBy: 'APF',
      checkedBy: 'DJF', approvedBy: 'APF', date: '22 December 2026', revisions: [],
    },
    part: {
      dwgNo: 'Cut-Extrude7[1]', thickness: 6, volumeMm3: 144000,
      mesh: { positions: [], indices: [], normals: [], edgePositions: [] },
      flat: { width: 250, height: 100, flatAreaMm2: 24000, bends: [], cutCurves: [] },
    },
  } as unknown as SheetMetalProject;
  const svg = renderToStaticMarkup(createElement(SheetMetalDrawingSVG, { project }));
  expect(svg).not.toMatch(/FLAT COORDINATES|K-FACTOR|K=|BEND TABLE/);
  for (const label of ['Cut-Extrude7[1]', 'CK:', 'DJF', 'AP:', 'Area, both sides', '0.0480', 'PPC Ral 7016', 'EDGE VIEW', '6 mm']) {
    expect(svg).toContain(label);
  }
});
