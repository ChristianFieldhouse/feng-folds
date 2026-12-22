import { expect, it } from 'vitest';
import { Vector3 } from 'three';
import { analyseMember, mark } from './assembly';
import type { SheetMetalPart } from '../types';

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
