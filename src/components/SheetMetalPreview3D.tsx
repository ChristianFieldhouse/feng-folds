import React, { useCallback } from 'react';
import * as THREE from 'three';
import { SheetMetalPart } from '../types';
import { createSheetMetalMaterial } from '../utils/studio3D';
import { CadViewport3D } from './CadViewport3D';

interface SheetMetalPreview3DProps {
  part: SheetMetalPart;
  finish: string;
  hoveredBendIndex?: number | null;
}

export function buildSheetMetalModelGroup(
  part: SheetMetalPart,
  finish: string
): THREE.Group {
  const group = new THREE.Group();

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(part.mesh.positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(part.mesh.normals, 3));
  geo.setIndex(part.mesh.indices);

  const mat = createSheetMetalMaterial(finish);
  group.add(new THREE.Mesh(geo, mat));

  const edgeGeo = new THREE.BufferGeometry();
  edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(part.mesh.edgePositions, 3));
  const edgeMat = new THREE.LineBasicMaterial({
    color: 0x0f172a,
    transparent: true,
    opacity: 0.65,
  });
  group.add(new THREE.LineSegments(edgeGeo, edgeMat));

  return group;
}

export const SheetMetalPreview3D: React.FC<SheetMetalPreview3DProps> = ({
  part,
  finish,
  hoveredBendIndex = null,
}) => {
  const buildModel = useCallback(
    () => buildSheetMetalModelGroup(part, finish),
    [part, finish]
  );

  const buildOverlay = useCallback(() => {
    if (hoveredBendIndex === null || hoveredBendIndex === undefined) return null;
    const bend = part.flat.bends.find((b) => b.index === hoveredBendIndex);
    if (!bend) return null;

    const { min, max } = part.mesh.bounds;
    const diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 100;
    const half = Math.max(bend.bendLength * 0.7, diag * 0.35);
    const [ox, oy, oz] = bend.axis3D.origin;
    const [dx, dy, dz] = bend.axis3D.dir;

    const group = new THREE.Group();
    const pts = [
      new THREE.Vector3(ox - dx * half, oy - dy * half, oz - dz * half),
      new THREE.Vector3(ox + dx * half, oy + dy * half, oz + dz * half),
    ];
    const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
    const lineMat = new THREE.LineBasicMaterial({ color: 0xf59e0b, linewidth: 2 });
    group.add(new THREE.Line(lineGeo, lineMat));
    return group;
  }, [hoveredBendIndex, part]);

  return (
    <CadViewport3D
      buildModel={buildModel}
      buildOverlay={buildOverlay}
      title="3D Folded CAD"
      subtitle={`${part.thickness} mm · ${part.flangeCount} Flanges · ${part.bendCount} Bends`}
    />
  );
};
