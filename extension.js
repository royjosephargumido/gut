// gut GNOME Shell extension: global hotkey, top bar icon, drop-down placement and animation.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { AppController } from './src/shell/appController.js';
import { DropdownWindow } from './src/shell/dropdownWindow.js';
import { GutIndicator } from './src/shell/indicator.js';
import { exportTestHooks } from './src/shell/testHooks.js';
import { decideToggle, shouldHideOnFocusChange, ToggleAction } from './src/shell/toggle.js';

const KEYBINDING = 'toggle-shortcut';
const ABOUT_APP_ID = 'io.github.royjosephargumido.Gut.About';
// Shared by every extension's preferences window.
const PREFS_WM_CLASS = 'org.gnome.Shell.Extensions';
const MENU_TIME_MAX_AGE_S = 5;

export default class GutExtension extends Extension {
  enable() {
    this._settings = this.getSettings();
    this._controller = new AppController({ extensionPath: this.path, uuid: this.uuid });
    this._dropdown = new DropdownWindow({ settings: this._settings });
    this._controllerIds = [
      this._controller.connect('window-created', (_controller, window) => this._dropdown.attach(window)),
      this._controller.connect('hide-requested', () => this._hide()),
      this._controller.connect('app-exited', () => this._dropdown.detach()),
      this._controller.connect('start-failed', (_controller, message) => Main.notify('gut', message)),
    ];
    this._focusId = global.display.connect('notify::focus-window', () => this._onFocusChanged());
    this._hideKeyId = this._settings.connect('changed::hide-on-focus-loss', () => this._onFocusChanged());
    this._menuTime = null;
    this._sideWindows = new Map();
    this._sideWindowCreatedId = global.display.connect('window-created', (_display, window) =>
      this._onSideWindowCreated(window)
    );
    this._sessionModeId = Main.sessionMode.connect('updated', () => this._syncSessionMode());
    this._keybindingAdded = false;
    this._indicator = null;
    this._syncSessionMode();
    this._testHooks = exportTestHooks({
      uuid: this.uuid,
      toggle: () => this.toggle(),
      hide: () => this._hide(),
      getState: () => this._state(),
      getIndicator: () => this._indicator,
      getWindow: () => this._dropdown.window,
    });
  }

  disable() {
    // GNOME Shell also disables gut temporarily and enables it again when an
    // extension enabled before gut is disabled. Screen lock does not disable
    // gut, because it declares the unlock-dialog session mode. Only a real
    // disable clears `enabled` first. On a temporary one, hide the drop-down
    // but keep the app and its shells running.
    const realDisable = !Main.extensionManager.lookup(this.uuid)?.enabled;
    this._testHooks?.unexport();
    this._testHooks = null;
    if (this._keybindingAdded) Main.wm.removeKeybinding(KEYBINDING);
    this._keybindingAdded = false;
    this._indicator?.destroy();
    this._indicator = null;
    Main.sessionMode.disconnect(this._sessionModeId);
    global.display.disconnect(this._focusId);
    this._settings.disconnect(this._hideKeyId);
    global.display.disconnect(this._sideWindowCreatedId);
    for (const [window, entry] of this._sideWindows) {
      if (entry.shownId) window.disconnect(entry.shownId);
      window.disconnect(entry.unmanagedId);
    }
    this._sideWindows.clear();
    for (const id of this._controllerIds) this._controller.disconnect(id);
    const controller = this._controller;
    this._controller = null;
    const window = this._dropdown.window;
    this._dropdown.destroy();
    if (!realDisable && window) {
      const actor = window.get_compositor_private();
      if (actor) Main.wm.skipNextEffect(actor);
      controller.hide();
    }
    controller.destroy({ keepApp: !realDisable });
    this._dropdown = null;
    this._settings = null;
  }

  toggle() {
    const window = this._dropdown.window;
    const action = decideToggle({
      appRunning: this._controller.running,
      windowVisible: window !== null,
      windowFocused:
        window !== null && (global.display.focus_window === window || global.display.focus_window === null),
      animating: this._dropdown.animating || this._controller.starting,
      pinned: !this._settings.get_boolean('hide-on-focus-loss'),
    });
    switch (action) {
      case ToggleAction.LAUNCH:
        this._controller.launch();
        break;
      case ToggleAction.SHOW:
        this._controller.show();
        break;
      case ToggleAction.HIDE:
        this._hide();
        break;
      case ToggleAction.FOCUS:
        Main.activateWindow(window);
        break;
    }
  }

  _hide() {
    if (this._dropdown.window) this._dropdown.slideOut(() => this._controller?.hide());
  }

  _syncSessionMode() {
    if (Main.sessionMode.isLocked) {
      if (this._keybindingAdded) {
        Main.wm.removeKeybinding(KEYBINDING);
        this._keybindingAdded = false;
        this._hide();
      }
      // A surviving icon would still work behind the lock shield.
      this._indicator?.destroy();
      this._indicator = null;
      return;
    }
    if (!this._keybindingAdded) {
      Main.wm.addKeybinding(
        KEYBINDING,
        this._settings,
        Meta.KeyBindingFlags.NONE,
        Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
        () => this.toggle()
      );
      this._keybindingAdded = true;
    }
    if (!this._indicator) {
      this._indicator = new GutIndicator({
        onToggle: () => {
          if (!Main.sessionMode.isLocked) this.toggle();
        },
        onConfigure: () => {
          if (!Main.sessionMode.isLocked) this._openConfiguration();
        },
        onAbout: () => {
          if (!Main.sessionMode.isLocked) this._openAbout();
        },
      });
      Main.panel.addToStatusArea(this.uuid, this._indicator);
    }
  }

