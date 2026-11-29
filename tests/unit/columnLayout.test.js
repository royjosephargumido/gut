import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  allocate,
  canInsert,
  equal,
  HANDLE_PX,
  insertAfter,
  MIN_COLUMN_CELLS,
  MIN_ROW_LINES,
  minFraction,
  move,
  nearestIndex,
  normalize,
  remove,
  resizeDivider,
  swap,
  TITLE_BAR_PX,
} from '../../src/common/columnLayout.js';

function assertClose(actual, expected) {
  assert.equal(actual.length, expected.length, `length ${actual} vs ${expected}`);
  actual.forEach((a, i) => {
    assert.ok(Math.abs(a - expected[i]) < 1e-9, `index ${i}: ${a} vs ${expected[i]}`);
  });
}

test('constants', () => {
  assert.equal(HANDLE_PX, 6);
  assert.equal(MIN_COLUMN_CELLS, 20);
  assert.equal(MIN_ROW_LINES, 4);
  assert.equal(TITLE_BAR_PX, 24);
});

test('equal splits evenly and rejects bad counts', () => {
  assertClose(equal(1), [1]);
  assertClose(equal(4), [0.25, 0.25, 0.25, 0.25]);
  assert.throws(() => equal(0), RangeError);
  assert.throws(() => equal(1.5), RangeError);
});

test('insertAfter returns equal widths and the new index', () => {
  const result = insertAfter([0.7, 0.3], 0);
  assertClose(result.fractions, [1 / 3, 1 / 3, 1 / 3]);
  assert.equal(result.index, 1);
});

test('remove returns equal widths, empty for last column', () => {
  assertClose(remove([0.25, 0.25, 0.5], 1), [0.5, 0.5]);
  assert.deepEqual(remove([1], 0), []);
  assert.throws(() => remove([0.5, 0.5], 2), RangeError);
  assert.throws(() => remove([0.5, 0.5], -1), RangeError);
});

test('swap exchanges entries without mutating input', () => {
  const input = [0.2, 0.8];
  assert.deepEqual(swap(input, 0, 1), [0.8, 0.2]);
  assert.deepEqual(input, [0.2, 0.8]);
});

test('resizeDivider moves only the two neighbors', () => {
  assertClose(resizeDivider([0.5, 0.5], 0, 0.1, 0.1), [0.6, 0.4]);
  assertClose(resizeDivider([0.3, 0.3, 0.4], 1, 0.05, 0.1), [0.3, 0.35, 0.35]);
});

test('resizeDivider clamps both neighbors to minFraction', () => {
  assertClose(resizeDivider([0.5, 0.5], 0, 0.45, 0.1), [0.9, 0.1]);
  assertClose(resizeDivider([0.5, 0.5], 0, -0.45, 0.1), [0.1, 0.9]);
});

test('resizeDivider caps minFraction at half the pair', () => {
  assertClose(resizeDivider([0.2, 0.2, 0.6], 0, 0.1, 0.3), [0.2, 0.2, 0.6]);
});

test('normalize rescales and repairs invalid entries', () => {
  assertClose(normalize([1, 1, 2]), [0.25, 0.25, 0.5]);
  assertClose(normalize([Number.NaN, 0.5, -1]), [1 / 3, 1 / 3, 1 / 3]);
  assertClose(normalize([0, 0]), [0.5, 0.5]);
  assert.deepEqual(normalize([]), []);
});

test('minFraction is min column width over usable width, capped at 1/n', () => {
  assert.ok(Math.abs(minFraction(1006, 200, 6, 2) - 0.2) < 1e-9);
  assert.equal(minFraction(300, 200, 6, 2), 0.5);
  assert.equal(minFraction(4, 200, 6, 2), 0.5);
});

test('canInsert checks equal widths after adding a column and handle', () => {
  assert.equal(canInsert(2, 1012, 330, 6), true);
  assert.equal(canInsert(2, 1000, 330, 6), false);
  assert.equal(canInsert(1, 406, 200, 6), true);
});

test('allocate produces integer columns separated by handles', () => {
  assert.deepEqual(allocate([0.5, 0.5], 1006, 6), [
    { x: 0, width: 500 },
    { x: 506, width: 500 },
  ]);
  assert.deepEqual(allocate([1 / 3, 1 / 3, 1 / 3], 1000, 6), [
    { x: 0, width: 329 },
    { x: 335, width: 329 },
    { x: 670, width: 330 },
  ]);
  assert.deepEqual(allocate([1], 640, 6), [{ x: 0, width: 640 }]);
  assert.deepEqual(allocate([], 640, 6), []);
});

test('move moves forward and backward without mutating', () => {
  const input = ['a', 'b', 'c', 'd'];
  assert.deepEqual(move(input, 0, 2), ['b', 'c', 'a', 'd']);
  assert.deepEqual(input, ['a', 'b', 'c', 'd']);
  assert.deepEqual(move(input, 3, 1), ['a', 'd', 'b', 'c']);
  assert.deepEqual(input, ['a', 'b', 'c', 'd']);
  const pair = ['a', 'b'];
  const same = move(pair, 1, 1);
  assert.deepEqual(same, ['a', 'b']);
  assert.notEqual(same, pair);
  assert.deepEqual(pair, ['a', 'b']);
});

test('move rejects out-of-range indices', () => {
  assert.throws(() => move(['a'], 1, 0), RangeError);
  assert.throws(() => move(['a', 'b'], 0, 2), RangeError);
  assert.throws(() => move(['a', 'b'], -1, 0), RangeError);
  assert.throws(() => move(['a', 'b'], 0.5, 1), RangeError);
});

test('nearestIndex picks the closest center', () => {
  const source = [
    { x: 0, width: 500 },
    { x: 506, width: 500 },
  ];
  const target = [
    { x: 0, width: 329 },
    { x: 335, width: 329 },
    { x: 670, width: 330 },
  ];
  // Target centers are 164.5, 499.5, and 835.
  assert.equal(nearestIndex(source, 1, target), 2);
  assert.equal(nearestIndex(source, 0, target), 0);
  assert.equal(nearestIndex([{ x: 400, width: 200 }], 0, target), 1);
});

test('nearestIndex breaks ties toward the lower index and handles rows of different lengths', () => {
  const source = [{ x: 0, width: 100 }];
  assert.equal(
    nearestIndex(source, 0, [
      { x: 0, width: 40 },
      { x: 60, width: 40 },
    ]),
    0
  );
  assert.equal(nearestIndex(source, 0, [{ x: 900, width: 100 }]), 0);
  assert.equal(
    nearestIndex(
      [
        { x: 0, width: 500 },
        { x: 506, width: 500 },
      ],
      1,
      [{ x: 0, width: 1006 }]
    ),
    0
  );
});

test('nearestIndex rejects bad input', () => {
  const source = [{ x: 0, width: 100 }];
  assert.throws(() => nearestIndex(source, 5, [{ x: 0, width: 100 }]), RangeError);
  assert.throws(() => nearestIndex(source, 0, []), RangeError);
});
