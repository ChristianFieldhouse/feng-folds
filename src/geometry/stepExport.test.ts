import { describe, expect, it } from 'vitest';
import { PRESETS } from '../presets';
import { computePressing } from './sheetMetal';
import { generatePressingSTEP } from './stepExport';

interface ParsedStep {
  entities: Map<number, string>;
}

function parseStepEntities(stepText: string): ParsedStep {
  const entities = new Map<number, string>();
  const lines = stepText.split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^#(\d+)=(.+);$/);
    if (m) {
      const id = Number(m[1]);
      expect(entities.has(id)).toBe(false);
      entities.set(id, m[2]);
    }
  }
  return { entities };
}

function verifyWatertightManifoldSTEP(stepText: string, expectedSolids: number) {
  expect(stepText.startsWith('ISO-10303-21;')).toBe(true);
  expect(stepText.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true);
  expect(stepText).toContain('AUTOMOTIVE_DESIGN');
  expect(stepText).toContain('SI_UNIT(.MILLI.,.METRE.)');
  expect(stepText).not.toContain('NaN');
  expect(stepText).not.toContain('Infinity');

  const { entities } = parseStepEntities(stepText);

  // 1. Verify every #id reference exists
  for (const [, body] of entities) {
    const refs = body.matchAll(/#(\d+)/g);
    for (const r of refs) {
      const refId = Number(r[1]);
      expect(entities.has(refId)).toBe(true);
    }
  }

  // 2. Find all MANIFOLD_SOLID_BREP shells and verify watertight edge pairing & loop closure
  const solidBodies = Array.from(entities.entries()).filter(([, b]) =>
    b.startsWith('MANIFOLD_SOLID_BREP(')
  );
  expect(solidBodies).toHaveLength(expectedSolids);

  const getEdgeCurveVerts = (ecId: number): [number, number] => {
    const body = entities.get(ecId)!;
    const m = body.match(/^EDGE_CURVE\('',#(\d+),#(\d+),/);
    expect(m).not.toBeNull();
    return [Number(m![1]), Number(m![2])];
  };

  for (const [, solidBody] of solidBodies) {
    const shellMatch = solidBody.match(/#(\d+)\)$/);
    expect(shellMatch).not.toBeNull();
    const shellBody = entities.get(Number(shellMatch![1]))!;
    const faceIds = Array.from(shellBody.matchAll(/#(\d+)/g)).map((m) => Number(m[1]));
    expect(faceIds.length).toBeGreaterThanOrEqual(4);

    // Track every EDGE_CURVE usage: must appear EXACTLY once .T. and once .F. in a watertight manifold shell!
    const edgeUsage = new Map<number, { t: number; f: number }>();

    for (const fid of faceIds) {
      const fBody = entities.get(fid)!;
      const boundMatches = fBody.match(/^ADVANCED_FACE\('',\(([^)]+)\),#(\d+),(\.[TF]\.)\)$/);
      expect(boundMatches).not.toBeNull();
      const boundIds = Array.from(boundMatches![1].matchAll(/#(\d+)/g)).map((m) => Number(m[1]));

      for (const bid of boundIds) {
        const bBody = entities.get(bid)!;
        const loopMatch = bBody.match(/#(\d+),\.T\.\)$/);
        expect(loopMatch).not.toBeNull();
        const loopBody = entities.get(Number(loopMatch![1]))!;
        const oeIds = Array.from(loopBody.matchAll(/#(\d+)/g)).map((m) => Number(m[1]));
        expect(oeIds.length).toBeGreaterThanOrEqual(2);

        // Verify head-to-tail closed vertex chain in every EDGE_LOOP
        const chain: Array<[number, number]> = [];
        for (const oeId of oeIds) {
          const oeBody = entities.get(oeId)!;
          const om = oeBody.match(/^ORIENTED_EDGE\('',\*,\*,#(\d+),(\.[TF]\.)\)$/);
          expect(om).not.toBeNull();
          const ecId = Number(om![1]);
          const isForward = om![2] === '.T.';
          const cur = edgeUsage.get(ecId) ?? { t: 0, f: 0 };
          if (isForward) cur.t++;
          else cur.f++;
          edgeUsage.set(ecId, cur);

          const [v1, v2] = getEdgeCurveVerts(ecId);
          chain.push(isForward ? [v1, v2] : [v2, v1]);
        }

        for (let k = 0; k < chain.length; k++) {
          const curEnd = chain[k][1];
          const nextStart = chain[(k + 1) % chain.length][0];
          expect(curEnd).toBe(nextStart);
        }
      }
    }

    // Watertight manifold proof: EVERY edge curve has t === 1 and f === 1
    for (const [, usage] of edgeUsage) {
      expect(usage.t).toBe(1);
      expect(usage.f).toBe(1);
    }

    // 3. Geometric incidence proof: every vertex lies on its PLANE or CYLINDRICAL_SURFACE to < 1e-4 mm!
    const getPoint = (ptId: number): [number, number, number] => {
      const m = entities.get(ptId)!.match(/^CARTESIAN_POINT\('',\(([^,]+),([^,]+),([^)]+)\)\)$/);
      expect(m).not.toBeNull();
      return [Number(m![1]), Number(m![2]), Number(m![3])];
    };
    const getDir = (dId: number): [number, number, number] => {
      const m = entities.get(dId)!.match(/^DIRECTION\('',\(([^,]+),([^,]+),([^)]+)\)\)$/);
      expect(m).not.toBeNull();
      return [Number(m![1]), Number(m![2]), Number(m![3])];
    };
    const getVertCoord = (vId: number): [number, number, number] => {
      const m = entities.get(vId)!.match(/^VERTEX_POINT\('',#(\d+)\)$/);
      expect(m).not.toBeNull();
      return getPoint(Number(m![1]));
    };
    const getAxis = (axId: number) => {
      const m = entities.get(axId)!.match(/^AXIS2_PLACEMENT_3D\('',#(\d+),#(\d+),#(\d+)\)$/);
      expect(m).not.toBeNull();
      return {
        o: getPoint(Number(m![1])),
        z: getDir(Number(m![2])),
        x: getDir(Number(m![3])),
      };
    };

    for (const fid of faceIds) {
      const fBody = entities.get(fid)!;
      const fm = fBody.match(/^ADVANCED_FACE\('',\(([^)]+)\),#(\d+),(\.[TF]\.)\)$/)!;
      const surfBody = entities.get(Number(fm[2]))!;
      const boundIds = Array.from(fm[1].matchAll(/#(\d+)/g)).map((m) => Number(m[1]));

      // Collect all vertices on this face
      const faceVerts: Array<[number, number, number]> = [];
      for (const bid of boundIds) {
        const bBody = entities.get(bid)!;
        const loopId = Number(bBody.match(/#(\d+),\.T\.\)$/)![1]);
        const loopBody = entities.get(loopId)!;
        for (const oem of loopBody.matchAll(/#(\d+)/g)) {
          const oeBody = entities.get(Number(oem[1]))!;
          const ecId = Number(oeBody.match(/#(\d+)/)![1]);
          const [v1, v2] = getEdgeCurveVerts(ecId);
          faceVerts.push(getVertCoord(v1), getVertCoord(v2));
        }
      }

      if (surfBody.startsWith('PLANE(')) {
        const ax = getAxis(Number(surfBody.match(/#(\d+)/)![1]));
        for (const p of faceVerts) {
          const dist =
            (p[0] - ax.o[0]) * ax.z[0] +
            (p[1] - ax.o[1]) * ax.z[1] +
            (p[2] - ax.o[2]) * ax.z[2];
          expect(Math.abs(dist)).toBeLessThan(1e-4);
        }
      } else if (surfBody.startsWith('CYLINDRICAL_SURFACE(')) {
        const cm = surfBody.match(/^CYLINDRICAL_SURFACE\('',#(\d+),([^)]+)\)$/)!;
        const ax = getAxis(Number(cm[1]));
        const r = Number(cm[2]);
        for (const p of faceVerts) {
          const dx = p[0] - ax.o[0];
          const dy = p[1] - ax.o[1];
          const dz = p[2] - ax.o[2];
          const proj = dx * ax.z[0] + dy * ax.z[1] + dz * ax.z[2];
          const rx = dx - proj * ax.z[0];
          const ry = dy - proj * ax.z[1];
          const rz = dz - proj * ax.z[2];
          const radDist = Math.hypot(rx, ry, rz);
          expect(Math.abs(radDist - r)).toBeLessThan(1e-4);
        }
      }
    }
  }
}

describe('ISO-10303-21 STEP AP214 B-Rep exporter', () => {
  it('exports single watertight analytic STEP solid with fused ears for Example Pressing (square ends)', () => {
    const example = PRESETS[0].project;
    const pressing = computePressing(example.sections, example.part);
    const step = generatePressingSTEP(pressing, example.part, example.titleBlock.title);

    // 1 single fused solid (pressing body + 2 hanging ears merged into one MANIFOLD_SOLID_BREP!)
    verifyWatertightManifoldSTEP(step, 1);
    expect(step).toContain('CYLINDRICAL_SURFACE');
    expect(step).toContain('CIRCLE');
    expect(step).toContain('PLANE');
    expect(step).toContain('FACE_BOUND'); // Ø5 ear through-holes
  });

  it('exports single watertight analytic STEP solid with BOTH top and bottom ears fused', () => {
    const example = PRESETS[0].project;
    const part = { ...example.part, ears: 'both' as const };
    const pressing = computePressing(example.sections, part);
    const step = generatePressingSTEP(pressing, part, 'Both Ears Pressing');

    verifyWatertightManifoldSTEP(step, 1);
    // 4 ears × 2 faces (Ref + Opp) = 8 inner FACE_BOUND hole loops
    const holeBounds = step.match(/FACE_BOUND\(/g) ?? [];
    expect(holeBounds).toHaveLength(8);
  });

  it('exports single watertight laser-cut-then-folded STEP with fused ears and square 90° ear flange edge for 45° mitred ends', () => {
    const example = PRESETS[0].project;
    const part = {
      ...example.part,
      leftEndCut: 'mitre-ext' as const,
      rightEndCut: 'mitre-ext' as const,
      endCutAngle: 45,
      ears: 'both' as const,
    };
    const pressing = computePressing(example.sections, part);
    const step = generatePressingSTEP(pressing, part, 'Mitred Pressing');

    verifyWatertightManifoldSTEP(step, 1);
    expect(step).toContain('PLANE');
    expect(step).toContain('CYLINDRICAL_SURFACE'); // Ø10 outer / Ø5 hole on hanging ears
    expect(step).toContain('FACE_BOUND');

    // Verify Section 1's top-edge vertices on BOTH faces (x=0 and x=-3) share the EXACT same Z (150.0 / 350.0)
    // proving there is ZERO 45° slant where the hanging ears attach!
    const topPts = Array.from(
      step.matchAll(/CARTESIAN_POINT\('',\(([^,]+),0\.0,([^)]+)\)\)/g)
    ).map((m) => ({ x: Number(m[1]), z: Number(m[2]) }));
    const leftTopRef = topPts.find((p) => Math.abs(p.x - 0) < 1e-4 && p.z < 250);
    const leftTopOpp = topPts.find((p) => Math.abs(p.x - -3) < 1e-4 && p.z < 250);
    expect(leftTopRef).toBeDefined();
    expect(leftTopOpp).toBeDefined();
    expect(leftTopRef!.z).toBeCloseTo(leftTopOpp!.z, 4);
    expect(leftTopRef!.z).toBeCloseTo(150.0, 2);
  });

  it('exports single watertight STEP for 45° flat-bevel cut ends with top ears', () => {
    const example = PRESETS[0].project;
    const part = {
      ...example.part,
      leftEndCut: 'square' as const,
      rightEndCut: 'flat-bevel' as const,
      endCutAngle: 45,
      ears: 'top' as const,
    };
    const pressing = computePressing(example.sections, part);
    const step = generatePressingSTEP(pressing, part, 'Flat Bevel Pressing');

    verifyWatertightManifoldSTEP(step, 1);
  });
});
