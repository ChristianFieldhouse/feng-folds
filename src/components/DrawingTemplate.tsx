import type { TitleBlockInfo } from '../types';
import fengLogoUrl from '../assets/feng-logo-000.png';

export function DrawingBorder() {
  // Grid zone labels
  const cols = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const rows = ['1', '2', '3', '4', '5', '6'];
  const innerX = 10;
  const innerY = 10;
  const innerW = 400;
  const innerH = 277;
  return (
    <>
      {/* Outer & Inner Sheet Borders */}
      <rect x={5} y={5} width={410} height={287} fill="none" stroke="#999999" strokeWidth={0.22} />
      <rect x={innerX} y={innerY} width={innerW} height={innerH} fill="none" stroke="#888888" strokeWidth={0.28} />

      {/* Zone Grid Ticks & Labels */}
      {cols.map((label, i) => {
        const xStart = innerX + (innerW / 8) * i;
        const xMid = xStart + innerW / 16;
        return (
          <g key={`col-${label}`}>
            {i > 0 && (
              <>
                <line x1={xStart} y1={5} x2={xStart} y2={10} stroke="#999999" strokeWidth={0.2} />
                <line x1={xStart} y1={287} x2={xStart} y2={292} stroke="#999999" strokeWidth={0.2} />
              </>
            )}
            <text
              x={xMid}
              y={8.4}
              textAnchor="middle"
              fontSize={3.2}
              fontFamily="Arial, Helvetica, sans-serif"
              fill="#333333"
            >
              {label}
            </text>
            <text
              x={xMid}
              y={290.7}
              textAnchor="middle"
              fontSize={3.2}
              fontFamily="Arial, Helvetica, sans-serif"
              fill="#333333"
            >
              {label}
            </text>
          </g>
        );
      })}

      {rows.map((label, i) => {
        const yStart = innerY + (innerH / 6) * i;
        const yMid = yStart + innerH / 12;
        return (
          <g key={`row-${label}`}>
            {i > 0 && (
              <>
                <line x1={5} y1={yStart} x2={10} y2={yStart} stroke="#999999" strokeWidth={0.2} />
                <line x1={410} y1={yStart} x2={415} y2={yStart} stroke="#999999" strokeWidth={0.2} />
              </>
            )}
            <text
              x={7.5}
              y={yMid + 1.1}
              textAnchor="middle"
              fontSize={3.2}
              fontFamily="Arial, Helvetica, sans-serif"
              fill="#333333"
            >
              {label}
            </text>
            <text
              x={412.5}
              y={yMid + 1.1}
              textAnchor="middle"
              fontSize={3.2}
              fontFamily="Arial, Helvetica, sans-serif"
              fill="#333333"
            >
              {label}
            </text>
          </g>
        );
      })}
    </>
  );
}

interface TitleBlockProps {
  titleBlock: TitleBlockInfo;
  material: string;
  finish: string;
  flatAreaMm2?: number;
  surfaceAreaMm2?: number;
  weightKg?: number;
  scale: string;
}

