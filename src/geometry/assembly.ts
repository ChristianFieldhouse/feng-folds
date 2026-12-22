import { Vector3 } from 'three';
import type { SheetMetalPart } from '../types';

export type Kind = 'Sheet metal' | 'Profile';
export const mm = (v: number) => Number(v.toFixed(2)).toString();
export const world = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
export const mark = (i: number) => 'P' + String(i + 1).padStart(2, '0');

export function extent(points: number[], axis: Vector3) {
  let lo = Infinity,
    hi = -Infinity;
  const p = new Vector3();
  for (let i = 0; i < points.length; i += 3) {
    const t = p.fromArray(points, i).dot(axis);
    lo = Math.min(lo, t);
    hi = Math.max(hi, t);
  }
  return { lo, hi, span: hi - lo };
}

// Work in the member's local frame without moving the mesh used by the GA.
export function analyseMember(part: SheetMetalPart) {
  const { edgePositions: edges, positions, indices, faceIds } = part.mesh;
  const families: { axis: Vector3; score: number }[] = [];
  for (let i = 0; i < edges.length; i += 6) {
    const axis = new Vector3().fromArray(edges, i + 3).sub(new Vector3().fromArray(edges, i));
    const score = axis.lengthSq();
    if (score < 1e-8) continue;
    axis.normalize();
    const group = families.find((g) => Math.abs(g.axis.dot(axis)) > 0.999999);
    if (group) group.score += score;
    else if (families.length < 256) families.push({ axis, score });
  }
  families.sort((a, b) => b.score - a.score);
  const x = families[0]?.axis.clone() ?? world[0].clone();
  const dominant = x.toArray().sort((a, b) => Math.abs(b) - Math.abs(a))[0];
  if (dominant < 0) x.negate();
  const transverse =
    families.find((g) => Math.abs(g.axis.dot(x)) < 0.0001)?.axis ??
    world.find((v) => Math.abs(x.dot(v)) < 0.9)!;
  const z = new Vector3().crossVectors(x, transverse).normalize();
  const y = new Vector3().crossVectors(z, x);
  const axes = [x, y, z];
  const [length, width, height] = axes.map((v) => extent(positions, v));
  const size = [length.span, width.span, height.span];
  const name = part.rawName;
  const stock =
    /(?:^|[^a-z])(?:rhs|shs|chs|ipe|hea|heb|pfc|ub|uc|tube|pipe|weldment|angle iron|channel|structural member|box section|hollow section|extrusion|round bar|flat bar)(?![a-z])/i.test(
      name,
    );
  const sheet = /base[- _]?flange|sheet[- _]?metal|plate/i.test(name);
  // A closed rectangular section has opposing inner and outer skins on both axes.
  const skins = [new Set<number>(), new Set<number>()];
  const ends = [new Map<number, number>(), new Map<number, number>()];
  const vertex = (i: number) => new Vector3().fromArray(positions, 3 * indices[i]);
  for (let i = 0; i < indices.length; i += 3) {
    const a = vertex(i),
      b = vertex(i + 1),
      c = vertex(i + 2);
    const normal = part.mesh.planarNormals?.[faceIds[i / 3]];
    if (normal === null) continue;
    const n = normal ? new Vector3(...normal) : b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    const d = Math.abs(n.dot(x));
    if (d < 1e-5) {
      [y, z].forEach((v, j) => {
        if (Math.abs(n.dot(v)) > 0.999999) skins[j].add(Math.round(a.dot(v) * 100));
      });
    } else {
      [length.lo, length.hi].forEach((t, j) => {
        if ([a, b, c].some((v) => Math.abs(v.dot(x) - t) < 0.01))
          ends[j].set(faceIds[i / 3], (Math.acos(Math.min(1, d)) * 180) / Math.PI);
      });
    }
  }
  const long = size[0] > 1.5 * Math.max(size[1], size[2]);
  const walls = skins.flatMap((s) => {
    const offsets = [...s].sort((a, b) => a - b);
    if (offsets.length !== 4) return [];
    return [(offsets[1] - offsets[0]) / 100, (offsets[3] - offsets[2]) / 100];
  });
  const wall =
    walls.length === 4 && Math.max(...walls) - Math.min(...walls) < 0.03
      ? walls.reduce((a, b) => a + b) / 4
      : undefined;
  // Exclude the bore of rectangular hollow sections, including its corner radii.
  // Use the CAD surfaces directly, so tessellation at mitres cannot change the area.
  let insideMm2 = 0;
  if (wall && part.mesh.surfaceFaces) {
    const centre = y
      .clone()
      .multiplyScalar((width.lo + width.hi) / 2)
      .addScaledVector(z, (height.lo + height.hi) / 2);
    part.mesh.surfaceFaces.forEach(({ area, centre: point, concaveAxis }, id) => {
      const radial = new Vector3(...point).sub(centre);
      if (
        Math.abs(radial.dot(y)) > width.span / 2 - wall + 0.03 ||
        Math.abs(radial.dot(z)) > height.span / 2 - wall + 0.03
      )
        return;
      const normal = part.mesh.planarNormals?.[id];
      if (normal) {
        const n = new Vector3(...normal);
        if (Math.abs(n.dot(x)) < 1e-5 && n.dot(radial) < 0) insideMm2 += area;
      } else if (concaveAxis && Math.abs(new Vector3(...concaveAxis).dot(x)) > 0.999999) {
        insideMm2 += area;
      }
    });
  }
  const profileAreaMm2 = part.surfaceAreaMm2 - insideMm2;
  // Multiple parallel planes also occur on open folded sheets. Opposing
  // wall pairs or a consistent wrap are needed to infer a hollow section.
  const wraps =
    part.flat?.bends.length >= 3 &&
    part.flat.bends.every((b) => b.direction === part.flat.bends[0].direction);
  const closed =
    wall !== undefined ||
    (skins.every((s) => s.size >= 4) && wraps && part.verification.status !== 'pass');
  const bulky = Math.min(size[1], size[2]) > 0.28 * Math.max(size[1], size[2]);
  const flatPlate =
    part.verification.status === 'pass' &&
    part.bendCount === 0 &&
    Math.min(...size) <= part.thickness + 0.05 &&
    !wall;
  const profile =
    (stock && !(flatPlate && /rhs|shs|tube|box section|hollow section/i.test(name))) ||
    (long && bulky && part.faceCount === 6 && !part.flangeCount) ||
    (!sheet && long && (closed || (bulky && !part.bendCount) || part.verification.status === 'fail'));
  const kind: Kind = profile ? 'Profile' : 'Sheet metal';
  const cuts = ends.map((end) => {
    const angles = [...new Set([...end.values()].map((a) => a.toFixed(1)))];
    return angles.length === 1 ? angles[0] + '°' : 'Check end';
  });
  const cutNormals = ends.map((end) => {
    const normals = [...end.keys()].map((id) => part.mesh.planarNormals?.[id]);
    const first = normals[0];
    if (!first) return null;
    const n = new Vector3(...first);
    return normals.every((v) => v && Math.abs(n.dot(new Vector3(...v))) > 0.999999) ? n : null;
  });
  return {
    axes,
    size,
    cuts,
    cutNormals,
    kind,
    wall,
    profileAreaMm2,
    reason: stock || sheet ? 'STEP name' : 'Geometry estimate',
  };
}

