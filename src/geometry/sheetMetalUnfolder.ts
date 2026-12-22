import type { OpenCascadeInstance, TopoDS_Edge, TopoDS_Face, TopoDS_Shape } from 'replicad-opencascadejs';
import {
  Countersink,
  FlatCurve2D,
  Point2D,
  SheetMetalBend,
  SheetMetalFlangeInfo,
  SheetMetalMesh,
  SheetMetalPart,
} from '../types';
import { getOCCT } from './occtLoader';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

const dot3 = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const sub3 = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add3 = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const scale3 = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
const cross3 = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const len3 = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
const norm3 = (a: Vec3): Vec3 => {
  const l = len3(a) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};
const dist3 = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const round2 = (n: number): number => Math.round(n * 100) / 100;
const round1 = (n: number): number => Math.round(n * 10) / 10;

interface FaceRecord {
  id: number;
  face: TopoDS_Face;
  type: 'plane' | 'cylinder' | 'cone' | 'bspline' | 'other';
  area: number;
  centroid: Vec3;
  // Plane fields
  origin?: Vec3;
  normal?: Vec3; // outward unit normal
  // Cylinder fields
  axisOrigin?: Vec3;
  axisDir?: Vec3;
  radius?: number;
  /** +1 if outward normal points radially outward (convex/outer bend), -1 if inward (concave/inner bend or hole) */
  radialSign?: 1 | -1;
  /** Sampled vertices/points on this face (for overlap & span checks) */
  samplePts: Vec3[];
  edgeIds: number[];
}

interface EdgeRecord {
  id: number;
  edge: TopoDS_Edge;
  faceIds: number[];
  midpoint: Vec3;
  length: number;
}

interface Frame2D {
  origin3D: Vec3;
  u3D: Vec3;
  v3D: Vec3;
  origin2D: Point2D;
  u2D: Point2D;
  v2D: Point2D;
}

function mapPoint3DTo2D(frame: Frame2D, p: Vec3): Point2D {
  const d = sub3(p, frame.origin3D);
  const pu = dot3(d, frame.u3D);
  const pv = dot3(d, frame.v3D);
  return {
    x: frame.origin2D.x + pu * frame.u2D.x + pv * frame.v2D.x,
    y: frame.origin2D.y + pu * frame.u2D.y + pv * frame.v2D.y,
  };
}

function mapDir3DTo2D(frame: Frame2D, dir: Vec3): Point2D {
  const pu = dot3(dir, frame.u3D);
  const pv = dot3(dir, frame.v3D);
  const x = pu * frame.u2D.x + pv * frame.v2D.x;
  const y = pu * frame.u2D.y + pv * frame.v2D.y;
  const l = Math.hypot(x, y) || 1;
  return { x: x / l, y: y / l };
}

function outwardNormalAt(f: FaceRecord, p: Vec3): Vec3 {
  if (f.type === 'plane' && f.normal) return f.normal;
  if (f.type === 'cylinder' && f.axisOrigin && f.axisDir && f.radialSign) {
    const d = sub3(p, f.axisOrigin);
    const along = dot3(d, f.axisDir);
    const rad = sub3(d, scale3(f.axisDir, along));
    const rNorm = norm3(rad);
    return f.radialSign === 1 ? rNorm : scale3(rNorm, -1);
  }
  return { x: 0, y: 0, z: 1 };
}

interface StepSolidMeta {
  name: string;
  faceCount: number;
}

/**
 * Extracts each MANIFOLD_SOLID_BREP's name and exact face count from the raw STEP text
 * so OCCT solids (which TopExp_Explorer may traverse in a different order than entity IDs)
 * are always matched to their true STEP solid name.
 */
export function parseSolidMetaFromStep(stepText: string): StepSolidMeta[] {
  const dataIdx = stepText.indexOf('DATA;');
  if (dataIdx < 0) return [];
  const dataBody = stepText.slice(dataIdx + 5).split('ENDSEC;')[0] ?? '';
  const entities = new Map<number, string>();
  const reEnt = /#(\d+)\s*=\s*([^;]+);/g;
  let m: RegExpExecArray | null;
  while ((m = reEnt.exec(dataBody)) !== null) {
    entities.set(Number(m[1]), m[2].replace(/\s+/g, ' ').trim());
  }
  const getRefs = (s: string): number[] => {
    const out: number[] = [];
    const r = /#(\d+)/g;
    let rm: RegExpExecArray | null;
    while ((rm = r.exec(s)) !== null) out.push(Number(rm[1]));
    return out;
  };

  const metas = new Map<number, StepSolidMeta>();
  const representationOrder: number[] = [];
  for (const [id, body] of entities) {
    if (/^ADVANCED_BREP_SHAPE_REPRESENTATION\s*\(/.test(body)) {
      representationOrder.push(...getRefs(body));
    }
    if (/^MANIFOLD_SOLID_BREP\s*\(/.test(body)) {
      const nm = body.match(/'([^']*)'/);
      const refs = getRefs(body);
      const shellBody = refs.length > 0 ? (entities.get(refs[0]) ?? '') : '';
      const faceCount = getRefs(shellBody).length;
      metas.set(id, {
        name: nm ? nm[1] : `Solid_${metas.size + 1}`,
        faceCount,
      });
    }
  }
  // OCCT traverses representation items in reference order. Entity numbers
  // can be shuffled, and different parts often have identical face counts.
  const ordered: StepSolidMeta[] = [];
  for (const id of representationOrder) {
    const meta = metas.get(id);
    if (meta) {
      ordered.push(meta);
      metas.delete(id);
    }
  }
  return ordered.concat([...metas.values()]);
}

function cleanTitle(rawName: string, fallback: string): { title: string; dwgNo: string } {
  const cleaned = rawName.trim().replace(/^'+|'+$/g, '');
  if (!cleaned || cleaned.toUpperCase() === 'NONE') {
    return { title: fallback, dwgNo: fallback };
  }
  const sheetSplit = cleaned.split(/[-_ ]Sheet[-_ ]/i);
  if (sheetSplit.length >= 2) {
    const code = sheetSplit[0].trim();
    return { title: code, dwgNo: code };
  }
  return { title: cleaned, dwgNo: cleaned };
}

/**
 * Checks whether two opposing parallel planar faces actually overlap when
 * projected onto face A's 2D plane (prevents pairing opposite walls of a U-channel).
 */
function planesOverlapIn2D(a: FaceRecord, b: FaceRecord): boolean {
  if (!a.origin || !a.normal || a.samplePts.length === 0 || b.samplePts.length === 0) return false;
  const n = a.normal;
  const helper: Vec3 = Math.abs(n.x) < 0.8 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  const u = norm3(cross3(n, helper));
  const v = cross3(n, u);

  const bbox = (pts: Vec3[]) => {
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const p of pts) {
      const d = sub3(p, a.origin!);
      const pu = dot3(d, u);
      const pv = dot3(d, v);
      if (pu < minU) minU = pu;
      if (pu > maxU) maxU = pu;
      if (pv < minV) minV = pv;
      if (pv > maxV) maxV = pv;
    }
    return { minU, maxU, minV, maxV };
  };

  const ba = bbox(a.samplePts);
  const bb = bbox(b.samplePts);
  const overlapU = Math.min(ba.maxU, bb.maxU) - Math.max(ba.minU, bb.minU);
  const overlapV = Math.min(ba.maxV, bb.maxV) - Math.max(ba.minV, bb.minV);
  return overlapU > 0.5 && overlapV > 0.5;
}

