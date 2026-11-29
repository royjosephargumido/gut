import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk?version=4.0';
import { Column } from '../../../src/app/column.js';
import { ColumnContainer } from '../../../src/app/columnContainer.js';
import { allocate, HANDLE_PX } from '../../../src/common/columnLayout.js';
import { assert, assertEqual, run, sleep, waitFor } from './lib/harness.js';

Gtk.init();
const BASH = ['/bin/bash', '--norc', '--noprofile'];
const createColumn = cwd => new Column({ cwd, shellArgv: BASH });
const close = (a, b) => Math.abs(a - b) < 1e-6;
const ctx = {};

function xOf(widget, container) {
  const [ok, point] = widget.compute_point(container, new Graphene.Point({ x: 0, y: 0 }));
  assert(ok, 'compute_point');
  return Math.round(point.x);
}

// Two containers stacked in one window, as rows are.
function twoContainers() {
  const a = new ColumnContainer({ createColumn });
  const b = new ColumnContainer({ createColumn });
  const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
  box.append(a);
  box.append(b);
  const win = new Gtk.Window({ default_width: 1000, default_height: 300, child: box });
  win.present();
  a.restore(
    [
      { cwd: '/tmp', fraction: 1 },
      { cwd: '/tmp', fraction: 3 },
    ],
    0
  );
  b.restore(
    [
      { cwd: '/tmp', fraction: 1 },
      { cwd: '/tmp', fraction: 1 },
    ],
    0
  );
  return { a, b, win };
}

