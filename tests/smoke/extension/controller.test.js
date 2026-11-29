import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { loadSettings } from '../../../src/app/settings.js';
import { assertEqual, run, waitFor } from '../app/lib/harness.js';

const HOOKS_PATH = '/io/github/royjosephargumido/Gut/TestHooks';
const HOOKS_IFACE = 'io.github.royjosephargumido.Gut.TestHooks';

// Incidental focus changes must not hide the drop-down in this file.
const settings = loadSettings();
settings.set_boolean('hide-on-focus-loss', false);
Gio.Settings.sync();

function hook(method) {
  const reply = Gio.DBus.session.call_sync(
    'org.gnome.Shell',
    HOOKS_PATH,
    HOOKS_IFACE,
    method,
    null,
    method === 'GetState' ? new GLib.VariantType('(s)') : null,
    Gio.DBusCallFlags.NONE,
    10000,
    null
  );
  return method === 'GetState' ? JSON.parse(reply.deepUnpack()[0]) : null;
}

const state = () => hook('GetState');

run([
  [
    'hooks report a stopped app before the first toggle',
    () => {
      const s = state();
      assertEqual([s.appRunning, s.starting, s.windowVisible], [false, false, false], 'initial state');
    },
  ],
  [
    'toggle launches the app and its window is recognised',
    async () => {
      hook('Toggle');
      await waitFor(() => state().windowVisible, 'window visible', 20000);
      assertEqual(state().appRunning, true, 'running');
      assertEqual(state().starting, false, 'no longer starting');
    },
  ],
  [
    'toggle hides an unpinned drop-down, and toggles again show a new window',
    async () => {
      // A toggle is ignored while the drop-down slides in (Task 15), on an
      // unfocused one it focuses instead of hiding, and it never hides a
      // pinned one, so the pin is off for the hiding toggle only.
      await waitFor(
        () => {
          const s = state();
          return s.windowVisible && !s.animating && s.windowFocused;
        },
        'settled and focused',
        10000
      );
      try {
        settings.set_boolean('hide-on-focus-loss', true);
        Gio.Settings.sync();
        await waitFor(() => state().settings.hideOnFocusLoss, 'the Shell reads the unpinned key', 10000);
        hook('Toggle');
        await waitFor(() => !state().windowVisible, 'hidden', 10000);
      } finally {
        settings.set_boolean('hide-on-focus-loss', false);
        Gio.Settings.sync();
      }
      await waitFor(() => !state().settings.hideOnFocusLoss, 'the Shell reads the pinned key', 10000);
      hook('Toggle');
      await waitFor(() => state().windowVisible, 'shown again', 10000);
    },
  ],
  [
    'the controller notices when the app exits',
    async () => {
      Gio.DBus.session.call_sync(
        'io.github.royjosephargumido.Gut',
        '/io/github/royjosephargumido/Gut',
        'io.github.royjosephargumido.Gut',
        'Quit',
        null,
        null,
        Gio.DBusCallFlags.NONE,
        10000,
        null
      );
      await waitFor(() => !state().appRunning, 'app exited', 10000);
      assertEqual(state().windowVisible, false, 'window gone');
    },
  ],
]);
