// Runs last: it disables, then uninstalls gut. GNOME Shell "rebases"
// extensions: disabling one temporarily disables and re-enables every extension
// enabled after it (screen lock does not, because gut declares the
// unlock-dialog session mode). That must keep the app and its shells running;
// a real disable must still quit the app, and so must an uninstall, which
// disables gut without clearing its `enabled` flag.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { loadSettings } from '../../../src/app/settings.js';
import { assert, assertEqual, run, waitFor } from '../app/lib/harness.js';

const GUT = 'gut@royjosephargumido.github.io';
const DUMMY = 'dummy@gut.test';
const APP_ID = 'io.github.royjosephargumido.Gut';
const HOOKS_PATH = '/io/github/royjosephargumido/Gut/TestHooks';
const HOOKS_IFACE = 'io.github.royjosephargumido.Gut.TestHooks';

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
const settled = s => s.windowVisible && !s.animating && s.windowFocused;

// GetState, or null while gut is disabled and its hooks are not exported.
function tryState() {
  try {
    return state();
  } catch {
    return null;
  }
}

function gnomeExtensions(...args) {
  const proc = Gio.Subprocess.new(
    ['gnome-extensions', ...args],
    Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
  );
  const [, stdout, stderr] = proc.communicate_utf8(null, null);
  if (!proc.get_successful()) throw new Error(`gnome-extensions ${args.join(' ')} failed: ${stderr.trim()}`);
  return stdout;
}

const extensionState = uuid => gnomeExtensions('info', uuid).match(/State: (\w+)/)?.[1];

function appOnBus() {
  const reply = Gio.DBus.session.call_sync(
    'org.freedesktop.DBus',
    '/org/freedesktop/DBus',
    'org.freedesktop.DBus',
    'NameHasOwner',
    new GLib.Variant('(s)', [APP_ID]),
    new GLib.VariantType('(b)'),
    Gio.DBusCallFlags.NONE,
    10000,
    null
  );
  return reply.deepUnpack()[0];
}

const processExists = pid => GLib.file_test(`/proc/${pid}`, GLib.FileTest.EXISTS);

let pid = null;

// Incidental focus changes must not hide the drop-down in this file.
loadSettings().set_boolean('hide-on-focus-loss', false);
Gio.Settings.sync();

run([
  [
    'disabling and enabling gut moves it after the dummy extension',
    async () => {
      gnomeExtensions('disable', GUT);
      await waitFor(() => extensionState(GUT) === 'INACTIVE' && tryState() === null, 'gut disabled', 10000);
      // Let an app left by earlier tests release its name before a new one launches.
      await waitFor(() => !appOnBus(), 'app gone after a real disable', 10000);
      gnomeExtensions('enable', GUT);
      await waitFor(() => extensionState(GUT) === 'ACTIVE' && tryState() !== null, 'gut enabled again', 10000);
    },
  ],
  [
    'toggle shows the drop-down',
    async () => {
      hook('Toggle');
      await waitFor(() => settled(state()), 'visible, settled and focused', 20000);
      pid = state().appPid;
      assert(Number.isInteger(pid) && pid > 0, `appPid ${pid}`);
    },
  ],
  [
    'a temporary disable keeps the app and its shells running',
    async () => {
      gnomeExtensions('disable', DUMMY);
      await waitFor(
        () => extensionState(DUMMY) === 'INACTIVE' && tryState() !== null,
        'dummy disabled and gut re-enabled',
        10000
      );
      const s = state();
      assertEqual(s.appRunning, true, 'app still running');
      assertEqual(s.appPid, pid, 'same app process');
      assertEqual(s.windowVisible, false, 'drop-down hidden by the temporary disable');
      assert(processExists(pid), `/proc/${pid} exists`);
      assert(appOnBus(), `${APP_ID} still has an owner`);
    },
  ],
  [
    'toggle shows the adopted app again',
    async () => {
      hook('Toggle');
      await waitFor(() => settled(state()), 'visible, settled and focused', 20000);
      const s = state();
      assertEqual(s.appPid, pid, 'same app process');
      assertEqual(s.windowVisible, true, 'window visible');
    },
  ],
  [
    'enabling the dummy extension again',
    async () => {
      gnomeExtensions('enable', DUMMY);
      await waitFor(() => extensionState(DUMMY) === 'ACTIVE', 'dummy enabled', 10000);
    },
  ],
  [
    'a real disable quits the app',
    async () => {
      assert(Number.isInteger(pid), 'an app pid was recorded');
      gnomeExtensions('disable', GUT);
      await waitFor(() => !processExists(pid) && !appOnBus(), 'app process exited', 10000);
    },
  ],
  [
    'uninstalling gut quits the app',
    async () => {
      gnomeExtensions('enable', GUT);
      await waitFor(() => extensionState(GUT) === 'ACTIVE' && tryState() !== null, 'gut enabled again', 10000);
      hook('Toggle');
      await waitFor(() => settled(state()), 'visible, settled and focused', 20000);
      const uninstalledPid = state().appPid;
      assert(Number.isInteger(uninstalledPid) && uninstalledPid > 0, `appPid ${uninstalledPid}`);
      gnomeExtensions('uninstall', GUT);
      await waitFor(() => tryState() === null, 'gut hooks gone', 10000);
      await waitFor(() => !processExists(uninstalledPid) && !appOnBus(), 'app process exited', 10000);
    },
  ],
]);
