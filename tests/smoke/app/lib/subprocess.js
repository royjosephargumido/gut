// Subprocess and D-Bus helpers shared by the app smoke tests.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// Whether `name` has an owner on the session bus.
export function hasOwner(name) {
  const [owned] = Gio.DBus.session
    .call_sync(
      'org.freedesktop.DBus',
      '/org/freedesktop/DBus',
      'org.freedesktop.DBus',
      'NameHasOwner',
      new GLib.Variant('(s)', [name]),
      new GLib.VariantType('(b)'),
      Gio.DBusCallFlags.NONE,
      -1,
      null
    )
    .deepUnpack();
  return owned;
}

// Resolves to the exit status, or to 'signal N' for a process a signal killed.
export function waitExit(proc, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    let timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
      timer = 0;
      proc.force_exit();
      reject(new Error('process timed out'));
      return GLib.SOURCE_REMOVE;
    });
    proc.wait_async(null, () => {
      if (timer) GLib.source_remove(timer);
      resolve(proc.get_if_exited() ? proc.get_exit_status() : `signal ${proc.get_term_sig()}`);
    });
  });
}
