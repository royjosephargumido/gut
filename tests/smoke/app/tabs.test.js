import Adw from 'gi://Adw?version=1';
import Gtk from 'gi://Gtk?version=4.0';
import Vte from 'gi://Vte?version=3.91';
import { Column } from '../../../src/app/column.js';
import { TabManager } from '../../../src/app/tabs.js';
import { assert, assertEqual, run, sleep, waitFor } from './lib/harness.js';

Adw.init();
const BASH = ['/bin/bash', '--norc', '--noprofile'];
const ctx = { answers: [], asked: [] };
const createColumn = cwd => new Column({ cwd, shellArgv: BASH });
const oneRow = (focusedColumn, columns) => ({ focusedRow: 0, rows: [{ fraction: 1, focusedColumn, columns }] });

// Answers are booleans, or a promise (see deferred()) to answer by hand later.
function confirm(heading) {
  ctx.asked.push(heading);
  return Promise.resolve(ctx.answers.shift() ?? true);
}

function deferred() {
  let resolve;
  const promise = new Promise(r => {
    resolve = r;
  });
  return { promise, resolve };
}

function makeTabs(state, create = createColumn, ask = confirm) {
  const tabs = new TabManager({ createColumn: create, confirm: ask, home: '/tmp' });
  const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
  box.append(new Adw.TabBar({ view: tabs.view }));
  box.append(tabs.view);
  const win = new Gtk.Window({ default_width: 1000, default_height: 500, child: box });
  win.present();
  tabs.restore(state);
  return { tabs, win };
}

function teardown({ tabs, win }) {
  for (const stack of tabs.stacks) stack.destroyAll();
  win.destroy();
}

const titles = () => Array.from({ length: ctx.tabs.view.n_pages }, (_, i) => ctx.tabs.view.get_nth_page(i).title);

