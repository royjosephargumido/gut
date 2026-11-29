import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import { Column } from '../../../src/app/column.js';
import { RowStack } from '../../../src/app/rowStack.js';
import { allocate, HANDLE_PX, nearestIndex } from '../../../src/common/columnLayout.js';
import { assert, assertEqual, run, sleep, waitFor } from './lib/harness.js';

Gtk.init();
const BASH = ['/bin/bash', '--norc', '--noprofile'];
const createColumn = cwd => new Column({ cwd, shellArgv: BASH });
const close = (a, b) => Math.abs(a - b) < 1e-6;

function row(fraction, columns, focusedColumn = 0) {
  return { fraction, focusedColumn, columns: columns.map(([cwd, f]) => ({ cwd, fraction: f })) };
}

function makeStack(rowSpecs, focusedRow, { width = 1000, height = 600, ...options } = {}) {
  const stack = new RowStack({ createColumn, home: '/tmp', ...options });
  const win = new Gtk.Window({ default_width: width, default_height: height, child: stack });
  win.present();
  stack.restore(rowSpecs, focusedRow);
  return { stack, win };
}

function teardown({ stack, win }) {
  try {
    stack.destroyAll();
  } finally {
    win.destroy();
  }
}

function countSignals(object, names) {
  const counts = Object.fromEntries(names.map(name => [name, 0]));
  for (const name of names) object.connect(name, () => counts[name]++);
  return counts;
}

function focusedStyleCount(stack) {
  return stack.columns.filter(column => column.has_css_class('gut-column-focused')).length;
}

function allSpawned(stack) {
  return stack.columns.every(column => column.pid);
}

// Lets the row's first `skip` calls to method through, makes the next
// `count` calls throw, and lets every later call through.
function failCalls(row, method, { skip = 0, count = 1 } = {}) {
  const real = row[method];
  let calls = 0;
  row[method] = (...args) => {
    calls++;
    if (calls > skip && calls <= skip + count) throw new Error(`${method} failed`);
    return real.apply(row, args);
  };
}

// Makes the row's next takeColumn() leave the column parented, as a take
// that stops before unparenting it would.
function keepParentOnNextTake(row) {
  const take = row.takeColumn;
  row.takeColumn = column => {
    delete row.takeColumn;
    const index = take.call(row, column);
    column.set_parent(row);
    return index;
  };
}

function removeStubs(...objects) {
  for (const object of objects) {
    delete object.putColumn;
    delete object.takeColumn;
    delete object._restoreFocus;
  }
}

// Runs fn with the list of console.warn() messages logged while it runs.
// console is frozen under gjs -m, so this wraps GLib.log_structured, which
// console.warn() calls, and restores it afterwards.
async function withWarnings(fn) {
  const log = GLib.log_structured;
  const warnings = [];
  GLib.log_structured = (domain, level, fields) => {
    if (domain === 'Gjs-Console' && level === GLib.LogLevelFlags.LEVEL_WARNING) warnings.push(fields.MESSAGE);
    log(domain, level, fields);
  };
  try {
    return await fn(warnings);
  } finally {
    GLib.log_structured = log;
  }
}

function moveFailures(warnings) {
  return warnings.filter(message => message.startsWith('gut: terminal move failed:')).length;
}

// Two rows, [a, x] focused on a and [b], with every shell spawned and
// keyboard focus on a.
async function makeMoveStack() {
  const ctx = makeStack(
    [
      row(0.4, [
        ['/tmp', 0.3],
        ['/tmp', 0.7],
      ]),
      row(0.6, [['/tmp', 1]]),
    ],
    0
  );
  const { stack, win } = ctx;
  const [rowA, rowB] = stack.rows;
  try {
    await waitFor(() => allSpawned(stack), 'spawned');
    const [a, x] = rowA.columns;
    const [b] = rowB.columns;
    await waitFor(() => win.get_focus() === a.terminal, 'keyboard focus on the dragged terminal');
    return { ...ctx, rowA, rowB, a, x, b };
  } catch (e) {
    teardown(ctx);
    throw e;
  }
}

function assertOrder(stack, expected) {
  assert(
    stack.rows.length === expected.length &&
      stack.rows.every(
        (r, i) => r.columns.length === expected[i].length && r.columns.every((column, k) => column === expected[i][k])
      ),
    'every row has the expected columns in the expected order'
  );
}

