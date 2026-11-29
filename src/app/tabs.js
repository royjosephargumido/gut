// Tabs, each holding one RowStack, on top of Adw.TabView.
import Adw from 'gi://Adw?version=1';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import { SESSION_VERSION } from '../common/session.js';
import { RowStack } from './rowStack.js';

// At most one automatic fresh tab per interval, so a tab whose shell keeps
// dying cannot spin through tabs as fast as it can spawn them.
const FRESH_TAB_INTERVAL_MS = 2000;

export const TabManager = GObject.registerClass(
  {
    GTypeName: 'GutTabManager',
    Signals: {
      changed: {},
      'last-tab-closed': {},
      'spawn-failed': { param_types: [GObject.TYPE_STRING] },
    },
  },
  class TabManager extends GObject.Object {
    constructor({
      createColumn,
      confirm = () => Promise.resolve(true),
      home = GLib.get_home_dir(),
      getDropBehavior = () => 'swap',
    }) {
      super();
      this._createColumn = createColumn;
      this._confirm = confirm;
      this._home = home;
      this._getDropBehavior = getDropBehavior;
      // Records the terminal being dragged, for every tab, because gjs
      // cannot read a drag payload back.
      this.dragState = { source: null };
      this._closedPages = new WeakSet();
      this._stackHandlers = new Map();
      this._lastFreshTabTime = null;
      this._freshTabSourceId = 0;

      this.view = new Adw.TabView({ hexpand: true, vexpand: true });
      this.view.connect('notify::selected-page', () => {
        this.focusedStack?.focusedColumn?.grabTerminalFocus();
        this.emit('changed');
      });
      this.view.connect('page-reordered', () => this.emit('changed'));
      this.view.connect('close-page', (_view, page) => {
        const stack = page.child;
        if (!stack.anyForegroundJob()) {
          this._finishClose(page, true);
        } else {
          // Two-argument .then(onOk, onError), not .then(onOk).catch(onError):
          // onError must fire only when confirm() itself fails, never
          // when onOk (_finishClose(page, true)) throws. A chained
          // .catch() would also swallow that case and call
          // _finishClose a second time, tripping Adwaita's
          // close_page_finish/page-ownership assertions. Starting from
          // Promise.resolve().then(...) turns a synchronous throw from
          // a buggy confirm() into a rejection here too, instead of it
          // escaping this GObject signal handler.
          Promise.resolve()
            .then(() => this._confirm('Close tab?'))
            .then(
              confirmed => this._finishClose(page, confirmed),
              error => {
                console.warn('gut: close-tab confirmation failed:', error);
                this._finishClose(page, false);
              }
            );
        }
        return true;
      });
      this.view.connect('notify::n-pages', () => {
        if (this.view.n_pages !== 0) return;
        this.emit('last-tab-closed');
        this._scheduleFreshTab();
      });
    }

    // Runs from the main loop, after 'last-tab-closed' handlers, and waits
    // out the rest of FRESH_TAB_INTERVAL_MS since the previous fresh tab.
    _scheduleFreshTab() {
      if (this._freshTabSourceId) return;
      const sinceLastMs =
        this._lastFreshTabTime === null ? Infinity : (GLib.get_monotonic_time() - this._lastFreshTabTime) / 1000;
      const delayMs = Math.max(0, Math.ceil(FRESH_TAB_INTERVAL_MS - sinceLastMs));
      this._freshTabSourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
        this._freshTabSourceId = 0;
        if (this.view.n_pages === 0) {
          this._lastFreshTabTime = GLib.get_monotonic_time();
          this.newTab(this._home);
        }
        return GLib.SOURCE_REMOVE;
      });
    }

    get stacks() {
      return Array.from({ length: this.view.n_pages }, (_, i) => this.view.get_nth_page(i).child);
    }

    get focusedStack() {
      return this.view.selected_page?.child ?? null;
    }

    get selectedIndex() {
      const page = this.view.selected_page;
      return page ? this.view.get_page_position(page) : -1;
    }

    restore(state) {
      if (this.view.n_pages !== 0) throw new Error('gut: restore() needs a TabManager without tabs');
      const stacks = state.tabs.map(tab => {
        const stack = this._addStack();
        stack.restore(tab.rows, tab.focusedRow);
        return stack;
      });
      this.view.set_selected_page(this.view.get_page(stacks[state.activeTab]));
    }

    newTab(cwd = this.focusedStack?.focusedColumn?.getCwd() ?? this._home) {
      const stack = this._addStack();
      stack.restore([{ fraction: 1, focusedColumn: 0, columns: [{ cwd, fraction: 1 }] }], 0);
      this.view.set_selected_page(this.view.get_page(stack));
      this.emit('changed');
      return stack;
    }

    closeTab(stack = this.focusedStack) {
      if (stack) this.view.close_page(this.view.get_page(stack));
    }

    // The one close flow for the close-column action and a terminal's close
    // button. The column may have exited while the question was open, so it
    // is looked up again afterwards.
    async closeColumn(column, heading = 'Close column?') {
      if (column.hasForegroundJob() && !(await this._confirm(heading))) return;
      this.stacks.find(stack => stack.columns.includes(column))?.removeColumn(column);
    }

    async closeFocusedColumn() {
      const column = this.focusedStack?.focusedColumn;
      if (column) await this.closeColumn(column, 'Close column?');
    }

    nextTab() {
      this._selectOffset(1);
    }

    prevTab() {
      this._selectOffset(-1);
    }

    gotoTab(position) {
      if (position >= 1 && position <= this.view.n_pages)
        this.view.set_selected_page(this.view.get_nth_page(position - 1));
    }

    allColumns() {
      return this.stacks.flatMap(stack => stack.columns);
    }

    toSessionState() {
      return {
        version: SESSION_VERSION,
        activeTab: Math.max(0, this.selectedIndex),
        tabs: this.stacks.map(stack => stack.toSessionTab()),
      };
    }

    _addStack() {
      const stack = new RowStack({
        createColumn: this._createColumn,
        home: this._home,
        dragState: this.dragState,
        getDropBehavior: this._getDropBehavior,
      });
      const page = this.view.append(stack);
      const updateTitle = () => {
        page.title = stack.getTabTitle();
      };
      this._stackHandlers.set(stack, [
        stack.connect('title-changed', updateTitle),
        stack.connect('changed', () => this.emit('changed')),
        stack.connect('spawn-failed', (_stack, message) => this.emit('spawn-failed', message)),
        stack.connect('close-requested', (_stack, column) => {
          this.closeColumn(column, 'Close terminal?').catch(error => {
            console.warn('gut: close terminal failed:', error);
          });
        }),
        // Never re-close a page that is already gone, which Adw.TabView
        // asserts on. _finishClose disconnects these handlers and
        // destroyAll() silences the columns, so this is a second guard.
        stack.connect('empty', () => {
          if (!this._closedPages.has(page)) this.view.close_page(page);
        }),
      ]);
      return stack;
    }

    _disconnectStack(stack) {
      for (const id of this._stackHandlers.get(stack) ?? []) stack.disconnect(id);
      this._stackHandlers.delete(stack);
    }

    _finishClose(page, confirmed) {
      const stack = page.child;
      // A tab whose last column exited while its confirmation was pending
      // closes even on cancel: its own close_page() from 'empty' was ignored
      // because this close was already in progress.
      if (!confirmed && stack.columns.length !== 0) {
        this.view.close_page_finish(page, false);
        return;
      }
      this._closedPages.add(page);
      try {
        this._disconnectStack(stack);
        stack.destroyAll();
      } finally {
        this.view.close_page_finish(page, true);
      }
      this.emit('changed');
    }

    _selectOffset(offset) {
      const n = this.view.n_pages;
      if (n === 0) return;
      const next = (Math.max(0, this.selectedIndex) + offset + n) % n;
      this.view.set_selected_page(this.view.get_nth_page(next));
    }
  }
);
