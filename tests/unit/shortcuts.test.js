import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTIONS, actionById, defaultBindings, findConflicts, normalizeAccel } from '../../src/common/shortcuts.js';
import { readSchemaKeys } from './helpers/readSchema.js';

test('ACTIONS lists the 26 actions in spec order', () => {
  assert.deepEqual(
    ACTIONS.map(a => a.id),
    [
      'new-column',
      'new-row',
      'close-column',
      'focus-left',
      'focus-right',
      'focus-up',
      'focus-down',
      'move-column-left',
      'move-column-right',
      'equalize-columns',
      'new-tab',
      'close-tab',
      'next-tab',
      'prev-tab',
      'goto-tab-1',
      'goto-tab-2',
      'goto-tab-3',
      'goto-tab-4',
      'goto-tab-5',
      'goto-tab-6',
      'goto-tab-7',
      'goto-tab-8',
      'goto-tab-9',
      'copy',
      'paste',
      'preferences',
    ]
  );
});

test('ACTIONS entries carry label, settings key and defaults', () => {
  assert.deepEqual(actionById('move-column-right'), {
    id: 'move-column-right',
    label: 'Move column right',
    settingsKey: 'shortcut-move-column-right',
    defaults: ['<Alt><Shift>l'],
  });
  assert.deepEqual(actionById('goto-tab-7').defaults, ['<Alt>7']);
  assert.equal(actionById('goto-tab-7').label, 'Go to tab 7');
  assert.deepEqual(actionById('copy').defaults, ['<Ctrl><Shift>c']);
  assert.deepEqual(actionById('preferences').defaults, ['<Alt>comma']);
  assert.deepEqual(actionById('new-row'), {
    id: 'new-row',
    label: 'New row',
    settingsKey: 'shortcut-new-row',
    defaults: ['<Alt><Shift>d'],
  });
  assert.equal(actionById('focus-up').label, 'Focus terminal above');
  assert.deepEqual(actionById('focus-up').defaults, ['<Alt>k']);
  assert.equal(actionById('focus-down').label, 'Focus terminal below');
  assert.deepEqual(actionById('focus-down').defaults, ['<Alt>j']);
  assert.equal(actionById('equalize-columns').label, 'Equalize sizes');
  assert.equal(actionById('nope'), undefined);
  assert.ok(Object.isFrozen(ACTIONS));
});

test('defaultBindings returns a fresh mutable copy', () => {
  const a = defaultBindings();
  a['new-column'].push('<Alt>x');
  assert.deepEqual(defaultBindings()['new-column'], ['<Alt>d']);
  assert.equal(Object.keys(a).length, 26);
});

test('schema shortcut keys match ACTIONS exactly', () => {
  const { keys } = readSchemaKeys();
  const schemaShortcutKeys = [...keys.keys()].filter(k => k.startsWith('shortcut-'));
  assert.deepEqual(schemaShortcutKeys.sort(), ACTIONS.map(a => a.settingsKey).sort());
  for (const action of ACTIONS) {
    const raw = keys.get(action.settingsKey).def.replaceAll('&lt;', '<').replaceAll('&gt;', '>');
    const parsed = [...raw.matchAll(/'([^']*)'/g)].map(m => m[1]);
    assert.deepEqual(parsed, action.defaults, action.id);
  }
});

test('normalizeAccel canonicalizes modifiers and keys', () => {
  assert.equal(normalizeAccel('<Alt>d'), '<Alt>d');
  assert.equal(normalizeAccel('<Shift><Alt>H'), '<Alt><Shift>h');
  assert.equal(normalizeAccel('<Control><Shift>c'), '<Ctrl><Shift>c');
  assert.equal(normalizeAccel('<Primary>c'), '<Ctrl>c');
  assert.equal(normalizeAccel('<mod1>x'), '<Alt>x');
  assert.equal(normalizeAccel('<super><ctrl>Page_Down'), '<Ctrl><Super>Page_Down');
  assert.equal(normalizeAccel('F11'), 'F11');
  assert.equal(normalizeAccel('<alt>equal'), '<Alt>equal');
});

test('normalizeAccel rejects invalid input', () => {
  assert.equal(normalizeAccel('<Alt>'), null);
  assert.equal(normalizeAccel(''), null);
  assert.equal(normalizeAccel('<Hyper>x'), null);
  assert.equal(normalizeAccel('<Alt>a b'), null);
  assert.equal(normalizeAccel('<Alt>a>'), null);
  assert.equal(normalizeAccel(null), null);
});

test('findConflicts is empty for defaults', () => {
  assert.deepEqual(findConflicts(defaultBindings()), []);
});

test('findConflicts reports accelerators shared across actions', () => {
  assert.deepEqual(
    findConflicts({
      'new-column': ['<Alt>d'],
      copy: ['<Ctrl><Shift>c', '<Control><Shift>C'],
      'new-tab': ['<alt>D', 'garbage<'],
      paste: ['<Shift><Ctrl>c'],
    }),
    [
      { accel: '<Alt>d', actionIds: ['new-column', 'new-tab'] },
      { accel: '<Ctrl><Shift>c', actionIds: ['copy', 'paste'] },
    ]
  );
});
