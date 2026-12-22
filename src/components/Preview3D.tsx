import React, { useCallback } from 'react';
import * as THREE from 'three';
import { ComputedPressing, FlatHole, PartParams } from '../types';
import { sampleEdgeZAtS } from '../geometry/sheetMetal';
import { createSheetMetalMaterial } from '../utils/studio3D';
import { CadViewport3D } from './CadViewport3D';

interface Preview3DProps {
  pressing: ComputedPressing;
  part: PartParams;
}

/**
 * Builds a 2D Three.js Shape for a single powder-coating hanging ear
 * in local coords: X = protrusion outward from edge (0..), Y = along flange height (centered at 0).
 */
function buildEarShape(
  outerR: number,
  holeR: number,
  neckW: number,
  neckL: number
): THREE.Shape {
  const halfN = Math.min(neckW / 2, outerR - 0.1);
  const circleDx = Math.sqrt(Math.max(0.01, outerR * outerR - halfN * halfN));
  const cx = neckL + circleDx;

  const shape = new THREE.Shape();
  shape.moveTo(0, halfN);
  shape.lineTo(neckL, halfN);
  const aStart = Math.atan2(halfN, neckL - cx);
  const aEnd = Math.atan2(-halfN, neckL - cx);
  shape.absarc(cx, 0, outerR, aStart, aEnd, true);
  shape.lineTo(0, -halfN);
  shape.closePath();

  const hole = new THREE.Path();
  hole.absarc(cx, 0, holeR, 0, Math.PI * 2, false);
  shape.holes.push(hole);

  return shape;
}

/**
 * Builds a 2D THREE.Path for a circular hole or obround slot in flange local coords
 * (x = u along developed s, y = v along Z).
 */
function buildHolePath2D(
  u: number,
  v: number,
  hole: FlatHole
): THREE.Path {
  const path = new THREE.Path();
  const r = hole.diameter / 2;
  const isSlot = Boolean(hole.slotLength && hole.slotLength > hole.diameter + 0.1);
  if (!isSlot) {
    path.absarc(u, v, r, 0, Math.PI * 2, true);
    return path;
  }
  const half = Math.max(0.05, (hole.slotLength! - hole.diameter) / 2);
  // slotAngle = 0 -> along Z (+v); slotAngle = 90 -> along s (+u)
  const rad = ((hole.slotAngle ?? 0) * Math.PI) / 180;
  const du = Math.sin(rad);
  const dv = Math.cos(rad);
  const nu = -dv;
  const nv = du;

  const c1u = u - half * du;
  const c1v = v - half * dv;
  const c2u = u + half * du;
  const c2v = v + half * dv;

  const angAxis = Math.atan2(dv, du);
  path.moveTo(c1u + r * nu, c1v + r * nv);
  path.lineTo(c2u + r * nu, c2v + r * nv);
  path.absarc(c2u, c2v, r, angAxis + Math.PI / 2, angAxis - Math.PI / 2, true);
  path.lineTo(c1u - r * nu, c1v - r * nv);
  path.absarc(c1u, c1v, r, angAxis - Math.PI / 2, angAxis + Math.PI / 2, true);
  path.closePath();
  return path;
}

/**
 * Builds an exact watertight 3D BufferGeometry for a laser-cut-then-folded pressing ("Normal Cut"),
 * optionally skipping straight flange s-ranges that will be rendered with perforated ExtrudeGeometry.
 */
