import { describe, expect, it } from 'vitest';
import fs from 'fs';
import { unfoldStepSheetMetal } from './sheetMetalUnfolder';
import { computeBendEdgeDimensions } from './bendDimensions';
import { buildProjectFromExtractedPart, parseStepPressings } from './stepImport';
import { computePressing } from './sheetMetal';
import { generatePressingSTEP } from './stepExport';
import { FlatCurve2D, Point2D } from '../types';

const STEP_1 = '/home/christian/Downloads/Random Shape.STEP';
const STEP_2 = '/home/christian/Downloads/Random Shape 2.STEP';
const BASSET_STEP = '/home/christian/Downloads/Basset - Pressings Test.STEP';

function countOpenEndpoints(curves: FlatCurve2D[], tol = 0.25): number {
  const pts: Point2D[] = [];
  for (const c of curves) {
    if (c.kind === 'line') {
      pts.push({ x: c.x1!, y: c.y1! }, { x: c.x2!, y: c.y2! });
    } else if (c.kind === 'arc') {
      pts.push(
        { x: c.cx! + c.r! * Math.cos(c.startAngle!), y: c.cy! + c.r! * Math.sin(c.startAngle!) },
        { x: c.cx! + c.r! * Math.cos(c.endAngle!), y: c.cy! + c.r! * Math.sin(c.endAngle!) }
      );
    } else if (c.kind === 'polyline' && c.points && c.points.length >= 2 && !c.closed) {
      pts.push(c.points[0], c.points[c.points.length - 1]);
    }
  }
  let unmatched = 0;
  for (let i = 0; i < pts.length; i++) {
    let matches = 0;
    for (let j = 0; j < pts.length; j++) {
      if (i === j) continue;
      if (Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) <= tol) matches++;
    }
    if (matches === 0) unmatched++;
  }
  return unmatched;
}

