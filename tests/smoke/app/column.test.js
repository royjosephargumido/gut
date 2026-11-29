import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';
import Vte from 'gi://Vte?version=3.91';
import { Column, shellArgvFor } from '../../../src/app/column.js';
import { TabManager } from '../../../src/app/tabs.js';
import { TITLE_BAR_PX } from '../../../src/common/columnLayout.js';
import { PALETTES } from '../../../src/common/palettes.js';
import { assert, assertEqual, run, sleep, waitFor } from './lib/harness.js';

Adw.init();
const BASH = ['/bin/bash', '--norc', '--noprofile'];
const ctx = { answers: [], asked: [] };

// Answers are booleans, shifted in the order the questions are asked.
function confirm(heading) {
  ctx.asked.push(heading);
  return Promise.resolve(ctx.answers.shift() ?? true);
}

function showInWindow(widget) {
  const win = new Gtk.Window({ default_width: 800, default_height: 400, child: widget });
  win.present();
  return win;
}

function controllerOf(widget, type, matches = () => true) {
  const controllers = widget.observe_controllers();
  for (let i = 0; i < controllers.get_n_items(); i++) {
    const controller = controllers.get_item(i);
    if (controller instanceof type && matches(controller)) return controller;
  }
  return null;
}

function barClick(column, button = Gdk.BUTTON_PRIMARY) {
  return controllerOf(column.titleBar, Gtk.GestureClick, controller => controller.button === button);
}

// GTK4 has no public way to synthesize a pointer press. A real press on a
// bar control can also reach the bar's gesture, which runs in the bubble
// phase, so this emits the bar's pressed signal at the control's center.
async function pressBarOn(column, control) {
  const { titleBar } = column;
  await waitFor(() => control.get_mapped() && control.get_width() > 0, 'control allocated');
  const center = new Graphene.Point({ x: control.get_width() / 2, y: control.get_height() / 2 });
  const [ok, point] = control.compute_point(titleBar, center);
  assert(ok, 'control point in bar coordinates');
  const click = barClick(column);
  assert(click, 'the bar has a click gesture');
  click.emit('pressed', 1, point.x, point.y);
}

async function pressBarOnCloseButton(column) {
  await pressBarOn(column, column.closeButton);
}

function entryFocused(win, column) {
  const focus = win.get_focus();
  return focus !== null && (focus === column.titleEntry || focus.is_ancestor(column.titleEntry));
}

async function startRenaming(win, column) {
  column.startRename();
  await waitFor(() => entryFocused(win, column), 'the entry has keyboard focus');
}

function pressEscape(column) {
  const key = controllerOf(column.titleEntry, Gtk.EventControllerKey);
  assert(key, 'the entry has a key controller');
  return key.emit('key-pressed', Gdk.KEY_Escape, 0, 0);
}

function menuItems(model) {
  return Array.from({ length: model.get_n_items() }, (_, i) => [
    model.get_item_attribute_value(i, 'label', null)?.unpack() ?? null,
    model.get_item_attribute_value(i, 'action', null)?.unpack() ?? null,
  ]);
}

// One tab with one row of three idle terminals, the first one focused.
function showThreeTerminals() {
  const createColumn = cwd => new Column({ cwd, shellArgv: BASH });
  const tabs = new TabManager({ createColumn, confirm, home: '/tmp' });
  const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
  box.append(tabs.view);
  const win = new Gtk.Window({ default_width: 1000, default_height: 500, child: box });
  win.present();
  tabs.restore({
    version: 2,
    activeTab: 0,
    tabs: [
      {
        focusedRow: 0,
        rows: [
          {
            fraction: 1,
            focusedColumn: 0,
            columns: [
              { cwd: '/tmp', fraction: 1 },
              { cwd: '/tmp', fraction: 1 },
              { cwd: '/tmp', fraction: 1 },
            ],
          },
        ],
      },
    ],
  });
  return { tabs, win };
}

async function spawnedColumn() {
  const column = new Column({ cwd: '/tmp', shellArgv: BASH });
  const win = showInWindow(column);
  await column.spawn();
  return { column, win };
}

function scratchFile(name) {
  const path = GLib.build_filenamev([GLib.get_tmp_dir(), `gut-smoke-${GLib.get_monotonic_time()}-${name}`]);
  GLib.unlink(path);
  return path;
}

