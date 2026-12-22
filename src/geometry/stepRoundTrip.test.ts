import { describe, expect, it } from 'vitest';
import { computePressing } from './sheetMetal';
import { generatePressingSTEP } from './stepExport';
import { parseStepPressings } from './stepImport';
import { DEFAULT_EAR_CONFIG } from '../presets';
import { EndCutMode, PartParams, SectionRow } from '../types';

interface RoundTripCase {
  name: string;
  sections: Array<{ length: number; angle: number }>;
  thickness?: number;
  bendRadius?: number;
  extrusionLength?: number;
  /** Optional 3D rigid-body rotation (Euler XYZ degrees) + translation to simulate assembly coordinates */
  pose?: { rx: number; ry: number; rz: number; tx: number; ty: number; tz: number };
}

/**
 * Applies a rigid 3D rotation + translation to every CARTESIAN_POINT and DIRECTION
 * in a STEP file to simulate arbitrary SolidWorks assembly placement.
 */
function transformStepPose(
  stepText: string,
  rxDeg: number,
  ryDeg: number,
  rzDeg: number,
  tx: number,
  ty: number,
  tz: number
): string {
  const rx = (rxDeg * Math.PI) / 180;
  const ry = (ryDeg * Math.PI) / 180;
  const rz = (rzDeg * Math.PI) / 180;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  // R = Rz * Ry * Rx
  const r00 = cz * cy;
  const r01 = cz * sy * sx - sz * cx;
  const r02 = cz * sy * cx + sz * sx;
  const r10 = sz * cy;
  const r11 = sz * sy * sx + cz * cx;
  const r12 = sz * sy * cx - cz * sx;
  const r20 = -sy;
  const r21 = cy * sx;
  const r22 = cy * cx;

  const rot = (x: number, y: number, z: number): [number, number, number] => [
    r00 * x + r01 * y + r02 * z,
    r10 * x + r11 * y + r12 * z,
    r20 * x + r21 * y + r22 * z,
  ];
  const fmt = (n: number) => (Math.abs(n) < 1e-10 ? '0.0' : n.toFixed(9));

  return stepText
    .replace(
      /CARTESIAN_POINT\('([^']*)',\(([^,]+),([^,]+),([^)]+)\)\)/g,
      (_, label, x, y, z) => {
        const [nx, ny, nz] = rot(parseFloat(x), parseFloat(y), parseFloat(z));
        return `CARTESIAN_POINT('${label}',(${fmt(nx + tx)},${fmt(ny + ty)},${fmt(nz + tz)}))`;
      }
    )
    .replace(
      /DIRECTION\('([^']*)',\(([^,]+),([^,]+),([^)]+)\)\)/g,
      (_, label, x, y, z) => {
        const [nx, ny, nz] = rot(parseFloat(x), parseFloat(y), parseFloat(z));
        return `DIRECTION('${label}',(${fmt(nx)},${fmt(ny)},${fmt(nz)}))`;
      }
    );
}

/**
 * Generates a SolidWorks-style analytic mitred STEP file (analytic CYLINDRICAL_SURFACE bends
 * + tilted 3D planar mitre end caps) by shearing Z along X on a square-end analytic STEP.
 * This mirrors how SolidWorks exports 3D-mitred sheet-metal assemblies!
 */