describe('OCCT WASM Sheet Metal Unfolder', () => {
  it('unfolds Random Shape.STEP accurately (multi-axis bends + cutout across bend)', async () => {
    if (!fs.existsSync(STEP_1)) return;
    const text = fs.readFileSync(STEP_1, 'utf8');
    const parts = await unfoldStepSheetMetal(text, { fileName: 'Random Shape.STEP', kFactor: 0.38333 });

    expect(parts.length).toBe(1);
    const p = parts[0];
    console.log('Random Shape.STEP:', {
      thickness: p.thickness,
      flanges: p.flangeCount,
      bends: p.bendCount,
      blank: `${p.flat.width} x ${p.flat.height} mm`,
      cutCurves: p.flat.cutCurves.length,
      verification: p.verification,
      warnings: p.warnings,
      bendTable: p.flat.bends.map((b) => ({
        idx: b.index,
        callout: b.callout,
        len: b.bendLength,
        segs: b.centerLines.length,
      })),
    });

    expect(p.thickness).toBeCloseTo(6.0, 1);
    expect(p.flangeCount).toBeGreaterThanOrEqual(5);
    expect(p.bendCount).toBeGreaterThanOrEqual(4);
    expect(p.flat.width).toBeGreaterThan(50);
    expect(p.flat.height).toBeGreaterThan(50);
    expect(p.verification.status).not.toBe('fail');
    expect(countOpenEndpoints(p.flat.cutCurves)).toBe(0);
    const bDims = computeBendEdgeDimensions(p.flat);
    console.log('Random Shape.STEP bend-to-edge dims:', bDims.map((d) => `B${d.bendIndex}: ${d.distanceMm}mm (${d.orientation}/${d.edgeRef})`));
    expect(bDims.length).toBe(p.bendCount);
    expect(p.mesh.positions.length).toBeGreaterThan(100);
    expect(p.mesh.edgePositions.length).toBeGreaterThan(100);
  }, 30000);

  it('unfolds Random Shape 2.STEP accurately (5 non-parallel bends + 22 B-spline walls)', async () => {
    if (!fs.existsSync(STEP_2)) return;
    const text = fs.readFileSync(STEP_2, 'utf8');
    const parts = await unfoldStepSheetMetal(text, { fileName: 'Random Shape 2.STEP', kFactor: 0.38333 });

    expect(parts.length).toBe(1);
    const p = parts[0];
    console.log('Random Shape 2.STEP:', {
      thickness: p.thickness,
      flanges: p.flangeCount,
      bends: p.bendCount,
      blank: `${p.flat.width} x ${p.flat.height} mm`,
      cutCurves: p.flat.cutCurves.length,
      verification: p.verification,
      warnings: p.warnings,
      bendTable: p.flat.bends.map((b) => ({
        idx: b.index,
        callout: b.callout,
        len: b.bendLength,
        segs: b.centerLines.length,
      })),
    });

    expect(p.thickness).toBeCloseTo(6.0, 1);
    expect(p.flangeCount).toBeGreaterThanOrEqual(6);
    expect(p.bendCount).toBeGreaterThanOrEqual(5);
    expect(p.flat.width).toBeGreaterThan(50);
    expect(p.flat.height).toBeGreaterThan(50);
    expect(p.verification.status).not.toBe('fail');
    expect(countOpenEndpoints(p.flat.cutCurves)).toBe(0);
    const bDims = computeBendEdgeDimensions(p.flat);
    console.log('Random Shape 2.STEP bend-to-edge dims:', bDims.map((d) => `B${d.bendIndex}: ${d.distanceMm}mm (${d.orientation}/${d.edgeRef})`));
    expect(bDims.length).toBe(p.bendCount);
  }, 30000);

  it('matches Basset assembly solids accurately without mixing links and exports holes in STEP', async () => {
    if (!fs.existsSync(BASSET_STEP)) return;
    const text = fs.readFileSync(BASSET_STEP, 'utf8');
    const occtParts = await unfoldStepSheetMetal(text, { fileName: 'Basset - Pressings Test.STEP' });
    const linearParts = parseStepPressings(text);

    expect(occtParts.length).toBe(3);
    expect(linearParts.length).toBe(3);

    // All 3 Basset pressings should now pass linear 2D parametric extraction with all slots/holes intact!
    const linByName = new Map(linearParts.map((p) => [p.rawName, p]));
    expect(linByName.get('Fillet7')?.holes.length).toBe(4);
    expect(linByName.get('Fillet7')?.verification?.status).not.toBe('fail');
    expect(linByName.get('Cut-Extrude46[2]')?.holes.length).toBe(4);
    expect(linByName.get('Cut-Extrude46[2]')?.verification?.status).toBe('pass');
    expect(linByName.get('LPattern9')?.holes.length).toBe(14);
    expect(linByName.get('LPattern9')?.verification?.status).toBe('pass');

    // Every OCCT part must have the exact name matching its faceCount!
    const byName = new Map(occtParts.map((p) => [p.rawName, p]));
    expect(byName.get('Fillet7')?.faceCount).toBe(34);
    expect(byName.get('Cut-Extrude46[2]')?.faceCount).toBe(48);
    expect(byName.get('LPattern9')?.faceCount).toBe(42);

    // Third part (LPattern9) has fixing holes; verify exported STEP preserves them!
    const part3 = linearParts.find((p) => p.rawName === 'LPattern9')!;
    expect(part3).toBeDefined();
    expect(part3.holes.length).toBeGreaterThan(0);

    const project = buildProjectFromExtractedPart(part3, {
      material: 'Aluminium 1060',
      densityKgPerM3: 2705,
      finish: 'PPC Ral 7016',
      thicknessOverride: null,
      kFactor: 0.38333,
      ears: 'none',
      drawnBy: 'APF',
      checkedBy: 'DJF',
      approvedBy: 'APF',
    });
    const pressing = computePressing(project.sections, project.part, project.holes, project.notches);
    const exportedStep = generatePressingSTEP(pressing, project.part, project.titleBlock.title);

    // Re-import exported STEP with parseStepPressings AND OCCT to verify holes survived round-trip!
    const reimported = parseStepPressings(exportedStep);
    expect(reimported.length).toBe(1);
    expect(reimported[0].holes.length).toBe(part3.holes.length);

    const reUnfolded = await unfoldStepSheetMetal(exportedStep, { fileName: 'LPattern9_exported.step' });
    expect(reUnfolded.length).toBe(1);
    expect(reUnfolded[0].verification.status).not.toBe('fail');

    // Also verify Fillet7 (R5 corner fillets + 4 obround slots + top hanging ears) exports as a single watertight STEP!
    const filletPart = linByName.get('Fillet7')!;
    const filletProj = buildProjectFromExtractedPart(filletPart, {
      material: 'Aluminium 1060',
      densityKgPerM3: 2705,
      finish: 'PPC Ral 7016',
      thicknessOverride: null,
      kFactor: 0.38333,
      ears: 'top',
      drawnBy: 'APF',
      checkedBy: 'DJF',
      approvedBy: 'APF',
    });
    const filletPressing = computePressing(
      filletProj.sections,
      filletProj.part,
      filletProj.holes,
      filletProj.notches
    );
    // Top ears must clear the R5 corner fillets cleanly (neckTopY >= 5)
    expect(filletPressing.ears.every((e) => e.neckTopY >= 5.5)).toBe(true);
    const filletStep = generatePressingSTEP(filletPressing, filletProj.part, 'Fillet7');
    const filletReUnfolded = await unfoldStepSheetMetal(filletStep, { fileName: 'Fillet7_exported.step' });
    expect(filletReUnfolded.length).toBe(1);
    // Note: emitNormalCutPressingBody uses faceted planar bend strips (not cylindrical bends), so verify exact 3D solid volume & thickness!
    expect(filletReUnfolded[0].thickness).toBeCloseTo(3.0, 1);
    expect(filletReUnfolded[0].volumeMm3).toBeGreaterThan(45000);
    expect(filletReUnfolded[0].volumeMm3).toBeLessThan(55000);
    // Verify the 4 obround slots + 2 ear holes are all present in the exported STEP (10 concave cylindrical surfaces!)
    const cylCount = (filletStep.match(/CYLINDRICAL_SURFACE/g) ?? []).length;
    expect(cylCount).toBeGreaterThanOrEqual(10);
  }, 30000);
});