run([
  [
    'restore creates columns with normalized fractions and focus',
    async () => {
      ctx.container = new ColumnContainer({ createColumn });
      ctx.win = new Gtk.Window({ default_width: 1000, default_height: 400, child: ctx.container });
      ctx.win.present();
      ctx.container.restore(
        [
          { cwd: '/tmp', fraction: 1 },
          { cwd: '/usr', fraction: 3 },
        ],
        1
      );
      await waitFor(() => ctx.container.get_width() > 0, 'allocated');
      assertEqual(ctx.container.columns.length, 2, 'count');
      assertEqual(ctx.container.fractions, [0.25, 0.75], 'fractions');
      assertEqual(ctx.container.focusedIndex, 1, 'focus');
      await waitFor(() => ctx.container.columns.every(c => c.pid), 'spawned');
      await waitFor(() => ctx.container.columns[1].getCwd() === '/usr', 'cwd');
      assertEqual(
        ctx.container.toSessionRow(),
        {
          focusedColumn: 1,
          columns: [
            { cwd: '/tmp', fraction: 0.25 },
            { cwd: '/usr', fraction: 0.75 },
          ],
        },
        'session row'
      );
    },
  ],
  [
    'allocation follows fractions with handles between columns',
    async () => {
      const slots = allocate(ctx.container.fractions, ctx.container.get_width(), HANDLE_PX);
      await waitFor(() => ctx.container.columns[1].get_width() === slots[1].width, 'second width');
      assertEqual(ctx.container.columns[0].get_width(), slots[0].width, 'first width');
      assertEqual(xOf(ctx.container.columns[1], ctx.container), slots[1].x, 'second x');
    },
  ],
  [
    'insertColumn adds right of focus in the focused cwd with equal widths',
    async () => {
      ctx.container.focusIndex(0);
      let changed = 0;
      const id = ctx.container.connect('changed', () => changed++);
      const column = ctx.container.insertColumn();
      ctx.container.disconnect(id);
      assert(column !== null, 'inserted');
      assertEqual(ctx.container.columns.indexOf(column), 1, 'index');
      assertEqual(ctx.container.focusedIndex, 1, 'focus moved');
      assert(
        ctx.container.fractions.every(f => close(f, 1 / 3)),
        'equal widths'
      );
      assert(changed > 0, 'changed emitted');
      await waitFor(() => column.pid && column.getCwd() === '/tmp', 'cwd inherited');
    },
  ],
  [
    'focusLeft/focusRight do not wrap and update focus style',
    () => {
      ctx.container.focusIndex(0);
      ctx.container.focusLeft();
      assertEqual(ctx.container.focusedIndex, 0, 'left edge');
      ctx.container.focusIndex(2);
      ctx.container.focusRight();
      assertEqual(ctx.container.focusedIndex, 2, 'right edge');
      ctx.container.focusLeft();
      assertEqual(ctx.container.focusedIndex, 1, 'moved left');
      assert(ctx.container.columns[1].has_css_class('gut-column-focused'), 'focused style');
      assert(!ctx.container.columns[0].has_css_class('gut-column-focused'), 'others unstyled');
    },
  ],
  [
    'moveFocused swaps columns and fractions; focus follows',
    () => {
      ctx.container.resizeDivider(0, 50);
      const before = ctx.container.columns;
      const fractions = ctx.container.fractions;
      ctx.container.focusIndex(1);
      ctx.container.moveFocused(-1);
      assertEqual(ctx.container.focusedIndex, 0, 'focus follows');
      assert(ctx.container.columns[0] === before[1] && ctx.container.columns[1] === before[0], 'swapped');
      assertEqual(ctx.container.fractions, [fractions[1], fractions[0], fractions[2]], 'fractions swapped');
      ctx.container.moveFocused(-1);
      assertEqual(ctx.container.focusedIndex, 0, 'no-op at edge');
    },
  ],
  [
    'resizeDivider moves by pixels and clamps at the minimum width',
    () => {
      ctx.container.equalize();
      const usable = ctx.container.get_width() - 2 * HANDLE_PX;
      ctx.container.resizeDivider(0, 60);
      assert(close(ctx.container.fractions[0], 1 / 3 + 60 / usable), 'moved');
      ctx.container.resizeDivider(0, 100000);
      const minShare = ctx.container.columns[1].minWidthPx() / usable;
      assert(close(ctx.container.fractions[1], minShare), `clamped ${ctx.container.fractions[1]} vs ${minShare}`);
      assert(close(ctx.container.fractions[2], 1 / 3), 'third untouched');
      ctx.container.equalize();
      assert(
        ctx.container.fractions.every(f => close(f, 1 / 3)),
        'equalized'
      );
    },
  ],
  [
    'anyForegroundJob reflects running programs',
    async () => {
      ctx.container.columns[2].feedInput('sleep 2\n');
      await waitFor(() => ctx.container.anyForegroundJob(), 'busy');
      await waitFor(() => !ctx.container.anyForegroundJob(), 'idle', 6000);
    },
  ],
  [
    'removeColumn equalizes and clamps focus',
    () => {
      ctx.container.focusIndex(2);
      ctx.container.removeColumn(ctx.container.columns[2]);
      assertEqual(ctx.container.columns.length, 2, 'count');
      assertEqual(ctx.container.focusedIndex, 1, 'focus clamped');
      assertEqual(ctx.container.fractions, [0.5, 0.5], 'equal');
    },
  ],
  [
    'a column whose shell exits is removed; removing the last emits empty',
    async () => {
      let empty = false;
      ctx.container.connect('empty', () => {
        empty = true;
      });
      ctx.container.columns[0].feedInput('exit\n');
      await waitFor(() => ctx.container.columns.length === 1, 'exited column removed');
      ctx.container.removeColumn(ctx.container.columns[0]);
      assert(empty, 'empty emitted');
      ctx.win.destroy();
    },
  ],
  [
    'destroyAll unparents every child and terminates shells',
    async () => {
      const container = new ColumnContainer({ createColumn });
      const win = new Gtk.Window({ default_width: 1000, default_height: 300, child: container });
      try {
        win.present();
        container.restore(
          [
            { cwd: '/tmp', fraction: 1 },
            { cwd: '/tmp', fraction: 1 },
            { cwd: '/tmp', fraction: 1 },
          ],
          0
        );
        await waitFor(() => container.columns.every(c => c.pid), 'spawned');
        const kept = container.columns;
        let signals = 0;
        for (const name of ['changed', 'title-changed', 'empty']) container.connect(name, () => signals++);
        container.destroyAll();
        assert(container.get_first_child() === null, 'no children left');
        assertEqual(container.columns.length, 0, 'columns');
        assertEqual(container.fractions.length, 0, 'fractions');
        await waitFor(() => kept.every(c => c.pid === null), 'shells exited', 5000);
        assertEqual(signals, 0, 'no signals from teardown or later shell exits');
        container.destroyAll();
      } finally {
        win.destroy();
      }
    },
  ],
  [
    'removing a non-focused column keeps focus on the same column',
    async () => {
      const container = new ColumnContainer({ createColumn });
      const win = new Gtk.Window({ default_width: 1000, default_height: 300, child: container });
      try {
        win.present();
        container.restore(
          [
            { cwd: '/tmp', fraction: 1 },
            { cwd: '/tmp', fraction: 1 },
            { cwd: '/tmp', fraction: 1 },
          ],
          0
        );
        await waitFor(() => container.columns.every(c => c.pid), 'spawned');
        container.focusIndex(2);
        const focused = container.focusedColumn;
        // Blur the window so any terminal focus grab would be visible.
        win.set_focus(null);
        container.removeColumn(container.columns[0]);
        assert(container.focusedColumn === focused, 'same focused column after removeColumn');
        assertEqual(container.focusedIndex, 1, 'focused index shifted left');
        assert(win.get_focus() === null, 'terminal focus not grabbed');
        container.columns[0].feedInput('exit\n');
        await waitFor(() => container.columns.length === 1, 'exited column removed');
        assert(container.focusedColumn === focused, 'same focused column after a background exit');
        assertEqual(container.focusedIndex, 0, 'focused index shifted left again');
      } finally {
        container.destroyAll();
        win.destroy();
      }
    },
  ],
  [
    'insertColumn refuses when there is no room',
    async () => {
      const container = new ColumnContainer({ createColumn });
      const win = new Gtk.Window({ default_width: 300, default_height: 300, child: container });
      win.present();
      container.restore([{ cwd: '/tmp', fraction: 1 }], 0);
      await waitFor(
        () => container.get_width() > 0 && container.focusedColumn.terminal.get_char_width() > 0,
        'allocated'
      );
      assertEqual(container.insertColumn(), null, 'refused');
      assertEqual(container.columns.length, 1, 'unchanged');
      container.destroyAll();
      win.destroy();
    },
  ],
  [
    'a structural change mid-drag cancels the drag instead of corrupting layout',
    async () => {
      const container = new ColumnContainer({ createColumn });
      const win = new Gtk.Window({ default_width: 900, default_height: 300, child: container });
      win.present();
      container.restore(
        [
          { cwd: '/tmp', fraction: 1 },
          { cwd: '/tmp', fraction: 1 },
          { cwd: '/tmp', fraction: 1 },
        ],
        0
      );
      await waitFor(() => container.get_width() > 0, 'allocated');

      // Simulate a drag holding divider 0, as a real pointer-down on the
      // first handle would (drag-begin snapshots _dragStart).
      container._dragDivider = 0;
      container._dragStart = [...container.fractions];

      // A structural change arrives mid-drag: the shell in the last
      // column exits (or Alt+W closes it).
      container.removeColumn(container.columns[2]);
      assertEqual(container.columns.length, 2, 'column removed');
      assertEqual(container._dragDivider, -1, 'drag cancelled by removeColumn');
      assert(container._dragStart === null, 'dragStart cleared by removeColumn');

      // A drag-update that was already queued when the removal happened
      // must not resurrect the stale 3-length fractions array, corrupt
      // layout, or throw during allocation.
      container._dragGesture.emit('drag-update', 25, 0);
      assertEqual(container.fractions.length, container.columns.length, 'fractions still match columns');
      assert(
        close(
          container.fractions.reduce((a, b) => a + b, 0),
          1
        ),
        'fractions still sum to one'
      );
      container.queue_allocate();
      await waitFor(() => container.columns.every(c => c.get_width() > 0), 'reallocated without throwing');

      // moveFocused (e.g. Alt+Shift+Left/Right) is a structural change
      // too, and must likewise cancel a drag rather than reapply the
      // pre-swap widths on the next drag-update.
      container._dragDivider = 0;
      container._dragStart = [...container.fractions];
      container.focusIndex(1);
      container.moveFocused(-1);
      assertEqual(container._dragDivider, -1, 'drag cancelled by moveFocused');
      assert(container._dragStart === null, 'dragStart cleared by moveFocused');

      container.destroyAll();
      win.destroy();
    },
  ],
  [
    'toSessionRow mirrors the row',
    async () => {
      const container = new ColumnContainer({ createColumn });
      const win = new Gtk.Window({ default_width: 1000, default_height: 300, child: container });
      try {
        win.present();
        container.restore(
          [
            { cwd: '/tmp', fraction: 1 },
            { cwd: '/tmp', fraction: 3 },
          ],
          1
        );
        await waitFor(() => container.columns.every(c => c.pid), 'spawned');
        assertEqual(
          container.toSessionRow(),
          {
            focusedColumn: 1,
            columns: [
              { cwd: '/tmp', fraction: 0.25 },
              { cwd: '/tmp', fraction: 0.75 },
            ],
          },
          'session row'
        );
      } finally {
        container.destroyAll();
        win.destroy();
      }
    },
  ],
  [
    'a renamed column is saved with its name, and an unnamed column keeps the old shape',
    async () => {
      const container = new ColumnContainer({ createColumn });
      const win = new Gtk.Window({ default_width: 1000, default_height: 300, child: container });
      try {
        win.present();
        container.restore(
          [
            { cwd: '/tmp', fraction: 1 },
            { cwd: '/tmp', fraction: 1 },
          ],
          0
        );
        await waitFor(() => container.columns.every(c => c.pid), 'spawned');
        let changed = 0;
        const id = container.connect('changed', () => changed++);
        container.columns[1].setCustomTitle('logs');
        assertEqual(changed, 1, 'a rename emits changed');
        const row = container.toSessionRow();
        assertEqual(
          row,
          {
            focusedColumn: 0,
            columns: [
              { cwd: '/tmp', fraction: 0.5 },
              { cwd: '/tmp', fraction: 0.5, name: 'logs' },
            ],
          },
          'session row with a name'
        );
        assert(!('name' in row.columns[0]), 'an unnamed column has no name key');
        container.columns[1].setCustomTitle(null);
        assertEqual(changed, 2, 'clearing the name emits changed');
        assert(!('name' in container.toSessionRow().columns[1]), 'a cleared name leaves no name key');
        container.disconnect(id);
      } finally {
        container.destroyAll();
        win.destroy();
      }
    },
  ],
  [
    'removing a column while it is being renamed throws nothing and emits only the removal signals',
    async () => {
      const container = new ColumnContainer({ createColumn });
      const win = new Gtk.Window({ default_width: 1000, default_height: 300, child: container });
      try {
        win.present();
        container.restore(
          [
            { cwd: '/tmp', fraction: 1 },
            { cwd: '/tmp', fraction: 1 },
          ],
          0
        );
        await waitFor(() => container.columns.every(c => c.pid), 'spawned');
        const [renamed, other] = container.columns;
        renamed.startRename();
        await waitFor(() => win.get_focus()?.is_ancestor(renamed.titleEntry), 'the entry has keyboard focus');
        renamed.titleEntry.text = 'typed';
        const names = ['changed', 'title-changed', 'empty', 'close-requested', 'spawn-failed', 'terminal-dropped'];
        const counts = Object.fromEntries(names.map(name => [name, 0]));
        for (const name of names) container.connect(name, () => counts[name]++);
        container.removeColumn(renamed);
        await sleep(200);
        assertEqual(
          counts,
          {
            changed: 1,
            'title-changed': 1,
            empty: 0,
            'close-requested': 0,
            'spawn-failed': 0,
            'terminal-dropped': 0,
          },
          'only the focus move after the removal signals'
        );
        assert(container.columns.length === 1 && container.columns[0] === other, 'the other column stays');
        assert(renamed.get_parent() === null, 'the removed column has no parent');
        await waitFor(() => win.get_focus() === other.terminal, 'keyboard focus on the other terminal');
      } finally {
        container.destroyAll();
        win.destroy();
      }
    },
  ],
  [
    'restore gives a named column its custom title without a rename signal',
    async () => {
      const restoreCounting = specs => {
        const container = new ColumnContainer({ createColumn });
        let changed = 0;
        const id = container.connect('changed', () => changed++);
        container.restore(specs, 0);
        container.disconnect(id);
        return { container, changed };
      };
      const named = restoreCounting([
        { cwd: '/tmp', fraction: 1, name: 'server' },
        { cwd: '/tmp', fraction: 1 },
      ]);
      const unnamed = restoreCounting([
        { cwd: '/tmp', fraction: 1 },
        { cwd: '/tmp', fraction: 1 },
      ]);
      const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
      box.append(named.container);
      box.append(unnamed.container);
      const win = new Gtk.Window({ default_width: 1000, default_height: 300, child: box });
      try {
        win.present();
        const [first, second] = named.container.columns;
        assertEqual(first.customTitle, 'server', 'the name is restored');
        assertEqual(first.titleLabel.label, 'server', 'the label shows the name');
        assertEqual(second.customTitle, null, 'an unnamed spec restores no name');
        assertEqual(named.changed, unnamed.changed, 'a restored name adds no changed signal');
        await waitFor(() => named.container.columns.every(c => c.pid), 'spawned');
        assertEqual(
          named.container.toSessionRow(),
          {
            focusedColumn: 0,
            columns: [
              { cwd: '/tmp', fraction: 0.5, name: 'server' },
              { cwd: '/tmp', fraction: 0.5 },
            ],
          },
          'the name round-trips'
        );
        let changed = 0;
        const id = unnamed.container.connect('changed', () => changed++);
        const inserted = unnamed.container.insertColumn();
        unnamed.container.disconnect(id);
        assert(inserted !== null, 'inserted');
        assertEqual(inserted.customTitle, null, 'an inserted column has no name');
        assert(changed > 0, 'insert still emits changed');
      } finally {
        named.container.destroyAll();
        unnamed.container.destroyAll();
        win.destroy();
      }
    },
  ],
  [
    'an inactive container never grabs focus or shows the focused style',
    async () => {
      const container = new ColumnContainer({ createColumn });
      const win = new Gtk.Window({ default_width: 1000, default_height: 300, child: container });
      try {
        win.present();
        container.restore(
          [
            { cwd: '/tmp', fraction: 1 },
            { cwd: '/tmp', fraction: 1 },
            { cwd: '/tmp', fraction: 1 },
          ],
          0
        );
        await waitFor(() => container.columns.every(c => c.pid), 'spawned');
        assertEqual(container.active, true, 'active by default');
        container.setActive(false);
        assertEqual(container.active, false, 'inactive');
        win.set_focus(null);
        container.focusIndex(2);
        assertEqual(container.focusedIndex, 2, 'focused index updated');
        assert(win.get_focus() === null, 'terminal focus not grabbed');
        assert(
          container.columns.every(c => !c.has_css_class('gut-column-focused')),
          'no focused style'
        );
        container.setActive(true);
        assertEqual(container.active, true, 'active again');
        assert(container.columns[2].has_css_class('gut-column-focused'), 'focused style restored');
        assert(!container.columns[0].has_css_class('gut-column-focused'), 'others unstyled');
      } finally {
        container.destroyAll();
        win.destroy();
      }
    },
  ],
  [
    'focus-entered fires on every terminal focus, even for the focused index',
    async () => {
      const container = new ColumnContainer({ createColumn });
      const win = new Gtk.Window({ default_width: 1000, default_height: 300, child: container });
      try {
        win.present();
        container.restore(
          [
            { cwd: '/tmp', fraction: 1 },
            { cwd: '/tmp', fraction: 1 },
          ],
          0
        );
        await waitFor(() => container.columns.every(c => c.pid), 'spawned');
        let entered = 0;
        container.connect('focus-entered', () => entered++);
        win.set_focus(null);
        container.focusedColumn.grabTerminalFocus();
        await waitFor(() => entered === 1, 'first focus-entered');
        win.set_focus(null);
        container.focusedColumn.grabTerminalFocus();
        await waitFor(() => entered === 2, 'second focus-entered');
      } finally {
        container.destroyAll();
        win.destroy();
      }
    },
  ],
  [
    'takeColumn and putColumn move a live column between containers',
    async () => {
      const { a, b, win } = twoContainers();
      try {
        await waitFor(() => [...a.columns, ...b.columns].every(c => c.pid), 'spawned');
        let signals = 0;
        for (const container of [a, b]) {
          for (const name of ['changed', 'title-changed', 'empty']) container.connect(name, () => signals++);
        }
        const col = a.columns[0];
        const pid = col.pid;
        const i = a.takeColumn(col);
        assertEqual(i, 0, 'taken index');
        assert(col.get_parent() === null, 'detached');
        assertEqual(a.fractions, [0.25, 0.75], 'source fractions unchanged');
        b.putColumn(col, 1);
        assert(b.columns[1] === col, 'inserted at index 1');
        assert(col.get_parent() === b, 'parented to the target');
        assertEqual(b.fractions, [0.5, 0.5], 'target fractions unchanged');
        assertEqual(col.pid, pid, 'same pid');
        assert(GLib.file_test(`/proc/${pid}`, GLib.FileTest.EXISTS), 'shell still running');
        assertEqual(signals, 0, 'no signals from take or put');

        const back = b.columns[0];
        b.takeColumn(back);
        a.putColumn(back, 0);
        assertEqual(a.columns.length, 2, 'source consistent again');
        assertEqual(b.columns.length, 2, 'target consistent again');
        assertEqual(signals, 0, 'no signals from moving a column back');

        col.feedInput('exit\n');
        await waitFor(() => {
          assert(a.columns.length === 2, 'source never loses a column');
          return b.columns.length === 1;
        }, 'moved column removed from its new container');
      } finally {
        a.destroyAll();
        b.destroyAll();
        win.destroy();
      }
    },
  ],
  [
    'takeColumn returns -1 for a foreign column, and putColumn rejects an attached column',
    async () => {
      const { a, b, win } = twoContainers();
      try {
        await waitFor(() => [...a.columns, ...b.columns].every(c => c.pid), 'spawned');
        assertEqual(a.takeColumn(b.columns[0]), -1, 'foreign column');
        assertEqual(b.columns.length, 2, 'foreign column left in place');
        let threw = false;
        try {
          a.putColumn(b.columns[0], 0);
        } catch {
          threw = true;
        }
        assert(threw, 'attached column rejected');
        assertEqual(a.columns.length, 2, 'nothing inserted');
      } finally {
        a.destroyAll();
        b.destroyAll();
        win.destroy();
      }
    },
  ],
  [
    'permuteColumns reorders without touching fractions',
    async () => {
      const container = new ColumnContainer({ createColumn });
      const win = new Gtk.Window({ default_width: 1000, default_height: 300, child: container });
      try {
        win.present();
        container.restore(
          [
            { cwd: '/tmp', fraction: 0.2 },
            { cwd: '/tmp', fraction: 0.3 },
            { cwd: '/tmp', fraction: 0.5 },
          ],
          0
        );
        await waitFor(() => container.columns.every(c => c.pid), 'spawned');
        const [c0, c1, c2] = container.columns;
        const pids = [c0.pid, c1.pid, c2.pid];
        const fractions = container.fractions;
        container.permuteColumns([2, 0, 1]);
        const after = container.columns;
        assert(after[0] === c2 && after[1] === c0 && after[2] === c1, 'reordered');
        assertEqual(container.fractions, fractions, 'fractions unchanged');
        assert(container.focusedColumn === c0, 'same focused column');
        assertEqual(container.focusedIndex, 1, 'focused index follows the column');
        assertEqual([c0.pid, c1.pid, c2.pid], pids, 'pids unchanged');
        for (const order of [
          [0, 0, 1],
          [0, 1],
        ]) {
          let error = null;
          try {
            container.permuteColumns(order);
          } catch (e) {
            error = e;
          }
          assert(error instanceof RangeError, `RangeError for ${JSON.stringify(order)}`);
        }
      } finally {
        container.destroyAll();
        win.destroy();
      }
    },
  ],
]);