function buildMitredPressingGeometry(
  pressing: ComputedPressing,
  skipRanges: Array<[number, number]> = []
): THREE.BufferGeometry {
  const baseRef = pressing.profileRefChain;
  const baseOpp = pressing.profileOppChain;
  const baseS = pressing.profileChainS;
  const L = pressing.extrusionLength;

  // Merge flatLeftEdge & flatRightEdge s-stations so corner fillets and notches render accurately in 3D
  const interpAtS = (s: number) => {
    if (baseS.length === 0) return { ref: { x: 0, y: 0 }, opp: { x: 0, y: 0 } };
    if (s <= baseS[0]) return { ref: baseRef[0], opp: baseOpp[0] };
    for (let i = 0; i < baseS.length - 1; i++) {
      if (s <= baseS[i + 1] + 1e-6) {
        const span = baseS[i + 1] - baseS[i];
        const t = span > 1e-9 ? Math.max(0, Math.min(1, (s - baseS[i]) / span)) : 0;
        return {
          ref: {
            x: baseRef[i].x + (baseRef[i + 1].x - baseRef[i].x) * t,
            y: baseRef[i].y + (baseRef[i + 1].y - baseRef[i].y) * t,
          },
          opp: {
            x: baseOpp[i].x + (baseOpp[i + 1].x - baseOpp[i].x) * t,
            y: baseOpp[i].y + (baseOpp[i + 1].y - baseOpp[i].y) * t,
          },
        };
      }
    }
    const last = baseRef.length - 1;
    return { ref: baseRef[last], opp: baseOpp[last] };
  };

  const sSet = new Set<number>(baseS);
  for (const p of pressing.flatLeftEdge) sSet.add(p.s);
  for (const p of pressing.flatRightEdge) sSet.add(p.s);
  const allS = Array.from(sSet).sort((a, b) => a - b);

  const chainS: number[] = [];
  const refChain: Array<{ x: number; y: number }> = [];
  const oppChain: Array<{ x: number; y: number }> = [];
  for (const s of allS) {
    if (chainS.length > 0 && Math.abs(s - chainS[chainS.length - 1]) < 1e-4) continue;
    chainS.push(s);
    const pt = interpAtS(s);
    refChain.push(pt.ref);
    oppChain.push(pt.opp);
  }
  const M = refChain.length;

  const zL: number[] = new Array(M);
  const zR: number[] = new Array(M);
  for (let k = 0; k < M; k++) {
    const s = chainS[k];
    const zl = -L / 2 + sampleEdgeZAtS(pressing.flatLeftEdge, s);
    const zr = -L / 2 + sampleEdgeZAtS(pressing.flatRightEdge, s);
    if (zr < zl) {
      const mid = (zl + zr) * 0.5;
      zL[k] = mid;
      zR[k] = mid;
    } else {
      zL[k] = zl;
      zR[k] = zr;
    }
  }

  const positions: number[] = [];
  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };

  const pushQuad = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number
  ) => {
    pushTri(ax, ay, az, bx, by, bz, cx, cy, cz);
    pushTri(ax, ay, az, cx, cy, cz, dx, dy, dz);
  };

  const isSkippedStrip = (s0: number, s1: number) => {
    const mid = (s0 + s1) * 0.5;
    return skipRanges.some(([a, b]) => mid > a + 1e-3 && mid < b - 1e-3);
  };

  for (let k = 0; k < M - 1; k++) {
    if (isSkippedStrip(chainS[k], chainS[k + 1])) continue;
    const r0 = refChain[k];
    const r1 = refChain[k + 1];
    const o0 = oppChain[k];
    const o1 = oppChain[k + 1];
    const zl0 = zL[k];
    const zl1 = zL[k + 1];
    const zr0 = zR[k];
    const zr1 = zR[k + 1];

    pushQuad(r0.x, r0.y, zl0, r0.x, r0.y, zr0, r1.x, r1.y, zr1, r1.x, r1.y, zl1);
    pushQuad(o0.x, o0.y, zl0, o1.x, o1.y, zl1, o1.x, o1.y, zr1, o0.x, o0.y, zr0);
    pushQuad(r0.x, r0.y, zl0, r1.x, r1.y, zl1, o1.x, o1.y, zl1, o0.x, o0.y, zl0);
    pushQuad(r0.x, r0.y, zr0, o0.x, o0.y, zr0, o1.x, o1.y, zr1, r1.x, r1.y, zr1);
  }

  if (M >= 2) {
    if (!isSkippedStrip(chainS[0], chainS[1])) {
      const r0 = refChain[0];
      const o0 = oppChain[0];
      pushQuad(r0.x, r0.y, zL[0], o0.x, o0.y, zL[0], o0.x, o0.y, zR[0], r0.x, r0.y, zR[0]);
    }
    if (!isSkippedStrip(chainS[M - 2], chainS[M - 1])) {
      const rE = refChain[M - 1];
      const oE = oppChain[M - 1];
      pushQuad(
        rE.x, rE.y, zL[M - 1],
        rE.x, rE.y, zR[M - 1],
        oE.x, oE.y, zR[M - 1],
        oE.x, oE.y, zL[M - 1]
      );
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  return geom;
}

export function buildPressingModelGroup(
  pressing: ComputedPressing,
  part: PartParams
): THREE.Group | null {
  if (pressing.profilePolygon.length < 3) return null;

  const material = createSheetMetalMaterial(part.finish, { doubleSide: true });
    const edgeMat = new THREE.LineBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.65,
    });

    const L = pressing.extrusionLength;
    const partContainer = new THREE.Group();

    // Identify straight flanges that contain holes/slots so we extrude them with real see-through 3D cutouts
    const skipRanges: Array<[number, number]> = [];
    const perforatedSegGeoms: THREE.BufferGeometry[] = [];

    if (pressing.holes.length > 0) {
      for (let i = 0; i < pressing.segments.length; i++) {
        const seg = pressing.segments[i];
        const sStart = i === 0 ? 0 : pressing.bends[i - 1].flatZoneEnd;
        const sEnd = i < pressing.bends.length ? pressing.bends[i].flatZoneStart : pressing.developedHeight;
        if (sEnd <= sStart + 1) continue;

        const segHoles = pressing.holes.filter((h) => {
          const halfSpan =
            h.slotLength && h.slotLength > h.diameter + 0.1 ? h.slotLength / 2 : h.diameter / 2;
          return h.s - halfSpan >= sStart + 0.05 && h.s + halfSpan <= sEnd - 0.05;
        });
        if (segHoles.length === 0) continue;

        skipRanges.push([sStart, sEnd]);

        // Build exact 2D flange outline in local (u = s - sStart, v = -L/2 + z) including fillets/mitres/notches
        const sValsSet = new Set<number>([sStart, sEnd]);
        for (const p of pressing.flatLeftEdge) {
          if (p.s > sStart + 1e-4 && p.s < sEnd - 1e-4) sValsSet.add(p.s);
        }
        for (const p of pressing.flatRightEdge) {
          if (p.s > sStart + 1e-4 && p.s < sEnd - 1e-4) sValsSet.add(p.s);
        }
        const sVals = Array.from(sValsSet).sort((a, b) => a - b);

        const shape = new THREE.Shape();
        for (let idx = 0; idx < sVals.length; idx++) {
          const s = sVals[idx];
          const u = s - sStart;
          const v = -L / 2 + sampleEdgeZAtS(pressing.flatLeftEdge, s);
          if (idx === 0) shape.moveTo(u, v);
          else shape.lineTo(u, v);
        }
        for (let idx = sVals.length - 1; idx >= 0; idx--) {
          const s = sVals[idx];
          const u = s - sStart;
          const v = -L / 2 + sampleEdgeZAtS(pressing.flatRightEdge, s);
          shape.lineTo(u, v);
        }
        shape.closePath();

        for (const h of segHoles) {
          shape.holes.push(buildHolePath2D(h.s - sStart, -L / 2 + h.z, h));
        }

        const extrudeGeom = new THREE.ExtrudeGeometry(shape, {
          depth: part.thickness,
          bevelEnabled: false,
          curveSegments: 24,
        });

        // Place extruded flange cleanly onto 3D segment frame
        const axisX = new THREE.Vector3(seg.dir.x, seg.dir.y, 0).normalize();
        const axisY = new THREE.Vector3(0, 0, 1);
        const axisZ = new THREE.Vector3().crossVectors(axisX, axisY).normalize();
        const thickN = new THREE.Vector3(seg.thicknessNormal.x, seg.thicknessNormal.y, 0).normalize();

        const origin =
          axisZ.dot(thickN) >= 0
            ? new THREE.Vector3(seg.refStraightStart.x, seg.refStraightStart.y, 0)
            : new THREE.Vector3(seg.oppStraightStart.x, seg.oppStraightStart.y, 0);

        const mat4 = new THREE.Matrix4().makeBasis(axisX, axisY, axisZ);
        mat4.setPosition(origin);
        extrudeGeom.applyMatrix4(mat4);
        perforatedSegGeoms.push(extrudeGeom);
      }
    }

    const bodyGeom = buildMitredPressingGeometry(pressing, skipRanges);
    if (bodyGeom.attributes.position.count > 0) {
      partContainer.add(new THREE.Mesh(bodyGeom, material));
      partContainer.add(new THREE.LineSegments(new THREE.EdgesGeometry(bodyGeom, 25), edgeMat));
    } else {
      bodyGeom.dispose();
    }

    for (const pg of perforatedSegGeoms) {
      partContainer.add(new THREE.Mesh(pg, material));
      partContainer.add(new THREE.LineSegments(new THREE.EdgesGeometry(pg, 25), edgeMat));
    }

    if (pressing.ears.length > 0 && pressing.segments.length > 0) {
      const ec = part.earConfig;
      const earShape = buildEarShape(ec.outerRadius, ec.holeRadius, ec.neckWidth, ec.neckLength);
      const earBaseGeom = new THREE.ExtrudeGeometry(earShape, {
        depth: part.thickness,
        bevelEnabled: false,
        curveSegments: 20,
      });

      for (const ear of pressing.ears) {
        const seg =
          ear.edge === 'top'
            ? pressing.segments[0]
            : pressing.segments[pressing.segments.length - 1];

        const zSign = ear.side === 'right' ? 1 : -1;
        const axisX = new THREE.Vector3(0, 0, zSign);

        const segDir = new THREE.Vector3(seg.dir.x, seg.dir.y, 0).normalize();
        const inwardDir = ear.edge === 'top' ? segDir.clone() : segDir.clone().negate();
        const thickNormal = new THREE.Vector3(
          seg.thicknessNormal.x,
          seg.thicknessNormal.y,
          0
        ).normalize();

        const cross = new THREE.Vector3().crossVectors(axisX, inwardDir);
        const axisY = cross.dot(thickNormal) >= 0 ? inwardDir : inwardDir.clone().negate();
        const axisZ = new THREE.Vector3().crossVectors(axisX, axisY).normalize();

        const freeEdgePt = ear.edge === 'top' ? seg.refStart : seg.refEnd;
        const zWorld = -L / 2 + ear.edgeX;
        const distFromFreeEdge =
          ear.edge === 'top' ? ear.centerY : pressing.developedHeight - ear.centerY;
        const centerPt = new THREE.Vector3(freeEdgePt.x, freeEdgePt.y, zWorld).addScaledVector(
          inwardDir,
          distFromFreeEdge
        );
        if (axisZ.dot(thickNormal) < 0) {
          centerPt.addScaledVector(thickNormal, part.thickness);
        }

        const mat4 = new THREE.Matrix4().makeBasis(axisX, axisY, axisZ);
        mat4.setPosition(centerPt);

        const transformedEarGeom = earBaseGeom.clone();
        transformedEarGeom.applyMatrix4(mat4);
        partContainer.add(new THREE.Mesh(transformedEarGeom, material));
      }
      earBaseGeom.dispose();
    }

    return partContainer;
}

export const Preview3D: React.FC<Preview3DProps> = ({ pressing, part }) => {
  const buildModel = useCallback(
    () => buildPressingModelGroup(pressing, part),
    [
      pressing,
      part.finish,
      part.thickness,
      part.earConfig,
      part.leftEndCut,
      part.rightEndCut,
      part.endCutAngle,
    ]
  );

  return (
    <CadViewport3D
      buildModel={buildModel}
      title="3D Pressing Preview"
      subtitle={part.finish}
    />
  );
};
