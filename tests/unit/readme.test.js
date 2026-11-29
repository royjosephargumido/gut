import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ACTIONS } from '../../src/common/shortcuts.js';

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

test('README shortcut table matches ACTIONS', () => {
  const rows = [...read('README.md').matchAll(/^\| (.+?) \| `([^`]+)` \|$/gm)].map(m => [m[1], m[2]]);
  assert.deepEqual(rows, [
    ['Show or hide gut (global)', 'F11'],
    ...ACTIONS.map(action => [action.label, action.defaults[0]]),
  ]);
});

test('README shows the logo and the VTE install command', () => {
  const readme = read('README.md');
  assert.match(readme, /<img src="data\/icons\/gut-logo\.svg"/);
  assert.match(readme, /sudo apt install gir1\.2-vte-3\.91/);
  assert.match(readme, /tools\/install\.sh/);
});

test('logo is an SVG', () => {
  assert.match(read('data/icons/gut-logo.svg'), /^<svg [^>]*viewBox="0 0 77 165"/);
});

test('manual checklist covers every drop-down behavior from the spec', () => {
  const checklist = read('tests/manual-checklist.md');
  const topics = [
    'F11',
    'focus',
    'animation',
    'resize',
    'monitor',
    'Hide when focus is lost',
    'log out',
    'Preferences',
    'lock',
    'top bar',
    'Configuration',
    'About',
    'Pin',
    'Add Column',
    'Add Row',
    'Hide',
    'Alt+Shift+D',
    'Alt+K',
    'Alt+J',
    'row',
    'title bar',
    'Close terminal?',
    'drag',
    'Swap terminals',
    'Push terminals',
    'Escape',
    'overview',
    'Desktop Icons NG',
    'Yaru',
    'Window position',
  ];
  for (const topic of topics) assert.ok(checklist.includes(topic), `checklist mentions ${topic}`);
  assert.ok((checklist.match(/^- \[ \]/gm) ?? []).length >= 40, 'at least 40 checklist items');
});

test('README describes the new features', () => {
  const readme = read('README.md');
  const features = [
    'rows',
    'Add Column',
    'Add Row',
    'Pin',
    'top bar',
    'Configuration',
    'About',
    'drag',
    'Swap terminals',
    'Push terminals',
    'Hide when focus is lost',
    'Drag and drop',
    'pencil button',
    'Rename terminal',
    'Terminate',
    'custom name',
    'Window position',
  ];
  for (const feature of features) assert.ok(readme.includes(feature), `README mentions ${feature}`);
});

test('README and checklist follow the writing rules', () => {
  for (const path of ['README.md', 'tests/manual-checklist.md']) {
    const text = read(path);
    assert.doesNotMatch(text, /[—–]/, `${path} has no em-dash or en-dash`);
    assert.doesNotMatch(text, /^---+$/m, `${path} has no horizontal rule`);
  }
});
