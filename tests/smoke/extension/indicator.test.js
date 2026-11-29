import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import { loadSettings } from '../../../src/app/settings.js';
import { assert, assertEqual, run, sleep, waitFor } from '../app/lib/harness.js';

const HOOKS_PATH = '/io/github/royjosephargumido/Gut/TestHooks';
const HOOKS_IFACE = 'io.github.royjosephargumido.Gut.TestHooks';
const INSTALLED = GLib.build_filenamev([
  GLib.get_user_data_dir(),
  'gnome-shell',
  'extensions',
  'gut@royjosephargumido.github.io',
]);
const PREFS = 'org.gnome.Shell.Extensions';
const ABOUT = 'io.github.royjosephargumido.Gut.About';

const settings = loadSettings();
// Start from the schema default even if an earlier file changed the key.
settings.reset('hide-on-focus-loss');
Gio.Settings.sync();

function hook(method, params = null, replyType = null) {
  return Gio.DBus.session.call_sync(
    'org.gnome.Shell',
    HOOKS_PATH,
    HOOKS_IFACE,
    method,
    params,
    replyType,
    Gio.DBusCallFlags.NONE,
    10000,
    null
  );
}
const json = method => JSON.parse(hook(method, null, new GLib.VariantType('(s)')).deepUnpack()[0]);
const state = () => json('GetState');
const indicator = () => json('GetIndicator');
const click = button => hook('ClickIndicator', new GLib.Variant('(u)', [button]));
const windows = () => json('GetWindows');
const activate = index => hook('ActivateMenuItem', new GLib.Variant('(i)', [index]));
const closeWindows = id => hook('CloseWindows', new GLib.Variant('(s)', [id]));
const settled = s => s.windowVisible && !s.animating && s.windowFocused;
const prefsCount = () => windows().windows.filter(([wmClass, title]) => wmClass === PREFS && title === 'gut').length;
const aboutCount = () => windows().windows.filter(([, , appId]) => appId === ABOUT).length;

function presentOtherWindow() {
  Gtk.init();
  const other = new Gtk.Window({ title: 'other', default_width: 200, default_height: 200 });
  other.present();
  return other;
}

async function hideDropdown() {
  await waitFor(() => settled(state()), 'visible, settled and focused', 20000);
  hook('Toggle');
  await waitFor(() => !state().windowVisible, 'hidden', 10000);
}

