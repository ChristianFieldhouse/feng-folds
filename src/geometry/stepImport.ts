import {
  CornerFillets,
  EndCutMode,
  FlatHole,
  FlatNotch,
  PartParams,
  PressingProject,
  SectionRow,
  TitleBlockInfo,
} from '../types';
import { DEFAULT_EAR_CONFIG, DEFAULT_LAYOUT, todayFormatted } from '../presets';
import { computePressing, sampleEdgeZAtS } from './sheetMetal';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Vec2 {
  x: number;
  y: number;
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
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

function dot2(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export interface StepImportVerification {
  status: 'pass' | 'warn' | 'fail';
  /** Max 2D cross-section distance (mm) from imported STEP vertices to our reconstructed profile */
  profileMaxMm: number;
  /** Max 3D distance (mm) from any imported STEP vertex to our reconstructed pressing */
  importedToModelMaxMm: number;
  /** Max 3D distance (mm) from our reconstructed end-edge corners to the imported STEP edges */
  modelToImportedMaxMm: number;
  /** Combined worst-case 3D deviation (mm) */
  maxDeviationMm: number;
  /** 95th percentile 3D deviation (mm) across imported STEP vertices */
  p95DeviationMm: number;
  /** Number of unique imported STEP vertices verified */
  checkedVertices: number;
  /** Concise human-readable status message */
  summary: string;
  /** Deduplicated 2D profile points of the imported STEP in canonical (X, Y) pressing coords */
  importedProfilePts: Array<{ x: number; y: number }>;
}

export interface ExtractedStepPart {
  id: string;
  rawName: string;
  title: string;
  dwgNo: string;
  faceCount: number;
  sortedExtents: [number, number, number];
  sections: SectionRow[];
  detectedThickness: number;
  detectedBendRadius: number;
  extrusionLength: number;
  leftEndCut: EndCutMode;
  rightEndCut: EndCutMode;
  endCutAngle: number;
  leftMitreOffset: number;
  rightMitreOffset: number;
  cornerFillets?: CornerFillets;
  holeCount: number;
  holes: FlatHole[];
  notches: FlatNotch[];
  notes: string[];
  verification?: StepImportVerification;
  error?: string;
}

export interface StepImportDefaults {
  material: string;
  densityKgPerM3: number;
  finish: string;
  thicknessOverride: number | null; // null = auto-detect per part (fallback 3mm)
  kFactor: number;
  ears: PartParams['ears'];
  drawnBy: string;
  checkedBy: string;
  approvedBy: string;
}

interface FaceInfo {
  id: number;
  type: string;
  sense: boolean;
  pts: Vec3[];
  edges: Set<number>;
  origin?: Vec3;
  normal?: Vec3;
  axis?: Vec3;
  radius?: number;
  semiAngleDeg?: number;
  maxConeRadius?: number;
  alen?: number;
  eMin?: number;
  eMax?: number;
  // 2D flange projection properties
  n2?: Vec2;
  t2?: Vec2;
  width?: number;
  tMin?: number;
  tMax?: number;
}

function parsePartNameHints(rawName: string): { title: string; dwgNo: string; qtyNote?: string } {
  const cleaned = rawName.trim().replace(/^'+|'+$/g, '');
  if (!cleaned) return { title: 'Imported Pressing', dwgNo: '' };

  // Pattern like "ORCHARD-HOUSE-015-Sheet-3mm-Aluminium-1Off"
  const qtyMatch = cleaned.match(/[-_ ](\d+)\s*Off$/i);
  const qtyNote = qtyMatch ? `Qty: ${qtyMatch[1]} off` : undefined;

  const sheetSplit = cleaned.split(/[-_ ]Sheet[-_ ]/i);
  if (sheetSplit.length >= 2) {
    const code = sheetSplit[0].trim();
    return { title: code, dwgNo: code, qtyNote };
  }
  return { title: cleaned, dwgNo: cleaned, qtyNote };
}

/**
 * Parses an ISO-10303-21 STEP (AP203 / AP214) file in-browser and extracts
 * every folded sheet-metal pressing solid (`MANIFOLD_SOLID_BREP`) into
 * section lengths, bend angles, thickness, bend radius, and extrusion length.
 */
export function parseStepPressings(stepText: string): ExtractedStepPart[] {
  const dataIdx = stepText.indexOf('DATA;');
  if (dataIdx < 0) {
    throw new Error('Not a valid STEP file (missing DATA; section).');
  }
  const dataBody = stepText.slice(dataIdx + 5).split('ENDSEC;')[0] ?? '';

  // Parse all #id = ENTITY(...); entries (multiline safe)
  const entities = new Map<number, string>();
  const reEnt = /#(\d+)\s*=\s*([^;]+);/g;
  let m: RegExpExecArray | null;
  while ((m = reEnt.exec(dataBody)) !== null) {
    entities.set(Number(m[1]), m[2].replace(/\s+/g, ' ').trim());
  }

  // Detect unit scale to millimeters (default 1.0 for MILLI METRE, 1000.0 for METRE)
  let unitScale = 1.0;
  for (const val of entities.values()) {
    if (val.includes('LENGTH_UNIT') && val.includes('SI_UNIT')) {
      if (val.includes('.MILLI.')) {
        unitScale = 1.0;
      } else if (val.includes('$,.METRE.') || val.includes('$ , .METRE.')) {
        unitScale = 1000.0;
      }
      break;
    }
  }

  const getRefs = (s: string): number[] => {
    const out: number[] = [];
    const r = /#(\d+)/g;
    let rm: RegExpExecArray | null;
    while ((rm = r.exec(s)) !== null) out.push(Number(rm[1]));
    return out;
  };

  const ptCache = new Map<number, Vec3>();
  const getPt = (id: number, applyScale = true): Vec3 => {
    const cacheKey = applyScale ? id : -id;
    const cached = ptCache.get(cacheKey);
    if (cached) return cached;
    const body = entities.get(id) ?? '';
    const pm = body.match(/\(\s*([-\d.E+e]+)\s*,\s*([-\d.E+e]+)\s*,\s*([-\d.E+e]+)\s*\)/);
    const pt = pm
      ? {
          x: parseFloat(pm[1]) * (applyScale ? unitScale : 1),
          y: parseFloat(pm[2]) * (applyScale ? unitScale : 1),
          z: parseFloat(pm[3]) * (applyScale ? unitScale : 1),
        }
      : { x: 0, y: 0, z: 0 };
    ptCache.set(cacheKey, pt);
    return pt;
  };

  const getAxis = (axId: number): { origin: Vec3; z: Vec3; x: Vec3 } => {
    const r = getRefs(entities.get(axId) ?? '');
    return {
      origin: getPt(r[0], true),
      z: norm3(getPt(r[1], false)),
      x: norm3(getPt(r[2], false)),
    };
  };

  // Find all MANIFOLD_SOLID_BREP entities
  const solids: Array<{ id: number; name: string; shellId: number }> = [];
  for (const [id, body] of entities) {
    if (/^MANIFOLD_SOLID_BREP\s*\(/.test(body)) {
      const nm = body.match(/'([^']*)'/);
      const r = getRefs(body);
      if (r.length > 0) {
        solids.push({
          id,
          name: nm ? nm[1] : `Solid_${solids.length + 1}`,
          shellId: r[0],
        });
      }
    }
  }

  const results: ExtractedStepPart[] = [];

  for (let sIdx = 0; sIdx < solids.length; sIdx++) {
    const solid = solids[sIdx];
    const hints = parsePartNameHints(solid.name);
    const notes: string[] = [];
    if (hints.qtyNote) notes.push(hints.qtyNote);

    try {
      const shellBody = entities.get(solid.shellId) ?? '';
      const faceIds = getRefs(shellBody);

      const faces = new Map<number, FaceInfo>();
      const edgeToFaces = new Map<number, number[]>();
      const allPts: Vec3[] = [];
      const allEdges: Array<[Vec3, Vec3]> = [];
      const seenEdgeIds = new Set<number>();

      for (const fid of faceIds) {
        const fb = entities.get(fid) ?? '';
        const msf = fb.match(/\)\s*,\s*#(\d+)\s*,\s*(\.[TF]\.)\s*\)/);
        if (!msf) continue;
        const surfId = Number(msf[1]);
        const sense = msf[2] === '.T.';
        const sb = entities.get(surfId) ?? '';
        const stype = sb.split('(', 1)[0].trim();

        const boundsPart = fb.split(')', 1)[0];
        const boundIds = getRefs(boundsPart);
        const fpts: Vec3[] = [];
        const fedges = new Set<number>();

        for (const bid of boundIds) {
          const bBody = entities.get(bid) ?? '';
          const loopRefs = getRefs(bBody);
          if (loopRefs.length === 0) continue;
          const loopBody = entities.get(loopRefs[0]) ?? '';
          for (const oeId of getRefs(loopBody)) {
            const oeBody = entities.get(oeId) ?? '';
            const ecRefs = getRefs(oeBody);
            if (ecRefs.length === 0) continue;
            const ecId = ecRefs[0];
            fedges.add(ecId);
            const list = edgeToFaces.get(ecId);
            if (list) list.push(fid);
            else edgeToFaces.set(ecId, [fid]);

            const ecBody = entities.get(ecId) ?? '';
            const ecVerts = getRefs(ecBody);
            if (ecVerts.length >= 2) {
              const v1PtRef = getRefs(entities.get(ecVerts[0]) ?? '')[0];
              const v2PtRef = getRefs(entities.get(ecVerts[1]) ?? '')[0];
              let p1: Vec3 | null = null;
              let p2: Vec3 | null = null;
              if (v1PtRef) {
                p1 = getPt(v1PtRef, true);
                fpts.push(p1);
                allPts.push(p1);
              }
              if (v2PtRef) {
                p2 = getPt(v2PtRef, true);
                fpts.push(p2);
                allPts.push(p2);
              }
              if (p1 && p2 && !seenEdgeIds.has(ecId)) {
                seenEdgeIds.add(ecId);
                allEdges.push([p1, p2]);
              }
            }
          }
        }

        const info: FaceInfo = {
          id: fid,
          type: stype,
          sense,
          pts: fpts,
          edges: fedges,
        };

        if (stype === 'PLANE') {
          const axRef = getRefs(sb)[0];
          const ax = getAxis(axRef);
          info.origin = ax.origin;
          info.normal = sense ? ax.z : { x: -ax.z.x, y: -ax.z.y, z: -ax.z.z };
        } else if (stype === 'CYLINDRICAL_SURFACE') {
          const axRef = getRefs(sb)[0];
          const ax = getAxis(axRef);
          const rm = sb.match(/,\s*([-\d.E+e]+)\s*\)/);
          info.origin = ax.origin;
          info.axis = ax.z;
          info.radius = (rm ? parseFloat(rm[1]) : 3) * unitScale;
        } else if (stype === 'CONICAL_SURFACE') {
          const axRef = getRefs(sb)[0];
          const ax = getAxis(axRef);
          const cm = sb.match(/#\d+\s*,\s*([-\d.E+e]+)\s*,\s*([-\d.E+e]+)/);
          info.origin = ax.origin;
          info.axis = ax.z;
          info.radius = (cm ? parseFloat(cm[1]) : 2.5) * unitScale;
          info.semiAngleDeg = cm ? (parseFloat(cm[2]) * 180) / Math.PI : 45;
          let maxR = info.radius;
          for (const p of fpts) {
            const d = sub3(p, ax.origin);
            const pr = dot3(d, ax.z);
            const perp = sub3(d, { x: ax.z.x * pr, y: ax.z.y * pr, z: ax.z.z * pr });
            const rr = Math.hypot(perp.x, perp.y, perp.z);
            if (rr > maxR) maxR = rr;
          }
          info.maxConeRadius = maxR;
        }
        faces.set(fid, info);
      }

      if (allPts.length === 0) {
        throw new Error('No geometry vertices found in solid.');
      }

      // Compute rigid-transform-invariant sorted bounding-box extents for exact OCCT solid matching
      let bMinX = Infinity, bMaxX = -Infinity;
      let bMinY = Infinity, bMaxY = -Infinity;
      let bMinZ = Infinity, bMaxZ = -Infinity;
      for (const p of allPts) {
        if (p.x < bMinX) bMinX = p.x;
        if (p.x > bMaxX) bMaxX = p.x;
        if (p.y < bMinY) bMinY = p.y;
        if (p.y > bMaxY) bMaxY = p.y;
        if (p.z < bMinZ) bMinZ = p.z;
        if (p.z > bMaxZ) bMaxZ = p.z;
      }
      const sortedExtents = [bMaxX - bMinX, bMaxY - bMinY, bMaxZ - bMinZ].sort(
        (a, b) => a - b
      ) as [number, number, number];

      // Compute axial length of every cylindrical surface
      const cylFaces = Array.from(faces.values()).filter((f) => f.type === 'CYLINDRICAL_SURFACE');
      for (const cf of cylFaces) {
        if (!cf.origin || !cf.axis || cf.pts.length === 0) {
          cf.alen = 0;
          continue;
        }
        let minP = Infinity;
        let maxP = -Infinity;
        for (const p of cf.pts) {
          const proj = dot3(sub3(p, cf.origin), cf.axis);
          if (proj < minP) minP = proj;
          if (proj > maxP) maxP = proj;
        }
        cf.alen = maxP - minP;
      }

      // 1. Identify bend cylinders (long axial span > 15 mm) and determine extrusion axis
      const bendCyls = cylFaces.filter((c) => (c.alen ?? 0) > 15);
      let eAxis: Vec3;

      if (bendCyls.length > 0) {
        // Pick axis of the longest bend cylinder
        bendCyls.sort((a, b) => (b.alen ?? 0) - (a.alen ?? 0));
        eAxis = bendCyls[0].axis!;
      } else {
        // Fallback for flat / sharp-cornered extrusions: longest axis of bounding box
        let minX = Infinity, maxX = -Infinity;
        let minY = Infinity, maxY = -Infinity;
        let minZ = Infinity, maxZ = -Infinity;
        for (const p of allPts) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
          if (p.z < minZ) minZ = p.z;
          if (p.z > maxZ) maxZ = p.z;
        }
        const sx = maxX - minX, sy = maxY - minY, sz = maxZ - minZ;
        if (sz >= sx && sz >= sy) eAxis = { x: 0, y: 0, z: 1 };
        else if (sx >= sy && sx >= sz) eAxis = { x: 1, y: 0, z: 0 };
        else eAxis = { x: 0, y: 1, z: 0 };
      }

      // Canonicalize extrusion axis sign
      if (eAxis.z < -1e-4 || (Math.abs(eAxis.z) <= 1e-4 && eAxis.x < -1e-4)) {
        eAxis = { x: -eAxis.x, y: -eAxis.y, z: -eAxis.z };
      }

      // Filter bendCyls to those parallel to eAxis
      const alignedBendCyls = bendCyls.filter(
        (c) => Math.abs(dot3(c.axis!, eAxis)) > 0.98
      );

      // Deduplicate fixing holes (small cylinders perpendicular to flanges) and pair with any CONICAL_SURFACE countersinks
      const holeCyls = cylFaces.filter((c) => (c.alen ?? 0) <= 15);
      const coneFaces = Array.from(faces.values()).filter((f) => f.type === 'CONICAL_SURFACE');
      interface RawHole3D {
        origin: Vec3;
        samplePt: Vec3;
        axis: Vec3;
        radius: number;
        cskRadius?: number;
        cskAngle?: number;
        cylFaceIds: number[];
      }
      const uniqueHoles3D: RawHole3D[] = [];
      for (const hc of holeCyls) {
        if (!hc.origin || !hc.axis || !hc.radius) continue;
        const existing = uniqueHoles3D.find((u) => {
          const diff = sub3(hc.origin!, u.origin);
          const along = dot3(diff, hc.axis!);
          const perp = sub3(diff, {
            x: hc.axis!.x * along,
            y: hc.axis!.y * along,
            z: hc.axis!.z * along,
          });
          return Math.hypot(perp.x, perp.y, perp.z) < 0.5;
        });
        if (existing) {
          existing.cylFaceIds.push(hc.id);
        } else {
          // Check for coaxial CONICAL_SURFACE countersink
          let cskRadius: number | undefined;
          let cskAngle: number | undefined;
          for (const cf of coneFaces) {
            if (!cf.origin || !cf.axis) continue;
            if (Math.abs(dot3(cf.axis, hc.axis)) < 0.98) continue;
            const diff = sub3(cf.origin, hc.origin);
            const along = dot3(diff, hc.axis);
            const perp = sub3(diff, {
              x: hc.axis.x * along,
              y: hc.axis.y * along,
              z: hc.axis.z * along,
            });
            if (Math.hypot(perp.x, perp.y, perp.z) < 0.5 && (cf.maxConeRadius ?? 0) > hc.radius + 0.2) {
              cskRadius = cf.maxConeRadius;
              cskAngle = (cf.semiAngleDeg ?? 45) * 2;
              break;
            }
          }
          uniqueHoles3D.push({
            origin: hc.origin,
            samplePt: hc.pts[0] ?? hc.origin,
            axis: hc.axis,
            radius: hc.radius,
            cskRadius,
            cskAngle,
            cylFaceIds: [hc.id],
          });
        }
      }

      // Orthonormal 2D cross-section frame (uAxis, vAxis) perpendicular to eAxis
      const helper: Vec3 = Math.abs(eAxis.x) < 0.8 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
      const vAxis = norm3(cross3(eAxis, helper));
      const uAxis = norm3(cross3(vAxis, eAxis));
      const to2D = (p: Vec3): Vec2 => ({ x: dot3(p, uAxis), y: dot3(p, vAxis) });

      // Extrusion length along eAxis
      let minE = Infinity;
      let maxE = -Infinity;
      for (const p of allPts) {
        const ep = dot3(p, eAxis);
        if (ep < minE) minE = ep;
        if (ep > maxE) maxE = ep;
      }
      const extrusionLength = round2(maxE - minE);

      // Track axial [eMin, eMax] span of every face along eAxis (for flange/bend notch detection)
      for (const f of faces.values()) {
        if (f.pts.length === 0) continue;
        let fMin = Infinity;
        let fMax = -Infinity;
        for (const p of f.pts) {
          const ep = dot3(p, eAxis);
          if (ep < fMin) fMin = ep;
          if (ep > fMax) fMax = ep;
        }
        f.eMin = fMin - minE;
        f.eMax = fMax - minE;
      }

      // Face adjacency graph
      const adj = new Map<number, Set<number>>();
      for (const fids of edgeToFaces.values()) {
        if (fids.length === 2) {
          if (!adj.has(fids[0])) adj.set(fids[0], new Set());
          if (!adj.has(fids[1])) adj.set(fids[1], new Set());
          adj.get(fids[0])!.add(fids[1]);
          adj.get(fids[1])!.add(fids[0]);
        }
      }

      // Identify flange planes: PLANE perpendicular to eAxis (|n . eAxis| < 0.05) with width > 5 mm
      const flangePlanes: FaceInfo[] = [];
      for (const f of faces.values()) {
        if (f.type !== 'PLANE' || !f.normal || f.pts.length === 0) continue;
        if (Math.abs(dot3(f.normal, eAxis)) > 0.05) continue;
        const n2: Vec2 = { x: dot3(f.normal, uAxis), y: dot3(f.normal, vAxis) };
        const nLen = Math.hypot(n2.x, n2.y) || 1;
        n2.x /= nLen;
        n2.y /= nLen;
        const t2: Vec2 = { x: -n2.y, y: n2.x };

        let tMin = Infinity;
        let tMax = -Infinity;
        for (const p of f.pts) {
          const p2 = to2D(p);
          const tv = dot2(p2, t2);
          if (tv < tMin) tMin = tv;
          if (tv > tMax) tMax = tv;
        }
        const width = tMax - tMin;
        if (width > 5.0) {
          f.n2 = n2;
          f.t2 = t2;
          f.width = width;
          f.tMin = tMin;
          f.tMax = tMax;
          flangePlanes.push(f);
        }
      }

      const flangeIdSet = new Set(flangePlanes.map((f) => f.id));

      // Build side adjacency graph: each bend cylinder joins 2 flange planes on the SAME sheet side
      const sideAdj = new Map<number, Array<{ nextId: number; bend: FaceInfo }>>();
      for (const bc of alignedBendCyls) {
        const nbrs = Array.from(adj.get(bc.id) ?? []).filter((fid) => flangeIdSet.has(fid));
        if (nbrs.length === 2) {
          if (!sideAdj.has(nbrs[0])) sideAdj.set(nbrs[0], []);
          if (!sideAdj.has(nbrs[1])) sideAdj.set(nbrs[1], []);
          sideAdj.get(nbrs[0])!.push({ nextId: nbrs[1], bend: bc });
          sideAdj.get(nbrs[1])!.push({ nextId: nbrs[0], bend: bc });
        }
      }

      // Extract connected flange chains (typically 2: reference side & opposite side)
      const visited = new Set<number>();
      const chains: Array<{ faceIds: number[]; bends: FaceInfo[] }> = [];
      for (const fp of flangePlanes) {
        if (visited.has(fp.id)) continue;
        const comp: number[] = [];
        const q = [fp.id];
        visited.add(fp.id);
        while (q.length > 0) {
          const cur = q.shift()!;
          comp.push(cur);
          for (const edge of sideAdj.get(cur) ?? []) {
            if (!visited.has(edge.nextId)) {
              visited.add(edge.nextId);
              q.push(edge.nextId);
            }
          }
        }
        const endpoints = comp.filter((id) => (sideAdj.get(id)?.length ?? 0) <= 1);
        const start = endpoints[0] ?? comp[0];
        const ordered = [start];
        const bendsUsed: FaceInfo[] = [];
        let prev = -1;
        let cur = start;
        while (true) {
          const nextEdge = (sideAdj.get(cur) ?? []).find((e) => e.nextId !== prev);
          if (!nextEdge) break;
          ordered.push(nextEdge.nextId);
          bendsUsed.push(nextEdge.bend);
          prev = cur;
          cur = nextEdge.nextId;
        }
        chains.push({ faceIds: ordered, bends: bendsUsed });
      }

      if (chains.length === 0) {
        throw new Error('Could not identify folded sheet-metal flanges.');
      }

      // Sort longest chains first; among equal lengths, prefer smaller sum of bend radii (inside reference face)
      chains.sort((a, b) => {
        if (b.faceIds.length !== a.faceIds.length) return b.faceIds.length - a.faceIds.length;
        const sumA = a.bends.reduce((acc, x) => acc + (x.radius ?? 3), 0);
        const sumB = b.bends.reduce((acc, x) => acc + (x.radius ?? 3), 0);
        return sumA - sumB;
      });

      const refChain = chains[0];
      const oppChain = chains.length > 1 && chains[1].faceIds.length === refChain.faceIds.length
        ? chains[1]
        : null;

      // Auto-detect thickness & bend radius
      let detectedThickness = 3.0;
      let detectedBendRadius = 3.0;

      // Measure sheet thickness directly from opposing parallel flange planes (works for L, U, Z, top-hat & flat plates!)
      const flangeThicknesses: number[] = [];
      for (const fId of refChain.faceIds) {
        const fA = faces.get(fId)!;
        if (!fA.origin || !fA.normal) continue;
        let bestD = Infinity;
        for (const fB of flangePlanes) {
          if (fB.id === fA.id || !fB.origin || !fB.normal) continue;
          if (dot3(fA.normal, fB.normal) > -0.99) continue;
          // fB should lie behind fA (opposite to fA's outward normal)
          const signedD = -dot3(sub3(fB.origin, fA.origin), fA.normal);
          if (signedD > 0.2 && signedD < 25 && signedD < bestD) {
            bestD = signedD;
          }
        }
        if (bestD < Infinity) flangeThicknesses.push(bestD);
      }

      if (flangeThicknesses.length > 0) {
        flangeThicknesses.sort((a, b) => a - b);
        detectedThickness = round2(flangeThicknesses[Math.floor(flangeThicknesses.length / 2)]);
      } else if (refChain.bends.length > 0 && oppChain && oppChain.bends.length > 0) {
        const rA = refChain.bends.map((b) => b.radius ?? 3).sort((a, b) => a - b);
        const rB = oppChain.bends.map((b) => b.radius ?? 3).sort((a, b) => a - b);
        for (let i = 0; i < Math.min(rA.length, rB.length); i++) {
          const d = Math.abs(rB[i] - rA[i]);
          if (d > 0.2 && d < 25) {
            detectedThickness = round2(d);
            break;
          }
        }
      }

      if (alignedBendCyls.length > 0) {
        const minR = Math.min(...alignedBendCyls.map((b) => b.radius ?? 3));
        detectedBendRadius = round2(minR);
      } else {
        detectedBendRadius = detectedThickness;
      }

      // 1. Detect tilted (mitred) end planes FIRST so we can orient refChain with Section 1
      // perpendicular to the mitre direction (so horizontal flanges receive the full 45° mitre!)
      const tiltedLeftPlanes: FaceInfo[] = [];
      const tiltedRightPlanes: FaceInfo[] = [];
      for (const f of faces.values()) {
        if (f.type !== 'PLANE' || !f.normal) continue;
        const dp = dot3(f.normal, eAxis);
        const absDp = Math.abs(dp);
        // End plane tilted between ~12° and ~78° from extrusion axis
        if (absDp > 0.2 && absDp < 0.96) {
          if (dp < 0) tiltedLeftPlanes.push(f);
          else tiltedRightPlanes.push(f);
        }
      }

      // If any tilted mitre plane exists, orient refChain so its first flange is most perpendicular
      // to the mitre plane's 2D projection (and thus aligns vertically in computePressing!)
      const allTilted = [...tiltedLeftPlanes, ...tiltedRightPlanes];
      if (allTilted.length > 0 && refChain.faceIds.length >= 2) {
        // Pick the tilted plane with the largest 2D span to determine the mitre direction in (u,v)
        const refTilt = allTilted[0];
        const m2Raw: Vec2 = { x: dot3(refTilt.normal!, uAxis), y: dot3(refTilt.normal!, vAxis) };
        const m2Len = Math.hypot(m2Raw.x, m2Raw.y) || 1;
        const m2: Vec2 = { x: m2Raw.x / m2Len, y: m2Raw.y / m2Len };

        const firstFlange = faces.get(refChain.faceIds[0])!;
        const lastFlange = faces.get(refChain.faceIds[refChain.faceIds.length - 1])!;
        // Flange direction in 2D is t2; smaller |t2 . m2| means more perpendicular to mitre direction!
        const scoreFirst = Math.abs(dot2(firstFlange.t2!, m2));
        const scoreLast = Math.abs(dot2(lastFlange.t2!, m2));
        if (scoreLast < scoreFirst - 0.1) {
          refChain.faceIds.reverse();
          refChain.bends.reverse();
        }
      }

      // Compute virtual-sharp vertices along refChain AND map 3D holes & end cuts/notches into flat (z, s) coords!
      const sections: SectionRow[] = [];
      let ptsAll: Vec2[] = [];
      if (refChain.faceIds.length === 1) {
        const f0 = faces.get(refChain.faceIds[0])!;
        const w = round2(f0.width ?? 50);
        const n2 = f0.n2!;
        const t2 = f0.t2!;
        const cLine = dot2(to2D(f0.origin!), n2);
        ptsAll = [
          { x: n2.x * cLine + t2.x * f0.tMin!, y: n2.y * cLine + t2.y * f0.tMin! },
          { x: n2.x * cLine + t2.x * f0.tMax!, y: n2.y * cLine + t2.y * f0.tMax! },
        ];
        sections.push({
          id: `imp-${sIdx}-0`,
          length: w,
          angle: 0,
        });
      } else {
        const intersectLines = (f1: FaceInfo, f2: FaceInfo): Vec2 => {
          const a1 = f1.n2!.x, b1 = f1.n2!.y;
          const c1 = dot2(to2D(f1.origin!), f1.n2!);
          const a2 = f2.n2!.x, b2 = f2.n2!.y;
          const c2 = dot2(to2D(f2.origin!), f2.n2!);
          const det = a1 * b2 - a2 * b1;
          if (Math.abs(det) < 1e-8) return to2D(f1.origin!);
          return {
            x: (c1 * b2 - c2 * b1) / det,
            y: (a1 * c2 - a2 * c1) / det,
          };
        };

        const freeEndpoint = (f: FaceInfo, toward: Vec2): Vec2 => {
          const n2 = f.n2!;
          const t2 = f.t2!;
          const cLine = dot2(to2D(f.origin!), n2);
          const tRef = dot2(toward, t2);
          const tFar =
            Math.abs(f.tMin! - tRef) > Math.abs(f.tMax! - tRef) ? f.tMin! : f.tMax!;
          return {
            x: n2.x * cLine + t2.x * tFar,
            y: n2.y * cLine + t2.y * tFar,
          };
        };

        const vSharps: Vec2[] = [];
        for (let k = 0; k < refChain.faceIds.length - 1; k++) {
          vSharps.push(
            intersectLines(
              faces.get(refChain.faceIds[k])!,
              faces.get(refChain.faceIds[k + 1])!
            )
          );
        }
        const pStart = freeEndpoint(faces.get(refChain.faceIds[0])!, vSharps[0]);
        const pEnd = freeEndpoint(
          faces.get(refChain.faceIds[refChain.faceIds.length - 1])!,
          vSharps[vSharps.length - 1]
        );
        ptsAll = [pStart, ...vSharps, pEnd];

        for (let k = 0; k < refChain.faceIds.length; k++) {
          const a = ptsAll[k];
          const b = ptsAll[k + 1];
          const segLen = Math.hypot(b.x - a.x, b.y - a.y);
          let ang = 0;
          if (k < refChain.faceIds.length - 1) {
            const d1 = { x: (b.x - a.x) / (segLen || 1), y: (b.y - a.y) / (segLen || 1) };
            const c = ptsAll[k + 2];
            const len2 = Math.hypot(c.x - b.x, c.y - b.y) || 1;
            const d2 = { x: (c.x - b.x) / len2, y: (c.y - b.y) / len2 };
            const cosT = Math.max(-1, Math.min(1, dot2(d1, d2)));
            const theta = (Math.acos(cosT) * 180) / Math.PI;
            const nRef = faces.get(refChain.faceIds[k])!.n2!;
            const isUp = dot2(d2, nRef) > 0;
            ang = round1(isUp ? 180 - theta : 180 + theta);
          }
          sections.push({
            id: `imp-${sIdx}-${k}`,
            length: round2(segLen),
            angle: ang,
          });
        }
      }

      // Enforce right-handed 3D frame (det = +1, zero mirroring!):
      // In ComputedPressing: d0 = (0,-1,0), nRef0 = (+1,0,0), so d0 x nRef0 = +Z.
      // Since (uAxis, vAxis, eAxis_orig) is right-handed (u x v = +eAxis_orig),
      // if cross2(d0, nRef0) < 0, the true right-handed +Z is -eAxis_orig (swap left <-> right)!
      if (ptsAll.length >= 2) {
        const d0x = ptsAll[1].x - ptsAll[0].x;
        const d0y = ptsAll[1].y - ptsAll[0].y;
        const nRef0Check = faces.get(refChain.faceIds[0])!.n2!;
        const crossZ = d0x * nRef0Check.y - d0y * nRef0Check.x;
        if (crossZ < 0) {
          eAxis = { x: -eAxis.x, y: -eAxis.y, z: -eAxis.z };
          const oldMaxE = maxE;
          maxE = -minE;
          minE = -oldMaxE;
          for (const f of faces.values()) {
            if (f.eMin !== undefined && f.eMax !== undefined) {
              const oldMin = f.eMin;
              const oldMax = f.eMax;
              f.eMin = Math.max(0, extrusionLength - oldMax);
              f.eMax = Math.max(0, extrusionLength - oldMin);
            }
          }
          const tmpTilt = tiltedLeftPlanes.slice();
          tiltedLeftPlanes.length = 0;
          tiltedLeftPlanes.push(...tiltedRightPlanes);
          tiltedRightPlanes.length = 0;
          tiltedRightPlanes.push(...tmpTilt);
        }
      }

      // Compute flat-pattern s-ranges & profile horizontal X positions for every flange
      const tempPressing = computePressing(sections, {
        material: 'Aluminium 1060',
        densityKgPerM3: 2705,
        finish: 'PPC Ral 7016',
        thickness: detectedThickness,
        bendRadius: detectedBendRadius,
        autoBendRadius: Math.abs(detectedBendRadius - detectedThickness) < 0.15,
        extrusionLength,
        leftEndCut: 'square',
        rightEndCut: 'square',
        endCutAngle: 45,
        ears: 'none',
        earConfig: { ...DEFAULT_EAR_CONFIG },
        kFactor: 0.38333,
      });

      // Determine exact left/right mitre mode ('mitre-int' vs 'mitre-ext') & angle from flange Z extremes
      let leftEndCut: EndCutMode = 'square';
      let rightEndCut: EndCutMode = 'square';
      let endCutAngle = 45;

      if (tempPressing.segments.length >= 2) {
        // Find which flanges sit near minX vs maxX of our canonical profile
        const segMidX = tempPressing.segments.map(
          (seg) => (seg.refStart.x + seg.refEnd.x) * 0.5
        );
        let idxMinX = 0;
        let idxMaxX = 0;
        for (let k = 1; k < segMidX.length; k++) {
          if (segMidX[k] < segMidX[idxMinX]) idxMinX = k;
          if (segMidX[k] > segMidX[idxMaxX]) idxMaxX = k;
        }
        const fMinX = faces.get(refChain.faceIds[idxMinX])!;
        const fMaxX = faces.get(refChain.faceIds[idxMaxX])!;
        const spanX = Math.max(1, tempPressing.profileBounds.width);

        if (tiltedLeftPlanes.length > 0) {
          const zMinAtMinX = fMinX.eMin ?? 0;
          const zMinAtMaxX = fMaxX.eMin ?? 0;
          // Smaller eMin = closer to Z=0 = LONG point!
          leftEndCut = zMinAtMinX <= zMinAtMaxX ? 'mitre-int' : 'mitre-ext';
          // Furthest inset along the left mitred end (max eMax across tilted planes / recessed flanges)
          const maxLeftInset = Math.max(
            zMinAtMinX,
            zMinAtMaxX,
            ...tiltedLeftPlanes.map((p) => p.eMax ?? 0)
          );
          if (maxLeftInset > 2) {
            const est = round1((Math.atan2(maxLeftInset, spanX) * 180) / Math.PI);
            endCutAngle = Math.abs(est - 45) <= 4 ? 45 : Math.min(75, Math.max(5, est));
          }
        }
        if (tiltedRightPlanes.length > 0) {
          const zMaxAtMinX = fMinX.eMax ?? extrusionLength;
          const zMaxAtMaxX = fMaxX.eMax ?? extrusionLength;
          // Larger eMax = closer to Z=L = LONG point!
          rightEndCut = zMaxAtMinX >= zMaxAtMaxX ? 'mitre-int' : 'mitre-ext';
          // Furthest inset along the right mitred end (min eMin across tilted planes / recessed flanges)
          const minRightZ = Math.min(
            zMaxAtMinX,
            zMaxAtMaxX,
            ...tiltedRightPlanes.map((p) => p.eMin ?? extrusionLength)
          );
          const maxRightInset = extrusionLength - minRightZ;
          if (maxRightInset > 2) {
            const est = round1((Math.atan2(maxRightInset, spanX) * 180) / Math.PI);
            endCutAngle = Math.abs(est - 45) <= 4 ? 45 : Math.min(75, Math.max(5, est));
          }
        }
      }

      // Map each flange k to its flat straight start s and end s
      const flangeFlatRanges: Array<{ sStart: number; sEnd: number; sbPrev: number }> = [];
      let sWalk = 0;
      for (let k = 0; k < tempPressing.segments.length; k++) {
        const seg = tempPressing.segments[k];
        const sbPrev = k > 0 ? tempPressing.bends[k - 1].setback : 0;
        flangeFlatRanges.push({ sStart: sWalk, sEnd: sWalk + seg.flatLength, sbPrev });
        sWalk += seg.flatLength;
        if (k < tempPressing.bends.length) sWalk += tempPressing.bends[k].bendAllowance;
      }

      // 1. Project 3D small flange cylinders onto flat-pattern (z, s),
      // separating circular holes, slotted holes (paired semicylinders), and outer corner fillets!
      interface ProjectedCyl {
        idx: number;
        flangeK: number;
        z: number;
        s: number;
        radius: number;
        cskRadius?: number;
        cskAngle?: number;
        cylFaceIds: number[];
      }
      const projCyls: ProjectedCyl[] = [];
      for (let hIdx = 0; hIdx < uniqueHoles3D.length; hIdx++) {
        const h3 = uniqueHoles3D[hIdx];
        let bestK = -1;
        let bestDist = Infinity;
        for (let k = 0; k < refChain.faceIds.length; k++) {
          const fl = faces.get(refChain.faceIds[k])!;
          if (Math.abs(dot3(fl.normal!, h3.axis)) < 0.95) continue;
          const planeDist = Math.abs(dot3(sub3(h3.samplePt, fl.origin!), fl.normal!));
          if (planeDist <= detectedThickness + 1.5 && planeDist < bestDist) {
            bestDist = planeDist;
            bestK = k;
          }
        }
        if (bestK < 0 || bestK >= flangeFlatRanges.length) continue;

        const a = ptsAll[bestK];
        const b = ptsAll[bestK + 1];
        const segLen = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const dir2 = { x: (b.x - a.x) / segLen, y: (b.y - a.y) / segLen };
        const h2 = to2D(h3.origin);
        const distFromVirtualStart = dot2({ x: h2.x - a.x, y: h2.y - a.y }, dir2);
        const fr = flangeFlatRanges[bestK];
        const sPos = fr.sStart + (distFromVirtualStart - fr.sbPrev);
        const zPos = dot3(h3.origin, eAxis) - minE;

        projCyls.push({
          idx: hIdx,
          flangeK: bestK,
          z: zPos,
          s: sPos,
          radius: h3.radius,
          cskRadius: h3.cskRadius,
          cskAngle: h3.cskAngle,
          cylFaceIds: h3.cylFaceIds,
        });
      }

      // Detect paired semicircular cylinders connected by planar side walls -> slotted holes!
      const usedCyl = new Set<number>();
      const holes: FlatHole[] = [];
      const cornerFillets: CornerFillets = {};
      const devH = tempPressing.developedHeight;

      const getAdjPlanes = (cylFaceIds: number[]): Set<number> => {
        const set = new Set<number>();
        for (const cid of cylFaceIds) {
          for (const nid of adj.get(cid) ?? []) {
            const nf = faces.get(nid);
            if (nf && nf.type === 'PLANE' && !flangeIdSet.has(nid)) {
              set.add(nid);
            }
          }
        }
        return set;
      };

      for (let i = 0; i < projCyls.length; i++) {
        if (usedCyl.has(i)) continue;
        const ci = projCyls[i];
        const planesI = getAdjPlanes(ci.cylFaceIds);
        if (planesI.size < 2) continue;

        let partner = -1;
        let bestDist = Infinity;
        for (let j = i + 1; j < projCyls.length; j++) {
          if (usedCyl.has(j)) continue;
          const cj = projCyls[j];
          if (cj.flangeK !== ci.flangeK) continue;
          if (Math.abs(cj.radius - ci.radius) > 0.2) continue;
          const d = Math.hypot(cj.z - ci.z, cj.s - ci.s);
          if (d < 0.5 || d > 150) continue;
          const planesJ = getAdjPlanes(cj.cylFaceIds);
          let sharedWalls = 0;
          for (const pid of planesI) {
            if (planesJ.has(pid)) sharedWalls++;
          }
          if (sharedWalls >= 2 && d < bestDist) {
            bestDist = d;
            partner = j;
          }
        }

        if (partner >= 0) {
          const cj = projCyls[partner];
          usedCyl.add(i);
          usedCyl.add(partner);
          const d = Math.hypot(cj.z - ci.z, cj.s - ci.s);
          const angRaw = (Math.atan2(cj.s - ci.s, cj.z - ci.z) * 180) / Math.PI;
          const slotAngle = round1(((angRaw % 180) + 180) % 180);
          holes.push({
            id: `slot-${sIdx}-${holes.length}`,
            z: round2((ci.z + cj.z) / 2),
            s: round2((ci.s + cj.s) / 2),
            diameter: round2(ci.radius * 2),
            slotLength: round2(d + ci.radius * 2),
            slotAngle: Math.abs(slotAngle - 180) < 0.2 ? 0 : slotAngle,
            ...(ci.cskRadius
              ? { cskDiameter: round2(ci.cskRadius * 2), cskAngle: round1(ci.cskAngle ?? 90) }
              : {}),
          });
        }
      }

      // Remaining cylinders: classify outer corner fillets (tangent to outer corner edges) vs circular fixing holes
      for (let i = 0; i < projCyls.length; i++) {
        if (usedCyl.has(i)) continue;
        const c = projCyls[i];
        const adjPlanes = getAdjPlanes(c.cylFaceIds);
        const nearTop = Math.abs(c.s - c.radius) < 1.5;
        const nearBot = Math.abs(devH - c.s - c.radius) < 1.5;
        const nearLeft = Math.abs(c.z - c.radius) < 1.5;
        const nearRight = Math.abs(extrusionLength - c.z - c.radius) < 1.5;

        if (adjPlanes.size >= 2 && c.radius >= 1.0 && (nearTop || nearBot) && (nearLeft || nearRight)) {
          const rVal = round2(c.radius);
          if (nearTop && nearLeft) cornerFillets.topLeft = rVal;
          else if (nearTop && nearRight) cornerFillets.topRight = rVal;
          else if (nearBot && nearLeft) cornerFillets.bottomLeft = rVal;
          else if (nearBot && nearRight) cornerFillets.bottomRight = rVal;
          usedCyl.add(i);
          continue;
        }

        holes.push({
          id: `hole-${sIdx}-${c.idx}`,
          z: round2(c.z),
          s: round2(c.s),
          diameter: round2(c.radius * 2),
          ...(c.cskRadius
            ? { cskDiameter: round2(c.cskRadius * 2), cskAngle: round1(c.cskAngle ?? 90) }
            : {}),
        });
      }
      holes.sort((a, b) => (Math.abs(a.s - b.s) > 1 ? a.s - b.s : a.z - b.z));

      const holeCount = holes.length;
      const slotCount = holes.filter((h) => h.slotLength && h.slotLength > h.diameter + 0.1).length;
      const roundHoleCount = holeCount - slotCount;
      if (roundHoleCount > 0) {
        const hasCsk = holes.some((h) => !h.slotLength && h.cskDiameter);
        notes.push(
          `${roundHoleCount} ${hasCsk ? 'CSK ' : ''}fixing hole${roundHoleCount === 1 ? '' : 's'}`
        );
      }
      if (slotCount > 0) {
        notes.push(`${slotCount} slotted hole${slotCount === 1 ? '' : 's'}`);
      }
      const filletVals = Object.values(cornerFillets).filter((v): v is number => Boolean(v && v > 0));
      if (filletVals.length > 0) {
        notes.push(`${filletVals.length} filleted corner${filletVals.length === 1 ? '' : 's'} (R${filletVals[0]})`);
      }

      // 2. Detect rectangular end notches ONLY on square (non-mitred) ends so 45° mitres are NEVER double-counted as notches!
      const rawNotches: Array<{ side: 'left' | 'right'; depth: number; sStart: number; sEnd: number }> = [];
      for (let k = 0; k < refChain.faceIds.length; k++) {
        const fl = faces.get(refChain.faceIds[k])!;
        const fr = flangeFlatRanges[k];
        if (!fr) continue;
        if (leftEndCut === 'square' && (fl.eMin ?? 0) > 1.0) {
          rawNotches.push({ side: 'left', depth: round2(fl.eMin!), sStart: fr.sStart, sEnd: fr.sEnd });
        }
        if (rightEndCut === 'square' && extrusionLength - (fl.eMax ?? extrusionLength) > 1.0) {
          rawNotches.push({
            side: 'right',
            depth: round2(extrusionLength - fl.eMax!),
            sStart: fr.sStart,
            sEnd: fr.sEnd,
          });
        }
        if (k < refChain.bends.length && k < tempPressing.bends.length) {
          const bc = refChain.bends[k];
          const tb = tempPressing.bends[k];
          if (leftEndCut === 'square' && (bc.eMin ?? 0) > 1.0) {
            rawNotches.push({
              side: 'left',
              depth: round2(bc.eMin!),
              sStart: tb.flatZoneStart,
              sEnd: tb.flatZoneEnd,
            });
          }
          if (rightEndCut === 'square' && extrusionLength - (bc.eMax ?? extrusionLength) > 1.0) {
            rawNotches.push({
              side: 'right',
              depth: round2(extrusionLength - bc.eMax!),
              sStart: tb.flatZoneStart,
              sEnd: tb.flatZoneEnd,
            });
          }
        }
      }

      // Merge contiguous notch spans with matching (side, depth)
      const notches: FlatNotch[] = [];
      for (const side of ['left', 'right'] as const) {
        const group = rawNotches
          .filter((n) => n.side === side)
          .sort((a, b) => a.sStart - b.sStart);
        for (const n of group) {
          const prev = notches[notches.length - 1];
          if (
            prev &&
            prev.side === side &&
            Math.abs(prev.depth - n.depth) < 0.5 &&
            n.sStart <= prev.sEnd + 0.5
          ) {
            prev.sEnd = round2(Math.max(prev.sEnd, n.sEnd));
          } else {
            notches.push({
              id: `notch-${sIdx}-${notches.length}`,
              side,
              depth: n.depth,
              sStart: round2(n.sStart),
              sEnd: round2(n.sEnd),
            });
          }
        }
      }

      // 3. Detect shifted/stepped assembly mitres (e.g. SolidWorks corner plane offset +delta or -delta
      // from the pure flange corner). Keeps true blank length L and stores exact left/rightMitreOffset!
      let leftMitreOffset = 0;
      let rightMitreOffset = 0;
      if ((leftEndCut !== 'square' || rightEndCut !== 'square') && ptsAll.length >= 2) {
        const baseMitrePressing = computePressing(
          sections,
          {
            material: 'Aluminium 1060',
            densityKgPerM3: 2705,
            finish: 'PPC Ral 7016',
            thickness: detectedThickness,
            bendRadius: detectedBendRadius,
            autoBendRadius: Math.abs(detectedBendRadius - detectedThickness) < 0.15,
            extrusionLength,
            leftEndCut,
            rightEndCut,
            endCutAngle,
            ears: 'none',
            earConfig: { ...DEFAULT_EAR_CONFIG },
            kFactor: 0.38333,
          },
          [],
          []
        );

        const d0L = Math.hypot(ptsAll[1].x - ptsAll[0].x, ptsAll[1].y - ptsAll[0].y) || 1;
        const d0V: Vec2 = { x: (ptsAll[1].x - ptsAll[0].x) / d0L, y: (ptsAll[1].y - ptsAll[0].y) / d0L };
        const nRef0V = faces.get(refChain.faceIds[0])!.n2!;
        const refCh = baseMitrePressing.profileRefChain;
        const sCh = baseMitrePressing.profileChainS;

        const nearestSForXY = (cx: number, cy: number): number => {
          let bestD = Infinity;
          let bestS = 0;
          for (let k = 0; k < refCh.length - 1; k++) {
            const ax = refCh[k].x, ay = refCh[k].y;
            const bx = refCh[k + 1].x, by = refCh[k + 1].y;
            const abx = bx - ax, aby = by - ay;
            const l2 = abx * abx + aby * aby;
            const u = l2 > 1e-10 ? Math.max(0, Math.min(1, ((cx - ax) * abx + (cy - ay) * aby) / l2)) : 0;
            const d = Math.hypot(cx - (ax + abx * u), cy - (ay + aby * u));
            if (d < bestD) {
              bestD = d;
              bestS = sCh[k] + u * (sCh[k + 1] - sCh[k]);
            }
          }
          return bestS;
        };

        const measureMitreShift = (tiltedPlanes: FaceInfo[], side: 'left' | 'right'): number => {
          const deltas: number[] = [];
          for (const tp of tiltedPlanes) {
            for (const p of tp.pts) {
              const p2 = to2D(p);
              const dx = p2.x - ptsAll[0].x;
              const dy = p2.y - ptsAll[0].y;
              const cx = dx * nRef0V.x + dy * nRef0V.y;
              const cy = -(dx * d0V.x + dy * d0V.y);
              const cz = dot3(p, eAxis) - minE;
              const s = nearestSForXY(cx, cy);
              const modelZ =
                side === 'right'
                  ? sampleEdgeZAtS(baseMitrePressing.flatRightEdge, s)
                  : sampleEdgeZAtS(baseMitrePressing.flatLeftEdge, s);
              // Positive = mitre plane extends outside [0, L] (cropped tip); Negative = stepped inward
              const delta = side === 'right' ? cz - modelZ : modelZ - cz;
              deltas.push(delta);
            }
          }
          if (deltas.length === 0) return 0;
          deltas.sort((a, b) => a - b);
          return deltas[Math.floor(deltas.length / 2)];
        };

        if (rightEndCut !== 'square' && tiltedRightPlanes.length > 0) {
          const shiftR = measureMitreShift(tiltedRightPlanes, 'right');
          if (Math.abs(shiftR) > 0.35 && Math.abs(shiftR) < 25) {
            rightMitreOffset = round2(shiftR);
          }
        }

        if (leftEndCut !== 'square' && tiltedLeftPlanes.length > 0) {
          const shiftL = measureMitreShift(tiltedLeftPlanes, 'left');
          if (Math.abs(shiftL) > 0.35 && Math.abs(shiftL) < 25) {
            leftMitreOffset = round2(shiftL);
          }
        }
      }

      // Add concise badges for detected mitres or true square-end notches
      if (leftEndCut !== 'square') {
        const offTxt = leftMitreOffset !== 0 ? ` (${leftMitreOffset > 0 ? '+' : ''}${leftMitreOffset}mm)` : '';
        notes.push(`Left ${endCutAngle}° ${leftEndCut === 'mitre-int' ? 'int' : 'ext'} mitre${offTxt}`);
      }
      if (rightEndCut !== 'square') {
        const offTxt = rightMitreOffset !== 0 ? ` (${rightMitreOffset > 0 ? '+' : ''}${rightMitreOffset}mm)` : '';
        notes.push(`Right ${endCutAngle}° ${rightEndCut === 'mitre-int' ? 'int' : 'ext'} mitre${offTxt}`);
      }
      if (notches.length > 0) {
        notes.push(`${notches.length} end notch${notches.length === 1 ? '' : 'es'}`);
      }

      // 3D Round-Trip Geometric Verification:
      // Compare the raw imported STEP vertices & edges directly against our reconstructed
      // ComputedPressing (the exact geometry feeding the A3 drawing, DXF, 3D preview & exported STEP).
      let verification: StepImportVerification | undefined;
      if (ptsAll.length >= 2) {
        const verifiedPressing = computePressing(
          sections,
          {
            material: 'Aluminium 1060',
            densityKgPerM3: 2705,
            finish: 'PPC Ral 7016',
            thickness: detectedThickness,
            bendRadius: detectedBendRadius,
            autoBendRadius: Math.abs(detectedBendRadius - detectedThickness) < 0.15,
            extrusionLength,
            leftEndCut,
            rightEndCut,
            endCutAngle,
            leftMitreOffset,
            rightMitreOffset,
            ...(filletVals.length > 0 ? { cornerFillets } : {}),
            ears: 'none',
            earConfig: { ...DEFAULT_EAR_CONFIG },
            kFactor: 0.38333,
          },
          holes,
          notches
        );

        const d0Len = Math.hypot(ptsAll[1].x - ptsAll[0].x, ptsAll[1].y - ptsAll[0].y) || 1;
        const d0: Vec2 = {
          x: (ptsAll[1].x - ptsAll[0].x) / d0Len,
          y: (ptsAll[1].y - ptsAll[0].y) / d0Len,
        };
        const nRef0 = faces.get(refChain.faceIds[0])!.n2!;

        const toCanonical = (p: Vec3): Vec3 => {
          const p2 = to2D(p);
          const dx = p2.x - ptsAll[0].x;
          const dy = p2.y - ptsAll[0].y;
          return {
            x: dx * nRef0.x + dy * nRef0.y,
            y: -(dx * d0.x + dy * d0.y),
            z: dot3(p, eAxis) - minE,
          };
        };

        // Deduplicate imported STEP vertices in canonical pressing space
        const uniqVerts: Vec3[] = [];
        const seenV = new Set<string>();
        const uniqProf2D: Array<{ x: number; y: number }> = [];
        const seenProf = new Set<string>();
        for (const p of allPts) {
          const c = toCanonical(p);
          const k3 = `${Math.round(c.x * 100)}_${Math.round(c.y * 100)}_${Math.round(c.z * 100)}`;
          if (!seenV.has(k3)) {
            seenV.add(k3);
            uniqVerts.push(c);
          }
          const k2 = `${Math.round(c.x * 20)}_${Math.round(c.y * 20)}`;
          if (!seenProf.has(k2)) {
            seenProf.add(k2);
            uniqProf2D.push({ x: round2(c.x), y: round2(c.y) });
          }
        }

        const canonEdges: Array<[Vec3, Vec3]> = allEdges.map(([a, b]) => [
          toCanonical(a),
          toCanonical(b),
        ]);

        // Precompute reconstructed pressing stations (ref, opp, zL, zR)
        const refC = verifiedPressing.profileRefChain;
        const oppC = verifiedPressing.profileOppChain;
        const sC = verifiedPressing.profileChainS;
        const zLC = sC.map((s) => sampleEdgeZAtS(verifiedPressing.flatLeftEdge, s));
        const zRC = sC.map((s) => sampleEdgeZAtS(verifiedPressing.flatRightEdge, s));

        const distPtToSeg2D = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
          const abx = bx - ax;
          const aby = by - ay;
          const len2 = abx * abx + aby * aby;
          const u = len2 > 1e-10 ? Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / len2)) : 0;
          const qx = ax + abx * u;
          const qy = ay + aby * u;
          return { d: Math.hypot(px - qx, py - qy), u };
        };

        const distPtToSeg3D = (p: Vec3, a: Vec3, b: Vec3): number => {
          const abx = b.x - a.x;
          const aby = b.y - a.y;
          const abz = b.z - a.z;
          const len2 = abx * abx + aby * aby + abz * abz;
          const u =
            len2 > 1e-10
              ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / len2))
              : 0;
          return Math.hypot(p.x - (a.x + abx * u), p.y - (a.y + aby * u), p.z - (a.z + abz * u));
        };

        // 1. Imported STEP vertices -> Reconstructed pressing surface & 2D profile
        const vertDists: number[] = [];
        let importedToModelMaxMm = 0;
        let profileMaxMm = 0;

        for (const p of uniqVerts) {
          let best = Infinity;
          let best2D = Infinity;
          for (let k = 0; k < refC.length - 1; k++) {
            // Ref face strip
            const rHit = distPtToSeg2D(p.x, p.y, refC[k].x, refC[k].y, refC[k + 1].x, refC[k + 1].y);
            const zL = zLC[k] + rHit.u * (zLC[k + 1] - zLC[k]);
            const zR = zRC[k] + rHit.u * (zRC[k + 1] - zRC[k]);
            const dzRef = p.z < zL ? zL - p.z : p.z > zR ? p.z - zR : 0;
            const dRef = Math.hypot(rHit.d, dzRef);
            if (dRef < best) best = dRef;
            if (rHit.d < best2D) best2D = rHit.d;

            // Opp face strip
            const oHit = distPtToSeg2D(p.x, p.y, oppC[k].x, oppC[k].y, oppC[k + 1].x, oppC[k + 1].y);
            const zLo = zLC[k] + oHit.u * (zLC[k + 1] - zLC[k]);
            const zRo = zRC[k] + oHit.u * (zRC[k + 1] - zRC[k]);
            const dzOpp = p.z < zLo ? zLo - p.z : p.z > zRo ? p.z - zRo : 0;
            const dOpp = Math.hypot(oHit.d, dzOpp);
            if (dOpp < best) best = dOpp;
            if (oHit.d < best2D) best2D = oHit.d;

            // Sheet thickness interior/cut-edge bridge at parameter u (handles cut-edge & CSK bevel vertices)
            const pxRef = refC[k].x + rHit.u * (refC[k + 1].x - refC[k].x);
            const pyRef = refC[k].y + rHit.u * (refC[k + 1].y - refC[k].y);
            const pxOpp = oppC[k].x + rHit.u * (oppC[k + 1].x - oppC[k].x);
            const pyOpp = oppC[k].y + rHit.u * (oppC[k + 1].y - oppC[k].y);
            const tHit = distPtToSeg2D(p.x, p.y, pxRef, pyRef, pxOpp, pyOpp);
            const dInterior = Math.hypot(tHit.d, dzRef);
            if (dInterior < best) best = dInterior;
            if (tHit.d < best2D) best2D = tHit.d;
          }

          // Start & end thickness caps
          if (refC.length > 0) {
            const c0 = distPtToSeg2D(p.x, p.y, refC[0].x, refC[0].y, oppC[0].x, oppC[0].y);
            const dz0 = p.z < zLC[0] ? zLC[0] - p.z : p.z > zRC[0] ? p.z - zRC[0] : 0;
            const d0Cap = Math.hypot(c0.d, dz0);
            if (d0Cap < best) best = d0Cap;
            if (c0.d < best2D) best2D = c0.d;

            const last = refC.length - 1;
            const c1 = distPtToSeg2D(p.x, p.y, refC[last].x, refC[last].y, oppC[last].x, oppC[last].y);
            const dz1 = p.z < zLC[last] ? zLC[last] - p.z : p.z > zRC[last] ? p.z - zRC[last] : 0;
            const d1Cap = Math.hypot(c1.d, dz1);
            if (d1Cap < best) best = d1Cap;
            if (c1.d < best2D) best2D = c1.d;
          }

          vertDists.push(best);
          if (best > importedToModelMaxMm) importedToModelMaxMm = best;
          if (best2D > profileMaxMm) profileMaxMm = best2D;
        }

        // 2. Reconstructed flange & notch end-edge corners -> Imported STEP edges
        const modelCheckPts: Vec3[] = [];
        let sCur = 0;
        for (let si = 0; si < verifiedPressing.segments.length; si++) {
          const seg = verifiedPressing.segments[si];
          const sStart = sCur;
          const sEnd = sCur + seg.flatLength;
          sCur = sEnd;
          if (si < verifiedPressing.bends.length) {
            sCur += verifiedPressing.bends[si].bendAllowance;
          }
          const pts2: Array<{ x: number; y: number; s: number }> = [
            { x: seg.refStraightStart.x, y: seg.refStraightStart.y, s: sStart },
            { x: seg.refStraightEnd.x, y: seg.refStraightEnd.y, s: sEnd },
            { x: seg.oppStraightStart.x, y: seg.oppStraightStart.y, s: sStart },
            { x: seg.oppStraightEnd.x, y: seg.oppStraightEnd.y, s: sEnd },
          ];
          for (const q of pts2) {
            modelCheckPts.push({ x: q.x, y: q.y, z: sampleEdgeZAtS(verifiedPressing.flatLeftEdge, q.s) });
            modelCheckPts.push({ x: q.x, y: q.y, z: sampleEdgeZAtS(verifiedPressing.flatRightEdge, q.s) });
          }
        }

        let modelToImportedMaxMm = 0;
        for (const mp of modelCheckPts) {
          let best = Infinity;
          for (const [ea, eb] of canonEdges) {
            const d = distPtToSeg3D(mp, ea, eb);
            if (d < best) best = d;
          }
          if (best > modelToImportedMaxMm) modelToImportedMaxMm = best;
        }

        vertDists.sort((a, b) => a - b);
        const p95Idx = Math.min(vertDists.length - 1, Math.floor(vertDists.length * 0.95));
        const p95DeviationMm = vertDists.length > 0 ? vertDists[p95Idx] : 0;
        const maxDeviationMm = Math.max(importedToModelMaxMm, modelToImportedMaxMm);
        const unmappedHoles = Math.max(0, holeCount - holes.length);

        const hasMitre = leftEndCut !== 'square' || rightEndCut !== 'square';
        const maxFilletR = filletVals.length > 0 ? Math.max(...filletVals) : 0;
        const baseThresholdMm = hasMitre
          ? Math.max(2.5, detectedThickness * Math.tan((endCutAngle * Math.PI) / 180) + 0.5)
          : 1.5;
        const failThresholdMm = Math.max(baseThresholdMm, maxFilletR + 0.5);

        // Explicit 3D handedness proof: verify toCanonical is a proper rigid rotation (det = +1, NOT a mirror!)
        const xCanon3 = {
          x: nRef0.x * uAxis.x + nRef0.y * vAxis.x,
          y: nRef0.x * uAxis.y + nRef0.y * vAxis.y,
          z: nRef0.x * uAxis.z + nRef0.y * vAxis.z,
        };
        const yCanon3 = {
          x: -(d0.x * uAxis.x + d0.y * vAxis.x),
          y: -(d0.x * uAxis.y + d0.y * vAxis.y),
          z: -(d0.x * uAxis.z + d0.y * vAxis.z),
        };
        const handednessDet = dot3(cross3(xCanon3, yCanon3), eAxis);

        let status: 'pass' | 'warn' | 'fail' = 'pass';
        let summary = `3D match ±${maxDeviationMm.toFixed(2)} mm (${uniqVerts.length} STEP pts)`;
        if (handednessDet < 0.5) {
          status = 'fail';
          summary = `Mirrored 3D frame (det=${handednessDet.toFixed(2)}) — handedness error`;
        } else if (maxDeviationMm > failThresholdMm || profileMaxMm > 0.5) {
          status = 'fail';
          summary = `Geometry mismatch ±${maxDeviationMm.toFixed(1)} mm — inspect profile/ends`;
        } else if (maxDeviationMm > 0.25 || unmappedHoles > 0) {
          status = 'warn';
          summary =
            unmappedHoles > 0
              ? `Profile ±${profileMaxMm.toFixed(2)} mm (${unmappedHoles} hole${unmappedHoles === 1 ? '' : 's'} not mapped)`
              : `Profile ±${profileMaxMm.toFixed(2)} mm · End bevel ±${maxDeviationMm.toFixed(2)} mm`;
        }

        verification = {
          status,
          profileMaxMm: round2(profileMaxMm),
          importedToModelMaxMm: round2(importedToModelMaxMm),
          modelToImportedMaxMm: round2(modelToImportedMaxMm),
          maxDeviationMm: round2(maxDeviationMm),
          p95DeviationMm: round2(p95DeviationMm),
          checkedVertices: uniqVerts.length,
          summary,
          importedProfilePts: uniqProf2D,
        };
      }

      results.push({
        id: `solid-${solid.id}`,
        rawName: solid.name,
        title: hints.title,
        dwgNo: hints.dwgNo,
        faceCount: faceIds.length,
        sortedExtents,
        sections,
        detectedThickness,
        detectedBendRadius,
        extrusionLength,
        leftEndCut,
        rightEndCut,
        endCutAngle,
        leftMitreOffset,
        rightMitreOffset,
        ...(filletVals.length > 0 ? { cornerFillets } : {}),
        holeCount,
        holes,
        notches,
        notes,
        verification,
      });
    } catch (err) {
      const shellBodyErr = entities.get(solid.shellId) ?? '';
      const faceCountErr = getRefs(shellBodyErr).length;
      results.push({
        id: `solid-${solid.id}`,
        rawName: solid.name,
        title: hints.title,
        dwgNo: hints.dwgNo,
        faceCount: faceCountErr,
        sortedExtents: [0, 0, 0],
        sections: [],
        detectedThickness: 3,
        detectedBendRadius: 3,
        extrusionLength: 500,
        leftEndCut: 'square',
        rightEndCut: 'square',
        endCutAngle: 45,
        leftMitreOffset: 0,
        rightMitreOffset: 0,
        holeCount: 0,
        holes: [],
        notches: [],
        notes,
        error: err instanceof Error ? err.message : 'Failed to extract pressing profile.',
      });
    }
  }

  return results;
}

