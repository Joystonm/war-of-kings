import test from 'node:test';
import assert from 'node:assert/strict';
import {
  baseHeading,
  headingToward,
  isDarkSquare,
  isLightSquare,
  knightPath,
  samplePolyline,
  squareToBoardPoint,
  squareToWorld,
  worldToSquare,
} from '../src/utils/boardCoordinates.ts';

test('a1 is bottom-left for White and h8 is top-right', () => {
  assert.deepEqual(squareToWorld('a1'), [-3.5, 0, 3.5]);
  assert.deepEqual(squareToWorld('h1'), [3.5, 0, 3.5]);
  assert.deepEqual(squareToWorld('a8'), [-3.5, 0, -3.5]);
  assert.deepEqual(squareToWorld('h8'), [3.5, 0, -3.5]);
  assert.deepEqual(squareToWorld('e2', 0.25), [0.5, 0.25, 2.5]);
});

test('world coordinates round-trip back to algebraic squares', () => {
  for (const file of 'abcdefgh') {
    for (const rank of '12345678') {
      const square = `${file}${rank}`;
      const [x, , z] = squareToWorld(square);
      assert.equal(worldToSquare(x, z), square);
    }
  }
  assert.equal(worldToSquare(99, 0), null);
  assert.equal(worldToSquare(-3.5, 3.5), 'a1');
});

test('square colours follow standard chess (a1 dark, h1 light)', () => {
  assert.equal(isDarkSquare('a1'), true);
  assert.equal(isLightSquare('h1'), true);
  assert.equal(isLightSquare('a8'), true);
  assert.equal(isDarkSquare('h8'), true);
});

test('knight path is an exact L: two squares then one', () => {
  const from = squareToBoardPoint('b1');
  const to = squareToBoardPoint('c3');
  const path = knightPath(from, to);
  assert.equal(path.length, 3);
  assert.deepEqual(path[0], from);
  assert.deepEqual(path[1], { x: from.x, z: from.z - 2 });
  assert.deepEqual(path[2], to);

  const mid = samplePolyline(path, 0.5);
  // Midpoint of the L lies on the first leg, not on the straight line between start and end.
  assert.equal(mid.point.x, from.x);
  assert.equal(mid.point.z, from.z - 1.5);
  assert.notEqual(mid.point.x, (from.x + to.x) / 2);
  assert.notEqual(mid.point.z, (from.z + to.z) / 2);

  const g1 = knightPath(squareToBoardPoint('g1'), squareToBoardPoint('f3'));
  assert.deepEqual(g1[1], { x: 2.5, z: 1.5 });
});

test('headings and base facing point each army at the other', () => {
  assert.equal(baseHeading('w'), Math.PI);
  assert.equal(baseHeading('b'), 0);
  const heading = headingToward(squareToBoardPoint('e2'), squareToBoardPoint('e4'));
  assert.ok(Math.abs(heading - Math.PI) < 1e-9, 'White moving up the board faces -Z');
  const blackHeading = headingToward(squareToBoardPoint('e7'), squareToBoardPoint('e5'));
  assert.ok(Math.abs(blackHeading) < 1e-9, 'Black moving down the board faces +Z');
});
