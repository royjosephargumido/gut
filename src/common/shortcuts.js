// In-app actions, their default accelerators, and accelerator helpers.

const TABLE = [
  ['new-column', 'New column', ['<Alt>d']],
  ['new-row', 'New row', ['<Alt><Shift>d']],
  ['close-column', 'Close column', ['<Alt>w']],
  ['focus-left', 'Focus column left', ['<Alt>h']],
  ['focus-right', 'Focus column right', ['<Alt>l']],
  ['focus-up', 'Focus terminal above', ['<Alt>k']],
  ['focus-down', 'Focus terminal below', ['<Alt>j']],
  ['move-column-left', 'Move column left', ['<Alt><Shift>h']],
  ['move-column-right', 'Move column right', ['<Alt><Shift>l']],
  ['equalize-columns', 'Equalize sizes', ['<Alt>equal']],
  ['new-tab', 'New tab', ['<Alt>t']],
  ['close-tab', 'Close tab', ['<Alt><Shift>w']],
  ['next-tab', 'Next tab', ['<Alt>n']],
  ['prev-tab', 'Previous tab', ['<Alt>p']],
  ...Array.from({ length: 9 }, (_, i) => [`goto-tab-${i + 1}`, `Go to tab ${i + 1}`, [`<Alt>${i + 1}`]]),
  ['copy', 'Copy', ['<Ctrl><Shift>c']],
  ['paste', 'Paste', ['<Ctrl><Shift>v']],
  ['preferences', 'Preferences', ['<Alt>comma']],
];

export const ACTIONS = Object.freeze(
  TABLE.map(([id, label, defaults]) =>
    Object.freeze({
      id,
      label,
      settingsKey: `shortcut-${id}`,
      defaults: Object.freeze(defaults),
    })
  )
);

export function actionById(id) {
  return ACTIONS.find(action => action.id === id);
}

export function defaultBindings() {
  return Object.fromEntries(ACTIONS.map(action => [action.id, [...action.defaults]]));
}

const MODIFIER_ALIASES = {
  ctrl: 'Ctrl',
  control: 'Ctrl',
  primary: 'Ctrl',
  alt: 'Alt',
  mod1: 'Alt',
  shift: 'Shift',
  super: 'Super',
};
const MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Super'];

export function normalizeAccel(accel) {
  if (typeof accel !== 'string') return null;
  const modifiers = new Set();
  let rest = accel.trim();
  for (let m = /^<([A-Za-z0-9]+)>/.exec(rest); m; m = /^<([A-Za-z0-9]+)>/.exec(rest)) {
    const modifier = MODIFIER_ALIASES[m[1].toLowerCase()];
    if (!modifier) return null;
    modifiers.add(modifier);
    rest = rest.slice(m[0].length);
  }
  if (rest.length === 0 || /[<>\s]/.test(rest)) return null;
  const key = rest.length === 1 ? rest.toLowerCase() : rest;
  return (
    MODIFIER_ORDER.filter(m => modifiers.has(m))
      .map(m => `<${m}>`)
      .join('') + key
  );
}

export function findConflicts(bindings) {
  const owners = new Map();
  for (const [actionId, accels] of Object.entries(bindings)) {
    for (const accel of new Set(accels.map(normalizeAccel))) {
      if (accel === null) continue;
      if (!owners.has(accel)) owners.set(accel, []);
      owners.get(accel).push(actionId);
    }
  }
  return [...owners]
    .filter(([, actionIds]) => actionIds.length > 1)
    .map(([accel, actionIds]) => ({ accel, actionIds }))
    .sort((a, b) => (a.accel < b.accel ? -1 : a.accel > b.accel ? 1 : 0));
}
