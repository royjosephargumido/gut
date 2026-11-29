// The gut window: tab bar with toolbar, tabs of rows of terminals, toasts, dialogs, resize strip.
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk?version=4.0';

import { windowPosition } from '../common/geometry.js';
import { buildSavedCommandsPopover } from './savedCommandsPopover.js';
import { bindingsFromSettings, projectRoot } from './settings.js';
import { buildShortcutController } from './shortcutController.js';
import { TabManager } from './tabs.js';

// The resize strip sits on the window's inner edge, the one facing away from
// the screen edge the drop-down attaches to.
const STRIP_PLACEMENTS = {
  top: { edge: Gdk.SurfaceEdge.SOUTH, vertical: true, first: false },
  bottom: { edge: Gdk.SurfaceEdge.NORTH, vertical: true, first: true },
  left: { edge: Gdk.SurfaceEdge.EAST, vertical: false, first: false },
  right: { edge: Gdk.SurfaceEdge.WEST, vertical: false, first: true },
};

let stylesLoaded = false;

export function loadStyles() {
  if (stylesLoaded) return;
  const provider = new Gtk.CssProvider();
  provider.load_from_path(GLib.build_filenamev([projectRoot(), 'src', 'app', 'style.css']));
  Gtk.StyleContext.add_provider_for_display(
    Gdk.Display.get_default(),
    provider,
    Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION
  );
  // gut's own icons, such as the script button's, live in data/icons.
  Gtk.IconTheme.get_for_display(Gdk.Display.get_default()).add_search_path(
    GLib.build_filenamev([projectRoot(), 'data', 'icons'])
  );
  stylesLoaded = true;
}

