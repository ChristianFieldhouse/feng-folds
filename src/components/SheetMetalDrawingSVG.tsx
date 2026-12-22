import React, { useMemo } from 'react';
import { Countersink, SheetMetalProject } from '../types';
import { flatCurveToSvgPath } from './SheetMetalFlat2D';
import { SHEET_H, SHEET_W } from './DrawingSheetSVG';
import { computeBendEdgeDimensions } from '../geometry/bendDimensions';
import { DrawingBorder, DrawingTitleBlock } from './DrawingTemplate';

interface SheetMetalDrawingSVGProps {
  project: SheetMetalProject;
  svgRef?: React.RefObject<SVGSVGElement | null>;
}

const STANDARD_SCALES: Array<{ label: string; factor: number }> = [
  { label: '1:1', factor: 1 },
  { label: '1:2', factor: 0.5 },
  { label: '1:2.5', factor: 0.4 },
  { label: '1:4', factor: 0.25 },
  { label: '1:5', factor: 0.2 },
  { label: '1:10', factor: 0.1 },
  { label: '1:20', factor: 0.05 },
];

export function resolveSheetMetalScale(width: number, height: number, edgeThickness = 0): { label: string; factor: number } {
  // Available flat-pattern box on A3 sheet (leaving room for edge-to-bend & overall dims on all 4 sides)
  const availW = 200;
  const availH = edgeThickness > 0 ? 180 : 172;
  height += edgeThickness;
  for (const s of STANDARD_SCALES) {
    if (width * s.factor <= availW && height * s.factor <= availH) {
      return s;
    }
  }
  const fit = Math.min(availW / Math.max(width, 1), availH / Math.max(height, 1));
  const denominator = Math.ceil(1 / fit);
  return { label: `1:${denominator}`, factor: 1 / denominator };
}

/**
 * Projects the 3D B-Rep mesh + feature edges into a clean vector isometric SVG
 * inside a target rectangle (boxX, boxY, boxW, boxH) in A3 sheet mm.
 */