export interface Item {
  part: SheetMetalPart;
  info: ReturnType<typeof analyseMember>;
  kind: Kind;
  name: string;
  material: string;
  density: number;
}

// Compare face centres in a local right-handed frame. Only rigid rotations
// are allowed so opposite-handed cuts are not merged just because mass matches.
const shapeKeys = new WeakMap<SheetMetalPart, string>();
function shapeKey({ part, info }: Item): string {
  const cached = shapeKeys.get(part);
  if (cached) return cached;
  const faces = part.mesh.surfaceFaces;
  if (!faces?.length) return part.id;
  const centre = faces
    .reduce((s, f) => s.add(new Vector3(...f.centre)), new Vector3())
    .divideScalar(faces.length);
  const points = faces.map((f) => {
    const p = new Vector3(...f.centre).sub(centre);
    return { area: Math.round(f.area * 100), xyz: info.axes.map((a) => Math.round(p.dot(a) * 100)) };
  });
  let best: string | undefined;
  for (let i = 0; i < 3; i++)
    for (const order of [1, -1]) {
      const j = (i + order + 3) % 3,
        k = 3 - i - j;
      for (const a of [1, -1])
        for (const b of [1, -1]) {
          const key = points
            .map(({ area, xyz }) => [area, xyz[i] * a, xyz[j] * b, xyz[k] * a * b * order].join(','))
            .sort()
            .join(';');
          if (best === undefined || key < best) best = key;
        }
    }
  const key = [part.volumeMm3, part.surfaceAreaMm2, best].join('/');
  shapeKeys.set(part, key);
  return key;
}

export function assemblyMarks(items: Item[]): string[][] {
  const groups = new Map<string, string[]>();
  return items.map((item, i) => {
    const key = [item.kind, item.material, shapeKey(item)].join('|');
    const marks = groups.get(key) ?? [];
    marks.push(mark(i));
    groups.set(key, marks);
    return marks;
  });
}