export const GutWindow = GObject.registerClass(
  {
    GTypeName: 'GutWindow',
  },
  class GutWindow extends Adw.ApplicationWindow {
    constructor({ application, settings, createColumn, standalone, onPreferences, onHide = () => {} }) {
      super({ application, default_width: 1000, default_height: 480, title: 'gut' });
      loadStyles();
      this._settings = settings;
      this._onPreferences = onPreferences;
      this._onHide = onHide;
      this._shortcutController = null;
      this._resizeStrip = null;
      this._resizeContent = null;
      this._resizeEdge = null;
      this.lastToast = null;
      this.activeDialog = null;

      this.tabs = new TabManager({
        createColumn,
        confirm: heading => this.confirm(heading),
        getDropBehavior: () => settings.get_string('drop-behavior'),
      });
      this.tabs.connect('spawn-failed', () => this.showToast('Could not start shell'));

      const content = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
      if (standalone) content.append(new Adw.HeaderBar({ title_widget: new Gtk.Label({ label: 'gut (devel)' }) }));
      else this.add_css_class('gut-dropdown');
      const toolbarBox = this._buildToolbar(standalone);
      this.tabBar = new Adw.TabBar({ view: this.tabs.view, autohide: false, end_action_widget: toolbarBox });
      content.append(this.tabBar);
      content.append(this.tabs.view);
      let child = content;
      if (!standalone) {
        // The strip and the content share an outer box that turns with the window position.
        content.hexpand = true;
        content.vexpand = true;
        this._resizeStrip = this._buildResizeStrip();
        this._resizeContent = content;
        child = new Gtk.Box();
        child.append(content);
        child.append(this._resizeStrip);
        this._placeResizeStrip();
      }
      this._toastOverlay = new Adw.ToastOverlay({ child });
      this.set_content(this._toastOverlay);

      this._handlers = this._buildHandlers();
      this._installShortcuts();
      this._settingsChangedId = settings.connect('changed', (_settings, key) => {
        if (key.startsWith('shortcut-')) this._installShortcuts();
        else if (key === 'window-position' && this._resizeStrip) this._placeResizeStrip();
      });
    }

    get shortcutController() {
      return this._shortcutController;
    }

    get resizeStrip() {
      return this._resizeStrip;
    }

    // The Gdk.SurfaceEdge the resize strip drags, or null without a strip.
    get resizeEdge() {
      return this._resizeEdge;
    }

    activateAction(actionId) {
      this._handlers[actionId]?.();
    }

    showToast(title) {
      this.lastToast = title;
      this._toastOverlay.add_toast(new Adw.Toast({ title, timeout: 3 }));
    }

    confirm(heading) {
      return new Promise(resolve => {
        const dialog = new Adw.AlertDialog({
          heading,
          body: 'A process is still running.',
          close_response: 'cancel',
          default_response: 'cancel',
        });
        dialog.add_response('cancel', 'Cancel');
        dialog.add_response('close', 'Close');
        dialog.set_response_appearance('close', Adw.ResponseAppearance.DESTRUCTIVE);
        dialog.connect('response', (_dialog, response) => {
          this.activeDialog = null;
          resolve(response === 'close');
        });
        this.activeDialog = dialog;
        dialog.present(this);
      });
    }

    // Explicit teardown, to be called instead of destroy() directly.
    // gtk_window_destroy() does not fire the widget 'destroy' signal in this
    // GTK4 build, so a this.connect('destroy', ...) cleanup hook is dead
    // code and never runs: the settings 'changed' closure below would keep
    // pinning this window, its TabManager, row stacks and Column/Vte
    // children forever, and a later shortcut-* change would call
    // _installShortcuts() on an already-destroyed window. Disconnect that
    // listener, unbind the pin so a later hide-on-focus-loss change never
    // writes to a destroyed button, drop every stack's rows and columns
    // (GC-time widget disposal never runs JS either, per
    // RowStack.destroyAll), then destroy the window for real.
    teardown() {
      this._settings.disconnect(this._settingsChangedId);
      Gio.Settings.unbind(this.toolbar.pin, 'active');
      for (const stack of this.tabs.stacks) stack.destroyAll();
      this.destroy();
    }

    _buildHandlers() {
      const stack = () => this.tabs.focusedStack;
      const handlers = {
        'new-column': () => {
          if (stack() && !stack().insertColumn()) this.showToast('Not enough room');
        },
        'new-row': () => {
          if (stack() && !stack().insertRow()) this.showToast('Not enough room');
        },
        'close-column': () => {
          this.tabs.closeFocusedColumn().catch(error => {
            console.warn('gut: close terminal failed:', error);
          });
        },
        'focus-left': () => stack()?.focusLeft(),
        'focus-right': () => stack()?.focusRight(),
        'focus-up': () => stack()?.focusUp(),
        'focus-down': () => stack()?.focusDown(),
        'move-column-left': () => stack()?.moveFocused(-1),
        'move-column-right': () => stack()?.moveFocused(1),
        'equalize-columns': () => stack()?.equalize(),
        'new-tab': () => this.tabs.newTab(),
        'close-tab': () => this.tabs.closeTab(),
        'next-tab': () => this.tabs.nextTab(),
        'prev-tab': () => this.tabs.prevTab(),
        copy: () => {
          const text = this._focusedText();
          if (text) text.emit('copy-clipboard');
          else stack()?.focusedColumn?.copyToClipboard();
        },
        paste: () => {
          const text = this._focusedText();
          if (text) text.emit('paste-clipboard');
          else stack()?.focusedColumn?.pasteFromClipboard();
        },
        preferences: () => this._onPreferences(),
      };
      for (let i = 1; i <= 9; i++) handlers[`goto-tab-${i}`] = () => this.tabs.gotoTab(i);
      return handlers;
    }

    // The shortcut controller runs in the capture phase, before a focused text
    // box sees the key, so copy and paste act on that text box themselves.
    // A Gtk.Entry keeps its keyboard focus in its inner Gtk.Text. The handlers
    // emit its Ctrl+C and Ctrl+V keybinding signals: its clipboard.paste
    // action stays disabled when the clipboard gets text after focus entered.
    _focusedText() {
      const focus = this.get_focus();
      return focus instanceof Gtk.Text ? focus : null;
    }

    // The buttons at the right end of the tab bar. Each is built with its
    // properties first and its CSS classes added afterwards: passing
    // css_classes to the constructor after icon_name removes the
    // image-button class GTK adds, which shrinks the button.
    // focus_on_click: false keeps keyboard focus in the terminal.
    _buildToolbar(standalone) {
      const toolbarButton = (Type, iconName, tooltip, extraClasses = []) => {
        const button = new Type({
          icon_name: iconName,
          tooltip_text: tooltip,
          valign: Gtk.Align.CENTER,
          focus_on_click: false,
        });
        button.add_css_class('flat');
        for (const cssClass of extraClasses) button.add_css_class(cssClass);
        button.update_property([Gtk.AccessibleProperty.LABEL], [tooltip]);
        return button;
      };
      const savedCommands = toolbarButton(Gtk.MenuButton, 'gut-script-symbolic', 'Saved commands');
      savedCommands.popover = buildSavedCommandsPopover(this._settings).popover;
      const addColumn = toolbarButton(Gtk.Button, 'view-dual-symbolic', 'Add column');
      const addRow = toolbarButton(Gtk.Button, 'view-dual-symbolic', 'Add row', ['gut-add-row']);
      const pin = toolbarButton(Gtk.ToggleButton, 'view-pin-symbolic', 'Keep gut open when it loses focus');
      const hide = toolbarButton(Gtk.Button, 'window-close-symbolic', 'Hide');
      const box = new Gtk.Box({ spacing: 2, margin_end: 4 });
      for (const button of [savedCommands, addColumn, addRow, pin, hide]) box.append(button);

      addColumn.connect('clicked', () => this.activateAction('new-column'));
      addRow.connect('clicked', () => this.activateAction('new-row'));
      hide.connect('clicked', () => this._onHide());
      // Pinned means the key is false. The Preferences switch is bound to
      // the same key, so the two always agree.
      this._settings.bind('hide-on-focus-loss', pin, 'active', Gio.SettingsBindFlags.INVERT_BOOLEAN);
      // Standalone mode has no extension listening, and a pin there would
      // change the installed drop-down's setting.
      if (standalone) {
        pin.visible = false;
        hide.visible = false;
      }
      this.toolbar = { savedCommands, addColumn, addRow, pin, hide };
      return box;
    }

    _installShortcuts() {
      if (this._shortcutController) this.remove_controller(this._shortcutController);
      this._shortcutController = buildShortcutController(bindingsFromSettings(this._settings), this._handlers);
      this.add_controller(this._shortcutController);
    }

    _buildResizeStrip() {
      const strip = new Gtk.Box({ css_classes: ['gut-resize-strip'] });
      const click = new Gtk.GestureClick({ button: Gdk.BUTTON_PRIMARY });
      click.connect('pressed', (gesture, _nPress, x, y) => {
        const surface = this.get_surface();
        const [ok, point] = strip.compute_point(this, new Graphene.Point({ x, y }));
        if (!surface || !ok) return;
        const [offsetX, offsetY] = this.get_surface_transform();
        gesture.set_state(Gtk.EventSequenceState.CLAIMED);
        surface.begin_resize(
          this._resizeEdge,
          gesture.get_current_event_device(),
          Gdk.BUTTON_PRIMARY,
          point.x + offsetX,
          point.y + offsetY,
          gesture.get_current_event_time()
        );
      });
      strip.add_controller(click);
      return strip;
    }

    // Lays the outer box out for the current window position: a vertical box
    // for the top and bottom edges, a horizontal one for the sides, with the
    // strip before or after the content. The strip spans the box's cross axis.
    _placeResizeStrip() {
      const strip = this._resizeStrip;
      const box = strip.get_parent();
      const { edge, vertical, first } = STRIP_PLACEMENTS[windowPosition(this._settings.get_string('window-position'))];
      box.orientation = vertical ? Gtk.Orientation.VERTICAL : Gtk.Orientation.HORIZONTAL;
      // Moving whichever child leads to the front never names a child as its own sibling.
      box.reorder_child_after(first ? strip : this._resizeContent, null);
      strip.hexpand = vertical;
      strip.vexpand = !vertical;
      strip.cursor = Gdk.Cursor.new_from_name(vertical ? 'ns-resize' : 'ew-resize', null);
      this._resizeEdge = edge;
    }
  }
);
