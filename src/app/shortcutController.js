// Turns shortcut settings into a capture-phase controller so in-app
// shortcuts win over the terminal.
import Gtk from 'gi://Gtk?version=4.0';

import { ACTIONS, normalizeAccel } from '../common/shortcuts.js';

export function buildShortcutController(bindings, handlers) {
  const controller = new Gtk.ShortcutController({ propagation_phase: Gtk.PropagationPhase.CAPTURE });
  for (const action of ACTIONS) {
    const handler = handlers[action.id];
    if (!handler) continue;
    for (const accel of bindings[action.id] ?? []) {
      const normalized = normalizeAccel(accel);
      const trigger = normalized ? Gtk.ShortcutTrigger.parse_string(normalized) : null;
      if (!trigger) {
        console.warn(`gut: ignoring invalid shortcut "${accel}" for ${action.id}`);
        continue;
      }
      controller.add_shortcut(
        new Gtk.Shortcut({
          trigger,
          action: Gtk.CallbackAction.new(() => {
            handler();
            return true;
          }),
        })
      );
    }
  }
  return controller;
}
