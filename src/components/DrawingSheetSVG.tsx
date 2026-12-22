import React, { useRef, useState } from 'react';
import {
  ComputedBend,
  ComputedPressing,
  EarPlacement,
  EndCutMode,
  FlatHole,
  LayoutOverrides,
  PressingProject,
} from '../types';
import { formatAngleNumber, sampleEdgeZAtS } from '../geometry/sheetMetal';
import fengLogoUrl from '../assets/feng-logo-000.png';

interface DrawingSheetSVGProps {
  project: PressingProject;
  pressing: ComputedPressing;
  svgRef?: React.RefObject<SVGSVGElement | null>;
  interactive?: boolean;
  onLayoutChange?: (next: LayoutOverrides) => void;
}

// A3 Landscape in millimeters
export const SHEET_W = 420;
export const SHEET_H = 297;

const STANDARD_SCALES: Array<{ label: string; factor: number }> = [
  { label: '1:1', factor: 1 },
  { label: '1:2', factor: 0.5 },
  { label: '1:2.5', factor: 0.4 },
  { label: '1:4', factor: 0.25 },
  { label: '1:5', factor: 0.2 },
  { label: '1:10', factor: 0.1 },
  { label: '1:20', factor: 0.05 },
];

function endCutBadgeText(mode: EndCutMode, angleDeg: number): string {
  const a = formatAngleNumber(angleDeg);
  if (mode === 'mitre-ext') return `${a}° EXT MITRE`;
  if (mode === 'mitre-int') return `${a}° INT MITRE`;
  if (mode === 'flat-bevel') return `${a}° FLAT CUT`;
  return '';
}

interface HoleRowSummary {
  s: number;
  diameter: number;
  cskDiameter?: number;
  cskAngle?: number;
  holes: FlatHole[];
  isRepeatPattern: boolean;
  pitch?: number;
}

/**
 * Groups holes into horizontal rows (same developed s within 0.5 mm)
 * and detects whether each row is a pure equal-pitch repeat pattern (>= 3 holes).
 */
function analyzeHoleRows(holes: FlatHole[]): HoleRowSummary[] {
  if (holes.length === 0) return [];
  const rows: HoleRowSummary[] = [];
  const sorted = holes.slice().sort((a, b) => (Math.abs(a.s - b.s) > 0.5 ? a.s - b.s : a.z - b.z));

  for (const h of sorted) {
    const match = rows.find(
      (r) =>
        Math.abs(r.s - h.s) <= 0.5 &&
        Math.abs(r.diameter - h.diameter) <= 0.1 &&
        Math.abs((r.cskDiameter ?? 0) - (h.cskDiameter ?? 0)) <= 0.2
    );
    if (match) {
      match.holes.push(h);
    } else {
      rows.push({
        s: h.s,
        diameter: h.diameter,
        cskDiameter: h.cskDiameter,
        cskAngle: h.cskAngle,
        holes: [h],
        isRepeatPattern: false,
      });
    }
  }

  for (const r of rows) {
    r.holes.sort((a, b) => a.z - b.z);
    if (r.holes.length >= 3) {
      const pitches: number[] = [];
      for (let i = 1; i < r.holes.length; i++) {
        pitches.push(r.holes[i].z - r.holes[i - 1].z);
      }
      const avg = pitches.reduce((a, b) => a + b, 0) / pitches.length;
      if (avg > 1 && pitches.every((p) => Math.abs(p - avg) <= 0.6)) {
        r.isRepeatPattern = true;
        r.pitch = avg;
      }
    }
  }
  return rows;
}

/**
 * Checks whether a horizontal broken view at scale `sc` can be used WITHOUT hiding
 * any non-repeating feature (notches, mitres, or irregular/non-repeat holes).
 */
function canBreakSafelyAtScale(
  pressing: ComputedPressing,
  sc: number,
  leftPanelW: number,
  rightPanelW: number
): boolean {
  if (pressing.holes.length === 0) return true;
  const rows = analyzeHoleRows(pressing.holes);
  // Every row must be a pure repeat pattern AND its first/last holes must sit cleanly inside panels 1 & 3
  for (const r of rows) {
    if (!r.isRepeatPattern) return false;
    const radMm = ((r.cskDiameter ?? r.diameter) / 2) * sc;
    const firstZ = r.holes[0].z;
    const lastZ = r.holes[r.holes.length - 1].z;
    if (firstZ * sc + radMm + 2.5 > leftPanelW) return false;
    if ((pressing.extrusionLength - lastZ) * sc + radMm + 2.5 > rightPanelW) return false;
  }
  return true;
}

export function resolveDrawingScale(
  project: PressingProject,
  pressing: ComputedPressing
): { label: string; factor: number } {
  if (project.drawing.scaleMode !== 'auto') {
    const found = STANDARD_SCALES.find((s) => s.label === project.drawing.scaleMode);
    if (found) return found;
  }

  const maxH = 180; // mm vertical allowance for flat pattern + dims
  const maxProfileW = 115; // mm horizontal allowance for profile view
  const hasEndInset = pressing.leftMaxInset > 0.5 || pressing.rightMaxInset > 0.5;

  for (const s of STANDARD_SCALES) {
    const flatH = pressing.developedHeight * s.factor;
    const flatW = pressing.extrusionLength * s.factor;
    const profW = pressing.profileBounds.width * s.factor;
    const profH = pressing.profileBounds.height * s.factor;

    const leftPanelW = hasEndInset ? Math.max(36, (pressing.leftMaxInset + 10) * s.factor) : 36;
    const rightPanelW = hasEndInset ? Math.max(36, (pressing.rightMaxInset + 10) * s.factor) : 36;
    const canBreakHere =
      project.drawing.breakLongView &&
      leftPanelW + rightPanelW + 64 <= 198 &&
      canBreakSafelyAtScale(pressing, s.factor, leftPanelW, rightPanelW);
    const maxFlatW = canBreakHere ? 9999 : 210;

    if (flatH <= maxH && profH <= maxH && profW <= maxProfileW && flatW <= maxFlatW) {
      return s;
    }
  }
  return STANDARD_SCALES[STANDARD_SCALES.length - 1];
}

function fmt1(v: number): string {
  return (Math.round(v * 10) / 10).toFixed(1);
}

/**
 * Generates an SVG path for a vertical zigzag break line from yTop to yBottom at xCenter.
 */
function buildBreakLinePath(xCenter: number, yTop: number, yBottom: number): string {
  const h = yBottom - yTop;
  const mid = yTop + h * 0.48;
  const zigH = Math.min(7, Math.max(3.5, h * 0.06));
  const zigW = 2.4;
  return [
    `M ${xCenter.toFixed(2)} ${(yTop - 3).toFixed(2)}`,
    `L ${xCenter.toFixed(2)} ${(mid - zigH).toFixed(2)}`,
    `L ${(xCenter + zigW).toFixed(2)} ${(mid - zigH * 0.4).toFixed(2)}`,
    `L ${(xCenter - zigW).toFixed(2)} ${(mid + zigH * 0.4).toFixed(2)}`,
    `L ${xCenter.toFixed(2)} ${(mid + zigH).toFixed(2)}`,
    `L ${xCenter.toFixed(2)} ${(yBottom + 3).toFixed(2)}`,
  ].join(' ');
}

/**
 * Arrowhead polygon pointing from (x2,y2) toward (x1,y1) with tip at (x1,y1).
 */