run([
  [
    'setCommand trims the ends, keeps inner spacing, and clears on empty',
    () => {
      const column = new Column({ cwd: '/tmp', shellArgv: BASH });
      let changes = 0;
      column.connect('command-changed', () => changes++);
      column.setCommand('  echo "a  b"\n');
      assertEqual(column.command, 'echo "a  b"', 'trimmed command');
      column.setCommand('echo "a  b"');
      assertEqual(changes, 1, 'an unchanged command emits nothing');
      assert(column.commandButton.tooltip_text.includes('echo "a  b"'), 'the script tooltip shows the command');
      column.setCommand('   ');
      assertEqual(column.command, null, 'whitespace clears the command');
      assertEqual(changes, 2, 'clearing emits command-changed');
    },
  ],
  [
    'play runs the command at an idle prompt',
    async () => {
      const { column, win } = await spawnedColumn();
      try {
        const out = scratchFile('idle');
        column.setCommand(`echo ran > ${out}`);
        column.playButton.emit('clicked');
        await waitFor(() => GLib.file_test(out, GLib.FileTest.EXISTS), 'command ran');
        GLib.unlink(out);
      } finally {
        column.terminate();
        win.destroy();
      }
    },
  ],
  [
    'play stops a running program with Ctrl+C before running the command',
    async () => {
      const { column, win } = await spawnedColumn();
      try {
        const out = scratchFile('busy');
        column.feedInput('sleep 30\n');
        await waitFor(() => column.hasForegroundJob(), 'sleep running');
        column.setCommand(`echo ran > ${out}`);
        column.playButton.emit('clicked');
        await waitFor(() => GLib.file_test(out, GLib.FileTest.EXISTS), 'command ran after the program stopped');
        assert(!column.hasForegroundJob(), 'the program stopped');
        GLib.unlink(out);
      } finally {
        column.terminate();
        win.destroy();
      }
    },
  ],
  [
    'play leaves a program that ignores Ctrl+C running and skips the command',
    async () => {
      const { column, win } = await spawnedColumn();
      try {
        const out = scratchFile('stubborn');
        column.feedInput('bash -c "trap \'\' INT; sleep 30"\n');
        await waitFor(() => column.hasForegroundJob(), 'stubborn program running');
        column.setCommand(`echo ran > ${out}`);
        column.runCommand();
        await sleep(3500);
        assert(column.hasForegroundJob(), 'the program is still running');
        assert(!GLib.file_test(out, GLib.FileTest.EXISTS), 'the command never ran');
      } finally {
        column.terminate();
        win.destroy();
      }
    },
  ],
  [
    'play with no command opens the command box',
    async () => {
      const column = new Column({ cwd: '/tmp', shellArgv: BASH });
      const win = showInWindow(column);
      try {
        await waitFor(() => column.playButton.get_mapped(), 'mapped');
        column.playButton.emit('clicked');
        await waitFor(() => column.commandButton.popover.visible, 'command box open');
        column.commandEntry.text = 'echo hi';
        column.commandEntry.emit('activate');
        await waitFor(() => !column.commandButton.popover.visible, 'command box closed');
        assertEqual(column.command, 'echo hi', 'Enter saves the command');
      } finally {
        win.destroy();
      }
    },
  ],
  [
    'shellArgvFor',
    () => {
      assertEqual(shellArgvFor('', '/bin/zsh'), ['/bin/zsh'], 'env shell');
      assertEqual(shellArgvFor('   ', null), ['/bin/sh'], 'fallback');
      assertEqual(shellArgvFor("fish -l -c 'echo hi'", '/bin/zsh'), ['fish', '-l', '-c', 'echo hi'], 'parsed');
      assertEqual(
        shellArgvFor("fish -c 'echo", '/bin/zsh'),
        ["fish -c 'echo"],
        'unbalanced quote falls back to literal command instead of throwing'
      );
    },
  ],
  [
    'the title bar sits above the terminal with a title, a hidden entry, a rename button, and a trash button',
    () => {
      const column = new Column({ cwd: '/tmp', shellArgv: BASH });
      const { titleBar, titleLabel, titleEntry, renameButton, closeButton } = column;
      assert(column.get_first_child() === titleBar, 'the bar is the first child');
      assert(titleBar.has_css_class('gut-terminal-bar'), 'bar class');
      assertEqual(titleBar.height_request, TITLE_BAR_PX, 'bar height');
      assert(titleBar.get_first_child() === titleLabel, 'the label comes first');
      assert(titleLabel.get_next_sibling() === titleEntry, 'the entry follows the label');
      assert(titleEntry.get_next_sibling() === column.commandButton, 'the script button follows the entry');
      assert(
        column.commandButton.get_next_sibling() === column.playButton,
        'the play button follows the script button'
      );
      assert(column.playButton.get_next_sibling() === renameButton, 'the rename button follows the play button');
      assert(renameButton.get_next_sibling() === closeButton, 'the close button follows the rename button');
      assertEqual(titleLabel.ellipsize, Pango.EllipsizeMode.END, 'label ellipsizes at the end');
      assertEqual(titleLabel.hexpand, true, 'label expands');
      assertEqual(titleLabel.xalign, 0, 'label aligned to the start');
      assert(titleEntry instanceof Gtk.Entry, 'the entry is a Gtk.Entry');
      assertEqual(titleEntry.hexpand, true, 'entry expands');
      assertEqual(titleEntry.visible, false, 'entry hidden');
      assertEqual(renameButton.icon_name, 'document-edit-symbolic', 'pencil icon');
      assert(renameButton.has_css_class('flat'), 'flat rename button');
      assert(renameButton.has_css_class('image-button'), 'image-button class kept on the rename button');
      assertEqual(renameButton.focus_on_click, false, 'no focus on click for the rename button');
      assertEqual(renameButton.tooltip_text, 'Rename terminal', 'rename tooltip');
      assertEqual(closeButton.icon_name, 'user-trash-symbolic', 'trash icon');
      assert(closeButton.has_css_class('flat'), 'flat button');
      assert(closeButton.has_css_class('image-button'), 'image-button class kept');
      assertEqual(closeButton.focus_on_click, false, 'no focus on click');
      assertEqual(closeButton.tooltip_text, 'Close terminal', 'tooltip');
      assertEqual(titleLabel.label, 'tmp', 'label shows the title');
      assertEqual(column.isRenaming, false, 'not renaming');
      assertEqual(column.customTitle, null, 'no custom name');
    },
  ],
  [
    'setCustomTitle trims, clears on empty, and signals once per real change',
    () => {
      const column = new Column({ cwd: '/tmp', shellArgv: BASH });
      const events = [];
      column.connect('title-changed', () => events.push('title-changed'));
      column.connect('renamed', () => events.push('renamed'));
      column.setCustomTitle('  work  ');
      assertEqual(column.customTitle, 'work', 'trimmed');
      assertEqual(column.getTitle(), 'work', 'getTitle() returns the custom name');
      assertEqual(column.titleLabel.label, 'work', 'label shows the custom name');
      assertEqual(events, ['title-changed', 'renamed'], 'title-changed, then renamed');
      column.setCustomTitle('work');
      column.setCustomTitle(' work ');
      assertEqual(events.length, 2, 'the same name emits nothing');
      column.setCustomTitle('   ');
      assertEqual(column.customTitle, null, 'whitespace clears');
      assertEqual(column.titleLabel.label, 'tmp', 'label falls back to the cwd basename');
      assertEqual(events.length, 4, 'clearing emits both signals');
      column.setCustomTitle('');
      column.setCustomTitle(null);
      column.setCustomTitle(42);
      assertEqual(events.length, 4, 'clearing an unnamed column emits nothing');
      column.setCustomTitle('logs');
      column.setCustomTitle('');
      assertEqual(column.customTitle, null, 'empty clears');
      assertEqual(events.length, 8, 'a rename and a clear emit two signals each');
    },
  ],
  [
    'setCustomTitle collapses whitespace inside the name',
    () => {
      const column = new Column({ cwd: '/tmp', shellArgv: BASH });
      column.setCustomTitle('one\ntwo');
      assertEqual(column.customTitle, 'one two', 'a newline becomes one space');
      assertEqual(column.titleLabel.label, 'one two', 'the label shows the collapsed name');
    },
  ],
  [
    'spawns the shell in the requested directory',
    async () => {
      ctx.column = new Column({ cwd: '/tmp', shellArgv: BASH });
      ctx.win = showInWindow(ctx.column);
      await waitFor(() => ctx.column.get_mapped(), 'map');
      const pid = await ctx.column.spawn();
      assert(pid > 0 && ctx.column.pid === pid, 'pid recorded');
      await waitFor(() => ctx.column.getCwd() === '/tmp', 'cwd /tmp');
    },
  ],
  [
    'tracks cd through /proc and falls back to basename title',
    async () => {
      ctx.column.feedInput('cd /usr\n');
      await waitFor(() => ctx.column.getCwd() === '/usr', 'cwd /usr');
      assertEqual(ctx.column.getTitle(), 'usr', 'title');
    },
  ],
  [
    'the title label follows getTitle()',
    async () => {
      ctx.column.emit('cwd-changed');
      assertEqual(ctx.column.titleLabel.label, 'usr', 'label follows the cwd');
      ctx.column.feedInput("printf '\\033]0;gut-title\\007'\n");
      await waitFor(() => ctx.column.titleLabel.label === 'gut-title', 'label follows the xterm title');
      assertEqual(ctx.column.titleLabel.label, ctx.column.getTitle(), 'label equals getTitle()');
    },
  ],
  [
    'a custom name beats the xterm title, and clearing it shows the program title again',
    async () => {
      const { column } = ctx;
      column.setCustomTitle('mine');
      assertEqual(column.titleLabel.label, 'mine', 'label shows the custom name');
      let titleChanges = 0;
      const id = column.connect('title-changed', () => titleChanges++);
      column.feedInput("printf '\\033]0;gut-program\\007'\n");
      await waitFor(
        () => titleChanges > 0 && column.terminal.get_termprop_string(Vte.TERMPROP_XTERM_TITLE)[0] === 'gut-program',
        'the program sets a title'
      );
      column.disconnect(id);
      assertEqual(column.getTitle(), 'mine', 'the custom name wins in getTitle()');
      assertEqual(column.titleLabel.label, 'mine', 'the custom name wins in the label');
      column.setCustomTitle(null);
      assertEqual(column.getTitle(), 'gut-program', 'getTitle() shows the program title again');
      assertEqual(column.titleLabel.label, 'gut-program', 'the label shows the program title again');
    },
  ],
  [
    'detects a foreground job',
    async () => {
      assertEqual(ctx.column.hasForegroundJob(), false, 'idle');
      ctx.column.feedInput('sleep 2\n');
      await waitFor(() => ctx.column.hasForegroundJob(), 'busy');
      await waitFor(() => !ctx.column.hasForegroundJob(), 'idle again', 6000);
    },
  ],
  [
    'applies appearance',
    () => {
      ctx.column.applyAppearance({
        font: 'Monospace 13',
        palette: PALETTES['solarized-dark'],
        opacityPercent: 90,
        scrollbackLines: 1234,
      });
      assertEqual(ctx.column.terminal.get_scrollback_lines(), 1234, 'scrollback');
      assertEqual(ctx.column.terminal.get_font().get_size() / 1024, 13, 'font size');
    },
  ],
  [
    'reports minimum width and focus style',
    () => {
      assert(ctx.column.terminal.get_char_width() > 0, 'char width');
      assertEqual(ctx.column.minWidthPx(), 20 * ctx.column.terminal.get_char_width(), 'min width');
      assertEqual(ctx.column.minHeightPx(), 24 + 4 * ctx.column.terminal.get_char_height(), 'min height');
      ctx.column.setFocusedStyle(true);
      assert(ctx.column.has_css_class('gut-column-focused'), 'focused class');
      ctx.column.setFocusedStyle(false);
      assert(!ctx.column.has_css_class('gut-column-focused'), 'class removed');
    },
  ],
  [
    'emits focused when the terminal takes focus',
    async () => {
      let focused = false;
      ctx.column.connect('focused', () => {
        focused = true;
      });
      // GTK auto-focused the first focusable widget (the close button)
      // when the window was first presented, and an earlier test may
      // already have focused the terminal, where a second grab would be a
      // no-op with no fresh 'enter' transition. Blur first so
      // grabTerminalFocus() below always produces a real one.
      ctx.win.set_focus(null);
      ctx.column.grabTerminalFocus();
      await waitFor(() => focused, 'focused signal');
    },
  ],
  [
    'clicking the close button emits close-requested',
    () => {
      let requested = 0;
      ctx.column.connect('close-requested', () => requested++);
      ctx.column.closeButton.emit('clicked');
      assertEqual(requested, 1, 'close-requested emitted once');
    },
  ],
  [
    'pressing the title bar focuses the terminal',
    async () => {
      ctx.win.set_focus(null);
      const click = barClick(ctx.column);
      assert(click, 'the bar has a click gesture');
      click.emit('pressed', 1, 5, 5);
      await waitFor(() => ctx.win.get_focus() === ctx.column.terminal, 'terminal focused');
    },
  ],
  [
    'pressing the close button does not focus the terminal',
    async () => {
      ctx.win.set_focus(null);
      await pressBarOnCloseButton(ctx.column);
      await sleep(100);
      assert(ctx.win.get_focus() !== ctx.column.terminal, 'the terminal stays unfocused');
    },
  ],
  [
    'pressing the rename button does not focus the terminal',
    async () => {
      ctx.win.set_focus(null);
      await pressBarOn(ctx.column, ctx.column.renameButton);
      await sleep(100);
      assert(ctx.win.get_focus() !== ctx.column.terminal, 'the terminal stays unfocused');
    },
  ],
  [
    'the rename button starts renaming with the entry prefilled and the label hidden',
    async () => {
      const { column, win } = ctx;
      column.renameButton.emit('clicked');
      assertEqual(column.isRenaming, true, 'renaming');
      assertEqual(column.titleEntry.visible, true, 'entry shown');
      assertEqual(column.titleLabel.visible, false, 'label hidden');
      assertEqual(column.titleEntry.text, 'gut-program', 'entry prefilled with the title');
      await waitFor(() => entryFocused(win, column), 'the entry has keyboard focus');
      const [, start, end] = column.titleEntry.get_selection_bounds();
      assertEqual([start, end], [0, 'gut-program'.length], 'all text selected');
      column.titleEntry.text = 'typed';
      column.startRename();
      assertEqual(column.titleEntry.text, 'typed', 'a second start is a no-op');
    },
  ],
  [
    'Enter saves the typed name and returns keyboard focus to the terminal',
    async () => {
      const { column, win } = ctx;
      let renamed = 0;
      const id = column.connect('renamed', () => renamed++);
      column.titleEntry.text = 'build';
      column.titleEntry.emit('activate');
      column.disconnect(id);
      assertEqual(column.customTitle, 'build', 'name saved');
      assertEqual(renamed, 1, 'renamed once');
      assertEqual(column.isRenaming, false, 'renaming finished');
      assertEqual(column.titleEntry.visible, false, 'entry hidden');
      assertEqual(column.titleLabel.visible, true, 'label shown');
      assertEqual(column.titleLabel.label, 'build', 'label shows the name');
      await waitFor(() => win.get_focus() === column.terminal, 'terminal focused');
    },
  ],
  [
    'Escape cancels renaming and returns keyboard focus to the terminal',
    async () => {
      const { column, win } = ctx;
      await startRenaming(win, column);
      column.titleEntry.text = 'discarded';
      assertEqual(pressEscape(column), true, 'Escape is handled');
      assertEqual(column.customTitle, 'build', 'name unchanged');
      assertEqual(column.isRenaming, false, 'renaming finished');
      assertEqual(column.titleEntry.visible, false, 'entry hidden');
      assertEqual(column.titleLabel.label, 'build', 'label unchanged');
      await waitFor(() => win.get_focus() === column.terminal, 'terminal focused');
    },
  ],
  [
    'focus leaving the entry saves the name without focusing the terminal',
    async () => {
      const { column, win } = ctx;
      await startRenaming(win, column);
      column.titleEntry.text = 'left';
      win.set_focus(null);
      await waitFor(() => !column.isRenaming, 'renaming finished');
      assertEqual(column.customTitle, 'left', 'name saved');
      assertEqual(column.titleEntry.visible, false, 'entry hidden');
      await sleep(100);
      assert(win.get_focus() !== column.terminal, 'the terminal stays unfocused');
    },
  ],
  [
    'an empty entry clears the custom name',
    async () => {
      const { column, win } = ctx;
      await startRenaming(win, column);
      column.titleEntry.text = '';
      column.titleEntry.emit('activate');
      assertEqual(column.customTitle, null, 'name cleared');
      assertEqual(column.titleLabel.label, 'gut-program', 'label shows the program title');
      await waitFor(() => win.get_focus() === column.terminal, 'terminal focused');
    },
  ],
  [
    'Enter on the unchanged title does not pin it as a custom name',
    async () => {
      const { column, win } = ctx;
      let renamed = 0;
      const id = column.connect('renamed', () => renamed++);
      await startRenaming(win, column);
      column.titleEntry.emit('activate');
      column.disconnect(id);
      assertEqual(column.customTitle, null, 'still no custom name');
      assertEqual(renamed, 0, 'nothing renamed');
      assertEqual(column.isRenaming, false, 'renaming finished');
      await waitFor(() => win.get_focus() === column.terminal, 'terminal focused');
    },
  ],
  [
    'a primary press on the entry while renaming keeps focus in the entry',
    async () => {
      const { column, win } = ctx;
      await startRenaming(win, column);
      await pressBarOn(column, column.titleEntry);
      await sleep(100);
      assert(entryFocused(win, column), 'the entry keeps keyboard focus');
      assertEqual(column.isRenaming, true, 'still renaming');
      pressEscape(column);
      await waitFor(() => win.get_focus() === column.terminal, 'terminal focused');
    },
  ],
  [
    'the context menu offers Rename and Terminate',
    () => {
      const { contextMenu, titleBar } = ctx.column;
      assert(contextMenu instanceof Gtk.PopoverMenu, 'a popover menu');
      assertEqual(contextMenu.has_arrow, false, 'no arrow');
      assert(contextMenu.get_parent() === titleBar, 'parented to the title bar');
      assertEqual(
        menuItems(contextMenu.menu_model),
        [
          ['Rename', 'terminal.rename'],
          ['Terminate', 'terminal.terminate'],
        ],
        'menu items'
      );
    },
  ],
  [
    'a secondary press on the title bar opens the context menu at the pointer',
    async () => {
      const { column } = ctx;
      const click = barClick(column, Gdk.BUTTON_SECONDARY);
      assert(click, 'the bar has a secondary click gesture');
      click.emit('pressed', 1, 12, 8);
      await waitFor(() => column.contextMenu.get_mapped(), 'menu mapped');
      const [ok, rect] = column.contextMenu.get_pointing_to();
      assert(ok, 'the menu points at a rectangle');
      assertEqual([rect.x, rect.y, rect.width, rect.height], [12, 8, 1, 1], 'the menu points at the press');
      column.contextMenu.popdown();
      await waitFor(() => !column.contextMenu.get_mapped(), 'menu closed');
    },
  ],
  [
    'a secondary press while renaming does not open the context menu',
    async () => {
      const { column, win } = ctx;
      await startRenaming(win, column);
      barClick(column, Gdk.BUTTON_SECONDARY).emit('pressed', 1, 12, 8);
      await sleep(150);
      assertEqual(column.contextMenu.visible, false, 'menu not shown');
      pressEscape(column);
      await waitFor(() => win.get_focus() === column.terminal, 'terminal focused');
    },
  ],
  [
    'activating terminal.rename starts renaming',
    async () => {
      const { column, win } = ctx;
      assert(column.activate_action('terminal.rename', null), 'the action exists');
      assertEqual(column.isRenaming, true, 'renaming');
      await waitFor(() => entryFocused(win, column), 'the entry has keyboard focus');
      pressEscape(column);
      await waitFor(() => win.get_focus() === column.terminal, 'terminal focused');
    },
  ],
  [
    'activating terminal.terminate emits close-requested',
    () => {
      let requested = 0;
      const id = ctx.column.connect('close-requested', () => requested++);
      assert(ctx.column.activate_action('terminal.terminate', null), 'the action exists');
      ctx.column.disconnect(id);
      assertEqual(requested, 1, 'close-requested emitted once');
    },
  ],
  [
    'the title label is the drag source and the column is the drop target',
    () => {
      const { dragSource, dropTarget, closeButton, titleLabel } = ctx.column;
      assert(dragSource instanceof Gtk.DragSource, 'drag source');
      assert(dragSource.get_widget() === titleLabel, 'the drag source sits on the title label');
      assertEqual(dragSource.actions, Gdk.DragAction.MOVE, 'drag source actions');
      assert(dropTarget.get_widget() === ctx.column, 'the drop target sits on the column');
      assertEqual(dropTarget.actions, Gdk.DragAction.MOVE, 'drop target actions');
      assert(dropTarget.formats.contain_gtype(Column.$gtype), 'the drop target takes columns');
      const controllers = closeButton.observe_controllers();
      for (let i = 0; i < controllers.get_n_items(); i++)
        assert(!(controllers.get_item(i) instanceof Gtk.DragSource), 'the close button is no drag source');
    },
  ],
  [
    'prepare offers the column itself as an in-app payload',
    () => {
      const provider = ctx.column.dragSource.emit('prepare', 5, 5);
      assert(provider instanceof Gdk.ContentProvider, 'a content provider');
      assert(provider.ref_formats().contain_gtype(Column.$gtype), 'the provider offers the column type');
    },
  ],
  [
    'a drop emits terminal-dropped with the source column',
    () => {
      const other = new Column({ cwd: '/tmp', shellArgv: BASH });
      const win = showInWindow(other);
      try {
        let dropped = null;
        const id = ctx.column.connect('terminal-dropped', (_column, source) => {
          dropped = source;
        });
        assertEqual(ctx.column.dropTarget.emit('drop', other, 10, 10), true, 'drop accepted');
        ctx.column.disconnect(id);
        assert(dropped === other, 'the source column is passed on');
      } finally {
        win.destroy();
      }
    },
  ],
  [
    'a drop of the column onto itself returns false and emits nothing',
    () => {
      let dropped = 0;
      const id = ctx.column.connect('terminal-dropped', () => dropped++);
      assertEqual(ctx.column.dropTarget.emit('drop', ctx.column, 10, 10), false, 'self drop refused');
      ctx.column.disconnect(id);
      assertEqual(dropped, 0, 'nothing emitted');
    },
  ],
  [
    'emits exited when the shell exits',
    async () => {
      let exited = false;
      ctx.column.connect('exited', () => {
        exited = true;
      });
      ctx.column.feedInput('exit\n');
      await waitFor(() => exited, 'exited signal');
      assertEqual(ctx.column.pid, null, 'pid cleared');
      ctx.win.destroy();
    },
  ],
  [
    'terminate hangs up a running shell',
    async () => {
      const column = new Column({ cwd: '/tmp', shellArgv: BASH });
      const win = showInWindow(column);
      await column.spawn();
      let exited = false;
      column.connect('exited', () => {
        exited = true;
      });
      column.terminate();
      await waitFor(() => exited, 'exited after terminate');
      win.destroy();
    },
  ],
  [
    'terminate before the spawn resolves leaves no shell running',
    async () => {
      const column = new Column({ cwd: '/tmp', shellArgv: BASH });
      const win = showInWindow(column);
      let pid = null;
      try {
        const spawned = column.spawn();
        column.terminate();
        pid = await spawned;
        assert(pid > 0, 'the spawn resolves with the pid');
        assertEqual(column.pid, null, 'the terminated column never becomes live');
        await waitFor(() => !GLib.file_test(`/proc/${pid}`, GLib.FileTest.EXISTS), 'the new shell is gone');
      } finally {
        // Hangs up a shell that a failed run left behind.
        if (pid && GLib.file_test(`/proc/${pid}`, GLib.FileTest.EXISTS))
          GLib.spawn_command_line_async(`kill -HUP -- -${pid}`);
        win.destroy();
      }
    },
  ],
  [
    'spawn failure rejects, emits spawn-failed, and shows the error',
    async () => {
      const column = new Column({ cwd: '/tmp', shellArgv: ['/nonexistent/gut-shell'] });
      const win = showInWindow(column);
      let message = null;
      column.connect('spawn-failed', (_c, m) => {
        message = m;
      });
      let rejected = false;
      await column.spawn().catch(() => {
        rejected = true;
      });
      assert(rejected, 'rejected');
      assert(message?.includes('/nonexistent/gut-shell'), 'message');
      // terminal.feed() queues bytes for VTE's emulation processing, which
      // happens on the main loop rather than synchronously, so poll for it.
      await waitFor(
        () => column.terminal.get_text_format(Vte.Format.TEXT).includes('could not start'),
        'error fed into terminal'
      );
      win.destroy();
    },
  ],
  [
    'the close button closes an idle terminal at once and confirms when a job runs',
    async () => {
      const { tabs, win } = showThreeTerminals();
      try {
        const [stack] = tabs.stacks;
        await waitFor(() => stack.columns.every(column => column.pid), 'spawned');
        const [first, , third] = stack.columns;
        const askedBefore = ctx.asked.length;
        third.closeButton.emit('clicked');
        await waitFor(() => stack.columns.length === 2, 'idle terminal closed');
        assertEqual(ctx.asked.length, askedBefore, 'idle terminal closes without asking');
        first.feedInput('sleep 5\n');
        await waitFor(() => first.hasForegroundJob(), 'busy');
        ctx.answers.push(false);
        first.closeButton.emit('clicked');
        await waitFor(() => ctx.asked.at(-1) === 'Close terminal?', 'asked to close the terminal');
        await sleep(100);
        assertEqual(stack.columns.length, 2, 'kept after cancel');
        ctx.answers.push(true);
        first.closeButton.emit('clicked');
        await waitFor(() => stack.columns.length === 1, 'closed after confirm');
      } finally {
        for (const stack of tabs.stacks) stack.destroyAll();
        win.destroy();
      }
    },
  ],
  [
    'closing an unfocused terminal from its bar keeps focus on the focused terminal',
    async () => {
      const { tabs, win } = showThreeTerminals();
      try {
        const [stack] = tabs.stacks;
        await waitFor(() => stack.columns.every(column => column.pid), 'spawned');
        const [first, second, third] = stack.columns;
        await waitFor(() => win.get_focus() === first.terminal, 'first terminal focused');
        const askedBefore = ctx.asked.length;
        // The press and then the click, in the order GTK delivers them.
        await pressBarOnCloseButton(third);
        third.closeButton.emit('clicked');
        await waitFor(() => stack.columns.length === 2, 'third terminal closed');
        assertEqual(ctx.asked.length, askedBefore, 'idle terminal closes without asking');
        assert(stack.columns[0] === first && stack.columns[1] === second, 'the other terminals stay');
        assert(stack.focusedColumn === first, 'the first terminal stays the focused column');
        assert(win.get_focus() === first.terminal, 'keyboard focus stays on the first terminal');
      } finally {
        for (const stack of tabs.stacks) stack.destroyAll();
        win.destroy();
      }
    },
  ],
  [
    'Terminate in the menu closes an idle terminal at once and confirms when a job runs',
    async () => {
      const { tabs, win } = showThreeTerminals();
      try {
        const [stack] = tabs.stacks;
        await waitFor(() => stack.columns.every(column => column.pid), 'spawned');
        const [first, , third] = stack.columns;
        const askedBefore = ctx.asked.length;
        third.activate_action('terminal.terminate', null);
        await waitFor(() => stack.columns.length === 2, 'idle terminal closed');
        assertEqual(ctx.asked.length, askedBefore, 'idle terminal closes without asking');
        first.feedInput('sleep 5\n');
        await waitFor(() => first.hasForegroundJob(), 'busy');
        ctx.answers.push(false);
        first.activate_action('terminal.terminate', null);
        await waitFor(() => ctx.asked.at(-1) === 'Close terminal?', 'asked to close the terminal');
        await sleep(100);
        assertEqual(stack.columns.length, 2, 'kept after cancel');
        ctx.answers.push(true);
        first.activate_action('terminal.terminate', null);
        await waitFor(() => stack.columns.length === 1, 'closed after confirm');
      } finally {
        for (const stack of tabs.stacks) stack.destroyAll();
        win.destroy();
      }
    },
  ],
]);
