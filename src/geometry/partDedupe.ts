import { SheetMetalBend, SheetMetalPart } from '../types';
import type { ExtractedStepPart } from './stepImport';

function relClose(a: number, b: number, relTol = 0.015, absTol = 25): boolean {
  return Math.abs(a - b) <= Math.max(absTol, relTol * Math.max(Math.abs(a), Math.abs(b)));
}

function bendsMatch(a: SheetMetalBend[], b: SheetMetalBend[], flipDirection: boolean): boolean {
  if (a.length !== b.length) return false;
  if (a.length === 0) return true;

  const used = new Array<boolean>(b.length).fill(false);
  for (const ba of a) {
    const targetDir = flipDirection ? (ba.direction === 'UP' ? 'DOWN' : 'UP') : ba.direction;
    let matchedIdx = -1;
    let bestErr = Infinity;
    for (let j = 0; j < b.length; j++) {
      if (used[j]) continue;
      const bb = b[j];
      if (bb.direction !== targetDir) continue;
      const angErr = Math.abs(ba.angleDeg - bb.angleDeg);
      const radErr = Math.abs(ba.insideRadius - bb.insideRadius);
      const lenErr = Math.abs(ba.bendLength - bb.bendLength);
      if (angErr <= 1.5 && radErr <= 0.5 && lenErr <= 1.5) {
        const err = angErr + radErr + lenErr;
        if (err < bestErr) {
          bestErr = err;
          matchedIdx = j;
        }
      }
    }
    if (matchedIdx < 0) return false;
    used[matchedIdx] = true;
  }
  return true;
}

function linearPartsMatch(a: ExtractedStepPart, b: ExtractedStepPart): boolean {
  if (a.sections.length !== b.sections.length) return false;
  if (Math.abs(a.extrusionLength - b.extrusionLength) > 1.5) return false;
  if (a.holes.length !== b.holes.length) return false;
  if (a.notches.length !== b.notches.length) return false;

  const n = a.sections.length;
  // Forward order match
  let fwdOk = true;
  for (let i = 0; i < n; i++) {
    if (Math.abs(a.sections[i].length - b.sections[i].length) > 1.2) {
      fwdOk = false;
      break;
    }
    if (i < n - 1 && Math.abs(a.sections[i].angle - b.sections[i].angle) > 1.5) {
      fwdOk = false;
      break;
    }
  }
  if (fwdOk) return true;

  // Reversed profile match (same part rotated 180° around extrusion axis or flipped end-for-end)
  for (const flipAngles of [false, true]) {
    let revOk = true;
    for (let i = 0; i < n; i++) {
      const bi = n - 1 - i;
      if (Math.abs(a.sections[i].length - b.sections[bi].length) > 1.2) {
        revOk = false;
        break;
      }
      if (i < n - 1) {
        const bAngle = b.sections[bi - 1].angle;
        const expected = flipAngles ? 360 - bAngle : bAngle;
        if (Math.abs(a.sections[i].angle - expected) > 1.5) {
          revOk = false;
          break;
        }
      }
    }
    if (revOk) return true;
  }

  return false;
}

/**
 * Checks whether two unfolded 3D sheet metal parts are geometrically identical
 * (orientation- and translation-invariant) so assemblies with repeated instances
 * auto-group into one part card with the combined quantity.
 */
export function areSheetMetalPartsIdentical(
  a: SheetMetalPart,
  b: SheetMetalPart,
  linearA?: ExtractedStepPart | null,
  linearB?: ExtractedStepPart | null
): boolean {
  if (Math.abs(a.thickness - b.thickness) > 0.15) return false;
  if (a.flangeCount !== b.flangeCount) return false;
  if (a.bendCount !== b.bendCount) return false;
  if (Math.abs(a.flat.cutCurves.length - b.flat.cutCurves.length) > 2) return false;

  if (!relClose(a.volumeMm3, b.volumeMm3, 0.015, 25)) return false;
  if (!relClose(a.surfaceAreaMm2, b.surfaceAreaMm2, 0.015, 25)) return false;
  if (!relClose(a.flat.flatAreaMm2, b.flat.flatAreaMm2, 0.015, 25)) return false;

  // Orientation-invariant flat blank dimensions
  const aMin = Math.min(a.flat.width, a.flat.height);
  const aMax = Math.max(a.flat.width, a.flat.height);
  const bMin = Math.min(b.flat.width, b.flat.height);
  const bMax = Math.max(b.flat.width, b.flat.height);
  if (Math.abs(aMin - bMin) > 1.5 || Math.abs(aMax - bMax) > 1.5) return false;

  // Bend multiset match (same orientation or flipped upside down)
  if (
    !bendsMatch(a.flat.bends, b.flat.bends, false) &&
    !bendsMatch(a.flat.bends, b.flat.bends, true)
  ) {
    return false;
  }

  // If both are linear pressings, verify exact section-by-section match
  if (
    linearA &&
    linearB &&
    !linearA.error &&
    !linearB.error &&
    linearA.sections.length > 0 &&
    linearB.sections.length > 0
  ) {
    if (!linearPartsMatch(linearA, linearB)) return false;
  }

  return true;
}
