import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { buildProjectFromExtractedPart, parseStepPressings } from './stepImport';
import { computePressing } from './sheetMetal';
import { generateFlatPatternDXF } from './dxfExport';

describe('STEP B-Rep sheet-metal profile importer', () => {
  it('extracts all 3 Orchard House pressings with exact lengths, angles, thickness, and hole counts', () => {
    const stepPath = path.resolve(
      __dirname,
      '../../conservatory-orchard-house Sample Output.STEP'
    );
    const stepText = fs.readFileSync(stepPath, 'utf-8');
    const parts = parseStepPressings(stepText);

    expect(parts).toHaveLength(3);

    const byCode = new Map(parts.map((p) => [p.dwgNo, p]));

    // 1. ORCHARD-HOUSE-015: 42.43 @ 45°, 320.00 @ 0°, 3mm x 2028.25mm, 4 fixing holes
    const p015 = byCode.get('ORCHARD-HOUSE-015')!;
    expect(p015).toBeDefined();
    expect(p015.error).toBeUndefined();
    expect(p015.detectedThickness).toBeCloseTo(3.0, 2);
    expect(p015.detectedBendRadius).toBeCloseTo(3.0, 2);
    expect(p015.extrusionLength).toBeCloseTo(2028.25, 1);
    expect(p015.holeCount).toBe(4);
    expect(p015.sections).toHaveLength(2);
    expect(p015.sections[0].length).toBeCloseTo(42.43, 1);
    expect(p015.sections[0].angle).toBeCloseTo(45.0, 1);
    expect(p015.sections[1].length).toBeCloseTo(320.0, 1);
    expect(p015.sections[1].angle).toBe(0);

    // 2. ORCHARD-HOUSE-013: 15.00 @ 90°, 345.50 @ 0°, 3mm x 2028.25mm, 6 fixing holes
    const p013 = byCode.get('ORCHARD-HOUSE-013')!;
    expect(p013).toBeDefined();
    expect(p013.error).toBeUndefined();
    expect(p013.detectedThickness).toBeCloseTo(3.0, 2);
    expect(p013.extrusionLength).toBeCloseTo(2028.25, 1);
    expect(p013.holeCount).toBe(6);
    expect(p013.sections).toHaveLength(2);
    expect(p013.sections[0].length).toBeCloseTo(15.0, 1);
    expect(p013.sections[0].angle).toBeCloseTo(90.0, 1);
    expect(p013.sections[1].length).toBeCloseTo(345.5, 1);

    // 3. ORCHARD-HOUSE-020: 70 @ 90°, 68 @ 90°, 25 @ 0°, 3mm x 2028.25mm, 0 holes
    const p020 = byCode.get('ORCHARD-HOUSE-020')!;
    expect(p020).toBeDefined();
    expect(p020.error).toBeUndefined();
    expect(p020.detectedThickness).toBeCloseTo(3.0, 2);
    expect(p020.extrusionLength).toBeCloseTo(2028.25, 1);
    expect(p020.holeCount).toBe(0);
    expect(p020.sections).toHaveLength(3);
    expect(p020.sections[0].length).toBeCloseTo(70.0, 1);
    expect(p020.sections[0].angle).toBeCloseTo(90.0, 1);
    expect(p020.sections[1].length).toBeCloseTo(68.0, 1);
    expect(p020.sections[1].angle).toBeCloseTo(90.0, 1);
    expect(p020.sections[2].length).toBeCloseTo(25.0, 1);

    // Verify holes propagated on 015 & 013 (non-mirrored right-handed Z coords)
    expect(p015.holes).toHaveLength(4);
    expect(p015.holes.map((h) => h.z)).toEqual([278.25, 828.25, 1378.25, 1928.25]);
    expect(p015.holes[0].diameter).toBeCloseTo(5.5, 1);
    expect(p015.holes[0].cskDiameter).toBeCloseTo(11.2, 1);

    expect(p013.holes).toHaveLength(6);
    expect(p013.holes[0].diameter).toBeCloseTo(5.5, 1);

    // Verify 63.5mm right flange notch propagated on 020 (right-handed, non-mirrored)
    expect(p020.notches).toHaveLength(1);
    expect(p020.notches[0].side).toBe('right');
    expect(p020.notches[0].depth).toBeCloseTo(63.5, 1);

    // Verify DXF output includes holes for 015 and notch step for 020
    const defaults = {
      material: 'Aluminium 1060',
      densityKgPerM3: 2705,
      finish: 'PPC Ral 7016',
      thicknessOverride: null,
      kFactor: 0.38333,
      ears: 'none' as const,
      drawnBy: 'APF',
      checkedBy: 'DJF',
      approvedBy: 'APF',
    };
    const proj015 = buildProjectFromExtractedPart(p015, defaults);
    const dxf015 = generateFlatPatternDXF(
      computePressing(proj015.sections, proj015.part, proj015.holes, proj015.notches)
    );
    expect(dxf015).toContain('D5.5 CSK D11.2');
    expect(dxf015).toContain('278.2500');
    expect(dxf015).toContain('1928.2500');

    // Verify 3D round-trip confidence check passes within 0.1 mm on all 3 square/notched parts
    for (const p of [p015, p013, p020]) {
      expect(p.verification).toBeDefined();
      expect(p.verification!.status).toBe('pass');
      expect(p.verification!.maxDeviationMm).toBeLessThanOrEqual(0.1);
      expect(p.verification!.profileMaxMm).toBeLessThanOrEqual(0.1);
    }

    const proj020 = buildProjectFromExtractedPart(p020, defaults);
    const dxf020 = generateFlatPatternDXF(
      computePressing(proj020.sections, proj020.part, proj020.holes, proj020.notches)
    );
    expect(dxf020).toContain('1964.7500');
  });

  it('extracts 45° mitred corner pressings in corner test.STEP with correct mitre direction and zero false notches', () => {
    const cornerPath = '/home/christian/Downloads/conservatory-orchard-house corner test.STEP';
    if (!fs.existsSync(cornerPath)) return;
    const parts = parseStepPressings(fs.readFileSync(cornerPath, 'utf-8'));
    expect(parts).toHaveLength(3);

    const byCode = new Map(parts.map((p) => [p.dwgNo, p]));

    // 016: 15mm vertical lip (Sec 1) + 345.5mm horizontal web (Sec 2), LEFT 45° EXT mitre (right-handed, non-mirrored!), 0 notches!
    const p016 = byCode.get('ORCHARD-HOUSE-016')!;
    expect(p016.sections[0].length).toBeCloseTo(15.0, 1);
    expect(p016.sections[1].length).toBeCloseTo(345.5, 1);
    expect(p016.leftEndCut).toBe('mitre-ext');
    expect(p016.rightEndCut).toBe('square');
    expect(p016.endCutAngle).toBeCloseTo(45, 1);
    expect(p016.notches).toHaveLength(0);

    // 017: 320mm vertical (Sec 1) + 42.43mm @ 45° (Sec 2), LEFT 45° INT mitre (-2.12mm offset, non-mirrored!), 0 notches!
    const p017 = byCode.get('ORCHARD-HOUSE-017')!;
    expect(p017.sections[0].length).toBeCloseTo(320.0, 1);
    expect(p017.sections[1].length).toBeCloseTo(42.43, 1);
    expect(p017.extrusionLength).toBeCloseTo(2020.75, 1);
    expect(p017.leftEndCut).toBe('mitre-int');
    expect(p017.rightEndCut).toBe('square');
    expect(p017.leftMitreOffset).toBeCloseTo(-2.12, 1);
    expect(p017.endCutAngle).toBeCloseTo(45, 1);
    expect(p017.notches).toHaveLength(0);

    // 022: 70 / 68 / 25 U-channel, RIGHT 45° INT mitre with +2.38mm mitre offset, true L=2020.75, 0 notches!
    const p022 = byCode.get('ORCHARD-HOUSE-022')!;
    expect(p022.sections).toHaveLength(3);
    expect(p022.extrusionLength).toBeCloseTo(2020.75, 1);
    expect(p022.leftEndCut).toBe('square');
    expect(p022.rightEndCut).toBe('mitre-int');
    expect(p022.endCutAngle).toBeCloseTo(45, 1);
    expect(p022.rightMitreOffset).toBeCloseTo(2.38, 1);
    expect(p022.notches).toHaveLength(0);

    // Verify 3D round-trip confidence check: ALL 3 corner parts (016, 017, 022) hit <= 0.1mm green pass!
    for (const p of [p016, p017, p022]) {
      expect(p.verification?.status).toBe('pass');
      expect(p.verification?.maxDeviationMm).toBeLessThanOrEqual(0.1);
      expect(p.verification?.profileMaxMm).toBeLessThanOrEqual(0.1);
    }
  });
});