/**
 * Extracts triangles and crisp feature edges from a tessellated TopoDS_Shape.
 */
function extractMeshFromSolid(
  oc: OpenCascadeInstance,
  solid: TopoDS_Shape,
  faces: FaceRecord[],
  edges: EdgeRecord[]
): SheetMetalMesh {
  const mesher = new oc.BRepMesh_IncrementalMesh(solid, 0.25, false, 0.35, true);
  mesher.Perform(new oc.Message_ProgressRange());
  mesher.delete();

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const faceIds: number[] = [];

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (const frec of faces) {
    const loc = new oc.TopLoc_Location();
    const tri = oc.BRep_Tool.Triangulation(frec.face, loc, 0);
    if (!tri || tri.NbNodes() === 0) {
      loc.delete();
      continue;
    }
    const trsf = loc.Transformation();
    const nbNodes = tri.NbNodes();
    const nbTris = tri.NbTriangles();
    const reversed = frec.face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;

    const baseVertex = positions.length / 3;
    const nodePts: Vec3[] = new Array(nbNodes);

    for (let i = 1; i <= nbNodes; i++) {
      const p = tri.Node(i).Transformed(trsf);
      const x = p.X();
      const y = p.Y();
      const z = p.Z();
      p.delete();
      nodePts[i - 1] = { x, y, z };
      positions.push(x, y, z);
      normals.push(0, 0, 0); // filled below
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }

    for (let t = 1; t <= nbTris; t++) {
      const triangle = tri.Triangle(t);
      const n1 = triangle.Value(1) - 1;
      const n2 = triangle.Value(2) - 1;
      const n3 = triangle.Value(3) - 1;
      triangle.delete();

      const i0 = baseVertex + n1;
      const i1 = baseVertex + (reversed ? n3 : n2);
      const i2 = baseVertex + (reversed ? n2 : n3);
      indices.push(i0, i1, i2);
      faceIds.push(frec.id);

      const p0 = nodePts[n1];
      const p1 = nodePts[reversed ? n3 : n2];
      const p2 = nodePts[reversed ? n2 : n3];
      const fn = cross3(sub3(p1, p0), sub3(p2, p0));
      for (const idx of [i0, i1, i2]) {
        normals[idx * 3] += fn.x;
        normals[idx * 3 + 1] += fn.y;
        normals[idx * 3 + 2] += fn.z;
      }
    }

    trsf.delete();
    loc.delete();
  }

  // Normalize vertex normals
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= l;
    normals[i + 1] /= l;
    normals[i + 2] /= l;
  }

  // Extract crisp feature edges (skip smooth tangent bend seams if desired, or keep all B-Rep edges)
  const edgePositions: number[] = [];
  for (const erec of edges) {
    if (oc.BRep_Tool.Degenerated(erec.edge)) continue;
    const curve = new oc.BRepAdaptor_Curve(erec.edge);
    const u0 = curve.FirstParameter();
    const u1 = curve.LastParameter();
    const cType = curve.GetType();
    const steps =
      cType === oc.GeomAbs_CurveType.GeomAbs_Line
        ? 1
        : cType === oc.GeomAbs_CurveType.GeomAbs_Circle
          ? Math.max(12, Math.min(48, Math.ceil((Math.abs(u1 - u0) * 24) / Math.PI)))
          : 20;

    let prev: Vec3 | null = null;
    for (let s = 0; s <= steps; s++) {
      const u = u0 + ((u1 - u0) * s) / steps;
      const pt = curve.Value(u);
      const cur: Vec3 = { x: pt.X(), y: pt.Y(), z: pt.Z() };
      pt.delete();
      if (prev) {
        edgePositions.push(prev.x, prev.y, prev.z, cur.x, cur.y, cur.z);
      }
      prev = cur;
    }
    curve.delete();
  }

  return {
    positions,
    normals,
    indices,
    edgePositions,
    faceIds,
    bounds: {
      min: [
        isFinite(minX) ? minX : 0,
        isFinite(minY) ? minY : 0,
        isFinite(minZ) ? minZ : 0,
      ],
      max: [
        isFinite(maxX) ? maxX : 0,
        isFinite(maxY) ? maxY : 0,
        isFinite(maxZ) ? maxZ : 0,
      ],
    },
  };
}

export interface UnfoldOptions {
  onProgress?: (done: number, total: number) => void;
  kFactor?: number;
  rootFlangeId?: number;
  fileName?: string;
}

/**
 * Unfolds every MANIFOLD_SOLID_BREP in a STEP file using OpenCASCADE WASM.
 * Handles arbitrary 3D multi-axis bend trees, split bends across cutouts,
 * curved flanges, holes, slots, polygons, and B-spline trim curves.
 */
