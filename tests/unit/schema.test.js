import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSchemaKeys } from './helpers/readSchema.js';

const EXPECTED = {
  'toggle-shortcut': { type: 'as', def: "['F11']" },
  'hide-on-focus-loss': { type: 'b', def: 'true' },
  monitor: { type: 's', def: "'pointer'", choices: ['pointer', 'primary'] },
  'window-position': { type: 's', def: "'top'", choices: ['top', 'bottom', 'left', 'right'] },
  'animation-duration-ms': { type: 'i', def: '150', range: [0, 500] },
  'width-percent': { type: 'i', def: '100', range: [20, 100] },
  'height-percent': { type: 'i', def: '45', range: [15, 100] },
  'use-system-font': { type: 'b', def: 'true' },
  'custom-font': { type: 's', def: "'Monospace 11'" },
  'color-scheme': {
    type: 's',
    def: "'system'",
    choices: ['system', 'gnome-light', 'gnome-dark', 'solarized-light', 'solarized-dark'],
  },
  'background-opacity': { type: 'i', def: '100', range: [50, 100] },
  'shell-command': { type: 's', def: "''" },
  'saved-commands': { type: 'a(ss)', def: '[]' },
  'scrollback-lines': { type: 'i', def: '10000', range: [0, 1000000] },
  'drop-behavior': { type: 's', def: "'swap'", choices: ['swap', 'push'] },
};

test('schema has the expected id and path', () => {
  const { xml } = readSchemaKeys();
  assert.match(xml, /<schema id="org\.gnome\.shell\.extensions\.gut" path="\/org\/gnome\/shell\/extensions\/gut\/">/);
});

for (const [name, want] of Object.entries(EXPECTED)) {
  test(`schema key ${name}`, () => {
    const got = readSchemaKeys().keys.get(name);
    assert.ok(got, `missing key ${name}`);
    assert.equal(got.type, want.type);
    assert.equal(got.def, want.def);
    assert.deepEqual(got.range, want.range ?? null);
    assert.deepEqual(got.choices, want.choices ?? []);
  });
}

test('every shortcut key is an array of strings', () => {
  const shortcutKeys = [...readSchemaKeys().keys].filter(([name]) => name.startsWith('shortcut-'));
  assert.equal(shortcutKeys.length, 26);
  for (const [name, key] of shortcutKeys) assert.equal(key.type, 'as', name);
});
