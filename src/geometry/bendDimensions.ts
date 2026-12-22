import { FlatCurve2D, Point2D, SheetMetalBend, SheetMetalFlatPattern } from '../types';

export interface BendEdgeDimension {
  bendIndex: number;
  bendId: string;
  orientation: 'horizontal' | 'vertical' | 'angled';
  /** Distance from the bend centerline to the nearest outer sheet edge (mm) */
  distanceMm: number;
  /** Which reference edge was measured (for Bend Table clarity) */
  edgeRef: 'TOP' | 'BOT' | 'LEFT' | 'RIGHT' | 'EDGE';
  /** Bend centerline anchor point in flat Y-up mm coords */
  bendPt: Point2D;
  /** Target outer edge point in flat Y-up mm coords */
  edgePt: Point2D;
  /** Bend centerline extent [min, max] along bend axis (for clean extension lines) */
  bendSpanMin: Point2D;
  bendSpanMax: Point2D;
}

interface Seg2D {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function flattenCutCurvesToSegments(curves: FlatCurve2D[]): Seg2D[] {
  const segs: Seg2D[] = [];
  const normA = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);

  for (const c of curves) {
    if (c.kind === 'line') {
      segs.push({ x1: c.x1!, y1: c.y1!, x2: c.x2!, y2: c.y2! });
    } else if (c.kind === 'circle') {
      const steps = 32;
      for (let i = 0; i < steps; i++) {
        const a0 = (i / steps) * 2 * Math.PI;
        const a1 = ((i + 1) / steps) * 2 * Math.PI;
        segs.push({
          x1: c.cx! + c.r! * Math.cos(a0),
          y1: c.cy! + c.r! * Math.sin(a0),
          x2: c.cx! + c.r! * Math.cos(a1),
          y2: c.cy! + c.r! * Math.sin(a1),
        });
      }
    } else if (c.kind === 'arc') {
      const steps = 24;
      const span = c.ccw
        ? normA(c.endAngle! - c.startAngle!)
        : -normA(c.startAngle! - c.endAngle!);
      for (let i = 0; i < steps; i++) {
        const a0 = c.startAngle! + (span * i) / steps;
        const a1 = c.startAngle! + (span * (i + 1)) / steps;
        segs.push({
          x1: c.cx! + c.r! * Math.cos(a0),
          y1: c.cy! + c.r! * Math.sin(a0),
          x2: c.cx! + c.r! * Math.cos(a1),
          y2: c.cy! + c.r! * Math.sin(a1),
        });
      }
    } else if (c.kind === 'polyline' && c.points && c.points.length >= 2) {
      for (let i = 0; i < c.points.length - 1; i++) {
        segs.push({
          x1: c.points[i].x,
          y1: c.points[i].y,
          x2: c.points[i + 1].x,
          y2: c.points[i + 1].y,
        });
      }
      if (c.closed) {
        const first = c.points[0];
        const last = c.points[c.points.length - 1];
        segs.push({ x1: last.x, y1: last.y, x2: first.x, y2: first.y });
      }
    }
  }
  return segs;
}

/**
 * Casts a ray from (ox, oy) in unit direction (dx, dy) and returns the FARTHEST positive
 * intersection distance t > 0.5 mm against all cut segments (farthest hit = outer sheet perimeter,
 * automatically skipping over inner holes/cutouts!).
 */
function raycastFarthestHit(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  segs: Seg2D[]
): number | null {
  let maxT = -1;
  for (const s of segs) {
    const sx = s.x2 - s.x1;
    const sy = s.y2 - s.y1;
    const denom = dx * sy - dy * sx;
    if (Math.abs(denom) < 1e-9) continue;
    const qpx = s.x1 - ox;
    const qpy = s.y1 - oy;
    const t = (qpx * sy - qpy * sx) / denom;
    const u = (qpx * dy - qpy * dx) / denom;
    if (t > 0.5 && u >= -1e-4 && u <= 1 + 1e-4) {
      if (t > maxT) maxT = t;
    }
  }
  return maxT > 0 ? maxT : null;
}

function getBendGeometry(b: SheetMetalBend) {
  if (b.centerLines.length === 0) return null;
  // Pick longest centerline segment for direction
  let longest = b.centerLines[0];
  let bestLen = 0;
  for (const cl of b.centerLines) {
    const l = Math.hypot(cl.x2 - cl.x1, cl.y2 - cl.y1);
    if (l > bestLen) {
      bestLen = l;
      longest = cl;
    }
  }
  if (bestLen < 1e-4) return null;
  const ux = (longest.x2 - longest.x1) / bestLen;
  const uy = (longest.y2 - longest.y1) / bestLen;

  // Compute full span across all split segments along u
  let minT = Infinity;
  let maxT = -Infinity;
  const ox = longest.x1;
  const oy = longest.y1;
  for (const cl of b.centerLines) {
    for (const [px, py] of [
      [cl.x1, cl.y1],
      [cl.x2, cl.y2],
    ]) {
      const t = (px - ox) * ux + (py - oy) * uy;
      if (t < minT) minT = t;
      if (t > maxT) maxT = t;
    }
  }
  const midT = (minT + maxT) * 0.5;
  return {
    ux,
    uy,
    nx: -uy,
    ny: ux,
    mid: { x: ox + midT * ux, y: oy + midT * uy },
    spanMin: { x: ox + minT * ux, y: oy + minT * uy },
    spanMax: { x: ox + maxT * ux, y: oy + maxT * uy },
  };
}

