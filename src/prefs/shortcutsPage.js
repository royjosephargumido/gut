// Preferences page for rebinding in-app shortcuts.
import Adw from 'gi://Adw?version=1';
import Gtk from 'gi://Gtk?version=4.0';

import { bindingsFromSettings } from '../app/settings.js';
import { ACTIONS, actionById, findConflicts } from '../common/shortcuts.js';
import { applyCapturedShortcut } from './rows.js';
import { captureShortcut } from './shortcutCapture.js';

export function buildShortcutsPage(settings) {
  const page = new Adw.PreferencesPage({
    title: 'Shortcuts',
    icon_name: 'preferences-desktop-keyboard-shortcuts-symbolic',
  });
  const group = new Adw.PreferencesGroup({
    title: 'In-app shortcuts',
    description: 'Click a row to change its shortcut.',
  });
  const resetButton = new Gtk.Button({ label: 'Reset all to defaults', valign: Gtk.Align.CENTER });
  group.set_header_suffix(resetButton);
  page.add(group);

  const rows = {};
  for (const action of ACTIONS) {
    const warning = new Gtk.Image({ icon_name: 'dialog-warning-symbolic', visible: false, css_classes: ['warning'] });
    const label = new Adw.ShortcutLabel({ disabled_text: 'Disabled', valign: Gtk.Align.CENTER });
    const row = new Adw.ActionRow({ title: action.label, activatable: true });
    row.add_suffix(warning);
    row.add_suffix(label);
    row.connect('activated', async () => {
      applyCapturedShortcut(settings, action.settingsKey, await captureShortcut(row, action.label));
    });
    group.add(row);
    rows[action.id] = { row, label, warning };
  }

  const refresh = () => {
    const bindings = bindingsFromSettings(settings);
    const conflicts = findConflicts(bindings);
    for (const action of ACTIONS) {
      const { label, warning } = rows[action.id];
      label.accelerator = bindings[action.id][0] ?? '';
      const others = [
        ...new Set(
          conflicts
            .filter(conflict => conflict.actionIds.includes(action.id))
            .flatMap(conflict => conflict.actionIds)
            .filter(id => id !== action.id)
        ),
      ];
      warning.visible = others.length > 0;
      warning.tooltip_text =
        others.length > 0 ? `Also used by: ${others.map(id => actionById(id).label).join(', ')}` : '';
    }
  };
  refresh();
  const changedId = settings.connect('changed', (_settings, key) => {
    if (key.startsWith('shortcut-')) refresh();
  });
  page.connect('destroy', () => settings.disconnect(changedId));
  resetButton.connect('clicked', () => {
    for (const action of ACTIONS) settings.reset(action.settingsKey);
  });

  return { page, rows, resetButton };
}
