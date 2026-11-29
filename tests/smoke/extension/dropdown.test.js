import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import { loadSettings } from '../../../src/app/settings.js';
import { assert, assertEqual, run, sleep, waitFor } from '../app/lib/harness.js';

const HOOKS_PATH = '/io/github/royjosephargumido/Gut/TestHooks';
const HOOKS_IFACE = 'io.github.royjosephargumido.Gut.TestHooks';
const settings = loadSettings();
// Start from the schema defaults even if an earlier file changed the keys.
settings.reset('hide-on-focus-loss');
settings.reset('window-position');
Gio.Settings.sync();
// extension.sh starts a 1280x800 primary monitor at the origin, whose work area
// ends at the monitor's bottom edge.
const MONITOR = { width: 1280, height: 800 };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const JSON_METHODS = ['GetState', 'GetWindows'];

function hook(method, params = null) {
  const returnsJson = JSON_METHODS.includes(method);
  const reply = Gio.DBus.session.call_sync(
    'org.gnome.Shell',
    HOOKS_PATH,
    HOOKS_IFACE,
    method,
    params,
    returnsJson ? new GLib.VariantType('(s)') : null,
    Gio.DBusCallFlags.NONE,
    10000,
    null
  );
  return returnsJson ? JSON.parse(reply.deepUnpack()[0]) : null;
}
const state = () => hook('GetState');
const settled = s => s.windowVisible && !s.animating && s.windowFocused;

async function showDropdown() {
  hook('Toggle');
  await waitFor(() => settled(state()), 'visible, settled and focused', 20000);
}

