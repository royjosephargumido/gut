import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk?version=4.0';
import Vte from 'gi://Vte?version=3.91';
import { Column } from '../../../src/app/column.js';
import {
  buildSavedCommandsPopover,
  readSavedCommands,
  writeSavedCommands,
} from '../../../src/app/savedCommandsPopover.js';
import { loadSettings } from '../../../src/app/settings.js';
import { GutWindow } from '../../../src/app/window.js';
import { assert, assertEqual, run, sleep, waitFor } from './lib/harness.js';

const BASH = ['/bin/bash', '--norc', '--noprofile'];
const app = new Adw.Application({ application_id: 'io.github.royjosephargumido.Gut.WindowTest' });
app.register(null);
const settings = loadSettings();
const ctx = { preferences: 0, hides: 0 };

function makeWindow({ standalone = false, width = 1000, height = 500 } = {}) {
  const window = new GutWindow({
    application: app,
    settings,
    standalone,
    createColumn: cwd => new Column({ cwd, shellArgv: BASH }),
    onPreferences: () => {
      ctx.preferences++;
    },
    onHide: () => {
      ctx.hides++;
    },
  });
  window.set_default_size(width, height);
  window.tabs.restore({
    version: 2,
    activeTab: 0,
    tabs: [{ focusedRow: 0, rows: [{ fraction: 1, focusedColumn: 0, columns: [{ cwd: '/tmp', fraction: 1 }] }] }],
  });
  window.present();
  return window;
}

function triggers(controller) {
  return Array.from({ length: controller.get_n_items() }, (_, i) => controller.get_item(i).trigger.to_string());
}

function terminalText(column) {
  return column.terminal.get_text_format(Vte.Format.TEXT);
}

function readClipboard(win) {
  return new Promise((resolve, reject) => {
    win.get_clipboard().read_text_async(null, (clipboard, result) => {
      try {
        resolve(clipboard.read_text_finish(result));
      } catch (e) {
        reject(e);
      }
    });
  });
}

// A drop-down window whose focused terminal has spawned and is being renamed.
async function makeRenamingWindow() {
  const win = makeWindow();
  try {
    await waitFor(() => win.get_mapped(), 'mapped');
    const column = win.tabs.focusedStack.focusedColumn;
    await waitFor(() => column.pid, 'spawned');
    column.startRename();
    await waitFor(() => win.get_focus()?.is_ancestor(column.titleEntry), 'the entry has keyboard focus');
    return { win, column };
  } catch (e) {
    win.teardown();
    throw e;
  }
}

// A teardown while the rename entry has keyboard focus logs a Gjs-CRITICAL
// at exit, which is outside these tests, so the rename ends first.
async function endRenameAndTeardown(win, column) {
  try {
    win.set_focus(null);
    await waitFor(() => !column.isRenaming, 'the rename finished');
  } finally {
    win.teardown();
  }
}

