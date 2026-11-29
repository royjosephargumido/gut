// Stacks one tab's rows of columns vertically with draggable handles between them.

import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk';
import Gtk from 'gi://Gtk?version=4.0';
import * as Layout from '../common/columnLayout.js';
import { moveTerminal as moveGrid } from '../common/gridMove.js';
import { ColumnContainer } from './columnContainer.js';

function translateY(y) {
  return Gsk.Transform.new().translate(new Graphene.Point({ x: 0, y }));
}

export const RowStack = GObject.registerClass(
  {
    GTypeName: 'GutRowStack',
    Signals: {
      changed: {},
      'title-changed': {},
      empty: {},
      'spawn-failed': { param_types: [GObject.TYPE_STRING] },
      'close-requested': { param_types: [Gtk.Widget.$gtype] },
    },
  },
  class RowStack extends Gtk.Widget {
    constructor({
      createColumn,
      home = GLib.get_home_dir(),
      dragState = { source: null },
      getDropBehavior = () => 'swap',
    }) {
      super({ hexpand: true, vexpand: true, css_classes: ['gut-row-stack'] });
      this._dragState = dragState;
      this._getDropBehavior = getDropBehavior;
      // Every terminal the stack creates shares its drag state.
      this._createColumn = cwd => {
        const column = createColumn(cwd);
        column.dragState = this._dragState;
        return column;
      };
      this._home = home;
      this._rows = [];
      this._rowHandlers = new Map();
      this._handles = [];
      this._fractions = [];
      this._focusedRow = 0;
      this._slots = [];
      this._suppressRowSignals = false;
      this._dragDivider = -1;
      this._dragStart = null;

      this._dragGesture = new Gtk.GestureDrag();
      this._dragGesture.connect('drag-begin', (gesture, _startX, startY) => {
        this._dragDivider = this._dividerAt(startY);
        if (this._dragDivider < 0) {
          gesture.set_state(Gtk.EventSequenceState.DENIED);
          return;
        }
        this._dragStart = [...this._fractions];
        gesture.set_state(Gtk.EventSequenceState.CLAIMED);
      });
      this._dragGesture.connect('drag-update', (_gesture, _offsetX, offsetY) => {
        if (this._dragDivider >= 0 && this._dragStart && this._dragStart.length === this._fractions.length)
          this._resizeFrom(this._dragStart, this._dragDivider, offsetY);
      });
      this._dragGesture.connect('drag-end', () => {
        if (this._dragDivider >= 0) this.emit('changed');
        this._dragDivider = -1;
        this._dragStart = null;
      });
      this.add_controller(this._dragGesture);
    }

    get rows() {
      return [...this._rows];
    }

    get fractions() {
      return [...this._fractions];
    }

    get columns() {
      return this._rows.flatMap(row => row.columns);
    }

    get focusedRow() {
      return this._rows[this._focusedRow] ?? null;
    }

    get focusedRowIndex() {
      return this._focusedRow;
    }

    get focusedColumn() {
      return this.focusedRow?.focusedColumn ?? null;
    }

    get dragState() {
      return this._dragState;
    }

    restore(rowSpecs, focusedRow) {
      if (this._rows.length !== 0) throw new Error('gut: restore() needs an empty RowStack');
      for (const spec of rowSpecs) {
        const row = this._makeRow();
        // Only the focused row may grab keyboard focus, and it does so last.
        row.setActive(false);
        row.restore(spec.columns, spec.focusedColumn);
        this._rows.push(row);
      }
      this._fractions = Layout.normalize(rowSpecs.map(spec => spec.fraction));
      this._syncChildren();
      this._focusRow(focusedRow);
    }

    insertRow() {
      const n = this._rows.length;
      const height = this.get_height();
      if (n > 0 && height > 0 && !Layout.canInsert(n, height, this._rowMinPx(), Layout.HANDLE_PX)) return null;
      const cwd = this.focusedColumn?.getCwd() ?? this._home;
      const { fractions, index } =
        n === 0 ? { fractions: [1], index: 0 } : Layout.insertAfter(this._fractions, this._focusedRow);
      const row = this._makeRow();
      row.setActive(false);
      row.restore([{ cwd, fraction: 1 }], 0);
      this._rows.splice(index, 0, row);
      this._fractions = fractions;
      this._syncChildren();
      this._focusRow(index);
      return row;
    }

    insertColumn() {
      return this.focusedRow?.insertColumn() ?? null;
    }

    removeColumn(column) {
      this._rows.find(row => row.columns.includes(column))?.removeColumn(column);
    }

    focusLeft() {
      this.focusedRow?.focusLeft();
    }

    focusRight() {
      this.focusedRow?.focusRight();
    }

    focusUp() {
      this._focusVertical(-1);
    }

    focusDown() {
      this._focusVertical(1);
    }

    // Keyboard move within the focused row: the width travels with the terminal.
    moveFocused(delta) {
      this.focusedRow?.moveFocused(delta);
    }

    equalize() {
      if (this._rows.length === 0) return;
      this._fractions = Layout.equal(this._rows.length);
      for (const row of this._rows) row.equalize();
      this.queue_allocate();
      this.emit('changed');
    }

    // Drag and drop: never changes a size, and focuses the dragged terminal.
    moveTerminal(source, target, behavior) {
      if (source === target) return false;
      const layout = this._rows.map(row => row.columns);
      const from = this._positionOf(layout, source);
      const to = this._positionOf(layout, target);
      if (!from || !to) return false;
      const next = moveGrid(layout, from, to, behavior);
      this._suppressRowSignals = true;
      try {
        if (from.row === to.row) {
          const row = this._rows[from.row];
          const columns = row.columns;
          row.permuteColumns(next[from.row].map(column => columns.indexOf(column)));
          this._setFocusedRow(from.row);
          row.focusIndex(next[from.row].indexOf(source));
        } else {
          const rowA = this._rows[from.row];
          const rowB = this._rows[to.row];
          const focusedRow = this.focusedRow;
          const focusedColumn = this.focusedColumn;
          try {
            this._swapAcrossRows(rowA, source, rowB, target);
          } catch (e) {
            console.warn(`gut: terminal move failed: ${e.message}`);
            this._undoFailedMove(
              [
                [rowA, layout[from.row]],
                [rowB, layout[to.row]],
              ],
              focusedRow,
              focusedColumn
            );
            return false;
          }
        }
      } finally {
        this._suppressRowSignals = false;
      }
      this.emit('changed');
      this.emit('title-changed');
      return true;
    }

    anyForegroundJob() {
      return this._rows.some(row => row.anyForegroundJob());
    }

    terminateAll() {
      for (const row of this._rows) row.terminateAll();
    }

    // Explicit teardown for a stack that is being dropped. GJS blocks JS
    // vfuncs during garbage collection, so the owner must call this instead
    // of relying on dispose. Emits nothing and is safe to call more than once.
    destroyAll() {
      this._cancelDrag();
      for (const row of this._rows) {
        this._disconnectRow(row);
        row.destroyAll();
      }
      for (let child = this.get_first_child(); child; child = this.get_first_child()) child.unparent();
      this._rows = [];
      this._handles = [];
      this._fractions = [];
      this._slots = [];
      this._focusedRow = 0;
    }

    getTabTitle() {
      const focused = this.focusedColumn;
      if (!focused) return '';
      const n = this.columns.length;
      return n > 1 ? `${focused.getTitle()} · ${n}` : focused.getTitle();
    }

    toSessionTab() {
      return {
        focusedRow: this._focusedRow,
        rows: this._rows.map((row, i) => ({ fraction: this._fractions[i], ...row.toSessionRow() })),
      };
    }

    _makeRow() {
      const row = new ColumnContainer({ createColumn: this._createColumn });
      this._rowHandlers.set(row, [
        row.connect('changed', () => {
          if (!this._suppressRowSignals) this.emit('changed');
        }),
        // Every row forwards its title, because the tab title counts all terminals.
        row.connect('title-changed', () => {
          if (!this._suppressRowSignals) this.emit('title-changed');
        }),
        row.connect('spawn-failed', (_row, message) => this.emit('spawn-failed', message)),
        row.connect('close-requested', (_row, column) => this.emit('close-requested', column)),
        row.connect('terminal-dropped', (_row, source, target) => this._onTerminalDropped(source, target)),
        row.connect('empty', () => this._removeRow(row)),
        row.connect('focus-entered', () => this._onFocusEntered(row)),
      ]);
      row.set_parent(this);
      return row;
    }

    _disconnectRow(row) {
      for (const id of this._rowHandlers.get(row) ?? []) row.disconnect(id);
      this._rowHandlers.delete(row);
    }

    // Restyles every row without grabbing keyboard focus.
    _setFocusedRow(index) {
      this._focusedRow = index;
      this._rows.forEach((row, i) => {
        row.setActive(i === index);
      });
    }

    _focusRow(index) {
      if (this._rows.length === 0) return;
      const clamped = Math.max(0, Math.min(this._rows.length - 1, index));
      this._setFocusedRow(clamped);
      const row = this._rows[clamped];
      row.focusIndex(row.focusedIndex);
    }

    _removeRow(row) {
      const index = this._rows.indexOf(row);
      if (index < 0) return;
      const wasFocused = index === this._focusedRow;
      const focused = this.focusedRow;
      this._cancelDrag();
      this._disconnectRow(row);
      row.destroyAll();
      row.unparent();
      this._rows.splice(index, 1);
      this._fractions = Layout.remove(this._fractions, index);
      this._syncChildren();
      if (this._rows.length === 0) {
        this.emit('empty');
        return;
      }
      if (wasFocused) {
        this._focusRow(Math.min(index, this._rows.length - 1));
        return;
      }
      // A background row went away: keep the same row focused and leave
      // keyboard focus where it is. A row emptied while a failed move is
      // undone reports nothing, like the failed move itself.
      this._setFocusedRow(this._rows.indexOf(focused));
      if (this._suppressRowSignals) return;
      this.emit('changed');
      this.emit('title-changed');
    }

    // Unparenting a widget inside the drop emission makes GTK report the
    // drag as cancelled, so the move waits for idle. moveTerminal() checks
    // ownership then, so a drop from another tab, a source whose shell
    // exited during the drag, or a torn-down stack moves nothing.
    _onTerminalDropped(source, target) {
      GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        this.moveTerminal(source, target, this._getDropBehavior());
        return GLib.SOURCE_REMOVE;
      });
    }

    // Clicking into another row moves the tab's focus there.
    _onFocusEntered(row) {
      const index = this._rows.indexOf(row);
      if (index < 0 || index === this._focusedRow) return;
      this._setFocusedRow(index);
      this.emit('changed');
      this.emit('title-changed');
    }

    _focusVertical(delta) {
      const targetIndex = this._focusedRow + delta;
      if (targetIndex < 0 || targetIndex >= this._rows.length) return;
      const source = this._rows[this._focusedRow];
      const target = this._rows[targetIndex];
      const width = this.get_width();
      const sourceSlots = Layout.allocate(source.fractions, width, Layout.HANDLE_PX);
      const targetSlots = Layout.allocate(target.fractions, width, Layout.HANDLE_PX);
      const index = Layout.nearestIndex(sourceSlots, source.focusedIndex, targetSlots);
      this._setFocusedRow(targetIndex);
      target.focusIndex(index);
    }

    _positionOf(layout, column) {
      for (let row = 0; row < layout.length; row++) {
        const index = layout[row].indexOf(column);
        if (index >= 0) return { row, column: index };
      }
      return null;
    }

    // Swaps live terminal a (dragged, in rowA) with b (target, in rowB) in
    // one synchronous block. When it throws, moveTerminal() restores both
    // rows with _restoreRows().
    _swapAcrossRows(rowA, a, rowB, b) {
      const root = this.get_root();
      const focus = root?.get_focus?.() ?? null;
      // Clearing focus stops GTK's deferred focus move, so the final grab
      // delivers a real focus-in.
      if (focus && (focus === a || focus === b || focus.is_ancestor(a) || focus.is_ancestor(b))) root.set_focus(null);
      const i = rowA.takeColumn(a);
      const j = rowB.takeColumn(b);
      rowA.putColumn(b, i);
      rowB.putColumn(a, j);
      for (const row of [rowA, rowB]) {
        if (row.fractions.length !== row.columns.length) throw new Error('gut: row fractions out of sync after a move');
      }
      this._setFocusedRow(this._rows.indexOf(rowB));
      rowB.focusIndex(j);
    }

    // Undoes a failed cross-row move. It never throws: when the restore
    // itself fails, it settles the rows and focuses the focused row, so a
    // second fault cannot escape moveTerminal() or a drop's idle callback.
    _undoFailedMove(arrangements, focusedRow, focusedColumn) {
      try {
        this._restoreRows(arrangements);
        this._restoreFocus(focusedRow, focusedColumn);
        return;
      } catch (e) {
        console.warn(`gut: could not restore rows after a failed move: ${e.message}`);
      }
      try {
        this._settleRows(arrangements);
        this._focusRow(this._focusedRow);
      } catch (e) {
        console.warn(`gut: could not settle rows after a failed move: ${e.message}`);
      }
    }

    // Puts each [row, columns] pair back to the columns the row held before
    // a failed move, in the same order. A moved column is first taken out of
    // whichever row it landed in, then put back at its old index. A column
    // that cannot be put back is left to _settleRows().
    _restoreRows(arrangements) {
      for (const [row, columns] of arrangements) {
        for (const column of row.columns) {
          if (!columns.includes(column)) row.takeColumn(column);
        }
      }
      for (const [row, columns] of arrangements) {
        columns.forEach((column, index) => {
          if (row.columns.includes(column)) return;
          try {
            this._putBack(row, column, index);
          } catch (e) {
            console.warn(`gut: could not put back a moved terminal: ${e.message}`);
          }
        });
      }
      this._settleRows(arrangements);
    }

    // putColumn() refuses a column that still has a parent, which a take
    // that stopped before unparenting leaves behind, so that column is
    // unparented and put back once more.
    _putBack(row, column, index) {
      try {
        row.putColumn(column, index);
      } catch (e) {
        if (column.get_parent() === null || row.columns.includes(column)) throw e;
        column.unparent();
        row.putColumn(column, index);
      }
    }

    // Leaves the rows of a failed move consistent, whatever state it stopped
    // in. A moved terminal no row lists is unparented and terminated, and a
    // listed terminal its row does not parent is removed. A row whose
    // fractions no longer match its terminals is removed when it has none
    // left, the way removeColumn() empties a row. Otherwise it is equalized,
    // because it cannot tell which slot the lost terminal held.
    _settleRows(arrangements) {
      const rows = arrangements.map(([row]) => row);
      const listed = rows.flatMap(row => row.columns);
      for (const [, columns] of arrangements) {
        for (const column of columns) {
          if (listed.includes(column)) continue;
          if (column.get_parent() !== null) column.unparent();
          column.terminate();
        }
      }
      for (const row of rows) {
        for (const column of row.columns) {
          if (column.get_parent() !== row) row.removeColumn(column);
        }
        if (!this._rows.includes(row) || row.fractions.length === row.columns.length) continue;
        if (row.columns.length === 0) {
          this._removeRow(row);
        } else {
          row.equalize();
          row.focusIndex(row.focusedIndex);
        }
      }
    }

    // Gives the tab's focus back to the row and terminal that had it before
    // a failed move, including keyboard focus.
    _restoreFocus(row, column) {
      const rowIndex = this._rows.indexOf(row);
      if (rowIndex < 0) return;
      this._setFocusedRow(rowIndex);
      const index = row.columns.indexOf(column);
      row.focusIndex(index < 0 ? row.focusedIndex : index);
    }

    _cancelDrag() {
      if (this._dragDivider < 0 && this._dragStart === null) return;
      this._dragDivider = -1;
      this._dragStart = null;
      this._dragGesture.reset();
    }

    _syncChildren() {
      this._cancelDrag();
      const wanted = Math.max(0, this._rows.length - 1);
      while (this._handles.length < wanted) {
        const handle = new Gtk.Box({
          css_classes: ['gut-row-handle'],
          cursor: Gdk.Cursor.new_from_name('row-resize', null),
        });
        handle.set_parent(this);
        this._handles.push(handle);
      }
      while (this._handles.length > wanted) this._handles.pop().unparent();
      this._rows.forEach((row, i) => {
        row.insert_before(this, null);
        if (i < this._handles.length) this._handles[i].insert_before(this, null);
      });
      this.queue_allocate();
    }

    // The largest minimum height over every terminal in the stack.
    _rowMinPx() {
      return Math.max(0, ...this.columns.map(column => column.minHeightPx()));
    }

    _resizeFrom(start, divider, deltaPx) {
      const n = this._rows.length;
      const height = this.get_height();
      const usableHeight = Math.max(1, height - Layout.HANDLE_PX * (n - 1));
      const minFraction = Layout.minFraction(height, this._rowMinPx(), Layout.HANDLE_PX, n);
      this._fractions = Layout.resizeDivider(start, divider, deltaPx / usableHeight, minFraction);
      this.queue_allocate();
    }

    // Exactly the handle, with no fuzz, so a press on a title bar next to it
    // never starts a row resize.
    _dividerAt(y) {
      for (let i = 0; i < this._slots.length - 1; i++) {
        const end = this._slots[i].x + this._slots[i].width;
        if (y >= end && y < end + Layout.HANDLE_PX) return i;
      }
      return -1;
    }

    // A vertical minimum of 0 keeps rows from raising the window's minimum
    // height above the height the extension sets.
    vfunc_measure(orientation, _forSize) {
      let min = 0;
      let nat = 0;
      for (let child = this.get_first_child(); child; child = child.get_next_sibling()) {
        const [childMin, childNat] = child.measure(orientation, -1);
        if (orientation === Gtk.Orientation.VERTICAL) {
          nat += childNat;
        } else {
          min = Math.max(min, childMin);
          nat = Math.max(nat, childNat);
        }
      }
      return [min, nat, -1, -1];
    }

    vfunc_size_allocate(width, height, _baseline) {
      this._slots = Layout.allocate(this._fractions, height, Layout.HANDLE_PX);
      // Iterate the attached rows, not the slots, so stale fractions never
      // index past the current children (see ColumnContainer).
      this._rows.forEach((row, i) => {
        const slot = this._slots[i];
        if (!slot) return;
        row.allocate(width, slot.width, -1, translateY(slot.x));
        if (i < this._handles.length)
          this._handles[i].allocate(width, Layout.HANDLE_PX, -1, translateY(slot.x + slot.width));
      });
    }
  }
);
