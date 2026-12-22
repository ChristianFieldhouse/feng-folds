import { describe, expect, it } from 'vitest';
import { SheetMetalPart } from '../types';
import { areSheetMetalPartsIdentical } from './partDedupe';
import { buildDxfFilename, buildStepFilename } from '../utils/filenameUtils';

function makePart(overrides: Partial<SheetMetalPart> = {}): SheetMetalPart {
  return {
    id: 'p1',
    rawName: 'Bracket_1',
    title: 'Bracket 1',
    dwgNo: 'SM-01',
    thickness: 3,
    kFactor: 0.38333,
    volumeMm3: 150000,
    surfaceAreaMm2: 102000,
    flangeCount: 3,
    bendCount: 2,
    rootFlangeId: 0,
    flanges: [],
    flat: {
      cutCurves: [
        { kind: 'line', x1: 0, y1: 0, x2: 200, y2: 0 },
        { kind: 'line', x1: 200, y1: 0, x2: 200, y2: 100 },
        { kind: 'line', x1: 200, y1: 100, x2: 0, y2: 100 },
        { kind: 'line', x1: 0, y1: 100, x2: 0, y2: 0 },
      ],
      bends: [
        {
          id: 'b1',
          index: 1,
          parentFlangeId: 0,
          childFlangeId: 1,
          direction: 'UP',
          angleDeg: 90,
          insideRadius: 3,
          bendAllowance: 5.5,
          bendLength: 200,
          centerLines: [{ x1: 0, y1: 30, x2: 200, y2: 30 }],
          axis3D: { origin: [0, 0, 0], dir: [1, 0, 0] },
          callout: 'UP 90° R3',
        },
        {
          id: 'b2',
          index: 2,
          parentFlangeId: 1,
          childFlangeId: 2,
          direction: 'DOWN',
          angleDeg: 45,
          insideRadius: 3,
          bendAllowance: 2.75,
          bendLength: 200,
          centerLines: [{ x1: 0, y1: 70, x2: 200, y2: 70 }],
          axis3D: { origin: [0, 0, 0], dir: [1, 0, 0] },
          callout: 'DOWN 45° R3',
        },
      ],
      width: 200,
      height: 100,
      flatAreaMm2: 20000,
    },
    mesh: {
      positions: [],
      normals: [],
      indices: [],
      edgePositions: [],
      faceIds: [],
      bounds: { min: [0, 0, 0], max: [200, 100, 30] },
    },
    warnings: [],
    verification: { status: 'pass', areaErrorPct: 0.2, summary: 'Exact unfold' },
    ...overrides,
  };
}

describe('partDedupe', () => {
  it('matches identical parts even when rotated 90 degrees or flipped upside down', () => {
    const a = makePart({ id: 'p1' });
    const b = makePart({
      id: 'p2',
      rawName: 'Bracket_2',
      title: 'Bracket 2',
      flat: {
        ...a.flat,
        width: 100.2,
        height: 199.9,
        bends: [
          { ...a.flat.bends[1], direction: 'UP' },
          { ...a.flat.bends[0], direction: 'DOWN' },
        ],
      },
    });

    expect(areSheetMetalPartsIdentical(a, b)).toBe(true);
  });

  it('does not merge parts with different blank dimensions, thickness, or bend angles', () => {
    const a = makePart({ id: 'p1' });
    const thicker = makePart({ id: 'p2', thickness: 4 });
    const wider = makePart({ id: 'p3', flat: { ...a.flat, width: 250 } });
    const differentBend = makePart({
      id: 'p4',
      flat: {
        ...a.flat,
        bends: [a.flat.bends[0], { ...a.flat.bends[1], angleDeg: 60 }],
      },
    });

    expect(areSheetMetalPartsIdentical(a, thicker)).toBe(false);
    expect(areSheetMetalPartsIdentical(a, wider)).toBe(false);
    expect(areSheetMetalPartsIdentical(a, differentBend)).toBe(false);
  });

  it('formats DXF and STEP filenames as Name (thickness, Material, N OFF).EXT', () => {
    expect(
      buildDxfFilename('Bracket 23', {
        thicknessMm: 3,
        material: '1050 Aluminium',
        qty: 4,
      })
    ).toBe('Bracket 23 (3mm, 1050 Aluminium, 4 OFF).DXF');

    expect(
      buildStepFilename('End Cap', {
        thicknessMm: 2.5,
        material: 'Stainless Steel 304',
        qty: 1,
      })
    ).toBe('End Cap (2.5mm, Stainless Steel 304, 1 OFF).STEP');
  });
});
