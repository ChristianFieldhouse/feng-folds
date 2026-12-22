import { expect, it } from 'vitest';
import { Vector3 } from 'three';
import { analyseMember, assemblyMarks, mark } from './assembly';
import type { SheetMetalPart } from '../types';
import { parseSolidMetaFromStep } from './sheetMetalUnfolder';

it('matches equal-face-count bodies in representation order, not STEP entity order', () => {
  const solids = parseSolidMetaFromStep(`DATA;
    #1=MANIFOLD_SOLID_BREP('Tube',#3);
    #2=MANIFOLD_SOLID_BREP('Plate',#4);
    #3=CLOSED_SHELL('',(#11,#12));
    #4=CLOSED_SHELL('',(#13,#14));
    #5=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#2,#1,#7),#8);
    ENDSEC;`);
  expect(solids.map((s) => s.name)).toEqual(['Plate', 'Tube']);
});

function member(rawName: string, height: number) {
  const point = (x: number, y: number, z: number) =>
    new Vector3(x, y, z)
      .applyAxisAngle(new Vector3(0, 0, 1), Math.PI / 5)
      .add(new Vector3(500, 700, 320))
      .toArray();
  const a = point(0, 0, 0),
    b = point(900, 0, 0),
    c = point(0, 60, 0),
    d = point(0, 0, height);
  return {
    rawName,
    bendCount: 0,
    verification: { status: 'pass' },
    mesh: {
      positions: [...a, ...b, ...c, ...d, ...point(900, 60, 0), ...point(900, 0, height)],
      edgePositions: [...a, ...b, ...a, ...c, ...a, ...d],
      indices: [0, 2, 3, 1, 4, 5],
      faceIds: [0, 1],
    },
  } as unknown as SheetMetalPart;
}
it('measures a rotated member without moving its GA geometry', () => {
  const p = member('RHS60x40x3', 40);
  const original = p.mesh.positions.slice();
  const info = analyseMember(p);
  expect(info.kind).toBe('Profile');
  expect(info.size.map(Math.round)).toEqual([900, 60, 40]);
  expect(info.cuts).toEqual(['0.0°', '0.0°']);
  expect(p.mesh.positions).toEqual(original);
});
it('distinguishes plain plates and bars and respects explicit names', () => {
  expect(analyseMember(member('Solid1', 3)).kind).toBe('Sheet metal');
  expect(analyseMember(member('Solid1', 60)).kind).toBe('Profile');
  expect(analyseMember(member('Base-Flange1', 20)).kind).toBe('Sheet metal');
  expect(analyseMember(member('Flat bar 60x3', 3)).kind).toBe('Profile');
});
it('assigns distinct marks for each occurrence', () => {
  expect([0, 1, 99].map(mark)).toEqual(['P01', 'P02', 'P100']);
});
it('counts translated repeats but separates changed material and hole locations', () => {
  function item(offset: number, hole: number, material: string) {
    const part = member('SHS', 60);
    part.mesh.surfaceFaces = [
      { area: 55, centre: [offset, 0, 0] },
      { area: 55, centre: [offset+900, 0, 0] },
      { area: 10, centre: [offset+hole, 30, 0] },
    ];
    const info = analyseMember(part);
    return { part, info, kind: info.kind, name: part.rawName, material, density: 1 };
  }
  const groups = assemblyMarks([item(0,50,'A'),item(25,50,'A'),item(0,70,'A'),item(0,50,'B')]);
  expect(groups).toEqual([['P01','P02'],['P01','P02'],['P03'],['P04']]);
});
it('keeps solid stock with no opposing sheet faces out of flat-pattern validation', () => {
  const bar = member('Base-Flange42', 45);
  bar.faceCount = 6;
  bar.flangeCount = 0;
  bar.verification.status = 'fail';
  expect(analyseMember(bar).kind).toBe('Profile');
});

it('subtracts the four bore walls but keeps both cut ends on a 100 × 100 × 5 box', () => {
  const p = member('SHS100x100x5', 100);
  const mesh = p.mesh;
  mesh.edgePositions = [0, 0, 0, 1000, 0, 0, 0, 0, 0, 0, 100, 0];
  mesh.positions = [];
  mesh.indices = [];
  mesh.faceIds = [];
  mesh.planarNormals = [];
  mesh.surfaceFaces = [];
  for (const axis of [1, 2]) {
    for (const [offset, sign] of [
      [0, -1],
      [5, 1],
      [95, -1],
      [100, 1],
    ]) {
      const normal: [number, number, number] = [0, 0, 0];
      normal[axis] = sign;
      const centre: [number, number, number] = [500, 50, 50];
      centre[axis] = offset;
      const i = mesh.positions.length / 3;
      mesh.positions.push(0, centre[1], centre[2], 1000, centre[1], centre[2], ...centre);
      mesh.indices.push(i, i + 1, i + 2);
      mesh.faceIds.push(mesh.planarNormals.length);
      mesh.planarNormals.push(normal);
      mesh.surfaceFaces.push({ centre, area: offset === 5 || offset === 95 ? 90000 : 100000 });
    }
  }
  p.surfaceAreaMm2 = 760000 + 2 * 1900;
  expect(analyseMember(p).profileAreaMm2).toBe(403800);
});
