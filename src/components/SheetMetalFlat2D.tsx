import React from 'react';
import { FlatCurve2D, SheetMetalPart } from '../types';

interface SheetMetalFlat2DProps {
  part: SheetMetalPart;
  hoveredBendIndex?: number | null;
  onHoverBend?: (bendIndex: number | null) => void;
}

/**
 * Converts a FlatCurve2D (in Y-up flat mm coords, origin at bottom-left 0..width, 0..height)
 * into an SVG path string in SVG Y-down coords (y_svg = height - y).
 */
export function flatCurveToSvgPath(c: FlatCurve2D, flatHeight: number): string {
  const fy = (y: number) => flatHeight - y;
  if (c.kind === 'line') {
    return `M ${c.x1!.toFixed(3)} ${fy(c.y1!).toFixed(3)} L ${c.x2!.toFixed(3)} ${fy(c.y2!).toFixed(3)}`;
  }
  if (c.kind === 'circle') {
    const cx = c.cx!;
    const cy = fy(c.cy!);
    const r = c.r!;
    return `M ${(cx - r).toFixed(3)} ${cy.toFixed(3)} A ${r.toFixed(3)} ${r.toFixed(3)} 0 1 0 ${(cx + r).toFixed(3)} ${cy.toFixed(3)} A ${r.toFixed(3)} ${r.toFixed(3)} 0 1 0 ${(cx - r).toFixed(3)} ${cy.toFixed(3)} Z`;
  }
  if (c.kind === 'arc') {
    const cx = c.cx!;
    const cy = c.cy!;
    const r = c.r!;
    const sx = cx + r * Math.cos(c.startAngle!);
    const sy = cy + r * Math.sin(c.startAngle!);
    const ex = cx + r * Math.cos(c.endAngle!);
    const ey = cy + r * Math.sin(c.endAngle!);
    const normA = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const span = c.ccw
      ? normA(c.endAngle! - c.startAngle!)
      : normA(c.startAngle! - c.endAngle!);
    const largeArc = span > Math.PI ? 1 : 0;
    // Because Y is flipped (Y-up -> SVG Y-down), CCW in math becomes sweep=0 (CCW in screen coords)
    const sweepFlag = c.ccw ? 0 : 1;
    return `M ${sx.toFixed(3)} ${fy(sy).toFixed(3)} A ${r.toFixed(3)} ${r.toFixed(3)} 0 ${largeArc} ${sweepFlag} ${ex.toFixed(3)} ${fy(ey).toFixed(3)}`;
  }
  if (c.kind === 'polyline' && c.points && c.points.length >= 2) {
    const d = c.points
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(3)} ${fy(p.y).toFixed(3)}`)
      .join(' ');
    return c.closed ? `${d} Z` : d;
  }
  return '';
}

export const SheetMetalFlat2D: React.FC<SheetMetalFlat2DProps> = ({
  part,
  hoveredBendIndex = null,
  onHoverBend,
}) => {
  const { width, height, cutCurves, bends } = part.flat;
  const maxDim = Math.max(width, height, 20);
  const pad = maxDim * 0.14 + 8;
  const u = maxDim / 320;

  return (
    <div className="relative flex h-full w-full items-center justify-center bg-slate-950 p-2">
      <div className="pointer-events-none absolute top-2 left-2.5 flex items-center gap-2">
        <span className="rounded bg-slate-900/80 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 backdrop-blur">
          2D Flat Pattern · {width.toFixed(1)} × {height.toFixed(1)} mm · K={part.kFactor}
        </span>
      </div>

      <svg
        viewBox={`${-pad} ${-pad} ${width + pad * 2} ${height + pad * 2}`}
        className="h-full w-full"
        preserveAspectRatio="xMidYMid meet"
      >
        {/* Subtle bounding box */}
        <rect
          x={0}
          y={0}
          width={width}
          height={height}
          fill="none"
          stroke="#1e293b"
          strokeWidth={0.8 * u}
          strokeDasharray={`${3 * u} ${3 * u}`}
        />

        {/* Cut contours */}
        <g stroke="#e2e8f0" strokeWidth={1.3 * u} fill="none" strokeLinecap="round" strokeLinejoin="round">
          {cutCurves.map((c, idx) => (
            <path key={idx} d={flatCurveToSvgPath(c, height)} />
          ))}
        </g>

        {/* Bend centerlines & callout tags */}
        {bends.map((b) => {
          const isHovered = hoveredBendIndex === b.index;
          const strokeCol = isHovered ? '#fbbf24' : b.direction === 'UP' ? '#34d399' : '#38bdf8';
          const firstSeg = b.centerLines[0];
          const mx = firstSeg ? (firstSeg.x1 + firstSeg.x2) * 0.5 : 0;
          const my = firstSeg ? height - (firstSeg.y1 + firstSeg.y2) * 0.5 : 0;
          return (
            <g
              key={b.id}
              onMouseEnter={() => onHoverBend?.(b.index)}
              onMouseLeave={() => onHoverBend?.(null)}
              className="cursor-pointer"
            >
              {b.centerLines.map((cl, si) => (
                <line
                  key={si}
                  x1={cl.x1}
                  y1={height - cl.y1}
                  x2={cl.x2}
                  y2={height - cl.y2}
                  stroke={strokeCol}
                  strokeWidth={(isHovered ? 2.4 : 1.4) * u}
                  strokeDasharray={`${5 * u} ${3 * u}`}
                />
              ))}
              {firstSeg && (
                <g transform={`translate(${mx}, ${my})`}>
                  <rect
                    x={-10 * u}
                    y={-5.5 * u}
                    width={20 * u}
                    height={11 * u}
                    rx={2.5 * u}
                    fill="#0f172a"
                    fillOpacity={0.9}
                    stroke={strokeCol}
                    strokeWidth={0.8 * u}
                  />
                  <text
                    x={0}
                    y={0}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={7.2 * u}
                    fontWeight={700}
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fill={strokeCol}
                  >
                    B{b.index}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};
