import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { setupStudioScene, STUDIO_GRID_MAIN, STUDIO_GRID_SUB } from '../utils/studio3D';
import { RotateCcw } from 'lucide-react';

interface CadViewport3DProps {
  /** Called whenever the model changes; return a centered/uncentered THREE.Group (viewport auto-centers & frames it). */
  buildModel: () => THREE.Group | null;
  /** Optional dynamic overlay group (e.g. hovered bend axis), placed in the same centered coordinate space as the model. */
  buildOverlay?: () => THREE.Group | null;
  /** Header badge title (e.g. "3D Pressing Preview" or "3D Folded CAD") */
  title: string;
  /** Subtitle details shown next to the title */
  subtitle?: string;
}

function disposeObject3D(root: THREE.Object3D) {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments || obj instanceof THREE.Line) {
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
      else obj.material.dispose();
    }
  });
}

/**
 * Unified Three.js CAD viewport shared by both Parametric Pressings and OCCT 3D Sheet Metal parts.
 */
export const CadViewport3D: React.FC<CadViewport3DProps> = ({
  buildModel,
  buildOverlay,
  title,
  subtitle,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const modelAnchorRef = useRef<THREE.Group | null>(null);
  const overlayAnchorRef = useRef<THREE.Group | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const modelCenterRef = useRef<THREE.Vector3>(new THREE.Vector3());
  const defaultCamPosRef = useRef<THREE.Vector3>(new THREE.Vector3(240, 180, 260));

  // 1. Initialize shared Three.js studio scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      38,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.5,
      20000
    );
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    rendererRef.current = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth || 400, container.clientHeight || 260);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const disposeStudio = setupStudioScene(scene, renderer);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controlsRef.current = controls;

    const modelAnchor = new THREE.Group();
    scene.add(modelAnchor);
    modelAnchorRef.current = modelAnchor;

    const overlayAnchor = new THREE.Group();
    scene.add(overlayAnchor);
    overlayAnchorRef.current = overlayAnchor;

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.dispose();
      disposeStudio();
      if (modelAnchorRef.current) disposeObject3D(modelAnchorRef.current);
      if (overlayAnchorRef.current) disposeObject3D(overlayAnchorRef.current);
      if (gridRef.current) {
        gridRef.current.geometry.dispose();
        (gridRef.current.material as THREE.Material).dispose();
      }
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
      rendererRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      modelAnchorRef.current = null;
      overlayAnchorRef.current = null;
      gridRef.current = null;
    };
  }, []);

  // 2. Rebuild 3D model geometry whenever buildModel changes
  useEffect(() => {
    const scene = sceneRef.current;
    const anchor = modelAnchorRef.current;
    const overlayAnchor = overlayAnchorRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!scene || !anchor || !overlayAnchor || !camera || !controls) return;

    while (anchor.children.length > 0) {
      const c = anchor.children[0];
      anchor.remove(c);
      disposeObject3D(c);
    }

    const nextModel = buildModel();
    if (!nextModel) return;

    const box = new THREE.Box3().setFromObject(nextModel);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    modelCenterRef.current.copy(center);

    nextModel.position.sub(center);
    anchor.add(nextModel);
    overlayAnchor.position.copy(center).negate();

    // Update ground grid nicely below the part
    if (gridRef.current) {
      scene.remove(gridRef.current);
      gridRef.current.geometry.dispose();
      (gridRef.current.material as THREE.Material).dispose();
    }
    const maxDim = Math.max(size.x, size.y, size.z, 40);
    const grid = new THREE.GridHelper(maxDim * 2.2, 18, STUDIO_GRID_MAIN, STUDIO_GRID_SUB);
    grid.position.y = -size.y * 0.5 - maxDim * 0.08;
    scene.add(grid);
    gridRef.current = grid;

    // Auto-frame camera
    const dist = maxDim * 1.65;
    const camPos = new THREE.Vector3(dist * 0.72, dist * 0.55, dist * 0.78);
    defaultCamPosRef.current.copy(camPos);
    camera.position.copy(camPos);
    controls.target.set(0, 0, 0);
    controls.update();
    rendererRef.current?.render(scene, camera);
  }, [buildModel]);

  // 3. Rebuild lightweight overlay (e.g. hovered bend axis) without resetting camera
  useEffect(() => {
    const overlayAnchor = overlayAnchorRef.current;
    if (!overlayAnchor) return;

    while (overlayAnchor.children.length > 0) {
      const c = overlayAnchor.children[0];
      overlayAnchor.remove(c);
      disposeObject3D(c);
    }

    const nextOverlay = buildOverlay?.();
    if (nextOverlay) {
      overlayAnchor.add(nextOverlay);
    }
  }, [buildOverlay]);

  const handleResetView = () => {
    if (cameraRef.current && controlsRef.current) {
      cameraRef.current.position.copy(defaultCamPosRef.current);
      controlsRef.current.target.set(0, 0, 0);
      controlsRef.current.update();
    }
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-950">
      <div className="pointer-events-none absolute top-2.5 left-3 z-10 flex items-center gap-2 rounded-md border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 text-[11px] text-slate-300 backdrop-blur">
        <span className="font-medium text-slate-100">{title}</span>
        {subtitle && (
          <>
            <span className="text-slate-500">·</span>
            <span>{subtitle}</span>
          </>
        )}
        <span className="hidden text-slate-500 sm:inline">·</span>
        <span className="hidden text-slate-400 sm:inline">Drag to orbit · Scroll to zoom</span>
      </div>
      <button
        type="button"
        onClick={handleResetView}
        className="absolute top-2.5 right-3 z-10 inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900/90 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
        title="Reset 3D camera"
      >
        <RotateCcw className="h-3 w-3" />
        Reset
      </button>
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
};
