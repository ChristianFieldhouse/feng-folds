import {
  ComputedBend,
  ComputedPressing,
  ComputedSegment,
  EarPlacement,
  EndCutMode,
  FlatEdgePoint,
  FlatHole,
  FlatNotch,
  PartParams,
  Point2D,
  SectionRow,
} from '../types';

const DEG2RAD = Math.PI / 180;

function rotateVec(v: Point2D, angleDeg: number): Point2D {
  const rad = angleDeg * DEG2RAD;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: v.x * c - v.y * s,
    y: v.x * s + v.y * c,
  };
}

function add(a: Point2D, b: Point2D): Point2D {
  return { x: a.x + b.x, y: a.y + b.y };
}

function scale(v: Point2D, s: number): Point2D {
  return { x: v.x * s, y: v.y * s };
}

function sampleArc(
  center: Point2D,
  radius: number,
  start: Point2D,
  end: Point2D,
  ccw: boolean,
  steps = 20
): Point2D[] {
  const a0 = Math.atan2(start.y - center.y, start.x - center.x);
  const a1 = Math.atan2(end.y - center.y, end.x - center.x);
  let delta = a1 - a0;
  if (ccw) {
    while (delta < 0) delta += Math.PI * 2;
    if (delta > Math.PI * 2 - 1e-9) delta = 0;
  } else {
    while (delta > 0) delta -= Math.PI * 2;
    if (delta < -Math.PI * 2 + 1e-9) delta = 0;
  }
  const pts: Point2D[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + (delta * i) / steps;
    pts.push({
      x: center.x + Math.cos(a) * radius,
      y: center.y + Math.sin(a) * radius,
    });
  }
  return pts;
}

export function formatAngleNumber(deg: number): string {
  const rounded = Math.round(deg * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1);
}

export function formatRadiusNumber(r: number): string {
  const rounded = Math.round(r * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1);
}

/**
 * Computes the inward Z-inset (distance from the outer long-point tip into the pressing)
 * for a given end-cut mode at a cross-section point with horizontal coordinate x and developed position s.
 */
export function computeEndInset(
  mode: EndCutMode,
  x: number,
  s: number,
  minX: number,
  maxX: number,
  tanAngle: number
): number {
  if (mode === 'square') return 0;
  if (mode === 'mitre-ext') return Math.max(0, (maxX - x) * tanAngle);
  if (mode === 'mitre-int') return Math.max(0, (x - minX) * tanAngle);
  // 'flat-bevel': straight diagonal cut across the flat sheet from top (s=0) receding toward bottom (s=H)
  return Math.max(0, s * tanAngle);
}

/**
 * Linearly interpolates z(s) along a monotonic FlatEdgePoint polyline.
 */
export function sampleEdgeZAtS(edge: FlatEdgePoint[], s: number): number {
  if (edge.length === 0) return 0;
  if (s <= edge[0].s) return edge[0].z;
  const last = edge[edge.length - 1];
  if (s >= last.s) return last.z;
  for (let i = 0; i < edge.length - 1; i++) {
    const a = edge[i];
    const b = edge[i + 1];
    if (s >= a.s && s <= b.s) {
      const span = b.s - a.s;
      if (span < 1e-9) return a.z;
      const t = (s - a.s) / span;
      return a.z + (b.z - a.z) * t;
    }
  }
  return last.z;
}

/**
 * Simplifies collinear intermediate points along a FlatEdgePoint polyline while keeping exact bends/corners.
 */
