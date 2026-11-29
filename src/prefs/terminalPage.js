import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';

import { spinRow } from './rows.js';

export function buildTerminalPage(settings) {
  const page = new Adw.PreferencesPage({ title: 'Terminal', icon_name: 'utilities-terminal-symbolic' });
  const group = new Adw.PreferencesGroup({ title: 'Terminal' });
  page.add(group);

  const shellCommand = new Adw.EntryRow({ title: 'Shell command (empty: login shell)' });
  settings.bind('shell-command', shellCommand, 'text', Gio.SettingsBindFlags.DEFAULT);
  group.add(shellCommand);

  const scrollback = spinRow({ title: 'Scrollback lines', min: 0, max: 1000000, step: 1000 });
  settings.bind('scrollback-lines', scrollback, 'value', Gio.SettingsBindFlags.DEFAULT);
  group.add(scrollback);

  return { page, rows: { shellCommand, scrollback } };
}