export async function unfoldStepSheetMetal(
  stepText: string,
  options: UnfoldOptions = {}
): Promise<SheetMetalPart[]> {
  const oc = await getOCCT();
  const kFactor = options.kFactor ?? 0.38333;
  const fallbackBase = (options.fileName ?? 'Sheet Metal Part').replace(/\.(step|stp)$/i, '');
  const solidMetas = parseSolidMetaFromStep(stepText);
  const usedMetaIndices = new Set<number>();

  const vfsPath = `/part_${Date.now()}_${Math.floor(Math.random() * 1e6)}.step`;
  const encoder = new TextEncoder();
  oc.FS.writeFile(vfsPath, encoder.encode(stepText));

  const reader = new oc.STEPControl_Reader();
  const results: SheetMetalPart[] = [];

  try {
    const status = reader.ReadFile(vfsPath);
    if (status !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) {
      throw new Error('OpenCASCADE failed to read STEP file.');
    }
    const progress = new oc.Message_ProgressRange();
    reader.TransferRoots(progress);
    progress.delete();

    const rootShape = reader.OneShape();
    const solidExp = new oc.TopExp_Explorer(
      rootShape,
      oc.TopAbs_ShapeEnum.TopAbs_SOLID,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE
    );

    let solidIdx = 0;
    while (solidExp.More()) {
      const solidShape = solidExp.Current();
      // Count faces on this OCCT solid first so we match its exact MANIFOLD_SOLID_BREP name
      let solidFaceCount = 0;
      const fcExp = new oc.TopExp_Explorer(
        solidShape,
        oc.TopAbs_ShapeEnum.TopAbs_FACE,
        oc.TopAbs_ShapeEnum.TopAbs_SHAPE
      );
      while (fcExp.More()) {
        solidFaceCount++;
        fcExp.Next();
      }
      fcExp.delete();

      let matchedMetaIdx = -1;
      for (let mi = 0; mi < solidMetas.length; mi++) {
        if (!usedMetaIndices.has(mi) && solidMetas[mi].faceCount === solidFaceCount) {
          matchedMetaIdx = mi;
          break;
        }
      }
      if (matchedMetaIdx < 0) {
        // Fallback: first unused meta
        for (let mi = 0; mi < solidMetas.length; mi++) {
          if (!usedMetaIndices.has(mi)) {
            matchedMetaIdx = mi;
            break;
          }
        }
      }
      if (matchedMetaIdx >= 0) usedMetaIndices.add(matchedMetaIdx);

      const rawName =
        (matchedMetaIdx >= 0 ? solidMetas[matchedMetaIdx].name : undefined) ??
        `${fallbackBase}${solidIdx > 0 ? `_${solidIdx + 1}` : ''}`;
      const part = unfoldSingleSolid(
        oc,
        solidShape,
        solidIdx,
        rawName,
        fallbackBase,
        kFactor,
        options.rootFlangeId
      );
      results.push(part);
      solidIdx++;
      if (solidIdx % 10 === 0 || solidIdx === solidMetas.length) {
        options.onProgress?.(solidIdx, solidMetas.length);
      }
      solidExp.Next();
    }
    solidExp.delete();
    rootShape.delete();
  } finally {
    reader.delete();
    try {
      oc.FS.unlink(vfsPath);
    } catch {
      // ignore cleanup error
    }
  }

  return results;
}

