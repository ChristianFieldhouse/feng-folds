import { ComputedPressing, EarPlacement, FlatHole, PartParams, Point2D } from '../types';
import { sampleEdgeZAtS } from './sheetMetal';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

function v3(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function add3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function scale3(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function norm3(a: Vec3): Vec3 {
  const len = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / len, y: a.y / len, z: a.z / len };
}

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function fmtNum(n: number): string {
  const clean = Math.abs(n) < 1e-12 ? 0 : n;
  // Format with 9-digit precision so long-span plane/direction normals stay < 1e-7 mm
  let s = clean.toFixed(9).replace(/0+$/, '');
  if (s.endsWith('.')) s += '0';
  if (s === '-0.0') s = '0.0';
  return s;
}

function escStep(str: string): string {
  return (str || 'Pressing').replace(/'/g, "''").replace(/[^\x20-\x7E]/g, ' ');
}

function orthonormalRefDir(normal: Vec3): Vec3 {
  const n = norm3(normal);
  const helper = Math.abs(n.x) < 0.8 ? v3(1, 0, 0) : v3(0, 1, 0);
  return norm3(cross3(helper, n));
}

class StepWriter {
  private nextId = 1;
  private lines: string[] = [];

  add(entity: string): number {
    const id = this.nextId++;
    this.lines.push(`#${id}=${entity};`);
    return id;
  }

  point(p: Vec3): number {
    return this.add(`CARTESIAN_POINT('',(${fmtNum(p.x)},${fmtNum(p.y)},${fmtNum(p.z)}))`);
  }

  dir(d: Vec3): number {
    const n = norm3(d);
    return this.add(`DIRECTION('',(${fmtNum(n.x)},${fmtNum(n.y)},${fmtNum(n.z)}))`);
  }

  axis2(origin: Vec3, zAxis: Vec3, xAxis?: Vec3): number {
    const o = this.point(origin);
    const z = norm3(zAxis);
    let x = xAxis ? sub3(xAxis, scale3(z, dot3(xAxis, z))) : orthonormalRefDir(z);
    if (Math.hypot(x.x, x.y, x.z) < 1e-8) x = orthonormalRefDir(z);
    const zId = this.dir(z);
    const xId = this.dir(x);
    return this.add(`AXIS2_PLACEMENT_3D('',#${o},#${zId},#${xId})`);
  }

  vertex(p: Vec3): number {
    const pt = this.point(p);
    return this.add(`VERTEX_POINT('',#${pt})`);
  }

  lineEdge(v1Id: number, v2Id: number, p1: Vec3, p2: Vec3): number {
    const d = sub3(p2, p1);
    const ptId = this.point(p1);
    const dirId = this.dir(d);
    const vecId = this.add(`VECTOR('',#${dirId},1.0)`);
    const lineId = this.add(`LINE('',#${ptId},#${vecId})`);
    return this.add(`EDGE_CURVE('',#${v1Id},#${v2Id},#${lineId},.T.)`);
  }

  /**
   * Circle arc edge from v1 to v2 centered at `center` with plane normal `normal`.
   * If `ccw` is true, arc sweeps CCW around `normal` from v1 to v2 (same_sense=.T.).
   * If `ccw` is false, arc sweeps CW around `normal` from v1 to v2 (same_sense=.F.).
   */
  circleEdge(
    v1Id: number,
    v2Id: number,
    center: Vec3,
    normal: Vec3,
    radius: number,
    p1: Vec3,
    ccw: boolean
  ): number {
    const refDir = norm3(sub3(p1, center));
    const axId = this.axis2(center, normal, refDir);
    const circId = this.add(`CIRCLE('',#${axId},${fmtNum(radius)})`);
    return this.add(`EDGE_CURVE('',#${v1Id},#${v2Id},#${circId},${ccw ? '.T.' : '.F.'})`);
  }

  /**
   * Exact ellipse arc edge (cylinder of radius r along Z intersected by plane z = z0 + m*x).
   */
  ellipseEdge(
    v1Id: number,
    v2Id: number,
    center: Vec3,
    zAxis: Vec3,
    xAxis: Vec3,
    semiMajor: number,
    semiMinor: number,
    ccwInXY: boolean
  ): number {
    const axId = this.axis2(center, zAxis, xAxis);
    const ellId = this.add(`ELLIPSE('',#${axId},${fmtNum(semiMajor)},${fmtNum(semiMinor)})`);
    return this.add(`EDGE_CURVE('',#${v1Id},#${v2Id},#${ellId},${ccwInXY ? '.T.' : '.F.'})`);
  }

  orientedEdge(edgeId: number, forward: boolean): number {
    return this.add(`ORIENTED_EDGE('',*,*,#${edgeId},${forward ? '.T.' : '.F.'})`);
  }

  faceOuterBound(orientedEdgeIds: number[]): number {
    const loopId = this.add(`EDGE_LOOP('',(${orientedEdgeIds.map((id) => `#${id}`).join(',')}))`);
    return this.add(`FACE_OUTER_BOUND('',#${loopId},.T.)`);
  }

  faceInnerBound(orientedEdgeIds: number[]): number {
    const loopId = this.add(`EDGE_LOOP('',(${orientedEdgeIds.map((id) => `#${id}`).join(',')}))`);
    return this.add(`FACE_BOUND('',#${loopId},.T.)`);
  }

  planeFace(origin: Vec3, outwardNormal: Vec3, boundIds: number[], xRef?: Vec3): number {
    const axId = this.axis2(origin, outwardNormal, xRef);
    const planeId = this.add(`PLANE('',#${axId})`);
    return this.add(`ADVANCED_FACE('',(${boundIds.map((id) => `#${id}`).join(',')}),#${planeId},.T.)`);
  }

  cylinderFace(
    axisOrigin: Vec3,
    axisDir: Vec3,
    radius: number,
    outwardRadially: boolean,
    boundIds: number[],
    xRef?: Vec3
  ): number {
    const axId = this.axis2(axisOrigin, axisDir, xRef);
    const cylId = this.add(`CYLINDRICAL_SURFACE('',#${axId},${fmtNum(radius)})`);
    return this.add(
      `ADVANCED_FACE('',(${boundIds.map((id) => `#${id}`).join(',')}),#${cylId},${
        outwardRadially ? '.T.' : '.F.'
      })`
    );
  }

  solidBrep(name: string, faceIds: number[]): number {
    const shellId = this.add(`CLOSED_SHELL('',(${faceIds.map((id) => `#${id}`).join(',')}))`);
    return this.add(`MANIFOLD_SOLID_BREP('${escStep(name)}',#${shellId})`);
  }

  buildFile(title: string, solidIds: number[]): string {
    const originAx = this.axis2(v3(0, 0, 0), v3(0, 0, 1), v3(1, 0, 0));
    const appCtx = this.add(`APPLICATION_CONTEXT('automotive design')`);
    this.add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${appCtx})`);
    const prodCtx = this.add(`PRODUCT_CONTEXT('',#${appCtx},'mechanical')`);
    const prod = this.add(`PRODUCT('${escStep(title)}','${escStep(title)}','',(#${prodCtx}))`);
    const prodCat = this.add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part','',(#${prod}))`);
    void prodCat;
    const pdf = this.add(`PRODUCT_DEFINITION_FORMATION('','',#${prod})`);
    const pdCtx = this.add(`PRODUCT_DEFINITION_CONTEXT('part definition',#${appCtx},'design')`);
    const pd = this.add(`PRODUCT_DEFINITION('design','',#${pdf},#${pdCtx})`);
    const pds = this.add(`PRODUCT_DEFINITION_SHAPE('','',#${pd})`);

    // Millimeter + radian + steradian units
    const lenUnit = this.add(`(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))`);
    const angUnit = this.add(`(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))`);
    const solidAngUnit = this.add(`(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())`);
    const uncert = this.add(
      `UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.0E-5),#${lenUnit},'distance_accuracy_value','confusion accuracy')`
    );
    const geomCtx = this.add(
      `(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${uncert}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lenUnit},#${angUnit},#${solidAngUnit}))REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))`
    );

    const items = [`#${originAx}`, ...solidIds.map((id) => `#${id}`)].join(',');
    const shapeRep = this.add(`ADVANCED_BREP_SHAPE_REPRESENTATION('${escStep(title)}',(${items}),#${geomCtx})`);
    this.add(`SHAPE_DEFINITION_REPRESENTATION(#${pds},#${shapeRep})`);

    const now = new Date().toISOString().slice(0, 19);
    const safeTitle = escStep(title);
    const header = [
      'ISO-10303-21;',
      'HEADER;',
      `FILE_DESCRIPTION(('FEng Folds Sheet Metal Pressing'),'2;1');`,
      `FILE_NAME('${safeTitle}.step','${now}',('FEng Ltd'),('Fieldhouse Engineering Ltd'),'FEng Folds STEP Exporter','FEng Folds','');`,
      `FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));`,
      'ENDSEC;',
      'DATA;',
    ];

    return [...header, ...this.lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
  }
}



interface SharedEdgeCache {
  getEdge: (va: number, vb: number, pa: Vec3, pb: Vec3) => { id: number; forward: boolean };
}

function createEdgeCache(w: StepWriter): SharedEdgeCache {
  const map = new Map<string, { id: number; a: number; b: number }>();
  return {
    getEdge(va: number, vb: number, pa: Vec3, pb: Vec3) {
      const lo = Math.min(va, vb);
      const hi = Math.max(va, vb);
      const key = `${lo}_${hi}`;
      const existing = map.get(key);
      if (existing) {
        return { id: existing.id, forward: existing.a === va };
      }
      const id = w.lineEdge(va, vb, pa, pb);
      map.set(key, { id, a: va, b: vb });
      return { id, forward: true };
    },
  };
}

interface FusedEarResult {
  /** Oriented edges along Ref face detour:
   * - side === 'right': vRef1 -> vEarRef1 -> (arc) -> vEarRef2 -> vRef2
   * - side === 'left':  vRef2 -> vEarRef2 -> (arc) -> vEarRef1 -> vRef1
   */
  refDetourOEs: number[];
  /** Oriented edges along Opp face detour:
   * - side === 'right': vOpp2 -> vEarOpp2 -> (arc) -> vEarOpp1 -> vOpp1
   * - side === 'left':  vOpp1 -> vEarOpp1 -> (arc) -> vEarOpp2 -> vOpp2
   */
  oppDetourOEs: number[];
  refHoleBoundId: number;
  oppHoleBoundId: number;
}

/**
 * Emits all ear outer side faces (2 planar neck walls + Ø10 outer CYLINDRICAL_SURFACE)
 * and inner Ø5 through-hole walls (2 semicircular CYLINDRICAL_SURFACEs), returning
 * the exact Ref/Opp outer detour oriented edges and inner hole FACE_BOUNDs so the ear
 * is fused directly into the single watertight pressing MANIFOLD_SOLID_BREP.
 */
function emitFusedEarGeometry(
  w: StepWriter,
  cache: SharedEdgeCache,
  faceIds: number[],
  side: 'left' | 'right',
  vRef1: number,
  vRef2: number,
  vOpp1: number,
  vOpp2: number,
  pRef1: Vec3,
  pRef2: Vec3,
  pOpp1: Vec3,
  pOpp2: Vec3,
  part: PartParams
): FusedEarResult {
  const ec = part.earConfig;
  const rOut = ec.outerRadius;
  const rHole = ec.holeRadius;
  const zSign = side === 'right' ? 1 : -1;
  const uOut = v3(0, 0, zSign);

  const segDir = norm3(v3(pRef2.x - pRef1.x, pRef2.y - pRef1.y, 0));
  const nOpp = norm3(sub3(pOpp1, pRef1));
  const nRef = scale3(nOpp, -1);
  const t = dist3(pRef1, pOpp1);

  const halfN = 0.5 * Math.hypot(pRef2.x - pRef1.x, pRef2.y - pRef1.y);
  const circleDx = Math.sqrt(Math.max(0.01, rOut * rOut - halfN * halfN));

  // Ensure neck extends past both attachment vertices even on sloped cut edges
  const zNeckBase =
    side === 'right' ? Math.max(pRef1.z, pRef2.z) : Math.min(pRef1.z, pRef2.z);
  const zNeck = zNeckBase + zSign * ec.neckLength;
  const zCenter = zNeck + zSign * circleDx;

  const pEarRef1 = v3(pRef1.x, pRef1.y, zNeck);
  const pEarRef2 = v3(pRef2.x, pRef2.y, zNeck);
  const pEarOpp1 = v3(pOpp1.x, pOpp1.y, zNeck);
  const pEarOpp2 = v3(pOpp2.x, pOpp2.y, zNeck);

  const vEarRef1 = w.vertex(pEarRef1);
  const vEarRef2 = w.vertex(pEarRef2);
  const vEarOpp1 = w.vertex(pEarOpp1);
  const vEarOpp2 = w.vertex(pEarOpp2);

  const midRefXY = scale3(add3(pRef1, pRef2), 0.5);
  const centerRef = v3(midRefXY.x, midRefXY.y, zCenter);
  const centerOpp = add3(centerRef, scale3(nOpp, t));

  const oe = (va: number, vb: number, pa: Vec3, pb: Vec3) => {
    const e = cache.getEdge(va, vb, pa, pb);
    return w.orientedEdge(e.id, e.forward);
  };

  // Outer Ø10 circular arcs (both defined CCW around nRef)
  let eArcRef: number;
  let eArcOpp: number;
  let refDetourOEs: number[];
  let oppDetourOEs: number[];

  if (side === 'right') {
    eArcRef = w.circleEdge(vEarRef1, vEarRef2, centerRef, nRef, rOut, pEarRef1, true);
    eArcOpp = w.circleEdge(vEarOpp1, vEarOpp2, centerOpp, nRef, rOut, pEarOpp1, true);

    refDetourOEs = [
      oe(vRef1, vEarRef1, pRef1, pEarRef1),
      w.orientedEdge(eArcRef, true),
      oe(vEarRef2, vRef2, pEarRef2, pRef2),
    ];
    oppDetourOEs = [
      oe(vOpp2, vEarOpp2, pOpp2, pEarOpp2),
      w.orientedEdge(eArcOpp, false),
      oe(vEarOpp1, vOpp1, pEarOpp1, pOpp1),
    ];

    // Neck wall at s1 (outward normal = -segDir)
    faceIds.push(
      w.planeFace(
        pRef1,
        scale3(segDir, -1),
        [
          w.faceOuterBound([
            oe(vEarRef1, vRef1, pEarRef1, pRef1),
            oe(vRef1, vOpp1, pRef1, pOpp1),
            oe(vOpp1, vEarOpp1, pOpp1, pEarOpp1),
            oe(vEarOpp1, vEarRef1, pEarOpp1, pEarRef1),
          ]),
        ],
        uOut
      )
    );
    // Outer Ø10 cylindrical wall (convex -> outwardRadially = true)
    faceIds.push(
      w.cylinderFace(
        centerRef,
        nRef,
        rOut,
        true,
        [
          w.faceOuterBound([
            w.orientedEdge(eArcRef, false),
            oe(vEarRef1, vEarOpp1, pEarRef1, pEarOpp1),
            w.orientedEdge(eArcOpp, true),
            oe(vEarOpp2, vEarRef2, pEarOpp2, pEarRef2),
          ]),
        ],
        uOut
      )
    );
    // Neck wall at s2 (outward normal = +segDir)
    faceIds.push(
      w.planeFace(
        pRef2,
        segDir,
        [
          w.faceOuterBound([
            oe(vRef2, vEarRef2, pRef2, pEarRef2),
            oe(vEarRef2, vEarOpp2, pEarRef2, pEarOpp2),
            oe(vEarOpp2, vOpp2, pEarOpp2, pOpp2),
            oe(vOpp2, vRef2, pOpp2, pRef2),
          ]),
        ],
        uOut
      )
    );
  } else {
    eArcRef = w.circleEdge(vEarRef2, vEarRef1, centerRef, nRef, rOut, pEarRef2, true);
    eArcOpp = w.circleEdge(vEarOpp2, vEarOpp1, centerOpp, nRef, rOut, pEarOpp2, true);

    refDetourOEs = [
      oe(vRef2, vEarRef2, pRef2, pEarRef2),
      w.orientedEdge(eArcRef, true),
      oe(vEarRef1, vRef1, pEarRef1, pRef1),
    ];
    oppDetourOEs = [
      oe(vOpp1, vEarOpp1, pOpp1, pEarOpp1),
      w.orientedEdge(eArcOpp, false),
      oe(vEarOpp2, vOpp2, pEarOpp2, pOpp2),
    ];

    // Neck wall at s1 (outward normal = -segDir)
    faceIds.push(
      w.planeFace(
        pRef1,
        scale3(segDir, -1),
        [
          w.faceOuterBound([
            oe(vRef1, vEarRef1, pRef1, pEarRef1),
            oe(vEarRef1, vEarOpp1, pEarRef1, pEarOpp1),
            oe(vEarOpp1, vOpp1, pEarOpp1, pOpp1),
            oe(vOpp1, vRef1, pOpp1, pRef1),
          ]),
        ],
        uOut
      )
    );
    // Outer Ø10 cylindrical wall (convex -> outwardRadially = true)
    faceIds.push(
      w.cylinderFace(
        centerRef,
        nRef,
        rOut,
        true,
        [
          w.faceOuterBound([
            w.orientedEdge(eArcRef, false),
            oe(vEarRef2, vEarOpp2, pEarRef2, pEarOpp2),
            w.orientedEdge(eArcOpp, true),
            oe(vEarOpp1, vEarRef1, pEarOpp1, pEarRef1),
          ]),
        ],
        uOut
      )
    );
    // Neck wall at s2 (outward normal = +segDir)
    faceIds.push(
      w.planeFace(
        pRef2,
        segDir,
        [
          w.faceOuterBound([
            oe(vEarRef2, vRef2, pEarRef2, pRef2),
            oe(vRef2, vOpp2, pRef2, pOpp2),
            oe(vOpp2, vEarOpp2, pOpp2, pEarOpp2),
            oe(vEarOpp2, vEarRef2, pEarOpp2, pEarRef2),
          ]),
        ],
        uOut
      )
    );
  }

  // Inner Ø5 through-hole (2 semicircular arcs, zero 360° seam ambiguity)
  const pHRef = [
    add3(centerRef, scale3(uOut, rHole)),
    add3(centerRef, scale3(uOut, -rHole)),
  ];
  const pHOpp = [
    add3(centerOpp, scale3(uOut, rHole)),
    add3(centerOpp, scale3(uOut, -rHole)),
  ];
  const vHRef = pHRef.map((p) => w.vertex(p));
  const vHOpp = pHOpp.map((p) => w.vertex(p));

  const eHRef = [
    w.circleEdge(vHRef[0], vHRef[1], centerRef, nRef, rHole, pHRef[0], true),
    w.circleEdge(vHRef[1], vHRef[0], centerRef, nRef, rHole, pHRef[1], true),
  ];
  const eHOpp = [
    w.circleEdge(vHOpp[0], vHOpp[1], centerOpp, nRef, rHole, pHOpp[0], true),
    w.circleEdge(vHOpp[1], vHOpp[0], centerOpp, nRef, rHole, pHOpp[1], true),
  ];

  // Ref face inner bound (CW around nRef -> reversed eHRef)
  const refHoleBoundId = w.faceInnerBound([
    w.orientedEdge(eHRef[1], false),
    w.orientedEdge(eHRef[0], false),
  ]);
  // Opp face inner bound (CW around nOpp = CCW around nRef -> forward eHOpp)
  const oppHoleBoundId = w.faceInnerBound([
    w.orientedEdge(eHOpp[0], true),
    w.orientedEdge(eHOpp[1], true),
  ]);

  // 2 semicircular concave cylindrical hole walls
  for (let k = 0; k < 2; k++) {
    const i = k;
    const j = (k + 1) % 2;
    const bound = w.faceOuterBound([
      w.orientedEdge(eHRef[k], true),
      oe(vHRef[j], vHOpp[j], pHRef[j], pHOpp[j]),
      w.orientedEdge(eHOpp[k], false),
      oe(vHOpp[i], vHRef[i], pHOpp[i], pHRef[i]),
    ]);
    faceIds.push(w.cylinderFace(centerRef, nRef, rHole, false, [bound], uOut));
  }

  return { refDetourOEs, oppDetourOEs, refHoleBoundId, oppHoleBoundId };
}

/**
 * Emits a watertight through-hole (circular or obround slot) on a straight flange,
 * pushing its concave cylindrical / planar wall faces into `faceIds` and returning
 * the exact `FACE_BOUND` inner loop IDs for the Ref and Opp planar faces.
 */
function emitFlangeHoleGeometry(
  w: StepWriter,
  cache: ReturnType<typeof createEdgeCache>,
  faceIds: number[],
  centerRef: Vec3,
  centerOpp: Vec3,
  nRef: Vec3,
  eZ: Vec3,
  eS: Vec3,
  hole: FlatHole
): { refHoleBoundId: number; oppHoleBoundId: number } {
  const oe = (va: number, vb: number, pa: Vec3, pb: Vec3) => {
    const e = cache.getEdge(va, vb, pa, pb);
    return w.orientedEdge(e.id, e.forward);
  };

  const r = hole.diameter / 2;
  const isSlot = Boolean(hole.slotLength && hole.slotLength > hole.diameter + 0.1);

  if (!isSlot) {
    // Circular through-hole (2 exact 180° semicircles, zero 360° seam ambiguity)
    const pHRef = [add3(centerRef, scale3(eZ, r)), add3(centerRef, scale3(eZ, -r))];
    const pHOpp = [add3(centerOpp, scale3(eZ, r)), add3(centerOpp, scale3(eZ, -r))];
    const vHRef = pHRef.map((p) => w.vertex(p));
    const vHOpp = pHOpp.map((p) => w.vertex(p));

    const eHRef = [
      w.circleEdge(vHRef[0], vHRef[1], centerRef, nRef, r, pHRef[0], true),
      w.circleEdge(vHRef[1], vHRef[0], centerRef, nRef, r, pHRef[1], true),
    ];
    const eHOpp = [
      w.circleEdge(vHOpp[0], vHOpp[1], centerOpp, nRef, r, pHOpp[0], true),
      w.circleEdge(vHOpp[1], vHOpp[0], centerOpp, nRef, r, pHOpp[1], true),
    ];

    const refHoleBoundId = w.faceInnerBound([
      w.orientedEdge(eHRef[1], false),
      w.orientedEdge(eHRef[0], false),
    ]);
    const oppHoleBoundId = w.faceInnerBound([
      w.orientedEdge(eHOpp[0], true),
      w.orientedEdge(eHOpp[1], true),
    ]);

    for (let k = 0; k < 2; k++) {
      const i = k;
      const j = (k + 1) % 2;
      const bound = w.faceOuterBound([
        w.orientedEdge(eHRef[k], true),
        oe(vHRef[j], vHOpp[j], pHRef[j], pHOpp[j]),
        w.orientedEdge(eHOpp[k], false),
        oe(vHOpp[i], vHRef[i], pHOpp[i], pHRef[i]),
      ]);
      faceIds.push(w.cylinderFace(centerRef, nRef, r, false, [bound], eZ));
    }

    return { refHoleBoundId, oppHoleBoundId };
  }

  // Obround slot through-hole: 2 semicircular concave ends + 2 planar side walls
  const half = Math.max(0.05, (hole.slotLength! - hole.diameter) / 2);
  const rad = ((hole.slotAngle ?? 0) * Math.PI) / 180;
  const slotDir = norm3(add3(scale3(eZ, Math.cos(rad)), scale3(eS, Math.sin(rad))));
  const slotPerp = norm3(cross3(nRef, slotDir)); // (slotDir, slotPerp, nRef) is right-handed

  const c1Ref = add3(centerRef, scale3(slotDir, -half));
  const c2Ref = add3(centerRef, scale3(slotDir, half));
  const c1Opp = add3(centerOpp, scale3(slotDir, -half));
  const c2Opp = add3(centerOpp, scale3(slotDir, half));

  // 4 tangent points in CCW order around nRef
  const pRef = [
    add3(c2Ref, scale3(slotPerp, -r)),
    add3(c2Ref, scale3(slotPerp, r)),
    add3(c1Ref, scale3(slotPerp, r)),
    add3(c1Ref, scale3(slotPerp, -r)),
  ];
  const pOpp = [
    add3(c2Opp, scale3(slotPerp, -r)),
    add3(c2Opp, scale3(slotPerp, r)),
    add3(c1Opp, scale3(slotPerp, r)),
    add3(c1Opp, scale3(slotPerp, -r)),
  ];
  const vRef = pRef.map((p) => w.vertex(p));
  const vOpp = pOpp.map((p) => w.vertex(p));

  // Semicircular arcs CCW around nRef
  const arcRef2 = w.circleEdge(vRef[0], vRef[1], c2Ref, nRef, r, pRef[0], true);
  const arcRef1 = w.circleEdge(vRef[2], vRef[3], c1Ref, nRef, r, pRef[2], true);
  const arcOpp2 = w.circleEdge(vOpp[0], vOpp[1], c2Opp, nRef, r, pOpp[0], true);
  const arcOpp1 = w.circleEdge(vOpp[2], vOpp[3], c1Opp, nRef, r, pOpp[2], true);

  // Ref inner bound (CW around nRef)
  const refHoleBoundId = w.faceInnerBound([
    oe(vRef[0], vRef[3], pRef[0], pRef[3]),
    w.orientedEdge(arcRef1, false),
    oe(vRef[2], vRef[1], pRef[2], pRef[1]),
    w.orientedEdge(arcRef2, false),
  ]);
  // Opp inner bound (CW around nOpp = CCW around nRef)
  const oppHoleBoundId = w.faceInnerBound([
    w.orientedEdge(arcOpp2, true),
    oe(vOpp[1], vOpp[2], pOpp[1], pOpp[2]),
    w.orientedEdge(arcOpp1, true),
    oe(vOpp[3], vOpp[0], pOpp[3], pOpp[0]),
  ]);

  // Wall 1: concave cylinder at c2
  faceIds.push(
    w.cylinderFace(
      c2Ref,
      nRef,
      r,
      false,
      [
        w.faceOuterBound([
          w.orientedEdge(arcRef2, true),
          oe(vRef[1], vOpp[1], pRef[1], pOpp[1]),
          w.orientedEdge(arcOpp2, false),
          oe(vOpp[0], vRef[0], pOpp[0], pRef[0]),
        ]),
      ],
      slotDir
    )
  );

  // Wall 2: planar side wall (+slotPerp side, inward normal = -slotPerp)
  faceIds.push(
    w.planeFace(pRef[1], scale3(slotPerp, -1), [
      w.faceOuterBound([
        oe(vRef[1], vRef[2], pRef[1], pRef[2]),
        oe(vRef[2], vOpp[2], pRef[2], pOpp[2]),
        oe(vOpp[2], vOpp[1], pOpp[2], pOpp[1]),
        oe(vOpp[1], vRef[1], pOpp[1], pRef[1]),
      ]),
    ])
  );

  // Wall 3: concave cylinder at c1
  faceIds.push(
    w.cylinderFace(
      c1Ref,
      nRef,
      r,
      false,
      [
        w.faceOuterBound([
          w.orientedEdge(arcRef1, true),
          oe(vRef[3], vOpp[3], pRef[3], pOpp[3]),
          w.orientedEdge(arcOpp1, false),
          oe(vOpp[2], vRef[2], pOpp[2], pRef[2]),
        ]),
      ],
      scale3(slotDir, -1)
    )
  );

  // Wall 4: planar side wall (-slotPerp side, inward normal = +slotPerp)
  faceIds.push(
    w.planeFace(pRef[3], slotPerp, [
      w.faceOuterBound([
        oe(vRef[3], vRef[0], pRef[3], pRef[0]),
        oe(vRef[0], vOpp[0], pRef[0], pOpp[0]),
        oe(vOpp[0], vOpp[3], pOpp[0], pOpp[3]),
        oe(vOpp[3], vRef[3], pOpp[3], pRef[3]),
      ]),
    ])
  );

  return { refHoleBoundId, oppHoleBoundId };
}

/**
 * Emits the exact analytic B-Rep solid for the main pressing body with square ends,
 * with any hanging ears fused directly into the SAME single watertight MANIFOLD_SOLID_BREP.
 * Returns { solidId, unfusedEars } (unfusedEars is empty for all standard flanges).
 */
function emitAnalyticPressingBody(
  w: StepWriter,
  pressing: ComputedPressing,
  part: PartParams
): { solidId: number; unfusedEars: EarPlacement[] } {
  const segs = pressing.segments;
  const bends = pressing.bends;
  const L = pressing.extrusionLength;
  const ec = part.earConfig;
  const halfN = Math.min(ec.neckWidth / 2, ec.outerRadius - 0.1);
  const cache = createEdgeCache(w);
  const oe = (va: number, vb: number, pa: Vec3, pb: Vec3) => {
    const e = cache.getEdge(va, vb, pa, pb);
    return w.orientedEdge(e.id, e.forward);
  };

  // Determine which ears can be cleanly fused into segments[0] (top) and segments[last] (bottom)
  interface SegEarSlot {
    ear: EarPlacement;
    d1: number; // distance from seg.refStraightStart along seg.dir
    d2: number;
  }
  const segSlots: Array<{ left: SegEarSlot[]; right: SegEarSlot[] }> = segs.map(() => ({
    left: [],
    right: [],
  }));
  const unfusedEars: EarPlacement[] = [];

  for (const ear of pressing.ears) {
    const segIdx = ear.edge === 'top' ? 0 : segs.length - 1;
    const seg = segs[segIdx];
    const straightLen = Math.hypot(
      seg.refStraightEnd.x - seg.refStraightStart.x,
      seg.refStraightEnd.y - seg.refStraightStart.y
    );
    const d1 =
      ear.edge === 'top'
        ? ec.outerRadius - halfN
        : straightLen - (ec.outerRadius + halfN);
    const d2 =
      ear.edge === 'top'
        ? ec.outerRadius + halfN
        : straightLen - (ec.outerRadius - halfN);

    const list = segSlots[segIdx][ear.side];
    const overlapsExisting = list.some((s) => !(d2 < s.d1 - 0.1 || d1 > s.d2 + 0.1));
    if (d1 > 0.05 && d2 < straightLen - 0.05 && d2 > d1 + 0.1 && !overlapsExisting) {
      list.push({ ear, d1, d2 });
    } else {
      unfusedEars.push(ear);
    }
  }
  for (const slot of segSlots) {
    slot.left.sort((a, b) => a.d1 - b.d1);
    slot.right.sort((a, b) => a.d1 - b.d1);
  }

  // Create corner vertices at the start & end of every straight segment on both Ref & Opp, Left (z=0) & Right (z=L)
  interface SegVerts {
    pRefStartL: Vec3;
    pRefStartR: Vec3;
    pRefEndL: Vec3;
    pRefEndR: Vec3;
    pOppStartL: Vec3;
    pOppStartR: Vec3;
    pOppEndL: Vec3;
    pOppEndR: Vec3;
    vRefStartL: number;
    vRefStartR: number;
    vRefEndL: number;
    vRefEndR: number;
    vOppStartL: number;
    vOppStartR: number;
    vOppEndL: number;
    vOppEndR: number;
  }

  const sv: SegVerts[] = segs.map((s) => {
    const pRefStartL = v3(s.refStraightStart.x, s.refStraightStart.y, 0);
    const pRefStartR = v3(s.refStraightStart.x, s.refStraightStart.y, L);
    const pRefEndL = v3(s.refStraightEnd.x, s.refStraightEnd.y, 0);
    const pRefEndR = v3(s.refStraightEnd.x, s.refStraightEnd.y, L);
    const pOppStartL = v3(s.oppStraightStart.x, s.oppStraightStart.y, 0);
    const pOppStartR = v3(s.oppStraightStart.x, s.oppStraightStart.y, L);
    const pOppEndL = v3(s.oppStraightEnd.x, s.oppStraightEnd.y, 0);
    const pOppEndR = v3(s.oppStraightEnd.x, s.oppStraightEnd.y, L);
    return {
      pRefStartL,
      pRefStartR,
      pRefEndL,
      pRefEndR,
      pOppStartL,
      pOppStartR,
      pOppEndL,
      pOppEndR,
      vRefStartL: w.vertex(pRefStartL),
      vRefStartR: w.vertex(pRefStartR),
      vRefEndL: w.vertex(pRefEndL),
      vRefEndR: w.vertex(pRefEndR),
      vOppStartL: w.vertex(pOppStartL),
      vOppStartR: w.vertex(pOppStartR),
      vOppEndL: w.vertex(pOppEndL),
      vOppEndR: w.vertex(pOppEndR),
    };
  });

  // Create ear attachment vertices on each segment side
  interface EarAttachVerts {
    d1: number;
    d2: number;
    pRef1: Vec3;
    pRef2: Vec3;
    pOpp1: Vec3;
    pOpp2: Vec3;
    vRef1: number;
    vRef2: number;
    vOpp1: number;
    vOpp2: number;
    fused?: FusedEarResult;
  }

  const makeAttach = (segIdx: number, slot: SegEarSlot, z: number): EarAttachVerts => {
    const s = segs[segIdx];
    const pRef1 = v3(s.refStraightStart.x + s.dir.x * slot.d1, s.refStraightStart.y + s.dir.y * slot.d1, z);
    const pRef2 = v3(s.refStraightStart.x + s.dir.x * slot.d2, s.refStraightStart.y + s.dir.y * slot.d2, z);
    const pOpp1 = v3(s.oppStraightStart.x + s.dir.x * slot.d1, s.oppStraightStart.y + s.dir.y * slot.d1, z);
    const pOpp2 = v3(s.oppStraightStart.x + s.dir.x * slot.d2, s.oppStraightStart.y + s.dir.y * slot.d2, z);
    return {
      d1: slot.d1,
      d2: slot.d2,
      pRef1,
      pRef2,
      pOpp1,
      pOpp2,
      vRef1: w.vertex(pRef1),
      vRef2: w.vertex(pRef2),
      vOpp1: w.vertex(pOpp1),
      vOpp2: w.vertex(pOpp2),
    };
  };

  const segEars = segSlots.map((slot, i) => ({
    left: slot.left.map((s) => makeAttach(i, s, 0)),
    right: slot.right.map((s) => makeAttach(i, s, L)),
  }));

  const faceIds: number[] = [];

  // Emit fused ear side & hole walls
  for (let i = 0; i < segs.length; i++) {
    for (const a of segEars[i].left) {
      a.fused = emitFusedEarGeometry(
        w, cache, faceIds, 'left',
        a.vRef1, a.vRef2, a.vOpp1, a.vOpp2,
        a.pRef1, a.pRef2, a.pOpp1, a.pOpp2,
        part
      );
    }
    for (const a of segEars[i].right) {
      a.fused = emitFusedEarGeometry(
        w, cache, faceIds, 'right',
        a.vRef1, a.vRef2, a.vOpp1, a.vOpp2,
        a.pRef1, a.pRef2, a.pOpp1, a.pOpp2,
        part
      );
    }
  }

  // 1. Straight segment Ref & Opp planar faces (with fused ear detours + Ø5 hole inner bounds!)
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const v = sv[i];
    const len = Math.hypot(
      s.refStraightEnd.x - s.refStraightStart.x,
      s.refStraightEnd.y - s.refStraightStart.y
    );
    if (len <= 1e-4) continue;

    const nOpp = norm3(v3(s.thicknessNormal.x, s.thicknessNormal.y, 0));
    const nRef = scale3(nOpp, -1);
    const leftA = segEars[i].left;
    const rightA = segEars[i].right;

    // Ref face (outward normal = nRef)
    const refLoop: number[] = [oe(v.vRefStartL, v.vRefStartR, v.pRefStartL, v.pRefStartR)];
    let curV = v.vRefStartR;
    let curP = v.pRefStartR;
    for (const a of rightA) {
      refLoop.push(oe(curV, a.vRef1, curP, a.pRef1));
      refLoop.push(...a.fused!.refDetourOEs);
      curV = a.vRef2;
      curP = a.pRef2;
    }
    refLoop.push(oe(curV, v.vRefEndR, curP, v.pRefEndR));
    refLoop.push(oe(v.vRefEndR, v.vRefEndL, v.pRefEndR, v.pRefEndL));
    curV = v.vRefEndL;
    curP = v.pRefEndL;
    for (let k = leftA.length - 1; k >= 0; k--) {
      const a = leftA[k];
      refLoop.push(oe(curV, a.vRef2, curP, a.pRef2));
      refLoop.push(...a.fused!.refDetourOEs);
      curV = a.vRef1;
      curP = a.pRef1;
    }
    refLoop.push(oe(curV, v.vRefStartL, curP, v.pRefStartL));

    // Emit any fixing holes / slots that lie on straight segment i
    const segSStart = i === 0 ? 0 : bends[i - 1].flatZoneEnd;
    const segSEnd = i < bends.length ? bends[i].flatZoneStart : pressing.developedHeight;
    const eZ = v3(0, 0, 1);
    const eS = norm3(v3(s.dir.x, s.dir.y, 0));
    const segHoleRefBounds: number[] = [];
    const segHoleOppBounds: number[] = [];
    for (const hole of pressing.holes) {
      const halfSpanS =
        hole.slotLength && hole.slotLength > hole.diameter + 0.1
          ? hole.slotLength / 2
          : hole.diameter / 2;
      if (hole.s - halfSpanS < segSStart + 0.1 || hole.s + halfSpanS > segSEnd - 0.1) continue;
      if (hole.z - halfSpanS < 0.1 || hole.z + halfSpanS > L - 0.1) continue;
      const u = hole.s - segSStart;
      const zWorld = hole.z;
      const cRef = v3(s.refStraightStart.x + u * s.dir.x, s.refStraightStart.y + u * s.dir.y, zWorld);
      const cOpp = v3(s.oppStraightStart.x + u * s.dir.x, s.oppStraightStart.y + u * s.dir.y, zWorld);
      const hb = emitFlangeHoleGeometry(w, cache, faceIds, cRef, cOpp, nRef, eZ, eS, hole);
      segHoleRefBounds.push(hb.refHoleBoundId);
      segHoleOppBounds.push(hb.oppHoleBoundId);
    }

    const refBounds = [
      w.faceOuterBound(refLoop),
      ...leftA.map((a) => a.fused!.refHoleBoundId),
      ...rightA.map((a) => a.fused!.refHoleBoundId),
      ...segHoleRefBounds,
    ];
    faceIds.push(w.planeFace(v.pRefStartL, nRef, refBounds));

    // Opp face (outward normal = nOpp)
    const oppLoop: number[] = [];
    curV = v.vOppStartL;
    curP = v.pOppStartL;
    for (const a of leftA) {
      oppLoop.push(oe(curV, a.vOpp1, curP, a.pOpp1));
      oppLoop.push(...a.fused!.oppDetourOEs);
      curV = a.vOpp2;
      curP = a.pOpp2;
    }
    oppLoop.push(oe(curV, v.vOppEndL, curP, v.pOppEndL));
    oppLoop.push(oe(v.vOppEndL, v.vOppEndR, v.pOppEndL, v.pOppEndR));
    curV = v.vOppEndR;
    curP = v.pOppEndR;
    for (let k = rightA.length - 1; k >= 0; k--) {
      const a = rightA[k];
      oppLoop.push(oe(curV, a.vOpp2, curP, a.pOpp2));
      oppLoop.push(...a.fused!.oppDetourOEs);
      curV = a.vOpp1;
      curP = a.pOpp1;
    }
    oppLoop.push(oe(curV, v.vOppStartR, curP, v.pOppStartR));
    oppLoop.push(oe(v.vOppStartR, v.vOppStartL, v.pOppStartR, v.pOppStartL));

    const oppBounds = [
      w.faceOuterBound(oppLoop),
      ...leftA.map((a) => a.fused!.oppHoleBoundId),
      ...rightA.map((a) => a.fused!.oppHoleBoundId),
      ...segHoleOppBounds,
    ];
    faceIds.push(w.planeFace(v.pOppStartL, nOpp, oppBounds));
  }

  // 2. Bend cylindrical faces (and store exact circular end arcs for Left/Right end caps)
  interface BendArcEdges {
    refL: number;
    refR: number;
    oppL: number;
    oppR: number;
  }
  const bendArcs: Array<BendArcEdges | null> = [];

  for (let i = 0; i < bends.length; i++) {
    const b = bends[i];
    if (b.bendAngle <= 0.05) {
      bendArcs.push(null);
      continue;
    }
    const vPrev = sv[i];
    const vNext = sv[i + 1];
    const cL = v3(b.arcCenter.x, b.arcCenter.y, 0);
    const cR = v3(b.arcCenter.x, b.arcCenter.y, L);

    // Ref arc from vPrev.End -> vNext.Start with sweep b.ccw around +Z
    const refL = w.circleEdge(vPrev.vRefEndL, vNext.vRefStartL, cL, v3(0, 0, 1), b.refArcRadius, vPrev.pRefEndL, b.ccw);
    const refR = w.circleEdge(vPrev.vRefEndR, vNext.vRefStartR, cR, v3(0, 0, 1), b.refArcRadius, vPrev.pRefEndR, b.ccw);
    // Opp arc from vNext.Start -> vPrev.End with sweep !b.ccw around +Z (follows CW raw loop!)
    const oppL = w.circleEdge(vNext.vOppStartL, vPrev.vOppEndL, cL, v3(0, 0, 1), b.oppArcRadius, vNext.pOppStartL, !b.ccw);
    const oppR = w.circleEdge(vNext.vOppStartR, vPrev.vOppEndR, cR, v3(0, 0, 1), b.oppArcRadius, vNext.pOppStartR, !b.ccw);

    bendArcs.push({ refL, refR, oppL, oppR });

    // Ref bend cylinder:
    // On raw CW loop, refL goes End->Start. On Left cap (CW), refL is used .T. -> so on Ref cylinder, refL is .F.!
    // Check outwardRadially: if b.ccw is false (CW bend, turning right toward +nRef), Ref face is on the OUTSIDE (convex) -> !b.ccw!
    const refOutwardRadially = !b.ccw;
    const refXRef = norm3(v3(b.refArcStart.x - b.arcCenter.x, b.refArcStart.y - b.arcCenter.y, 0));
    faceIds.push(
      w.cylinderFace(
        v3(b.arcCenter.x, b.arcCenter.y, 0),
        v3(0, 0, 1),
        b.refArcRadius,
        refOutwardRadially,
        [
          w.faceOuterBound([
            w.orientedEdge(refL, false),
            oe(vPrev.vRefEndL, vPrev.vRefEndR, vPrev.pRefEndL, vPrev.pRefEndR),
            w.orientedEdge(refR, true),
            oe(vNext.vRefStartR, vNext.vRefStartL, vNext.pRefStartR, vNext.pRefStartL),
          ]),
        ],
        refXRef
      )
    );

    // Opp bend cylinder:
    // On Left cap (CW), oppL goes Next->Prev (.T.) -> so on Opp cylinder, oppL is .F.!
    // OutwardRadially is opposite of Ref -> b.ccw!
    const oppOutwardRadially = b.ccw;
    const oppXRef = norm3(v3(b.oppArcStart.x - b.arcCenter.x, b.oppArcStart.y - b.arcCenter.y, 0));
    faceIds.push(
      w.cylinderFace(
        v3(b.arcCenter.x, b.arcCenter.y, 0),
        v3(0, 0, 1),
        b.oppArcRadius,
        oppOutwardRadially,
        [
          w.faceOuterBound([
            w.orientedEdge(oppL, false),
            oe(vNext.vOppStartL, vNext.vOppStartR, vNext.pOppStartL, vNext.pOppStartR),
            w.orientedEdge(oppR, true),
            oe(vPrev.vOppEndR, vPrev.vOppEndL, vPrev.pOppEndR, vPrev.pOppEndL),
          ]),
        ],
        oppXRef
      )
    );
  }

  // 3. Start thickness cap (seg 0 free edge, outward normal = -seg0.dir)
  {
    const s0 = segs[0];
    const v0 = sv[0];
    const nStart = norm3(v3(-s0.dir.x, -s0.dir.y, 0));
    faceIds.push(
      w.planeFace(v0.pRefStartL, nStart, [
        w.faceOuterBound([
          oe(v0.vRefStartL, v0.vOppStartL, v0.pRefStartL, v0.pOppStartL),
          oe(v0.vOppStartL, v0.vOppStartR, v0.pOppStartL, v0.pOppStartR),
          oe(v0.vOppStartR, v0.vRefStartR, v0.pOppStartR, v0.pRefStartR),
          oe(v0.vRefStartR, v0.vRefStartL, v0.pRefStartR, v0.pRefStartL),
        ]),
      ])
    );
  }

  // 4. End thickness cap (last seg free edge, outward normal = +segLast.dir)
  {
    const sL = segs[segs.length - 1];
    const vL = sv[segs.length - 1];
    const nEnd = norm3(v3(sL.dir.x, sL.dir.y, 0));
    faceIds.push(
      w.planeFace(vL.pRefEndL, nEnd, [
        w.faceOuterBound([
          oe(vL.vRefEndL, vL.vRefEndR, vL.pRefEndL, vL.pRefEndR),
          oe(vL.vRefEndR, vL.vOppEndR, vL.pRefEndR, vL.pOppEndR),
          oe(vL.vOppEndR, vL.vOppEndL, vL.pOppEndR, vL.pOppEndL),
          oe(vL.vOppEndL, vL.vRefEndL, vL.pOppEndL, vL.pRefEndL),
        ]),
      ])
    );
  }

  // 5. Left End Cap (z = 0, normal -Z) and Right End Cap (z = L, normal +Z)
  // Each ear on an end splits the thin ribbon cap cleanly at [d1, d2] into disjoint planar cap faces!
  const emitEndCaps = (side: 'left' | 'right') => {
    const isLeft = side === 'left';
    const capNormal = isLeft ? v3(0, 0, -1) : v3(0, 0, 1);

    // Build ordered list of ribbon intervals along the cross-section separated by ear openings.
    // Each item in `refChain` / `oppChain` is an edge in CW-in-XY order (forward for Left cap, reversed for Right cap).
    type CapEdge = { edgeId: number; cwForward: boolean };
    const mkLine = (va: number, vb: number, pa: Vec3, pb: Vec3): CapEdge => {
      const e = cache.getEdge(va, vb, pa, pb);
      return { edgeId: e.id, cwForward: e.forward };
    };

    interface RibbonPiece {
      startBridge: CapEdge; // opp -> ref at start of piece (CW-in-XY)
      refEdges: CapEdge[];  // refStart -> refEnd (CW-in-XY)
      endBridge: CapEdge;   // ref -> opp at end of piece (CW-in-XY)
      oppEdges: CapEdge[];  // oppEnd -> oppStart (CW-in-XY)
      origin: Vec3;
    }

    const pieces: RibbonPiece[] = [];
    let curRefEdges: CapEdge[] = [];
    let curOppEdges: CapEdge[] = []; // built forward along segments, then reversed when closing piece

    const v0 = sv[0];
    let curStartBridge: CapEdge = isLeft
      ? mkLine(v0.vOppStartL, v0.vRefStartL, v0.pOppStartL, v0.pRefStartL)
      : mkLine(v0.vOppStartR, v0.vRefStartR, v0.pOppStartR, v0.pRefStartR);
    let curOrigin: Vec3 = isLeft ? v0.pRefStartL : v0.pRefStartR;

    for (let i = 0; i < segs.length; i++) {
      const v = sv[i];
      const earsOnSeg = isLeft ? segEars[i].left : segEars[i].right;

      let prevRefV = isLeft ? v.vRefStartL : v.vRefStartR;
      let prevRefP = isLeft ? v.pRefStartL : v.pRefStartR;
      let prevOppV = isLeft ? v.vOppStartL : v.vOppStartR;
      let prevOppP = isLeft ? v.pOppStartL : v.pOppStartR;

      for (const a of earsOnSeg) {
        // Close current piece up to d1
        curRefEdges.push(mkLine(prevRefV, a.vRef1, prevRefP, a.pRef1));
        curOppEdges.push(mkLine(a.vOpp1, prevOppV, a.pOpp1, prevOppP));
        pieces.push({
          startBridge: curStartBridge,
          refEdges: curRefEdges,
          endBridge: mkLine(a.vRef1, a.vOpp1, a.pRef1, a.pOpp1),
          oppEdges: curOppEdges.slice().reverse(),
          origin: curOrigin,
        });

        // Start new piece at d2
        curRefEdges = [];
        curOppEdges = [];
        curStartBridge = mkLine(a.vOpp2, a.vRef2, a.pOpp2, a.pRef2);
        curOrigin = a.pRef2;
        prevRefV = a.vRef2;
        prevRefP = a.pRef2;
        prevOppV = a.vOpp2;
        prevOppP = a.pOpp2;
      }

      const endRefV = isLeft ? v.vRefEndL : v.vRefEndR;
      const endRefP = isLeft ? v.pRefEndL : v.pRefEndR;
      const endOppV = isLeft ? v.vOppEndL : v.vOppEndR;
      const endOppP = isLeft ? v.pOppEndL : v.pOppEndR;

      if (dist3(prevRefP, endRefP) > 1e-4) {
        curRefEdges.push(mkLine(prevRefV, endRefV, prevRefP, endRefP));
        curOppEdges.push(mkLine(endOppV, prevOppV, endOppP, prevOppP));
      }

      // Bend arcs to next segment
      if (i < bends.length && bendArcs[i]) {
        const ba = bendArcs[i]!;
        curRefEdges.push({ edgeId: isLeft ? ba.refL : ba.refR, cwForward: true });
        curOppEdges.push({ edgeId: isLeft ? ba.oppL : ba.oppR, cwForward: true });
      }
    }

    // Close final piece at last segment end cap
    const vLast = sv[segs.length - 1];
    const finalEndBridge = isLeft
      ? mkLine(vLast.vRefEndL, vLast.vOppEndL, vLast.pRefEndL, vLast.pOppEndL)
      : mkLine(vLast.vRefEndR, vLast.vOppEndR, vLast.pRefEndR, vLast.pOppEndR);
    pieces.push({
      startBridge: curStartBridge,
      refEdges: curRefEdges,
      endBridge: finalEndBridge,
      oppEdges: curOppEdges.slice().reverse(),
      origin: curOrigin,
    });

    for (const p of pieces) {
      const cwEdges: CapEdge[] = [p.startBridge, ...p.refEdges, p.endBridge, ...p.oppEdges];
      const oEdges = isLeft
        ? cwEdges.map((ce) => w.orientedEdge(ce.edgeId, ce.cwForward))
        : cwEdges
            .slice()
            .reverse()
            .map((ce) => w.orientedEdge(ce.edgeId, !ce.cwForward));
      faceIds.push(w.planeFace(p.origin, capNormal, [w.faceOuterBound(oEdges)]));
    }
  };

  emitEndCaps('left');
  emitEndCaps('right');

  return { solidId: w.solidBrep('Pressing_Body', faceIds), unfusedEars };
}

/**
 * Exact watertight B-Rep solid for laser-cut-then-folded pressings ("Normal Cut"):
 * At every cross-section station k along developed arc-length s, both the reference face
 * and opposite face share the exact same Z-coordinates (zL(s), zR(s)) from the unfolded
 * flat blank, so every cut edge is 90° perpendicular through the sheet thickness
 * (zero 45° slant on vertical flanges where hanging ears attach!).
 * Hanging ears are fused directly into the SAME single watertight MANIFOLD_SOLID_BREP!
 */
function emitNormalCutPressingBody(
  w: StepWriter,
  pressing: ComputedPressing,
  part: PartParams
): { solidId: number; unfusedEars: EarPlacement[] } {
  const refRaw = pressing.profileRefChain;
  const oppRaw = pressing.profileOppChain;
  const sRaw = pressing.profileChainS;

  // Deduplicate any coincident adjacent stations (e.g. zero-length straight segment)
  const baseRef: Point2D[] = [];
  const baseOpp: Point2D[] = [];
  const baseS: number[] = [];
  for (let i = 0; i < refRaw.length; i++) {
    const prev = baseRef[baseRef.length - 1];
    const prevO = baseOpp[baseOpp.length - 1];
    if (
      !prev ||
      Math.hypot(refRaw[i].x - prev.x, refRaw[i].y - prev.y) > 1e-4 ||
      Math.hypot(oppRaw[i].x - prevO.x, oppRaw[i].y - prevO.y) > 1e-4
    ) {
      baseRef.push(refRaw[i]);
      baseOpp.push(oppRaw[i]);
      baseS.push(sRaw[i]);
    }
  }

  // Helper to linearly interpolate (ref, opp) along baseS
  const interpAtS = (sTarget: number): { ref: Point2D; opp: Point2D } => {
    for (let i = 0; i < baseS.length - 1; i++) {
      if (sTarget >= baseS[i] - 1e-6 && sTarget <= baseS[i + 1] + 1e-6) {
        const span = Math.max(1e-9, baseS[i + 1] - baseS[i]);
        const f = Math.min(1, Math.max(0, (sTarget - baseS[i]) / span));
        return {
          ref: {
            x: baseRef[i].x + (baseRef[i + 1].x - baseRef[i].x) * f,
            y: baseRef[i].y + (baseRef[i + 1].y - baseRef[i].y) * f,
          },
          opp: {
            x: baseOpp[i].x + (baseOpp[i + 1].x - baseOpp[i].x) * f,
            y: baseOpp[i].y + (baseOpp[i + 1].y - baseOpp[i].y) * f,
          },
        };
      }
    }
    const last = baseRef.length - 1;
    return { ref: baseRef[last], opp: baseOpp[last] };
  };

  // Determine which ears can be cleanly fused into the straight first/last flanges
  const seg0 = pressing.segments[0];
  const segLast = pressing.segments[pressing.segments.length - 1];
  const straightLen0 = Math.hypot(
    seg0.refStraightEnd.x - seg0.refStraightStart.x,
    seg0.refStraightEnd.y - seg0.refStraightStart.y
  );
  const straightLenLast = Math.hypot(
    segLast.refStraightEnd.x - segLast.refStraightStart.x,
    segLast.refStraightEnd.y - segLast.refStraightStart.y
  );
  const totalS = baseS[baseS.length - 1];

  const fusableEars: EarPlacement[] = [];
  const unfusedEars: EarPlacement[] = [];
  const extraS = new Set<number>();

  // Also include notch corner S values from flatLeftEdge/flatRightEdge so notches are exact!
  for (const p of pressing.flatLeftEdge) extraS.add(p.s);
  for (const p of pressing.flatRightEdge) extraS.add(p.s);

  for (const ear of pressing.ears) {
    const s1 = ear.neckTopY;
    const s2 = ear.neckBottomY;
    const fitsFlange =
      ear.edge === 'top'
        ? s1 > 0.05 && s2 < straightLen0 - 0.05
        : s1 > totalS - straightLenLast + 0.05 && s2 < totalS - 0.05;
    if (fitsFlange && s2 > s1 + 0.1) {
      fusableEars.push(ear);
      extraS.add(s1);
      extraS.add(s2);
    } else {
      unfusedEars.push(ear);
    }
  }

  // Merge baseS + extraS into sorted unique stations (tolerance 1e-4 mm)
  const allS = Array.from(new Set([...baseS, ...extraS])).sort((a, b) => a - b);
  const chainS: number[] = [];
  const ref: Point2D[] = [];
  const opp: Point2D[] = [];
  for (const s of allS) {
    if (chainS.length > 0 && Math.abs(s - chainS[chainS.length - 1]) < 1e-4) continue;
    chainS.push(s);
    const pt = interpAtS(s);
    ref.push(pt.ref);
    opp.push(pt.opp);
  }

  // Map each strip k (between chainS[k] and chainS[k+1]) to any fused left/right ear
  const stripLeftEar = new Map<number, EarPlacement>();
  const stripRightEar = new Map<number, EarPlacement>();
  for (const ear of fusableEars) {
    const kStart = chainS.findIndex((s) => Math.abs(s - ear.neckTopY) < 1e-3);
    const kEnd = chainS.findIndex((s) => Math.abs(s - ear.neckBottomY) < 1e-3);
    if (kStart >= 0 && kEnd === kStart + 1) {
      if (ear.side === 'left') stripLeftEar.set(kStart, ear);
      else stripRightEar.set(kStart, ear);
    } else {
      unfusedEars.push(ear);
    }
  }

  const M = ref.length;
  const pRefL: Vec3[] = [];
  const pRefR: Vec3[] = [];
  const pOppL: Vec3[] = [];
  const pOppR: Vec3[] = [];
  const vRefL: number[] = [];
  const vRefR: number[] = [];
  const vOppL: number[] = [];
  const vOppR: number[] = [];

  for (let k = 0; k < M; k++) {
    const s = chainS[k];
    const zl = sampleEdgeZAtS(pressing.flatLeftEdge, s);
    const zr = Math.max(zl + 0.1, sampleEdgeZAtS(pressing.flatRightEdge, s));
    pRefL.push(v3(ref[k].x, ref[k].y, zl));
    pRefR.push(v3(ref[k].x, ref[k].y, zr));
    pOppL.push(v3(opp[k].x, opp[k].y, zl));
    pOppR.push(v3(opp[k].x, opp[k].y, zr));
    vRefL.push(w.vertex(pRefL[k]));
    vRefR.push(w.vertex(pRefR[k]));
    vOppL.push(w.vertex(pOppL[k]));
    vOppR.push(w.vertex(pOppR[k]));
  }

  const cache = createEdgeCache(w);
  const oe = (va: number, vb: number, pa: Vec3, pb: Vec3) => {
    const e = cache.getEdge(va, vb, pa, pb);
    return w.orientedEdge(e.id, e.forward);
  };

  const faceIds: number[] = [];

  const addPlanarQuad = (
    va: number, vb: number, vc: number, vd: number,
    pa: Vec3, pb: Vec3, pc: Vec3, pd: Vec3
  ) => {
    const n1 = cross3(sub3(pb, pa), sub3(pc, pa));
    const n2 = cross3(sub3(pc, pa), sub3(pd, pa));
    const nAvg = add3(n1, n2);
    const nLen = Math.hypot(nAvg.x, nAvg.y, nAvg.z);
    if (nLen < 1e-8) return;
    const nUnit = scale3(nAvg, 1 / nLen);

    const dev = Math.abs(dot3(sub3(pd, pa), nUnit));
    if (dev < 1e-5) {
      const bound = w.faceOuterBound([
        oe(va, vb, pa, pb),
        oe(vb, vc, pb, pc),
        oe(vc, vd, pc, pd),
        oe(vd, va, pd, pa),
      ]);
      faceIds.push(w.planeFace(pa, nUnit, [bound]));
    } else {
      const addTri = (u1: number, u2: number, u3: number, q1: Vec3, q2: Vec3, q3: Vec3) => {
        const nv = cross3(sub3(q2, q1), sub3(q3, q1));
        if (Math.hypot(nv.x, nv.y, nv.z) < 1e-8) return;
        const b = w.faceOuterBound([
          oe(u1, u2, q1, q2),
          oe(u2, u3, q2, q3),
          oe(u3, u1, q3, q1),
        ]);
        faceIds.push(w.planeFace(q1, norm3(nv), [b]));
      };
      addTri(va, vb, vc, pa, pb, pc);
      addTri(va, vc, vd, pa, pc, pd);
    }
  };

  for (let k = 0; k < M - 1; k++) {
    const leftEar = stripLeftEar.get(k);
    const rightEar = stripRightEar.get(k);

    // Find any fixing holes / slots inside this flat strip [s0, s1]
    const stripS0 = chainS[k];
    const stripS1 = chainS[k + 1];
    const stripLenS = stripS1 - stripS0;
    const stripHoles: FlatHole[] = [];
    if (stripLenS > 2.0 && pressing.holes.length > 0) {
      const zMinStrip = Math.max(pRefL[k].z, pRefL[k + 1].z);
      const zMaxStrip = Math.min(pRefR[k].z, pRefR[k + 1].z);
      for (const hole of pressing.holes) {
        const halfSpan =
          hole.slotLength && hole.slotLength > hole.diameter + 0.1
            ? hole.slotLength / 2
            : hole.diameter / 2;
        if (hole.s - halfSpan >= stripS0 + 0.1 && hole.s + halfSpan <= stripS1 - 0.1) {
          if (hole.z - halfSpan >= zMinStrip + 0.1 && hole.z + halfSpan <= zMaxStrip - 0.1) {
            stripHoles.push(hole);
          }
        }
      }
    }

    if (!leftEar && !rightEar && stripHoles.length === 0) {
      // Standard strip: Ref, Opp, Left edge, Right edge
      addPlanarQuad(
        vRefL[k], vRefR[k], vRefR[k + 1], vRefL[k + 1],
        pRefL[k], pRefR[k], pRefR[k + 1], pRefL[k + 1]
      );
      addPlanarQuad(
        vOppL[k], vOppL[k + 1], vOppR[k + 1], vOppR[k],
        pOppL[k], pOppL[k + 1], pOppR[k + 1], pOppR[k]
      );
      addPlanarQuad(
        vRefL[k], vRefL[k + 1], vOppL[k + 1], vOppL[k],
        pRefL[k], pRefL[k + 1], pOppL[k + 1], pOppL[k]
      );
      addPlanarQuad(
        vRefR[k], vOppR[k], vOppR[k + 1], vRefR[k + 1],
        pRefR[k], pOppR[k], pOppR[k + 1], pRefR[k + 1]
      );
    } else {
      // Fused ear and/or perforated strip: Ref & Opp detour around attached ear(s) + include hole inner bounds!
      const fusedL = leftEar
        ? emitFusedEarGeometry(
            w, cache, faceIds, 'left',
            vRefL[k], vRefL[k + 1], vOppL[k], vOppL[k + 1],
            pRefL[k], pRefL[k + 1], pOppL[k], pOppL[k + 1],
            part
          )
        : null;
      const fusedR = rightEar
        ? emitFusedEarGeometry(
            w, cache, faceIds, 'right',
            vRefR[k], vRefR[k + 1], vOppR[k], vOppR[k + 1],
            pRefR[k], pRefR[k + 1], pOppR[k], pOppR[k + 1],
            part
          )
        : null;

      const nOpp = norm3(sub3(pOppL[k], pRefL[k]));
      const nRef = scale3(nOpp, -1);

      const stripHoleRefBounds: number[] = [];
      const stripHoleOppBounds: number[] = [];
      if (stripHoles.length > 0) {
        const eZ = v3(0, 0, 1);
        const dirXY = norm3(
          v3(pRefL[k + 1].x - pRefL[k].x, pRefL[k + 1].y - pRefL[k].y, 0)
        );
        for (const hole of stripHoles) {
          const frac = (hole.s - stripS0) / stripLenS;
          const zWorld = hole.z;
          const cRef = v3(
            pRefL[k].x + frac * (pRefL[k + 1].x - pRefL[k].x),
            pRefL[k].y + frac * (pRefL[k + 1].y - pRefL[k].y),
            zWorld
          );
          const cOpp = v3(
            pOppL[k].x + frac * (pOppL[k + 1].x - pOppL[k].x),
            pOppL[k].y + frac * (pOppL[k + 1].y - pOppL[k].y),
            zWorld
          );
          const hb = emitFlangeHoleGeometry(w, cache, faceIds, cRef, cOpp, nRef, eZ, dirXY, hole);
          stripHoleRefBounds.push(hb.refHoleBoundId);
          stripHoleOppBounds.push(hb.oppHoleBoundId);
        }
      }

      // Ref face (CCW around nRef)
      const refLoop: number[] = [
        oe(vRefL[k], vRefR[k], pRefL[k], pRefR[k]),
        ...(fusedR ? fusedR.refDetourOEs : [oe(vRefR[k], vRefR[k + 1], pRefR[k], pRefR[k + 1])]),
        oe(vRefR[k + 1], vRefL[k + 1], pRefR[k + 1], pRefL[k + 1]),
        ...(fusedL ? fusedL.refDetourOEs : [oe(vRefL[k + 1], vRefL[k], pRefL[k + 1], pRefL[k])]),
      ];
      const refBounds = [w.faceOuterBound(refLoop), ...stripHoleRefBounds];
      if (fusedL) refBounds.push(fusedL.refHoleBoundId);
      if (fusedR) refBounds.push(fusedR.refHoleBoundId);
      faceIds.push(w.planeFace(pRefL[k], nRef, refBounds));

      // Opp face (CCW around nOpp)
      const oppLoop: number[] = [
        ...(fusedL ? fusedL.oppDetourOEs : [oe(vOppL[k], vOppL[k + 1], pOppL[k], pOppL[k + 1])]),
        oe(vOppL[k + 1], vOppR[k + 1], pOppL[k + 1], pOppR[k + 1]),
        ...(fusedR ? fusedR.oppDetourOEs : [oe(vOppR[k + 1], vOppR[k], pOppR[k + 1], pOppR[k])]),
        oe(vOppR[k], vOppL[k], pOppR[k], pOppL[k]),
      ];
      const oppBounds = [w.faceOuterBound(oppLoop), ...stripHoleOppBounds];
      if (fusedL) oppBounds.push(fusedL.oppHoleBoundId);
      if (fusedR) oppBounds.push(fusedR.oppHoleBoundId);
      faceIds.push(w.planeFace(pOppL[k], nOpp, oppBounds));

      // Emit cut-edge thickness wall only on any side WITHOUT a fused ear
      if (!fusedL) {
        addPlanarQuad(
          vRefL[k], vRefL[k + 1], vOppL[k + 1], vOppL[k],
          pRefL[k], pRefL[k + 1], pOppL[k + 1], pOppL[k]
        );
      }
      if (!fusedR) {
        addPlanarQuad(
          vRefR[k], vOppR[k], vOppR[k + 1], vRefR[k + 1],
          pRefR[k], pOppR[k], pOppR[k + 1], pRefR[k + 1]
        );
      }
    }
  }

  // Start edge thickness cap (k = 0)
  addPlanarQuad(
    vRefL[0], vOppL[0], vOppR[0], vRefR[0],
    pRefL[0], pOppL[0], pOppR[0], pRefR[0]
  );

  // End edge thickness cap (k = M - 1)
  addPlanarQuad(
    vRefL[M - 1], vRefR[M - 1], vOppR[M - 1], vOppL[M - 1],
    pRefL[M - 1], pRefR[M - 1], pOppR[M - 1], pOppL[M - 1]
  );

  return { solidId: w.solidBrep('Pressing_Body', faceIds), unfusedEars };
}

/**
 * Emits an exact analytic watertight MANIFOLD_SOLID_BREP for a single hanging ear:
 * - Planar front & back faces with exact Ø5 inner hole (2 semicircular CIRCLE edges, no seam ambiguity)
 * - Exact Ø10 outer CYLINDRICAL_SURFACE arc
 * - Exact Ø5 inner CYLINDRICAL_SURFACE hole wall (same_sense = .F.)
 * - Exact planar neck top, bottom, and root faces
 */
function emitAnalyticEarSolid(
  w: StepWriter,
  pressing: ComputedPressing,
  part: PartParams,
  ear: EarPlacement,
  name: string
): number {
  const ec = part.earConfig;
  const t = part.thickness;
  const seg =
    ear.edge === 'top'
      ? pressing.segments[0]
      : pressing.segments[pressing.segments.length - 1];

  // Build exact right-handed 3D local basis (u, v, n) for the ear:
  // u = outward along Z (-1 for left, +1 for right)
  // n = sheet thickness normal (into thickness t)
  // v = n x u (so u x v = n, right-handed!)
  const zSign = ear.side === 'right' ? 1 : -1;
  const u = v3(0, 0, zSign);
  const n = norm3(v3(seg.thicknessNormal.x, seg.thicknessNormal.y, 0));
  const v = norm3(cross3(n, u)); // u x v = n!

  const segDir3 = norm3(v3(seg.dir.x, seg.dir.y, 0));
  const inwardDir = ear.edge === 'top' ? segDir3 : scale3(segDir3, -1);
  const freeEdgePt = ear.edge === 'top' ? seg.refStart : seg.refEnd;
  const origin = add3(
    v3(freeEdgePt.x, freeEdgePt.y, ear.edgeX),
    scale3(inwardDir, ec.outerRadius)
  );

  // Map local (lu, lv, ln) -> world 3D Vec3
  const toWorld = (lu: number, lv: number, ln: number): Vec3 =>
    add3(add3(add3(origin, scale3(u, lu)), scale3(v, lv)), scale3(n, ln));

  const halfN = Math.min(ec.neckWidth / 2, ec.outerRadius - 0.1);
  const circleDx = Math.sqrt(Math.max(0.01, ec.outerRadius * ec.outerRadius - halfN * halfN));
  const cx = ec.neckLength + circleDx;
  const rOut = ec.outerRadius;
  const rHole = ec.holeRadius;

  // Outer perimeter points in local (lu, lv) ordered CCW around +n (front face ln=0 has outward normal -n; back face ln=t has outward normal +n)
  // 0: (0, -halfN) -> 1: (neckL, -halfN) -> outer arc CCW around +n via (cx + rOut, 0) -> 2: (neckL, +halfN) -> 3: (0, +halfN) -> back to 0
  const outer2D: Array<[number, number]> = [
    [0, -halfN],
    [ec.neckLength, -halfN],
    [ec.neckLength, halfN],
    [0, halfN],
  ];

  // Inner hole split into 2 exact 180° semicircles (zero 360° seam issues in any CAD kernel!):
  // H0: (cx + rHole, 0), H1: (cx - rHole, 0)
  const hole2D: Array<[number, number]> = [
    [cx + rHole, 0],
    [cx - rHole, 0],
  ];

  // Vertices on ln=0 (Face A, outward normal -n) and ln=t (Face B, outward normal +n)
  const pA = outer2D.map(([lu, lv]) => toWorld(lu, lv, 0));
  const pB = outer2D.map(([lu, lv]) => toWorld(lu, lv, t));
  const vA = pA.map((p) => w.vertex(p));
  const vB = pB.map((p) => w.vertex(p));

  const pHA = hole2D.map(([lu, lv]) => toWorld(lu, lv, 0));
  const pHB = hole2D.map(([lu, lv]) => toWorld(lu, lv, t));
  const vHA = pHA.map((p) => w.vertex(p));
  const vHB = pHB.map((p) => w.vertex(p));

  const centerA = toWorld(cx, 0, 0);
  const centerB = toWorld(cx, 0, t);

  // Outer perimeter edges on Face A and Face B (all directed CCW around +n: 0->1, 1->2 arc, 2->3, 3->0)
  const eA = [
    w.lineEdge(vA[0], vA[1], pA[0], pA[1]),
    w.circleEdge(vA[1], vA[2], centerA, n, rOut, pA[1], true),
    w.lineEdge(vA[2], vA[3], pA[2], pA[3]),
    w.lineEdge(vA[3], vA[0], pA[3], pA[0]),
  ];
  const eB = [
    w.lineEdge(vB[0], vB[1], pB[0], pB[1]),
    w.circleEdge(vB[1], vB[2], centerB, n, rOut, pB[1], true),
    w.lineEdge(vB[2], vB[3], pB[2], pB[3]),
    w.lineEdge(vB[3], vB[0], pB[3], pB[0]),
  ];
  // Through-thickness edges (vA[i] -> vB[i])
  const eT = [0, 1, 2, 3].map((i) => w.lineEdge(vA[i], vB[i], pA[i], pB[i]));

  // Hole semicircle edges (directed CCW around +n: H0 -> H1 top half, H1 -> H0 bottom half)
  const eHA = [
    w.circleEdge(vHA[0], vHA[1], centerA, n, rHole, pHA[0], true),
    w.circleEdge(vHA[1], vHA[0], centerA, n, rHole, pHA[1], true),
  ];
  const eHB = [
    w.circleEdge(vHB[0], vHB[1], centerB, n, rHole, pHB[0], true),
    w.circleEdge(vHB[1], vHB[0], centerB, n, rHole, pHB[1], true),
  ];
  const eHT = [
    w.lineEdge(vHA[0], vHB[0], pHA[0], pHB[0]),
    w.lineEdge(vHA[1], vHB[1], pHA[1], pHB[1]),
  ];

  const faceIds: number[] = [];

  // Face B (ln=t, outward normal +n):
  // - outer bound CCW around +n -> eB forward (0, 1, 2, 3)
  // - inner hole bound CW around +n -> eHB REVERSE (1, 0)
  faceIds.push(
    w.planeFace(
      pB[0],
      n,
      [
        w.faceOuterBound([
          w.orientedEdge(eB[0], true),
          w.orientedEdge(eB[1], true),
          w.orientedEdge(eB[2], true),
          w.orientedEdge(eB[3], true),
        ]),
        w.faceInnerBound([
          w.orientedEdge(eHB[1], false),
          w.orientedEdge(eHB[0], false),
        ]),
      ],
      u
    )
  );

  // Face A (ln=0, outward normal -n):
  // - outer bound CCW around -n (= CW around +n) -> eA REVERSE (3, 2, 1, 0)
  // - inner hole bound CW around -n (= CCW around +n) -> eHA FORWARD (0, 1)
  faceIds.push(
    w.planeFace(
      pA[0],
      scale3(n, -1),
      [
        w.faceOuterBound([
          w.orientedEdge(eA[3], false),
          w.orientedEdge(eA[2], false),
          w.orientedEdge(eA[1], false),
          w.orientedEdge(eA[0], false),
        ]),
        w.faceInnerBound([
          w.orientedEdge(eHA[0], true),
          w.orientedEdge(eHA[1], true),
        ]),
      ],
      u
    )
  );

  // Outer perimeter side faces (4 faces: neck bottom, outer cylinder, neck top, neck root)
  // Edge i goes vA[i]->vA[j] (+eA[i]), vA[j]->vB[j] (+eT[j]), vB[j]->vB[i] (-eB[i]), vB[i]->vA[i] (-eT[i])
  const sideNormals = [scale3(v, -1), null, v, scale3(u, -1)];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const bound = w.faceOuterBound([
      w.orientedEdge(eA[i], true),
      w.orientedEdge(eT[j], true),
      w.orientedEdge(eB[i], false),
      w.orientedEdge(eT[i], false),
    ]);
    if (i === 1) {
      // Exact outer Ø10 cylindrical surface (convex -> outwardRadially = true)
      faceIds.push(w.cylinderFace(centerA, n, rOut, true, [bound], u));
    } else {
      faceIds.push(w.planeFace(pA[i], sideNormals[i]!, [bound]));
    }
  }

  // Inner Ø5 hole cylindrical walls (2 semicircular cylindrical faces, concave -> outwardRadially = false!)
  // Check edge pairing:
  // - eHA[k]: used .T. on Face A inner bound -> MUST be .F. here!
  // - eHB[k]: used .F. on Face B inner bound -> MUST be .T. here!
  // Walk: vHA[j] -> vHA[i] (-eHA[k]), vHA[i] -> vHB[i] (+eHT[i]), vHB[i] -> vHB[j] (+eHB[k]), vHB[j] -> vHA[j] (-eHT[j])
  // Check orientation looking from inside the hole (toward wall, against inward normal):
  // vHA[j]->vHA[i] goes CW around +n; moving +n from A to B goes "up"; cross product points radially INWARD -> EXACT!
  for (let k = 0; k < 2; k++) {
    const i = k;
    const j = (k + 1) % 2;
    const bound = w.faceOuterBound([
      w.orientedEdge(eHA[k], false),
      w.orientedEdge(eHT[i], true),
      w.orientedEdge(eHB[k], true),
      w.orientedEdge(eHT[j], false),
    ]);
    faceIds.push(w.cylinderFace(centerA, n, rHole, false, [bound], u));
  }

  return w.solidBrep(name, faceIds);
}

/**
 * Generates an ISO-10303-21 STEP AP214 (.step) B-Rep solid file for the folded pressing
 * (exact millimeter units, analytic planes & bend cylinders, 45° mitred ends, and hanging ears).
 */
export function generatePressingSTEP(
  pressing: ComputedPressing,
  part: PartParams,
  title = 'Pressing'
): string {
  const w = new StepWriter();
  const solidIds: number[] = [];

  if (pressing.segments.length > 0 && pressing.profilePolygon.length >= 3) {
    const cf = part.cornerFillets;
    const hasCornerFillets = Boolean(
      cf && ((cf.topLeft ?? 0) > 0.2 || (cf.topRight ?? 0) > 0.2 || (cf.bottomLeft ?? 0) > 0.2 || (cf.bottomRight ?? 0) > 0.2)
    );
    const bothSquare =
      (part.leftEndCut ?? 'square') === 'square' &&
      (part.rightEndCut ?? 'square') === 'square' &&
      pressing.notches.length === 0 &&
      !hasCornerFillets;

    const result = bothSquare
      ? // Exact analytic B-Rep with CYLINDRICAL_SURFACE bend fillets, CIRCLE end curves & fused hanging ears
        emitAnalyticPressingBody(w, pressing, part)
      : // Exact Normal-Cut (laser cut flat first, then fold) B-Rep with fused hanging ears:
        // every cut edge is 90° perpendicular through the sheet thickness, zero 45° slant at ears!
        emitNormalCutPressingBody(w, pressing, part);

    solidIds.push(result.solidId);

    // Only emit fallback separate ear solids if a degenerate tiny flange couldn't host a fused ear
    result.unfusedEars.forEach((ear, idx) => {
      solidIds.push(
        emitAnalyticEarSolid(
          w,
          pressing,
          part,
          ear,
          `Hanging_Ear_${ear.edge}_${ear.side}_${idx + 1}`
        )
      );
    });
  }

  return w.buildFile(title, solidIds);
}

// Re-export distance helper for unit tests
export { dist3 };
