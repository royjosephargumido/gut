// The gut application: owns the window, the D-Bus service, settings and session.
import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import { resolvePalette } from '../common/palettes.js';
import { emptyState } from '../common/session.js';
import { Column, shellArgvFor } from './column.js';
import { readSavedCommands } from './savedCommandsPopover.js';
import { SessionStore, sessionPath } from './sessionStore.js';
import { loadSettings } from './settings.js';
import { runSmokeScenario } from './smoke.js';
import { GutWindow } from './window.js';

export const APP_ID = 'io.github.royjosephargumido.Gut';
export const DEVEL_APP_ID = `${APP_ID}.Devel`;
export const OBJECT_PATH = '/io/github/royjosephargumido/Gut';
export const DBUS_INTERFACE_NAME = 'io.github.royjosephargumido.Gut';
export const EXTENSION_UUID = 'gut@royjosephargumido.github.io';
export const DBUS_INTERFACE_XML = `
<node>
  <interface name="${DBUS_INTERFACE_NAME}">
    <method name="Show"/>
    <method name="Hide"/>
    <method name="Quit"/>
    <signal name="HideRequested"/>
  </interface>
</node>`;

const APPEARANCE_KEYS = ['use-system-font', 'custom-font', 'color-scheme', 'background-opacity', 'scrollback-lines'];