function buildIsometricProjection(
  positions: number[],
  normals: number[],
  indices: number[],
  edgePositions: number[],
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
) {
  // Isometric camera basis (azimuth 35°, elevation 30°)
  const az = (35 * Math.PI) / 180;
  const el = (30 * Math.PI) / 180;
  const ca = Math.cos(az), sa = Math.sin(az);
  const ce = Math.cos(el), se = Math.sin(el);

  // Camera right (rx), up (ry), view/depth (rz pointing toward viewer)
  const rx = [ca, -sa, 0];
  const ry = [-sa * se, -ca * se, ce];
  const rz = [sa * ce, ca * ce, se];

  const proj = (x: number, y: number, z: number): [number, number, number] => [
    x * rx[0] + y * rx[1] + z * rx[2],
    x * ry[0] + y * ry[1] + z * ry[2],
    x * rz[0] + y * rz[1] + z * rz[2],
  ];

  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  const nVerts = positions.length / 3;
  const projVerts = new Float64Array(nVerts * 3);
  for (let i = 0; i < nVerts; i++) {
    const [u, v, d] = proj(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
    projVerts[i * 3] = u;
    projVerts[i * 3 + 1] = v;
    projVerts[i * 3 + 2] = d;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  const spanU = Math.max(maxU - minU, 1);
  const spanV = Math.max(maxV - minV, 1);
  const pad = 6;
  const scale = Math.min((boxW - pad * 2) / spanU, (boxH - pad * 2) / spanV);
  const cx = boxX + boxW * 0.5;
  const cy = boxY + boxH * 0.5;
  const midU = (minU + maxU) * 0.5;
  const midV = (minV + maxV) * 0.5;

  const toSheetX = (u: number) => cx + (u - midU) * scale;
  const toSheetY = (v: number) => cy - (v - midV) * scale;

  // Light direction (top-left-front)
  const lx = 0.45, ly = 0.55, lz = 0.7;

  // Painter's algorithm sorted front-facing triangles (subsampled if huge)
  const tris: Array<{ depth: number; pts: string; shade: number }> = [];
  const nTris = indices.length / 3;
  for (let t = 0; t < nTris; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];

    const u0 = projVerts[i0 * 3], v0 = projVerts[i0 * 3 + 1], d0 = projVerts[i0 * 3 + 2];
    const u1 = projVerts[i1 * 3], v1 = projVerts[i1 * 3 + 1], d1 = projVerts[i1 * 3 + 2];
    const u2 = projVerts[i2 * 3], v2 = projVerts[i2 * 3 + 1], d2 = projVerts[i2 * 3 + 2];

    // Back-face cull in projected 2D space
    const cross2 = (u1 - u0) * (v2 - v0) - (v1 - v0) * (u2 - u0);
    if (cross2 <= 0) continue;

    // Average normal for flat shading
    const nx = (normals[i0 * 3] + normals[i1 * 3] + normals[i2 * 3]) / 3;
    const ny = (normals[i0 * 3 + 1] + normals[i1 * 3 + 1] + normals[i2 * 3 + 1]) / 3;
    const nz = (normals[i0 * 3 + 2] + normals[i1 * 3 + 2] + normals[i2 * 3 + 2]) / 3;
    // Transform normal to view space
    const vnx = nx * rx[0] + ny * rx[1] + nz * rx[2];
    const vny = nx * ry[0] + ny * ry[1] + nz * ry[2];
    const vnz = nx * rz[0] + ny * rz[1] + nz * rz[2];
    const ndotl = Math.max(0.18, Math.min(1, vnx * lx + vny * ly + vnz * lz));
    const gray = Math.round(165 + ndotl * 72);

    tris.push({
      depth: (d0 + d1 + d2) / 3,
      pts: `${toSheetX(u0).toFixed(2)},${toSheetY(v0).toFixed(2)} ${toSheetX(u1).toFixed(2)},${toSheetY(v1).toFixed(2)} ${toSheetX(u2).toFixed(2)},${toSheetY(v2).toFixed(2)}`,
      shade: gray,
    });
  }
  tris.sort((a, b) => a.depth - b.depth);

  // Crisp B-Rep feature edges
  const edgeSegs: string[] = [];
  for (let i = 0; i < edgePositions.length; i += 6) {
    const [u0, v0] = proj(edgePositions[i], edgePositions[i + 1], edgePositions[i + 2]);
    const [u1, v1] = proj(edgePositions[i + 3], edgePositions[i + 4], edgePositions[i + 5]);
    edgeSegs.push(
      `M ${toSheetX(u0).toFixed(2)} ${toSheetY(v0).toFixed(2)} L ${toSheetX(u1).toFixed(2)} ${toSheetY(v1).toFixed(2)}`
    );
  }

  return { tris, edgePath: edgeSegs.join(' ') };
}

export const SheetMetalDrawingSVG: React.FC<SheetMetalDrawingSVGProps> = ({
  project,
  svgRef,
}) => {
  const { part, material, densityKgPerM3, finish, kFactor, titleBlock } = project;
  const { width, height, cutCurves, bends } = part.flat;
  const edgeThickness = bends.length === 0 ? part.thickness : 0;
  const scaleInfo = resolveSheetMetalScale(width, height, edgeThickness);
  const edgeH = edgeThickness * scaleInfo.factor;
  const weightKg = (part.volumeMm3 * 1e-9) * densityKgPerM3;

  // Flat pattern placement (left zone: X 18..268, Y 22..242)
  const flatZoneX = 18;
  const flatZoneY = 22;
  const flatZoneW = 248;
  const flatZoneH = 220;
  const drawW = width * scaleInfo.factor;
  const drawH = height * scaleInfo.factor;
  const flatX = flatZoneX + (flatZoneW - drawW) * 0.5;
  const flatY = flatZoneY + (flatZoneH - drawH - (edgeH > 0 ? 27 + edgeH : 0)) * 0.5;

  // Isometric view box (top right: X 274..406, Y 18..136)
  const isoX = 274;
  const isoY = bends.length ? 18 : 22;
  const isoW = 132;
  const isoH = bends.length ? 116 : 213;

  const iso = useMemo(
    () =>
      buildIsometricProjection(
        part.mesh.positions,
        part.mesh.normals,
        part.mesh.indices,
        part.mesh.edgePositions,
        isoX,
        isoY + 6,
        isoW,
        isoH - 8
      ),
    [part.mesh, isoY, isoH]
  );

  const bendDims = useMemo(() => computeBendEdgeDimensions(part.flat), [part.flat]);
  const bendDimByIndex = useMemo(() => {
    const map = new Map<number, (typeof bendDims)[number]>();
    for (const d of bendDims) map.set(d.bendIndex, d);
    return map;
  }, [bendDims]);

  // Separate staggered lanes for horizontal (right margin) and vertical (top margin) edge-to-bend dims
  const horizDims = bendDims
    .filter((d) => d.orientation === 'horizontal')
    .sort((a, b) => a.distanceMm - b.distanceMm);
  const vertDims = bendDims
    .filter((d) => d.orientation === 'vertical')
    .sort((a, b) => a.distanceMm - b.distanceMm);
  const angledDims = bendDims.filter((d) => d.orientation === 'angled');

  // Helper to convert flat Y-up mm coords to A3 sheet mm coords
  const flatToSheetX = (x: number) => flatX + x * scaleInfo.factor;
  const flatToSheetY = (yUp: number) => flatY + (height - yUp) * scaleInfo.factor;
  const seats = part.flat.countersinks ?? [];
  const groups = new Map<string, Countersink[]>();
  for (const seat of seats) {
    const key = [seat.flange, seat.bore, seat.mouth, seat.angle, seat.farSide].join('/');
    const group = groups.get(key) ?? [];
    group.push(seat);
    groups.set(key, group);
  }
  const callouts = [...groups.values()].map(group => ({
    count: group.length,
    seat: group.reduce((a,b) => a.y > b.y ? a : b),
  })).sort((a,b) => a.seat.x - b.seat.x);

  // Bend table box (middle right: X 274..406, Y 140..238)
  const tblX = 274;
  const tblY = 140;
  const tblW = 132;
  // Many STEP writers split full circles into two semicircles.
  const features = useMemo(() => {
    if (bends.length) return [];
    const rows: { x: number; y: number; diameter?: number }[] = [];
    const circles = new Map<string, number>();
    for (const c of cutCurves) {
      if (c.kind === 'line') {
        for (const [x,y] of [[c.x1!,c.y1!],[c.x2!,c.y2!]]) {
          if (!rows.some(p=>Math.hypot(p.x-x,p.y-y)<0.001)) rows.push({x,y});
        }
      } else if (c.kind === 'circle' || c.kind === 'arc') {
        const x=c.cx!, y=c.cy!, radius=c.r!;
        const key=[x,y,radius].map(v=>v.toFixed(4)).join(',');
        const delta=(c.endAngle!-c.startAngle!)*(c.ccw?1:-1);
        const turn=2*Math.PI;
        const sweep=c.kind==='circle'||Math.abs(delta)>=turn-1e-6 ? turn : (delta+turn)%turn;
        const total=(circles.get(key)??0)+sweep;
        circles.set(key,total);
        if(Math.abs(total-turn)<1e-5) rows.push({x,y,diameter:2*radius});
      }
    }
    return rows;
  },[cutCurves,bends]);

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${SHEET_W} ${SHEET_H}`}
      className="h-auto max-h-full w-full max-w-full bg-white shadow-2xl"
      style={{ aspectRatio: `${SHEET_W} / ${SHEET_H}` }}
    >
      <defs>
        <marker id="sm-arrow-start" viewBox="0 0 10 6" refX="0" refY="3" markerWidth="6" markerHeight="4" orient="auto">
          <path d="M 10 0 L 0 3 L 10 6 Z" fill="#1e293b" />
        </marker>
        <marker id="sm-arrow-end" viewBox="0 0 10 6" refX="10" refY="3" markerWidth="6" markerHeight="4" orient="auto">
          <path d="M 0 0 L 10 3 L 0 6 Z" fill="#1e293b" />
        </marker>
      </defs>

      {/* Sheet background */}
      <rect x={0} y={0} width={SHEET_W} height={SHEET_H} fill="#ffffff" />

      <DrawingBorder />

      {/* ==================== FLAT PATTERN VIEW (LEFT) ==================== */}
      <text x={flatZoneX} y={19} fontSize={3.6} fontWeight={700} fontFamily="sans-serif" fill="#0f172a">
        FLAT PATTERN (SCALE {scaleInfo.label}){bends.length > 0 ? ` — K-FACTOR ${kFactor}` : ''}
      </text>

      <g transform={`translate(${flatX.toFixed(3)}, ${flatY.toFixed(3)}) scale(${scaleInfo.factor.toFixed(6)})`}>
        {/* Cut contours */}
        <g stroke="#0f172a" strokeWidth={0.38 / scaleInfo.factor} fill="none" strokeLinecap="round" strokeLinejoin="round">
          {cutCurves.map((c, idx) => (
            <path key={idx} d={flatCurveToSvgPath(c, height)} />
          ))}
        </g>

        {/* Trimmed bend centerlines + B# tags */}
        {bends.map((b) => {
          const first = b.centerLines[0];
          const mx = first ? (first.x1 + first.x2) * 0.5 : 0;
          const my = first ? height - (first.y1 + first.y2) * 0.5 : 0;
          const fs = 2.6 / scaleInfo.factor;
          return (
            <g key={b.id}>
              {b.centerLines.map((cl, si) => (
                <line
                  key={si}
                  x1={cl.x1}
                  y1={height - cl.y1}
                  x2={cl.x2}
                  y2={height - cl.y2}
                  stroke={b.direction === 'UP' ? '#047857' : '#1d4ed8'}
                  strokeWidth={0.28 / scaleInfo.factor}
                  strokeDasharray={`${2.2 / scaleInfo.factor} ${1.2 / scaleInfo.factor}`}
                />
              ))}
              {first && (
                <g transform={`translate(${mx}, ${my})`}>
                  <rect
                    x={-fs * 1.15}
                    y={-fs * 0.65}
                    width={fs * 2.3}
                    height={fs * 1.3}
                    rx={fs * 0.25}
                    fill="#ffffff"
                    stroke={b.direction === 'UP' ? '#047857' : '#1d4ed8'}
                    strokeWidth={0.2 / scaleInfo.factor}
                  />
                  <text
                    x={0}
                    y={0}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={fs * 0.85}
                    fontWeight={700}
                    fontFamily="monospace"
                    fill={b.direction === 'UP' ? '#047857' : '#1d4ed8'}
                  >
                    B{b.index}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </g>

      {/* Countersinks are drawing annotations, kept separate from cutting contours. */}
      {seats.map((seat,i) => (
        <circle key={i} cx={flatToSheetX(seat.x)} cy={flatToSheetY(seat.y)}
          r={(seat.farSide ? seat.mouth : seat.bore) * scaleInfo.factor / 2}
          fill="none" stroke="#0f172a" strokeWidth={0.36} />
      ))}
      {callouts.map(({seat,count},i) => {
        const x = flatToSheetX(seat.x);
        const top = flatToSheetY(seat.y) - seat.mouth * scaleInfo.factor / 2;
        const labelX = Math.max(46, Math.min(235, x));
        const y = Math.max(31, flatY - 12 - 7 * vertDims.length - 10 * (i % 2));
        const fastener = seat.bore === 17 && seat.mouth === 25 && seat.angle === 90 ? ' M16' : '';
        return <g key={i} fill="#142b3c" fontFamily="Arial, sans-serif" textAnchor="middle">
          <path d={`M${labelX} ${y+6}L${x} ${top-4}V${top}`} fill="none" stroke="#142b3c" strokeWidth={0.26}/>
          <path d={`M${x} ${top}l-0.65 -2.5h1.3Z`}/>
          <text x={labelX} y={y} fontWeight={700} fontSize={3.5}>{`CSK${fastener}  ${count} OFF`}</text>
          <text x={labelX} y={y+4.4} fontSize={2.85}>
            {`Ø${seat.bore} THRU · Ø${seat.mouth} × ${seat.angle}° · ${seat.farSide ? 'FAR' : 'NEAR'} SIDE`}
          </text>
        </g>;
      })}

      {/* Overall X Blank Dimension (bottom of flat pattern) */}
      {drawW > 5 && (
        <g stroke="#1e293b" strokeWidth={0.25} fill="#1e293b">
          <line x1={flatX} y1={flatY + drawH + 1.5} x2={flatX} y2={flatY + drawH + 10} />
          <line x1={flatX + drawW} y1={flatY + drawH + 1.5} x2={flatX + drawW} y2={flatY + drawH + 10} />
          <line
            x1={flatX}
            y1={flatY + drawH + 8}
            x2={flatX + drawW}
            y2={flatY + drawH + 8}
            markerStart="url(#sm-arrow-start)"
            markerEnd="url(#sm-arrow-end)"
          />
          <text
            x={flatX + drawW * 0.5}
            y={flatY + drawH + 6.6}
            textAnchor="middle"
            fontSize={3.1}
            fontWeight={600}
            fontFamily="monospace"
            stroke="none"
          >
            {width.toFixed(1)}
          </text>
        </g>
      )}

      {/* Aligned edge projection. Outside arrows keep thin gauges legible. */}
      {edgeH > 0 && drawW > 0 && (
        <g transform={`translate(${flatX} ${flatY + drawH + 25})`} fontFamily="Arial, sans-serif">
          <text y={-4} fontSize={2.8} fontWeight={700} fill="#334155">EDGE VIEW</text>
          <rect width={drawW} height={edgeH} stroke="#0f172a" strokeWidth={0.32} fill="#f1f5f9" />
          {features.filter(p => !p.diameter && p.x > 0.01 && p.x < width - 0.01).map((p,i) => {
            // Looking from the lower edge, a nearer outline hides this corner.
            const hidden = cutCurves.some(c => {
              if (c.kind !== 'line' || Math.abs(c.x2! - c.x1!) < 1e-6) return false;
              const t = (p.x - c.x1!) / (c.x2! - c.x1!);
              return t >= 0 && t <= 1 && c.y1! + t * (c.y2! - c.y1!) < p.y - 0.001;
            });
            const x = p.x * scaleInfo.factor;
            return <line key={i} x1={x} x2={x} y1={0} y2={edgeH} stroke="#334155"
              strokeWidth={0.2} strokeDasharray={hidden ? '1 0.55' : undefined} />;
          })}
          {features.filter(p => p.diameter).flatMap((p, i) =>
            [-1, 1].map(side => {
              const x = (p.x + side * p.diameter! / 2) * scaleInfo.factor;
              return <line key={i + ':' + side} x1={x} x2={x} y1={0} y2={edgeH}
                stroke="#475569" strokeWidth={0.18} strokeDasharray="1 0.55" />;
            })
          )}
          <g transform={`translate(${drawW} 0)`} fill="#1e293b">
            <path d={`M1 0H11 M1 ${edgeH}H11 M8 -5V${edgeH+5}`} stroke="#1e293b" strokeWidth={0.22} fill="none" />
            <path d={`M8 0l-0.65 -2.5h1.3Z M8 ${edgeH}l-0.65 2.5h1.3Z`} />
            <text x={10} y={-1.4} fontSize={3.2} fontWeight={700}>{Number(edgeThickness.toFixed(3))} mm</text>
          </g>
        </g>
      )}

      {/* Overall Y Blank Dimension (left of flat pattern) */}
      {drawH > 5 && (
        <g stroke="#1e293b" strokeWidth={0.25} fill="#1e293b">
          <line x1={flatX - 1.5} y1={flatY} x2={flatX - 10} y2={flatY} />
          <line x1={flatX - 1.5} y1={flatY + drawH} x2={flatX - 10} y2={flatY + drawH} />
          <line
            x1={flatX - 8}
            y1={flatY}
            x2={flatX - 8}
            y2={flatY + drawH}
            markerStart="url(#sm-arrow-start)"
            markerEnd="url(#sm-arrow-end)"
          />
          <text
            x={flatX - 9.6}
            y={flatY + drawH * 0.5}
            textAnchor="middle"
            fontSize={3.1}
            fontWeight={600}
            fontFamily="monospace"
            stroke="none"
            transform={`rotate(-90, ${flatX - 9.6}, ${flatY + drawH * 0.5})`}
          >
            {height.toFixed(1)}
          </text>
        </g>
      )}

      {/* ==================== BEND-TO-EDGE BACKGAUGE DIMENSIONS ==================== */}
      {/* 1. Horizontal bends dimensioned along right margin from nearest TOP / BOT edge */}
      {horizDims.map((d, laneIdx) => {
        const dimX = flatX + drawW + 7 + laneIdx * 7.5;
        const yEdge = d.edgeRef === 'BOT' ? flatY + drawH : flatY;
        const yBend = flatToSheetY(d.bendPt.y);
        const extStartX = flatToSheetX(d.bendPt.x) + 1.5;
        const midY = (yEdge + yBend) * 0.5;
        return (
          <g key={`hdim-${d.bendId}`} stroke="#b45309" strokeWidth={0.22} fill="#92400e">
            <line x1={flatX + drawW + 1.5} y1={yEdge} x2={dimX + 2} y2={yEdge} strokeOpacity={0.65} />
            <line x1={extStartX} y1={yBend} x2={dimX + 2} y2={yBend} strokeOpacity={0.65} />
            <line
              x1={dimX}
              y1={yEdge}
              x2={dimX}
              y2={yBend}
              markerStart="url(#sm-arrow-start)"
              markerEnd="url(#sm-arrow-end)"
            />
            <text
              x={dimX - 1.3}
              y={midY}
              textAnchor="middle"
              fontSize={2.6}
              fontWeight={700}
              fontFamily="monospace"
              stroke="none"
              transform={`rotate(-90, ${dimX - 1.3}, ${midY})`}
            >
              {d.distanceMm.toFixed(1)}
            </text>
          </g>
        );
      })}

      {/* 2. Vertical bends dimensioned along top margin from nearest LEFT / RIGHT edge */}
      {vertDims.map((d, laneIdx) => {
        const dimY = flatY - 6.5 - laneIdx * 6.5;
        const xEdge = d.edgeRef === 'LEFT' ? flatX : flatX + drawW;
        const xBend = flatToSheetX(d.bendPt.x);
        const extStartY = flatToSheetY(d.bendPt.y) - 1.5;
        const midX = (xEdge + xBend) * 0.5;
        return (
          <g key={`vdim-${d.bendId}`} stroke="#b45309" strokeWidth={0.22} fill="#92400e">
            <line x1={xEdge} y1={flatY - 1.5} x2={xEdge} y2={dimY - 2} strokeOpacity={0.65} />
            <line x1={xBend} y1={extStartY} x2={xBend} y2={dimY - 2} strokeOpacity={0.65} />
            <line
              x1={xEdge}
              y1={dimY}
              x2={xBend}
              y2={dimY}
              markerStart="url(#sm-arrow-start)"
              markerEnd="url(#sm-arrow-end)"
            />
            <text
              x={midX}
              y={dimY - 1.2}
              textAnchor="middle"
              fontSize={2.6}
              fontWeight={700}
              fontFamily="monospace"
              stroke="none"
            >
              {d.distanceMm.toFixed(1)}
            </text>
          </g>
        );
      })}

      {/* 3. Angled bends dimensioned directly perpendicular from bend line to outer sheet edge */}
      {angledDims.map((d) => {
        const x1 = flatToSheetX(d.bendPt.x);
        const y1 = flatToSheetY(d.bendPt.y);
        const x2 = flatToSheetX(d.edgePt.x);
        const y2 = flatToSheetY(d.edgePt.y);
        const mx = (x1 + x2) * 0.5;
        const my = (y1 + y2) * 0.5;
        const label = d.distanceMm.toFixed(1);
        const boxW = label.length * 1.65 + 2.4;
        return (
          <g key={`adim-${d.bendId}`}>
            <line
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="#b45309"
              strokeWidth={0.24}
              markerStart="url(#sm-arrow-start)"
              markerEnd="url(#sm-arrow-end)"
            />
            <rect
              x={mx - boxW * 0.5}
              y={my - 2.1}
              width={boxW}
              height={4.2}
              rx={0.8}
              fill="#ffffff"
              fillOpacity={0.94}
              stroke="#d97706"
              strokeWidth={0.2}
            />
            <text
              x={mx}
              y={my}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={2.5}
              fontWeight={700}
              fontFamily="monospace"
              fill="#92400e"
            >
              {label}
            </text>
          </g>
        );
      })}

      {/* ==================== ISOMETRIC 3D VIEW (TOP RIGHT) ==================== */}
      <g>
        <rect x={isoX} y={isoY} width={isoW} height={isoH} fill="#f8fafc" stroke="#cbd5e1" strokeWidth={0.3} />
        <text x={isoX + 3} y={isoY + 5} fontSize={3.0} fontWeight={700} fontFamily="sans-serif" fill="#334155">
          ISOMETRIC VIEW (NTS)
        </text>
        {iso.tris.map((tr, i) => (
          <polygon
            key={i}
            points={tr.pts}
            fill={`rgb(${tr.shade},${tr.shade + 3},${tr.shade + 8})`}
            stroke={`rgb(${tr.shade},${tr.shade + 3},${tr.shade + 8})`}
            strokeWidth={0.08}
          />
        ))}
        <path d={iso.edgePath} fill="none" stroke="#0f172a" strokeWidth={0.22} strokeLinecap="round" strokeLinejoin="round" />
      </g>

      {/* ==================== BEND TABLE (MIDDLE RIGHT) ==================== */}
      {bends.length > 0 && <g>
        <text x={tblX} y={tblY - 1.5} fontSize={3.2} fontWeight={700} fontFamily="sans-serif" fill="#0f172a">
          BEND TABLE ({bends.length} BENDS · {part.flangeCount} FLANGES)
        </text>
        {/* Header row */}
        <rect x={tblX} y={tblY} width={tblW} height={6} fill="#e2e8f0" stroke="#0f172a" strokeWidth={0.3} />
        <g fontSize={2.35} fontWeight={700} fontFamily="sans-serif" fill="#0f172a">
          <text x={tblX + 2.5} y={tblY + 4.1}>ID</text>
          <text x={tblX + 13} y={tblY + 4.1}>DIR</text>
          <text x={tblX + 30} y={tblY + 4.1}>ANGLE</text>
          <text x={tblX + 51} y={tblY + 4.1}>R</text>
          <text x={tblX + 66} y={tblY + 4.1}>LEN</text>
          <text x={tblX + 86} y={tblY + 4.1}>EDGE DIST</text>
          <text x={tblX + 115} y={tblY + 4.1}>BA</text>
        </g>

        {bends.slice(0, 14).map((b, i) => {
          const ry = tblY + 6 + i * 5.2;
          const bDim = bendDimByIndex.get(b.index);
          return (
            <g key={b.id}>
              <rect
                x={tblX}
                y={ry}
                width={tblW}
                height={5.2}
                fill={i % 2 === 0 ? '#ffffff' : '#f8fafc'}
                stroke="#94a3b8"
                strokeWidth={0.2}
              />
              <g fontSize={2.35} fontFamily="monospace" fill="#0f172a">
                <text x={tblX + 2.5} y={ry + 3.6} fontWeight={700}>B{b.index}</text>
                <text
                  x={tblX + 13}
                  y={ry + 3.6}
                  fontWeight={700}
                  fill={b.direction === 'UP' ? '#047857' : '#1d4ed8'}
                >
                  {b.direction}
                </text>
                <text x={tblX + 30} y={ry + 3.6}>{b.angleDeg.toFixed(1)}°</text>
                <text x={tblX + 51} y={ry + 3.6}>R{b.insideRadius.toFixed(0)}</text>
                <text x={tblX + 66} y={ry + 3.6}>{b.bendLength.toFixed(1)}</text>
                <text x={tblX + 86} y={ry + 3.6} fontWeight={700} fill="#92400e">
                  {bDim ? `${bDim.distanceMm.toFixed(1)} (${bDim.edgeRef})` : '—'}
                </text>
                <text x={tblX + 115} y={ry + 3.6}>{b.bendAllowance.toFixed(1)}</text>
              </g>
            </g>
          );
        })}
      </g>}

      {/* ==================== FABRICATION NOTES (BOTTOM LEFT) ==================== */}
      <g fontSize={2.6} fontFamily="sans-serif" fill="#334155">
        <text x={16} y={258} fontWeight={700} fill="#0f172a">NOTES:</text>
        <text x={16} y={262.5}>1. ALL DIMENSIONS IN MILLIMETERS. DEBURR ALL SHARP EDGES.</text>
        <text x={16} y={266.8}>2. FLAT BLANK: {width.toFixed(1)} × {height.toFixed(1)} mm ({part.thickness.toFixed(2)} mm THICK{bends.length > 0 ? `, K=${kFactor}` : ''}).</text>
        <text x={16} y={271.1}>{bends.length ? '3. GREEN DASHED = BEND UP (TOWARD VIEWER); BLUE DASHED = BEND DOWN.' : '3. SEE FLAT DXF FOR FULL CUT CONTOUR.'}</text>
        <text x={16} y={275.4}>4. ESTIMATED MASS: {weightKg.toFixed(2)} kg ({material} @ {densityKgPerM3} kg/m³).</text>
      </g>

      <DrawingTitleBlock
        titleBlock={{ ...titleBlock, dwgNo: titleBlock.dwgNo || part.dwgNo }}
        material={material}
        finish={finish}
        flatAreaMm2={part.flat.flatAreaMm2}
        weightKg={weightKg}
        scale={scaleInfo.label}
      />
    </svg>
  );
};