/**
 * Converts an extracted STEP part + batch defaults into a full PressingProject
 * ready to encode into a `#p=...` link for the main FEng Folds editor.
 */
export function buildProjectFromExtractedPart(
  part: ExtractedStepPart,
  defaults: StepImportDefaults
): PressingProject {
  const thickness = defaults.thicknessOverride ?? part.detectedThickness;
  const autoBendRadius = Math.abs(part.detectedBendRadius - thickness) < 0.15;
  const dateStr = todayFormatted();

  const titleBlock: TitleBlockInfo = {
    title: part.title,
    dwgNo: part.dwgNo,
    rev: '1',
    drawnBy: defaults.drawnBy,
    checkedBy: defaults.checkedBy,
    approvedBy: defaults.approvedBy,
    date: dateStr,
    revisions: [
      {
        zone: '',
        rev: '1',
        description: 'FIRST RELEASE',
        date: dateStr,
        approved: defaults.approvedBy,
      },
    ],
  };

  return {
    sections: part.sections.map((s) => ({ ...s })),
    holes: part.holes.map((h) => ({ ...h })),
    notches: part.notches.map((n) => ({ ...n })),
    part: {
      material: defaults.material,
      densityKgPerM3: defaults.densityKgPerM3,
      finish: defaults.finish,
      thickness,
      bendRadius: autoBendRadius ? thickness : part.detectedBendRadius,
      autoBendRadius,
      extrusionLength: part.extrusionLength,
      leftEndCut: part.leftEndCut,
      rightEndCut: part.rightEndCut,
      endCutAngle: part.endCutAngle,
      ...(part.leftMitreOffset ? { leftMitreOffset: part.leftMitreOffset } : {}),
      ...(part.rightMitreOffset ? { rightMitreOffset: part.rightMitreOffset } : {}),
      ...(part.cornerFillets ? { cornerFillets: { ...part.cornerFillets } } : {}),
      ears: defaults.ears,
      earConfig: { ...DEFAULT_EAR_CONFIG },
      kFactor: defaults.kFactor,
    },
    titleBlock,
    drawing: {
      scaleMode: 'auto',
      breakLongView: true,
      showProfileDimensions: false,
      bendDimMode: 'nearest',
      showBendNotes: true,
      showWeight: false,
    },
    layout: { ...DEFAULT_LAYOUT, bendDimOffsets: {} },
  };
}