export const GutApplication = GObject.registerClass(
  {
    GTypeName: 'GutApplication',
  },
  class GutApplication extends Adw.Application {
    constructor({ standalone = false, smokeScenario = null } = {}) {
      super({
        application_id: standalone ? DEVEL_APP_ID : APP_ID,
        flags: Gio.ApplicationFlags.DEFAULT_FLAGS,
      });
      this._standalone = standalone;
      this._smokeScenario = smokeScenario;
      this._window = null;
      this._restored = false;
      this._dbusObject = null;
      this.exitCode = 0;
    }

    vfunc_startup() {
      super.vfunc_startup();
      this._settings = loadSettings();
      this._interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
      this._store = new SessionStore({ path: sessionPath(this._standalone), home: GLib.get_home_dir() });
      this._settings.connect('changed', (_settings, key) => {
        if (APPEARANCE_KEYS.includes(key)) this._reapplyAppearance();
      });
      this._interfaceSettings.connect('changed::monospace-font-name', () => this._reapplyAppearance());
      Adw.StyleManager.get_default().connect('notify::dark', () => this._reapplyAppearance());
      if (!this._standalone) this.hold();
    }

    vfunc_dbus_register(connection, objectPath) {
      super.vfunc_dbus_register(connection, objectPath);
      this._dbusObject = Gio.DBusExportedObject.wrapJSObject(DBUS_INTERFACE_XML, this);
      this._dbusObject.export(connection, OBJECT_PATH);
      return true;
    }

    vfunc_dbus_unregister(connection, objectPath) {
      this._dbusObject?.unexport();
      this._dbusObject = null;
      super.vfunc_dbus_unregister(connection, objectPath);
    }

    vfunc_activate() {
      this.Show();
      if (this._smokeScenario && !this._smokeStarted) {
        this._smokeStarted = true;
        // Static import, not a dynamic import() here: application.js is
        // itself reached via a dynamic import() from main.js, and gjs
        // never settles a *second*, nested dynamic import() performed
        // from inside a re-entrant vfunc callback of a module reached
        // that way (verified empirically - it hangs forever, with
        // neither the resolve nor the reject side ever firing).
        runSmokeScenario(this, this._window, this._smokeScenario);
      }
    }

    vfunc_shutdown() {
      this._saveNow();
      this._teardownWindow();
      this._store?.dispose();
      super.vfunc_shutdown();
    }

    Show() {
      if (!this._window) this._window = this._createWindow();
      if (!this._restored) {
        this._restored = true;
        this._window.tabs.restore(this._store.load());
      }
      this._window.present();
      this._window.tabs.focusedStack?.focusedColumn?.grabTerminalFocus();
    }

    Hide() {
      this._window?.set_visible(false);
    }

    Quit() {
      this._saveNow();
      this._teardownWindow();
      if (!this._standalone) this.release();
      this.quit();
    }

    _saveNow() {
      if (this._restored && this._window) {
        this._store.dispose();
        const state = this._window.tabs.toSessionState();
        // Quit() reaches here synchronously from the 'last-tab-closed'
        // handler, which TabManager emits before its scheduled fresh
        // default tab exists (see tabs.js) - so toSessionState()
        // can briefly report zero tabs here. A session file must always
        // have >=1 tab (common/session.js parse() rejects otherwise), so
        // persist the same default state a fresh load would produce
        // instead of writing something the next load would reject.
        this._store.saveNow(state.tabs.length === 0 ? emptyState(GLib.get_home_dir()) : state);
      }
    }

    // Unparents every column before the window itself is destroyed, so GTK
    // never finalizes a widget that still has children attached (see
    // GutWindow.teardown() and RowStack.destroyAll()). Safe to call
    // more than once: Quit() and vfunc_shutdown() can both reach here.
    _teardownWindow() {
      if (!this._window) return;
      this._window.teardown();
      this._window = null;
    }

    _createWindow() {
      const window = new GutWindow({
        application: this,
        settings: this._settings,
        standalone: this._standalone,
        createColumn: cwd => this._createColumn(cwd),
        onPreferences: () => this._openPreferences(),
        onHide: () => this._requestHide(),
      });
      window.tabs.connect('changed', () => {
        if (this._restored) this._store.scheduleSave(() => window.tabs.toSessionState());
      });
      window.tabs.connect('last-tab-closed', () => {
        if (this._standalone) this.Quit();
        else this._requestHide();
      });
      window.connect('close-request', () => {
        if (this._standalone) return false;
        this.Hide();
        return true;
      });
      return window;
    }

    _createColumn(cwd) {
      const shellArgv = shellArgvFor(this._settings.get_string('shell-command'), GLib.getenv('SHELL'));
      const column = new Column({ cwd, shellArgv, savedCommands: () => readSavedCommands(this._settings) });
      column.applyAppearance(this._appearance());
      return column;
    }

    _appearance() {
      return {
        font: this._settings.get_boolean('use-system-font')
          ? this._interfaceSettings.get_string('monospace-font-name')
          : this._settings.get_string('custom-font'),
        palette: resolvePalette(this._settings.get_string('color-scheme'), Adw.StyleManager.get_default().dark),
        opacityPercent: this._settings.get_int('background-opacity'),
        scrollbackLines: this._settings.get_int('scrollback-lines'),
      };
    }

    _reapplyAppearance() {
      const appearance = this._appearance();
      for (const column of this._window?.tabs.allColumns() ?? []) column.applyAppearance(appearance);
    }

    // HideRequested means the app asks to be hidden: the extension runs its
    // slide-up hide flow and calls Hide(), and every tab keeps running.
    // Standalone mode has no extension listening.
    _requestHide() {
      if (!this._standalone) this._dbusObject?.emit_signal('HideRequested', null);
    }

    _openPreferences() {
      // Start hiding the drop-down before the Preferences window maps.
      this._requestHide();
      Gio.DBus.session.call(
        'org.gnome.Shell.Extensions',
        '/org/gnome/Shell/Extensions',
        'org.gnome.Shell.Extensions',
        'OpenExtensionPrefs',
        new GLib.Variant('(ssa{sv})', [EXTENSION_UUID, '', {}]),
        null,
        Gio.DBusCallFlags.NONE,
        -1,
        null,
        (connection, result) => {
          try {
            connection.call_finish(result);
          } catch (e) {
            console.warn(`gut: could not open preferences: ${e.message}`);
            this._window?.showToast('Could not open Preferences');
          }
        }
      );
    }
  }
);