run([
  [
    'restore builds tabs, columns, focus and selection',
    async () => {
      ctx.tabs = new TabManager({ createColumn: cwd => new Column({ cwd, shellArgv: BASH }), confirm, home: '/tmp' });
      const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
      box.append(new Adw.TabBar({ view: ctx.tabs.view }));
      box.append(ctx.tabs.view);
      ctx.win = new Gtk.Window({ default_width: 1000, default_height: 500, child: box });
      ctx.win.present();
      ctx.tabs.restore({
        version: 2,
        activeTab: 1,
        tabs: [
          oneRow(0, [{ cwd: '/tmp', fraction: 1 }]),
          oneRow(1, [
            { cwd: '/tmp', fraction: 0.5 },
            { cwd: '/usr', fraction: 0.5 },
          ]),
        ],
      });
      assertEqual(ctx.tabs.view.n_pages, 2, 'pages');
      assertEqual(ctx.tabs.selectedIndex, 1, 'selected');
      assertEqual(ctx.tabs.focusedStack.focusedRow.focusedIndex, 1, 'focused column');
      await waitFor(() => ctx.tabs.allColumns().every(c => c.pid), 'spawned');
      await waitFor(() => titles()[1] === 'usr · 2', `tab title (${titles()})`);
    },
  ],
  [
    'toSessionState mirrors the tabs',
    async () => {
      await waitFor(() => ctx.tabs.allColumns()[2].getCwd() === '/usr', 'cwd');
      assertEqual(
        ctx.tabs.toSessionState(),
        {
          version: 2,
          activeTab: 1,
          tabs: [
            oneRow(0, [{ cwd: '/tmp', fraction: 1 }]),
            oneRow(1, [
              { cwd: '/tmp', fraction: 0.5 },
              { cwd: '/usr', fraction: 0.5 },
            ]),
          ],
        },
        'state'
      );
    },
  ],
  [
    'newTab inherits the focused cwd and is selected',
    async () => {
      const stack = ctx.tabs.newTab();
      assertEqual(ctx.tabs.view.n_pages, 3, 'pages');
      assertEqual(ctx.tabs.selectedIndex, 2, 'selected');
      assertEqual(stack.rows.length, 1, 'one row');
      await waitFor(() => stack.focusedColumn.pid && stack.focusedColumn.getCwd() === '/usr', 'cwd');
    },
  ],
  [
    'next/prev wrap and goto selects by position',
    () => {
      ctx.tabs.nextTab();
      assertEqual(ctx.tabs.selectedIndex, 0, 'wrap forward');
      ctx.tabs.prevTab();
      assertEqual(ctx.tabs.selectedIndex, 2, 'wrap back');
      ctx.tabs.gotoTab(2);
      assertEqual(ctx.tabs.selectedIndex, 1, 'goto 2');
      ctx.tabs.gotoTab(9);
      assertEqual(ctx.tabs.selectedIndex, 1, 'goto missing is a no-op');
    },
  ],
  [
    'changed is emitted for layout changes',
    () => {
      let changed = 0;
      const id = ctx.tabs.connect('changed', () => changed++);
      ctx.tabs.focusedStack.equalize();
      ctx.tabs.disconnect(id);
      assert(changed > 0, 'changed');
    },
  ],
  [
    'closeFocusedColumn confirms only when a job runs',
    async () => {
      const stack = ctx.tabs.focusedStack;
      const column = stack.focusedColumn;
      column.feedInput('sleep 5\n');
      await waitFor(() => column.hasForegroundJob(), 'busy');
      ctx.answers.push(false);
      await ctx.tabs.closeFocusedColumn();
      assertEqual(ctx.asked.at(-1), 'Close column?', 'asked');
      assertEqual(stack.columns.length, 2, 'kept after cancel');
      ctx.answers.push(true);
      await ctx.tabs.closeFocusedColumn();
      assertEqual(stack.columns.length, 1, 'closed after confirm');
      const askedBefore = ctx.asked.length;
      stack.insertColumn();
      await waitFor(() => stack.focusedColumn.pid, 'spawned');
      await ctx.tabs.closeFocusedColumn();
      assertEqual(ctx.asked.length, askedBefore, 'idle column closes without asking');
    },
  ],
  [
    'closeTab confirms when a job runs',
    async () => {
      const stack = ctx.tabs.focusedStack;
      stack.focusedColumn.feedInput('sleep 5\n');
      await waitFor(() => stack.anyForegroundJob(), 'busy');
      ctx.answers.push(false);
      ctx.tabs.closeTab();
      await waitFor(() => ctx.asked.at(-1) === 'Close tab?', 'asked');
      await sleep(100);
      assertEqual(ctx.tabs.view.n_pages, 3, 'kept after cancel');
      ctx.answers.push(true);
      ctx.tabs.closeTab();
      await waitFor(() => ctx.tabs.view.n_pages === 2, 'closed after confirm');
    },
  ],
  [
    'a rejected close-tab confirmation cancels the close, without hanging or double-closing',
    async () => {
      // console.warn is non-writable under gjs -m (module) mode, so this
      // can't spy on the 'gut: close-tab confirmation failed' log line;
      // that line is instead verified by grepping captured smoke output
      // (see the fix report). What's asserted here is the behavior: a
      // rejected confirmation is treated as cancel, not as a hang or a
      // silent no-op, and the tab still closes normally afterwards.
      const originalConfirm = ctx.tabs._confirm;
      const stack = ctx.tabs.newTab('/tmp');
      const busyPages = ctx.tabs.view.n_pages;
      await waitFor(() => stack.focusedColumn.pid, 'spawned');
      stack.focusedColumn.feedInput('sleep 5\n');
      await waitFor(() => stack.anyForegroundJob(), 'busy');

      ctx.tabs._confirm = () => Promise.reject(new Error('dialog broke'));
      ctx.tabs.closeTab(stack);
      await sleep(150);
      assertEqual(ctx.tabs.view.n_pages, busyPages, 'tab stays open after a rejected confirmation');

      ctx.tabs._confirm = originalConfirm;
      stack.focusedColumn.terminate();
      ctx.tabs.closeTab(stack);
      await waitFor(() => ctx.tabs.view.n_pages === busyPages - 1, 'closes normally once confirm works again');
    },
  ],
  [
    'a confirm() that throws synchronously is also treated as cancel, not an escaping exception',
    async () => {
      const originalConfirm = ctx.tabs._confirm;
      const stack = ctx.tabs.newTab('/tmp');
      const busyPages = ctx.tabs.view.n_pages;
      await waitFor(() => stack.focusedColumn.pid, 'spawned');
      stack.focusedColumn.feedInput('sleep 5\n');
      await waitFor(() => stack.anyForegroundJob(), 'busy');

      ctx.tabs._confirm = () => {
        throw new Error('sync boom');
      };
      ctx.tabs.closeTab(stack);
      // A throw escaping the close-page handler before it returns `true`
      // would make Adwaita treat the page as unhandled and drop it right
      // away; the fix defers the confirm() call to a microtask so this
      // can't happen.
      assertEqual(ctx.tabs.view.n_pages, busyPages, 'tab not closed synchronously by a throwing confirm()');
      await sleep(50);
      assertEqual(ctx.tabs.view.n_pages, busyPages, 'tab still open once the rejection settles');

      ctx.tabs._confirm = originalConfirm;
      stack.focusedColumn.terminate();
      ctx.tabs.closeTab(stack);
      await waitFor(() => ctx.tabs.view.n_pages === busyPages - 1, 'closes normally once confirm works again');
    },
  ],
  [
    'the two-argument .then form does not re-run the rejection handler for an error thrown by the fulfilled branch',
    async () => {
      // Documents the exact semantics tabs.js relies on to fix the
      // close-page handler: .then(onOk, onError) must not treat an
      // exception thrown by onOk as a rejection onError should also see
      // (unlike a chained .then(onOk).catch(onError), which would run
      // onError a second time and double-finish the close).
      let errorCalls = 0;
      const settled = Promise.resolve(true).then(
        () => {
          throw new Error('boom-in-onOk');
        },
        () => {
          errorCalls++;
        }
      );
      let rejected = false;
      try {
        await settled;
      } catch {
        rejected = true;
      }
      assert(rejected, "the onOk exception surfaces as this .then()'s own rejection");
      assertEqual(errorCalls, 0, 'onError is not re-invoked for an exception thrown by onOk');
    },
  ],
  [
    'closing the last tab emits last-tab-closed and opens a fresh home tab',
    async () => {
      let lastClosed = false;
      ctx.tabs.connect('last-tab-closed', () => {
        lastClosed = true;
      });
      for (const stack of ctx.tabs.stacks) ctx.tabs.closeTab(stack);
      await waitFor(() => lastClosed, 'last-tab-closed');
      await waitFor(() => ctx.tabs.view.n_pages === 1, 'fresh tab');
      const column = ctx.tabs.focusedStack.focusedColumn;
      await waitFor(() => column.pid && column.getCwd() === '/tmp', 'home cwd');
    },
  ],
  [
    "switching tabs preserves each tab's focused column",
    async () => {
      const t = makeTabs({
        version: 2,
        activeTab: 0,
        tabs: [
          oneRow(1, [
            { cwd: '/tmp', fraction: 0.5 },
            { cwd: '/tmp', fraction: 0.5 },
          ]),
          oneRow(0, [{ cwd: '/tmp', fraction: 1 }]),
        ],
      });
      try {
        const [a, b] = t.tabs.stacks;
        await waitFor(() => t.win.get_mapped() && t.tabs.allColumns().every(c => c.pid), 'spawned');
        await sleep(100);
        a.rows[0].focusIndex(1);
        assertEqual(a.rows[0].focusedIndex, 1, 'A focused at 1 before switching');
        for (const position of [2, 1, 2, 1]) {
          t.tabs.gotoTab(position);
          await sleep(100);
        }
        assertEqual(t.tabs.selectedIndex, 0, 'back on A');
        assertEqual(a.rows[0].focusedIndex, 1, 'A keeps its focused column');
        assertEqual(b.rows[0].focusedIndex, 0, 'B keeps its focused column');
      } finally {
        teardown(t);
      }
    },
  ],
  [
    'a tab restores several rows and its focused row',
    async () => {
      const state = {
        version: 2,
        activeTab: 0,
        tabs: [
          {
            focusedRow: 1,
            rows: [
              { fraction: 0.5, focusedColumn: 0, columns: [{ cwd: '/tmp', fraction: 1 }] },
              { fraction: 0.5, focusedColumn: 0, columns: [{ cwd: '/tmp', fraction: 1 }] },
            ],
          },
        ],
      };
      const t = makeTabs(state);
      try {
        const [stack] = t.tabs.stacks;
        assertEqual(stack.rows.length, 2, 'rows');
        assertEqual(stack.focusedRowIndex, 1, 'focused row');
        await waitFor(() => t.tabs.allColumns().every(c => c.pid), 'spawned');
        assertEqual(t.tabs.toSessionState(), state, 'state');
      } finally {
        teardown(t);
      }
    },
  ],
  [
    'a terminal name restores into the tab title and saves back into the session',
    async () => {
      const state = {
        version: 2,
        activeTab: 0,
        tabs: [
          oneRow(0, [
            { cwd: '/tmp', fraction: 0.5, name: 'server' },
            { cwd: '/tmp', fraction: 0.5 },
          ]),
        ],
      };
      let renamedDuringRestore = 0;
      const t = makeTabs(state, cwd => {
        const column = createColumn(cwd);
        // Counts a rename only once the column has an owner that could hear it.
        column.connect('renamed', () => {
          if (column.get_parent() !== null) renamedDuringRestore++;
        });
        return column;
      });
      try {
        const [stack] = t.tabs.stacks;
        const page = t.tabs.view.get_page(stack);
        const [named, unnamed] = stack.columns;
        assertEqual(renamedDuringRestore, 0, 'no rename reaches an owner during restore');
        assertEqual(named.customTitle, 'server', 'the name is restored');
        assertEqual(unnamed.customTitle, null, 'the unnamed terminal has no name');
        await waitFor(() => page.title === 'server · 2', `tab title (${page.title})`);
        await waitFor(() => t.tabs.allColumns().every(c => c.pid), 'spawned');
        assertEqual(t.tabs.toSessionState(), state, 'the name round-trips');
        assert(!('name' in t.tabs.toSessionState().tabs[0].rows[0].columns[1]), 'no name key on the unnamed terminal');
        let changed = 0;
        const id = t.tabs.connect('changed', () => changed++);
        named.setCustomTitle('api');
        t.tabs.disconnect(id);
        assert(changed > 0, 'a rename emits changed on the manager');
        await waitFor(() => page.title === 'api · 2', `renamed tab title (${page.title})`);
        assertEqual(t.tabs.toSessionState().tabs[0].rows[0].columns[0].name, 'api', 'the new name is saved');
        named.setCustomTitle(null);
        await waitFor(() => page.title === 'tmp · 2', `cleared tab title (${page.title})`);
        assert(!('name' in t.tabs.toSessionState().tabs[0].rows[0].columns[0]), 'a cleared name leaves no name key');
      } finally {
        teardown(t);
      }
    },
  ],
  [
    'every tab shares one drag state',
    async () => {
      const t = makeTabs({ version: 2, activeTab: 0, tabs: [oneRow(0, [{ cwd: '/tmp', fraction: 1 }])] });
      try {
        t.tabs.newTab();
        assertEqual(t.tabs.stacks.length, 2, 'two tabs');
        assert(
          t.tabs.stacks.every(stack => stack.dragState === t.tabs.dragState),
          "every tab uses the manager's drag state"
        );
        assertEqual(t.tabs.dragState.source, null, 'no drag in progress');
        await waitFor(() => t.tabs.allColumns().every(c => c.pid), 'spawned');
      } finally {
        teardown(t);
      }
    },
  ],
  [
    'closing a tab tears down its container',
    async () => {
      const t = makeTabs({
        version: 2,
        activeTab: 1,
        tabs: [
          oneRow(0, [{ cwd: '/tmp', fraction: 1 }]),
          oneRow(0, [
            { cwd: '/tmp', fraction: 0.5 },
            { cwd: '/tmp', fraction: 0.5 },
          ]),
        ],
      });
      try {
        const stack = t.tabs.stacks[1];
        await waitFor(() => t.tabs.allColumns().every(c => c.pid), 'spawned');
        const kept = stack.columns;
        t.tabs.closeTab(stack);
        await waitFor(() => t.tabs.view.n_pages === 1, 'page closed');
        assert(stack.get_first_child() === null, 'stack children unparented');
        let changed = 0;
        const id = t.tabs.connect('changed', () => changed++);
        await sleep(1000);
        t.tabs.disconnect(id);
        assert(
          kept.every(c => c.pid === null),
          'old shells exited'
        );
        assertEqual(changed, 0, 'detached stack emits no changed into the manager');
      } finally {
        teardown(t);
      }
    },
  ],
  [
    'a tab emptied during a pending close still closes after cancel',
    async () => {
      const t = makeTabs({
        version: 2,
        activeTab: 1,
        tabs: [oneRow(0, [{ cwd: '/tmp', fraction: 1 }]), oneRow(0, [{ cwd: '/tmp', fraction: 1 }])],
      });
      try {
        const stack = t.tabs.stacks[1];
        const column = stack.focusedColumn;
        await waitFor(() => t.tabs.allColumns().every(c => c.pid), 'spawned');
        column.feedInput('sleep 30\n');
        await waitFor(() => stack.anyForegroundJob(), 'busy');
        const answer = deferred();
        ctx.answers.push(answer.promise);
        const askedBefore = ctx.asked.length;
        t.tabs.closeTab(stack);
        await waitFor(() => ctx.asked.length > askedBefore, 'confirm called');
        assertEqual(ctx.asked.at(-1), 'Close tab?', 'asked to close the tab');
        column.terminate();
        await waitFor(() => stack.columns.length === 0, 'stack emptied');
        answer.resolve(false);
        await waitFor(() => t.tabs.view.n_pages === 1, 'emptied tab closed despite cancel');
        assert(!t.tabs.stacks.includes(stack), 'page is gone');
        assertEqual(t.tabs.stacks[0].columns.length, 1, 'other tab untouched');
      } finally {
        teardown(t);
      }
    },
  ],
  [
    'a rejected close-terminal confirmation keeps the terminal open without an unhandled rejection',
    async () => {
      let asked = 0;
      const rejecting = () => {
        asked++;
        return Promise.reject(new Error('dialog broke'));
      };
      const t = makeTabs(
        {
          version: 2,
          activeTab: 0,
          tabs: [
            oneRow(0, [
              { cwd: '/tmp', fraction: 0.5 },
              { cwd: '/tmp', fraction: 0.5 },
            ]),
          ],
        },
        createColumn,
        rejecting
      );
      try {
        const [stack] = t.tabs.stacks;
        await waitFor(() => t.tabs.allColumns().every(c => c.pid), 'spawned');
        const [column] = stack.columns;
        column.feedInput('sleep 30\n');
        await waitFor(() => column.hasForegroundJob(), 'busy');
        column.closeButton.emit('clicked');
        await waitFor(() => asked === 1, 'confirmation asked');
        // gjs reports an unhandled rejection after the job queue drains,
        // and the smoke stderr gate fails this file on that report.
        await sleep(200);
        assert(stack.columns.includes(column), 'the terminal stays open');
        assertEqual(stack.columns.length, 2, 'no terminal closed');
      } finally {
        teardown(t);
      }
    },
  ],
  [
    'a tab whose last column exits closes',
    async () => {
      ctx.tabs.newTab('/tmp');
      assertEqual(ctx.tabs.view.n_pages, 2, 'two tabs');
      const column = ctx.tabs.focusedStack.focusedColumn;
      await waitFor(() => column.pid, 'spawned');
      column.feedInput('exit\n');
      await waitFor(() => ctx.tabs.view.n_pages === 1, 'tab closed');
      for (const stack of ctx.tabs.stacks) stack.destroyAll();
      ctx.win.destroy();
    },
  ],
  [
    'a shell that exits before any input keeps its column open instead of respawning',
    async () => {
      let created = 0;
      const t = makeTabs(
        {
          version: 2,
          activeTab: 0,
          tabs: [oneRow(0, [{ cwd: '/tmp', fraction: 1 }])],
        },
        cwd => {
          created++;
          return new Column({ cwd, shellArgv: ['/bin/sh', '-c', 'exit 1'] });
        }
      );
      try {
        await sleep(3000);
        assert(created <= 2, `created ${created} columns`);
        assertEqual(t.tabs.view.n_pages, 1, 'one tab');
        const column = t.tabs.focusedStack?.focusedColumn;
        assert(column, 'column still present');
        await waitFor(
          () => column.terminal.get_text_format(Vte.Format.TEXT).includes('exited with status 1'),
          'exit status shown in the column'
        );
      } finally {
        teardown(t);
      }
    },
  ],
  [
    'fresh tabs after the last tab closes are rate-limited',
    async () => {
      const t = makeTabs({
        version: 2,
        activeTab: 0,
        tabs: [oneRow(0, [{ cwd: '/tmp', fraction: 1 }])],
      });
      try {
        await waitFor(() => t.tabs.allColumns().every(c => c.pid), 'spawned');
        t.tabs.closeTab();
        await waitFor(() => t.tabs.view.n_pages === 1, 'first fresh tab right away', 1000);
        t.tabs.closeTab();
        await sleep(500);
        assertEqual(t.tabs.view.n_pages, 0, 'second fresh tab not yet created');
        await waitFor(() => t.tabs.view.n_pages === 1, 'second fresh tab after the interval', 5000);
      } finally {
        teardown(t);
      }
    },
  ],
]);