// Every row has one fraction per column and parents its columns, and every
// terminal no row lists has no parent and a shell that is gone.
async function assertSettled(stack, terminals) {
  assertEqual(stack.fractions.length, stack.rows.length, 'one fraction per row');
  stack.rows.forEach((r, i) => {
    assertEqual(r.columns.length, r.fractions.length, `row ${i} has one fraction per column`);
    assert(
      r.columns.every(column => column.get_parent() === r),
      `every column of row ${i} has the row as parent`
    );
  });
  const lost = terminals.filter(column => !stack.columns.includes(column));
  assert(
    lost.every(column => column.get_parent() === null),
    'no lost terminal keeps a parent'
  );
  await waitFor(() => lost.every(column => column.pid === null), 'lost shells exited');
  return lost;
}

// Drags a (row 0, focused) onto b (row 1) after breakMove installs its
// stubs, and checks that the failed move restores both rows and focus.
async function assertFailedMoveRestores(breakMove) {
  const ctx = await makeMoveStack();
  const { stack, win, rowA, rowB, a, b } = ctx;
  try {
    const before = stack.rows.map(r => r.columns);
    const counts = countSignals(stack, ['changed', 'title-changed']);
    await withWarnings(warnings => {
      breakMove(ctx);
      assertEqual(stack.moveTerminal(a, b, 'swap'), false, 'the move fails');
      assertEqual(warnings.length, 1, `exactly one warning (${warnings})`);
      assertEqual(moveFailures(warnings), 1, 'the warning reports the failed move');
    });
    stack.rows.forEach((r, i) => {
      const columns = r.columns;
      assert(
        columns.length === before[i].length && columns.every((column, k) => column === before[i][k]),
        `row ${i} has its original columns in their original order`
      );
      assertEqual(columns.length, r.fractions.length, `row ${i} has one fraction per column`);
      assert(
        columns.every(column => column.get_parent() === r),
        `every column of row ${i} has the row as parent`
      );
    });
    assertEqual(stack.focusedRowIndex, 0, 'the focused row is restored');
    assert(stack.focusedColumn === a, 'the focused column is restored');
    await waitFor(() => win.get_focus() === a.terminal, 'keyboard focus back on the dragged terminal');
    assertEqual(counts, { changed: 0, 'title-changed': 0 }, 'the failed move emits no signals');
  } finally {
    removeStubs(rowA, rowB);
    teardown(ctx);
  }
}

// Drags a (row 0, focused) onto b (row 1) while failingRow's putColumn()
// fails twice, so one terminal cannot go back. expected(terminals) names
// the rows, the lost terminal, and the focused terminal afterwards.
async function assertDoubleFaultSettles(failingRow, expected) {
  const ctx = await makeMoveStack();
  const { stack, win, rowA, rowB, a, x, b } = ctx;
  try {
    const want = expected({ rowA, rowB, a, x, b });
    const counts = countSignals(stack, ['changed', 'title-changed', 'empty']);
    await withWarnings(warnings => {
      failCalls(stack.rows[failingRow], 'putColumn', { count: 2 });
      assertEqual(stack.moveTerminal(a, b, 'swap'), false, 'the move fails');
      assertEqual(moveFailures(warnings), 1, `exactly one move failure warning (${warnings})`);
    });
    assertOrder(stack, want.rows);
    const lost = await assertSettled(stack, [a, x, b]);
    assert(lost.length === 1 && lost[0] === want.lost, 'only the terminal that could not go back is lost');
    assert(stack.focusedColumn === want.focused, 'the focused column is kept');
    await waitFor(() => win.get_focus() === want.focused.terminal, 'keyboard focus back on the focused terminal');
    assertEqual(counts, { changed: 0, 'title-changed': 0, empty: 0 }, 'the failed move emits no signals');
  } finally {
    removeStubs(rowA, rowB);
    teardown(ctx);
  }
}

