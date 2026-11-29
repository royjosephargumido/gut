import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PALETTES, resolvePalette, rgbaComponents, SCHEME_IDS } from '../../src/common/palettes.js';

const HEX = /^#[0-9A-F]{6}$/;

test('scheme ids match the settings choices', () => {
  assert.deepEqual(SCHEME_IDS, ['system', 'gnome-light', 'gnome-dark', 'solarized-light', 'solarized-dark']);
  assert.deepEqual(Object.keys(PALETTES).sort(), SCHEME_IDS.slice(1).sort());
});

test('every palette has valid foreground, background and 16 colors', () => {
  for (const [id, palette] of Object.entries(PALETTES)) {
    assert.equal(palette.id, id);
    assert.match(palette.foreground, HEX, id);
    assert.match(palette.background, HEX, id);
    assert.equal(palette.colors.length, 16, id);
    for (const c of palette.colors) assert.match(c, HEX, id);
  }
});

test('solarized palettes use the published solarized values', () => {
  assert.equal(PALETTES['solarized-dark'].background, '#002B36');
  assert.equal(PALETTES['solarized-dark'].foreground, '#839496');
  assert.equal(PALETTES['solarized-light'].background, '#FDF6E3');
  assert.equal(PALETTES['solarized-light'].foreground, '#657B83');
  assert.deepEqual(PALETTES['solarized-dark'].colors, PALETTES['solarized-light'].colors);
  assert.equal(PALETTES['solarized-dark'].colors[1], '#DC322F');
  assert.equal(PALETTES['solarized-dark'].colors[9], '#CB4B16');
});

test('gnome palettes share colors and differ in foreground/background', () => {
  assert.deepEqual(PALETTES['gnome-light'].colors, PALETTES['gnome-dark'].colors);
  assert.notEqual(PALETTES['gnome-light'].background, PALETTES['gnome-dark'].background);
});

test('resolvePalette maps system and unknown keys by system darkness', () => {
  assert.equal(resolvePalette('system', true).id, 'gnome-dark');
  assert.equal(resolvePalette('system', false).id, 'gnome-light');
  assert.equal(resolvePalette('bogus', true).id, 'gnome-dark');
  assert.equal(resolvePalette('solarized-light', true).id, 'solarized-light');
});

test('rgbaComponents converts hex and opacity', () => {
  assert.deepEqual(rgbaComponents('#FF8000', 50), { red: 1, green: 128 / 255, blue: 0, alpha: 0.5 });
  assert.deepEqual(rgbaComponents('#000000'), { red: 0, green: 0, blue: 0, alpha: 1 });
  assert.equal(rgbaComponents('#FFFFFF', 150).alpha, 1);
  assert.equal(rgbaComponents('#FFFFFF', -5).alpha, 0);
});
