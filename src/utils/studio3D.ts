import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RAL_COLORS } from '../presets';

export const STUDIO_BG_COLOR = '#182334';
export const STUDIO_GRID_MAIN = 0x334155;
export const STUDIO_GRID_SUB = 0x243247;

/**
 * Configures identical bright CAD studio lighting, ACES tone mapping, and
 * RoomEnvironment reflections for both the Parametric 3D and OCCT 3D viewers.
 * Returns a dispose() function to clean up PMREM resources on unmount.
 */
export function setupStudioScene(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer
): () => void {
  scene.background = new THREE.Color(STUDIO_BG_COLOR);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.3;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;

  scene.add(new THREE.HemisphereLight(0xffffff, 0x64748b, 1.35));

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.5);
  keyLight.position.set(250, 350, 280);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.95);
  fillLight.position.set(-280, 160, -220);
  scene.add(fillLight);

  const bottomBounce = new THREE.DirectionalLight(0xcbd5e1, 0.65);
  bottomBounce.position.set(0, -300, 180);
  scene.add(bottomBounce);

  return () => {
    envTex.dispose();
    pmrem.dispose();
  };
}

/**
 * Creates a consistent PBR sheet-metal material for a given finish string,
 * gently lifting very dark RAL colors so bends & cutouts stay clearly readable.
 */
export function createSheetMetalMaterial(
  finish: string,
  options: { doubleSide?: boolean } = {}
): THREE.MeshStandardMaterial {
  const isMill = finish.toLowerCase().includes('mill');
  const baseColor = new THREE.Color(RAL_COLORS[finish] ?? '#a8b3c2');
  const hsl = { h: 0, s: 0, l: 0 };
  baseColor.getHSL(hsl);
  if (hsl.l < 0.42) {
    baseColor.setHSL(hsl.h, hsl.s * 0.85, Math.min(0.55, hsl.l + 0.22));
  }

  return new THREE.MeshStandardMaterial({
    color: baseColor,
    metalness: isMill ? 0.62 : 0.25,
    roughness: isMill ? 0.28 : 0.34,
    envMapIntensity: 1.15,
    side: options.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}

function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).geometry) {
      (obj as THREE.Mesh).geometry.dispose();
    }
    const mat = (obj as THREE.Mesh).material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => m.dispose());
    } else if (mat) {
      mat.dispose();
    }
  });
}

/**
 * Renders a crisp studio-lit orthographic isometric PNG snapshot of any 3D part
 * on a light email-friendly canvas (#f8fafc), then disposes all WebGL resources.
 */
export async function renderIsometricSnapshotPng(
  model: THREE.Object3D | null,
  width = 760,
  height = 440
): Promise<Blob | null> {
  if (!model) return null;

  let renderer: THREE.WebGLRenderer | null = null;
  let disposeStudio: (() => void) | null = null;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);

    const scene = new THREE.Scene();
    disposeStudio = setupStudioScene(scene, renderer);
    // Clean light studio background for inline email embedding
    scene.background = new THREE.Color('#f8fafc');

    // Center model at origin
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    if (box.isEmpty()) return null;

    const center = new THREE.Vector3();
    box.getCenter(center);
    model.position.sub(center);
    model.updateMatrixWorld(true);
    scene.add(model);

    // Orthographic isometric camera from front-right-top
    const dir = new THREE.Vector3(1, 0.78, 1).normalize();
    const sphere = new THREE.Sphere();
    new THREE.Box3().setFromObject(model).getBoundingSphere(sphere);
    const radius = Math.max(sphere.radius, 1);

    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, radius * 20);
    camera.position.copy(dir.clone().multiplyScalar(radius * 4));
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);

    // Project the 8 bounding-box corners into camera space for tight framing
    const centeredBox = new THREE.Box3().setFromObject(model);
    const corners = [
      new THREE.Vector3(centeredBox.min.x, centeredBox.min.y, centeredBox.min.z),
      new THREE.Vector3(centeredBox.min.x, centeredBox.min.y, centeredBox.max.z),
      new THREE.Vector3(centeredBox.min.x, centeredBox.max.y, centeredBox.min.z),
      new THREE.Vector3(centeredBox.min.x, centeredBox.max.y, centeredBox.max.z),
      new THREE.Vector3(centeredBox.max.x, centeredBox.min.y, centeredBox.min.z),
      new THREE.Vector3(centeredBox.max.x, centeredBox.min.y, centeredBox.max.z),
      new THREE.Vector3(centeredBox.max.x, centeredBox.max.y, centeredBox.min.z),
      new THREE.Vector3(centeredBox.max.x, centeredBox.max.y, centeredBox.max.z),
    ];

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const c of corners) {
      c.applyMatrix4(camera.matrixWorldInverse);
      if (c.x < minX) minX = c.x;
      if (c.x > maxX) maxX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.y > maxY) maxY = c.y;
    }

    const spanX = Math.max(maxX - minX, 1);
    const spanY = Math.max(maxY - minY, 1);
    const aspect = width / height;
    const pad = 1.18; // ~15% breathing room around the part
    let halfW = (spanX * 0.5) * pad;
    let halfH = (spanY * 0.5) * pad;
    if (halfW / halfH > aspect) {
      halfH = halfW / aspect;
    } else {
      halfW = halfH * aspect;
    }

    const midX = (minX + maxX) * 0.5;
    const midY = (minY + maxY) * 0.5;
    camera.left = midX - halfW;
    camera.right = midX + halfW;
    camera.top = midY + halfH;
    camera.bottom = midY - halfH;
    camera.updateProjectionMatrix();

    renderer.render(scene, camera);

    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    });
  } catch {
    return null;
  } finally {
    disposeObject3D(model);
    disposeStudio?.();
    renderer?.dispose();
  }
}
