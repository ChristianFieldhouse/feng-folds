import { ComputedPressing, EarPlacement, FlatEdgePoint, SheetMetalPart } from '../types';
import { sampleEdgeZAtS } from './sheetMetal';

/**
 * Shared minimal 1:1 millimeter R12 DXF writer with CUT, BEND, and NOTES layers.
 */
function createDxfWriter() {
  const lines: string[] = [];
  const push = (...items: (string | number)[]) => {
    for (const item of items) lines.push(String(item));
  };

  push(
    0, 'SECTION',
    2, 'HEADER',
    9, '$INSUNITS',
    70, 4, // millimeters
    0, 'ENDSEC',
    0, 'SECTION',
    2, 'TABLES',
    0, 'TABLE',
    2, 'LTYPE',
    70, 2,
    0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, '0.0',
    0, 'LTYPE', 2, 'DASHED', 70, 0, 3, '__ __ __', 72, 65, 73, 2, 40, '9.0', 49, '6.0', 49, '-3.0',
    0, 'ENDTAB',
    0, 'TABLE',
    2, 'LAYER',
    70, 3,
    0, 'LAYER', 2, 'CUT', 70, 0, 62, 7, 6, 'CONTINUOUS',
    0, 'LAYER', 2, 'BEND', 70, 0, 62, 1, 6, 'DASHED',
    0, 'LAYER', 2, 'NOTES', 70, 0, 62, 3, 6, 'CONTINUOUS',
    0, 'ENDTAB',
    0, 'ENDSEC',
    0, 'SECTION',
    2, 'ENTITIES'
  );

  const addLine = (layer: string, x1: number, y1: number, x2: number, y2: number, color = 7) => {
    if (Math.hypot(x2 - x1, y2 - y1) < 1e-4) return;
    push(
      0, 'LINE',
      8, layer,
      62, color,
      10, x1.toFixed(4),
      20, y1.toFixed(4),
      30, '0.0',
      11, x2.toFixed(4),
      21, y2.toFixed(4),
      31, '0.0'
    );
  };

  const addCircle = (layer: string, cx: number, cy: number, r: number, color = 7) => {
    push(
      0, 'CIRCLE',
      8, layer,
      62, color,
      10, cx.toFixed(4),
      20, cy.toFixed(4),
      30, '0.0',
      40, r.toFixed(4)
    );
  };

  const addArc = (
    layer: string,
    cx: number,
    cy: number,
    r: number,
    startDeg: number,
    endDeg: number,
    color = 7
  ) => {
    const norm = (a: number) => ((a % 360) + 360) % 360;
    push(
      0, 'ARC',
      8, layer,
      62, color,
      10, cx.toFixed(4),
      20, cy.toFixed(4),
      30, '0.0',
      40, r.toFixed(4),
      50, norm(startDeg).toFixed(4),
      51, norm(endDeg).toFixed(4)
    );
  };

  const addText = (layer: string, x: number, y: number, height: number, text: string, color = 3) => {
    push(
      0, 'TEXT',
      8, layer,
      62, color,
      10, x.toFixed(4),
      20, y.toFixed(4),
      30, '0.0',
      40, height.toFixed(3),
      1, text
    );
  };

  const finish = () => {
    push(0, 'ENDSEC', 0, 'EOF');
    return lines.join('\r\n') + '\r\n';
  };

  return { addLine, addCircle, addArc, addText, finish };
}

/**
 * Generates a clean 1:1 millimeter R12 DXF file for a linear pressing flat pattern,
 * including exact 45° (or custom angle) mitred end contours & hanging ears.
 */
