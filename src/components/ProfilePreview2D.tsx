import React from 'react';
import { ComputedPressing, PartParams } from '../types';

export const SECTION_COLORS = [
  '#ef4444', // red (matches Adam's Section 1)
  '#22c55e', // green (matches Adam's Section 2)
  '#eab308', // amber/yellow (matches Adam's Section 3)
  '#f97316', // orange (matches Adam's Section 4)
  '#06b6d4', // cyan
  '#a855f7', // purple
  '#ec4899', // pink
  '#3b82f6', // blue
  '#14b8a6', // teal
];

interface ProfilePreview2DProps {
  pressing: ComputedPressing;
  part: PartParams;
  hoveredSection?: number | null;
}

export const ProfilePreview2D: React.FC<ProfilePreview2DProps> = ({
  pressing,
  part,
  hoveredSection,
}) => {
  if (pressing.profilePolygon.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-slate-400">
        Add sections in the table to preview the cross-section.
      </div>
    );
  }

  const b = pressing.profileBounds;
  const pad = Math.max(b.width, b.height) * 0.24 + 14;
  const minX = b.minX - pad;
  const maxX = b.maxX + pad;
  // Flip Y (math Y-up -> SVG Y-down)
  const svgMinY = -b.maxY - pad;
  const svgMaxY = -b.minY + pad;
  const vbW = maxX - minX;
  const vbH = svgMaxY - svgMinY;
  const unitScale = Math.max(vbW, vbH) / 360;

  const profileD =
    pressing.profilePolygon
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${(-p.y).toFixed(2)}`)
      .join(' ') + ' Z';

  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-900/60">
      {/* Subtle legend pill */}
      <div className="pointer-events-none absolute top-2.5 left-3 z-10 flex items-center gap-2 rounded-md border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 text-[11px] text-slate-300 backdrop-blur">
        <span className="font-medium text-slate-100">2D Cross-Section</span>
        <span className="text-slate-500">·</span>
        <span>Coloured line = reference face ({part.thickness} mm thick)</span>
      </div>

      <svg
        viewBox={`${minX.toFixed(2)} ${svgMinY.toFixed(2)} ${vbW.toFixed(2)} ${vbH.toFixed(2)}`}
        className="h-full w-full"
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <pattern
            id="cad-grid"
            width={10}
            height={10}
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 10 0 L 0 0 0 10"
              fill="none"
              stroke="rgba(148,163,184,0.08)"
              strokeWidth={0.35 * unitScale}
            />
          </pattern>
        </defs>
        <rect x={minX} y={svgMinY} width={vbW} height={vbH} fill="url(#cad-grid)" />

        {/* Solid sheet metal profile */}
        <path
          d={profileD}
          fill="#475569"
          stroke="#cbd5e1"
          strokeWidth={0.9 * unitScale}
          strokeLinejoin="round"
        />

        {/* Color-coded reference polyline segments matching Adam's diagram */}
        {pressing.segments.map((seg, i) => {
          const col = SECTION_COLORS[i % SECTION_COLORS.length];
          const isHovered = hoveredSection === i;
          const x1 = seg.refStart.x;
          const y1 = -seg.refStart.y;
          const x2 = seg.refEnd.x;
          const y2 = -seg.refEnd.y;

          // Position length label at segment midpoint, nudged slightly away from crowded bend corners
          const tMid = i === 0 ? 0.36 : i === pressing.segments.length - 1 ? 0.62 : 0.5;
          const mx = x1 + (x2 - x1) * tMid;
          const my = y1 + (y2 - y1) * tMid;
          // Push label out toward reference face side
          const nRefX = -seg.thicknessNormal.x;
          const nRefY = seg.thicknessNormal.y;
          const labelOff = 12 * unitScale;
          const lx = mx + nRefX * labelOff;
          const ly = my + nRefY * labelOff;
          const anchor = nRefX > 0.45 ? 'start' : nRefX < -0.45 ? 'end' : 'middle';

          return (
            <g key={`seg-${i}`}>
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={col}
                strokeWidth={(isHovered ? 3.2 : 1.9) * unitScale}
                strokeLinecap="round"
                opacity={hoveredSection != null && !isHovered ? 0.5 : 1}
              />
              {/* Length badge */}
              <text
                x={lx}
                y={ly}
                textAnchor={anchor}
                dominantBaseline="central"
                fontSize={10 * unitScale}
                fontWeight="600"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                fill={col}
              >
                {seg.length}
              </text>
            </g>
          );
        })}

        {/* Angle annotations at vertices */}
        {pressing.bends.map((bend, i) => {
          const col = SECTION_COLORS[i % SECTION_COLORS.length];
          const vx = bend.vertex.x;
          const vy = -bend.vertex.y;
          const cx = bend.arcCenter.x;
          const cy = -bend.arcCenter.y;
          const dx = vx - cx;
          const dy = vy - cy;
          const d = Math.hypot(dx, dy) || 1;
          // Put UP angles inside near arc center, DOWN angles outside near virtual sharp
          const sign = bend.direction === 'UP' ? -1 : 1;
          const dirX = (dx / d) * sign;
          const dirY = (dy / d) * sign;
          const off = (bend.direction === 'UP' ? 16 : 14) * unitScale;
          const lx = vx + dirX * off;
          const ly = vy + dirY * off;
          const anchor = dirX > 0.35 ? 'start' : dirX < -0.35 ? 'end' : 'middle';

          return (
            <g key={`bend-lbl-${i}`}>
              <circle cx={vx} cy={vy} r={1.8 * unitScale} fill={col} />
              <text
                x={lx}
                y={ly}
                textAnchor={anchor}
                dominantBaseline="central"
                fontSize={8.5 * unitScale}
                fontWeight="600"
                fontFamily="ui-sans-serif, system-ui, sans-serif"
                fill={col}
              >
                {bend.inputAngle}° ({bend.direction} {Math.round(bend.bendAngle * 10) / 10}°)
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
