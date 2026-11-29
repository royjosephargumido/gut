// Dialog that records one keyboard shortcut.
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';

import { normalizeAccel } from '../common/shortcuts.js';

const MODIFIER_KEYS = new Set([
  Gdk.KEY_Shift_L,
  Gdk.KEY_Shift_R,
  Gdk.KEY_Control_L,
  Gdk.KEY_Control_R,
  Gdk.KEY_Alt_L,
  Gdk.KEY_Alt_R,
  Gdk.KEY_Super_L,
  Gdk.KEY_Super_R,
  Gdk.KEY_Meta_L,
  Gdk.KEY_Meta_R,
  Gdk.KEY_ISO_Level3_Shift,
]);
const STRONG_MODIFIERS = Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.ALT_MASK | Gdk.ModifierType.SUPER_MASK;

export const ShortcutCaptureDialog = GObject.registerClass(
  {
    GTypeName: 'GutShortcutCaptureDialog',
  },
  class ShortcutCaptureDialog extends Adw.Dialog {
    constructor({ title }) {
      super({ title, content_width: 360 });
      let resolveResult;
      this.result = new Promise(resolve => {
        resolveResult = resolve;
      });
      this._finish = (value, { closeDialog = true } = {}) => {
        if (!resolveResult) return;
        const resolve = resolveResult;
        resolveResult = null;
        resolve(value);
        if (closeDialog) this.close();
      };

      const status = new Adw.StatusPage({
        title: 'Press a shortcut',
        description: 'Escape cancels. Backspace disables the shortcut.',
        icon_name: 'preferences-desktop-keyboard-shortcuts-symbolic',
      });
      const toolbar = new Adw.ToolbarView({ content: status });
      toolbar.add_top_bar(new Adw.HeaderBar());
      this.set_child(toolbar);

      const keys = new Gtk.EventControllerKey({ propagation_phase: Gtk.PropagationPhase.CAPTURE });
      keys.connect('key-pressed', (_controller, keyval, _keycode, state) => this.acceptKey(keyval, state));
      this.add_controller(keys);
      this.connect('closed', () => this._finish(null, { closeDialog: false }));

      // On Wayland, Mutter owns shortcuts like <Ctrl><Alt>t or <Super>grave
      // and fires their compositor action instead of delivering the key
      // event to us. Inhibiting system shortcuts on the toplevel surface
      // while the dialog is mapped routes every key through acceptKey()
      // instead; restore on unmap so normal shortcuts work again afterward.
      this.connect('map', () => {
        this._inhibitedSurface = this.get_native()?.get_surface() ?? null;
        this._inhibitedSurface?.inhibit_system_shortcuts(null);
      });
      this.connect('unmap', () => {
        this._inhibitedSurface?.restore_system_shortcuts();
        this._inhibitedSurface = null;
      });
    }

    acceptKey(keyval, state) {
      const mods = state & Gtk.accelerator_get_default_mod_mask();
      if (MODIFIER_KEYS.has(keyval)) return true;
      if (mods === 0 && keyval === Gdk.KEY_Escape) {
        this._finish(null);
        return true;
      }
      if (mods === 0 && keyval === Gdk.KEY_BackSpace) {
        this._finish('');
        return true;
      }
      const lower = Gdk.keyval_to_lower(keyval);
      const isFunctionKey = lower >= Gdk.KEY_F1 && lower <= Gdk.KEY_F35;
      if ((mods & STRONG_MODIFIERS) === 0 && !isFunctionKey) return true;
      const accel = normalizeAccel(Gtk.accelerator_name(lower, mods));
      if (accel) this._finish(accel);
      return true;
    }
  }
);

export function captureShortcut(parent, title) {
  const dialog = new ShortcutCaptureDialog({ title });
  dialog.present(parent);
  return dialog.result;
}