function unfoldSingleSolid(
  oc: OpenCascadeInstance,
  solid: TopoDS_Shape,
  solidIdx: number,
  rawName: string,
  fallbackBase: string,
  kFactor: number,
  requestedRootFlangeId?: number
): SheetMetalPart {
  const warnings: string[] = [];
  const { title, dwgNo } = cleanTitle(rawName, `${fallbackBase}${solidIdx > 0 ? `_${solidIdx + 1}` : ''}`);

  // 1. Exact volume & total surface area
  const vProps = new oc.GProp_GProps();
  oc.BRepGProp.VolumeProperties(solid, vProps, true, false, false);
  const volumeMm3 = Math.abs(vProps.Mass());
  vProps.delete();

  const sProps = new oc.GProp_GProps();
  oc.BRepGProp.SurfaceProperties(solid, sProps, false, false);
  const surfaceAreaMm2 = Math.abs(sProps.Mass());
  sProps.delete();

  // 2. Collect all unique faces and edges with topology adjacency
  const faces: FaceRecord[] = [];
  const edges: EdgeRecord[] = [];

  // Map spatial bucket -> candidate edge indices for fast IsSame deduplication
  const edgeBuckets = new Map<string, number[]>();
  const getOrAddEdge = (edge: TopoDS_Edge, faceId: number): number => {
    const curve = new oc.BRepAdaptor_Curve(edge);
    const u0 = curve.FirstParameter();
    const u1 = curve.LastParameter();
    const pMid = curve.Value((u0 + u1) * 0.5);
    const mid: Vec3 = { x: pMid.X(), y: pMid.Y(), z: pMid.Z() };
    pMid.delete();

    const p0 = curve.Value(u0);
    const p1 = curve.Value(u1);
    const chord = dist3({ x: p0.X(), y: p0.Y(), z: p0.Z() }, { x: p1.X(), y: p1.Y(), z: p1.Z() });
    p0.delete();
    p1.delete();
    curve.delete();

    const key = `${Math.round(mid.x * 2)}_${Math.round(mid.y * 2)}_${Math.round(mid.z * 2)}`;
    const bucket = edgeBuckets.get(key);
    if (bucket) {
      for (const eid of bucket) {
        if (edges[eid].edge.IsSame(edge)) {
          if (!edges[eid].faceIds.includes(faceId)) {
            edges[eid].faceIds.push(faceId);
          }
          return eid;
        }
      }
    }

    const eid = edges.length;
    edges.push({
      id: eid,
      edge,
      faceIds: [faceId],
      midpoint: mid,
      length: chord,
    });
    if (bucket) bucket.push(eid);
    else edgeBuckets.set(key, [eid]);
    return eid;
  };

  const faceExp = new oc.TopExp_Explorer(
    solid,
    oc.TopAbs_ShapeEnum.TopAbs_FACE,
    oc.TopAbs_ShapeEnum.TopAbs_SHAPE
  );

  while (faceExp.More()) {
    const fShape = faceExp.Current();
    const face = oc.TopoDS.Face(fShape);
    const fid = faces.length;

    const fProps = new oc.GProp_GProps();
    oc.BRepGProp.SurfaceProperties(face, fProps, false, false);
    const area = Math.abs(fProps.Mass());
    const com = fProps.CentreOfMass();
    const centroid: Vec3 = { x: com.X(), y: com.Y(), z: com.Z() };
    com.delete();
    fProps.delete();

    const surf = new oc.BRepAdaptor_Surface(face, true);
    const stype = surf.GetType();
    const reversed = face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;

    let type: FaceRecord['type'] = 'other';
    let origin: Vec3 | undefined;
    let normal: Vec3 | undefined;
    let axisOrigin: Vec3 | undefined;
    let axisDir: Vec3 | undefined;
    let radius: number | undefined;
    let radialSign: 1 | -1 | undefined;

    if (stype === oc.GeomAbs_SurfaceType.GeomAbs_Plane) {
      type = 'plane';
      const pln = surf.Plane();
      const loc = pln.Location();
      const dir = pln.Axis().Direction();
      origin = { x: loc.X(), y: loc.Y(), z: loc.Z() };
      const rawN: Vec3 = norm3({ x: dir.X(), y: dir.Y(), z: dir.Z() });
      normal = reversed ? scale3(rawN, -1) : rawN;
      loc.delete();
      dir.delete();
      pln.delete();
    } else if (stype === oc.GeomAbs_SurfaceType.GeomAbs_Cylinder) {
      type = 'cylinder';
      const cyl = surf.Cylinder();
      const loc = cyl.Location();
      const dir = cyl.Axis().Direction();
      axisOrigin = { x: loc.X(), y: loc.Y(), z: loc.Z() };
      axisDir = norm3({ x: dir.X(), y: dir.Y(), z: dir.Z() });
      radius = cyl.Radius();
      // In OCCT, cylinder surface normal points radially outward; REVERSED means concave (inward)
      radialSign = reversed ? -1 : 1;
      loc.delete();
      dir.delete();
      cyl.delete();
    } else if (stype === oc.GeomAbs_SurfaceType.GeomAbs_Cone) {
      type = 'cone';
    } else if (stype === oc.GeomAbs_SurfaceType.GeomAbs_BSplineSurface) {
      type = 'bspline';
    }
    surf.delete();

    // Sample vertices & edge midpoints on this face
    const samplePts: Vec3[] = [centroid];
    const edgeIds: number[] = [];
    const eExp = new oc.TopExp_Explorer(
      face,
      oc.TopAbs_ShapeEnum.TopAbs_EDGE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE
    );
    while (eExp.More()) {
      const eShape = eExp.Current();
      const edge = oc.TopoDS.Edge(eShape);
      if (!oc.BRep_Tool.Degenerated(edge)) {
        const eid = getOrAddEdge(edge, fid);
        if (!edgeIds.includes(eid)) edgeIds.push(eid);
        samplePts.push(edges[eid].midpoint);
        // Opposing semicircle midpoints alone are collinear on washers.
        if (type === 'plane') {
          const curve = new oc.BRepAdaptor_Curve(edge);
          if (curve.GetType() === oc.GeomAbs_CurveType.GeomAbs_Circle) {
            for (const fraction of [0, 0.25, 0.75]) {
              const point = curve.Value(curve.FirstParameter() + fraction * (curve.LastParameter() - curve.FirstParameter()));
              samplePts.push({ x: point.X(), y: point.Y(), z: point.Z() });
              point.delete();
            }
          }
          curve.delete();
        }
      }
      eExp.Next();
    }
    eExp.delete();

    faces.push({
      id: fid,
      face,
      type,
      area,
      centroid,
      origin,
      normal,
      axisOrigin,
      axisDir,
      radius,
      radialSign,
      samplePts,
      edgeIds,
    });

    faceExp.Next();
  }
  faceExp.delete();

  // Extract 3D mesh before cleanup
  const mesh = extractMeshFromSolid(oc, solid, faces, edges);
  mesh.surfaceFaces = faces.map(f => ({
    area: f.area,
    centre: [f.centroid.x, f.centroid.y, f.centroid.z],
    concaveAxis: f.radialSign === -1 && f.axisDir
      ? [f.axisDir.x, f.axisDir.y, f.axisDir.z] : undefined,
  }));
  mesh.planarNormals = faces.map(f => f.type === 'plane' && f.normal
    ? [f.normal.x, f.normal.y, f.normal.z] : null);

  // 3. Detect sheet thickness by area-weighted voting of opposing overlapping planar faces
  const planeFaces = faces.filter((f) => f.type === 'plane' && f.normal && f.origin);
  const thicknessVotes = new Map<number, number>(); // rounded 0.05mm -> total min-area weight
  const opposingPairs: Array<{ a: number; b: number; dist: number }> = [];

  for (let i = 0; i < planeFaces.length; i++) {
    const fA = planeFaces[i];
    for (let j = i + 1; j < planeFaces.length; j++) {
      const fB = planeFaces[j];
      if (dot3(fA.normal!, fB.normal!) > -0.998) continue;
      const d = -dot3(sub3(fB.origin!, fA.origin!), fA.normal!);
      if (d < 0.2 || d > 30) continue;
      if (!planesOverlapIn2D(fA, fB)) continue;
      opposingPairs.push({ a: fA.id, b: fB.id, dist: d });
      const bucket = Math.round(d * 20) / 20;
      thicknessVotes.set(bucket, (thicknessVotes.get(bucket) ?? 0) + Math.min(fA.area, fB.area));
    }
  }

  let thickness = 3.0;
  let bestVote = -1;
  for (const [val, weight] of thicknessVotes) {
    if (weight > bestVote) {
      bestVote = weight;
      thickness = val;
    }
  }

  // Refine thickness as area-weighted average of pairs within ±0.15 mm of winning bucket
  let sumTW = 0;
  let sumW = 0;
  const flangeFaceIds = new Set<number>();
  for (const pair of opposingPairs) {
    if (Math.abs(pair.dist - thickness) <= 0.15) {
      const w = Math.min(faces[pair.a].area, faces[pair.b].area);
      sumTW += pair.dist * w;
      sumW += w;
      flangeFaceIds.add(pair.a);
      flangeFaceIds.add(pair.b);
    }
  }
  if (sumW > 0) {
    thickness = round2(sumTW / sumW);
  } else {
    warnings.push('Could not auto-detect uniform sheet thickness; defaulted to 3.0 mm.');
  }

  // 4. Identify bend cylindrical faces:
  //    A cylinder is a bend skin face if it has a concentric opposite-sign cylinder with |R1 - R2| ≈ thickness
  //    AND is tangent-adjacent to at least one flange plane.
  const cylFaces = faces.filter((f) => f.type === 'cylinder' && f.axisOrigin && f.axisDir && f.radius);
  const bendFaceIds = new Set<number>();

  // Build face adjacency via shared edges
  const faceAdj = new Map<number, Array<{ neighborId: number; edgeId: number }>>();
  for (const e of edges) {
    if (e.faceIds.length === 2) {
      const [f0, f1] = e.faceIds;
      if (!faceAdj.has(f0)) faceAdj.set(f0, []);
      if (!faceAdj.has(f1)) faceAdj.set(f1, []);
      faceAdj.get(f0)!.push({ neighborId: f1, edgeId: e.id });
      faceAdj.get(f1)!.push({ neighborId: f0, edgeId: e.id });
    }
  }

  const areCoaxial = (c1: FaceRecord, c2: FaceRecord): boolean => {
    if (Math.abs(dot3(c1.axisDir!, c2.axisDir!)) < 0.995) return false;
    const diff = sub3(c2.axisOrigin!, c1.axisOrigin!);
    const along = dot3(diff, c1.axisDir!);
    const perp = sub3(diff, scale3(c1.axisDir!, along));
    return len3(perp) < 0.25;
  };

  for (const c of cylFaces) {
    const hasConcentricPair = cylFaces.some(
      (other) =>
        other.id !== c.id &&
        other.radialSign !== c.radialSign &&
        Math.abs(Math.abs(other.radius! - c.radius!) - thickness) <= 0.2 &&
        areCoaxial(c, other)
    );
    if (!hasConcentricPair) continue;

    // Must be tangent-adjacent to at least one flange plane
    const tangentToFlange = (faceAdj.get(c.id) ?? []).some(({ neighborId, edgeId }) => {
      if (!flangeFaceIds.has(neighborId)) return false;
      const mid = edges[edgeId].midpoint;
      const n1 = outwardNormalAt(c, mid);
      const n2 = outwardNormalAt(faces[neighborId], mid);
      return dot3(n1, n2) > 0.9;
    });
    if (tangentToFlange) {
      bendFaceIds.add(c.id);
    }
  }

  const skinFaceIds = new Set<number>([...flangeFaceIds, ...bendFaceIds]);

  // 5. Partition skin faces into connected skins (Side A & Side B) using tangent continuity across shared edges
  const visitedSkin = new Set<number>();
  const skinComponents: number[][] = [];

  for (const fid of skinFaceIds) {
    if (visitedSkin.has(fid)) continue;
    const comp: number[] = [];
    const queue = [fid];
    visitedSkin.add(fid);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      comp.push(cur);
      for (const { neighborId, edgeId } of faceAdj.get(cur) ?? []) {
        if (!skinFaceIds.has(neighborId) || visitedSkin.has(neighborId)) continue;
        const mid = edges[edgeId].midpoint;
        const n1 = outwardNormalAt(faces[cur], mid);
        const n2 = outwardNormalAt(faces[neighborId], mid);
        if (dot3(n1, n2) > 0.9) {
          visitedSkin.add(neighborId);
          queue.push(neighborId);
        }
      }
    }
    skinComponents.push(comp);
  }

  // Sort skin components by total flange count, then total area (largest connected skin = Side A)
  skinComponents.sort((a, b) => {
    const fa = a.filter((id) => flangeFaceIds.has(id)).length;
    const fb = b.filter((id) => flangeFaceIds.has(id)).length;
    if (fb !== fa) return fb - fa;
    const areaA = a.reduce((acc, id) => acc + faces[id].area, 0);
    const areaB = b.reduce((acc, id) => acc + faces[id].area, 0);
    return areaB - areaA;
  });

  const sideASet = new Set<number>(skinComponents[0] ?? []);
  const sideAFlanges = Array.from(sideASet).filter((id) => flangeFaceIds.has(id));
  const sideABends = Array.from(sideASet).filter((id) => bendFaceIds.has(id));

  if (sideAFlanges.length === 0) {
    warnings.push('No sheet-metal flanges recognized in this solid.');
  }

  // 6. Group coaxial Side A bend faces into Logical Bends connecting pairs of Side A flanges
  interface LogicalBend {
    flangeA: number;
    flangeB: number;
    bendFaceIds: number[];
    axisOrigin: Vec3;
    axisDir: Vec3;
    radius: number;
    radialSign: 1 | -1; // -1 = concave (UP), +1 = convex (DOWN)
  }

  const logicalBendsMap = new Map<string, LogicalBend>();
  const tangentSeamEdges = new Set<number>();

  for (const bfid of sideABends) {
    const bf = faces[bfid];
    const adjFlanges: number[] = [];
    for (const { neighborId, edgeId } of faceAdj.get(bfid) ?? []) {
      if (sideASet.has(neighborId) && flangeFaceIds.has(neighborId)) {
        const mid = edges[edgeId].midpoint;
        const n1 = outwardNormalAt(bf, mid);
        const n2 = outwardNormalAt(faces[neighborId], mid);
        if (dot3(n1, n2) > 0.9) {
          tangentSeamEdges.add(edgeId);
          if (!adjFlanges.includes(neighborId)) adjFlanges.push(neighborId);
        }
      }
    }
    if (adjFlanges.length === 2) {
      const fA = Math.min(adjFlanges[0], adjFlanges[1]);
      const fB = Math.max(adjFlanges[0], adjFlanges[1]);
      const key = `${fA}_${fB}`;
      const existing = logicalBendsMap.get(key);
      if (existing) {
        existing.bendFaceIds.push(bfid);
      } else {
        logicalBendsMap.set(key, {
          flangeA: fA,
          flangeB: fB,
          bendFaceIds: [bfid],
          axisOrigin: bf.axisOrigin!,
          axisDir: bf.axisDir!,
          radius: bf.radius!,
          radialSign: bf.radialSign!,
        });
      }
    }
  }

  // Also mark coplanar Side A flange-flange shared edges as internal seams
  for (const fid of sideAFlanges) {
    for (const { neighborId, edgeId } of faceAdj.get(fid) ?? []) {
      if (sideASet.has(neighborId) && flangeFaceIds.has(neighborId)) {
        if (dot3(faces[fid].normal!, faces[neighborId].normal!) > 0.995) {
          tangentSeamEdges.add(edgeId);
        }
      }
    }
  }

  // Build bend-tree adjacency list
  const bendGraph = new Map<number, Array<{ neighbor: number; bend: LogicalBend }>>();
  for (const lb of logicalBendsMap.values()) {
    if (!bendGraph.has(lb.flangeA)) bendGraph.set(lb.flangeA, []);
    if (!bendGraph.has(lb.flangeB)) bendGraph.set(lb.flangeB, []);
    bendGraph.get(lb.flangeA)!.push({ neighbor: lb.flangeB, bend: lb });
    bendGraph.get(lb.flangeB)!.push({ neighbor: lb.flangeA, bend: lb });
  }

  // Choose root flange (user-requested if valid, otherwise largest-area flange in Side A)
  const flangeInfos: SheetMetalFlangeInfo[] = sideAFlanges
    .map((id) => ({
      id,
      areaMm2: round2(faces[id].area),
      center3D: [faces[id].centroid.x, faces[id].centroid.y, faces[id].centroid.z] as [number, number, number],
      normal3D: [faces[id].normal!.x, faces[id].normal!.y, faces[id].normal!.z] as [number, number, number],
    }))
    .sort((a, b) => b.areaMm2 - a.areaMm2);

  const rootFlangeId =
    requestedRootFlangeId !== undefined && sideAFlanges.includes(requestedRootFlangeId)
      ? requestedRootFlangeId
      : (flangeInfos[0]?.id ?? -1);

  // 7. BFS Unfolding from rootFlangeId
  const flangeFrames = new Map<number, Frame2D>();
  const computedBends: SheetMetalBend[] = [];
  const rawCutCurves: FlatCurve2D[] = [];
  const countersinks: Countersink[] = [];
  // Follow a hole from either flange face through its cylindrical bore to
  // its conical seat. A normal clearance hole has no adjacent cone.
  const findSeat = (flange: number, eid: number, centre: Vec3, radius: number, normal: Vec3, flat: Point2D) => {
    const adjacent = edges[eid].faceIds.map(id => faces[id]);
    const bore = adjacent.find(f => f.type === 'cylinder' && f.radialSign === -1);
    const cone = adjacent.find(f => f.type === 'cone') ??
      (bore && faceAdj.get(bore.id)?.map(a => faces[a.neighborId]).find(f => f.type === 'cone'));
    if (!cone) return;
    const rims: { radius: number; depth: number }[] = [];
    for (const id of cone.edgeIds) {
      const curve = new oc.BRepAdaptor_Curve(edges[id].edge);
      if (curve.GetType() === oc.GeomAbs_CurveType.GeomAbs_Circle) {
        const circle = curve.Circle();
        const p = circle.Location();
        const delta = sub3({x:p.X(), y:p.Y(), z:p.Z()}, centre);
        if (len3(cross3(delta, normal)) < 0.01) {
          rims.push({ radius: circle.Radius(), depth: dot3(delta, normal) });
        }
        p.delete();
        circle.delete();
      }
      curve.delete();
    }
    if (rims.length < 2) return;
    rims.sort((a,b) => a.radius-b.radius);
    const small = rims[0], large = rims[rims.length-1];
    const depth = Math.abs(large.depth-small.depth);
    if (depth < 0.01 || large.radius-small.radius < 0.01 ||
        Math.abs(radius - (bore ? small.radius : large.radius)) > 0.01) return;
    if (countersinks.some(c => Math.hypot(c.x-flat.x,c.y-flat.y) < 0.01)) return;
    countersinks.push({ ...flat, flange, bore: round2(2*small.radius), mouth: round2(2*large.radius),
      angle: round1(360/Math.PI * Math.atan2(large.radius-small.radius,depth)), farSide: !!bore });
  };
  let totalNeutralBendArea = 0;

  if (rootFlangeId >= 0) {
    const rootFace = faces[rootFlangeId];
    const nRoot = rootFace.normal!;
    // Pick a clean initial X axis in rootFace's plane (prefer longest straight edge on rootFace)
    let uRoot: Vec3 | null = null;
    let bestEdgeLen = 0;
    for (const eid of rootFace.edgeIds) {
      const e = edges[eid];
      const curve = new oc.BRepAdaptor_Curve(e.edge);
      if (curve.GetType() === oc.GeomAbs_CurveType.GeomAbs_Line && e.length > bestEdgeLen) {
        const p0 = curve.Value(curve.FirstParameter());
        const p1 = curve.Value(curve.LastParameter());
        const d = sub3({ x: p1.X(), y: p1.Y(), z: p1.Z() }, { x: p0.X(), y: p0.Y(), z: p0.Z() });
        p0.delete();
        p1.delete();
        const proj = sub3(d, scale3(nRoot, dot3(d, nRoot)));
        if (len3(proj) > 1e-3) {
          uRoot = norm3(proj);
          bestEdgeLen = e.length;
        }
      }
      curve.delete();
    }
    if (!uRoot) {
      const helper: Vec3 = Math.abs(nRoot.x) < 0.8 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
      uRoot = norm3(cross3(nRoot, helper));
    }
    const vRoot = norm3(cross3(nRoot, uRoot));

    flangeFrames.set(rootFlangeId, {
      origin3D: rootFace.centroid,
      u3D: uRoot,
      v3D: vRoot,
      origin2D: { x: 0, y: 0 },
      u2D: { x: 1, y: 0 },
      v2D: { x: 0, y: 1 },
    });

    const visitedFlanges = new Set<number>([rootFlangeId]);
    const queue: number[] = [rootFlangeId];
    const visitedLogicalBends = new Set<LogicalBend>();

    while (queue.length > 0) {
      const parentId = queue.shift()!;
      const parentFrame = flangeFrames.get(parentId)!;
      const parentFace = faces[parentId];
      const nP = parentFace.normal!;

      for (const { neighbor: childId, bend } of bendGraph.get(parentId) ?? []) {
        if (visitedLogicalBends.has(bend)) continue;
        visitedLogicalBends.add(bend);

        if (visitedFlanges.has(childId)) {
          warnings.push(`Closed loop detected between flanges #${parentId} and #${childId}; bend ripped.`);
          continue;
        }
        visitedFlanges.add(childId);
        queue.push(childId);

        const childFace = faces[childId];
        const nC = childFace.normal!;
        const s = bend.radialSign; // -1 = concave (UP), +1 = convex (DOWN)
        const direction: 'UP' | 'DOWN' = s === -1 ? 'UP' : 'DOWN';
        const insideRadius = s === -1 ? bend.radius : Math.max(0.1, bend.radius - thickness);

        const cosTheta = clamp(dot3(nP, nC), -1, 1);
        const thetaRad = Math.acos(cosTheta);
        const angleDeg = round1((thetaRad * 180) / Math.PI);
        const bendAllowance = thetaRad * (insideRadius + kFactor * thickness);

        // Tangent directions on parent and child planes perpendicular to bend axis
        // Exact closed-form for all 0 < theta < pi:
        //   dP points from parent flange INTO bend; dC points OUT of bend INTO child flange.
        const rawDP = sub3(nC, scale3(nP, cosTheta));
        const dP = len3(rawDP) > 1e-6 ? scale3(norm3(rawDP), s) : norm3(cross3(nP, bend.axisDir));

        const rawDC = sub3(nP, scale3(nC, cosTheta));
        const dC = len3(rawDC) > 1e-6 ? scale3(norm3(rawDC), -s) : dP;

        // Oriented bend axis aP = nP x dP (matches nC x dC!)
        const aP = norm3(cross3(nP, dP));

        // Exact tangent points on parent & child planes along the bend cylinder
        const pTanP = add3(bend.axisOrigin, scale3(nP, s * bend.radius));
        const pTanC = add3(bend.axisOrigin, scale3(nC, s * bend.radius));

        // Map parent tangent point, dP, and aP into 2D flat pattern
        const p2TanP = mapPoint3DTo2D(parentFrame, pTanP);
        const d2P = mapDir3DTo2D(parentFrame, dP);
        const a2P = mapDir3DTo2D(parentFrame, aP);

        const p2TanC: Point2D = {
          x: p2TanP.x + bendAllowance * d2P.x,
          y: p2TanP.y + bendAllowance * d2P.y,
        };

        // Child flange 2D frame
        flangeFrames.set(childId, {
          origin3D: pTanC,
          u3D: dC,
          v3D: aP,
          origin2D: p2TanC,
          u2D: d2P,
          v2D: a2P,
        });

        // Helper to unroll any 3D point on this bend cylinder into 2D
        const rStartDir = scale3(nP, s); // radial unit vector at phi = 0
        const rTangentDir = dP;          // unit vector along increasing phi at phi = 0
        const unrollBendPt = (p3: Vec3): Point2D => {
          const fromAx = sub3(p3, bend.axisOrigin);
          const axialT = dot3(fromAx, aP);
          const radial = sub3(fromAx, scale3(aP, axialT));
          const rUnit = norm3(radial);
          const xComp = dot3(rUnit, rStartDir);
          const yComp = dot3(rUnit, rTangentDir);
          const phi = clamp(Math.atan2(yComp, xComp), 0, thetaRad);
          const frac = thetaRad > 1e-6 ? phi / thetaRad : 0.5;
          return {
            x: p2TanP.x + axialT * a2P.x + frac * bendAllowance * d2P.x,
            y: p2TanP.y + axialT * a2P.y + frac * bendAllowance * d2P.y,
          };
        };

        // Unroll non-seam boundary edges of every bend face (handles bend side edges & cutouts across bends!)
        const centerLines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
        let totalBendLen = 0;

        for (const bfid of bend.bendFaceIds) {
          const bf = faces[bfid];
          let minAxial = Infinity;
          let maxAxial = -Infinity;

          for (const eid of bf.edgeIds) {
            const e = edges[eid];
            const curve = new oc.BRepAdaptor_Curve(e.edge);
            const u0 = curve.FirstParameter();
            const u1 = curve.LastParameter();

            // Track axial span across all edges of this bend face segment
            for (const u of [u0, (u0 + u1) * 0.5, u1]) {
              const pt = curve.Value(u);
              const tVal = dot3(sub3({ x: pt.X(), y: pt.Y(), z: pt.Z() }, bend.axisOrigin), aP);
              pt.delete();
              if (tVal < minAxial) minAxial = tVal;
              if (tVal > maxAxial) maxAxial = tVal;
            }

            // Skip tangent seams shared with parent/child flanges
            if (tangentSeamEdges.has(eid)) {
              curve.delete();
              continue;
            }

            // Unroll this boundary/cutout edge across the bend cylinder!
            const cType = curve.GetType();
            const steps =
              cType === oc.GeomAbs_CurveType.GeomAbs_Line
                ? 4
                : 24;
            const pts2D: Point2D[] = [];
            for (let k = 0; k <= steps; k++) {
              const u = u0 + ((u1 - u0) * k) / steps;
              const pt = curve.Value(u);
              pts2D.push(unrollBendPt({ x: pt.X(), y: pt.Y(), z: pt.Z() }));
              pt.delete();
            }
            curve.delete();

            // Simplify straight unrolled segments to a single 2D line if collinear
            if (pts2D.length >= 2) {
              const pFirst = pts2D[0];
              const pLast = pts2D[pts2D.length - 1];
              const segL = Math.hypot(pLast.x - pFirst.x, pLast.y - pFirst.y);
              let maxDev = 0;
              if (segL > 1e-4) {
                const dx = (pLast.x - pFirst.x) / segL;
                const dy = (pLast.y - pFirst.y) / segL;
                for (let k = 1; k < pts2D.length - 1; k++) {
                  const dev = Math.abs((pts2D[k].x - pFirst.x) * -dy + (pts2D[k].y - pFirst.y) * dx);
                  if (dev > maxDev) maxDev = dev;
                }
              }
              if (maxDev < 0.02) {
                rawCutCurves.push({ kind: 'line', x1: pFirst.x, y1: pFirst.y, x2: pLast.x, y2: pLast.y });
              } else {
                rawCutCurves.push({ kind: 'polyline', points: pts2D, closed: false });
              }
            }
          }

          if (isFinite(minAxial) && isFinite(maxAxial) && maxAxial > minAxial + 0.1) {
            const segLen = maxAxial - minAxial;
            totalBendLen += segLen;
            totalNeutralBendArea += segLen * bendAllowance;
            const midOffset = 0.5 * bendAllowance;
            centerLines.push({
              x1: p2TanP.x + minAxial * a2P.x + midOffset * d2P.x,
              y1: p2TanP.y + minAxial * a2P.y + midOffset * d2P.y,
              x2: p2TanP.x + maxAxial * a2P.x + midOffset * d2P.x,
              y2: p2TanP.y + maxAxial * a2P.y + midOffset * d2P.y,
            });
          }
        }

        const idx = computedBends.length + 1;
        computedBends.push({
          id: `bend-${idx}`,
          index: idx,
          parentFlangeId: parentId,
          childFlangeId: childId,
          direction,
          angleDeg,
          insideRadius: round2(insideRadius),
          bendAllowance: round2(bendAllowance),
          bendLength: round2(totalBendLen),
          centerLines,
          axis3D: {
            origin: [bend.axisOrigin.x, bend.axisOrigin.y, bend.axisOrigin.z],
            dir: [aP.x, aP.y, aP.z],
          },
          callout: `${direction} ${angleDeg}° R${round1(insideRadius)}`,
        });
      }
    }

    // 8. Project all non-seam boundary & hole edges of every unfolded Side A flange into 2D!
    for (const [fid, frame] of flangeFrames) {
      const f = faces[fid];
      for (const eid of f.edgeIds) {
        if (tangentSeamEdges.has(eid)) continue;
        const e = edges[eid];
        const curve = new oc.BRepAdaptor_Curve(e.edge);
        const cType = curve.GetType();
        const u0 = curve.FirstParameter();
        const u1 = curve.LastParameter();

        if (cType === oc.GeomAbs_CurveType.GeomAbs_Line) {
          const p0 = curve.Value(u0);
          const p1 = curve.Value(u1);
          const a = mapPoint3DTo2D(frame, { x: p0.X(), y: p0.Y(), z: p0.Z() });
          const b = mapPoint3DTo2D(frame, { x: p1.X(), y: p1.Y(), z: p1.Z() });
          p0.delete();
          p1.delete();
          if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-4) {
            rawCutCurves.push({ kind: 'line', x1: a.x, y1: a.y, x2: b.x, y2: b.y });
          }
        } else if (cType === oc.GeomAbs_CurveType.GeomAbs_Circle) {
          const circ = curve.Circle();
          const cLoc = circ.Location();
          const cCenter = mapPoint3DTo2D(frame, { x: cLoc.X(), y: cLoc.Y(), z: cLoc.Z() });
          const r = circ.Radius();
          if (f.normal) findSeat(fid, eid, {x:cLoc.X(),y:cLoc.Y(),z:cLoc.Z()}, r, f.normal, cCenter);
          cLoc.delete();
          circ.delete();

          const span = Math.abs(u1 - u0);
          if (span >= 2 * Math.PI - 1e-3) {
            rawCutCurves.push({ kind: 'circle', cx: cCenter.x, cy: cCenter.y, r });
          } else {
            const pStart = curve.Value(u0);
            const pMid = curve.Value((u0 + u1) * 0.5);
            const pEnd = curve.Value(u1);
            const s2 = mapPoint3DTo2D(frame, { x: pStart.X(), y: pStart.Y(), z: pStart.Z() });
            const m2 = mapPoint3DTo2D(frame, { x: pMid.X(), y: pMid.Y(), z: pMid.Z() });
            const e2 = mapPoint3DTo2D(frame, { x: pEnd.X(), y: pEnd.Y(), z: pEnd.Z() });
            pStart.delete();
            pMid.delete();
            pEnd.delete();

            const aStart = Math.atan2(s2.y - cCenter.y, s2.x - cCenter.x);
            const aMid = Math.atan2(m2.y - cCenter.y, m2.x - cCenter.x);
            const aEnd = Math.atan2(e2.y - cCenter.y, e2.x - cCenter.x);
            // Determine CCW vs CW from start -> mid -> end
            const normA = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
            const ccwSpanToMid = normA(aMid - aStart);
            const ccwSpanToEnd = normA(aEnd - aStart);
            const ccw = ccwSpanToMid < ccwSpanToEnd;

            rawCutCurves.push({
              kind: 'arc',
              cx: cCenter.x,
              cy: cCenter.y,
              r,
              startAngle: aStart,
              endAngle: aEnd,
              ccw,
            });
          }
        } else {
          // B-spline / Ellipse / general curve -> dense polyline
          const steps = 28;
          const pts: Point2D[] = [];
          for (let k = 0; k <= steps; k++) {
            const u = u0 + ((u1 - u0) * k) / steps;
            const p = curve.Value(u);
            pts.push(mapPoint3DTo2D(frame, { x: p.X(), y: p.Y(), z: p.Z() }));
            p.delete();
          }
          if (pts.length >= 2) {
            rawCutCurves.push({ kind: 'polyline', points: pts, closed: false });
          }
        }
        curve.delete();
      }
    }
  }

  // 9. Normalize 2D flat pattern bounding box so minX = 0, minY = 0
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const expandPt = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const c of rawCutCurves) {
    if (c.kind === 'line') {
      expandPt(c.x1!, c.y1!);
      expandPt(c.x2!, c.y2!);
    } else if (c.kind === 'circle') {
      expandPt(c.cx! - c.r!, c.cy! - c.r!);
      expandPt(c.cx! + c.r!, c.cy! + c.r!);
    } else if (c.kind === 'arc') {
      const steps = 16;
      const normA = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      const span = c.ccw
        ? normA(c.endAngle! - c.startAngle!)
        : -normA(c.startAngle! - c.endAngle!);
      for (let k = 0; k <= steps; k++) {
        const a = c.startAngle! + (span * k) / steps;
        expandPt(c.cx! + c.r! * Math.cos(a), c.cy! + c.r! * Math.sin(a));
      }
    } else if (c.kind === 'polyline' && c.points) {
      for (const p of c.points) expandPt(p.x, p.y);
    }
  }

  if (!isFinite(minX)) {
    minX = 0; minY = 0; maxX = 0; maxY = 0;
  }

  const shiftX = -minX;
  const shiftY = -minY;

  const cutCurves: FlatCurve2D[] = rawCutCurves.map((c) => {
    if (c.kind === 'line') {
      return { kind: 'line', x1: c.x1! + shiftX, y1: c.y1! + shiftY, x2: c.x2! + shiftX, y2: c.y2! + shiftY };
    }
    if (c.kind === 'circle') {
      return { kind: 'circle', cx: c.cx! + shiftX, cy: c.cy! + shiftY, r: c.r! };
    }
    if (c.kind === 'arc') {
      return {
        kind: 'arc',
        cx: c.cx! + shiftX,
        cy: c.cy! + shiftY,
        r: c.r!,
        startAngle: c.startAngle!,
        endAngle: c.endAngle!,
        ccw: c.ccw!,
      };
    }
    return {
      kind: 'polyline',
      points: (c.points ?? []).map((p) => ({ x: p.x + shiftX, y: p.y + shiftY })),
      closed: c.closed,
    };
  });

  const bends: SheetMetalBend[] = computedBends.map((b) => ({
    ...b,
    centerLines: b.centerLines.map((cl) => ({
      x1: cl.x1 + shiftX,
      y1: cl.y1 + shiftY,
      x2: cl.x2 + shiftX,
      y2: cl.y2 + shiftY,
    })),
  }));

  // 10. Verification: compare unfolded neutral-axis area vs exact 3D solid (Volume / Thickness)
  const flangeAreaSum = Array.from(flangeFrames.keys()).reduce((acc, fid) => acc + faces[fid].area, 0);
  const flatAreaMm2 = round2(flangeAreaSum + totalNeutralBendArea);
  const volBasedArea = thickness > 0 ? volumeMm3 / thickness : 0;
  const areaErrorPct =
    volBasedArea > 1
      ? round2((Math.abs(flatAreaMm2 - volBasedArea) / volBasedArea) * 100)
      : 0;

  // Check if any flanges were missed (disconnected)
  const missedFlanges = sideAFlanges.length - flangeFrames.size;
  if (missedFlanges > 0) {
    warnings.push(`${missedFlanges} flange(s) were not connected to the main bend tree.`);
  }

  let status: 'pass' | 'warn' | 'fail' = 'pass';
  let summary = `Exact unfold (${flangeFrames.size} flanges, ${bends.length} bends, Δarea ${areaErrorPct}%)`;
  if (flangeFrames.size === 0 || areaErrorPct > 15) {
    status = 'fail';
    summary = `Unfold mismatch (Δarea ${areaErrorPct}%, ${warnings[0] ?? 'check geometry'})`;
  } else if (areaErrorPct > 5 || warnings.length > 0) {
    status = 'warn';
    summary = `Check unfold (${flangeFrames.size} flanges, ${bends.length} bends, Δarea ${areaErrorPct}%)`;
  }

  // Cleanup OCCT face & edge handles
  for (const f of faces) f.face.delete();
  for (const e of edges) e.edge.delete();

  return {
    id: `sm-${solidIdx}-${Date.now()}`,
    rawName,
    title,
    dwgNo,
    faceCount: faces.length,
    thickness,
    kFactor,
    volumeMm3: round2(volumeMm3),
    surfaceAreaMm2: round2(surfaceAreaMm2),
    flangeCount: flangeFrames.size,
    bendCount: bends.length,
    rootFlangeId,
    flanges: flangeInfos,
    flat: {
      countersinks: countersinks.map(c => ({ ...c, x:c.x+shiftX, y:c.y+shiftY })),
      cutCurves,
      bends,
      width: round2(maxX - minX),
      height: round2(maxY - minY),
      flatAreaMm2,
    },
    mesh,
    warnings,
    verification: {
      status,
      areaErrorPct,
      summary,
    },
  };
}
