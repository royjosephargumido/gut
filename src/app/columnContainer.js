// Lays out one row's terminals side by side with draggable handles between them.

import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk';
import Gtk from 'gi://Gtk?version=4.0';

import * as Layout from '../common/columnLayout.js';

function translateX(x) {
  return Gsk.Transform.new().translate(new Graphene.Point({ x, y: 0 }));
}

export const ColumnContainer = GObject.registerClass(
  {
    GTypeName: 'GutColumnContainer',
    Signals: {
      changed: {},
      'title-changed': {},
      empty: {},
      'spawn-failed': { param_types: [GObject.TYPE_STRING] },
      'focus-entered': {},
      'close-requested': { param_types: [Gtk.Widget.$gtype] },
      // The dragged column first, the column it was dropped on second.
      'terminal-dropped': { param_types: [Gtk.Widget.$gtype, Gtk.Widget.$gtype] },
    },
  },
  class ColumnContainer extends Gtk.Widget {
    constructor({ createColumn }) {
      super({ hexpand: true, vexpand: true, css_classes: ['gut-column-container'] });
      this._createColumn = createColumn;
      this._columns = [];
      this._columnHandlers = new Map();
      this._handles = [];
      this._fractions = [];
      this._focusedIndex = 0;
      this._active = true;
      this._slots = [];
      this._dragDivider = -1;
      this._dragStart = null;

      this._dragGesture = new Gtk.GestureDrag();
      this._dragGesture.connect('drag-begin', (gesture, startX) => {
        this._dragDivider = this._dividerAt(startX);
        if (this._dragDivider < 0) {
          gesture.set_state(Gtk.EventSequenceState.DENIED);
          return;
        }
        this._dragStart = [...this._fractions];
        gesture.set_state(Gtk.EventSequenceState.CLAIMED);
      });
      this._dragGesture.connect('drag-update', (_gesture, offsetX) => {
        if (this._dragDivider >= 0 && this._dragStart && this._dragStart.length === this._fractions.length)
          this._resizeFrom(this._dragStart, this._dragDivider, offsetX);
      });
      this._dragGesture.connect('drag-end', () => {
        if (this._dragDivider >= 0) this.emit('changed');
        this._dragDivider = -1;
        this._dragStart = null;
      });
      this.add_controller(this._dragGesture);
    }

    get columns() {
      return [...this._columns];
    }

    get fractions() {
      return [...this._fractions];
    }

    get focusedIndex() {
      return this._focusedIndex;
    }

    get focusedColumn() {
      return this._columns[this._focusedIndex] ?? null;
    }

    get active() {
      return this._active;
    }

    // An inactive container (a row other than the focused one) keeps its
    // focused index but never grabs keyboard focus or shows the focused style.
    setActive(active) {
      this._active = active;
      this._columns.forEach((column, i) => {
        column.setFocusedStyle(active && i === this._focusedIndex);
      });
    }

    restore(columnSpecs, focusedColumn) {
      if (this._columns.length !== 0) throw new Error('gut: restore() needs an empty container');
      this._columns = columnSpecs.map(spec => this._makeColumn(spec));
      this._fractions = Layout.normalize(columnSpecs.map(spec => spec.fraction));
      this._syncChildren();
      this.focusIndex(focusedColumn);
    }

    insertColumn() {
      const n = this._columns.length;
      const focused = this.focusedColumn;
      const width = this.get_width();
      if (n > 0 && width > 0 && !Layout.canInsert(n, width, focused.minWidthPx(), Layout.HANDLE_PX)) return null;
      const cwd = focused ? focused.getCwd() : GLib.get_home_dir();
      const { fractions, index } =
        n === 0 ? { fractions: [1], index: 0 } : Layout.insertAfter(this._fractions, this._focusedIndex);
      const column = this._makeColumn({ cwd });
      this._columns.splice(index, 0, column);
      this._fractions = fractions;
      this._syncChildren();
      this.focusIndex(index);
      return column;
    }

    removeColumn(column) {
      const index = this._columns.indexOf(column);
      if (index < 0) return;
      const focused = this.focusedColumn;
      this._disconnectColumn(column);
      column.terminate();
      this._fractions = Layout.remove(this._fractions, index);
      this._columns.splice(index, 1);
      column.unparent();
      this._syncChildren();
      if (this._columns.length === 0) {
        this.emit('empty');
        return;
      }
      if (column === focused) {
        this.focusIndex(Math.min(index, this._columns.length - 1));
        return;
      }
      // A background column went away (typically its shell exited): keep
      // the same column focused and leave keyboard focus where it is.
      this._focusedIndex = this._columns.indexOf(focused);
      this.emit('changed');
      this.emit('title-changed');
    }

    focusIndex(index) {
      if (this._columns.length === 0) return;
      this._focusedIndex = Math.max(0, Math.min(this._columns.length - 1, index));
      this._columns.forEach((column, i) => {
        column.setFocusedStyle(this._active && i === this._focusedIndex);
      });
      if (this._active) this.focusedColumn.grabTerminalFocus();
      this.emit('changed');
      this.emit('title-changed');
    }

    focusLeft() {
      this.focusIndex(this._focusedIndex - 1);
    }

    focusRight() {
      this.focusIndex(this._focusedIndex + 1);
    }

    moveFocused(delta) {
      const from = this._focusedIndex;
      const to = from + delta;
      if (to < 0 || to >= this._columns.length) return;
      [this._columns[from], this._columns[to]] = [this._columns[to], this._columns[from]];
      this._fractions = Layout.swap(this._fractions, from, to);
      this._syncChildren();
      this.focusIndex(to);
    }

    equalize() {
      if (this._columns.length === 0) return;
      this._fractions = Layout.equal(this._columns.length);
      this.queue_allocate();
      this.emit('changed');
    }

    resizeDivider(divider, deltaPx) {
      this._resizeFrom(this._fractions, divider, deltaPx);
      this.emit('changed');
    }

    anyForegroundJob() {
      return this._columns.some(column => column.hasForegroundJob());
    }

    terminateAll() {
      for (const column of this._columns) column.terminate();
    }

    // Explicit teardown for a container that is being dropped. GJS blocks JS
    // vfuncs during garbage collection, so a dispose override could never
    // unparent the children; the owner must call this instead. Emits nothing
    // and is safe to call more than once.
    destroyAll() {
      this._cancelDrag();
      for (const column of this._columns) {
        this._disconnectColumn(column);
        column.terminate();
      }
      for (let child = this.get_first_child(); child; child = this.get_first_child()) child.unparent();
      this._columns = [];
      this._handles = [];
      this._fractions = [];
      this._slots = [];
      this._focusedIndex = 0;
    }

    toSessionRow() {
      return {
        focusedColumn: this._focusedIndex,
        columns: this._columns.map((column, i) => {
          const spec = { cwd: column.getCwd(), fraction: this._fractions[i] };
          // An unnamed column keeps the shape sessions had before names.
          if (column.customTitle !== null) spec.name = column.customTitle;
          if (column.command !== null) spec.command = column.command;
          return spec;
        }),
      };
    }

    // Detaches a live column without terminating it, for a move into another
    // container. The caller must put the column somewhere or terminate it,
    // and fixes this container's focus and fractions afterwards.
    takeColumn(column) {
      const index = this._columns.indexOf(column);
      if (index < 0) return -1;
      this._cancelDrag();
      this._disconnectColumn(column);
      this._columns.splice(index, 1);
      column.setFocusedStyle(false);
      column.unparent();
      return index;
    }

    // Adopts a live column detached by takeColumn(). Fractions stay as they
    // are, so the column takes the size of the position it lands in.
    putColumn(column, index) {
      if (column.get_parent() !== null) throw new Error('gut: putColumn() needs a detached column');
      const at = Math.max(0, Math.min(this._columns.length, index));
      this._columns.splice(at, 0, column);
      this._adoptColumn(column);
      this._syncChildren();
    }

    // Reorders columns in place: newColumns[k] = oldColumns[order[k]].
    // Fractions stay with their positions, and focus stays on its column.
    permuteColumns(order) {
      const n = this._columns.length;
      const isPermutation =
        Array.isArray(order) &&
        order.length === n &&
        new Set(order).size === n &&
        order.every(i => Number.isInteger(i) && i >= 0 && i < n);
      if (!isPermutation)
        throw new RangeError(`column order ${JSON.stringify(order)} is not a permutation of ${n} columns`);
      const focused = this.focusedColumn;
      this._columns = order.map(i => this._columns[i]);
      if (focused) this._focusedIndex = this._columns.indexOf(focused);
      this._syncChildren();
    }

    // The name is set before the column is adopted, so restoring a name
    // reaches no handler and emits nothing from the container.
    _makeColumn(spec) {
      const column = this._createColumn(spec.cwd);
      column.setCustomTitle(spec.name ?? null);
      column.setCommand(spec.command ?? null);
      this._adoptColumn(column);
      column.spawn().catch(() => {});
      return column;
    }

    _adoptColumn(column) {
      this._columnHandlers.set(column, [
        column.connect('exited', () => this.removeColumn(column)),
        column.connect('focused', () => {
          const index = this._columns.indexOf(column);
          if (index < 0) return;
          this.emit('focus-entered');
          if (index !== this._focusedIndex) this.focusIndex(index);
        }),
        column.connect('title-changed', () => {
          if (column === this.focusedColumn) this.emit('title-changed');
        }),
        column.connect('cwd-changed', () => {
          this.emit('changed');
          if (column === this.focusedColumn) this.emit('title-changed');
        }),
        // The tab title already follows through title-changed; a rename
        // only needs the session saved.
        column.connect('renamed', () => this.emit('changed')),
        column.connect('command-changed', () => this.emit('changed')),
        column.connect('spawn-failed', (_column, message) => this.emit('spawn-failed', message)),
        column.connect('close-requested', () => this.emit('close-requested', column)),
        column.connect('terminal-dropped', (_column, source) => this.emit('terminal-dropped', source, column)),
      ]);
      column.set_parent(this);
    }

    _disconnectColumn(column) {
      for (const id of this._columnHandlers.get(column) ?? []) column.disconnect(id);
      this._columnHandlers.delete(column);
    }

    _cancelDrag() {
      if (this._dragDivider < 0 && this._dragStart === null) return;
      this._dragDivider = -1;
      this._dragStart = null;
      this._dragGesture.reset();
    }

    _syncChildren() {
      this._cancelDrag();
      const wanted = Math.max(0, this._columns.length - 1);
      while (this._handles.length < wanted) {
        const handle = new Gtk.Box({
          css_classes: ['gut-column-handle'],
          cursor: Gdk.Cursor.new_from_name('col-resize', null),
        });
        handle.set_parent(this);
        this._handles.push(handle);
      }
      while (this._handles.length > wanted) this._handles.pop().unparent();
      this._columns.forEach((column, i) => {
        column.insert_before(this, null);
        if (i < this._handles.length) this._handles[i].insert_before(this, null);
      });
      this.queue_allocate();
    }

    _usableWidth() {
      return Math.max(1, this.get_width() - Layout.HANDLE_PX * (this._columns.length - 1));
    }

    _minFraction() {
      const minPx = Math.max(0, ...this._columns.map(column => column.minWidthPx()));
      return Layout.minFraction(this.get_width(), minPx, Layout.HANDLE_PX, this._columns.length);
    }

    _resizeFrom(start, divider, deltaPx) {
      this._fractions = Layout.resizeDivider(start, divider, deltaPx / this._usableWidth(), this._minFraction());
      this.queue_allocate();
    }

    _dividerAt(x) {
      for (let i = 0; i < this._slots.length - 1; i++) {
        const start = this._slots[i].x + this._slots[i].width;
        if (x >= start - 2 && x <= start + Layout.HANDLE_PX + 2) return i;
      }
      return -1;
    }

    vfunc_measure(orientation, _forSize) {
      let min = 0;
      let nat = 0;
      for (let child = this.get_first_child(); child; child = child.get_next_sibling()) {
        const [childMin, childNat] = child.measure(orientation, -1);
        if (orientation === Gtk.Orientation.HORIZONTAL) {
          min += childMin;
          nat += childNat;
        } else {
          min = Math.max(min, childMin);
          nat = Math.max(nat, childNat);
        }
      }
      return [min, nat, -1, -1];
    }

    vfunc_size_allocate(width, height, _baseline) {
      this._slots = Layout.allocate(this._fractions, width, Layout.HANDLE_PX);
      // Iterate _columns (the widgets actually attached), not _slots: a
      // slot list computed from stale fractions must never index past the
      // current children, so a mismatch is silently skipped for this pass
      // rather than throwing (see _cancelDrag, which prevents fractions
      // from going stale in the first place).
      this._columns.forEach((column, i) => {
        const slot = this._slots[i];
        if (!slot) return;
        column.allocate(slot.width, height, -1, translateX(slot.x));
        if (i < this._handles.length)
          this._handles[i].allocate(Layout.HANDLE_PX, height, -1, translateX(slot.x + slot.width));
      });
    }
  }
);
