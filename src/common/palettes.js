// Terminal color schemes. Index order: 0-7 normal, 8-15 bright
// (black, red, green, yellow, blue, magenta, cyan, white).

// Tango-based 16 colors for the GNOME schemes.
const TANGO = [
  '#2E3436',
  '#CC0000',
  '#4E9A06',
  '#C4A000',
  '#3465A4',
  '#75507B',
  '#06989A',
  '#D3D7CF',
  '#555753',
  '#EF2929',
  '#8AE234',
  '#FCE94F',
  '#729FCF',
  '#AD7FA8',
  '#34E2E2',
  '#EEEEEC',
];

// Solarized (Ethan Schoonover) mapped to the conventional 16-color layout.
const SOLARIZED = {
  base03: '#002B36',
  base02: '#073642',
  base01: '#586E75',
  base00: '#657B83',
  base0: '#839496',
  base1: '#93A1A1',
  base2: '#EEE8D5',
  base3: '#FDF6E3',
  yellow: '#B58900',
  orange: '#CB4B16',
  red: '#DC322F',
  magenta: '#D33682',
  violet: '#6C71C4',
  blue: '#268BD2',
  cyan: '#2AA198',
  green: '#859900',
};
const S = SOLARIZED;
const SOLARIZED_COLORS = [
  S.base02,
  S.red,
  S.green,
  S.yellow,
  S.blue,
  S.magenta,
  S.cyan,
  S.base2,
  S.base03,
  S.orange,
  S.base01,
  S.base00,
  S.base0,
  S.violet,
  S.base1,
  S.base3,
];

function palette(id, foreground, background, colors) {
  return Object.freeze({ id, foreground, background, colors: Object.freeze([...colors]) });
}

export const PALETTES = Object.freeze({
  'gnome-light': palette('gnome-light', '#171421', '#FFFFFF', TANGO),
  'gnome-dark': palette('gnome-dark', '#D0CFCC', '#171421', TANGO),
  'solarized-light': palette('solarized-light', S.base00, S.base3, SOLARIZED_COLORS),
  'solarized-dark': palette('solarized-dark', S.base0, S.base03, SOLARIZED_COLORS),
});

export const SCHEME_IDS = Object.freeze(['system', 'gnome-light', 'gnome-dark', 'solarized-light', 'solarized-dark']);

export function resolvePalette(schemeKey, systemIsDark) {
  if (schemeKey !== 'system' && Object.hasOwn(PALETTES, schemeKey)) return PALETTES[schemeKey];
  return systemIsDark ? PALETTES['gnome-dark'] : PALETTES['gnome-light'];
}

export function rgbaComponents(hex, opacityPercent = 100) {
  const value = Number.parseInt(hex.slice(1), 16);
  return {
    red: ((value >> 16) & 0xff) / 255,
    green: ((value >> 8) & 0xff) / 255,
    blue: (value & 0xff) / 255,
    alpha: Math.max(0, Math.min(100, opacityPercent)) / 100,
  };
}