function arrowPoints(x1: number, y1: number, x2: number, y2: number, len = 2.6, halfW = 0.7): string {
  const dx = x1 - x2;
  const dy = y1 - y2;
  const d = Math.hypot(dx, dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  const px = -uy;
  const py = ux;
  const bx = x1 - ux * len;
  const by = y1 - uy * len;
  return [
    `${x1.toFixed(2)},${y1.toFixed(2)}`,
    `${(bx + px * halfW).toFixed(2)},${(by + py * halfW).toFixed(2)}`,
    `${(bx - px * halfW).toFixed(2)},${(by - py * halfW).toFixed(2)}`,
  ].join(' ');
}

type DragTarget =
  | { kind: 'profile'; startClientX: number; startClientY: number; origX: number; origY: number }
  | { kind: 'flat'; startClientX: number; startClientY: number; origX: number; origY: number }
  | { kind: 'bendDim'; bendIdx: number; startClientX: number; origOffset: number }
  | { kind: 'totalHeight'; startClientX: number; origOffset: number }
  | { kind: 'totalWidth'; startClientY: number; origOffset: number };

export const DrawingSheetSVG: React.FC<DrawingSheetSVGProps> = ({
  project,
  pressing,
  svgRef,
  interactive = true,
  onLayoutChange,
}) => {
  const internalRef = useRef<SVGSVGElement | null>(null);
  const activeSvgRef = svgRef ?? internalRef;
  const [drag, setDrag] = useState<DragTarget | null>(null);

  const scaleObj = resolveDrawingScale(project, pressing);
  const sc = scaleObj.factor;
  const layout = project.layout;

  // Determine if flat pattern uses horizontal double-break view
  const rawFlatW = pressing.extrusionLength * sc;
  const flatH = pressing.developedHeight * sc;
  const leftEndCut: EndCutMode = project.part.leftEndCut ?? 'square';
  const rightEndCut: EndCutMode = project.part.rightEndCut ?? 'square';
  const hasLeftMitre = leftEndCut !== 'square';
  const hasRightMitre = rightEndCut !== 'square';
  const hasLeftInset = pressing.leftMaxInset > 0.5;
  const hasRightInset = pressing.rightMaxInset > 0.5;

  const gapW = 5.5;
  const minLeftPanelW = hasLeftInset ? Math.max(36, (pressing.leftMaxInset + 10) * sc) : 36;
  const minRightPanelW = hasRightInset ? Math.max(36, (pressing.rightMaxInset + 10) * sc) : 36;
  const minCenterPanelW = 48;
  const targetBrokenW = Math.max(168, minLeftPanelW + minRightPanelW + minCenterPanelW + gapW * 2);

  // Use broken view only if raw width exceeds target AND no non-repeat features (notches/mitres/holes) are hidden!
  const middleStraightSpanMm = pressing.extrusionLength - pressing.leftMaxInset - pressing.rightMaxInset;
  const useBreak =
    project.drawing.breakLongView &&
    rawFlatW > targetBrokenW + 10 &&
    targetBrokenW <= 198 &&
    middleStraightSpanMm * sc > minCenterPanelW + 24 &&
    canBreakSafelyAtScale(pressing, sc, minLeftPanelW, minRightPanelW);

  const renderedFlatW = useBreak ? targetBrokenW : rawFlatW;
  const leftPanelW = useBreak ? minLeftPanelW : renderedFlatW;
  const rightPanelW = useBreak ? minRightPanelW : 0;
  const centerPanelW = useBreak ? renderedFlatW - leftPanelW - rightPanelW - gapW * 2 : 0;

  // Map a part-space Z coordinate on the left or right end to sheet X mm
  const mapLeftZ = (zMm: number) => flatX + zMm * sc;
  const mapRightZ = (zMm: number) =>
    useBreak
      ? flatX + renderedFlatW - (pressing.extrusionLength - zMm) * sc
      : flatX + zMm * sc;

  // Determine whether we should show an additional zoomed-in broken Bend Detail view
  // (when main unbroken view had to shrink to <= 1:5 to fit all holes/features without hiding them)
  const showBendDetail =
    !useBreak &&
    pressing.bends.length > 0 &&
    (sc <= 0.2 ||
      pressing.bends.some(
        (b) => Math.min(b.flatCenterFromTop, b.flatCenterFromBottom) * sc < 4.5
      ));

  const detailScaleObj = (() => {
    const maxDetailH = 104; // fits cleanly in lower A3 half above revisions & title block
    for (const s of STANDARD_SCALES) {
      if (pressing.developedHeight * s.factor <= maxDetailH && s.factor > sc) {
        return s;
      }
    }
    return { label: '1:2', factor: 0.5 };
  })();

  // Base view positions on A3 sheet (safe drawing area: x 14..406, y 14..245)
  const profW = pressing.profileBounds.width * sc;
  const profH = pressing.profileBounds.height * sc;

  const baseProfileX = Math.max(24, 78 - profW / 2);
  const baseProfileY = showBendDetail
    ? Math.max(24, 52 - profH / 2)
    : Math.max(36, 118 - profH / 2);
  const profileX = baseProfileX + layout.profileOffsetX;
  const profileY = baseProfileY + layout.profileOffsetY;

  const baseFlatX = Math.max(168, 266 - renderedFlatW / 2);
  const baseFlatY = showBendDetail
    ? Math.max(22, 50 - flatH / 2)
    : Math.max(36, 128 - flatH / 2);
  const flatX = baseFlatX + layout.flatOffsetX;
  const flatY = baseFlatY + layout.flatOffsetY;

  // Convert client pixel delta to SVG millimeter delta (exact regardless of letterbox/zoom)
  const clientDeltaToMm = (dxPx: number, dyPx: number) => {
    const el = activeSvgRef.current;
    if (!el) return { dx: 0, dy: 0 };
    const ctm = el.getScreenCTM();
    if (ctm && ctm.a !== 0 && ctm.d !== 0) {
      return {
        dx: dxPx / ctm.a,
        dy: dyPx / ctm.d,
      };
    }
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return { dx: 0, dy: 0 };
    return {
      dx: (dxPx / rect.width) * SHEET_W,
      dy: (dyPx / rect.height) * SHEET_H,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drag || !onLayoutChange) return;
    e.preventDefault();
    if (drag.kind === 'profile') {
      const { dx, dy } = clientDeltaToMm(e.clientX - drag.startClientX, e.clientY - drag.startClientY);
      onLayoutChange({
        ...layout,
        profileOffsetX: Math.round((drag.origX + dx) * 2) / 2,
        profileOffsetY: Math.round((drag.origY + dy) * 2) / 2,
      });
    } else if (drag.kind === 'flat') {
      const { dx, dy } = clientDeltaToMm(e.clientX - drag.startClientX, e.clientY - drag.startClientY);
      onLayoutChange({
        ...layout,
        flatOffsetX: Math.round((drag.origX + dx) * 2) / 2,
        flatOffsetY: Math.round((drag.origY + dy) * 2) / 2,
      });
    } else if (drag.kind === 'bendDim') {
      const { dx } = clientDeltaToMm(e.clientX - drag.startClientX, 0);
      onLayoutChange({
        ...layout,
        bendDimOffsets: {
          ...layout.bendDimOffsets,
          [drag.bendIdx]: Math.round((drag.origOffset + dx) * 2) / 2,
        },
      });
    } else if (drag.kind === 'totalHeight') {
      const { dx } = clientDeltaToMm(e.clientX - drag.startClientX, 0);
      onLayoutChange({
        ...layout,
        totalHeightDimOffset: Math.round((drag.origOffset + dx) * 2) / 2,
      });
    } else if (drag.kind === 'totalWidth') {
      const { dy } = clientDeltaToMm(0, e.clientY - drag.startClientY);
      onLayoutChange({
        ...layout,
        totalWidthDimOffset: Math.round((drag.origOffset + dy) * 2) / 2,
      });
    }
  };

  const handlePointerUp = () => {
    if (drag) setDrag(null);
  };

  // Helper to map 2D profile math coords (Y-up) into sheet mm coords (Y-down)
  const mapProf = (x: number, y: number) => ({
    x: profileX + (x - pressing.profileBounds.minX) * sc,
    y: profileY + (pressing.profileBounds.maxY - y) * sc,
  });

  const profilePathD =
    pressing.profilePolygon.length > 0
      ? pressing.profilePolygon
          .map((p, idx) => {
            const pt = mapProf(p.x, p.y);
            return `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`;
          })
          .join(' ') + ' Z'
      : '';

  // Helper to build ear SVG contour on flat pattern (anchored to actual cut edge z(s))
  const renderEar = (ear: EarPlacement, key: string) => {
    const edgeSheetX = ear.side === 'left' ? mapLeftZ(ear.edgeX) : mapRightZ(ear.edgeX);
    const sign = ear.side === 'left' ? -1 : 1;
    const rOut = ear.outerRadius * sc;
    const rHole = ear.holeRadius * sc;
    const neckLen = project.part.earConfig.neckLength * sc;
    const halfNeck = (project.part.earConfig.neckWidth / 2) * sc;
    const circleDx = Math.sqrt(Math.max(0.01, rOut * rOut - halfNeck * halfNeck));
    const cx = edgeSheetX + sign * (neckLen + circleDx);
    const cy = flatY + ear.centerY * sc;
    const neckX = edgeSheetX + sign * neckLen;
    const yTop = cy - halfNeck;
    const yBot = cy + halfNeck;

    const sweep = ear.side === 'left' ? 0 : 1;
    const earOuterPath = [
      `M ${edgeSheetX.toFixed(2)} ${yTop.toFixed(2)}`,
      `L ${neckX.toFixed(2)} ${yTop.toFixed(2)}`,
      `A ${rOut.toFixed(2)} ${rOut.toFixed(2)} 0 1 ${sweep} ${neckX.toFixed(2)} ${yBot.toFixed(2)}`,
      `L ${edgeSheetX.toFixed(2)} ${yBot.toFixed(2)}`,
    ].join(' ');

    const crossExt = rOut + 1.4;

    return (
      <g key={key}>
        <line
          x1={edgeSheetX}
          y1={yTop + 0.15}
          x2={edgeSheetX}
          y2={yBot - 0.15}
          stroke="#ffffff"
          strokeWidth={0.55}
        />
        <path d={earOuterPath} fill="none" stroke="#111111" strokeWidth={0.3} />
        <circle cx={cx} cy={cy} r={rHole} fill="none" stroke="#111111" strokeWidth={0.28} />
        <line
          x1={cx - crossExt}
          y1={cy}
          x2={cx + crossExt}
          y2={cy}
          stroke="#666666"
          strokeWidth={0.14}
        />
        <line
          x1={cx}
          y1={cy - crossExt}
          x2={cx}
          y2={cy + crossExt}
          stroke="#666666"
          strokeWidth={0.14}
        />
      </g>
    );
  };

  // Compute bend dimension placements without overlapping
  interface BendDimSpec {
    bend: ComputedBend;
    anchor: 'top' | 'bottom';
    valueMm: number;
    yStart: number; // sheet mm
    yEnd: number;   // sheet mm
    defaultDimX: number; // sheet mm
    isInside: boolean;
  }

  const bendDimSpecs: BendDimSpec[] = [];
  const topAnchored: ComputedBend[] = [];
  const botAnchored: ComputedBend[] = [];

  for (const b of pressing.bends) {
    let anchor: 'top' | 'bottom' = 'top';
    if (project.drawing.bendDimMode === 'fromTop') {
      anchor = 'top';
    } else if (project.drawing.bendDimMode === 'fromBottom') {
      anchor = 'bottom';
    } else {
      anchor = b.flatCenterFromTop <= b.flatCenterFromBottom ? 'top' : 'bottom';
    }
    if (anchor === 'top') topAnchored.push(b);
    else botAnchored.push(b);
  }

  // Sort top-anchored nearest-to-top first; bottom-anchored nearest-to-bottom first
  topAnchored.sort((a, b) => a.flatCenterFromTop - b.flatCenterFromTop);
  botAnchored.sort((a, b) => a.flatCenterFromBottom - b.flatCenterFromBottom);

  // Place closest top bend inside left panel when square & un-notched, or outside left when recessed
  topAnchored.forEach((b, rank) => {
    const canPlaceInside = !hasLeftInset && rank === 0 && leftPanelW >= 24;
    const defaultDimX = canPlaceInside ? flatX + 10.5 : flatX - 11 - rank * 11;
    bendDimSpecs.push({
      bend: b,
      anchor: 'top',
      valueMm: b.flatCenterFromTop,
      yStart: flatY,
      yEnd: flatY + b.flatCenterFromTop * sc,
      defaultDimX,
      isInside: canPlaceInside,
    });
  });

  botAnchored.forEach((b, rank) => {
    const canPlaceInside = !hasLeftInset && rank === 0 && leftPanelW >= 24;
    const outsideRank = !hasLeftInset && leftPanelW >= 24 ? rank - 1 : rank;
    const defaultDimX = canPlaceInside ? flatX + 14.5 : flatX - 11 - outsideRank * 11;
    bendDimSpecs.push({
      bend: b,
      anchor: 'bottom',
      valueMm: b.flatCenterFromBottom,
      yStart: flatY + flatH,
      yEnd: flatY + b.flatCenterFromTop * sc,
      defaultDimX,
      isInside: canPlaceInside,
    });
  });

  // Render a vertical dimension line with ISO/BS 8888 thin continuous extension lines
  // anchored to the exact edge/fold-line X coordinates at y1 and y2 (supports recessed mitred ends!)
  const renderVerticalDim = (
    key: string,
    y1: number,
    y2: number,
    dimX: number,
    anchorX1: number,
    anchorX2: number,
    text: string,
    onPointerDown?: (e: React.PointerEvent) => void,
    preferBottomTail = false
  ) => {
    const topY = Math.min(y1, y2);
    const botY = Math.max(y1, y2);
    const span = botY - topY;
    const extDir1 = dimX >= anchorX1 ? 1 : -1;
    const extDir2 = dimX >= anchorX2 ? 1 : -1;
    const labelDir = dimX >= (anchorX1 + anchorX2) / 2 ? 1 : -1;

    // If span is tight or preferBottomTail, put text cleanly beside a short leader tail
    const isTight = span < 12;
    const textX = dimX + (labelDir > 0 ? 1.2 : 0);
    const textY = isTight
      ? botY + 3.2
      : preferBottomTail
        ? botY - 1.2
        : (topY + botY) / 2 + 1.2;

    return (
      <g
        key={key}
        className={interactive && onPointerDown ? 'cursor-ew-resize group' : undefined}
        onPointerDown={onPointerDown}
      >
        {/* Invisible wider hit target for easy dragging */}
        {interactive && onPointerDown && (
          <rect
            x={dimX - 4}
            y={topY - 2}
            width={8}
            height={Math.max(span + 6, 12)}
            fill="transparent"
          />
        )}
        {/* Thin continuous ISO extension lines from actual feature/fold endpoints to dim line */}
        {Math.abs(dimX - anchorX1) > 1.8 && (
          <line
            x1={anchorX1 + extDir1 * 1.4}
            y1={y1}
            x2={dimX + extDir1 * 2.0}
            y2={y1}
            stroke="#222222"
            strokeWidth={0.18}
          />
        )}
        {Math.abs(dimX - anchorX2) > 1.8 && (
          <line
            x1={anchorX2 + extDir2 * 1.4}
            y1={y2}
            x2={dimX + extDir2 * 2.0}
            y2={y2}
            stroke="#222222"
            strokeWidth={0.18}
          />
        )}
        {/* Dimension line */}
        <line
          x1={dimX}
          y1={topY}
          x2={dimX}
          y2={botY}
          stroke="#222222"
          strokeWidth={0.2}
          className={interactive ? 'group-hover:stroke-blue-600' : undefined}
        />
        {/* Arrows */}
        {span >= 6 ? (
          <>
            <polygon points={arrowPoints(dimX, topY, dimX, botY)} fill="#222222" />
            <polygon points={arrowPoints(dimX, botY, dimX, topY)} fill="#222222" />
          </>
        ) : (
          <>
            <line x1={dimX} y1={topY - 4} x2={dimX} y2={topY} stroke="#222222" strokeWidth={0.2} />
            <line x1={dimX} y1={botY} x2={dimX} y2={botY + 4} stroke="#222222" strokeWidth={0.2} />
            <polygon points={arrowPoints(dimX, topY, dimX, topY - 4)} fill="#222222" />
            <polygon points={arrowPoints(dimX, botY, dimX, botY + 4)} fill="#222222" />
          </>
        )}
        {/* Label with white halo so it never clashes with grid/lines */}
        {preferBottomTail && !isTight ? (
          <>
            <line
              x1={dimX}
              y1={botY}
              x2={dimX + 10.5}
              y2={botY}
              stroke="#222222"
              strokeWidth={0.18}
            />
            <text
              x={dimX + 5.5}
              y={botY - 1.0}
              textAnchor="middle"
              fontSize={3.4}
              fontFamily="Arial, Helvetica, sans-serif"
              fill="#111111"
            >
              {text}
            </text>
          </>
        ) : (
          <>
            <rect
              x={(labelDir > 0 ? textX : dimX - 5.2) - 0.6}
              y={textY - 3.0}
              width={Math.max(9.8, text.length * 2.1)}
              height={3.6}
              fill="#ffffff"
            />
            <text
              x={labelDir > 0 ? textX + 4.4 : dimX}
              y={textY}
              textAnchor="middle"
              fontSize={3.4}
              fontFamily="Arial, Helvetica, sans-serif"
              fill="#111111"
            >
              {text}
            </text>
          </>
        )}
      </g>
    );
  };

  // Total Height dimension X (right of flat pattern)
  const totalHeightDimX = flatX + renderedFlatW + 16 + layout.totalHeightDimOffset;
  // Total Width dimension Y (below flat pattern)
  const totalWidthDimY = flatY + flatH + 18 + layout.totalWidthDimOffset;

  // Profile thickness dimension on Section 1
  const renderThicknessDim = () => {
    if (pressing.segments.length === 0) return null;
    const s0 = pressing.segments[0];
    const midRef = {
      x: (s0.refStraightStart.x + s0.refStraightEnd.x) / 2,
      y: (s0.refStraightStart.y + s0.refStraightEnd.y) / 2,
    };
    const midOpp = {
      x: (s0.oppStraightStart.x + s0.oppStraightEnd.x) / 2,
      y: (s0.oppStraightStart.y + s0.oppStraightEnd.y) / 2,
    };
    const pRef = mapProf(midRef.x, midRef.y);
    const pOpp = mapProf(midOpp.x, midOpp.y);
    const leftX = Math.min(pRef.x, pOpp.x);
    const rightX = Math.max(pRef.x, pOpp.x);
    const y = (pRef.y + pOpp.y) / 2;
    const leaderEnd = rightX + 16;

    return (
      <g>
        {/* Left & right arrows pointing inward onto the thickness */}
        <line x1={leftX - 5} y1={y} x2={leftX} y2={y} stroke="#222222" strokeWidth={0.2} />
        <polygon points={arrowPoints(leftX, y, leftX - 5, y, 2.2, 0.6)} fill="#222222" />
        <line x1={rightX} y1={y} x2={leaderEnd} y2={y} stroke="#222222" strokeWidth={0.2} />
        <polygon points={arrowPoints(rightX, y, leaderEnd, y, 2.2, 0.6)} fill="#222222" />
        {/* Short vertical extension ticks */}
        <line x1={leftX} y1={y - 5} x2={leftX} y2={y + 2} stroke="#222222" strokeWidth={0.16} />
        <line x1={rightX} y1={y - 5} x2={rightX} y2={y + 2} stroke="#222222" strokeWidth={0.16} />
        <text
          x={rightX + 9}
          y={y - 1.1}
          textAnchor="middle"
          fontSize={3.4}
          fontFamily="Arial, Helvetica, sans-serif"
          fill="#111111"
        >
          {fmt1(project.part.thickness)}
        </text>
      </g>
    );
  };

  // Optional profile segment length & angle annotations
  const renderProfileDimensions = () => {
    if (!project.drawing.showProfileDimensions || pressing.segments.length === 0) return null;
    return (
      <g>
        {pressing.segments.map((seg, i) => {
          const p1 = mapProf(seg.refStart.x, seg.refStart.y);
          const p2 = mapProf(seg.refEnd.x, seg.refEnd.y);
          const mx = (p1.x + p2.x) / 2;
          const my = (p1.y + p2.y) / 2;
          // Push label away from solid sheet (toward reference face normal)
          const nRefSvgX = -seg.thicknessNormal.x;
          const nRefSvgY = seg.thicknessNormal.y; // flipped Y
          const off = 5.5;
          const lx = mx + nRefSvgX * off;
          const ly = my + nRefSvgY * off;
          const segAngleDeg = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;
          const readableAngle =
            segAngleDeg > 90 || segAngleDeg < -90 ? segAngleDeg + 180 : segAngleDeg;
          return (
            <g key={`pdim-${i}`}>
              <text
                x={lx}
                y={ly}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={2.9}
                fontFamily="Arial, Helvetica, sans-serif"
                fill="#1d4ed8"
                transform={`rotate(${readableAngle.toFixed(1)} ${lx.toFixed(2)} ${ly.toFixed(2)})`}
              >
                {fmt1(seg.length)}
              </text>
            </g>
          );
        })}
        {pressing.bends.map((b, i) => {
          const pv = mapProf(b.vertex.x, b.vertex.y);
          const pc = mapProf(b.arcCenter.x, b.arcCenter.y);
          const dx = pv.x - pc.x;
          const dy = pv.y - pc.y;
          const d = Math.hypot(dx, dy) || 1;
          const lx = pv.x + (dx / d) * 6.5;
          const ly = pv.y + (dy / d) * 6.5;
          return (
            <text
              key={`pang-${i}`}
              x={lx}
              y={ly}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={2.6}
              fontFamily="Arial, Helvetica, sans-serif"
              fill="#b45309"
            >
              {b.inputAngle}°
            </text>
          );
        })}
      </g>
    );
  };

  // Flat pattern outline (supports both square & exact mitred end contours, broken or unbroken)
  const renderFlatPatternGeometry = () => {
    if (pressing.developedHeight <= 0 || pressing.flatLeftEdge.length === 0) return null;

    const leftPts = pressing.flatLeftEdge;
    const rightPts = pressing.flatRightEdge;
    const leftEdgePath = leftPts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapLeftZ(p.z).toFixed(2)} ${(flatY + p.s * sc).toFixed(2)}`)
      .join(' ');
    const rightEdgePath = rightPts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapRightZ(p.z).toFixed(2)} ${(flatY + p.s * sc).toFixed(2)}`)
      .join(' ');

    const topLeftX = mapLeftZ(leftPts[0].z);
    const topRightX = mapRightZ(rightPts[0].z);
    const botLeftX = mapLeftZ(leftPts[leftPts.length - 1].z);
    const botRightX = mapRightZ(rightPts[rightPts.length - 1].z);

    // Optional top-edge length dimension & mitre callouts when ends are mitred
    const topSpanMm = rightPts[0].z - leftPts[0].z;
    const showTopSpanDim = (hasLeftMitre || hasRightMitre) && Math.abs(topSpanMm - pressing.extrusionLength) > 0.5 && topSpanMm > 1;
    const topDimY = flatY - 9.5;

    const renderMitreNotes = () => {
      if (!hasLeftMitre && !hasRightMitre) return null;
      return (
        <g>
          {showTopSpanDim && (
            <g>
              <line x1={topLeftX} y1={flatY - 1.2} x2={topLeftX} y2={topDimY - 2} stroke="#222222" strokeWidth={0.18} />
              <line x1={topRightX} y1={flatY - 1.2} x2={topRightX} y2={topDimY - 2} stroke="#222222" strokeWidth={0.18} />
              <line x1={topLeftX} y1={topDimY} x2={topRightX} y2={topDimY} stroke="#222222" strokeWidth={0.2} />
              <polygon points={arrowPoints(topLeftX, topDimY, topRightX, topDimY)} fill="#222222" />
              <polygon points={arrowPoints(topRightX, topDimY, topLeftX, topDimY)} fill="#222222" />
              <text
                x={(topLeftX + topRightX) / 2}
                y={topDimY - 1.2}
                textAnchor="middle"
                fontSize={3.3}
                fontFamily="Arial, Helvetica, sans-serif"
                fill="#111111"
              >
                {fmt1(topSpanMm)}
              </text>
            </g>
          )}
          {hasLeftMitre && (
            <text
              x={topLeftX <= flatX + 4 ? flatX + 2.2 : flatX + 1.5}
              y={flatY - 2.6}
              textAnchor="start"
              fontSize={2.7}
              fontWeight="bold"
              fontFamily="Arial, Helvetica, sans-serif"
              fill="#333333"
            >
              {endCutBadgeText(leftEndCut, project.part.endCutAngle)}
            </text>
          )}
          {hasRightMitre && (
            <text
              x={topRightX >= flatX + renderedFlatW - 4 ? flatX + renderedFlatW - 2.4 : flatX + renderedFlatW - 1.5}
              y={flatY - 2.6}
              textAnchor="end"
              fontSize={2.7}
              fontWeight="bold"
              fontFamily="Arial, Helvetica, sans-serif"
              fill="#333333"
            >
              {endCutBadgeText(rightEndCut, project.part.endCutAngle)}
            </text>
          )}
        </g>
      );
    };

    if (!useBreak) {
      return (
        <g>
          <line x1={topLeftX} y1={flatY} x2={topRightX} y2={flatY} stroke="#111111" strokeWidth={0.32} />
          <line x1={botLeftX} y1={flatY + flatH} x2={botRightX} y2={flatY + flatH} stroke="#111111" strokeWidth={0.32} />
          <path d={leftEdgePath} fill="none" stroke="#111111" strokeWidth={0.32} />
          <path d={rightEdgePath} fill="none" stroke="#111111" strokeWidth={0.32} />

          {pressing.bends.map((b) => {
            const by = flatY + b.flatCenterFromTop * sc;
            const bxL = mapLeftZ(sampleEdgeZAtS(leftPts, b.flatCenterFromTop));
            const bxR = mapRightZ(sampleEdgeZAtS(rightPts, b.flatCenterFromTop));
            return (
              <g key={`bend-${b.index}`}>
                {bxR > bxL + 0.5 && (
                  <line
                    x1={bxL}
                    y1={by}
                    x2={bxR}
                    y2={by}
                    stroke="#333333"
                    strokeWidth={0.18}
                    strokeDasharray="2.5,1.3"
                  />
                )}
                {project.drawing.showBendNotes && !showBendDetail && bxR > bxL + 12 && (
                  <text
                    x={(bxL + bxR) / 2}
                    y={by - 1.4}
                    textAnchor="middle"
                    fontSize={3.5}
                    fontFamily="Arial, Helvetica, sans-serif"
                    fill="#111111"
                  >
                    {b.callout}
                  </text>
                )}
              </g>
            );
          })}
          {renderMitreNotes()}
        </g>
      );
    }

    // 3-panel double broken view (preserves full left & right mitred contours cleanly!)
    const p1x1 = flatX + leftPanelW;
    const p2x0 = p1x1 + gapW;
    const p2x1 = p2x0 + centerPanelW;
    const p3x0 = p2x1 + gapW;

    return (
      <g>
        {/* Top edges across 3 panels */}
        <line x1={topLeftX} y1={flatY} x2={p1x1} y2={flatY} stroke="#111111" strokeWidth={0.32} />
        <line x1={p2x0} y1={flatY} x2={p2x1} y2={flatY} stroke="#111111" strokeWidth={0.32} />
        <line x1={p3x0} y1={flatY} x2={topRightX} y2={flatY} stroke="#111111" strokeWidth={0.32} />

        {/* Bottom edges across 3 panels */}
        <line x1={botLeftX} y1={flatY + flatH} x2={p1x1} y2={flatY + flatH} stroke="#111111" strokeWidth={0.32} />
        <line x1={p2x0} y1={flatY + flatH} x2={p2x1} y2={flatY + flatH} stroke="#111111" strokeWidth={0.32} />
        <line x1={p3x0} y1={flatY + flatH} x2={botRightX} y2={flatY + flatH} stroke="#111111" strokeWidth={0.32} />

        {/* Outer left & right contours (square or mitred) */}
        <path d={leftEdgePath} fill="none" stroke="#111111" strokeWidth={0.32} />
        <path d={rightEdgePath} fill="none" stroke="#111111" strokeWidth={0.32} />

        {/* Vertical zigzag break lines */}
        {[p1x1, p2x0, p2x1, p3x0].map((bx, idx) => (
          <path
            key={`brk-${idx}`}
            d={buildBreakLinePath(bx, flatY, flatY + flatH)}
            fill="none"
            stroke="#111111"
            strokeWidth={0.22}
          />
        ))}

        {/* Bend centerlines trimmed to mitred contours + centered callout on middle panel */}
        {pressing.bends.map((b) => {
          const by = flatY + b.flatCenterFromTop * sc;
          const bxL = mapLeftZ(sampleEdgeZAtS(leftPts, b.flatCenterFromTop));
          const bxR = mapRightZ(sampleEdgeZAtS(rightPts, b.flatCenterFromTop));
          return (
            <g key={`bend-${b.index}`}>
              {p1x1 > bxL + 0.5 && (
                <line x1={bxL} y1={by} x2={p1x1} y2={by} stroke="#333333" strokeWidth={0.18} strokeDasharray="2.5,1.3" />
              )}
              <line x1={p2x0} y1={by} x2={p2x1} y2={by} stroke="#333333" strokeWidth={0.18} strokeDasharray="2.5,1.3" />
              {bxR > p3x0 + 0.5 && (
                <line x1={p3x0} y1={by} x2={bxR} y2={by} stroke="#333333" strokeWidth={0.18} strokeDasharray="2.5,1.3" />
              )}
              {project.drawing.showBendNotes && (
                <text
                  x={(p2x0 + p2x1) / 2}
                  y={by - 1.4}
                  textAnchor="middle"
                  fontSize={3.6}
                  fontFamily="Arial, Helvetica, sans-serif"
                  fill="#111111"
                >
                  {b.callout}
                </text>
              )}
            </g>
          );
        })}
        {renderMitreNotes()}
      </g>
    );
  };

  // Grid zone labels
  const cols = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const rows = ['1', '2', '3', '4', '5', '6'];
  const innerX = 10;
  const innerY = 10;
  const innerW = 400;
  const innerH = 277;

  // Title block anchor (bottom-right)
  const tbX = 265;
  const tbY = 251;
  const tbW = 145;
  const tbH = 36;

  // Revisions table anchor (bottom-left)
  const revRows = project.titleBlock.revisions.length > 0 ? project.titleBlock.revisions : [
    { zone: '', rev: project.titleBlock.rev || '1', description: 'FIRST RELEASE', date: project.titleBlock.date, approved: project.titleBlock.approvedBy },
  ];
  const revRowH = 4.6;
  const revH = 4.5 + 4.5 + revRows.length * revRowH;
  const revY = 287 - revH;
  const revX = 10;
  const revW = 160;

  // Helper to render a circular hole or obround slotted hole at true geometric scale with proportional centerlines
  const renderHoleShape = (
    h: (typeof pressing.holes)[number],
    hx: number,
    hy: number,
    scale: number,
    key: string
  ) => {
    const rThru = Math.max(0.15, (h.diameter / 2) * scale);
    const rCsk = h.cskDiameter ? Math.max(rThru + 0.18, (h.cskDiameter / 2) * scale) : null;
    const isSlot = Boolean(h.slotLength && h.slotLength > h.diameter + 0.1);
    const strokeW = rThru < 0.6 ? 0.18 : 0.26;
    const outerR = rCsk ?? rThru;
    const crossExt = outerR + Math.min(1.4, Math.max(0.45, outerR * 0.75));

    if (isSlot) {
      const half = Math.max(0.05, ((h.slotLength! - h.diameter) / 2) * scale);
      const ang = h.slotAngle ?? 0;
      const stadiumD = (r: number) =>
        `M ${(-half).toFixed(3)} ${(-r).toFixed(3)} L ${half.toFixed(3)} ${(-r).toFixed(3)} A ${r.toFixed(3)} ${r.toFixed(3)} 0 0 1 ${half.toFixed(3)} ${r.toFixed(3)} L ${(-half).toFixed(3)} ${r.toFixed(3)} A ${r.toFixed(3)} ${r.toFixed(3)} 0 0 1 ${(-half).toFixed(3)} ${(-r).toFixed(3)} Z`;
      return (
        <g key={key} transform={`translate(${hx.toFixed(3)} ${hy.toFixed(3)}) rotate(${ang})`}>
          <path d={stadiumD(rThru)} fill="none" stroke="#111111" strokeWidth={strokeW} />
          {rCsk && <path d={stadiumD(rCsk)} fill="none" stroke="#333333" strokeWidth={0.14} />}
          <line x1={-(half + crossExt)} y1={0} x2={half + crossExt} y2={0} stroke="#666666" strokeWidth={0.1} />
          <line x1={-half} y1={-crossExt} x2={-half} y2={crossExt} stroke="#666666" strokeWidth={0.1} />
          <line x1={half} y1={-crossExt} x2={half} y2={crossExt} stroke="#666666" strokeWidth={0.1} />
        </g>
      );
    }

    return (
      <g key={key}>
        <circle cx={hx} cy={hy} r={rThru} fill="none" stroke="#111111" strokeWidth={strokeW} />
        {rCsk && (
          <circle cx={hx} cy={hy} r={rCsk} fill="none" stroke="#333333" strokeWidth={0.14} />
        )}
        <line x1={hx - crossExt} y1={hy} x2={hx + crossExt} y2={hy} stroke="#666666" strokeWidth={0.1} />
        <line x1={hx} y1={hy - crossExt} x2={hx} y2={hy + crossExt} stroke="#666666" strokeWidth={0.1} />
      </g>
    );
  };

  // Render fixing holes & slots visually (with optional countersink rings & crosshairs; exact coords live in DXF)
  const renderHoles = () => {
    return (
      <g>
        {pressing.holes.map((h) => {
          let hx: number | null = null;
          if (!useBreak) {
            hx = flatX + h.z * sc;
          } else {
            if (h.z * sc < leftPanelW - 1.5) hx = mapLeftZ(h.z);
            else if ((pressing.extrusionLength - h.z) * sc < rightPanelW - 1.5) hx = mapRightZ(h.z);
          }
          if (hx === null) return null;
          const hy = flatY + h.s * sc;
          return renderHoleShape(h, hx, hy, sc, h.id);
        })}
      </g>
    );
  };

  // Additional Zoomed-In Broken Bend Detail View (for long sheets where main view is <= 1:5)
  const renderZoomedBendDetail = () => {
    if (!showBendDetail || pressing.developedHeight <= 0 || pressing.flatLeftEdge.length === 0) {
      return null;
    }

    const dsc = detailScaleObj.factor;
    const dH = pressing.developedHeight * dsc;
    const dGap = 6.0;
    const dLeftPanelW = Math.max(46, Math.min(115, (pressing.leftMaxInset + 14) * dsc));
    const dRightPanelW = Math.max(46, Math.min(115, (pressing.rightMaxInset + 14) * dsc));
    const dTotalW = dLeftPanelW + dRightPanelW + dGap;
    // Center cleanly in lower half of A3 sheet (above Revisions & Title Block, y ~ 120..225)
    const dX = Math.max(48, Math.min(260 - dTotalW / 2, 208 - dTotalW / 2));
    const dY = Math.max(flatY + flatH + 26, 118);

    const p1x0 = dX;
    const p1x1 = dX + dLeftPanelW;
    const p2x0 = p1x1 + dGap;
    const p2x1 = p2x0 + dRightPanelW;

    const dMapLeftZ = (zMm: number) => p1x0 + zMm * dsc;
    const dMapRightZ = (zMm: number) => p2x1 - (pressing.extrusionLength - zMm) * dsc;

    const leftPts = pressing.flatLeftEdge;
    const rightPts = pressing.flatRightEdge;
    const leftEdgePath = leftPts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${dMapLeftZ(p.z).toFixed(2)} ${(dY + p.s * dsc).toFixed(2)}`)
      .join(' ');
    const rightEdgePath = rightPts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${dMapRightZ(p.z).toFixed(2)} ${(dY + p.s * dsc).toFixed(2)}`)
      .join(' ');

    const dTopLeftX = dMapLeftZ(leftPts[0].z);
    const dTopRightX = dMapRightZ(rightPts[0].z);
    const dBotLeftX = dMapLeftZ(leftPts[leftPts.length - 1].z);
    const dBotRightX = dMapRightZ(rightPts[rightPts.length - 1].z);

    // Bend dimensions on detail view (outside left, witness lines reaching exact left edge/fold!)
    const dTopBends = pressing.bends
      .filter((b) =>
        project.drawing.bendDimMode === 'fromTop'
          ? true
          : project.drawing.bendDimMode === 'fromBottom'
            ? false
            : b.flatCenterFromTop <= b.flatCenterFromBottom
      )
      .sort((a, b) => a.flatCenterFromTop - b.flatCenterFromTop);
    const dBotBends = pressing.bends
      .filter((b) => !dTopBends.includes(b))
      .sort((a, b) => a.flatCenterFromBottom - b.flatCenterFromBottom);

    const ec = project.part.earConfig;
    const halfN = Math.min(ec.neckWidth / 2, ec.outerRadius - 0.1);
    const earOutD =
      (ec.neckLength + Math.sqrt(Math.max(0.01, ec.outerRadius * ec.outerRadius - halfN * halfN)) + ec.outerRadius) * dsc;
    const hasEar = (side: 'left' | 'right', edge: 'top' | 'bottom') =>
      pressing.ears.some((e) => e.side === side && e.edge === edge);

    const dTopLeftAnchor = dTopLeftX - (hasEar('left', 'top') ? earOutD + 0.5 : 0);
    const dBotLeftAnchor = dBotLeftX - (hasEar('left', 'bottom') ? earOutD + 0.5 : 0);
    const dTopRightAnchor = dTopRightX + (hasEar('right', 'top') ? earOutD + 0.5 : 0);
    const dBotRightAnchor = dBotRightX + (hasEar('right', 'bottom') ? earOutD + 0.5 : 0);

    return (
      <g>
        {/* Top & bottom edges of left and right broken panels */}
        <line x1={dTopLeftX} y1={dY} x2={p1x1} y2={dY} stroke="#111111" strokeWidth={0.34} />
        <line x1={dBotLeftX} y1={dY + dH} x2={p1x1} y2={dY + dH} stroke="#111111" strokeWidth={0.34} />
        <line x1={p2x0} y1={dY} x2={dTopRightX} y2={dY} stroke="#111111" strokeWidth={0.34} />
        <line x1={p2x0} y1={dY + dH} x2={dBotRightX} y2={dY + dH} stroke="#111111" strokeWidth={0.34} />

        {/* Exact left & right outer contours (including 45° mitres & end notches!) */}
        <path d={leftEdgePath} fill="none" stroke="#111111" strokeWidth={0.34} />
        <path d={rightEdgePath} fill="none" stroke="#111111" strokeWidth={0.34} />

        {/* Zigzag break lines */}
        <path d={buildBreakLinePath(p1x1, dY, dY + dH)} fill="none" stroke="#111111" strokeWidth={0.24} />
        <path d={buildBreakLinePath(p2x0, dY, dY + dH)} fill="none" stroke="#111111" strokeWidth={0.24} />

        {/* Holes & slots that fall within the left or right broken panels (authentic broken view!) */}
        {pressing.holes.map((h) => {
          let hx: number | null = null;
          if (h.z * dsc < dLeftPanelW - 2) {
            hx = dMapLeftZ(h.z);
          } else if ((pressing.extrusionLength - h.z) * dsc < dRightPanelW - 2) {
            hx = dMapRightZ(h.z);
          }
          if (hx === null) return null;
          const hy = dY + h.s * dsc;
          return renderHoleShape(h, hx, hy, dsc, `dhole-${h.id}`);
        })}

        {/* Hanging ears anchored to exact left & right edges (including mitred ends!) */}
        {pressing.ears.map((ear, idx) => {
          const edgeSheetX = ear.side === 'left' ? dMapLeftZ(ear.edgeX) : dMapRightZ(ear.edgeX);
          const sign = ear.side === 'left' ? -1 : 1;
          const rOut = ear.outerRadius * dsc;
          const rHole = ear.holeRadius * dsc;
          const neckLen = project.part.earConfig.neckLength * dsc;
          const halfNeck = (project.part.earConfig.neckWidth / 2) * dsc;
          const circleDx = Math.sqrt(Math.max(0.01, rOut * rOut - halfNeck * halfNeck));
          const cx = edgeSheetX + sign * (neckLen + circleDx);
          const cy = dY + ear.centerY * dsc;
          const neckX = edgeSheetX + sign * neckLen;
          const yTop = cy - halfNeck;
          const yBot = cy + halfNeck;
          const sweep = ear.side === 'left' ? 0 : 1;
          const earPath = [
            `M ${edgeSheetX.toFixed(2)} ${yTop.toFixed(2)}`,
            `L ${neckX.toFixed(2)} ${yTop.toFixed(2)}`,
            `A ${rOut.toFixed(2)} ${rOut.toFixed(2)} 0 1 ${sweep} ${neckX.toFixed(2)} ${yBot.toFixed(2)}`,
            `L ${edgeSheetX.toFixed(2)} ${yBot.toFixed(2)}`,
          ].join(' ');
          const crossExt = rOut + 1.2;
          return (
            <g key={`dear-${idx}`}>
              <line x1={edgeSheetX} y1={yTop + 0.15} x2={edgeSheetX} y2={yBot - 0.15} stroke="#ffffff" strokeWidth={0.55} />
              <path d={earPath} fill="none" stroke="#111111" strokeWidth={0.3} />
              <circle cx={cx} cy={cy} r={rHole} fill="none" stroke="#111111" strokeWidth={0.26} />
              <line x1={cx - crossExt} y1={cy} x2={cx + crossExt} y2={cy} stroke="#666666" strokeWidth={0.12} />
              <line x1={cx} y1={cy - crossExt} x2={cx} y2={cy + crossExt} stroke="#666666" strokeWidth={0.12} />
            </g>
          );
        })}

        {/* Bend lines trimmed cleanly to exact left/right mitred & notched contours */}
        {pressing.bends.map((b) => {
          const by = dY + b.flatCenterFromTop * dsc;
          const bxL = dMapLeftZ(sampleEdgeZAtS(leftPts, b.flatCenterFromTop));
          const bxR = dMapRightZ(sampleEdgeZAtS(rightPts, b.flatCenterFromTop));
          const labelBelow = b.flatCenterFromTop * dsc < 6;
          // Center bend callout on whichever panel has more clear horizontal span
          const leftSpan = p1x1 - bxL;
          const rightSpan = bxR - p2x0;
          const calloutX = rightSpan >= leftSpan ? (p2x0 + bxR) / 2 : (bxL + p1x1) / 2;
          return (
            <g key={`dbend-${b.index}`}>
              {p1x1 > bxL + 0.5 && (
                <line
                  x1={bxL}
                  y1={by}
                  x2={p1x1}
                  y2={by}
                  stroke="#333333"
                  strokeWidth={0.2}
                  strokeDasharray="2.5,1.3"
                />
              )}
              {bxR > p2x0 + 0.5 && (
                <line
                  x1={p2x0}
                  y1={by}
                  x2={bxR}
                  y2={by}
                  stroke="#333333"
                  strokeWidth={0.2}
                  strokeDasharray="2.5,1.3"
                />
              )}
              {project.drawing.showBendNotes && (
                <text
                  x={calloutX}
                  y={labelBelow ? by + 3.6 : by - 1.4}
                  textAnchor="middle"
                  fontSize={3.4}
                  fontFamily="Arial, Helvetica, sans-serif"
                  fill="#111111"
                >
                  {b.callout}
                </text>
              )}
            </g>
          );
        })}

        {/* Top-anchored bend dimensions */}
        {dTopBends.map((b, rank) =>
          renderVerticalDim(
            `dbdim-t-${b.index}`,
            dY,
            dY + b.flatCenterFromTop * dsc,
            dX - 11 - rank * 11,
            dTopLeftAnchor,
            dMapLeftZ(sampleEdgeZAtS(leftPts, b.flatCenterFromTop)),
            fmt1(b.flatCenterFromTop),
            undefined,
            false
          )
        )}

        {/* Bottom-anchored bend dimensions */}
        {dBotBends.map((b, rank) =>
          renderVerticalDim(
            `dbdim-b-${b.index}`,
            dY + dH,
            dY + b.flatCenterFromTop * dsc,
            dX - 11 - rank * 11,
            dBotLeftAnchor,
            dMapLeftZ(sampleEdgeZAtS(leftPts, b.flatCenterFromTop)),
            fmt1(b.flatCenterFromBottom),
            undefined,
            false
          )
        )}

        {/* Overall developed height on right of detail view */}
        {renderVerticalDim(
          'd-total-h',
          dY,
          dY + dH,
          dX + dTotalW + 13,
          dTopRightAnchor,
          dBotRightAnchor,
          fmt1(pressing.developedHeight),
          undefined,
          false
        )}

        {/* Detail view title */}
        <text
          x={dX + dTotalW / 2}
          y={dY + dH + 9}
          textAnchor="middle"
          fontSize={3.4}
          fontWeight="bold"
          fontFamily="Arial, Helvetica, sans-serif"
          fill="#222222"
        >
          BEND DETAIL — SCALE {detailScaleObj.label}
        </text>
      </g>
    );
  };

  return (
    <svg
      ref={activeSvgRef}
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${SHEET_W} ${SHEET_H}`}
      preserveAspectRatio="xMidYMid meet"
      className="block h-full w-full select-none drop-shadow-2xl"
      onPointerMove={interactive ? handlePointerMove : undefined}
      onPointerUp={interactive ? handlePointerUp : undefined}
      onPointerLeave={interactive ? handlePointerUp : undefined}
    >
      {/* Crisp white A3 background */}
      <rect x={0} y={0} width={SHEET_W} height={SHEET_H} fill="#ffffff" />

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

      {/* ==================== CROSS-SECTION PROFILE VIEW ==================== */}
      {pressing.profilePolygon.length > 0 && (
        <g
          className={interactive ? 'cursor-move' : undefined}
          onPointerDown={
            interactive
              ? (e) => {
                  e.stopPropagation();
                  setDrag({
                    kind: 'profile',
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    origX: layout.profileOffsetX,
                    origY: layout.profileOffsetY,
                  });
                }
              : undefined
          }
        >
          {/* Invisible drag hit box */}
          {interactive && (
            <rect
              x={profileX - 6}
              y={profileY - 6}
              width={profW + 12}
              height={profH + 12}
              fill="transparent"
            />
          )}
          <path d={profilePathD} fill="#ffffff" stroke="#111111" strokeWidth={0.32} />
          {renderThicknessDim()}
          {renderProfileDimensions()}
        </g>
      )}

      {/* ==================== FLAT PATTERN VIEW ==================== */}
      {pressing.developedHeight > 0 && (
        <g>
          {/* Draggable flat pattern body */}
          <g
            className={interactive ? 'cursor-move' : undefined}
            onPointerDown={
              interactive
                ? (e) => {
                    e.stopPropagation();
                    setDrag({
                      kind: 'flat',
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origX: layout.flatOffsetX,
                      origY: layout.flatOffsetY,
                    });
                  }
                : undefined
            }
          >
            {interactive && (
              <rect
                x={flatX}
                y={flatY}
                width={renderedFlatW}
                height={flatH}
                fill="transparent"
              />
            )}
            {renderFlatPatternGeometry()}
            {renderHoles()}
            {pressing.ears.map((ear, idx) => renderEar(ear, `ear-${idx}`))}
          </g>

          {/* Bend Line Vertical Dimensions */}
          {(() => {
            const leftPts = pressing.flatLeftEdge;
            const rightPts = pressing.flatRightEdge;
            const ec = project.part.earConfig;
            const halfN = Math.min(ec.neckWidth / 2, ec.outerRadius - 0.1);
            const earTotalOutMm =
              (ec.neckLength + Math.sqrt(Math.max(0.01, ec.outerRadius * ec.outerRadius - halfN * halfN)) + ec.outerRadius) * sc;
            const hasEar = (side: 'left' | 'right', edge: 'top' | 'bottom') =>
              pressing.ears.some((e) => e.side === side && e.edge === edge);

            const topLeftAnchor =
              (leftPts.length > 0 ? mapLeftZ(leftPts[0].z) : flatX) -
              (hasEar('left', 'top') ? earTotalOutMm + 0.5 : 0);
            const botLeftAnchor =
              (leftPts.length > 0 ? mapLeftZ(leftPts[leftPts.length - 1].z) : flatX) -
              (hasEar('left', 'bottom') ? earTotalOutMm + 0.5 : 0);

            const topRightAnchor =
              (rightPts.length > 0 ? mapRightZ(rightPts[0].z) : flatX + renderedFlatW) +
              (hasEar('right', 'top') ? earTotalOutMm + 0.5 : 0);
            const botRightAnchor =
              (rightPts.length > 0 ? mapRightZ(rightPts[rightPts.length - 1].z) : flatX + renderedFlatW) +
              (hasEar('right', 'bottom') ? earTotalOutMm + 0.5 : 0);

            return (
              <>
                {!showBendDetail &&
                  bendDimSpecs.map((spec) => {
                    const extraX = layout.bendDimOffsets[spec.bend.index] ?? 0;
                    const dimX = spec.defaultDimX + extraX;
                    const anchorX1 = spec.isInside
                      ? dimX
                      : spec.anchor === 'top'
                        ? topLeftAnchor
                        : botLeftAnchor;
                    const anchorX2 = spec.isInside
                      ? dimX
                      : leftPts.length > 0
                        ? mapLeftZ(sampleEdgeZAtS(leftPts, spec.bend.flatCenterFromTop))
                        : flatX;

                    return renderVerticalDim(
                      `bdim-${spec.bend.index}`,
                      spec.yStart,
                      spec.yEnd,
                      dimX,
                      anchorX1,
                      anchorX2,
                      fmt1(spec.valueMm),
                      interactive
                        ? (e) => {
                            e.stopPropagation();
                            setDrag({
                              kind: 'bendDim',
                              bendIdx: spec.bend.index,
                              startClientX: e.clientX,
                              origOffset: extraX,
                            });
                          }
                        : undefined,
                      spec.isInside
                    );
                  })}

                {/* Overall Developed Height Dimension (right side) */}
                {renderVerticalDim(
                  'total-height-dim',
                  flatY,
                  flatY + flatH,
                  totalHeightDimX,
                  topRightAnchor,
                  botRightAnchor,
                  fmt1(pressing.developedHeight),
                  interactive
                    ? (e) => {
                        e.stopPropagation();
                        setDrag({
                          kind: 'totalHeight',
                          startClientX: e.clientX,
                          origOffset: layout.totalHeightDimOffset,
                        });
                      }
                    : undefined,
                  false
                )}
              </>
            );
          })()}

          {/* Overall Extrusion Length Dimension (bottom) */}
          <g
            className={interactive ? 'cursor-ns-resize group' : undefined}
            onPointerDown={
              interactive
                ? (e) => {
                    e.stopPropagation();
                    setDrag({
                      kind: 'totalWidth',
                      startClientY: e.clientY,
                      origOffset: layout.totalWidthDimOffset,
                    });
                  }
                : undefined
            }
          >
            {interactive && (
              <rect
                x={flatX}
                y={totalWidthDimY - 4}
                width={renderedFlatW}
                height={8}
                fill="transparent"
              />
            )}
            {/* Extension lines down from flat pattern outermost tips */}
            {(() => {
              // Find the lowest point on left/right edges that sits at the outermost X tip
              let leftExtStartY = flatY + flatH;
              let rightExtStartY = flatY + flatH;
              if (hasLeftMitre && pressing.flatLeftEdge.length > 0) {
                const minZ = Math.min(...pressing.flatLeftEdge.map((p) => p.z));
                const tipPts = pressing.flatLeftEdge.filter((p) => Math.abs(p.z - minZ) < 0.2);
                if (tipPts.length > 0) leftExtStartY = flatY + tipPts[tipPts.length - 1].s * sc;
              }
              if (hasRightMitre && pressing.flatRightEdge.length > 0) {
                const maxZ = Math.max(...pressing.flatRightEdge.map((p) => p.z));
                const tipPts = pressing.flatRightEdge.filter((p) => Math.abs(p.z - maxZ) < 0.2);
                if (tipPts.length > 0) rightExtStartY = flatY + tipPts[tipPts.length - 1].s * sc;
              }
              return (
                <>
                  <line
                    x1={flatX}
                    y1={leftExtStartY + 1.2}
                    x2={flatX}
                    y2={totalWidthDimY + 2}
                    stroke="#222222"
                    strokeWidth={0.18}
                  />
                  <line
                    x1={flatX + renderedFlatW}
                    y1={rightExtStartY + 1.2}
                    x2={flatX + renderedFlatW}
                    y2={totalWidthDimY + 2}
                    stroke="#222222"
                    strokeWidth={0.18}
                  />
                </>
              );
            })()}
            <line
              x1={flatX}
              y1={totalWidthDimY}
              x2={flatX + renderedFlatW}
              y2={totalWidthDimY}
              stroke="#222222"
              strokeWidth={0.2}
              className={interactive ? 'group-hover:stroke-blue-600' : undefined}
            />
            <polygon
              points={arrowPoints(flatX, totalWidthDimY, flatX + renderedFlatW, totalWidthDimY)}
              fill="#222222"
            />
            <polygon
              points={arrowPoints(flatX + renderedFlatW, totalWidthDimY, flatX, totalWidthDimY)}
              fill="#222222"
            />
            <text
              x={flatX + renderedFlatW / 2}
              y={totalWidthDimY - 1.2}
              textAnchor="middle"
              fontSize={3.6}
              fontFamily="Arial, Helvetica, sans-serif"
              fill="#111111"
            >
              {fmt1(pressing.extrusionLength)}
            </text>
          </g>
        </g>
      )}

      {/* ==================== ZOOMED BEND DETAIL VIEW (When Main Scale <= 1:5) ==================== */}
      {renderZoomedBendDetail()}

      {/* ==================== REVISIONS TABLE (Bottom-Left) ==================== */}
      <g>
        <rect x={revX} y={revY} width={revW} height={revH} fill="#ffffff" stroke="#111111" strokeWidth={0.32} />
        <line x1={revX} y1={revY + 4.5} x2={revX + revW} y2={revY + 4.5} stroke="#111111" strokeWidth={0.24} />
        <line x1={revX} y1={revY + 9.0} x2={revX + revW} y2={revY + 9.0} stroke="#111111" strokeWidth={0.24} />
        <text
          x={revX + revW / 2}
          y={revY + 3.3}
          textAnchor="middle"
          fontSize={2.9}
          fontWeight="bold"
          fontFamily="Arial, Helvetica, sans-serif"
          fill="#111111"
        >
          REVISIONS
        </text>
        {/* Column vertical lines: ZONE(13), REV.(11), DESCRIPTION(68), DATE(46), APPROVED(22) */}
        {[13, 24, 92, 138].map((dx) => (
          <line
            key={`rcol-${dx}`}
            x1={revX + dx}
            y1={revY + 4.5}
            x2={revX + dx}
            y2={revY + revH}
            stroke="#111111"
            strokeWidth={0.2}
          />
        ))}
        {[
          { label: 'ZONE', x: revX + 6.5 },
          { label: 'REV.', x: revX + 18.5 },
          { label: 'DESCRIPTION', x: revX + 26, anchor: 'start' as const },
          { label: 'DATE', x: revX + 115 },
          { label: 'APPROVED', x: revX + 149 },
        ].map((h) => (
          <text
            key={h.label}
            x={h.x}
            y={revY + 7.7}
            textAnchor={h.anchor ?? 'middle'}
            fontSize={2.4}
            fontFamily="Arial, Helvetica, sans-serif"
            fill="#111111"
          >
            {h.label}
          </text>
        ))}

        {revRows.map((r, i) => {
          const ry = revY + 9.0 + i * revRowH;
          return (
            <g key={`rrow-${i}`}>
              {i > 0 && (
                <line x1={revX} y1={ry} x2={revX + revW} y2={ry} stroke="#111111" strokeWidth={0.18} />
              )}
              <text x={revX + 6.5} y={ry + 3.2} textAnchor="middle" fontSize={2.3} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
                {r.zone}
              </text>
              <text x={revX + 18.5} y={ry + 3.2} textAnchor="middle" fontSize={2.3} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
                {r.rev}
              </text>
              <text x={revX + 26} y={ry + 3.2} textAnchor="start" fontSize={2.3} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
                {r.description}
              </text>
              <text x={revX + 115} y={ry + 3.2} textAnchor="middle" fontSize={2.2} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
                {r.date}
              </text>
              <text x={revX + 149} y={ry + 3.2} textAnchor="middle" fontSize={2.3} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
                {r.approved}
              </text>
            </g>
          );
        })}
      </g>

      {/* Net developed area of one blank, independent of drawing scale and order quantity. */}
      <g transform={`translate(${tbX + 85} ${tbY - 6})`} fontFamily="Arial, Helvetica, sans-serif"
         fontSize={3.2} textAnchor="middle" fill="#111111">
        <rect width={60} height={6} fill="#fff" stroke="#111111" strokeWidth={0.35} />
        <line x1={38} y1={0} x2={38} y2={6} stroke="#111111" strokeWidth={0.35} />
        <text x={19} y={4.15}>Surface Area (m²)</text>
        <text x={49} y={4.15} fontWeight={700}>
          {(pressing.flatAreaMm2 / 1_000_000).toFixed(4)}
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
          { code: 'DN:', name: project.titleBlock.drawnBy, y: tbY + 24.4 },
          { code: 'CK:', name: project.titleBlock.checkedBy, y: tbY + 29.4 },
          { code: 'AP:', name: project.titleBlock.approvedBy, y: tbY + 34.4 },
        ].map((sig) => (
          <g key={sig.code}>
            <text x={tbX + 1.2} y={sig.y} fontSize={1.9} fontFamily="Arial, Helvetica, sans-serif" fill="#333333">{sig.code}</text>
            <text x={tbX + 8.5} y={sig.y} textAnchor="middle" fontSize={2.0} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">{sig.name}</text>
            <text x={tbX + 26.5} y={sig.y} textAnchor="middle" fontSize={1.85} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">{project.titleBlock.date}</text>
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
          {project.drawing.showWeight ? `WEIGHT ${pressing.weightKg.toFixed(2)} kg` : 'WEIGHT kg'}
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
          {project.part.material}
        </text>

        <text x={tbX + 86.2} y={tbY + 8.1} fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#444444">FINISH:</text>
        <text x={tbX + 118} y={tbY + 9.3} textAnchor="middle" fontSize={3.6} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          {project.part.finish}
        </text>

        <text x={tbX + 86.2} y={tbY + 13.0} fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#444444">TITLE:</text>
        <text x={tbX + 115} y={tbY + 17.8} textAnchor="middle" fontSize={4.2} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          {project.titleBlock.title || 'Untitled Pressing'}
        </text>

        <text x={tbX + 86.2} y={tbY + 23.4} fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#444444">DWG No.</text>
        <text x={tbX + 103} y={tbY + 28.4} textAnchor="middle" fontSize={3.4} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          {project.titleBlock.dwgNo}
        </text>

        <text x={tbX + 122.2} y={tbY + 23.4} fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#444444">QTY:</text>
        <text x={tbX + 127.5} y={tbY + 29.0} textAnchor="middle" fontSize={4.4} fontWeight={700} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          {Math.max(1, Math.floor(project.titleBlock.qty ?? 1))}
        </text>

        <text x={tbX + 135.2} y={tbY + 23.4} fontSize={1.75} fontFamily="Arial, Helvetica, sans-serif" fill="#444444">REV:</text>
        <text x={tbX + 139.5} y={tbY + 29.0} textAnchor="middle" fontSize={4.6} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          {project.titleBlock.rev}
        </text>

        <text x={tbX + 99} y={tbY + 34.4} textAnchor="middle" fontSize={2.3} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          SHEET 1 OF 1
        </text>
        <text x={tbX + 118} y={tbY + 34.4} textAnchor="middle" fontSize={2.5} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          A3
        </text>
        <text x={tbX + 134} y={tbY + 34.4} textAnchor="middle" fontSize={2.3} fontFamily="Arial, Helvetica, sans-serif" fill="#111111">
          SCALE: {scaleObj.label}
        </text>
      </g>
    </svg>
  );
};