export function generateFlatPatternDXF(pressing: ComputedPressing): string {
  const { addLine, addCircle, addArc, addText, finish } = createDxfWriter();
  const H = pressing.developedHeight;

  // Flip Y so DXF has Y-up (bottom edge at Y=0, top edge at Y=H)
  const fy = (yDown: number) => H - yDown;

  const leftEdge = pressing.flatLeftEdge;
  const rightEdge = pressing.flatRightEdge;

  if (leftEdge.length > 0 && rightEdge.length > 0) {
    addLine('CUT', leftEdge[0].z, fy(0), rightEdge[0].z, fy(0));
    addLine(
      'CUT',
      leftEdge[leftEdge.length - 1].z,
      fy(H),
      rightEdge[rightEdge.length - 1].z,
      fy(H)
    );
  }

  const addEarCutGeometry = (ear: EarPlacement, zTopJoin: number, zBotJoin: number) => {
    const cy = fy(ear.centerY);
    const yTop = fy(ear.neckTopY);
    const yBot = fy(ear.neckBottomY);

    addLine('CUT', zTopJoin, yTop, ear.neckOuterX, yTop);
    addLine('CUT', zBotJoin, yBot, ear.neckOuterX, yBot);

    const aTop = (Math.atan2(yTop - cy, ear.neckOuterX - ear.centerX) * 180) / Math.PI;
    const aBot = (Math.atan2(yBot - cy, ear.neckOuterX - ear.centerX) * 180) / Math.PI;
    if (ear.side === 'left') {
      addArc('CUT', ear.centerX, cy, ear.outerRadius, aTop, aBot);
    } else {
      addArc('CUT', ear.centerX, cy, ear.outerRadius, aBot, aTop);
    }

    addCircle('CUT', ear.centerX, cy, ear.holeRadius);
  };

  const emitSidePolyline = (side: 'left' | 'right', edgePts: FlatEdgePoint[]) => {
    const sideEars = pressing.ears
      .filter((e) => e.side === side)
      .sort((a, b) => a.neckTopY - b.neckTopY);

    const emitSubrange = (sStart: number, sEnd: number) => {
      if (sEnd <= sStart + 1e-4) return;
      const pts: FlatEdgePoint[] = [{ s: sStart, z: sampleEdgeZAtS(edgePts, sStart) }];
      for (const p of edgePts) {
        if (p.s > sStart + 1e-4 && p.s < sEnd - 1e-4) pts.push(p);
      }
      pts.push({ s: sEnd, z: sampleEdgeZAtS(edgePts, sEnd) });
      for (let i = 0; i < pts.length - 1; i++) {
        addLine('CUT', pts[i].z, fy(pts[i].s), pts[i + 1].z, fy(pts[i + 1].s));
      }
    };

    let sCur = 0;
    for (const ear of sideEars) {
      emitSubrange(sCur, ear.neckTopY);
      const zTop = sampleEdgeZAtS(edgePts, ear.neckTopY);
      const zBot = sampleEdgeZAtS(edgePts, ear.neckBottomY);
      addEarCutGeometry(ear, zTop, zBot);
      sCur = ear.neckBottomY;
    }
    emitSubrange(sCur, H);
  };

  emitSidePolyline('left', leftEdge);
  emitSidePolyline('right', rightEdge);

  const addSlotContour = (
    layer: string,
    cx: number,
    cy: number,
    r: number,
    slotLen: number,
    slotAngleDeg: number,
    color = 7
  ) => {
    const half = Math.max(0.05, (slotLen - r * 2) / 2);
    const rad = (slotAngleDeg * Math.PI) / 180;
    const ux = Math.cos(rad);
    const uy = -Math.sin(rad);
    const nx = -uy;
    const ny = ux;
    const c1x = cx - half * ux;
    const c1y = cy - half * uy;
    const c2x = cx + half * ux;
    const c2y = cy + half * uy;

    addLine(layer, c1x + r * nx, c1y + r * ny, c2x + r * nx, c2y + r * ny, color);
    addLine(layer, c2x - r * nx, c2y - r * ny, c1x - r * nx, c1y - r * ny, color);

    const aU = (Math.atan2(uy, ux) * 180) / Math.PI;
    addArc(layer, c2x, c2y, r, aU - 90, aU + 90, color);
    addArc(layer, c1x, c1y, r, aU + 90, aU + 270, color);
  };

  for (const hole of pressing.holes) {
    const cy = fy(hole.s);
    const isSlot = Boolean(hole.slotLength && hole.slotLength > hole.diameter + 0.1);
    if (isSlot) {
      const slotLen = hole.slotLength!;
      const slotAng = hole.slotAngle ?? 0;
      addSlotContour('CUT', hole.z, cy, hole.diameter / 2, slotLen, slotAng, 7);
      if (hole.cskDiameter && hole.cskDiameter > hole.diameter) {
        const cskLen = slotLen + (hole.cskDiameter - hole.diameter);
        addSlotContour('NOTES', hole.z, cy, hole.cskDiameter / 2, cskLen, slotAng, 3);
        addText(
          'NOTES',
          hole.z + cskLen / 2 + 2,
          cy,
          3.5,
          `${hole.diameter.toFixed(1)}x${slotLen.toFixed(1)} SLOT CSK D${hole.cskDiameter.toFixed(1)}`,
          3
        );
      }
    } else {
      addCircle('CUT', hole.z, cy, hole.diameter / 2, 7);
      if (hole.cskDiameter && hole.cskDiameter > hole.diameter) {
        addCircle('NOTES', hole.z, cy, hole.cskDiameter / 2, 3);
        addText(
          'NOTES',
          hole.z + hole.cskDiameter / 2 + 2,
          cy,
          3.5,
          `D${hole.diameter.toFixed(1)} CSK D${hole.cskDiameter.toFixed(1)}`,
          3
        );
      }
    }
  }

  for (const bend of pressing.bends) {
    const s = bend.flatCenterFromTop;
    const zL = sampleEdgeZAtS(leftEdge, s);
    const zR = sampleEdgeZAtS(rightEdge, s);
    const y = fy(s);
    if (zR > zL + 0.1) {
      addLine('BEND', zL, y, zR, y, 1);
      const asciiCallout = bend.callout.replace(/°/g, ' deg');
      addText('NOTES', (zL + zR) * 0.5 - 22, y + 3, 5, asciiCallout, 3);
    }
  }

  return finish();
}

