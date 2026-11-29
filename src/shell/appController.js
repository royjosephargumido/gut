// Launches the gut app as a Wayland client the Shell can recognise, and talks
// to it over D-Bus.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const APP_ID = 'io.github.royjosephargumido.Gut';
const OBJECT_PATH = '/io/github/royjosephargumido/Gut';
const INTERFACE = 'io.github.royjosephargumido.Gut';
const MISSING_VTE_EXIT = 3;
const START_TIMEOUT_MS = 5000;

// A running app left by a controller destroyed with keepApp (a temporary
// extension disable), for the next controller to adopt. Module state survives
// disable/enable: the Shell imports this module once per session.
let detachedApp = null;

function callApp(method, onError = null) {
  Gio.DBus.session.call(
    APP_ID,
    OBJECT_PATH,
    INTERFACE,
    method,
    null,
    null,
    Gio.DBusCallFlags.NO_AUTO_START,
    5000,
    null,
    (connection, result) => {
      try {
        connection.call_finish(result);
      } catch (e) {
        console.warn(`gut: ${method} failed: ${e.message}`);
        onError?.(e);
      }
    }
  );
}

// Uninstalling gut disables it without clearing `enabled`, so disable() takes
// it for a temporary one, but no controller will come to adopt the app. Quit
// the parked app when the extension reaches UNINSTALLED.
function detachApp(uuid, client, subprocess) {
  const stateChangedId = Main.extensionManager.connect('extension-state-changed', (_manager, extension) => {
    if (extension.uuid === uuid && extension.state === ExtensionState.UNINSTALLED && takeDetachedApp()) callApp('Quit');
  });
  detachedApp = { client, subprocess, stateChangedId };
}

function takeDetachedApp() {
  const app = detachedApp;
  detachedApp = null;
  if (app) Main.extensionManager.disconnect(app.stateChangedId);
  return app;
}

export const AppController = GObject.registerClass(
  {
    GTypeName: 'GutAppController',
    Signals: {
      'window-created': { param_types: [Meta.Window.$gtype] },
      'hide-requested': {},
      'app-exited': {},
      'start-failed': { param_types: [GObject.TYPE_STRING] },
    },
  },
  class AppController extends GObject.Object {
    constructor({ extensionPath, uuid }) {
      super();
      this._extensionPath = extensionPath;
      this._uuid = uuid;
      this._client = null;
      this._subprocess = null;
      this._starting = false;
      this._startTimeoutId = 0;
      this._windowCreatedId = global.display.connect('window-created', (_display, window) =>
        this._onWindowCreated(window)
      );
      this._hideRequestedId = Gio.DBus.session.signal_subscribe(
        APP_ID,
        INTERFACE,
        'HideRequested',
        OBJECT_PATH,
        null,
        Gio.DBusSignalFlags.NONE,
        () => this.emit('hide-requested')
      );
      this._adopt();
    }

    get running() {
      return this._subprocess !== null;
    }

    get pid() {
      const id = this._subprocess?.get_identifier();
      return id ? Number(id) : null;
    }

    get starting() {
      return this._starting;
    }

    ownsWindow(window) {
      return Boolean(window && this._client?.owns_window(window));
    }

    launch() {
      if (this._subprocess) return;
      const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.NONE });
      launcher.set_cwd(this._extensionPath);
      const argv = ['gjs', '-m', GLib.build_filenamev([this._extensionPath, 'src', 'app', 'main.js'])];
      try {
        this._client = Meta.WaylandClient.new_subprocess(global.context, launcher, argv);
      } catch (e) {
        console.error(`gut: could not launch app: ${e.message}`);
        this.emit('start-failed', 'gut failed to start');
        return;
      }
      const subprocess = this._client.get_subprocess();
      this._starting = true;
      this._startTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, START_TIMEOUT_MS, () => {
        this._startTimeoutId = 0;
        if (this._starting && this._subprocess === subprocess) {
          console.error('gut: app window did not appear within 5 s');
          this.emit('start-failed', 'gut failed to start');
          subprocess.force_exit();
        }
        return GLib.SOURCE_REMOVE;
      });
      this._watch(subprocess);
    }

    show() {
      this._call('Show');
    }

    hide() {
      this._call('Hide');
    }

    quit() {
      this._call('Quit');
    }

    // With keepApp the app is left running for the next controller to adopt.
    destroy({ keepApp = false } = {}) {
      if (this._subprocess && keepApp) detachApp(this._uuid, this._client, this._subprocess);
      else if (this._subprocess) this.quit();
      global.display.disconnect(this._windowCreatedId);
      Gio.DBus.session.signal_unsubscribe(this._hideRequestedId);
      this._reset();
    }

    _adopt() {
      const app = takeDetachedApp();
      if (!app || app.subprocess.get_identifier() === null) return;
      this._client = app.client;
      this._watch(app.subprocess);
    }

    _watch(subprocess) {
      this._subprocess = subprocess;
      subprocess.wait_async(null, () => {
        if (this._subprocess !== subprocess) return;
        const status = subprocess.get_if_exited() ? subprocess.get_exit_status() : -1;
        this._reset();
        if (status === MISSING_VTE_EXIT) this.emit('start-failed', 'gut needs VTE: sudo apt install gir1.2-vte-3.91');
        this.emit('app-exited');
      });
    }

    _onWindowCreated(window) {
      if (
        !this.ownsWindow(window) ||
        window.get_window_type() !== Meta.WindowType.NORMAL ||
        window.get_transient_for() !== null
      )
        return;
      this._starting = false;
      this._clearStartTimeout();
      this.emit('window-created', window);
    }

    _call(method) {
      const subprocess = this._subprocess;
      callApp(method, e => {
        const gone =
          e.matches?.(Gio.DBusError, Gio.DBusError.SERVICE_UNKNOWN) ||
          e.matches?.(Gio.DBusError, Gio.DBusError.NAME_HAS_NO_OWNER);
        if (gone && subprocess && subprocess === this._subprocess && method !== 'Quit') subprocess.force_exit();
      });
    }

    _clearStartTimeout() {
      if (this._startTimeoutId) {
        GLib.source_remove(this._startTimeoutId);
        this._startTimeoutId = 0;
      }
    }

    _reset() {
      this._clearStartTimeout();
      this._client = null;
      this._subprocess = null;
      this._starting = false;
    }
  }
);
