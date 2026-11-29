import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import { bindingsFromSettings, loadSettings, projectRoot, SCHEMA_ID } from '../../../src/app/settings.js';
import { defaultBindings } from '../../../src/common/shortcuts.js';
import { assert, assertEqual, run, waitFor } from './lib/harness.js';

Gtk.init();

run([
  [
    'headless display accepts a GTK window',
    async () => {
      const win = new Gtk.Window();
      win.present();
      await waitFor(() => win.get_mapped(), 'window map');
      win.destroy();
    },
  ],
  [
    'projectRoot contains metadata.json',
    () => {
      assert(
        GLib.file_test(GLib.build_filenamev([projectRoot(), 'metadata.json']), GLib.FileTest.EXISTS),
        'metadata.json exists'
      );
    },
  ],
  [
    'loadSettings reads defaults',
    () => {
      const settings = loadSettings();
      assertEqual(settings.settings_schema.get_id(), SCHEMA_ID, 'schema id');
      assertEqual(settings.get_int('height-percent'), 45, 'height-percent');
      assertEqual(settings.get_strv('toggle-shortcut'), ['F11'], 'toggle-shortcut');
    },
  ],
  [
    'writes are visible to a second settings object',
    () => {
      const settings = loadSettings();
      settings.set_int('height-percent', 60);
      assertEqual(loadSettings().get_int('height-percent'), 60, 'read back');
      settings.reset('height-percent');
    },
  ],
  [
    'bindingsFromSettings matches defaults',
    () => {
      assertEqual(bindingsFromSettings(loadSettings()), defaultBindings(), 'bindings');
    },
  ],
  [
    'loadSettings throws when schemas are missing',
    () => {
      let threw = false;
      try {
        loadSettings('/nonexistent-gut-root');
      } catch {
        threw = true;
      }
      assert(threw, 'threw');
    },
  ],
]);
