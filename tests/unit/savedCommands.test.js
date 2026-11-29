import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromPairs, normalizeEntry, removeEntry, toPairs, upsertEntry } from '../../src/common/savedCommands.js';

test('normalizeEntry trims, collapses the name, and keeps command spacing', () => {
  assert.deepEqual(normalizeEntry('  Dev \t server ', ' clear && echo "a  b"\n'), {
    name: 'Dev server',
    command: 'clear && echo "a  b"',
  });
});

test('normalizeEntry falls back to the command for a missing name', () => {
  assert.deepEqual(normalizeEntry('  ', 'bun test'), { name: 'bun test', command: 'bun test' });
  assert.deepEqual(normalizeEntry(null, 'bun test'), { name: 'bun test', command: 'bun test' });
});

test('normalizeEntry rejects an empty or non-string command', () => {
  assert.equal(normalizeEntry('Dev', '   '), null);
  assert.equal(normalizeEntry('Dev', 3), null);
});

test('fromPairs drops malformed pairs and round-trips with toPairs', () => {
  const entries = fromPairs([['Dev', 'bun run dev'], ['', 'bun test'], ['Empty', ''], 'junk', null]);
  assert.deepEqual(entries, [
    { name: 'Dev', command: 'bun run dev' },
    { name: 'bun test', command: 'bun test' },
  ]);
  assert.deepEqual(toPairs(entries), [
    ['Dev', 'bun run dev'],
    ['bun test', 'bun test'],
  ]);
  assert.deepEqual(fromPairs(undefined), []);
});

test('upsertEntry appends, replaces by index, and ignores an empty command', () => {
  const one = upsertEntry([], null, 'Dev', 'bun run dev');
  assert.deepEqual(one, [{ name: 'Dev', command: 'bun run dev' }]);
  const two = upsertEntry(one, null, 'Test', 'bun test');
  assert.equal(two.length, 2);
  const edited = upsertEntry(two, 0, 'Dev', 'clear && bun run dev');
  assert.deepEqual(edited[0], { name: 'Dev', command: 'clear && bun run dev' });
  assert.deepEqual(edited[1], two[1]);
  assert.equal(upsertEntry(two, 0, 'Dev', '  '), two);
  assert.equal(upsertEntry(two, 9, 'X', 'x').length, 3);
});

test('removeEntry removes only the given index', () => {
  const list = fromPairs([
    ['A', 'a'],
    ['B', 'b'],
    ['C', 'c'],
  ]);
  assert.deepEqual(
    removeEntry(list, 1).map(e => e.name),
    ['A', 'C']
  );
  assert.deepEqual(removeEntry(list, 7), list);
});