run([
  [
    'toggle shows the drop-down at the expected rect, above, sticky, hidden from the window list',
    async () => {
      await showDropdown();
      const s = state();
      assertEqual(s.rect, s.expectedRect, 'rect matches geometry');
      assertEqual(s.rect.width, 1280, 'full width of the 1280 px virtual monitor');
      assert(s.rect.height > 0 && s.rect.height < 800, `height ${s.rect.height}`);
      assertEqual(s.above, true, 'above');
      assertEqual(s.sticky, true, 'sticky');
      assertEqual(s.inWindowList, false, 'hidden from window list');
    },
  ],
  [
    'changing height-percent re-applies geometry',
    async () => {
      const before = state().rect.height;
      settings.set_int('height-percent', 30);
      await waitFor(
        () => state().rect.height !== before && state().rect.height === state().expectedRect.height,
        'new height',
        5000
      );
      settings.reset('height-percent');
      await waitFor(() => state().rect.height === before, 'height restored', 5000);
    },
  ],
  [
    'changing window-position moves the drop-down to each screen edge',
    async () => {
      const top = state().rect;
      const workAreaHeight = MONITOR.height - top.y;
      // On a side edge the 45 % depth measures the work area width.
      const sideDepth = Math.round((MONITOR.width * settings.get_int('height-percent')) / 100);
      const edges = {
        bottom: r =>
          r.x === top.x && r.width === top.width && r.height === top.height && r.y + r.height === MONITOR.height,
        left: r =>
          r.x === 0 && r.y === top.y && r.width === sideDepth && r.height === workAreaHeight && r.width < r.height,
        right: r =>
          r.x + r.width === MONITOR.width &&
          r.y === top.y &&
          r.width === sideDepth &&
          r.height === workAreaHeight &&
          r.width < r.height,
      };
      try {
        for (const [position, placed] of Object.entries(edges)) {
          settings.set_string('window-position', position);
          Gio.Settings.sync();
          let s = null;
          try {
            await waitFor(
              () => {
                s = state();
                return same(s.rect, s.expectedRect) && placed(s.rect);
              },
              `the drop-down on the ${position} edge`,
              10000
            );
          } catch (e) {
            throw new Error(
              `${e.message}: rect ${JSON.stringify(s?.rect)}, expected ${JSON.stringify(s?.expectedRect)}`,
              {
                cause: e,
              }
            );
          }
          assertEqual([s.windowVisible, s.settings.windowPosition], [true, position], `${position}: visible, setting`);
        }
      } finally {
        settings.reset('window-position');
        Gio.Settings.sync();
        await waitFor(
          () => {
            const s = state();
            return same(s.rect, top) && same(s.rect, s.expectedRect);
          },
          'the drop-down back on the top edge',
          10000
        );
      }
    },
  ],
  [
    'toggle on a focused drop-down slides it away',
    async () => {
      hook('Toggle');
      await waitFor(() => !state().windowVisible, 'hidden', 10000);
    },
  ],
  [
    'hide on focus loss',
    async () => {
      assertEqual(settings.get_boolean('hide-on-focus-loss'), true, 'defaults to true');
      await showDropdown();
      Gtk.init();
      const other = new Gtk.Window({ title: 'other', default_width: 200, default_height: 200 });
      other.present();
      await waitFor(() => !state().windowVisible, 'hidden after focus moved', 10000);
      other.destroy();
      await sleep(200);
    },
  ],
  [
    'a pinned drop-down stays visible when another window takes focus',
    async () => {
      let other = null;
      try {
        settings.set_boolean('hide-on-focus-loss', false);
        await showDropdown();
        other = new Gtk.Window({ title: 'other', default_width: 200, default_height: 200 });
        other.present();
        await waitFor(() => !state().windowFocused, 'focus moved to the other window', 10000);
        await sleep(1000);
        assertEqual(state().windowVisible, true, 'pinned drop-down stays visible');
        settings.set_boolean('hide-on-focus-loss', true);
        await waitFor(() => !state().windowVisible, 'hidden on unpin without a further focus change', 10000);
      } finally {
        other?.destroy();
        settings.reset('hide-on-focus-loss');
        await sleep(200);
      }
    },
  ],
  [
    'the toggle focuses a pinned drop-down and never hides it',
    async () => {
      let other = null;
      try {
        settings.set_boolean('hide-on-focus-loss', false);
        Gio.Settings.sync();
        await waitFor(() => state().settings.hideOnFocusLoss === false, 'the Shell reads the pinned key', 10000);
        await showDropdown();
        hook('Toggle');
        await sleep(1000);
        assertEqual(state().windowVisible, true, 'a focused pinned drop-down stays visible');
        other = new Gtk.Window({ title: 'other', default_width: 200, default_height: 200 });
        other.present();
        await waitFor(() => !state().windowFocused, 'focus moved to the other window', 10000);
        hook('Toggle');
        await waitFor(() => settled(state()), 'the toggle focuses the pinned drop-down', 10000);
      } finally {
        other?.destroy();
        if (state().windowVisible) {
          hook('Hide');
          await waitFor(() => !state().windowVisible, 'hidden by the Hide hook', 10000);
        }
        settings.reset('hide-on-focus-loss');
        Gio.Settings.sync();
        await sleep(200);
      }
    },
  ],
  [
    'Configuration hides an unpinned visible drop-down',
    async () => {
      assertEqual(settings.get_boolean('hide-on-focus-loss'), true, 'unpinned by default');
      await showDropdown();
      hook('ActivateMenuItem', new GLib.Variant('(i)', [0]));
      await waitFor(() => !state().windowVisible, 'hidden', 10000);
      await waitFor(
        () =>
          hook('GetWindows').windows.some(
            ([wmClass, title]) => wmClass === 'org.gnome.Shell.Extensions' && title === 'gut'
          ),
        'gut Preferences open',
        20000
      );
      hook('CloseWindows', new GLib.Variant('(s)', ['org.gnome.Shell.Extensions']));
      await waitFor(
        () => !hook('GetWindows').windows.some(([wmClass]) => wmClass === 'org.gnome.Shell.Extensions'),
        'Preferences closed',
        10000
      );
    },
  ],
  [
    'a relaunch after the app exits shows the drop-down again',
    async () => {
      await showDropdown();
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
      await showDropdown();
      assertEqual(state().rect, state().expectedRect, 'rect after relaunch');
    },
  ],
]);