export function DrawingTitleBlock({ titleBlock, material, finish, flatAreaMm2 = 0, surfaceAreaMm2, weightKg, scale }: TitleBlockProps) {
  // Title block anchor (bottom-right)
  const tbX = 265;
  const tbY = 251;
  const tbW = 145;
  const tbH = 36;
  return (
    <>
      {titleBlock.assemblyMarks && (
        <text x={16} y={284} fontFamily="Arial, Helvetica, sans-serif" fontWeight={700} fontSize={3.1} fill="#142b3c">
          ASSEMBLY QTY {titleBlock.assemblyMarks.length} · {titleBlock.assemblyMarks.slice(0,12).join(', ')}
          {titleBlock.assemblyMarks.length>12 ? ` + ${titleBlock.assemblyMarks.length-12} more` : ''}
          {titleBlock.assemblyMarks.length>1 ? ' · TOTAL ACROSS ALL MATCHING MARKS' : ''}
        </text>
      )}
      {/* Both faces of one developed blank, excluding cut edges. */}
      <g transform={`translate(${tbX + 85} ${tbY - 6})`} fontFamily="Arial, Helvetica, sans-serif"
         fontSize={3.2} textAnchor="middle" fill="#111111">
        <rect width={60} height={6} fill="#fff" stroke="#111111" strokeWidth={0.35} />
        <line x1={38} y1={0} x2={38} y2={6} stroke="#111111" strokeWidth={0.35} />
        <text x={19} y={4.15} fontSize={3}>{surfaceAreaMm2 === undefined ? 'Area, both sides (m²)' : 'Surface area (m²)'}</text>
        <text x={49} y={4.15} fontWeight={700}>
          {((surfaceAreaMm2 ?? 2 * flatAreaMm2) / 1_000_000).toFixed(4)}
        </text>
      </g>

      {/* ==================== FENG LTD TITLE BLOCK (Bottom-Right) ==================== */}
      <g>
        <rect x={tbX} y={tbY} width={tbW} height={tbH} fill="#ffffff" stroke="#888888" strokeWidth={0.32} />

        {/* Major vertical column dividers: 40 | 25 | 20 | 60 */}
        <line x1={tbX + 40} y1={tbY} x2={tbX + 40} y2={tbY + tbH} stroke="#888888" strokeWidth={0.24} />
        <line x1={tbX + 65} y1={tbY} x2={tbX + 65} y2={tbY + tbH} stroke="#888888" strokeWidth={0.24} />
        <line x1={tbX + 85} y1={tbY} x2={tbX + 85} y2={tbY + tbH} stroke="#888888" strokeWidth={0.24} />

        {/* ---- Col 1: Logo + Signatures ---- */}
        <image
          href={fengLogoUrl}
          x={tbX + 9}
          y={tbY + 1.0}
          width={22}
          height={11.8}
          preserveAspectRatio="xMidYMid meet"
        />
        <text x={tbX + 20} y={tbY + 13.7} textAnchor="middle" fontSize={1.55} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">
          THIS DRAWING IS THE PROPERTY OF
        </text>
        <text x={tbX + 20} y={tbY + 15.6} textAnchor="middle" fontSize={1.55} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">
          FIELDHOUSE ENGINEERING LTD © 2022
        </text>

        {/* Signatures mini-table (y = tbY+16.8 to tbY+36) */}
        <line x1={tbX} y1={tbY + 16.8} x2={tbX + 40} y2={tbY + 16.8} stroke="#888888" strokeWidth={0.22} />
        <line x1={tbX} y1={tbY + 21.0} x2={tbX + 40} y2={tbY + 21.0} stroke="#888888" strokeWidth={0.2} />
        <line x1={tbX} y1={tbY + 26.0} x2={tbX + 40} y2={tbY + 26.0} stroke="#888888" strokeWidth={0.18} />
        <line x1={tbX} y1={tbY + 31.0} x2={tbX + 40} y2={tbY + 31.0} stroke="#888888" strokeWidth={0.18} />
        <line x1={tbX + 13} y1={tbY + 16.8} x2={tbX + 13} y2={tbY + tbH} stroke="#888888" strokeWidth={0.2} />

        <text x={tbX + 6.5} y={tbY + 19.8} textAnchor="middle" fontSize={2.0} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">NAME</text>
        <text x={tbX + 26.5} y={tbY + 19.8} textAnchor="middle" fontSize={2.0} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">DATE</text>

        {[
          { code: 'DN:', name: titleBlock.drawnBy, y: tbY + 24.4 },
          { code: 'CK:', name: titleBlock.checkedBy, y: tbY + 29.4 },
          { code: 'AP:', name: titleBlock.approvedBy, y: tbY + 34.4 },
        ].map((sig) => (
          <g key={sig.code}>
            <text x={tbX + 1.2} y={sig.y} fontSize={1.9} fontFamily="Arial, Helvetica, sans-serif" fill="#333333">{sig.code}</text>
            <text x={tbX + 8.5} y={sig.y} textAnchor="middle" fontSize={2.0} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">{sig.name}</text>
            <text x={tbX + 26.5} y={sig.y} textAnchor="middle" fontSize={1.85} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">{titleBlock.date}</text>
          </g>
        ))}

        {/* ---- Col 2: Projection symbol + Surface finish + Weight ---- */}
        <line x1={tbX + 40} y1={tbY + 16.8} x2={tbX + 65} y2={tbY + 16.8} stroke="#888888" strokeWidth={0.22} />
        <line x1={tbX + 40} y1={tbY + 31.0} x2={tbX + 65} y2={tbY + 31.0} stroke="#888888" strokeWidth={0.22} />

        {/* Third-angle projection symbol */}
        <g stroke="#666666" strokeWidth={0.2} fill="none">
          {/* Truncated cone */}
          <polygon points={`${tbX + 44.5},${tbY + 6.5} ${tbX + 51.5},${tbY + 5.0} ${tbX + 51.5},${tbY + 11.0} ${tbX + 44.5},${tbY + 9.5}`} />
          {/* Concentric circles */}
          <circle cx={tbX + 57.5} cy={tbY + 8.0} r={3.0} />
          <circle cx={tbX + 57.5} cy={tbY + 8.0} r={1.5} />
          {/* Centerlines */}
          <line x1={tbX + 43.2} y1={tbY + 8.0} x2={tbX + 61.5} y2={tbY + 8.0} strokeDasharray="2,0.8,0.4,0.8" strokeWidth={0.14} />
          <line x1={tbX + 57.5} y1={tbY + 3.8} x2={tbX + 57.5} y2={tbY + 12.2} strokeDasharray="2,0.8,0.4,0.8" strokeWidth={0.14} />
        </g>
        <text x={tbX + 52.5} y={tbY + 15.6} textAnchor="middle" fontSize={1.9} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">
          IF IN DOUBT ASK
        </text>

        <text x={tbX + 52.5} y={tbY + 20.0} textAnchor="middle" fontSize={1.85} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">SURFACE FINISH:</text>
        <text x={tbX + 52.5} y={tbY + 22.6} textAnchor="middle" fontSize={1.9} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">Ra = 1.6µm</text>
        <text x={tbX + 52.5} y={tbY + 26.2} textAnchor="middle" fontSize={1.8} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">CLEAN AND REMOVE</text>
        <text x={tbX + 52.5} y={tbY + 28.6} textAnchor="middle" fontSize={1.8} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">ALL SHARP EDGES</text>

        <text x={tbX + 41.5} y={tbY + 34.4} fontSize={2.1} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          {weightKg !== undefined ? `WEIGHT ${weightKg.toFixed(2)} kg` : 'WEIGHT kg'}
        </text>

        {/* ---- Col 3: Units + Tolerances + Do Not Scale ---- */}
        <line x1={tbX + 65} y1={tbY + 16.8} x2={tbX + 85} y2={tbY + 16.8} stroke="#888888" strokeWidth={0.22} />
        <line x1={tbX + 65} y1={tbY + 31.0} x2={tbX + 85} y2={tbY + 31.0} stroke="#888888" strokeWidth={0.22} />

        <text x={tbX + 75} y={tbY + 6.4} textAnchor="middle" fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">DIMENSIONS IN</text>
        <text x={tbX + 75} y={tbY + 8.7} textAnchor="middle" fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">MILLIMETERS,</text>
        <text x={tbX + 75} y={tbY + 11.0} textAnchor="middle" fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">UNLESS OTHERWISE</text>
        <text x={tbX + 75} y={tbY + 13.3} textAnchor="middle" fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">SPECIFIED</text>

        <text x={tbX + 75} y={tbY + 19.6} textAnchor="middle" fontSize={1.85} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">TOLERANCES:</text>
        <text x={tbX + 74.2} y={tbY + 22.3} textAnchor="end" fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">X:</text>
        <text x={tbX + 75.5} y={tbY + 22.3} textAnchor="start" fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">±0.5</text>
        <text x={tbX + 74.2} y={tbY + 24.7} textAnchor="end" fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">X.X:</text>
        <text x={tbX + 75.5} y={tbY + 24.7} textAnchor="start" fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">±0.2</text>
        <text x={tbX + 74.2} y={tbY + 27.1} textAnchor="end" fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">X.XX:</text>
        <text x={tbX + 75.5} y={tbY + 27.1} textAnchor="start" fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">±0.1</text>
        <text x={tbX + 74.2} y={tbY + 29.5} textAnchor="end" fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">ANGLE:</text>
        <text x={tbX + 75.5} y={tbY + 29.5} textAnchor="start" fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#222222">±0.5°</text>

        <text x={tbX + 75} y={tbY + 34.4} textAnchor="middle" fontSize={2.1} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">DO NOT SCALE</text>

        {/* ---- Col 4: Material, Finish, Title, DWG No, Rev, Sheet/Scale ---- */}
        <line x1={tbX + 85} y1={tbY + 5.2} x2={tbX + tbW} y2={tbY + 5.2} stroke="#888888" strokeWidth={0.22} />
        <line x1={tbX + 85} y1={tbY + 10.4} x2={tbX + tbW} y2={tbY + 10.4} stroke="#888888" strokeWidth={0.22} />
        <line x1={tbX + 85} y1={tbY + 21.0} x2={tbX + tbW} y2={tbY + 21.0} stroke="#888888" strokeWidth={0.22} />
        <line x1={tbX + 85} y1={tbY + 31.0} x2={tbX + tbW} y2={tbY + 31.0} stroke="#888888" strokeWidth={0.22} />
        {/* DWG No / QTY / REV splits */}
        <line x1={tbX + 121} y1={tbY + 21.0} x2={tbX + 121} y2={tbY + 31.0} stroke="#888888" strokeWidth={0.22} />
        <line x1={tbX + 134} y1={tbY + 21.0} x2={tbX + 134} y2={tbY + 31.0} stroke="#888888" strokeWidth={0.22} />
        {/* Sheet / A3 / Scale splits */}
        <line x1={tbX + 113} y1={tbY + 31.0} x2={tbX + 113} y2={tbY + tbH} stroke="#888888" strokeWidth={0.2} />
        <line x1={tbX + 123} y1={tbY + 31.0} x2={tbX + 123} y2={tbY + tbH} stroke="#888888" strokeWidth={0.2} />

        <text x={tbX + 86.2} y={tbY + 3.0} fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#444444">MATERIAL:</text>
        <text x={tbX + 118} y={tbY + 4.1} textAnchor="middle" fontSize={3.6} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          {material}
        </text>

        <text x={tbX + 86.2} y={tbY + 8.1} fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#444444">FINISH:</text>
        <text x={tbX + 118} y={tbY + 9.3} textAnchor="middle" fontSize={3.6} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          {finish}
        </text>

        <text x={tbX + 86.2} y={tbY + 13.0} fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#444444">TITLE:</text>
        <text x={tbX + 115} y={tbY + 17.8} textAnchor="middle" fontSize={Math.min(4.2, 88 / Math.max(1, titleBlock.title.length))} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          {titleBlock.title || 'Untitled Pressing'}
        </text>

        <text x={tbX + 86.2} y={tbY + 23.4} fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#444444">DWG No.</text>
        <text x={tbX + 103} y={tbY + 28.4} textAnchor="middle" fontSize={Math.min(3.4, 52 / Math.max(1, titleBlock.dwgNo.length))} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          {titleBlock.dwgNo}
        </text>

        <text x={tbX + 122.2} y={tbY + 23.4} fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#444444">QTY:</text>
        <text x={tbX + 127.5} y={tbY + 29.0} textAnchor="middle" fontSize={4.4} fontWeight={700} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          {Math.max(1, Math.floor(titleBlock.qty ?? 1))}
        </text>

        <text x={tbX + 135.2} y={tbY + 23.4} fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#444444">REV:</text>
        <text x={tbX + 139.5} y={tbY + 29.0} textAnchor="middle" fontSize={4.6} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          {titleBlock.rev}
        </text>

        <text x={tbX + 99} y={tbY + 34.4} textAnchor="middle" fontSize={2.3} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          SHEET 1 OF 1
        </text>
        <text x={tbX + 118} y={tbY + 34.4} textAnchor="middle" fontSize={2.5} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          A3
        </text>
        <text x={tbX + 134} y={tbY + 34.4} textAnchor="middle" fontSize={2.3} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          SCALE: {scale}
        </text>
      </g>
    </>
  );
}
