// Reads and writes the session file.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { emptyState, parse, SessionError, serialize } from '../common/session.js';

export function sessionPath(devel) {
  return GLib.build_filenamev([GLib.get_user_state_dir(), 'gut', devel ? 'session-devel.json' : 'session.json']);
}

export class SessionStore {
  constructor({ path, home, delayMs = 1000 }) {
    this._path = path;
    this._home = home;
    this._delayMs = delayMs;
    this._timeoutId = 0;
    this._getState = null;
  }

  load() {
    const file = Gio.File.new_for_path(this._path);
    let text;
    try {
      const [, bytes] = file.load_contents(null);
      text = new TextDecoder().decode(bytes);
    } catch (e) {
      if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
        console.warn(`gut: could not read session ${this._path}: ${e.message}`);
      return emptyState(this._home);
    }
    try {
      return parse(text, { home: this._home });
    } catch (e) {
      if (!(e instanceof SessionError)) throw e;
      console.warn(`gut: invalid session ${this._path} (${e.message}); moved to .bak`);
      try {
        file.move(Gio.File.new_for_path(`${this._path}.bak`), Gio.FileCopyFlags.OVERWRITE, null, null);
      } catch (moveError) {
        console.warn(`gut: could not back up session: ${moveError.message}`);
      }
      return emptyState(this._home);
    }
  }

  saveNow(state) {
    try {
      GLib.mkdir_with_parents(GLib.path_get_dirname(this._path), 0o700);
      Gio.File.new_for_path(this._path).replace_contents(
        new TextEncoder().encode(serialize(state)),
        null,
        false,
        Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
        null
      );
      return true;
    } catch (e) {
      console.warn(`gut: could not save session ${this._path}: ${e.message}`);
      return false;
    }
  }

  scheduleSave(getState) {
    this._getState = getState;
    this._cancelTimeout();
    this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._delayMs, () => {
      this._timeoutId = 0;
      this._saveWithGetter();
      return GLib.SOURCE_REMOVE;
    });
  }

  flush() {
    if (!this._timeoutId) return true;
    this._cancelTimeout();
    return this._saveWithGetter();
  }

  dispose() {
    this._cancelTimeout();
    this._getState = null;
  }

  _saveWithGetter() {
    const getState = this._getState;
    this._getState = null;
    return getState ? this.saveNow(getState()) : true;
  }

  _cancelTimeout() {
    if (this._timeoutId) {
      GLib.source_remove(this._timeoutId);
      this._timeoutId = 0;
    }
  }
}