run([
  [
    'the saved commands popover adds, edits, and deletes entries in settings',
    () => {
      settings.reset('saved-commands');
      const ui = buildSavedCommandsPopover(settings);
      const host = new Gtk.Window({ child: new Gtk.MenuButton({ popover: ui.popover }) });
      const names = () => readSavedCommands(settings).map(e => `${e.name}=${e.command}`);
      try {
        assertEqual(ui.saveButton.sensitive, false, 'Add is off with no command');
        ui.nameEntry.text = 'Dev';
        ui.commandEntry.text = 'clear && bun run dev';
        ui.saveButton.emit('clicked');
        ui.commandEntry.text = 'bun test';
        ui.commandEntry.emit('activate');
        assertEqual(names(), ['Dev=clear && bun run dev', 'bun test=bun test'], 'two entries added');
        assertEqual(ui.list.observe_children().get_n_items(), 2, 'two rows shown');
        const firstRow = ui.list.get_first_child();
        const edit = firstRow.get_first_child().get_next_sibling();
        edit.emit('clicked');
        assertEqual(ui.commandEntry.text, 'clear && bun run dev', 'edit loads the command');
        assertEqual(ui.saveButton.label, 'Save', 'the button says Save while editing');
        ui.commandEntry.text = 'bun run dev';
        ui.saveButton.emit('clicked');
        assertEqual(names(), ['Dev=bun run dev', 'bun test=bun test'], 'edit replaced the first entry');
        ui.list.get_last_child().get_last_child().emit('clicked');
        assertEqual(names(), ['Dev=bun run dev'], 'delete removed the second entry');
      } finally {
        settings.reset('saved-commands');
        host.destroy();
      }
    },
  ],
  [
    'a terminal script box lists saved commands and picking one copies it',
    async () => {
      settings.reset('saved-commands');
      writeSavedCommands(settings, [{ name: 'Dev', command: 'bun run dev' }]);
      const column = new Column({ cwd: '/tmp', shellArgv: BASH, savedCommands: () => readSavedCommands(settings) });
      const win = new Gtk.Window({ child: column, default_width: 600, default_height: 300 });
      win.present();
      try {
        await waitFor(() => column.commandButton.get_mapped(), 'mapped');
        column.commandButton.popup();
        await waitFor(() => column.commandButton.popover.visible, 'script box open');
        assertEqual(column.savedCommandsHeading.visible, true, 'heading shown');
        const pick = column.savedCommandsList.get_first_child();
        assertEqual(pick.tooltip_text, 'bun run dev', 'the pick shows its command');
        pick.emit('clicked');
        await waitFor(() => !column.commandButton.popover.visible, 'script box closed');
        assertEqual(column.command, 'bun run dev', 'picking copied the command');
        writeSavedCommands(settings, [{ name: 'Dev', command: 'changed' }]);
        assertEqual(column.command, 'bun run dev', 'editing the saved command leaves the copy alone');
      } finally {
        settings.reset('saved-commands');
        win.destroy();
      }
    },
  ],
  [
    'drop-down window has tab bar content, resize strip and styling',
    async () => {
      ctx.win = makeWindow();
      await waitFor(() => ctx.win.get_mapped(), 'mapped');
      assert(ctx.win.has_css_class('gut-dropdown'), 'gut-dropdown class');
      assert(ctx.win.resizeStrip?.has_css_class('gut-resize-strip'), 'resize strip');
      assertEqual(ctx.win.tabs.view.n_pages, 1, 'one tab');
    },
  ],
  [
    'the resize strip sits on the inner edge for each window position',
    async () => {
      const win = makeWindow();
      const placements = [
        ['bottom', Gdk.SurfaceEdge.NORTH, Gtk.Orientation.VERTICAL, 'first', 'ns-resize'],
        ['left', Gdk.SurfaceEdge.EAST, Gtk.Orientation.HORIZONTAL, 'last', 'ew-resize'],
        ['right', Gdk.SurfaceEdge.WEST, Gtk.Orientation.HORIZONTAL, 'first', 'ew-resize'],
        ['top', Gdk.SurfaceEdge.SOUTH, Gtk.Orientation.VERTICAL, 'last', 'ns-resize'],
      ];
      try {
        settings.reset('window-position');
        await waitFor(() => win.get_mapped(), 'mapped');
        const strip = win.resizeStrip;
        const box = strip.get_parent();
        assertEqual(win.resizeEdge, Gdk.SurfaceEdge.SOUTH, 'the default top position drags the south edge');
        assertEqual(box.get_last_child(), strip, 'the default strip is the last child');
        for (const [position, edge, orientation, place, cursor] of placements) {
          settings.set_string('window-position', position);
          await waitFor(() => win.resizeEdge === edge, `${position}: resize edge`);
          assertEqual(box.orientation, orientation, `${position}: outer box orientation`);
          // Walked, because observe_children() counts a first child moved to the end twice (GTK 4.22).
          let children = 0;
          for (let child = box.get_first_child(); child; child = child.get_next_sibling()) children++;
          assertEqual(children, 2, `${position}: the outer box holds the content and the strip`);
          assert(
            (place === 'first' ? box.get_first_child() : box.get_last_child()) === strip,
            `${position}: the strip is the ${place} child`
          );
          assertEqual(strip.cursor.name, cursor, `${position}: cursor`);
          const vertical = orientation === Gtk.Orientation.VERTICAL;
          // Six pixels thick across the window, and as long as the box along it.
          const sizes = () => `${strip.get_width()}x${strip.get_height()} in ${box.get_width()}x${box.get_height()}`;
          try {
            await waitFor(
              () =>
                vertical
                  ? strip.get_height() === 6 && strip.get_width() === box.get_width()
                  : strip.get_width() === 6 && strip.get_height() === box.get_height(),
              `${position}: a 6 px strip spanning the box`
            );
          } catch (e) {
            throw new Error(`${e.message}: ${sizes()}`, { cause: e });
          }
        }
      } finally {
        settings.reset('window-position');
        win.teardown();
      }
    },
  ],
  [
    'no point of a tab reaches its own close button',
    async () => {
      const tabBar = ctx.win.tabBar;
      const closeButtons = () => {
        const found = [];
        const walk = widget => {
          if (widget.has_css_class('tab-close-button')) found.push(widget);
          for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) walk(child);
        };
        walk(tabBar);
        return found;
      };
      // An empty list would mean libadwaita renamed the class and gut's
      // style rule no longer hides the button.
      await waitFor(
        () => closeButtons().some(button => button.get_parent().get_width() > 0),
        'a tab close button allocated'
      );
      for (const button of closeButtons()) {
        const tab = button.get_parent();
        const [ok, origin] = tab.compute_point(tabBar, new Graphene.Point({ x: 0, y: 0 }));
        assert(ok, 'tab position in the tab bar');
        let hits = 0;
        for (let x = 0; x <= tab.get_width(); x += 0.5) {
          for (let y = 0; y <= tab.get_height(); y += 0.5) {
            const picked = tabBar.pick(origin.x + x, origin.y + y, Gtk.PickFlags.DEFAULT);
            if (picked !== null && (picked === button || picked.is_ancestor(button))) hits++;
          }
        }
        assertEqual(hits, 0, 'points of the tab that reach its close button');
        assertEqual(button.can_focus, false, 'the close button takes no keyboard focus');
      }
    },
  ],
  [
    'the toolbar sits at the end of the tab bar with five buttons in order',
    () => {
      const box = ctx.win.tabBar.end_action_widget;
      const { savedCommands, addColumn, addRow, pin, hide } = ctx.win.toolbar;
      const buttons = [savedCommands, addColumn, addRow, pin, hide];
      assert(box === addColumn.get_parent(), 'the toolbar box is the end action widget');
      const children = [];
      for (let child = box.get_first_child(); child; child = child.get_next_sibling()) children.push(child);
      assertEqual(children.length, 5, 'child count');
      assert(
        children.every((child, i) => child === buttons[i]),
        'children in order'
      );
      assertEqual(box.spacing, 2, 'spacing');
      assertEqual(box.margin_end, 4, 'margin end');
      assertEqual(
        buttons.map(button => button.icon_name),
        [
          'gut-script-symbolic',
          'view-dual-symbolic',
          'view-dual-symbolic',
          'view-pin-symbolic',
          'window-close-symbolic',
        ],
        'icons'
      );
      assertEqual(
        buttons.map(button => button.tooltip_text),
        ['Saved commands', 'Add column', 'Add row', 'Keep gut open when it loses focus', 'Hide'],
        'tooltips'
      );
      assert(savedCommands instanceof Gtk.MenuButton, 'saved commands is a menu button');
      assert(
        Gtk.IconTheme.get_for_display(savedCommands.get_display()).has_icon('gut-script-symbolic'),
        'the script icon is found'
      );
      assert(pin instanceof Gtk.ToggleButton, 'pin is a toggle button');
      for (const button of buttons) {
        assert(button.has_css_class('flat'), `${button.tooltip_text} is flat`);
        // A MenuButton carries the image-button class on its inner button.
        const styled = button instanceof Gtk.MenuButton ? button.get_first_child() : button;
        assert(styled.has_css_class('image-button'), `${button.tooltip_text} is an image button`);
        assertEqual(button.valign, Gtk.Align.CENTER, `${button.tooltip_text} valign`);
        assertEqual(button.focus_on_click, false, `${button.tooltip_text} focus on click`);
      }
      assert(addRow.has_css_class('gut-add-row'), 'add row class');
    },
  ],
  [
    'shortcut controller has one shortcut per default accelerator',
    () => {
      const list = triggers(ctx.win.shortcutController);
      assertEqual(list.length, 26, 'count');
      assert(list.includes('<Alt>d'), `has <Alt>d in ${list}`);
      // Gtk.ShortcutTrigger.to_string() always orders Shift before Alt,
      // regardless of the order the accelerator string was parsed in
      // (verified empirically), so the new-row default '<Alt><Shift>d'
      // renders as '<Shift><Alt>d' here.
      assert(list.includes('<Shift><Alt>d'), `has <Shift><Alt>d in ${list}`);
      assert(list.includes('<Alt>k'), `has <Alt>k in ${list}`);
      assert(list.includes('<Alt>j'), `has <Alt>j in ${list}`);
      assertEqual(ctx.win.shortcutController.propagation_phase, Gtk.PropagationPhase.CAPTURE, 'capture phase');
    },
  ],
  [
    'activating a shortcut runs its action',
    () => {
      const controller = ctx.win.shortcutController;
      const index = triggers(controller).indexOf('<Alt>d');
      controller.get_item(index).action.activate(Gtk.ShortcutActionFlags.NONE, ctx.win, null);
      assertEqual(ctx.win.tabs.focusedStack.columns.length, 2, 'new column');
      ctx.win.activateAction('preferences');
      assertEqual(ctx.preferences, 1, 'preferences callback');
    },
  ],
  [
    'changing a shortcut setting rebuilds the controller',
    async () => {
      settings.set_strv('shortcut-new-column', ['<Alt>x']);
      await waitFor(() => triggers(ctx.win.shortcutController).includes('<Alt>x'), 'rebuilt');
      assert(!triggers(ctx.win.shortcutController).includes('<Alt>d'), 'old binding gone');
      settings.reset('shortcut-new-column');
      await waitFor(() => triggers(ctx.win.shortcutController).includes('<Alt>d'), 'restored');
    },
  ],
  [
    'column and tab actions route to the tab manager',
    () => {
      const stack = ctx.win.tabs.focusedStack;
      ctx.win.activateAction('focus-left');
      assertEqual(stack.focusedRow.focusedIndex, 0, 'focus-left');
      ctx.win.activateAction('move-column-right');
      assertEqual(stack.focusedRow.focusedIndex, 1, 'move-column-right');
      ctx.win.activateAction('equalize-columns');
      assertEqual(stack.focusedRow.fractions, [0.5, 0.5], 'equalize');
      ctx.win.activateAction('new-tab');
      assertEqual(ctx.win.tabs.view.n_pages, 2, 'new-tab');
      ctx.win.activateAction('goto-tab-1');
      assertEqual(ctx.win.tabs.selectedIndex, 0, 'goto-tab-1');
      ctx.win.activateAction('next-tab');
      assertEqual(ctx.win.tabs.selectedIndex, 1, 'next-tab');
      ctx.win.activateAction('prev-tab');
      assertEqual(ctx.win.tabs.selectedIndex, 0, 'prev-tab');
    },
  ],
  [
    'close-column asks through an AlertDialog when a job runs',
    async () => {
      const stack = ctx.win.tabs.focusedStack;
      const column = stack.focusedColumn;
      await waitFor(() => column.pid, 'spawned');
      column.feedInput('sleep 5\n');
      await waitFor(() => column.hasForegroundJob(), 'busy');
      ctx.win.activateAction('close-column');
      await waitFor(() => ctx.win.activeDialog, 'dialog shown');
      assertEqual(ctx.win.activeDialog.heading, 'Close column?', 'heading');
      // AdwAlertDialog has no public .response() method (only the
      // deprecated AdwMessageDialog does); .close() drives the real
      // close-attempt path, which for an AlertDialog fires 'response' with
      // close_response ('cancel') AND synchronously dismisses the dialog -
      // confirmed empirically: win.visible_dialog is null immediately
      // after this call, with no waitFor needed.
      ctx.win.activeDialog.close();
      await waitFor(() => !ctx.win.activeDialog, 'dialog closed');
      assertEqual(ctx.win.visible_dialog, null, 'dialog actually dismissed');
      await sleep(50);
      assertEqual(stack.columns.length, 2, 'kept');
      ctx.win.activateAction('close-column');
      await waitFor(() => ctx.win.activeDialog, 'dialog shown again');
      // There is no response() to click the destructive "Close" button, so
      // drive the same signal window.js's confirm() connects to, then keep
      // a reference and force_close() it: emit() alone only runs the JS
      // handler (which nulls activeDialog) and, confirmed empirically,
      // leaves the dialog visibly open (win.visible_dialog still set) -
      // force_close() is what actually dismisses it, synchronously.
      const dialog = ctx.win.activeDialog;
      dialog.emit('response', 'close');
      dialog.force_close();
      assertEqual(ctx.win.visible_dialog, null, 'dialog actually dismissed');
      await waitFor(() => stack.columns.length === 1, 'closed');
    },
  ],
  [
    'spawn failures show a toast',
    () => {
      ctx.win.tabs.emit('spawn-failed', 'boom');
      assertEqual(ctx.win.lastToast, 'Could not start shell', 'toast');
      ctx.win.teardown();
    },
  ],
  [
    'a rejected close-column confirmation keeps the terminal open without an unhandled rejection',
    async () => {
      const win = makeWindow();
      try {
        const column = win.tabs.focusedStack.focusedColumn;
        await waitFor(() => column.pid, 'spawned');
        column.feedInput('sleep 30\n');
        await waitFor(() => column.hasForegroundJob(), 'busy');
        let asked = 0;
        win.confirm = () => {
          asked++;
          return Promise.reject(new Error('dialog broke'));
        };
        win.activateAction('close-column');
        await waitFor(() => asked === 1, 'confirmation asked');
        // gjs reports an unhandled rejection after the job queue drains,
        // and the smoke stderr gate fails this file on that report.
        await sleep(200);
        assert(win.tabs.focusedStack.columns.includes(column), 'the terminal stays open');
      } finally {
        win.teardown();
      }
    },
  ],
  [
    'new-column shows a toast when there is no room',
    async () => {
      const win = makeWindow({ width: 300 });
      await waitFor(() => win.tabs.focusedStack.get_width() > 0, 'allocated');
      win.activateAction('new-column');
      assertEqual(win.lastToast, 'Not enough room', 'toast');
      assertEqual(win.tabs.focusedStack.columns.length, 1, 'unchanged');
      win.teardown();
    },
  ],
  [
    'new-row, focus-up, focus-down, and equalize act on rows',
    async () => {
      const win = makeWindow();
      try {
        await waitFor(() => win.get_mapped(), 'mapped');
        const stack = win.tabs.focusedStack;
        await waitFor(() => stack.focusedColumn.pid, 'first spawned');
        win.activateAction('new-row');
        assertEqual(stack.rows.length, 2, 'row added');
        assertEqual(stack.focusedRowIndex, 1, 'focus moved to new row');
        await waitFor(() => stack.columns.every(column => column.pid), 'every pid');
        win.activateAction('focus-up');
        assertEqual(stack.focusedRowIndex, 0, 'focus-up');
        win.activateAction('focus-down');
        assertEqual(stack.focusedRowIndex, 1, 'focus-down');
        stack.rows[0].insertColumn();
        assertEqual(stack.rows[0].columns.length, 2, 'row 0 has 2 columns');
        stack.rows[0].resizeDivider(0, 60);
        assert(
          JSON.stringify(stack.rows[0].fractions) !== JSON.stringify([0.5, 0.5]),
          `resized away from equal: ${stack.rows[0].fractions}`
        );
        win.activateAction('equalize-columns');
        assertEqual(stack.rows[0].fractions, [0.5, 0.5], 'equalized');
      } finally {
        win.teardown();
      }
    },
  ],
  [
    'new-row shows a toast when there is no room',
    async () => {
      const win = makeWindow({ height: 200 });
      await waitFor(
        () =>
          win.tabs.focusedStack.get_height() > 0 && win.tabs.focusedStack.focusedColumn.terminal.get_char_height() > 0,
        'allocated'
      );
      win.activateAction('new-row');
      assertEqual(win.lastToast, 'Not enough room', 'toast');
      assertEqual(win.tabs.focusedStack.rows.length, 1, 'unchanged');
      win.teardown();
    },
  ],
  [
    'toolbar buttons add a column, add a row, and hide',
    async () => {
      const win = makeWindow();
      try {
        await waitFor(() => win.get_mapped(), 'mapped');
        await waitFor(() => win.tabs.focusedStack.focusedColumn.pid, 'first spawned');
        const click = button => {
          assertEqual(button.sensitive, true, `${button.tooltip_text} sensitive`);
          assertEqual(button.visible, true, `${button.tooltip_text} visible`);
          button.emit('clicked');
        };
        click(win.toolbar.addColumn);
        assertEqual(win.tabs.focusedStack.focusedRow.columns.length, 2, 'column added');
        click(win.toolbar.addRow);
        assertEqual(win.tabs.focusedStack.rows.length, 2, 'row added');
        const hides = ctx.hides;
        click(win.toolbar.hide);
        assertEqual(ctx.hides, hides + 1, 'onHide called');
        assertEqual(win.tabs.view.n_pages, 1, 'tab kept');
      } finally {
        win.teardown();
      }
    },
  ],
  [
    'the pin is the inverted hide-on-focus-loss key',
    () => {
      const win = makeWindow();
      const pin = win.toolbar.pin;
      try {
        settings.reset('hide-on-focus-loss');
        assertEqual(pin.active, false, 'default is not pinned');
        pin.active = true;
        assertEqual(settings.get_boolean('hide-on-focus-loss'), false, 'pinning writes false');
        settings.set_boolean('hide-on-focus-loss', true);
        assertEqual(pin.active, false, 'key true unpins');
        settings.set_boolean('hide-on-focus-loss', false);
        assertEqual(pin.active, true, 'key false pins');
        settings.reset('hide-on-focus-loss');
        assertEqual(pin.active, false, 'reset unpins');
      } finally {
        win.teardown();
      }
    },
  ],
  [
    'teardown unbinds the pin',
    () => {
      settings.reset('hide-on-focus-loss');
      const win = makeWindow();
      const pin = win.toolbar.pin;
      win.teardown();
      settings.set_boolean('hide-on-focus-loss', false);
      assertEqual(pin.active, false, 'an unbound pin does not follow the key');
      settings.reset('hide-on-focus-loss');
    },
  ],
  [
    'paste goes into the terminal when no rename is in progress',
    async () => {
      const win = makeWindow();
      try {
        await waitFor(() => win.get_mapped(), 'mapped');
        const column = win.tabs.focusedStack.focusedColumn;
        await waitFor(() => column.pid, 'spawned');
        await waitFor(() => win.get_focus() === column.terminal, 'the terminal has keyboard focus');
        const marker = 'gut-terminal-paste-marker';
        win.get_clipboard().set(marker);
        win.activateAction('paste');
        await waitFor(() => terminalText(column).includes(marker), 'the marker reaches the terminal');
      } finally {
        win.teardown();
      }
    },
  ],
  [
    'paste while renaming goes into the rename entry, not the terminal',
    async () => {
      const { win, column } = await makeRenamingWindow();
      try {
        const marker = 'gut-entry-paste-marker';
        win.get_clipboard().set(marker);
        win.activateAction('paste');
        // The prefilled title is selected, so the paste replaces it.
        await waitFor(() => column.titleEntry.text === marker, 'the marker reaches the entry');
        await sleep(300);
        assert(!terminalText(column).includes(marker), 'the marker does not reach the terminal');
      } finally {
        await endRenameAndTeardown(win, column);
      }
    },
  ],
  [
    'copy while renaming copies the entry selection, not the terminal selection',
    async () => {
      const { win, column } = await makeRenamingWindow();
      try {
        column.titleEntry.text = 'gut-entry-copy-marker';
        column.titleEntry.select_region(0, -1);
        win.get_clipboard().set('before');
        win.activateAction('copy');
        assertEqual(await readClipboard(win), 'gut-entry-copy-marker', 'the clipboard holds the entry selection');
      } finally {
        await endRenameAndTeardown(win, column);
      }
    },
  ],
  [
    'standalone window has a header bar and no resize strip',
    async () => {
      const win = makeWindow({ standalone: true });
      await waitFor(() => win.get_mapped(), 'mapped');
      assertEqual(win.resizeStrip, null, 'no strip');
      assert(!win.has_css_class('gut-dropdown'), 'no dropdown class');
      assertEqual(win.toolbar.pin.visible, false, 'pin hidden');
      assertEqual(win.toolbar.hide.visible, false, 'hide hidden');
      assertEqual(win.toolbar.addColumn.visible, true, 'add column shown');
      assertEqual(win.toolbar.addRow.visible, true, 'add row shown');
      win.teardown();
    },
  ],
]);