/**
 * Computes press-brake backgauge dimensions (bend centerline to nearest outer sheet edge)
 * for every bend in a general 2D flat pattern (horizontal, vertical, and angled bends).
 */
export function computeBendEdgeDimensions(flat: SheetMetalFlatPattern): BendEdgeDimension[] {
  const segs = flattenCutCurvesToSegments(flat.cutCurves);
  const dims: BendEdgeDimension[] = [];

  for (const b of flat.bends) {
    const g = getBendGeometry(b);
    if (!g) continue;

    const isHorizontal = Math.abs(g.uy) < 0.035;
    const isVertical = Math.abs(g.ux) < 0.035;

    if (isHorizontal) {
      const yBend = g.mid.y;
      const distBot = yBend;
      const distTop = flat.height - yBend;
      const useBot = distBot <= distTop;
      const dist = Math.round((useBot ? distBot : distTop) * 10) / 10;
      dims.push({
        bendIndex: b.index,
        bendId: b.id,
        orientation: 'horizontal',
        distanceMm: dist,
        edgeRef: useBot ? 'BOT' : 'TOP',
        bendPt: { x: Math.max(g.spanMin.x, g.spanMax.x), y: yBend },
        edgePt: { x: flat.width, y: useBot ? 0 : flat.height },
        bendSpanMin: g.spanMin,
        bendSpanMax: g.spanMax,
      });
    } else if (isVertical) {
      const xBend = g.mid.x;
      const distLeft = xBend;
      const distRight = flat.width - xBend;
      const useLeft = distLeft <= distRight;
      const dist = Math.round((useLeft ? distLeft : distRight) * 10) / 10;
      dims.push({
        bendIndex: b.index,
        bendId: b.id,
        orientation: 'vertical',
        distanceMm: dist,
        edgeRef: useLeft ? 'LEFT' : 'RIGHT',
        bendPt: { x: xBend, y: Math.max(g.spanMin.y, g.spanMax.y) },
        edgePt: { x: useLeft ? 0 : flat.width, y: flat.height },
        bendSpanMin: g.spanMin,
        bendSpanMax: g.spanMax,
      });
    } else {
      // Angled bend: ray-cast perpendicular to bend line on both sides (+n and -n)
      // Sample at midpoint (and 35% / 65% fallback) to find outer sheet perimeter on each side
      const samplePts: Point2D[] = [
        g.mid,
        {
          x: g.spanMin.x + (g.spanMax.x - g.spanMin.x) * 0.35,
          y: g.spanMin.y + (g.spanMax.y - g.spanMin.y) * 0.35,
        },
        {
          x: g.spanMin.x + (g.spanMax.x - g.spanMin.x) * 0.65,
          y: g.spanMin.y + (g.spanMax.y - g.spanMin.y) * 0.65,
        },
      ];

      let bestPos: { pt: Point2D; dist: number } | null = null;
      let bestNeg: { pt: Point2D; dist: number } | null = null;
      for (const sp of samplePts) {
        const dPos = raycastFarthestHit(sp.x, sp.y, g.nx, g.ny, segs);
        if (dPos !== null && (!bestPos || dPos > bestPos.dist)) {
          bestPos = { pt: sp, dist: dPos };
        }
        const dNeg = raycastFarthestHit(sp.x, sp.y, -g.nx, -g.ny, segs);
        if (dNeg !== null && (!bestNeg || dNeg > bestNeg.dist)) {
          bestNeg = { pt: sp, dist: dNeg };
        }
      }

      // Choose the shorter flange side (the press-brake backgauge side)
      let chosenSide: 1 | -1 = 1;
      let chosenPt = g.mid;
      let chosenDist = 0;

      if (bestPos && bestNeg) {
        if (bestPos.dist <= bestNeg.dist) {
          chosenSide = 1;
          chosenPt = bestPos.pt;
          chosenDist = bestPos.dist;
        } else {
          chosenSide = -1;
          chosenPt = bestNeg.pt;
          chosenDist = bestNeg.dist;
        }
      } else if (bestPos) {
        chosenSide = 1;
        chosenPt = bestPos.pt;
        chosenDist = bestPos.dist;
      } else if (bestNeg) {
        chosenSide = -1;
        chosenPt = bestNeg.pt;
        chosenDist = bestNeg.dist;
      }

      if (chosenDist > 0.5) {
        dims.push({
          bendIndex: b.index,
          bendId: b.id,
          orientation: 'angled',
          distanceMm: Math.round(chosenDist * 10) / 10,
          edgeRef: 'EDGE',
          bendPt: chosenPt,
          edgePt: {
            x: chosenPt.x + chosenSide * g.nx * chosenDist,
            y: chosenPt.y + chosenSide * g.ny * chosenDist,
          },
          bendSpanMin: g.spanMin,
          bendSpanMax: g.spanMax,
        });
      }
    }
  }

  return dims;
}