function simplifyEdgePoints(pts: FlatEdgePoint[]): FlatEdgePoint[] {
  if (pts.length <= 2) return pts;
  const out: FlatEdgePoint[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = out[out.length - 1];
    const cur = pts[i];
    const next = pts[i + 1];
    const ds1 = cur.s - prev.s;
    const dz1 = cur.z - prev.z;
    const ds2 = next.s - cur.s;
    const dz2 = next.z - cur.z;
    if (Math.hypot(ds1, dz1) < 1e-5) continue;
    // Cross product check for collinearity
    const cross = Math.abs(ds1 * dz2 - dz1 * ds2);
    const lenProd = Math.hypot(ds1, dz1) * Math.hypot(ds2, dz2);
    if (lenProd > 1e-9 && cross / lenProd < 1e-4) {
      continue;
    }
    out.push(cur);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Rounds a 2D corner B between incoming edge A->B and outgoing edge B->C with circular radius R,
 * returning sampled arc points from tangent T1 to tangent T2 (monotonic in s for flat edge polylines).
 */
function sampleCornerFillet2D(
  a: FlatEdgePoint,
  b: FlatEdgePoint,
  c: FlatEdgePoint,
  radius: number,
  steps = 10
): FlatEdgePoint[] | null {
  if (!Number.isFinite(radius) || radius < 0.2) return null;
  const v1z = a.z - b.z, v1s = a.s - b.s;
  const v2z = c.z - b.z, v2s = c.s - b.s;
  const len1 = Math.hypot(v1z, v1s);
  const len2 = Math.hypot(v2z, v2s);
  if (len1 < 0.4 || len2 < 0.4) return null;

  const u1z = v1z / len1, u1s = v1s / len1;
  const u2z = v2z / len2, u2s = v2s / len2;
  const dot = Math.max(-1, Math.min(1, u1z * u2z + u1s * u2s));
  const ang = Math.acos(dot);
  if (ang < 0.1 || ang > Math.PI - 0.1) return null;

  const halfAng = ang / 2;
  const tanHalf = Math.tan(halfAng);
  const maxD = Math.min(len1 * 0.45, len2 * 0.45);
  const d = Math.min(radius / tanHalf, maxD);
  if (d < 0.1) return null;
  const rAct = d * tanHalf;

  const t1: FlatEdgePoint = { z: b.z + u1z * d, s: b.s + u1s * d };
  const t2: FlatEdgePoint = { z: b.z + u2z * d, s: b.s + u2s * d };

  const bisZ = u1z + u2z;
  const bisS = u1s + u2s;
  const bisLen = Math.hypot(bisZ, bisS);
  if (bisLen < 1e-6) return null;
  const distCenter = rAct / Math.sin(halfAng);
  const cz = b.z + (bisZ / bisLen) * distCenter;
  const cs = b.s + (bisS / bisLen) * distCenter;

  const a1 = Math.atan2(t1.s - cs, t1.z - cz);
  const a2 = Math.atan2(t2.s - cs, t2.z - cz);
  let da = a2 - a1;
  while (da > Math.PI) da -= 2 * Math.PI;
  while (da < -Math.PI) da += 2 * Math.PI;

  const pts: FlatEdgePoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const theta = a1 + (da * i) / steps;
    pts.push({
      z: cz + Math.cos(theta) * rAct,
      s: cs + Math.sin(theta) * rAct,
    });
  }
  return pts;
}

/**
 * Applies outer corner fillets (top & bottom) and notch inner-corner fillets to a flat edge polyline.
 */
function applyFilletsToEdge(
  edge: FlatEdgePoint[],
  side: 'left' | 'right',
  topRadius: number,
  bottomRadius: number,
  notches: FlatNotch[],
  otherEdge: FlatEdgePoint[]
): FlatEdgePoint[] {
  if (edge.length < 2) return edge;
  let pts = edge.slice();

  // 1. Notch inner-corner fillets (sharp 90° transitions on the side edge)
  const sideNotches = notches.filter((n) => n.side === side && (n.filletRadius ?? 0) > 0.2);
  if (sideNotches.length > 0 && pts.length >= 3) {
    const out: FlatEdgePoint[] = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const prev = pts[i - 1];
      const cur = pts[i];
      const next = pts[i + 1];
      const match = sideNotches.find(
        (n) => Math.abs(cur.s - n.sStart) < 0.5 || Math.abs(cur.s - n.sEnd) < 0.5
      );
      if (match && match.filletRadius) {
        const arc = sampleCornerFillet2D(prev, cur, next, match.filletRadius, 8);
        if (arc) {
          out.push(...arc);
          continue;
        }
      }
      out.push(cur);
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }

  // 2. Top outer corner fillet (between horizontal top edge and first segment of side edge)
  if (topRadius > 0.2 && pts.length >= 2 && otherEdge.length > 0) {
    const topOther: FlatEdgePoint = { s: pts[0].s, z: otherEdge[0].z };
    const arc = sampleCornerFillet2D(topOther, pts[0], pts[1], topRadius, 10);
    if (arc) {
      pts = [...arc, ...pts.slice(1)];
    }
  }

  // 3. Bottom outer corner fillet (between last segment of side edge and horizontal bottom edge)
  if (bottomRadius > 0.2 && pts.length >= 2 && otherEdge.length > 0) {
    const lastIdx = pts.length - 1;
    const botOther: FlatEdgePoint = {
      s: pts[lastIdx].s,
      z: otherEdge[otherEdge.length - 1].z,
    };
    const arc = sampleCornerFillet2D(pts[lastIdx - 1], pts[lastIdx], botOther, bottomRadius, 10);
    if (arc) {
      pts = [...pts.slice(0, lastIdx), ...arc];
    }
  }

  return pts;
}

/**
 * Applies rectangular end notches to a monotonic FlatEdgePoint polyline,
 * inserting exact horizontal step transitions at sStart and sEnd.
 */
function applyNotchesToEdge(
  edge: FlatEdgePoint[],
  notches: FlatNotch[],
  side: 'left' | 'right',
  extrLen: number,
  devH: number
): FlatEdgePoint[] {
  const sideNotches = notches
    .filter((n) => n.side === side && n.depth > 0.1 && n.sEnd > n.sStart + 0.1)
    .map((n) => ({
      depth: n.depth,
      sStart: Math.max(0, Math.min(devH, n.sStart)),
      sEnd: Math.max(0, Math.min(devH, n.sEnd)),
    }));
  if (sideNotches.length === 0 || edge.length === 0) return edge;

  // Helper: notch-modified z at (s, baseZ)
  const applyAt = (s: number, baseZ: number, epsBias: number): number => {
    const sTest = s + epsBias;
    let z = baseZ;
    for (const n of sideNotches) {
      if (sTest >= n.sStart && sTest <= n.sEnd) {
        if (side === 'left') z = Math.max(z, n.depth);
        else z = Math.min(z, extrLen - n.depth);
      }
    }
    return z;
  };

  // Collect all critical s coordinates (original vertices + notch boundaries + exact sloped-edge crossings)
  const sSet = new Set<number>();
  for (const p of edge) sSet.add(p.s);
  for (const n of sideNotches) {
    sSet.add(n.sStart);
    sSet.add(n.sEnd);
    const zCut = side === 'left' ? n.depth : extrLen - n.depth;
    for (let i = 0; i < edge.length - 1; i++) {
      const a = edge[i];
      const b = edge[i + 1];
      if ((a.z - zCut) * (b.z - zCut) < 0 && Math.abs(b.z - a.z) > 1e-6) {
        const sCross = a.s + ((zCut - a.z) / (b.z - a.z)) * (b.s - a.s);
        if (sCross >= n.sStart - 1e-4 && sCross <= n.sEnd + 1e-4) {
          sSet.add(sCross);
        }
      }
    }
  }
  const sortedS = Array.from(sSet).sort((a, b) => a - b);

  const out: FlatEdgePoint[] = [];
  for (let i = 0; i < sortedS.length; i++) {
    const s = sortedS[i];
    const baseZ = sampleEdgeZAtS(edge, s);
    const zBefore = i === 0 ? applyAt(s, baseZ, 1e-4) : applyAt(s, baseZ, -1e-4);
    const zAfter = i === sortedS.length - 1 ? applyAt(s, baseZ, -1e-4) : applyAt(s, baseZ, 1e-4);
    out.push({ s, z: zBefore });
    if (Math.abs(zAfter - zBefore) > 1e-4) {
      out.push({ s, z: zAfter });
    }
  }
  return out;
}

export function computePressing(
  rawSections: SectionRow[],
  part: PartParams,
  holes: FlatHole[] = [],
  notches: FlatNotch[] = []
): ComputedPressing {
  const warnings: string[] = [];
  const sections = rawSections.filter((s) => Number.isFinite(s.length) && s.length > 0);
  const t = Math.max(0.2, part.thickness || 3);
  const R = Math.max(0.1, part.autoBendRadius ? t : part.bendRadius || t);
  const K = Math.min(1, Math.max(0, Number.isFinite(part.kFactor) ? part.kFactor : 0.38333));
  const extrLen = Math.max(10, part.extrusionLength || 500);
  const leftEndCut: EndCutMode = part.leftEndCut ?? 'square';
  const rightEndCut: EndCutMode = part.rightEndCut ?? 'square';
  const endCutAngle = Math.min(75, Math.max(5, Number.isFinite(part.endCutAngle) ? part.endCutAngle : 45));
  const tanCut = Math.tan(endCutAngle * DEG2RAD);

  if (sections.length === 0) {
    return {
      segments: [],
      bends: [],
      developedHeight: 0,
      extrusionLength: extrLen,
      flatLeftEdge: [],
      flatRightEdge: [],
      leftMaxInset: 0,
      rightMaxInset: 0,
      profilePolygon: [],
      profilePolygonS: [],
      profileRefChain: [],
      profileOppChain: [],
      profileChainS: [],
      profileRefPolyline: [],
      profileBounds: { minX: 0, maxX: 0, minY: 0, maxY: 0, width: 0, height: 0 },
      ears: [],
      holes: [],
      notches: [],
      flatAreaMm2: 0,
      weightKg: 0,
      warnings: ['Add at least one section with a positive length.'],
    };
  }

  // 1. Build virtual-sharp reference polyline (Y-up coords, starts going straight down (0, -1))
  const refVertices: Point2D[] = [{ x: 0, y: 0 }];
  const dirs: Point2D[] = [];
  const thicknessNormals: Point2D[] = [];

  let curDir: Point2D = { x: 0, y: -1 };
  let curPos: Point2D = { x: 0, y: 0 };

  interface RawBendInfo {
    index: number;
    inputAngle: number;
    direction: 'UP' | 'DOWN';
    bendAngle: number;
    setback: number;
    bendAllowance: number;
    ccw: boolean;
  }
  const rawBends: RawBendInfo[] = [];

  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    dirs.push(curDir);
    // Right-hand (CW 90) normal points into the sheet thickness (LEFT when going straight down)
    thicknessNormals.push({ x: curDir.y, y: -curDir.x });

    const nextPos = add(curPos, scale(curDir, sec.length));
    refVertices.push(nextPos);
    curPos = nextPos;

    if (i < sections.length - 1) {
      let ang = sec.angle;
      if (!Number.isFinite(ang) || ang <= 0 || ang >= 360) {
        warnings.push(
          `Section ${i + 1} angle (${sec.angle}°) must be between 1° and 359° (using 90°).`
        );
        ang = 90;
      }
      if (Math.abs(ang - 180) < 0.01) {
        warnings.push(`Section ${i + 1} angle is 180° (no bend).`);
      }

      const isUp = ang < 180;
      const bendAngle = isUp ? 180 - ang : ang - 180;
      const ccw = isUp;
      const halfRad = (bendAngle / 2) * DEG2RAD;
      const tanHalf = Math.tan(halfRad);
      // UP bend: reference face is INSIDE of bend -> setback = R * tan(theta/2)
      // DOWN bend: reference face is OUTSIDE of bend -> setback = (R + t) * tan(theta/2)
      const setback = isUp ? R * tanHalf : (R + t) * tanHalf;
      const bendAllowance = (R + K * t) * (bendAngle * DEG2RAD);

      rawBends.push({
        index: i,
        inputAngle: ang,
        direction: isUp ? 'UP' : 'DOWN',
        bendAngle,
        setback,
        bendAllowance,
        ccw,
      });

      const turnDeg = isUp ? bendAngle : -bendAngle;
      curDir = rotateVec(curDir, turnDeg);
    }
  }

  // 2. Compute straight flat lengths & tangent points
  const segments: ComputedSegment[] = [];
  for (let i = 0; i < sections.length; i++) {
    const L = sections[i].length;
    const sbPrev = i > 0 ? rawBends[i - 1].setback : 0;
    const sbNext = i < rawBends.length ? rawBends[i].setback : 0;
    const flatLength = L - sbPrev - sbNext;

    if (flatLength < -0.01) {
      warnings.push(
        `Section ${i + 1} length (${L} mm) is shorter than required bend setbacks (${(
          sbPrev + sbNext
        ).toFixed(2)} mm).`
      );
    }

    const d = dirs[i];
    const nT = thicknessNormals[i];
    const refStart = refVertices[i];
    const refEnd = refVertices[i + 1];
    const refStraightStart = add(refStart, scale(d, sbPrev));
    const refStraightEnd = add(refEnd, scale(d, -sbNext));
    const oppStraightStart = add(refStraightStart, scale(nT, t));
    const oppStraightEnd = add(refStraightEnd, scale(nT, t));

    segments.push({
      index: i,
      length: L,
      flatLength,
      dir: d,
      thicknessNormal: nT,
      refStart,
      refEnd,
      refStraightStart,
      refStraightEnd,
      oppStraightStart,
      oppStraightEnd,
    });
  }

  // 3. Developed flat height & bend line positions
  const developedHeight =
    segments.reduce((acc, s) => acc + s.flatLength, 0) +
    rawBends.reduce((acc, b) => acc + b.bendAllowance, 0);

  const bends: ComputedBend[] = [];
  let cursor = 0;
  for (let i = 0; i < rawBends.length; i++) {
    const rb = rawBends[i];
    const segPrev = segments[i];
    const segNext = segments[i + 1];

    cursor += segPrev.flatLength;
    const flatZoneStart = cursor;
    const flatCenterFromTop = cursor + rb.bendAllowance / 2;
    cursor += rb.bendAllowance;
    const flatZoneEnd = cursor;

    const refArcStart = segPrev.refStraightEnd;
    const refArcEnd = segNext.refStraightStart;
    const oppArcStart = segPrev.oppStraightEnd;
    const oppArcEnd = segNext.oppStraightStart;

    const nRefPrev = { x: -segPrev.thicknessNormal.x, y: -segPrev.thicknessNormal.y };
    const arcCenter = rb.ccw
      ? add(refArcStart, scale(nRefPrev, R))
      : add(refArcStart, scale(segPrev.thicknessNormal, R + t));

    const refArcRadius = rb.ccw ? R : R + t;
    const oppArcRadius = rb.ccw ? R + t : R;

    const callout = `${rb.direction} ${formatAngleNumber(rb.bendAngle)}° R ${formatRadiusNumber(R)}`;

    bends.push({
      index: i,
      inputAngle: rb.inputAngle,
      direction: rb.direction,
      bendAngle: rb.bendAngle,
      insideRadius: R,
      setback: rb.setback,
      bendAllowance: rb.bendAllowance,
      flatCenterFromTop,
      flatCenterFromBottom: developedHeight - flatCenterFromTop,
      flatZoneStart,
      flatZoneEnd,
      vertex: refVertices[i + 1],
      arcCenter,
      refArcStart,
      refArcEnd,
      refArcRadius,
      oppArcStart,
      oppArcEnd,
      oppArcRadius,
      ccw: rb.ccw,
      callout,
    });
  }

  // 4. Construct closed 2D profile polygon + parallel developed arc-length s per vertex
  const refChain: Point2D[] = [];
  const refS: number[] = [];
  const oppChain: Point2D[] = [];
  const oppS: number[] = [];

  // Sample BOTH sheet faces (ref & opp) along developed arc-length s for exact SolidWorks
  // non-interfering mitre envelope unfolding (max(inset_ref, inset_opp) at every s)
  const faceSamples: Array<{ s: number; xRef: number; xOpp: number }> = [];

  let sCursor = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const segFlat = Math.max(0, seg.flatLength);

    if (i === 0) {
      refChain.push(seg.refStraightStart);
      refS.push(sCursor);
      oppChain.push(seg.oppStraightStart);
      oppS.push(sCursor);
      faceSamples.push({
        s: sCursor,
        xRef: seg.refStraightStart.x,
        xOpp: seg.oppStraightStart.x,
      });
    }
    sCursor += segFlat;
    refChain.push(seg.refStraightEnd);
    refS.push(sCursor);
    oppChain.push(seg.oppStraightEnd);
    oppS.push(sCursor);
    faceSamples.push({
      s: sCursor,
      xRef: seg.refStraightEnd.x,
      xOpp: seg.oppStraightEnd.x,
    });

    if (i < bends.length) {
      const b = bends[i];
      const arcSteps = 18;
      if (b.bendAngle > 0.05) {
        const refPts = sampleArc(
          b.arcCenter,
          b.refArcRadius,
          b.refArcStart,
          b.refArcEnd,
          b.ccw,
          arcSteps
        );
        const oppPts = sampleArc(
          b.arcCenter,
          b.oppArcRadius,
          b.oppArcStart,
          b.oppArcEnd,
          b.ccw,
          arcSteps
        );

        for (let k = 1; k < refPts.length; k++) {
          const sk = sCursor + (b.bendAllowance * k) / arcSteps;
          refChain.push(refPts[k]);
          refS.push(sk);
          oppChain.push(oppPts[k]);
          oppS.push(sk);
          faceSamples.push({
            s: sk,
            xRef: refPts[k].x,
            xOpp: oppPts[k].x,
          });
        }
      }
      sCursor += b.bendAllowance;
    }
  }

  const profilePolygon: Point2D[] = [...refChain, ...oppChain.slice().reverse()];
  const profilePolygonS: number[] = [...refS, ...oppS.slice().reverse()];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of profilePolygon) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  // SolidWorks non-interfering envelope datums:
  // - mitre-int: inset = (max(xRef, xOpp) - envMinX) * tanCut, where envMinX = min_s max(xRef, xOpp)
  // - mitre-ext: inset = (envMaxX - min(xRef, xOpp)) * tanCut, where envMaxX = max_s min(xRef, xOpp)
  let envMinX = Infinity;
  let envMaxX = -Infinity;
  for (const fs of faceSamples) {
    const hi = Math.max(fs.xRef, fs.xOpp);
    const lo = Math.min(fs.xRef, fs.xOpp);
    if (hi < envMinX) envMinX = hi;
    if (lo > envMaxX) envMaxX = lo;
  }

  const envelopeInset = (mode: EndCutMode, fs: { s: number; xRef: number; xOpp: number }): number => {
    if (mode === 'square') return 0;
    if (mode === 'mitre-int') return Math.max(0, (Math.max(fs.xRef, fs.xOpp) - envMinX) * tanCut);
    if (mode === 'mitre-ext') return Math.max(0, (envMaxX - Math.min(fs.xRef, fs.xOpp)) * tanCut);
    return Math.max(0, fs.s * tanCut);
  };

  const leftMitreOffset = Number.isFinite(part.leftMitreOffset) ? part.leftMitreOffset! : 0;
  const rightMitreOffset = Number.isFinite(part.rightMitreOffset) ? part.rightMitreOffset! : 0;

  const buildMitredEdge = (
    mode: EndCutMode,
    offset: number,
    side: 'left' | 'right'
  ): FlatEdgePoint[] => {
    const toZ = (inset: number) => (side === 'left' ? inset : extrLen - inset);
    const bases = faceSamples.map((fs) => envelopeInset(mode, fs));
    if (mode === 'square' || Math.abs(offset) < 1e-4) {
      return faceSamples.map((fs, i) => ({ s: fs.s, z: toZ(bases[i]) }));
    }

    const out: FlatEdgePoint[] = [];
    if (offset > 0) {
      // Positive offset: mitre plane shifted outward by +offset, tip cropped square at 0 / extrLen
      for (let i = 0; i < faceSamples.length; i++) {
        const s = faceSamples[i].s;
        const b = bases[i];
        out.push({ s, z: toZ(Math.max(0, b - offset)) });
        if (i < faceSamples.length - 1) {
          const bNext = bases[i + 1];
          const sNext = faceSamples[i + 1].s;
          if ((b - offset) * (bNext - offset) < 0 && Math.abs(bNext - b) > 1e-6) {
            const f = (offset - b) / (bNext - b);
            out.push({ s: s + f * (sNext - s), z: toZ(0) });
          }
        }
      }
    } else {
      // Negative offset: uncut leg (base === 0) stays at 0 / extrLen, sloped flanges step back by |offset|
      const step = Math.abs(offset);
      for (let i = 0; i < faceSamples.length; i++) {
        const s = faceSamples[i].s;
        const b = bases[i];
        const prevB = i > 0 ? bases[i - 1] : b;
        const nextB = i < faceSamples.length - 1 ? bases[i + 1] : b;
        if (b <= 1e-4) {
          if (prevB > 1e-4) out.push({ s, z: toZ(step) });
          out.push({ s, z: toZ(0) });
          if (nextB > 1e-4) out.push({ s, z: toZ(step) });
        } else {
          out.push({ s, z: toZ(b + step) });
        }
      }
    }
    return out;
  };

  // 5. Compute flat pattern left & right edge contours for square / 45° mitred ends
  const rawLeftEdge: FlatEdgePoint[] = buildMitredEdge(leftEndCut, leftMitreOffset, 'left');
  const rawRightEdge: FlatEdgePoint[] = buildMitredEdge(rightEndCut, rightMitreOffset, 'right');

  const rawLeftNotched = applyNotchesToEdge(rawLeftEdge, notches, 'left', extrLen, developedHeight);
  const rawRightNotched = applyNotchesToEdge(rawRightEdge, notches, 'right', extrLen, developedHeight);

  const simpLeft = simplifyEdgePoints(rawLeftNotched);
  const simpRight = simplifyEdgePoints(rawRightNotched);

  const cf = part.cornerFillets ?? {};
  const flatLeftEdge = applyFilletsToEdge(
    simpLeft,
    'left',
    cf.topLeft ?? 0,
    cf.bottomLeft ?? 0,
    notches,
    simpRight
  );
  const flatRightEdge = applyFilletsToEdge(
    simpRight,
    'right',
    cf.topRight ?? 0,
    cf.bottomRight ?? 0,
    notches,
    simpLeft
  );

  const leftMaxInset = flatLeftEdge.reduce((m, p) => Math.max(m, p.z), 0);
  const rightMaxInset = flatRightEdge.reduce((m, p) => Math.max(m, extrLen - p.z), 0);

  // Check for overlapping mitre/notch cuts across the length
  let minSpan = Infinity;
  for (const p of flatLeftEdge) {
    const span = sampleEdgeZAtS(flatRightEdge, p.s) - p.z;
    if (span < minSpan) minSpan = span;
  }
  if (minSpan < 1) {
    warnings.push(
      `Left and right end cuts overlap (increase Length above ${(leftMaxInset + rightMaxInset + 10).toFixed(
        0
      )} mm or reduce cut angle).`
    );
  }

  // 6. Ears placements in flat-pattern space (anchored to actual cut edge z(s) at ear center!)
  const ears: EarPlacement[] = [];
  const ec = part.earConfig;
  const halfNeck = Math.min(ec.neckWidth / 2, ec.outerRadius - 0.1);
  const circleDx = Math.sqrt(Math.max(0.01, ec.outerRadius * ec.outerRadius - halfNeck * halfNeck));
  const centerOffsetFromEdge = ec.neckLength + circleDx;

  const maxTopFillet = Math.max(cf.topLeft ?? 0, cf.topRight ?? 0);
  const maxBotFillet = Math.max(cf.bottomLeft ?? 0, cf.bottomRight ?? 0);
  const topFlangeFlat = segments[0]?.flatLength ?? developedHeight;
  const botFlangeFlat = segments[segments.length - 1]?.flatLength ?? developedHeight;

  const addEarPair = (edge: 'top' | 'bottom') => {
    let centerY: number;
    if (edge === 'top') {
      const clearTop = Math.max(ec.outerRadius, maxTopFillet + halfNeck + 1);
      centerY = Math.min(clearTop, Math.max(ec.outerRadius, topFlangeFlat - halfNeck - 1));
    } else {
      const clearBot = Math.max(ec.outerRadius, maxBotFillet + halfNeck + 1);
      const fromBot = Math.min(clearBot, Math.max(ec.outerRadius, botFlangeFlat - halfNeck - 1));
      centerY = developedHeight - fromBot;
    }
    const neckTopY = centerY - halfNeck;
    const neckBottomY = centerY + halfNeck;

    const leftEdgeX = sampleEdgeZAtS(flatLeftEdge, centerY);
    const rightEdgeX = sampleEdgeZAtS(flatRightEdge, centerY);

    ears.push({
      side: 'left',
      edge,
      centerX: leftEdgeX - centerOffsetFromEdge,
      centerY,
      outerRadius: ec.outerRadius,
      holeRadius: ec.holeRadius,
      neckTopY,
      neckBottomY,
      neckOuterX: leftEdgeX - ec.neckLength,
      edgeX: leftEdgeX,
    });
    ears.push({
      side: 'right',
      edge,
      centerX: rightEdgeX + centerOffsetFromEdge,
      centerY,
      outerRadius: ec.outerRadius,
      holeRadius: ec.holeRadius,
      neckTopY,
      neckBottomY,
      neckOuterX: rightEdgeX + ec.neckLength,
      edgeX: rightEdgeX,
    });
  };

  if (part.ears === 'top' || part.ears === 'both') {
    if (developedHeight >= ec.outerRadius * 2) {
      addEarPair('top');
    } else {
      warnings.push('Developed flat height is too small for top hanging ears.');
    }
  }
  if (part.ears === 'bottom' || part.ears === 'both') {
    if (developedHeight >= ec.outerRadius * 2) {
      addEarPair('bottom');
    } else {
      warnings.push('Developed flat height is too small for bottom hanging ears.');
    }
  }

  // 7. Integrate exact flat area (including notches & subtracting holes) + ears
  const areaS = Array.from(
    new Set([...flatLeftEdge.map((p) => p.s), ...flatRightEdge.map((p) => p.s)])
  ).sort((a, b) => a - b);
  let blankAreaMm2 = 0;
  for (let i = 0; i < areaS.length - 1; i++) {
    const s0 = areaS[i];
    const s1 = areaS[i + 1];
    const ds = s1 - s0;
    if (ds < 1e-6) continue;
    const sMid = (s0 + s1) * 0.5;
    const w0 = Math.max(0, sampleEdgeZAtS(flatRightEdge, s0 + 1e-5) - sampleEdgeZAtS(flatLeftEdge, s0 + 1e-5));
    const w1 = Math.max(0, sampleEdgeZAtS(flatRightEdge, s1 - 1e-5) - sampleEdgeZAtS(flatLeftEdge, s1 - 1e-5));
    const wMid = Math.max(0, sampleEdgeZAtS(flatRightEdge, sMid) - sampleEdgeZAtS(flatLeftEdge, sMid));
    blankAreaMm2 += ((w0 + 4 * wMid + w1) / 6) * ds;
  }
  const holeAreaMm2 = holes.reduce((acc, h) => {
    const r = h.diameter / 2;
    const c2c = h.slotLength && h.slotLength > h.diameter ? h.slotLength - h.diameter : 0;
    return acc + Math.PI * r * r + h.diameter * c2c;
  }, 0);
  const earSingleArea =
    Math.PI * (ec.outerRadius * ec.outerRadius - ec.holeRadius * ec.holeRadius) +
    ec.neckWidth * ec.neckLength;
  const flatAreaMm2 = Math.max(0, blankAreaMm2 - holeAreaMm2) + ears.length * earSingleArea;
  const volumeM3 = flatAreaMm2 * t * 1e-9;
  const weightKg = volumeM3 * (part.densityKgPerM3 || 2705);

  return {
    segments,
    bends,
    developedHeight,
    extrusionLength: extrLen,
    flatLeftEdge,
    flatRightEdge,
    leftMaxInset,
    rightMaxInset,
    profilePolygon,
    profilePolygonS,
    profileRefChain: refChain,
    profileOppChain: oppChain,
    profileChainS: refS,
    profileRefPolyline: refVertices,
    profileBounds: {
      minX,
      maxX,
      minY,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    },
    ears,
    holes,
    notches,
    flatAreaMm2,
    weightKg,
    warnings,
  };
}
