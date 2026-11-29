import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { loadSettings } from '../../../src/app/settings.js';
import { parse, serialize } from '../../../src/common/session.js';
import { assert, assertEqual, run, sleep, waitFor } from './lib/harness.js';
import { hasOwner, waitExit } from './lib/subprocess.js';

const APP_ID = 'io.github.royjosephargumido.Gut';
const DEVEL_ID = `${APP_ID}.Devel`;
const PATH = '/io/github/royjosephargumido/Gut';
const IFACE = 'io.github.royjosephargumido.Gut';
const stateDir = GLib.get_user_state_dir();
const home = GLib.get_home_dir();
const DETERMINISTIC_SHELL = '/bin/bash --norc --noprofile';

// Every app this file launches reads its shell from the harness settings:
// a shell that sources no rc file behaves the same on every machine.
const settings = loadSettings();
settings.set_string('shell-command', DETERMINISTIC_SHELL);
Gio.Settings.sync();

// Default flags (NONE) inherit stderr straight from the app subprocess into
// this test file's own stderr, which gut_run_gjs_tests in tests/smoke/lib.sh
// (run by tests/smoke/app-suite.sh) greps for its strict gate (-CRITICAL **,
// JS ERROR, still has children left, Unhandled promise rejection).
// STDERR_PIPE diverts that output into a pipe instead, which nothing reads
// unless the caller explicitly does, silently hiding it from the gate (and,
// left unread long enough, risking a full pipe blocking the app). Pass it
// only where a test needs to inspect the app's stderr text itself.
// Every launched app, so a failing test cannot leave one running: a held app
// would keep the bus name (later launches forward to it) and keep this
// file's stderr pipe open (app-suite.sh then blocks until its timeout).
const launched = [];

function launch(args = [], env = {}, flags = Gio.SubprocessFlags.NONE) {
  const launcher = new Gio.SubprocessLauncher({ flags });
  launcher.setenv('SHELL', '/bin/bash', true);
  for (const [k, v] of Object.entries(env)) {
    if (v === null) launcher.unsetenv(k);
    else launcher.setenv(k, v, true);
  }
  const proc = launcher.spawnv(['gjs', '-m', 'src/app/main.js', ...args]);
  launched.push(proc);
  return proc;
}

function runCleaningUp(tests) {
  run(
    tests.map(([name, fn]) => [
      name,
      async () => {
        try {
          await fn();
        } finally {
          for (const proc of launched.splice(0)) proc.force_exit();
        }
      },
    ])
  );
}

function callApp(name, method) {
  Gio.DBus.session.call_sync(name, PATH, IFACE, method, null, null, Gio.DBusCallFlags.NONE, 10000, null);
}

const readSession = (file, dir = stateDir) =>
  parse(new TextDecoder().decode(GLib.file_get_contents(`${dir}/gut/${file}`)[1]), { home });

const writeSession = (file, state, dir = stateDir) => {
  GLib.mkdir_with_parents(`${dir}/gut`, 0o700);
  GLib.file_set_contents(`${dir}/gut/${file}`, serialize(state));
};

const TWO_TABS = {
  version: 2,
  activeTab: 1,
  tabs: [
    { focusedRow: 0, rows: [{ fraction: 1, focusedColumn: 0, columns: [{ cwd: '/tmp', fraction: 1 }] }] },
    {
      focusedRow: 0,
      rows: [
        {
          fraction: 1,
          focusedColumn: 0,
          columns: [
            { cwd: '/tmp', fraction: 0.5 },
            { cwd: '/tmp', fraction: 0.5 },
          ],
        },
      ],
    },
  ],
};

// A state directory of its own, for tests that must not disturb the shared
// session.json the layout/restore-check tests depend on.
function isolatedStateDir(name) {
  const dir = `${GLib.getenv('GUT_SMOKE_DIR')}/state-${name}`;
  GLib.mkdir_with_parents(`${dir}/gut`, 0o700);
  return dir;
}

