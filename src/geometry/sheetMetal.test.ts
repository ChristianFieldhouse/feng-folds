import { describe, expect, it } from 'vitest';
import { PRESETS } from '../presets';
import { computePressing, sampleEdgeZAtS } from './sheetMetal';
import { generateFlatPatternDXF } from './dxfExport';
import { generateFlatPatternDXF } from './dxfExport';

describe('Sheet metal bend math vs Pressing Example.pdf', () => {
  it('reproduces SolidWorks Pressing Example.pdf dimensions to 0.1 mm', () => {
    const example = PRESETS[0].project;
    const result = computePressing(example.sections, example.part);

    expect(result.warnings).toHaveLength(0);
    expect(result.extrusionLength).toBeCloseTo(500.0, 2);
    expect(result.developedHeight).toBeCloseTo(237.2, 1);

    expect(result.bends).toHaveLength(3);
    // Bend 1: UP 85° R 3, 30.3 from top
    expect(result.bends[0].callout).toBe('UP 85° R 3');
    expect(result.bends[0].flatCenterFromTop).toBeCloseTo(30.3, 1);

    // Bend 2: DOWN 85° R 3, 58.4 from bottom
    expect(result.bends[1].callout).toBe('DOWN 85° R 3');
    expect(result.bends[1].flatCenterFromBottom).toBeCloseTo(58.4, 1);

    // Bend 3: DOWN 135° R 3, 20.4 from bottom
    expect(result.bends[2].callout).toBe('DOWN 135° R 3');
    expect(result.bends[2].flatCenterFromBottom).toBeCloseTo(20.4, 1);
  });

  it('places hanging ears flush with top edge with Ø10 outer / Ø5 hole', () => {
    const example = PRESETS[0].project;
    const result = computePressing(example.sections, example.part);

    expect(result.ears).toHaveLength(2);
    const leftEar = result.ears.find((e) => e.side === 'left')!;
    const rightEar = result.ears.find((e) => e.side === 'right')!;

    expect(leftEar.centerY).toBeCloseTo(5.0, 3);
    expect(leftEar.outerRadius).toBe(5);
    expect(leftEar.holeRadius).toBe(2.5);
    expect(leftEar.centerX).toBeCloseTo(-(4 + Math.sqrt(21)), 3);
    expect(rightEar.centerX).toBeCloseTo(500 + 4 + Math.sqrt(21), 3);
  });

  it('exports valid DXF with CUT, BEND, and ear CIRCLE entities', () => {
    const example = PRESETS[0].project;
    const result = computePressing(example.sections, example.part);
    const dxf = generateFlatPatternDXF(result);

    expect(dxf).toContain('ENTITIES');
    expect(dxf).toContain('CIRCLE');
    expect(dxf).toContain('ARC');
    expect(dxf).toContain('BEND');
    expect(dxf).toContain('UP 85 deg R 3');
    expect(dxf).toContain('DOWN 135 deg R 3');
    expect(dxf).toContain('EOF');
  });

  it('computes exact 45° external mitred ends and reduces blank weight accordingly', () => {
    const example = PRESETS[0].project;
    const square = computePressing(example.sections, example.part);
    const mitred = computePressing(example.sections, {
      ...example.part,
      leftEndCut: 'mitre-ext',
      rightEndCut: 'mitre-ext',
      endCutAngle: 45,
    });

    expect(mitred.warnings).toHaveLength(0);
    // Horizontal span of Example Pressing is ~150mm, so 45 deg external mitre insets ~150mm at back upstand
    expect(mitred.leftMaxInset).toBeGreaterThan(145);
    expect(mitred.leftMaxInset).toBeLessThan(156);
    expect(mitred.rightMaxInset).toBeCloseTo(mitred.leftMaxInset, 3);
    // Front drop (Bend 2 at x_max) reaches z=0 on left and z=500 on right (true long-point)
    const minLeftZ = Math.min(...mitred.flatLeftEdge.map((p) => p.z));
    const maxRightZ = Math.max(...mitred.flatRightEdge.map((p) => p.z));
    expect(minLeftZ).toBeCloseTo(0, 2);
    expect(maxRightZ).toBeCloseTo(500, 2);
    // Weight is reduced compared to square pressing
    expect(mitred.weightKg).toBeLessThan(square.weightKg);
  });

  it('matches SolidWorks Pressing Example comparison.DXF (5-section 45° internal mitre) to 0.01 mm', () => {
    const basePart = PRESETS[0].project.part;
    const sections = [
      { id: '1', length: 50, angle: 95 },
      { id: '2', length: 200, angle: 260 },
      { id: '3', length: 80, angle: 315 },
      { id: '4', length: 60, angle: 88 },
      { id: '5', length: 40, angle: 0 },
    ];
    const part = {
      ...basePart,
      extrusionLength: 1500,
      leftEndCut: 'mitre-int' as const,
      rightEndCut: 'mitre-int' as const,
      endCutAngle: 45,
      ears: 'top' as const,
    };

    const res = computePressing(sections, part);
    expect(res.warnings).toHaveLength(0);
    expect(res.developedHeight).toBeCloseTo(407.642, 2);

    // Verify all 10 flange start/end points against SolidWorks DXF coordinates
    const swChecks: Array<[number, number]> = [
      [0.0, 0.0],
      [47.251, 0.0],
      [53.408, 2.739],
      [245.624, 194.224],
      [251.419, 199.678],
      [311.899, 204.949],
      [321.677, 197.043],
      [364.085, 164.557],
      [370.749, 158.336],
      [407.642, 135.622],
    ];
    for (const [s, expectedZ] of swChecks) {
      expect(sampleEdgeZAtS(res.flatLeftEdge, s)).toBeCloseTo(expectedZ, 2);
      expect(sampleEdgeZAtS(res.flatRightEdge, s)).toBeCloseTo(1500 - expectedZ, 2);
    }
  });

  it('supports slotted holes (area & exact obround DXF LINE+ARC contour) and filleted corners', () => {
    const example = PRESETS[0].project;
    const baseRes = computePressing(example.sections, { ...example.part, ears: 'none' }, [], []);

    const slot = {
      id: 'slot-1',
      z: 200,
      s: 120,
      diameter: 6,
      slotLength: 18,
      slotAngle: 0,
    };
    const slotRes = computePressing(
      example.sections,
      {
        ...example.part,
        ears: 'none',
        cornerFillets: { topLeft: 10, topRight: 10, bottomLeft: 8, bottomRight: 8 },
      },
      [slot],
      [{ id: 'n1', side: 'left', depth: 40, sStart: 0, sEnd: 50, filletRadius: 6 }]
    );

    // Top-left corner is notched 40mm in + filleted R10, so flatLeftEdge[0].z = 40 + 10 = 50
    expect(slotRes.flatLeftEdge[0].z).toBeCloseTo(50, 1);
    // Top-right corner is square + filleted R10, so flatRightEdge[0].z = 500 - 10 = 490
    expect(slotRes.flatRightEdge[0].z).toBeCloseTo(490, 1);
    // Bottom-right corner is square + filleted R8, so last flatRightEdge.z = 500 - 8 = 492
    expect(slotRes.flatRightEdge[slotRes.flatRightEdge.length - 1].z).toBeCloseTo(492, 1);
    // Area is strictly smaller than un-notched/un-slotted blank
    expect(slotRes.flatAreaMm2).toBeLessThan(baseRes.flatAreaMm2 - 100);

    // DXF emits exact 180° ARCs for the obround slot (radius 3.0000)
    const dxf = generateFlatPatternDXF(slotRes);
    expect(dxf).toContain('\r\nARC\r\n');
    expect(dxf).toContain('3.0000');
  });
});
