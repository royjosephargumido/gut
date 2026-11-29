import Adw from 'gi://Adw?version=1';
import { loadSettings } from '../../../src/app/settings.js';
import { ACTIONS } from '../../../src/common/shortcuts.js';
import { buildShortcutsPage } from '../../../src/prefs/shortcutsPage.js';
import { assert, assertEqual, run, waitFor } from './lib/harness.js';

Adw.init();
const settings = loadSettings();
const ctx = {};

run([
  [
    'one row per action with default accelerators and no warnings',
    async () => {
      ctx.built = buildShortcutsPage(settings);
      ctx.window = new Adw.PreferencesWindow();
      ctx.window.add(ctx.built.page);
      ctx.window.present();
      await waitFor(() => ctx.window.get_mapped(), 'mapped');
      assertEqual(ctx.built.page.title, 'Shortcuts', 'title');
      assertEqual(
        Object.keys(ctx.built.rows),
        ACTIONS.map(a => a.id),
        'rows in ACTIONS order'
      );
      for (const action of ACTIONS) {
        const { row, label, warning } = ctx.built.rows[action.id];
        assertEqual(row.title, action.label, `${action.id} title`);
        assertEqual(label.accelerator, action.defaults[0], `${action.id} accelerator`);
        assertEqual(warning.visible, false, `${action.id} warning`);
      }
    },
  ],
  [
    'conflicts show warnings with the other action named',
    () => {
      settings.set_strv('shortcut-new-tab', ['<Alt>d']);
      const { rows } = ctx.built;
      assertEqual(rows['new-tab'].label.accelerator, '<Alt>d', 'label follows setting');
      assertEqual(rows['new-column'].warning.visible, true, 'new-column warns');
      assertEqual(rows['new-tab'].warning.visible, true, 'new-tab warns');
      assertEqual(rows['new-column'].warning.tooltip_text, 'Also used by: New tab', 'tooltip');
      assertEqual(rows.copy.warning.visible, false, 'unrelated row does not warn');
      settings.reset('shortcut-new-tab');
      assertEqual(rows['new-column'].warning.visible, false, 'warning cleared');
    },
  ],
  [
    'a disabled action shows an empty accelerator',
    () => {
      settings.set_strv('shortcut-copy', []);
      assertEqual(ctx.built.rows.copy.label.accelerator, '', 'disabled');
      settings.reset('shortcut-copy');
    },
  ],
  [
    'reset restores every shortcut key',
    () => {
      settings.set_strv('shortcut-paste', ['<Alt>v']);
      settings.set_strv('shortcut-goto-tab-3', []);
      ctx.built.resetButton.emit('clicked');
      for (const action of ACTIONS)
        assert(settings.get_user_value(action.settingsKey) === null, `${action.settingsKey} reset`);
      assertEqual(ctx.built.rows.paste.label.accelerator, '<Ctrl><Shift>v', 'label reset');
      ctx.window.destroy();
    },
  ],
]);