runCleaningUp([
  [
    'a shell that exits at once does not respawn in a loop, and Quit keeps the restored tabs',
    async () => {
      const dir = isolatedStateDir('immediate-exit');
      writeSession('session.json', TWO_TABS, dir);
      settings.set_string('shell-command', 'sh -c "exit 1"');
      Gio.Settings.sync();
      try {
        const proc = launch([], { XDG_STATE_HOME: dir });
        await waitFor(() => hasOwner(APP_ID), 'bus name', 15000);
        await sleep(3000);
        callApp(APP_ID, 'Quit');
        assertEqual(await waitExit(proc), 0, 'exit status');
        assertEqual(readSession('session.json', dir).tabs.length, 2, 'both restored tabs saved');
      } finally {
        settings.set_string('shell-command', DETERMINISTIC_SHELL);
        Gio.Settings.sync();
      }
    },
  ],
  [
    'the app shell never sources ~/.bashrc, so a foreground program there cannot stall it',
    async () => {
      const rc = `${home}/.bashrc`;
      const sourced = `${home}/.bashrc-sourced`;
      // A column whose shell runs `sleep 30` would have a foreground job, so
      // the layout scenario's column close would wait on a confirmation
      // nobody answers.
      GLib.file_set_contents(rc, `touch '${sourced}'\nsleep 30\n`);
      try {
        const status = await waitExit(
          launch([], { GUT_SMOKE: 'layout', XDG_STATE_HOME: isolatedStateDir('bashrc') }),
          15000
        );
        assertEqual(status, 0, 'exit status');
        assert(!GLib.file_test(sourced, GLib.FileTest.EXISTS), 'no app shell sourced ~/.bashrc');
      } finally {
        GLib.unlink(rc);
        GLib.unlink(sourced);
      }
    },
  ],
  [
    'missing VTE exits with code 3 and an install hint',
    async () => {
      const proc = launch([], { GUT_VTE_VERSION: '99.0' }, Gio.SubprocessFlags.STDERR_PIPE);
      const [, , stderr] = await new Promise(resolve =>
        proc.communicate_utf8_async(null, null, (p, res) => resolve(p.communicate_utf8_finish(res)))
      );
      assertEqual(proc.get_exit_status(), 3, 'exit code');
      assert(stderr.includes('sudo apt install gir1.2-vte-3.91'), `hint in ${stderr}`);
    },
  ],
  [
    'layout scenario builds tabs, rows, and columns and saves the session',
    async () => {
      const status = await waitExit(launch([], { GUT_SMOKE: 'layout' }));
      assertEqual(status, 0, 'exit status');
      const state = readSession('session.json');
      assertEqual(state.tabs.length, 2, 'tabs');
      assertEqual(state.activeTab, 1, 'active tab');
      assertEqual(state.tabs[1].rows.length, 2, 'rows');
      assertEqual(
        state.tabs[1].rows.map(r => r.fraction),
        [0.5, 0.5],
        'equal heights'
      );
      assertEqual(state.tabs[1].rows[0].columns.length, 2, 'first row columns after close and move');
      assertEqual(
        state.tabs[1].rows[0].columns.map(c => c.fraction),
        [0.5, 0.5],
        'equal widths'
      );
      assertEqual(state.tabs[1].rows[1].columns.length, 1, 'second row columns');
    },
  ],
  [
    'a relaunch restores the saved session',
    async () => {
      const status = await waitExit(launch([], { GUT_SMOKE: 'restore-check' }));
      assertEqual(status, 0, 'restored layout matched');
    },
  ],
  [
    'a version 1 session loads, is saved as version 2 with rows, and leaves no backup',
    async () => {
      const dir = isolatedStateDir('v1-migration');
      GLib.file_set_contents(
        `${dir}/gut/session.json`,
        JSON.stringify({
          version: 1,
          activeTab: 1,
          tabs: [
            { focusedColumn: 0, columns: [{ cwd: '/tmp', fraction: 1 }] },
            {
              focusedColumn: 1,
              columns: [
                { cwd: '/tmp', fraction: 0.5 },
                { cwd: '/tmp', fraction: 0.5 },
              ],
            },
          ],
        })
      );
      const proc = launch([], { XDG_STATE_HOME: dir });
      await waitFor(() => hasOwner(APP_ID), 'bus name', 15000);
      await sleep(1000);
      callApp(APP_ID, 'Quit');
      assertEqual(await waitExit(proc), 0, 'exit status');
      const raw = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(`${dir}/gut/session.json`)[1]));
      assertEqual(raw.version, 2, 'saved version');
      assertEqual(raw.tabs.length, 2, 'tabs');
      assertEqual(raw.tabs[1].rows.length, 1, 'one row');
      assertEqual(raw.tabs[1].rows[0].fraction, 1, 'row fraction');
      assertEqual(raw.tabs[1].rows[0].focusedColumn, 1, 'focused column');
      assertEqual(raw.tabs[1].rows[0].columns.length, 2, 'columns');
      assert(!GLib.file_test(`${dir}/gut/session.json.bak`, GLib.FileTest.EXISTS), 'no backup');
    },
  ],
  [
    'D-Bus Show/Hide/Quit control the app',
    async () => {
      const proc = launch();
      await waitFor(() => hasOwner(APP_ID), 'bus name', 15000);
      callApp(APP_ID, 'Hide');
      callApp(APP_ID, 'Show');
      callApp(APP_ID, 'Quit');
      assertEqual(await waitExit(proc), 0, 'exit status');
    },
  ],
  [
    'closing the last tab emits HideRequested',
    async () => {
      let hideRequested = false;
      const id = Gio.DBus.session.signal_subscribe(
        null,
        IFACE,
        'HideRequested',
        PATH,
        null,
        Gio.DBusSignalFlags.NONE,
        () => {
          hideRequested = true;
        }
      );
      const proc = launch([], { GUT_SMOKE: 'hide' });
      await waitFor(() => hideRequested, 'HideRequested', 20000);
      Gio.DBus.session.signal_unsubscribe(id);
      assertEqual(await waitExit(proc), 0, 'exit status');
    },
  ],
  [
    'the Hide button emits HideRequested and keeps the tabs',
    async () => {
      let hideRequested = false;
      const id = Gio.DBus.session.signal_subscribe(
        null,
        IFACE,
        'HideRequested',
        PATH,
        null,
        Gio.DBusSignalFlags.NONE,
        () => {
          hideRequested = true;
        }
      );
      const proc = launch([], { GUT_SMOKE: 'hide-button', XDG_STATE_HOME: isolatedStateDir('hide-button') });
      await waitFor(() => hideRequested, 'HideRequested', 20000);
      Gio.DBus.session.signal_unsubscribe(id);
      assertEqual(await waitExit(proc), 0, 'exit status');
    },
  ],
  [
    'standalone mode uses the Devel id and its own session file',
    async () => {
      const proc = launch(['--standalone']);
      await waitFor(() => hasOwner(DEVEL_ID), 'devel bus name', 15000);
      assert(!hasOwner(APP_ID), 'normal id not taken');
      callApp(DEVEL_ID, 'Quit');
      assertEqual(await waitExit(proc), 0, 'exit status');
      assertEqual(readSession('session-devel.json').tabs.length, 1, 'devel session saved');
    },
  ],
  [
    'standalone: closing the last tab quits without corrupting the session',
    async () => {
      // Reproduces the standalone last-tab-closed -> Quit() race: TabManager
      // emits 'last-tab-closed' (which quits, in standalone) before its
      // scheduled fresh default tab exists, so a naive save would persist
      // tabs: []. readSession() below parses the file with the same
      // parse() the app itself loads with, so it throws here (failing this
      // test) if that ever regresses, rather than only warning on relaunch.
      const status = await waitExit(launch(['--standalone'], { GUT_SMOKE: 'hide' }));
      assertEqual(status, 0, 'exit status');
      const state = readSession('session-devel.json');
      assertEqual(state.tabs.length, 1, 'session keeps exactly one tab');
      assertEqual(state.tabs[0].rows[0].columns.length, 1, 'that tab has one column');
      assertEqual(state.tabs[0].rows[0].columns[0].cwd, home, 'default tab cwd is home');
    },
  ],
  [
    'standalone: a relaunch after that restores normally',
    async () => {
      const proc = launch(['--standalone']);
      await waitFor(() => hasOwner(DEVEL_ID), 'devel bus name', 15000);
      callApp(DEVEL_ID, 'Quit');
      assertEqual(await waitExit(proc), 0, 'exit status');
      assertEqual(readSession('session-devel.json').tabs.length, 1, 'session still has one tab');
    },
  ],
]);
