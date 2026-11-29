import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Pango from 'gi://Pango';
import { loadSettings } from '../../../src/app/settings.js';
import { buildAppearancePage } from '../../../src/prefs/appearancePage.js';
import { buildBehaviorPage } from '../../../src/prefs/behaviorPage.js';
import { applyCapturedShortcut } from '../../../src/prefs/rows.js';
import { ShortcutCaptureDialog } from '../../../src/prefs/shortcutCapture.js';
import { buildSizePage } from '../../../src/prefs/sizePage.js';
import { buildTerminalPage } from '../../../src/prefs/terminalPage.js';
import { assert, assertEqual, run, sleep, waitFor } from './lib/harness.js';

Adw.init();
const settings = loadSettings();
const ctx = {};

function captured(keys) {
  const dialog = new ShortcutCaptureDialog({ title: 'Test' });
  dialog.present(ctx.window);
  for (const [keyval, state] of keys) dialog.acceptKey(keyval, state);
  return dialog.result;
}

run([
  [
    'pages build and show in a preferences window',
    async () => {
      ctx.behavior = buildBehaviorPage(settings);
      ctx.size = buildSizePage(settings);
      ctx.appearance = buildAppearancePage(settings);
      ctx.terminal = buildTerminalPage(settings);
      ctx.window = new Adw.PreferencesWindow();
      for (const built of [ctx.behavior, ctx.size, ctx.appearance, ctx.terminal]) ctx.window.add(built.page);
      ctx.window.present();
      await waitFor(() => ctx.window.get_mapped(), 'mapped');
      assertEqual(
        [ctx.behavior, ctx.size, ctx.appearance, ctx.terminal].map(b => b.page.title),
        ['Behavior', 'Size', 'Appearance', 'Terminal'],
        'page titles'
      );
    },
  ],
  [
    'capture dialog: accelerators, F-keys, Escape, BackSpace, bare modifiers',
    async () => {
      assertEqual(await captured([[Gdk.KEY_t, Gdk.ModifierType.ALT_MASK]]), '<Alt>t', 'alt+t');
      assertEqual(await captured([[Gdk.KEY_F12, 0]]), 'F12', 'F12 alone');
      assertEqual(await captured([[Gdk.KEY_Escape, 0]]), null, 'escape cancels');
      assertEqual(await captured([[Gdk.KEY_BackSpace, 0]]), '', 'backspace clears');
      assertEqual(
        await captured([
          [Gdk.KEY_Shift_L, Gdk.ModifierType.SHIFT_MASK],
          [Gdk.KEY_x, 0],
          [Gdk.KEY_H, Gdk.ModifierType.ALT_MASK | Gdk.ModifierType.SHIFT_MASK],
        ]),
        '<Alt><Shift>h',
        'ignores bare modifier and unmodified letter'
      );
    },
  ],
  [
    'closing the capture dialog resolves null',
    async () => {
      const dialog = new ShortcutCaptureDialog({ title: 'Test' });
      dialog.present(ctx.window);
      await sleep(50);
      dialog.close();
      assertEqual(await dialog.result, null, 'closed');
    },
  ],
  [
    'capture dialog inhibits system shortcuts while mapped',
    async () => {
      const dialog = new ShortcutCaptureDialog({ title: 'Test' });
      dialog.present(ctx.window);
      await waitFor(() => dialog.get_mapped(), 'capture dialog mapped');
      assert(dialog._inhibitedSurface != null, 'surface captured and inhibited on map');
      assertEqual(typeof dialog._inhibitedSurface.inhibit_system_shortcuts, 'function', 'surface is a Gdk.Toplevel');
      dialog.close();
      await waitFor(() => dialog._inhibitedSurface === null, 'shortcuts restored on unmap');
      assertEqual(await dialog.result, null, 'closed');
    },
  ],
  [
    'applyCapturedShortcut',
    () => {
      applyCapturedShortcut(settings, 'toggle-shortcut', '<Alt>F1');
      assertEqual(settings.get_strv('toggle-shortcut'), ['<Alt>F1'], 'set');
      applyCapturedShortcut(settings, 'toggle-shortcut', null);
      assertEqual(settings.get_strv('toggle-shortcut'), ['<Alt>F1'], 'unchanged on cancel');
      applyCapturedShortcut(settings, 'toggle-shortcut', '');
      assertEqual(settings.get_strv('toggle-shortcut'), [], 'cleared');
    },
  ],
  [
    'behavior page follows and edits settings',
    async () => {
      const { rows } = ctx.behavior;
      settings.set_strv('toggle-shortcut', ['F10']);
      await waitFor(() => rows.toggleLabel.accelerator === 'F10', 'toggle label follows setting');
      settings.reset('toggle-shortcut');
      rows.hideOnFocusLoss.active = false;
      assertEqual(settings.get_boolean('hide-on-focus-loss'), false, 'switch writes');
      settings.reset('hide-on-focus-loss');
      assertEqual(rows.hideOnFocusLoss.active, true, 'switch follows');
      rows.monitor.selected = 1;
      assertEqual(settings.get_string('monitor'), 'primary', 'combo writes');
      settings.set_string('monitor', 'pointer');
      assertEqual(rows.monitor.selected, 0, 'combo follows');
      settings.reset('window-position');
      assertEqual(rows.windowPosition.title, 'Window position', 'window position title');
      assert(rows.windowPosition.get_prev_sibling() === rows.monitor, 'window position follows the monitor row');
      const positions = rows.windowPosition.model;
      assertEqual(
        Array.from({ length: positions.get_n_items() }, (_, i) => positions.get_string(i)),
        ['Top', 'Bottom', 'Left', 'Right'],
        'window position choices'
      );
      assertEqual(rows.windowPosition.selected, 0, 'window position starts at top');
      for (const [index, value] of [
        [1, 'bottom'],
        [2, 'left'],
        [3, 'right'],
        [0, 'top'],
      ]) {
        rows.windowPosition.selected = index;
        assertEqual(settings.get_string('window-position'), value, `window position writes ${value}`);
      }
      for (const [value, index] of [
        ['right', 3],
        ['left', 2],
        ['bottom', 1],
        ['top', 0],
      ]) {
        settings.set_string('window-position', value);
        assertEqual(rows.windowPosition.selected, index, `window position follows ${value}`);
      }
      settings.reset('window-position');
      rows.animation.value = 300;
      assertEqual(settings.get_int('animation-duration-ms'), 300, 'spin writes');
      settings.reset('animation-duration-ms');
      assertEqual(rows.animation.value, 150, 'spin follows');
      assertEqual(rows.dropBehavior.title, 'Drag and drop', 'drop behavior title');
      assertEqual(rows.dropBehavior.model.get_string(0), 'Swap terminals', 'first drop behavior choice');
      assertEqual(rows.dropBehavior.model.get_string(1), 'Push terminals', 'second drop behavior choice');
      assertEqual(rows.dropBehavior.selected, 0, 'drop behavior starts at swap');
      rows.dropBehavior.selected = 1;
      assertEqual(settings.get_string('drop-behavior'), 'push', 'drop behavior writes');
      settings.set_string('drop-behavior', 'swap');
      assertEqual(rows.dropBehavior.selected, 0, 'drop behavior follows');
      settings.reset('drop-behavior');
    },
  ],
  [
    'size page titles and subtitles follow the window position',
    async () => {
      const { width, height } = ctx.size.rows;
      const subtitles = () => [width.subtitle, height.subtitle];
      const alongWidth = ['Percent of the monitor width', 'Percent of the monitor height'];
      const alongHeight = ['Percent of the monitor height', 'Percent of the monitor width'];
      try {
        settings.reset('window-position');
        assertEqual([width.title, height.title], ['Length along edge', 'Depth from edge'], 'titles');
        assertEqual(subtitles(), alongWidth, 'top subtitles');
        settings.set_string('window-position', 'left');
        await waitFor(() => JSON.stringify(subtitles()) === JSON.stringify(alongHeight), 'left subtitles swap');
        settings.set_string('window-position', 'bottom');
        await waitFor(() => JSON.stringify(subtitles()) === JSON.stringify(alongWidth), 'bottom subtitles');
        settings.set_string('window-position', 'right');
        await waitFor(() => JSON.stringify(subtitles()) === JSON.stringify(alongHeight), 'right subtitles swap');
        settings.set_string('window-position', 'top');
        await waitFor(() => JSON.stringify(subtitles()) === JSON.stringify(alongWidth), 'top subtitles swap back');
      } finally {
        settings.reset('window-position');
      }
    },
  ],
  [
    'size page binds width and height',
    () => {
      ctx.size.rows.width.value = 80;
      assertEqual(settings.get_int('width-percent'), 80, 'width');
      settings.set_int('height-percent', 60);
      assertEqual(ctx.size.rows.height.value, 60, 'height follows');
      settings.reset('width-percent');
      settings.reset('height-percent');
      assertEqual(
        [ctx.size.rows.width.adjustment.lower, ctx.size.rows.width.adjustment.upper],
        [20, 100],
        'width range'
      );
      assertEqual(
        [ctx.size.rows.height.adjustment.lower, ctx.size.rows.height.adjustment.upper],
        [15, 100],
        'height range'
      );
    },
  ],
  [
    'appearance page binds font, scheme and opacity',
    () => {
      const { rows } = ctx.appearance;
      assertEqual(rows.customFont.sensitive, false, 'custom font insensitive while system font is on');
      rows.useSystemFont.active = false;
      assertEqual(rows.customFont.sensitive, true, 'custom font sensitive');
      rows.fontButton.font_desc = Pango.FontDescription.from_string('Fira Code 14');
      assertEqual(settings.get_string('custom-font'), 'Fira Code 14', 'font writes');
      settings.set_string('custom-font', 'Monospace 9');
      assertEqual(rows.fontButton.font_desc.to_string(), 'Monospace 9', 'font follows');
      rows.colorScheme.selected = 4;
      assertEqual(settings.get_string('color-scheme'), 'solarized-dark', 'scheme writes');
      rows.opacity.value = 70;
      assertEqual(settings.get_int('background-opacity'), 70, 'opacity writes');
      for (const key of ['use-system-font', 'custom-font', 'color-scheme', 'background-opacity']) settings.reset(key);
      assertEqual(rows.colorScheme.selected, 0, 'scheme follows reset');
    },
  ],
  [
    'terminal page binds shell command and scrollback',
    () => {
      const { rows } = ctx.terminal;
      rows.shellCommand.text = 'fish -l';
      assertEqual(settings.get_string('shell-command'), 'fish -l', 'shell writes');
      settings.set_int('scrollback-lines', 5000);
      assertEqual(rows.scrollback.value, 5000, 'scrollback follows');
      settings.reset('shell-command');
      settings.reset('scrollback-lines');
      assertEqual(rows.shellCommand.text, '', 'shell follows reset');
      ctx.window.destroy();
    },
  ],
]);