function makeSolidWorksStyleMitredStep(
  sections: SectionRow[],
  part: PartParams,
  leftMode: EndCutMode,
  rightMode: EndCutMode,
  angleDeg: number
): string {
  const sqPart: PartParams = { ...part, leftEndCut: 'square', rightEndCut: 'square', ears: 'none' };
  const pressing = computePressing(sections, sqPart);
  const sqStep = generatePressingSTEP(pressing, sqPart, 'Mitred_SW');

  const L = part.extrusionLength;
  const tanCut = Math.tan((angleDeg * Math.PI) / 180);
  const { minX, maxX } = pressing.profileBounds;

  const zLeftOfX = (x: number) => {
    if (leftMode === 'mitre-ext') return (maxX - x) * tanCut;
    if (leftMode === 'mitre-int') return (x - minX) * tanCut;
    return 0;
  };
  const zRightOfX = (x: number) => {
    if (rightMode === 'mitre-ext') return L - (maxX - x) * tanCut;
    if (rightMode === 'mitre-int') return L - (x - minX) * tanCut;
    return L;
  };

  const leftSlope = leftMode === 'mitre-ext' ? -tanCut : leftMode === 'mitre-int' ? tanCut : 0;
  const rightSlope = rightMode === 'mitre-ext' ? tanCut : rightMode === 'mitre-int' ? -tanCut : 0;
  const fmt = (n: number) => (Math.abs(n) < 1e-10 ? '0.0' : n.toFixed(9));

  // Update Z of every CARTESIAN_POINT on z=0 or z=L planes, and tilt the two end cap PLANE normals
  let out = sqStep.replace(
    /CARTESIAN_POINT\('([^']*)',\(([^,]+),([^,]+),([^)]+)\)\)/g,
    (_, label, xs, ys, zs) => {
      const x = parseFloat(xs);
      const y = parseFloat(ys);
      const z = parseFloat(zs);
      if (Math.abs(z) < 1e-4) {
        return `CARTESIAN_POINT('${label}',(${fmt(x)},${fmt(y)},${fmt(zLeftOfX(x))}))`;
      }
      if (Math.abs(z - L) < 1e-4) {
        return `CARTESIAN_POINT('${label}',(${fmt(x)},${fmt(y)},${fmt(zRightOfX(x))}))`;
      }
      return `CARTESIAN_POINT('${label}',(${xs},${ys},${zs}))`;
    }
  );

  // Tilt end cap PLANE normals: (0,0,-1) -> norm(leftSlope, 0, -1), (0,0,1) -> norm(-rightSlope, 0, 1)
  // Only tilt directions referenced by PLANE axes (leave cylinder +Z axes vertical!)
  const planeDirIds = new Set<number>();
  const lines = out.split('\n');
  const entityMap = new Map<number, string>();
  for (const line of lines) {
    const m = line.match(/^#(\d+)=(.+);$/);
    if (m) entityMap.set(Number(m[1]), m[2]);
  }
  for (const [, body] of entityMap) {
    const pm = body.match(/^PLANE\('',#(\d+)\)$/);
    if (!pm) continue;
    const axBody = entityMap.get(Number(pm[1])) ?? '';
    const am = axBody.match(/^AXIS2_PLACEMENT_3D\('',#(\d+),#(\d+),#(\d+)\)$/);
    if (am) planeDirIds.add(Number(am[2]));
  }

  out = lines
    .map((line) => {
      const m = line.match(/^#(\d+)=DIRECTION\('([^']*)',\(([^,]+),([^,]+),([^)]+)\)\);$/);
      if (!m || !planeDirIds.has(Number(m[1]))) return line;
      const x = parseFloat(m[3]);
      const y = parseFloat(m[4]);
      const z = parseFloat(m[5]);
      if (Math.abs(x) < 1e-6 && Math.abs(y) < 1e-6 && Math.abs(z + 1) < 1e-6 && leftSlope !== 0) {
        const len = Math.hypot(leftSlope, 1);
        return `#${m[1]}=DIRECTION('${m[2]}',(${fmt(leftSlope / len)},0.0,${fmt(-1 / len)}));`;
      }
      if (Math.abs(x) < 1e-6 && Math.abs(y) < 1e-6 && Math.abs(z - 1) < 1e-6 && rightSlope !== 0) {
        const len = Math.hypot(rightSlope, 1);
        return `#${m[1]}=DIRECTION('${m[2]}',(${fmt(-rightSlope / len)},0.0,${fmt(1 / len)}));`;
      }
      return line;
    })
    .join('\n');

  return out;
}

const SQUARE_CASES: RoundTripCase[] = [
  {
    name: 'Flat plate (0 bends, 2mm x 800mm)',
    sections: [{ length: 120, angle: 0 }],
    thickness: 2,
    bendRadius: 2,
    extrusionLength: 800,
  },
  {
    name: '90° L-angle equal legs (3mm x 1000mm)',
    sections: [
      { length: 50, angle: 90 },
      { length: 50, angle: 0 },
    ],
    thickness: 3,
    bendRadius: 3,
    extrusionLength: 1000,
  },
  {
    name: '90° L-angle asymmetric thin sheet (1.5mm x 1500mm)',
    sections: [
      { length: 20, angle: 90 },
      { length: 280, angle: 0 },
    ],
    thickness: 1.5,
    bendRadius: 1.5,
    extrusionLength: 1500,
  },
  {
    name: 'Thick plate 90° L-angle larger radius (5mm, R=8mm)',
    sections: [
      { length: 60, angle: 90 },
      { length: 140, angle: 0 },
    ],
    thickness: 5,
    bendRadius: 8,
    extrusionLength: 900,
  },
  {
    name: '45° acute UP bend (3mm x 1200mm)',
    sections: [
      { length: 45, angle: 45 },
      { length: 200, angle: 0 },
    ],
    thickness: 3,
    bendRadius: 3,
    extrusionLength: 1200,
  },
  {
    name: '135° obtuse UP bend (3mm x 1200mm)',
    sections: [
      { length: 50, angle: 135 },
      { length: 180, angle: 0 },
    ],
    thickness: 3,
    bendRadius: 3,
    extrusionLength: 1200,
  },
  {
    name: '270° (90° DOWN) bend (3mm x 1000mm)',
    sections: [
      { length: 40, angle: 270 },
      { length: 160, angle: 0 },
    ],
    thickness: 3,
    bendRadius: 3,
    extrusionLength: 1000,
  },
  {
    name: '225° (45° DOWN) bend (4mm x 1100mm)',
    sections: [
      { length: 55, angle: 225 },
      { length: 190, angle: 0 },
    ],
    thickness: 4,
    bendRadius: 4,
    extrusionLength: 1100,
  },
  {
    name: 'U-channel asymmetric (70 / 68 / 25)',
    sections: [
      { length: 70, angle: 90 },
      { length: 68, angle: 90 },
      { length: 25, angle: 0 },
    ],
    thickness: 3,
    bendRadius: 3,
    extrusionLength: 1500,
  },
  {
    name: 'Z-profile 90°/270° (40 / 100 / 40)',
    sections: [
      { length: 40, angle: 90 },
      { length: 100, angle: 270 },
      { length: 40, angle: 0 },
    ],
    thickness: 3,
    bendRadius: 3,
    extrusionLength: 1200,
  },
  {
    name: 'Z-profile 120°/240° thin 2mm (35 / 110 / 45)',
    sections: [
      { length: 35, angle: 120 },
      { length: 110, angle: 240 },
      { length: 45, angle: 0 },
    ],
    thickness: 2,
    bendRadius: 2,
    extrusionLength: 1000,
  },
  {
    name: 'Top-hat 5-section profile (30/50/80/50/30)',
    sections: [
      { length: 30, angle: 90 },
      { length: 50, angle: 270 },
      { length: 80, angle: 270 },
      { length: 50, angle: 90 },
      { length: 30, angle: 0 },
    ],
    thickness: 3,
    bendRadius: 3,
    extrusionLength: 1400,
  },
  {
    name: 'C-channel lipped (20/60/100/60/20)',
    sections: [
      { length: 20, angle: 90 },
      { length: 60, angle: 90 },
      { length: 100, angle: 90 },
      { length: 60, angle: 90 },
      { length: 20, angle: 0 },
    ],
    thickness: 2,
    bendRadius: 2,
    extrusionLength: 1300,
  },
  {
    name: 'Complex 5-section Example Pressing (95°/260°/315°/88°)',
    sections: [
      { length: 50, angle: 95 },
      { length: 200, angle: 260 },
      { length: 80, angle: 315 },
      { length: 60, angle: 88 },
      { length: 40, angle: 0 },
    ],
    thickness: 3,
    bendRadius: 3,
    extrusionLength: 1500,
  },
  {
    name: 'Arbitrary 3D assembly pose (rotated 37°/52°/-28° & translated)',
    sections: [
      { length: 45, angle: 90 },
      { length: 150, angle: 135 },
      { length: 35, angle: 0 },
    ],
    thickness: 3,
    bendRadius: 3,
    extrusionLength: 1100,
    pose: { rx: 37, ry: 52, rz: -28, tx: 1420, ty: -630, tz: 880 },
  },
];

interface MitreCase {
  name: string;
  sections: Array<{ length: number; angle: number }>;
  leftEndCut: EndCutMode;
  rightEndCut: EndCutMode;
  endCutAngle: number;
  extrusionLength: number;
}

const MITRE_CASES: MitreCase[] = [
  {
    name: 'L-angle right 45° EXT mitre',
    sections: [{ length: 25, angle: 90 }, { length: 220, angle: 0 }],
    leftEndCut: 'square',
    rightEndCut: 'mitre-ext',
    endCutAngle: 45,
    extrusionLength: 1500,
  },
  {
    name: 'L-angle left 45° EXT mitre',
    sections: [{ length: 25, angle: 90 }, { length: 220, angle: 0 }],
    leftEndCut: 'mitre-ext',
    rightEndCut: 'square',
    endCutAngle: 45,
    extrusionLength: 1500,
  },
  {
    name: 'L-angle right 45° INT mitre',
    sections: [{ length: 25, angle: 90 }, { length: 220, angle: 0 }],
    leftEndCut: 'square',
    rightEndCut: 'mitre-int',
    endCutAngle: 45,
    extrusionLength: 1500,
  },
  {
    name: 'L-angle BOTH ends 45° EXT mitre',
    sections: [{ length: 30, angle: 90 }, { length: 180, angle: 0 }],
    leftEndCut: 'mitre-ext',
    rightEndCut: 'mitre-ext',
    endCutAngle: 45,
    extrusionLength: 1500,
  },
  {
    name: 'L-angle BOTH ends 45° INT mitre',
    sections: [{ length: 30, angle: 90 }, { length: 180, angle: 0 }],
    leftEndCut: 'mitre-int',
    rightEndCut: 'mitre-int',
    endCutAngle: 45,
    extrusionLength: 1500,
  },
  {
    name: 'U-channel right 45° INT mitre',
    sections: [{ length: 70, angle: 90 }, { length: 68, angle: 90 }, { length: 25, angle: 0 }],
    leftEndCut: 'square',
    rightEndCut: 'mitre-int',
    endCutAngle: 45,
    extrusionLength: 1200,
  },
  {
    name: 'L-angle right 30° EXT mitre',
    sections: [{ length: 30, angle: 90 }, { length: 200, angle: 0 }],
    leftEndCut: 'square',
    rightEndCut: 'mitre-ext',
    endCutAngle: 30,
    extrusionLength: 1500,
  },
  {
    name: 'L-angle right 60° EXT mitre',
    sections: [{ length: 30, angle: 90 }, { length: 140, angle: 0 }],
    leftEndCut: 'square',
    rightEndCut: 'mitre-ext',
    endCutAngle: 60,
    extrusionLength: 1500,
  },
];

describe('STEP Export -> Import Round-Trip Stress Suite', () => {
  describe('Square-end & 3D-posed analytic round-trips (15 geometries)', () => {
    for (const tc of SQUARE_CASES) {
      it(`exact <=0.1mm round-trip: ${tc.name}`, () => {
        const t = tc.thickness ?? 3;
        const r = tc.bendRadius ?? t;
        const L = tc.extrusionLength ?? 1000;
        const sections: SectionRow[] = tc.sections.map((s, idx) => ({
          id: `s-${idx}`,
          length: s.length,
          angle: s.angle,
        }));
        const part: PartParams = {
          material: 'Aluminium 1060',
          densityKgPerM3: 2705,
          finish: 'PPC Ral 7016',
          thickness: t,
          bendRadius: r,
          autoBendRadius: Math.abs(r - t) < 0.05,
          extrusionLength: L,
          leftEndCut: 'square',
          rightEndCut: 'square',
          endCutAngle: 45,
          ears: 'none',
          earConfig: { ...DEFAULT_EAR_CONFIG },
          kFactor: 0.38333,
        };

        const pressing = computePressing(sections, part);
        let stepText = generatePressingSTEP(pressing, part, tc.name);
        if (tc.pose) {
          stepText = transformStepPose(
            stepText,
            tc.pose.rx,
            tc.pose.ry,
            tc.pose.rz,
            tc.pose.tx,
            tc.pose.ty,
            tc.pose.tz
          );
        }

        const imported = parseStepPressings(stepText);
        expect(imported).toHaveLength(1);
        const out = imported[0];
        expect(out.error).toBeUndefined();

        expect(out.detectedThickness).toBeCloseTo(t, 1);
        if (sections.length > 1) {
          expect(out.detectedBendRadius).toBeCloseTo(r, 1);
        }
        expect(out.extrusionLength).toBeCloseTo(L, 1);
        expect(out.sections).toHaveLength(sections.length);

        expect(out.verification).toBeDefined();
        expect(out.verification!.profileMaxMm).toBeLessThanOrEqual(0.1);
        expect(out.verification!.maxDeviationMm).toBeLessThanOrEqual(0.1);
        expect(out.verification!.status).toBe('pass');
      });
    }
  });

  describe('SolidWorks-style analytic mitred STEP round-trips (8 geometries)', () => {
    for (const mc of MITRE_CASES) {
      it(`mitre round-trip: ${mc.name}`, () => {
        const sections: SectionRow[] = mc.sections.map((s, idx) => ({
          id: `m-${idx}`,
          length: s.length,
          angle: s.angle,
        }));
        const part: PartParams = {
          material: 'Aluminium 1060',
          densityKgPerM3: 2705,
          finish: 'PPC Ral 7016',
          thickness: 3,
          bendRadius: 3,
          autoBendRadius: true,
          extrusionLength: mc.extrusionLength,
          leftEndCut: mc.leftEndCut,
          rightEndCut: mc.rightEndCut,
          endCutAngle: mc.endCutAngle,
          ears: 'none',
          earConfig: { ...DEFAULT_EAR_CONFIG },
          kFactor: 0.38333,
        };

        const stepText = makeSolidWorksStyleMitredStep(
          sections,
          part,
          mc.leftEndCut,
          mc.rightEndCut,
          mc.endCutAngle
        );
        const imported = parseStepPressings(stepText);
        expect(imported).toHaveLength(1);
        const out = imported[0];
        expect(out.error).toBeUndefined();

        expect(out.detectedThickness).toBeCloseTo(3, 1);
        expect(out.sections).toHaveLength(sections.length);
        expect(out.leftEndCut).toBe(mc.leftEndCut);
        expect(out.rightEndCut).toBe(mc.rightEndCut);
        expect(out.endCutAngle).toBeCloseTo(mc.endCutAngle, 0);
        expect(out.notches).toHaveLength(0);

        // 2D cross-section profile must match to <= 0.1 mm, and 3D within the t*tan(angle) sheet-bevel bound
        const bevelBound = 3 * Math.tan((mc.endCutAngle * Math.PI) / 180) + 0.5;
        expect(out.verification).toBeDefined();
        expect(out.verification!.profileMaxMm).toBeLessThanOrEqual(0.1);
        expect(out.verification!.maxDeviationMm).toBeLessThanOrEqual(bevelBound);
        expect(out.verification!.status).not.toBe('fail');
      });
    }
  });
});
