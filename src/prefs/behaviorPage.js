import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk?version=4.0';

import { applyCapturedShortcut, bindChoiceRow, spinRow } from './rows.js';
import { captureShortcut } from './shortcutCapture.js';

export function buildBehaviorPage(settings) {
  const page = new Adw.PreferencesPage({ title: 'Behavior', icon_name: 'preferences-system-symbolic' });
  const group = new Adw.PreferencesGroup({ title: 'Position' });
  page.add(group);

  const toggleLabel = new Adw.ShortcutLabel({ disabled_text: 'Disabled', valign: Gtk.Align.CENTER });
  const syncToggle = () => {
    toggleLabel.accelerator = settings.get_strv('toggle-shortcut')[0] ?? '';
  };
  syncToggle();
  const toggleId = settings.connect('changed::toggle-shortcut', syncToggle);
  const toggle = new Adw.ActionRow({ title: 'Show or hide', subtitle: 'Global shortcut', activatable: true });
  toggle.add_suffix(toggleLabel);
  toggle.connect('activated', async () => {
    applyCapturedShortcut(settings, 'toggle-shortcut', await captureShortcut(toggle, 'Show or hide'));
  });
  toggle.connect('destroy', () => settings.disconnect(toggleId));
  group.add(toggle);

  const hideOnFocusLoss = new Adw.SwitchRow({ title: 'Hide when focus is lost' });
  settings.bind('hide-on-focus-loss', hideOnFocusLoss, 'active', Gio.SettingsBindFlags.DEFAULT);
  group.add(hideOnFocusLoss);

  const monitor = new Adw.ComboRow({
    title: 'Monitor',
    model: Gtk.StringList.new(['Monitor with the mouse pointer', 'Primary monitor']),
  });
  bindChoiceRow(monitor, settings, 'monitor', ['pointer', 'primary']);
  group.add(monitor);

  const windowPosition = new Adw.ComboRow({
    title: 'Window position',
    model: Gtk.StringList.new(['Top', 'Bottom', 'Left', 'Right']),
  });
  bindChoiceRow(windowPosition, settings, 'window-position', ['top', 'bottom', 'left', 'right']);
  group.add(windowPosition);

  const animation = spinRow({ title: 'Animation duration', subtitle: 'Milliseconds', min: 0, max: 500, step: 10 });
  settings.bind('animation-duration-ms', animation, 'value', Gio.SettingsBindFlags.DEFAULT);
  group.add(animation);

  const terminals = new Adw.PreferencesGroup({ title: 'Terminals' });
  page.add(terminals);
  const dropBehavior = new Adw.ComboRow({
    title: 'Drag and drop',
    model: Gtk.StringList.new(['Swap terminals', 'Push terminals']),
  });
  bindChoiceRow(dropBehavior, settings, 'drop-behavior', ['swap', 'push']);
  terminals.add(dropBehavior);

  return { page, rows: { toggle, toggleLabel, hideOnFocusLoss, monitor, windowPosition, animation, dropBehavior } };
}
