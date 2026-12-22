import React, { useEffect, useRef, useState } from 'react';
import { SHEET_H, SHEET_W } from './DrawingSheetSVG';

export interface PanOffset {
  x: number;
  y: number;
}

interface DrawingViewportProps {
  zoom: number;
  onZoomChange: (nextZoom: number) => void;
  pan: PanOffset;
  onPanChange: (nextPan: PanOffset) => void;
  children: React.ReactNode;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4.0;
const A3_ASPECT = SHEET_W / SHEET_H;

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(z * 100) / 100));
}

/**
 * Interactive zoom + pan viewport for the A3 drawing preview (used in both Parametric & 3D modes).
 * Resizes the SVG container's real layout width/height (instead of GPU CSS scale()) so the browser
 * always re-rasterizes vector paths and text at full native crispness even at 400% zoom.
 */
export const DrawingViewport: React.FC<DrawingViewportProps> = ({
  zoom,
  onZoomChange,
  pan,
  onPanChange,
  children,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [fitSize, setFitSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
  } | null>(null);

  const latestRef = useRef({ zoom, pan, onZoomChange, onPanChange });
  latestRef.current = { zoom, pan, onZoomChange, onPanChange };

  // Measure viewport to compute exact 1x fitted A3 pixel dimensions
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateFit = () => {
      const pad = 20;
      const availW = Math.max(100, el.clientWidth - pad);
      const availH = Math.max(100, el.clientHeight - pad);
      let w = availW;
      let h = w / A3_ASPECT;
      if (h > availH) {
        h = availH;
        w = h * A3_ASPECT;
      }
      setFitSize({ w, h });
    };

    updateFit();
    const ro = new ResizeObserver(updateFit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { zoom: curZoom, pan: curPan, onZoomChange: setZ, onPanChange: setP } = latestRef.current;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextZoom = clampZoom(curZoom * factor);
      if (nextZoom === curZoom) return;

      const rect = el.getBoundingClientRect();
      const cx = e.clientX - (rect.left + rect.width * 0.5);
      const cy = e.clientY - (rect.top + rect.height * 0.5);
      const ratio = nextZoom / curZoom;
      setP({
        x: cx - (cx - curPan.x) * ratio,
        y: cy - (cy - curPan.y) * ratio,
      });
      setZ(nextZoom);
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (e.button === 1) e.preventDefault();

    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
    };
    setIsPanning(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragStateRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    onPanChange({
      x: d.origPanX + (e.clientX - d.startX),
      y: d.origPanY + (e.clientY - d.startY),
    });
  };

  const endPan = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragStateRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current = null;
    setIsPanning(false);
  };

  const handleDoubleClick = () => {
    onZoomChange(1);
    onPanChange({ x: 0, y: 0 });
  };

  const scaledW = fitSize.w > 0 ? fitSize.w * zoom : undefined;
  const scaledH = fitSize.h > 0 ? fitSize.h * zoom : undefined;

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endPan}
      onPointerCancel={endPan}
      onDoubleClick={handleDoubleClick}
      className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden select-none ${
        isPanning ? 'cursor-grabbing' : 'cursor-grab'
      }`}
      title="Scroll to zoom · Drag to pan · Double-click to reset view"
    >
      <div
        className="shrink-0"
        style={{
          width: scaledW !== undefined ? `${scaledW.toFixed(1)}px` : '100%',
          height: scaledH !== undefined ? `${scaledH.toFixed(1)}px` : '100%',
          transform: `translate(${pan.x.toFixed(1)}px, ${pan.y.toFixed(1)}px)`,
        }}
      >
        {children}
      </div>
    </div>
  );
};