  _captureMenuTime() {
    const time = global.get_current_time();
    this._menuTime = { time, at: GLib.get_monotonic_time() };
    return time;
  }

  _activationTime() {
    if (this._menuTime && GLib.get_monotonic_time() - this._menuTime.at < MENU_TIME_MAX_AGE_S * GLib.USEC_PER_SEC)
      return this._menuTime.time;
    return global.get_current_time();
  }

  _findWindow(predicate) {
    return global.display.list_all_windows().find(predicate) ?? null;
  }

  _isGutPreferences(window) {
    // Every extension's preferences window shares the WM class, so the title decides.
    return window.get_wm_class() === PREFS_WM_CLASS && window.get_title() === this.metadata.name;
  }

  // Both menu items hide a visible drop-down whatever the pin state, because
  // opening the panel menu never changes the focus window.
  _openConfiguration() {
    const time = this._captureMenuTime();
    this._hide();
    const prefs = this._findWindow(window => this._isGutPreferences(window));
    if (prefs) {
      Main.activateWindow(prefs, time);
      return;
    }
    // The preferences service shows one window at a time.
    if (this._findWindow(window => window.get_wm_class() === PREFS_WM_CLASS)) {
      Main.notify('gut', 'Close the other extension preferences window first');
      return;
    }
    try {
      this.openPreferences();
    } catch (e) {
      console.warn(`gut: could not open Preferences: ${e.message}`);
    }
  }

  _openAbout() {
    const time = this._captureMenuTime();
    this._hide();
    // Never relaunch to raise an existing window: an activation without a token does not focus it.
    const about = this._findWindow(window => window.get_gtk_application_id() === ABOUT_APP_ID);
    if (about) {
      Main.activateWindow(about, time);
      return;
    }
    try {
      const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.NONE });
      const ctx = global.create_app_launch_context(time, -1);
      const token = ctx.get_startup_notify_id(
        Gio.AppInfo.create_from_commandline('gjs', 'gut About', Gio.AppInfoCreateFlags.SUPPORTS_STARTUP_NOTIFICATION),
        []
      );
      if (token) launcher.setenv('XDG_ACTIVATION_TOKEN', token, true);
      launcher.spawnv(['gjs', '-m', GLib.build_filenamev([this.path, 'src', 'about', 'main.js'])]);
    } catch (e) {
      console.warn(`gut: could not open About: ${e.message}`);
      Main.notify('gut', 'Could not open About');
    }
  }

  // The drop-down sits in Mutter's top layer and covers the Preferences and
  // About windows, and Mutter refuses to activate a new window while the
  // drop-down holds focus. So once such a window is shown, hide the drop-down
  // whatever the pin state, and activate the window when the drop-down is gone.
  // This also covers the app's own Preferences shortcut.
  _onSideWindowCreated(window) {
    const entry = { shownId: 0, unmanagedId: 0 };
    // A window unmanaged before its activation drops the pending activation.
    const forget = () => {
      if (entry.shownId) window.disconnect(entry.shownId);
      window.disconnect(entry.unmanagedId);
      this._sideWindows.delete(window);
    };
    entry.unmanagedId = window.connect('unmanaged', forget);
    entry.shownId = window.connect('shown', () => {
      window.disconnect(entry.shownId);
      entry.shownId = 0;
      // The Preferences title is set by now, unlike at window-created.
      if (window.get_gtk_application_id() !== ABOUT_APP_ID && !this._isGutPreferences(window)) {
        forget();
        return;
      }
      this._hide();
      this._dropdown.whenGone(() => {
        if (this._sideWindows.get(window) !== entry) return;
        forget();
        Main.activateWindow(window, this._activationTime());
      });
    });
    this._sideWindows.set(window, entry);
  }

  _onFocusChanged() {
    const hide = shouldHideOnFocusChange({
      enabled: this._settings.get_boolean('hide-on-focus-loss'),
      windowVisible: this._dropdown.window !== null,
      animating: this._dropdown.animating || this._controller.starting,
      focusWindowIsNull: global.display.focus_window === null,
      focusOwnedByApp: this._controller.ownsWindow(global.display.focus_window),
    });
    if (hide) this._hide();
  }

  _state() {
    const window = this._dropdown.window;
    const frame = window?.get_frame_rect();
    return {
      appRunning: this._controller.running,
      appPid: this._controller.pid,
      starting: this._controller.starting,
      windowVisible: window !== null,
      windowFocused: window !== null && global.display.focus_window === window,
      animating: this._dropdown.animating,
      rect: frame ? { x: frame.x, y: frame.y, width: frame.width, height: frame.height } : null,
      expectedRect: this._dropdown.targetRect(),
      maximized: window?.is_maximized() ?? false,
      above: window?.is_above() ?? false,
      sticky: window?.is_on_all_workspaces() ?? false,
      inWindowList: window ? !window.is_skip_taskbar() : false,
      slide: this._dropdown.slideState(),
      // The Shell reads settings asynchronously, so tests wait for these values.
      settings: {
        monitor: this._settings.get_string('monitor'),
        hideOnFocusLoss: this._settings.get_boolean('hide-on-focus-loss'),
        animationDurationMs: this._settings.get_int('animation-duration-ms'),
        windowPosition: this._settings.get_string('window-position'),
      },
      pointer: global.get_pointer().slice(0, 2),
    };
  }
}