run([
  [
    'the overview closes and the drop-down starts hidden',
    async () => {
      // The Shell starts in the overview, which would take the pointer input.
      await waitFor(() => !indicator().overviewVisible, 'overview closed', 20000);
      if (state().windowVisible) await hideDropdown();
    },
  ],
  [
    'warm up the virtual pointer with a verified right click',
    async () => {
      // A new virtual device drops its first click, even after a motion.
      for (let attempt = 0; attempt < 5 && !indicator().menuOpen; attempt++) {
        click(3);
        try {
          await waitFor(() => indicator().menuOpen, 'menu open', 1000);
        } catch {
          // The click was dropped: try again.
        }
      }
      assert(indicator().menuOpen, 'a right click opened the menu');
      hook('CloseIndicatorMenu');
      await waitFor(() => !indicator().menuOpen, 'menu closed', 5000);
    },
  ],
  [
    'the icon sits in the right box with its menu',
    () => {
      const i = indicator();
      assertEqual(i.present, true, 'present');
      assertEqual(i.parentName, 'panelRight', 'parent');
      assertEqual(i.iconName, 'utilities-terminal-symbolic', 'icon name');
      assertEqual(i.hasIcon, true, 'the icon theme has the icon');
      assertEqual(i.items, ['Configuration', 'About'], 'menu items');
    },
  ],
  [
    'a left click shows the drop-down without opening the menu, and another hides it',
    async () => {
      click(1);
      await waitFor(() => settled(state()), 'shown', 20000);
      assertEqual(indicator().menuOpen, false, 'menu closed after showing');
      click(1);
      await waitFor(() => !state().windowVisible, 'hidden', 10000);
      assertEqual(indicator().menuOpen, false, 'menu closed after hiding');
    },
  ],
  [
    'a right click opens the menu without changing visibility',
    async () => {
      hook('Toggle');
      await waitFor(() => settled(state()), 'shown', 20000);
      click(3);
      await waitFor(() => indicator().menuOpen, 'menu open', 5000);
      await sleep(500);
      assertEqual(state().windowVisible, true, 'visible while the menu is open');
      hook('CloseIndicatorMenu');
      await waitFor(() => !indicator().menuOpen, 'menu closed', 5000);
      assertEqual(state().windowVisible, true, 'visible after the menu closed');
      await hideDropdown();
    },
  ],
  [
    'Configuration opens Preferences, focuses it after a slow slide-out, and hides a pinned drop-down',
    async () => {
      try {
        settings.set_boolean('hide-on-focus-loss', false);
        settings.set_int('animation-duration-ms', 500);
        Gio.Settings.sync();
        hook('Toggle');
        await waitFor(() => settled(state()), 'shown', 20000);
        activate(0);
        await waitFor(() => !state().windowVisible, 'hidden although pinned', 10000);
        await waitFor(() => windows().focus === PREFS, 'Preferences focused after the slide-out', 20000);
        assertEqual(prefsCount(), 1, 'one gut Preferences window');
        const other = presentOtherWindow();
        await waitFor(() => windows().focus !== PREFS, 'focus moved away', 10000);
        activate(0);
        await waitFor(() => windows().focus === PREFS, 'the same Preferences window focused again', 10000);
        await sleep(500);
        assertEqual(prefsCount(), 1, 'still one gut Preferences window');
        other.destroy();
      } finally {
        settings.reset('animation-duration-ms');
        settings.reset('hide-on-focus-loss');
        Gio.Settings.sync();
      }
    },
  ],
  [
    'About hides a visible drop-down, opens one window, and a second activation focuses it',
    async () => {
      hook('Toggle');
      await waitFor(() => settled(state()), 'shown', 20000);
      activate(1);
      await waitFor(() => !state().windowVisible, 'hidden', 10000);
      await waitFor(() => windows().focus === ABOUT, 'About focused', 20000);
      assertEqual(aboutCount(), 1, 'one About window');
      const other = presentOtherWindow();
      await waitFor(() => windows().focus !== ABOUT, 'focus moved away', 10000);
      activate(1);
      await waitFor(() => windows().focus === ABOUT, 'About focused again', 10000);
      await sleep(500);
      assertEqual(aboutCount(), 1, 'still one About window');
      other.destroy();
    },
  ],
  [
    'a menu item chosen while a pinned drop-down slides in still hides it',
    async () => {
      try {
        settings.set_boolean('hide-on-focus-loss', false);
        settings.set_int('animation-duration-ms', 500);
        Gio.Settings.sync();
        if (aboutCount() === 0) {
          activate(1);
          await waitFor(() => aboutCount() === 1, 'About open', 20000);
        }
        hook('Toggle');
        await waitFor(
          () => {
            const s = state();
            return s.windowVisible && s.animating;
          },
          'sliding in',
          20000
        );
        // The About window already exists, so no 'shown' signal hides the drop-down later.
        activate(1);
        await waitFor(() => !state().windowVisible, 'hidden after the slide-in', 10000);
        await waitFor(() => windows().focus === ABOUT, 'About focused', 10000);
        assertEqual(aboutCount(), 1, 'one About window');
      } finally {
        settings.reset('animation-duration-ms');
        settings.reset('hide-on-focus-loss');
        Gio.Settings.sync();
        if (state().windowVisible) await hideDropdown();
      }
    },
  ],
  [
    'the installed extension ships the logo and the About program',
    () => {
      for (const path of [
        ['data', 'icons', 'gut-logo.svg'],
        ['src', 'about', 'main.js'],
      ]) {
        const file = GLib.build_filenamev([INSTALLED, ...path]);
        assert(GLib.file_test(file, GLib.FileTest.EXISTS), `${file} exists`);
      }
    },
  ],
  [
    'close Preferences and About so later files see no leftover windows',
    async () => {
      closeWindows(PREFS);
      closeWindows(ABOUT);
      await waitFor(
        () => !windows().windows.some(([wmClass, , appId]) => wmClass === PREFS || appId === ABOUT),
        'no leftover windows',
        10000
      );
    },
  ],
]);