run([
  [
    'restore sizes rows by their fractions and activates only the focused row',
    async () => {
      const ctx = makeStack(
        [
          row(1, [['/tmp', 1]]),
          row(
            3,
            [
              ['/tmp', 1],
              ['/tmp', 1],
            ],
            1
          ),
        ],
        1
      );
      const { stack } = ctx;
      try {
        assertEqual(stack.fractions, [0.25, 0.75], 'fractions');
        await waitFor(() => {
          if (stack.get_height() === 0) return false;
          const slots = allocate([0.25, 0.75], stack.get_height(), HANDLE_PX);
          return stack.rows.every((r, i) => r.get_height() === slots[i].width);
        }, 'row heights follow fractions');
        assertEqual(stack.focusedRowIndex, 1, 'focused row index');
        assert(stack.focusedRow === stack.rows[1], 'focused row');
        assert(stack.focusedColumn === stack.rows[1].columns[1], 'focused column');
        assertEqual(focusedStyleCount(stack), 1, 'one focused terminal');
        assertEqual(stack.rows[0].active, false, 'background row inactive');
        assertEqual(stack.rows[1].active, true, 'focused row active');
        await waitFor(() => allSpawned(stack), 'spawned');
        assertEqual(
          stack.toSessionTab(),
          {
            focusedRow: 1,
            rows: [
              { fraction: 0.25, focusedColumn: 0, columns: [{ cwd: '/tmp', fraction: 1 }] },
              {
                fraction: 0.75,
                focusedColumn: 1,
                columns: [
                  { cwd: '/tmp', fraction: 0.5 },
                  { cwd: '/tmp', fraction: 0.5 },
                ],
              },
            ],
          },
          'session tab'
        );
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'insertRow inserts below the focused row, inherits the cwd, and equalizes',
    async () => {
      const ctx = makeStack([row(1, [['/tmp', 1]]), row(3, [['/tmp', 1]])], 0);
      const { stack } = ctx;
      try {
        await waitFor(() => allSpawned(stack), 'spawned');
        stack.focusedColumn.feedInput('cd /usr\n');
        await waitFor(() => stack.focusedColumn.getCwd() === '/usr', 'cwd /usr');
        const counts = countSignals(stack, ['changed']);
        const inserted = stack.insertRow();
        assert(inserted !== null, 'inserted');
        assertEqual(stack.rows.indexOf(inserted), 1, 'inserted below the focused row');
        assertEqual(stack.rows.length, 3, 'row count');
        assert(
          stack.fractions.every(f => close(f, 1 / 3)),
          `equal heights ${stack.fractions}`
        );
        assertEqual(stack.focusedRowIndex, 1, 'focus moved to the new row');
        const column = inserted.columns[0];
        await waitFor(() => column.pid && column.getCwd() === '/usr', 'cwd inherited');
        assert(counts.changed > 0, 'changed emitted');
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'insertRow refuses when there is no room',
    async () => {
      const ctx = makeStack([row(1, [['/tmp', 1]])], 0, { height: 150 });
      const { stack } = ctx;
      try {
        await waitFor(() => stack.get_height() > 0 && stack.focusedColumn.terminal.get_char_height() > 0, 'allocated');
        assertEqual(stack.insertRow(), null, 'refused');
        assertEqual(stack.rows.length, 1, 'unchanged');
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'closing the last terminal of a row removes the row; removing the last row emits empty',
    () => {
      const ctx = makeStack([row(1, [['/tmp', 1]]), row(1, [['/tmp', 1]]), row(1, [['/tmp', 1]])], 1);
      const { stack } = ctx;
      try {
        const counts = countSignals(stack, ['empty']);
        stack.removeColumn(stack.rows[1].columns[0]);
        assertEqual(stack.rows.length, 2, 'row removed');
        assertEqual(stack.fractions, [0.5, 0.5], 'remaining rows equal');
        assertEqual(stack.focusedRowIndex, 1, 'focus moves to the row that took the index');
        const focused = stack.focusedRow;
        stack.removeColumn(stack.rows[0].columns[0]);
        assertEqual(stack.rows.length, 1, 'background row removed');
        assertEqual(stack.focusedRowIndex, 0, 'focused index shifted up');
        assert(stack.focusedRow === focused, 'same focused row');
        assertEqual(counts.empty, 0, 'not empty yet');
        stack.removeColumn(stack.rows[0].columns[0]);
        assertEqual(stack.rows.length, 0, 'no rows');
        assertEqual(counts.empty, 1, 'empty emitted once');
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'a structural change during a row-divider drag cancels the drag',
    async () => {
      const ctx = makeStack([row(1, [['/tmp', 1]]), row(1, [['/tmp', 1]]), row(1, [['/tmp', 1]])], 0);
      const { stack } = ctx;
      try {
        await waitFor(() => stack.get_height() > 0, 'allocated');
        // Simulate a drag holding divider 0, as a real press on the first
        // row handle would.
        stack._dragDivider = 0;
        stack._dragStart = [...stack.fractions];
        stack.removeColumn(stack.rows[2].columns[0]);
        assertEqual(stack.rows.length, 2, 'row removed');
        assertEqual(stack._dragDivider, -1, 'drag cancelled');
        assert(stack._dragStart === null, 'drag start cleared');
        stack._dragGesture.emit('drag-update', 0, 25);
        assertEqual(stack.fractions.length, stack.rows.length, 'fractions still match rows');
        assert(
          close(
            stack.fractions.reduce((a, b) => a + b, 0),
            1
          ),
          'fractions still sum to one'
        );
        stack.queue_allocate();
        await waitFor(() => stack.rows.every(r => r.get_height() > 0), 'reallocated without throwing');
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'resizing the window keeps the row height ratio',
    async () => {
      const ctx = makeStack([row(1, [['/tmp', 1]]), row(3, [['/tmp', 1]])], 0, { width: 1000, height: 600 });
      const { stack, win } = ctx;
      try {
        await waitFor(() => stack.get_height() > 0 && stack.rows.every(r => r.get_height() > 0), 'allocated');
        const before = stack.get_height();
        const ratio = stack.rows[0].get_height() / stack.rows[1].get_height();
        win.set_default_size(1000, 400);
        await waitFor(() => stack.get_height() !== before && stack.rows[1].get_height() > 0, 'stack resized');
        const after = stack.rows[0].get_height() / stack.rows[1].get_height();
        assert(Math.abs(after - ratio) < 0.02, `ratio ${after} vs ${ratio}`);
        assertEqual(stack.fractions, [0.25, 0.75], 'fractions unchanged');
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'focusUp and focusDown pick the nearest terminal and never wrap',
    async () => {
      const ctx = makeStack(
        [
          row(1, [
            ['/tmp', 1],
            ['/tmp', 1],
            ['/tmp', 1],
          ]),
          row(
            1,
            [
              ['/tmp', 1],
              ['/tmp', 1],
            ],
            1
          ),
        ],
        1
      );
      const { stack } = ctx;
      try {
        await waitFor(() => stack.get_width() > 0, 'allocated');
        const width = stack.get_width();
        const expected = nearestIndex(
          allocate(stack.rows[1].fractions, width, HANDLE_PX),
          1,
          allocate(stack.rows[0].fractions, width, HANDLE_PX)
        );
        assertEqual(expected, 2, 'expected column above');
        stack.focusUp();
        assertEqual(stack.focusedRowIndex, 0, 'moved up');
        assertEqual(stack.rows[0].focusedIndex, expected, 'nearest column above');
        assertEqual(focusedStyleCount(stack), 1, 'one focused terminal after focusUp');
        stack.focusUp();
        assertEqual(stack.focusedRowIndex, 0, 'no wrap at the top');
        assertEqual(stack.rows[0].focusedIndex, expected, 'column unchanged at the top');
        assertEqual(focusedStyleCount(stack), 1, 'one focused terminal at the top');
        const below = nearestIndex(
          allocate(stack.rows[0].fractions, width, HANDLE_PX),
          2,
          allocate(stack.rows[1].fractions, width, HANDLE_PX)
        );
        assertEqual(below, 1, 'expected column below');
        stack.focusDown();
        assertEqual(stack.focusedRowIndex, 1, 'moved down');
        assertEqual(stack.rows[1].focusedIndex, below, 'nearest column below');
        assertEqual(focusedStyleCount(stack), 1, 'one focused terminal after focusDown');
        stack.focusDown();
        assertEqual(stack.focusedRowIndex, 1, 'no wrap at the bottom');
        assertEqual(focusedStyleCount(stack), 1, 'one focused terminal at the bottom');
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'a background row whose focused terminal exits does not take keyboard focus',
    async () => {
      const ctx = makeStack(
        [
          row(1, [['/tmp', 1]]),
          row(
            1,
            [
              ['/tmp', 1],
              ['/tmp', 1],
            ],
            1
          ),
        ],
        0
      );
      const { stack, win } = ctx;
      try {
        await waitFor(() => allSpawned(stack), 'spawned');
        stack.rows[0].focusedColumn.grabTerminalFocus();
        await waitFor(() => win.get_focus() === stack.rows[0].focusedColumn.terminal, 'focus in row 0');
        stack.rows[1].focusedColumn.feedInput('exit\n');
        await waitFor(() => stack.rows[1].columns.length === 1, 'exited terminal removed');
        await sleep(300);
        assert(win.get_focus() === stack.rows[0].focusedColumn.terminal, 'keyboard focus stays in row 0');
        assertEqual(stack.focusedRowIndex, 0, 'focused row unchanged');
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'moving a live terminal to another row keeps its shell',
    async () => {
      const ctx = makeStack(
        [
          row(0.4, [
            ['/tmp', 0.3],
            ['/tmp', 0.7],
          ]),
          row(0.6, [['/tmp', 1]]),
        ],
        0
      );
      const { stack, win } = ctx;
      try {
        await waitFor(() => allSpawned(stack), 'spawned');
        const [a, x] = stack.rows[0].columns;
        const [b] = stack.rows[1].columns;
        const pidA = a.pid;
        const pidB = b.pid;
        const rowFractions = stack.fractions;
        const columnFractions = stack.rows.map(r => r.fractions);
        let exited = 0;
        a.connect('exited', () => exited++);
        const counts = countSignals(stack, ['changed', 'title-changed']);
        assertEqual(stack.moveTerminal(a, b, 'swap'), true, 'moved');
        assertEqual(counts, { changed: 1, 'title-changed': 1 }, 'signals emitted once');
        const [top, bottom] = stack.rows;
        assert(top.columns.length === 2 && top.columns[0] === b && top.columns[1] === x, 'row 0 is [b, x]');
        assert(bottom.columns.length === 1 && bottom.columns[0] === a, 'row 1 is [a]');
        assertEqual(a.pid, pidA, 'same pid for a');
        assertEqual(b.pid, pidB, 'same pid for b');
        assert(GLib.file_test(`/proc/${pidA}`, GLib.FileTest.EXISTS), 'moved shell still running');
        assertEqual(stack.fractions, rowFractions, 'row fractions unchanged');
        assertEqual(
          stack.rows.map(r => r.fractions),
          columnFractions,
          'column fractions unchanged'
        );
        assertEqual(stack.focusedRowIndex, 1, 'target row focused');
        assert(stack.focusedColumn === a, 'dragged terminal focused');
        await waitFor(() => win.get_focus() === a.terminal, 'keyboard focus on the moved terminal');
        a.feedInput('cd /usr\n');
        await waitFor(() => a.getCwd() === '/usr', 'moved shell takes input');
        assertEqual(exited, 0, 'exited never fired');
        a.feedInput('exit\n');
        await waitFor(() => stack.rows.length === 1, 'moved terminal removed from its new row');
        const [left, right] = stack.rows[0].columns;
        assert(stack.rows[0].columns.length === 2 && left === b && right === x, 'row 0 still [b, x]');
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'push across rows behaves as swap',
    async () => {
      const ctx = makeStack(
        [
          row(1, [
            ['/tmp', 1],
            ['/tmp', 1],
          ]),
          row(1, [['/tmp', 1]]),
        ],
        0
      );
      const { stack } = ctx;
      try {
        await waitFor(() => allSpawned(stack), 'spawned');
        const [a, b] = stack.rows[0].columns;
        const [c] = stack.rows[1].columns;
        const pids = [a.pid, b.pid, c.pid];
        const rowFractions = stack.fractions;
        const columnFractions = stack.rows.map(r => r.fractions);
        assertEqual(stack.moveTerminal(a, c, 'push'), true, 'moved');
        const [top, bottom] = stack.rows;
        assert(top.columns.length === 2 && top.columns[0] === c && top.columns[1] === b, 'row 0 is [c, b]');
        assert(bottom.columns.length === 1 && bottom.columns[0] === a, 'row 1 is [a]');
        assertEqual(stack.fractions, rowFractions, 'row fractions unchanged');
        assertEqual(
          stack.rows.map(r => r.fractions),
          columnFractions,
          'column fractions unchanged'
        );
        assertEqual([a.pid, b.pid, c.pid], pids, 'pids unchanged');
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'a renamed terminal keeps its name when it moves to another row',
    async () => {
      const ctx = makeStack(
        [
          row(0.4, [
            ['/tmp', 0.3],
            ['/tmp', 0.7],
          ]),
          row(0.6, [['/tmp', 1]]),
        ],
        0
      );
      const { stack } = ctx;
      try {
        await waitFor(() => allSpawned(stack), 'spawned');
        const [a, x] = stack.rows[0].columns;
        const [b] = stack.rows[1].columns;
        a.setCustomTitle('build');
        assertEqual(stack.moveTerminal(a, b, 'swap'), true, 'moved');
        assertOrder(stack, [[b, x], [a]]);
        assertEqual(a.customTitle, 'build', 'the name is unchanged');
        assertEqual(a.titleLabel.label, 'build', 'the label still shows the name');
        const tab = stack.toSessionTab();
        assertEqual(
          tab.rows[1].columns.map(column => column.name ?? null),
          ['build'],
          'the new row saves the name'
        );
        assertEqual(
          tab.rows[0].columns.map(column => column.name ?? null),
          [null, null],
          'the old row saves no name'
        );
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'a cross-row move whose second put fails restores both rows and focus',
    () => assertFailedMoveRestores(({ rowB }) => failCalls(rowB, 'putColumn')),
  ],
  [
    'a cross-row move whose first put fails restores both rows and focus',
    () => assertFailedMoveRestores(({ rowA }) => failCalls(rowA, 'putColumn')),
  ],
  [
    'a cross-row move whose take leaves the terminal parented restores both rows and focus',
    () => assertFailedMoveRestores(({ rowB }) => keepParentOnNextTake(rowB)),
  ],
  [
    'a put-back that fails too removes the emptied row and emits nothing',
    () => assertDoubleFaultSettles(1, ({ a, x, b }) => ({ rows: [[a, x]], lost: b, focused: a })),
  ],
  [
    'a put-back that fails too in the focused row leaves one fraction per terminal',
    () => assertDoubleFaultSettles(0, ({ a, x, b }) => ({ rows: [[x], [b]], lost: a, focused: x })),
  ],
  [
    'a restore that throws still fails the move and leaves consistent rows',
    async () => {
      const ctx = await makeMoveStack();
      const { stack, win, rowA, rowB, a, x, b } = ctx;
      try {
        const counts = countSignals(stack, ['changed', 'title-changed', 'empty']);
        await withWarnings(warnings => {
          failCalls(rowB, 'putColumn');
          // The first take is the move's own, the second is the restore's.
          failCalls(rowA, 'takeColumn', { skip: 1 });
          assertEqual(stack.moveTerminal(a, b, 'swap'), false, 'the move fails');
          assertEqual(moveFailures(warnings), 1, `exactly one move failure warning (${warnings})`);
        });
        assertOrder(stack, [[b, x]]);
        const lost = await assertSettled(stack, [a, x, b]);
        assert(lost.length === 1 && lost[0] === a, 'only the terminal no row lists is lost');
        await waitFor(
          () => win.get_focus() === stack.focusedColumn?.terminal,
          'keyboard focus on the focused terminal'
        );
        assertEqual(counts, { changed: 0, 'title-changed': 0, empty: 0 }, 'the failed move emits no signals');
      } finally {
        removeStubs(rowA, rowB);
        teardown(ctx);
      }
    },
  ],
  [
    'a restore that throws during a drop never escapes the idle callback',
    async () => {
      const ctx = await makeMoveStack();
      const { stack, win, rowA, rowB, a, x, b } = ctx;
      try {
        await withWarnings(async warnings => {
          failCalls(rowB, 'putColumn');
          stack._restoreFocus = () => {
            throw new Error('focus failed');
          };
          assertEqual(b.dropTarget.emit('drop', a, 10, 10), true, 'drop accepted');
          await waitFor(() => moveFailures(warnings) === 1, 'the move failure warning');
          // A throw from the idle callback prints JS ERROR, which the
          // smoke stderr gate fails this file on.
          await sleep(200);
          assertEqual(moveFailures(warnings), 1, `exactly one move failure warning (${warnings})`);
        });
        removeStubs(stack);
        assertOrder(stack, [[a, x], [b]]);
        await assertSettled(stack, [a, x, b]);
        await waitFor(() => win.get_focus() === a.terminal, 'keyboard focus back on the dragged terminal');
      } finally {
        removeStubs(stack, rowA, rowB);
        teardown(ctx);
      }
    },
  ],
  [
    'moveTerminal within a row swaps or pushes without changing sizes',
    async () => {
      const ctx = makeStack(
        [
          row(1, [
            ['/tmp', 0.2],
            ['/tmp', 0.3],
            ['/tmp', 0.5],
          ]),
        ],
        0
      );
      const foreign = makeStack([row(1, [['/tmp', 1]])], 0);
      const { stack } = ctx;
      try {
        await waitFor(() => allSpawned(stack), 'spawned');
        const [t1, t2, t3] = stack.rows[0].columns;
        const pids = [t1.pid, t2.pid, t3.pid];
        const fractions = stack.rows[0].fractions;
        assertEqual(fractions, [0.2, 0.3, 0.5], 'initial fractions');
        const counts = countSignals(stack, ['changed', 'title-changed']);
        const order = () => stack.rows[0].columns.map(column => [t1, t2, t3].indexOf(column) + 1);

        assertEqual(stack.moveTerminal(t1, t3, 'swap'), true, 'swap moved');
        assertEqual(counts, { changed: 1, 'title-changed': 1 }, 'signals once after swap');
        assertEqual(order(), [3, 2, 1], 'swap order');
        assertEqual(stack.rows[0].fractions, fractions, 'fractions unchanged by swap');
        assert(stack.focusedColumn === t1, 'dragged terminal focused after swap');

        assertEqual(stack.moveTerminal(t3, t1, 'push'), true, 'push moved');
        assertEqual(counts, { changed: 2, 'title-changed': 2 }, 'signals once after push');
        assertEqual(order(), [2, 1, 3], 'push order');
        assertEqual(stack.rows[0].fractions, fractions, 'fractions unchanged by push');
        assert(stack.focusedColumn === t3, 'dragged terminal focused after push');
        assertEqual([t1.pid, t2.pid, t3.pid], pids, 'pids unchanged');

        assertEqual(stack.moveTerminal(t1, t1, 'swap'), false, 'self move refused');
        assertEqual(counts, { changed: 2, 'title-changed': 2 }, 'self move emits nothing');
        assertEqual(stack.moveTerminal(t1, foreign.stack.columns[0], 'swap'), false, 'foreign column refused');
        assertEqual(counts, { changed: 2, 'title-changed': 2 }, 'foreign move emits nothing');
        assertEqual(order(), [2, 1, 3], 'order unchanged by refused moves');
      } finally {
        teardown(foreign);
        teardown(ctx);
      }
    },
  ],
  [
    "every terminal shares the stack's drag state",
    async () => {
      const ctx = makeStack(
        [
          row(1, [
            ['/tmp', 1],
            ['/tmp', 1],
          ]),
          row(1, [['/tmp', 1]]),
        ],
        0
      );
      const { stack } = ctx;
      const shared = () => stack.columns.every(column => column.dragState === stack.dragState);
      try {
        assert(stack.dragState && stack.dragState.source === null, 'an empty drag state');
        assert(shared(), 'restored terminals share the drag state');
        assert(stack.insertColumn() !== null, 'column inserted');
        assert(stack.insertRow() !== null, 'row inserted');
        assertEqual(stack.columns.length, 5, 'five terminals');
        assert(shared(), 'inserted terminals share the drag state');
        await waitFor(() => allSpawned(stack), 'spawned');
      } finally {
        teardown(ctx);
      }
      const dragState = { source: null };
      const explicit = new RowStack({ createColumn, home: '/tmp', dragState });
      try {
        assert(explicit.dragState === dragState, 'an explicit drag state is kept');
      } finally {
        explicit.destroyAll();
      }
    },
  ],
  [
    'a drop moves the dragged terminal with the configured behavior',
    async () => {
      const ctx = makeStack(
        [
          row(0.5, [
            ['/tmp', 0.2],
            ['/tmp', 0.3],
            ['/tmp', 0.5],
          ]),
          row(0.5, [['/tmp', 1]]),
        ],
        0,
        { getDropBehavior: () => ctx.behavior }
      );
      const { stack } = ctx;
      try {
        ctx.behavior = 'push';
        await waitFor(() => allSpawned(stack), 'spawned');
        const [t1, t2, t3] = stack.rows[0].columns;
        const [t4] = stack.rows[1].columns;
        const terminals = [t1, t2, t3, t4];
        const pids = terminals.map(column => column.pid);
        const rowFractions = stack.fractions;
        const columnFractions = stack.rows.map(r => r.fractions);
        assertEqual(rowFractions, [0.5, 0.5], 'initial row fractions');
        assertEqual(columnFractions, [[0.2, 0.3, 0.5], [1]], 'initial column fractions');
        const order = index => stack.rows[index].columns.map(column => terminals.indexOf(column) + 1);
        const isOrder = (index, expected) => JSON.stringify(order(index)) === JSON.stringify(expected);
        const sizesAndPidsUnchanged = when => {
          assertEqual(stack.fractions, rowFractions, `row fractions unchanged after ${when}`);
          assertEqual(
            stack.rows.map(r => r.fractions),
            columnFractions,
            `column fractions unchanged after ${when}`
          );
          assertEqual(
            terminals.map(column => column.pid),
            pids,
            `pids unchanged after ${when}`
          );
        };

        assertEqual(t3.dropTarget.emit('drop', t1, 10, 10), true, 'push drop accepted');
        await waitFor(() => isOrder(0, [2, 3, 1]), `push order (${order(0)})`);
        assert(stack.focusedColumn === t1, 'dragged terminal focused after push');
        sizesAndPidsUnchanged('push');

        ctx.behavior = 'swap';
        assertEqual(t2.dropTarget.emit('drop', t1, 10, 10), true, 'swap drop accepted');
        await waitFor(() => isOrder(0, [1, 3, 2]), `swap order (${order(0)})`);
        sizesAndPidsUnchanged('swap');

        ctx.behavior = 'push';
        assertEqual(t4.dropTarget.emit('drop', t1, 10, 10), true, 'cross-row drop accepted');
        await waitFor(() => isOrder(0, [4, 3, 2]) && isOrder(1, [1]), `cross-row order (${order(0)} / ${order(1)})`);
        assertEqual(stack.focusedRowIndex, 1, "the dragged terminal's row is focused");
        sizesAndPidsUnchanged('push across rows');
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'a drop from another tab, or of a source with no parent, moves nothing',
    async () => {
      const s1 = new RowStack({ createColumn, home: '/tmp' });
      const s2 = new RowStack({ createColumn, home: '/tmp' });
      const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
      box.append(s1);
      box.append(s2);
      const win = new Gtk.Window({ default_width: 1000, default_height: 600, child: box });
      win.present();
      try {
        s1.restore(
          [
            row(1, [
              ['/tmp', 1],
              ['/tmp', 1],
              ['/tmp', 1],
            ]),
          ],
          0
        );
        s2.restore([row(1, [['/tmp', 1]])], 0);
        await waitFor(() => allSpawned(s1) && allSpawned(s2), 'spawned');
        const [a, b, c] = s1.columns;
        const [foreign] = s2.columns;

        a.dropTarget.emit('drop', foreign, 10, 10);
        await sleep(200);
        assert(s1.columns.length === 3 && s1.columns.every((column, i) => column === [a, b, c][i]), 's1 unchanged');
        assert(s2.columns.length === 1 && s2.columns[0] === foreign, 's2 unchanged');

        s1.removeColumn(b);
        assert(b.get_parent() === null, 'the removed terminal has no parent');
        a.dropTarget.emit('drop', b, 10, 10);
        await sleep(200);
        assert(s1.columns.length === 2 && s1.columns[0] === a && s1.columns[1] === c, 's1 is still [a, c]');
      } finally {
        try {
          s1.destroyAll();
          s2.destroyAll();
        } finally {
          win.destroy();
        }
      }
    },
  ],
  [
    "equalize equalizes row heights and every row's column widths",
    () => {
      const ctx = makeStack(
        [
          row(1, [['/tmp', 1]]),
          row(3, [
            ['/tmp', 1],
            ['/tmp', 3],
          ]),
        ],
        0
      );
      const { stack } = ctx;
      try {
        assertEqual(stack.fractions, [0.25, 0.75], 'row fractions before');
        assertEqual(stack.rows[1].fractions, [0.25, 0.75], 'column fractions before');
        stack.equalize();
        assertEqual(stack.fractions, [0.5, 0.5], 'row fractions');
        assertEqual(stack.rows[1].fractions, [0.5, 0.5], 'column fractions');
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'the tab title counts every terminal in the tab',
    async () => {
      const ctx = makeStack(
        [
          row(1, [
            ['/tmp', 1],
            ['/tmp', 1],
          ]),
          row(1, [['/tmp', 1]]),
        ],
        0
      );
      const { stack } = ctx;
      try {
        await waitFor(() => stack.getTabTitle() === `${stack.focusedColumn.getTitle()} · 3`, 'title with count');
        stack.removeColumn(stack.rows[0].columns[1]);
        stack.removeColumn(stack.rows[1].columns[0]);
        assertEqual(stack.columns.length, 1, 'one terminal left');
        const title = stack.getTabTitle();
        assert(title !== '' && !title.includes('·'), `no count for one terminal: ${title}`);
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'close-requested from a terminal is forwarded with the column',
    () => {
      const ctx = makeStack(
        [
          row(1, [
            ['/tmp', 1],
            ['/tmp', 1],
          ]),
        ],
        0
      );
      const { stack } = ctx;
      try {
        let requested = null;
        stack.connect('close-requested', (_stack, column) => {
          requested = column;
        });
        stack.columns[1].closeButton.emit('clicked');
        assert(requested === stack.columns[1], 'the clicked column is passed on');
        assertEqual(stack.columns.length, 2, 'the stack itself never closes it');
      } finally {
        teardown(ctx);
      }
    },
  ],
  [
    'destroyAll unparents every child, terminates shells, and emits nothing',
    async () => {
      const ctx = makeStack(
        [
          row(1, [
            ['/tmp', 1],
            ['/tmp', 1],
          ]),
          row(1, [['/tmp', 1]]),
        ],
        0
      );
      const { stack } = ctx;
      try {
        await waitFor(() => allSpawned(stack), 'spawned');
        const kept = stack.columns;
        const counts = countSignals(stack, ['changed', 'title-changed', 'empty']);
        stack.destroyAll();
        assert(stack.get_first_child() === null, 'no children left');
        assertEqual(stack.rows.length, 0, 'rows');
        await waitFor(() => kept.every(column => column.pid === null), 'shells exited', 5000);
        assertEqual(counts, { changed: 0, 'title-changed': 0, empty: 0 }, 'no signals');
        stack.destroyAll();
      } finally {
        teardown(ctx);
      }
    },
  ],
]);
