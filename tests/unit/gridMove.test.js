import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptsTerminalDrop, moveTerminal } from '../../src/common/gridMove.js';

const at = (row, column) => ({ row, column });

function frozen(rows) {
  return Object.freeze(rows.map(row => Object.freeze([...row])));
}

test('push within a row moves forward', () => {
  assert.deepEqual(moveTerminal([['A', 'B', 'C', 'D']], at(0, 0), at(0, 2), 'push'), [['B', 'C', 'A', 'D']]);
});

test('push within a row moves backward', () => {
  assert.deepEqual(moveTerminal([['A', 'B', 'C', 'D']], at(0, 3), at(0, 1), 'push'), [['A', 'D', 'B', 'C']]);
});

test('adjacent push equals swap', () => {
  const rows = [['A', 'B', 'C', 'D']];
  const pushed = moveTerminal(rows, at(0, 1), at(0, 2), 'push');
  assert.deepEqual(pushed, [['A', 'C', 'B', 'D']]);
  assert.deepEqual(pushed, moveTerminal(rows, at(0, 1), at(0, 2), 'swap'));
});

test('self drop is a no-op for either behavior', () => {
  const rows = [['A', 'B'], ['C']];
  for (const behavior of ['swap', 'push']) {
    const result = moveTerminal(rows, at(0, 1), at(0, 1), behavior);
    assert.deepEqual(result, rows);
    assert.notEqual(result, rows);
  }
});

test('swap and push within a row differ when terminals lie between', () => {
  const rows = [['T1', 'T2', 'T3']];
  assert.deepEqual(moveTerminal(rows, at(0, 0), at(0, 2), 'swap'), [['T3', 'T2', 'T1']]);
  assert.deepEqual(moveTerminal(rows, at(0, 0), at(0, 2), 'push'), [['T2', 'T3', 'T1']]);
});

test('swap across rows exchanges positions, and push across rows equals swap', () => {
  const rows = [['A', 'B'], ['C']];
  const swapped = moveTerminal(rows, at(0, 1), at(1, 0), 'swap');
  assert.deepEqual(swapped, [['A', 'C'], ['B']]);
  assert.deepEqual(moveTerminal(rows, at(0, 1), at(1, 0), 'push'), swapped);
});

test('out-of-range positions throw RangeError', () => {
  const rows = [['A', 'B'], ['C']];
  for (const behavior of ['swap', 'push']) {
    assert.throws(() => moveTerminal(rows, at(0, 0), at(2, 0), behavior), RangeError);
    assert.throws(() => moveTerminal(rows, at(-1, 0), at(0, 0), behavior), RangeError);
    assert.throws(() => moveTerminal(rows, at(0, 0), at(0, 5), behavior), RangeError);
    assert.throws(() => moveTerminal(rows, at(0, 1.5), at(0, 0), behavior), RangeError);
    assert.throws(() => moveTerminal(rows, at(1, 1), at(1, 1), behavior), RangeError);
    assert.throws(() => moveTerminal(rows, at(0, 0), undefined, behavior), RangeError);
  }
});

test('an unknown behavior throws RangeError', () => {
  assert.throws(() => moveTerminal([['A', 'B']], at(0, 0), at(0, 1), 'copy'), RangeError);
  assert.throws(() => moveTerminal([['A', 'B']], at(0, 0), at(0, 0), 'copy'), RangeError);
});

test('input is never mutated', () => {
  const rows = frozen([
    ['A', 'B', 'C'],
    ['D', 'E'],
  ]);
  const moves = [
    [at(0, 0), at(0, 2)],
    [at(0, 2), at(0, 0)],
    [at(0, 1), at(1, 0)],
    [at(1, 1), at(1, 1)],
  ];
  for (const behavior of ['swap', 'push']) {
    for (const [from, to] of moves) {
      const result = moveTerminal(rows, from, to, behavior);
      assert.notEqual(result, rows);
      result.forEach((row, i) => {
        assert.notEqual(row, rows[i]);
      });
    }
  }
  assert.deepEqual(rows, [
    ['A', 'B', 'C'],
    ['D', 'E'],
  ]);
});

test('acceptsTerminalDrop requires the column type, move support, and a different source', () => {
  const a = {};
  const b = {};
  assert.equal(acceptsTerminalDrop({ hasColumnType: false, supportsMove: true, source: a, self: b }), false);
  assert.equal(acceptsTerminalDrop({ hasColumnType: true, supportsMove: false, source: a, self: b }), false);
  assert.equal(acceptsTerminalDrop({ hasColumnType: true, supportsMove: true, source: null, self: b }), false);
  assert.equal(acceptsTerminalDrop({ hasColumnType: true, supportsMove: true, source: b, self: b }), false);
  assert.equal(acceptsTerminalDrop({ hasColumnType: true, supportsMove: true, source: a, self: b }), true);
});
