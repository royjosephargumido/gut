import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { SessionStore, sessionPath } from '../../../src/app/sessionStore.js';
import { emptyState } from '../../../src/common/session.js';
import { assert, assertEqual, run, sleep } from './lib/harness.js';

const HOME = '/tmp';
const stateDir = GLib.get_user_state_dir();
const read = path => new TextDecoder().decode(GLib.file_get_contents(path)[1]);
const exists = path => GLib.file_test(path, GLib.FileTest.EXISTS);
const stateWith = cwd => ({
  version: 2,
  activeTab: 0,
  tabs: [{ focusedRow: 0, rows: [{ fraction: 1, focusedColumn: 0, columns: [{ cwd, fraction: 1 }] }] }],
});

run([
  [
    'sessionPath lives under XDG_STATE_HOME',
    () => {
      assertEqual(stateDir, GLib.getenv('XDG_STATE_HOME'), 'harness state dir');
      assertEqual(sessionPath(false), `${stateDir}/gut/session.json`, 'normal');
      assertEqual(sessionPath(true), `${stateDir}/gut/session-devel.json`, 'devel');
    },
  ],
  [
    'load returns emptyState when the file is missing',
    () => {
      const store = new SessionStore({ path: `${stateDir}/gut/missing.json`, home: HOME });
      assertEqual(store.load(), emptyState(HOME), 'empty');
    },
  ],
  [
    'saveNow creates the directory and a 0600 file that loads back',
    () => {
      const path = `${stateDir}/gut-new-dir/session.json`;
      const store = new SessionStore({ path, home: HOME });
      assert(store.saveNow(stateWith('/srv')), 'saved');
      const info = Gio.File.new_for_path(path).query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null);
      assertEqual(info.get_attribute_uint32('unix::mode') & 0o777, 0o600, 'mode');
      assertEqual(store.load(), stateWith('/srv'), 'round trip');
    },
  ],
  [
    'a corrupt file is moved to .bak and loading starts empty',
    () => {
      const path = `${stateDir}/gut/corrupt.json`;
      GLib.mkdir_with_parents(`${stateDir}/gut`, 0o700);
      GLib.file_set_contents(`${path}.bak`, 'old backup');
      GLib.file_set_contents(path, '{not json');
      const store = new SessionStore({ path, home: HOME });
      assertEqual(store.load(), emptyState(HOME), 'empty');
      assert(!exists(path), 'original moved');
      assertEqual(read(`${path}.bak`), '{not json', 'backup overwritten with corrupt content');
    },
  ],
  [
    'scheduleSave debounces to the latest state',
    async () => {
      const path = `${stateDir}/gut/debounce.json`;
      const store = new SessionStore({ path, home: HOME, delayMs: 150 });
      store.scheduleSave(() => stateWith('/a'));
      await sleep(50);
      store.scheduleSave(() => stateWith('/b'));
      await sleep(50);
      store.scheduleSave(() => stateWith('/c'));
      assert(!exists(path), 'not written yet');
      await sleep(300);
      assertEqual(store.load(), stateWith('/c'), 'latest state saved');
    },
  ],
  [
    'flush writes a pending save immediately; dispose cancels',
    async () => {
      const path = `${stateDir}/gut/flush.json`;
      const store = new SessionStore({ path, home: HOME, delayMs: 10000 });
      assertEqual(store.flush(), true, 'nothing pending');
      store.scheduleSave(() => stateWith('/flushed'));
      assert(store.flush(), 'flushed');
      assertEqual(store.load(), stateWith('/flushed'), 'written');
      store.scheduleSave(() => stateWith('/never'));
      store.dispose();
      await sleep(50);
      assertEqual(store.load(), stateWith('/flushed'), 'dispose did not write');
    },
  ],
  [
    'saveNow reports failure without throwing',
    () => {
      const store = new SessionStore({ path: '/proc/gut-cannot-write/session.json', home: HOME });
      assertEqual(store.saveNow(stateWith('/x')), false, 'failed');
    },
  ],
]);