/**
 * Generates a clean 1:1 millimeter R12 DXF file for a general 3D unfolded SheetMetalPart.
 */
export function generateSheetMetalFlatDXF(part: SheetMetalPart): string {
  const { addLine, addCircle, addArc, addText, finish } = createDxfWriter();

  for (const c of part.flat.cutCurves) {
    if (c.kind === 'line') {
      addLine('CUT', c.x1!, c.y1!, c.x2!, c.y2!, 7);
    } else if (c.kind === 'circle') {
      addCircle('CUT', c.cx!, c.cy!, c.r!, 7);
    } else if (c.kind === 'arc') {
      const sDeg = (c.startAngle! * 180) / Math.PI;
      const eDeg = (c.endAngle! * 180) / Math.PI;
      if (c.ccw) {
        addArc('CUT', c.cx!, c.cy!, c.r!, sDeg, eDeg, 7);
      } else {
        addArc('CUT', c.cx!, c.cy!, c.r!, eDeg, sDeg, 7);
      }
    } else if (c.kind === 'polyline' && c.points && c.points.length >= 2) {
      for (let i = 0; i < c.points.length - 1; i++) {
        addLine('CUT', c.points[i].x, c.points[i].y, c.points[i + 1].x, c.points[i + 1].y, 7);
      }
      if (c.closed) {
        const first = c.points[0];
        const last = c.points[c.points.length - 1];
        addLine('CUT', last.x, last.y, first.x, first.y, 7);
      }
    }
  }

  for (const bend of part.flat.bends) {
    for (const cl of bend.centerLines) {
      addLine('BEND', cl.x1, cl.y1, cl.x2, cl.y2, 1);
    }
    const first = bend.centerLines[0];
    if (first) {
      const mx = (first.x1 + first.x2) * 0.5;
      const my = (first.y1 + first.y2) * 0.5;
      const asciiCallout = `B${bend.index}: ${bend.callout.replace(/°/g, ' deg')}`;
      addText('NOTES', mx + 2, my + 2, 4.0, asciiCallout, 3);
    }
  }

  return finish();
}
