// One terminal column: a VTE terminal running the user's shell.

import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';
import Vte from 'gi://Vte?version=3.91';

import { MIN_COLUMN_CELLS, MIN_ROW_LINES, TITLE_BAR_PX } from '../common/columnLayout.js';
import { hasForegroundJob as isForegroundJob, resolveCwd, tpgidFromProcStat } from '../common/cwd.js';
import { acceptsTerminalDrop } from '../common/gridMove.js';
import { LINK_PATTERN, LINK_PCRE2_FLAGS, linkToUri } from '../common/links.js';
import { rgbaComponents } from '../common/palettes.js';

// A shell that exits this soon after spawning, before any input reached it,
// is treated like a failed spawn (spec 8.1): its column stays open.
const IMMEDIATE_EXIT_MS = 2000;

// After play sends Ctrl+C, how long to wait for the running program to
// give the terminal back to the shell, and how often to check.
const STOP_WAIT_MS = 3000;
const STOP_POLL_MS = 100;

export function shellArgvFor(command, envShell) {
  if (command && command.trim() !== '') {
    try {
      const [, argv] = GLib.shell_parse_argv(command);
      return argv;
    } catch (e) {
      console.warn(`gut: could not parse shell command '${command}': ${e.message}`);
      return [command];
    }
  }
  return [envShell || '/bin/sh'];
}

function toRgba(hex, opacityPercent) {
  return new Gdk.RGBA(rgbaComponents(hex, opacityPercent));
}

function readText(path) {
  try {
    const [, bytes] = GLib.file_get_contents(path);
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

// VTE's child-exited reports the raw wait status.
function describeWaitStatus(status) {
  const signal = status & 0x7f;
  return signal === 0 ? `exited with status ${(status >> 8) & 0xff}` : `was killed by signal ${signal}`;
}

export const Column = GObject.registerClass(
  {
    GTypeName: 'GutColumn',
    Signals: {
      exited: {},
      focused: {},
      'title-changed': {},
      renamed: {},
      'command-changed': {},
      'cwd-changed': {},
      'spawn-failed': { param_types: [GObject.TYPE_STRING] },
      'close-requested': {},
      'terminal-dropped': { param_types: [Gtk.Widget.$gtype] },
    },
  },
  class Column extends Gtk.Box {
    constructor({ cwd, shellArgv, home = GLib.get_home_dir(), savedCommands = () => [] }) {
      super({
        orientation: Gtk.Orientation.VERTICAL,
        hexpand: true,
        vexpand: true,
        css_classes: ['gut-column'],
      });
      this._cwd = cwd;
      this._shellArgv = shellArgv;
      this._home = home;
      this._spawnedAt = 0;
      this._inputSent = false;
      this._terminated = false;
      this._customTitle = null;
      this._command = null;
      // Returns the saved commands this terminal's script box offers.
      this._savedCommands = savedCommands;
      this._runSource = 0;
      this._renaming = false;
      this._renamePrefill = '';
      this.pid = null;
      // The drag state shared by every terminal the TabManager creates,
      // across all tabs, { source }, assigned by the owner.
      this.dragState = null;

      this.titleLabel = new Gtk.Label({
        ellipsize: Pango.EllipsizeMode.END,
        hexpand: true,
        xalign: 0,
        css_classes: ['gut-terminal-title'],
      });
      this.titleEntry = new Gtk.Entry({ hexpand: true, visible: false });
      this.titleEntry.update_property([Gtk.AccessibleProperty.LABEL], ['Terminal name']);
      this.titleEntry.connect('activate', () => this._finishRename({ save: true, focusTerminal: true }));
      const entryKeys = new Gtk.EventControllerKey();
      entryKeys.connect('key-pressed', (_controller, keyval) => {
        if (keyval !== Gdk.KEY_Escape) return false;
        this._finishRename({ save: false, focusTerminal: true });
        return true;
      });
      this.titleEntry.add_controller(entryKeys);
      // Clicking away usually means clicking another terminal, which takes
      // keyboard focus itself, so the name is saved without a focus grab.
      const entryFocus = new Gtk.EventControllerFocus();
      entryFocus.connect('leave', () => this._finishRename({ save: true, focusTerminal: false }));
      this.titleEntry.add_controller(entryFocus);
      // No css_classes in the constructor: after icon_name it would remove
      // the image-button class GTK adds, which shrinks the button.
      this.renameButton = new Gtk.Button({
        icon_name: 'document-edit-symbolic',
        tooltip_text: 'Rename terminal',
        valign: Gtk.Align.CENTER,
        focus_on_click: false,
      });
      this.renameButton.add_css_class('flat');
      this.renameButton.update_property([Gtk.AccessibleProperty.LABEL], ['Rename terminal']);
      this.renameButton.connect('clicked', () => this.startRename());
      this.closeButton = new Gtk.Button({
        icon_name: 'user-trash-symbolic',
        tooltip_text: 'Close terminal',
        valign: Gtk.Align.CENTER,
        focus_on_click: false,
      });
      this.closeButton.add_css_class('flat');
      this.closeButton.update_property([Gtk.AccessibleProperty.LABEL], ['Close terminal']);
      this.closeButton.connect('clicked', () => this.emit('close-requested'));
      this._buildCommandControls();
      this.titleBar = new Gtk.Box({ css_classes: ['gut-terminal-bar'], height_request: TITLE_BAR_PX });
      this.titleBar.append(this.titleLabel);
      this.titleBar.append(this.titleEntry);
      this.titleBar.append(this.commandButton);
      this.titleBar.append(this.playButton);
      this.titleBar.append(this.renameButton);
      this.titleBar.append(this.closeButton);
      // The bar's gesture runs in the bubble phase, so a press on a bar
      // control can reach it too. Focusing an unfocused terminal right
      // before it closes would move focus to its neighbor, and a press
      // inside the entry would pull focus out of it, so skip those presses.
      const click = new Gtk.GestureClick({ button: Gdk.BUTTON_PRIMARY });
      click.connect('pressed', (_gesture, _nPress, x, y) => {
        if (!this._isOnBarControl(this.titleBar.pick(x, y, Gtk.PickFlags.DEFAULT))) this.grabTerminalFocus();
      });
      this.titleBar.add_controller(click);

      const actions = new Gio.SimpleActionGroup();
      const renameAction = new Gio.SimpleAction({ name: 'rename' });
      renameAction.connect('activate', () => this.startRename());
      actions.add_action(renameAction);
      // Routed through close-requested, so the owner asks before closing a busy terminal.
      const terminateAction = new Gio.SimpleAction({ name: 'terminate' });
      terminateAction.connect('activate', () => this.emit('close-requested'));
      actions.add_action(terminateAction);
      this.insert_action_group('terminal', actions);
      const menu = new Gio.Menu();
      menu.append('Rename', 'terminal.rename');
      menu.append('Terminate', 'terminal.terminate');
      this.contextMenu = Gtk.PopoverMenu.new_from_model(menu);
      this.contextMenu.has_arrow = false;
      this.contextMenu.set_parent(this.titleBar);
      const secondaryClick = new Gtk.GestureClick({ button: Gdk.BUTTON_SECONDARY });
      secondaryClick.connect('pressed', (gesture, _nPress, x, y) => {
        // The entry has its own context menu while renaming.
        if (this._renaming) return;
        this.contextMenu.set_pointing_to(
          new Gdk.Rectangle({ x: Math.round(x), y: Math.round(y), width: 1, height: 1 })
        );
        this.contextMenu.popup();
        gesture.set_state(Gtk.EventSequenceState.CLAIMED);
      });
      this.titleBar.add_controller(secondaryClick);
      this.append(this.titleBar);

      // The payload offers only the GutColumn type and no MIME types, so
      // it never leaves the app. gjs cannot read the value back from the
      // provider, which is why the source is recorded in the drag state.
      this.dragSource = new Gtk.DragSource({ actions: Gdk.DragAction.MOVE });
      this.dragSource.connect('prepare', () => Gdk.ContentProvider.new_for_value(this));
      this.dragSource.connect('drag-begin', (_source, drag) => {
        if (this.dragState) this.dragState.source = this;
        this.add_css_class('gut-terminal-dragging');
        Gtk.DragIcon.get_for_drag(drag).set_child(
          new Gtk.Label({ label: this.getTitle(), css_classes: ['gut-drag-icon'] })
        );
      });
      this.dragSource.connect('drag-end', () => {
        if (this.dragState?.source === this) this.dragState.source = null;
        this.remove_css_class('gut-terminal-dragging');
      });
      this.titleLabel.add_controller(this.dragSource);

      // A connected accept handler replaces GTK's own format match, so it
      // must check the format itself: accepting a foreign in-app drag
      // gives CRITICAL warnings and breaks the next drag.
      this.dropTarget = Gtk.DropTarget.new(this.constructor.$gtype, Gdk.DragAction.MOVE);
      this.dropTarget.connect('accept', (_target, drop) =>
        acceptsTerminalDrop({
          hasColumnType: drop.get_formats().contain_gtype(this.constructor.$gtype),
          supportsMove: (drop.get_actions() & Gdk.DragAction.MOVE) !== 0,
          source: this.dragState?.source ?? null,
          self: this,
        })
      );
      this.dropTarget.connect('drop', (_target, value) => {
        if (!(value instanceof Column) || value === this) return false;
        this.emit('terminal-dropped', value);
        return true;
      });
      this.add_controller(this.dropTarget);

      this.terminal = new Vte.Terminal({ hexpand: true, vexpand: true });
      this.append(
        new Gtk.ScrolledWindow({
          child: this.terminal,
          hscrollbar_policy: Gtk.PolicyType.NEVER,
          hexpand: true,
          vexpand: true,
        })
      );

      this.terminal.connect('commit', () => {
        this._inputSent = true;
      });
      this.terminal.connect('child-exited', (_terminal, status) => {
        this.pid = null;
        if (this._exitedImmediately()) {
          // Closing the column would close its tab and open a fresh one
          // running the same failing command, over and over.
          const message = `gut: ${this._shellArgv.join(' ')} ${describeWaitStatus(status)}`;
          this.terminal.feed(new TextEncoder().encode(`${message}\r\n`));
          this.emit('spawn-failed', message);
          return;
        }
        this.emit('exited');
      });
      this.terminal.connect('termprop-changed', (_terminal, name) => {
        if (name === Vte.TERMPROP_CURRENT_DIRECTORY_URI) this.emit('cwd-changed');
        else if (name === Vte.TERMPROP_XTERM_TITLE) this.emit('title-changed');
      });
      const focus = new Gtk.EventControllerFocus();
      focus.connect('enter', () => this.emit('focused'));
      this.terminal.add_controller(focus);
      this._setUpLinks();

      this.connect('title-changed', () => this._syncTitleLabel());
      this.connect('cwd-changed', () => this._syncTitleLabel());
      this._syncTitleLabel();
    }

    spawn() {
      const cwd = GLib.file_test(this._cwd, GLib.FileTest.IS_DIR) ? this._cwd : this._home;
      return new Promise((resolve, reject) => {
        this.terminal.spawn_async(
          Vte.PtyFlags.DEFAULT,
          cwd,
          this._shellArgv,
          null,
          GLib.SpawnFlags.SEARCH_PATH,
          null,
          -1,
          null,
          (_terminal, pid, error) => {
            if (error) {
              const message = `gut: could not start ${this._shellArgv.join(' ')}: ${error.message}`;
              this.terminal.feed(new TextEncoder().encode(`${message}\r\n`));
              this.emit('spawn-failed', message);
              reject(new Error(message));
              return;
            }
            // terminate() ran while the shell was starting: hang the
            // new shell up at once and never treat the column as live.
            if (this._terminated) {
              this._hangUp(pid);
              resolve(pid);
              return;
            }
            this._spawnedAt = GLib.get_monotonic_time();
            this.pid = pid;
            this._syncTitleLabel();
            resolve(pid);
          }
        );
      });
    }

    getCwd() {
      const uri = this.terminal.ref_termprop_uri(Vte.TERMPROP_CURRENT_DIRECTORY_URI);
      let procCwd = null;
      if (this.pid) {
        try {
          procCwd = GLib.file_read_link(`/proc/${this.pid}/cwd`);
        } catch {
          procCwd = null;
        }
      }
      return resolveCwd({
        oscUri: uri ? uri.to_string() : null,
        procCwd,
        home: this.pid ? this._home : this._cwd,
      });
    }

    get customTitle() {
      return this._customTitle;
    }

    get isRenaming() {
      return this._renaming;
    }

    // A name the user gave the terminal. It wins over any title a program
    // sets, and an empty name hands the title back to the program. Whitespace
    // runs collapse to one space, so a pasted newline keeps the bar one line.
    setCustomTitle(name) {
      const normalized = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
      const next = normalized === '' ? null : normalized;
      if (next === this._customTitle) return;
      this._customTitle = next;
      this.emit('title-changed');
      this.emit('renamed');
    }

    getTitle() {
      if (this._customTitle !== null) return this._customTitle;
      const [title] = this.terminal.get_termprop_string(Vte.TERMPROP_XTERM_TITLE);
      return title || GLib.path_get_basename(this.getCwd());
    }

    startRename() {
      if (this._renaming) return;
      this._renaming = true;
      this._renamePrefill = this.getTitle();
      this.titleEntry.text = this._renamePrefill;
      this.titleLabel.visible = false;
      this.titleEntry.visible = true;
      this.titleEntry.grab_focus();
      this.titleEntry.select_region(0, -1);
    }

    get command() {
      return this._command;
    }

    // The command the play button runs. Only the ends are trimmed: spacing
    // inside quotes can matter to the shell. An empty command clears it.
    setCommand(command) {
      const trimmed = typeof command === 'string' ? command.replace(/[\r\n]+/g, ' ').trim() : '';
      const next = trimmed === '' ? null : trimmed;
      if (next === this._command) return;
      this._command = next;
      this._syncCommandControls();
      this.emit('command-changed');
    }

    // Runs the command in the shell. When a program is running, Ctrl+C goes
    // first, and the command is typed only once the shell has the terminal
    // back, so the keystrokes never reach the program that is shutting down.
    // A program that ignores Ctrl+C for STOP_WAIT_MS is left running.
    runCommand() {
      const command = this._command;
      if (command === null || !this.pid) return;
      this._cancelRun();
      const send = () => this.feedInput(`${command}\r`);
      if (!this.hasForegroundJob()) {
        send();
        return;
      }
      this.feedInput('\x03');
      const deadline = GLib.get_monotonic_time() + STOP_WAIT_MS * 1000;
      this._runSource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, STOP_POLL_MS, () => {
        if (!this.pid) {
          this._runSource = 0;
          return GLib.SOURCE_REMOVE;
        }
        if (!this.hasForegroundJob()) {
          this._runSource = 0;
          send();
          return GLib.SOURCE_REMOVE;
        }
        if (GLib.get_monotonic_time() >= deadline) {
          this._runSource = 0;
          console.warn(`gut: the running program did not stop within ${STOP_WAIT_MS} ms, so '${command}' was not run`);
          return GLib.SOURCE_REMOVE;
        }
        return GLib.SOURCE_CONTINUE;
      });
    }

    _cancelRun() {
      if (this._runSource) {
        GLib.source_remove(this._runSource);
        this._runSource = 0;
      }
    }

    // The script button opens a box for this terminal's command. Enter, or
    // clicking elsewhere, saves it, and Escape cancels, like renaming. Play
    // runs the command, or opens the box when no command is set yet.
    _buildCommandControls() {
      this.commandButton = new Gtk.MenuButton({
        icon_name: 'gut-script-symbolic',
        valign: Gtk.Align.CENTER,
        focus_on_click: false,
      });
      this.commandButton.add_css_class('flat');
      this.commandEntry = new Gtk.Entry({
        width_chars: 36,
        placeholder_text: 'clear && bun run dev',
      });
      this.commandEntry.update_property([Gtk.AccessibleProperty.LABEL], ['Command']);
      // Picking a saved command copies it into this terminal and saves it.
      this.savedCommandsHeading = new Gtk.Label({ label: 'Saved commands', xalign: 0, css_classes: ['heading'] });
      this.savedCommandsList = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 2 });
      const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6 });
      box.append(new Gtk.Label({ label: 'Command for the play button', xalign: 0, css_classes: ['heading'] }));
      box.append(this.commandEntry);
      box.append(this.savedCommandsHeading);
      box.append(this.savedCommandsList);
      const popover = new Gtk.Popover({ child: box });
      this.commandButton.popover = popover;
      // Clicking another terminal takes keyboard focus itself, so focus
      // returns to this terminal only after Enter or Escape.
      let cancelled = false;
      let refocus = false;
      popover.connect('show', () => {
        cancelled = false;
        refocus = false;
        this._fillSavedCommands(command => {
          this.commandEntry.text = command;
          refocus = true;
          popover.popdown();
        });
        this.commandEntry.text = this._command ?? '';
        this.commandEntry.grab_focus();
        this.commandEntry.select_region(0, -1);
      });
      popover.connect('closed', () => {
        if (!cancelled) this.setCommand(this.commandEntry.text);
        if (refocus) this.grabTerminalFocus();
      });
      this.commandEntry.connect('activate', () => {
        refocus = true;
        popover.popdown();
      });
      const keys = new Gtk.EventControllerKey();
      keys.connect('key-pressed', (_controller, keyval) => {
        if (keyval !== Gdk.KEY_Escape) return false;
        cancelled = true;
        refocus = true;
        popover.popdown();
        return true;
      });
      this.commandEntry.add_controller(keys);

      this.playButton = new Gtk.Button({
        icon_name: 'media-playback-start-symbolic',
        valign: Gtk.Align.CENTER,
        focus_on_click: false,
      });
      this.playButton.add_css_class('flat');
      this.playButton.connect('clicked', () => {
        if (this._command === null) this.commandButton.popup();
        else this.runCommand();
      });
      this._syncCommandControls();
    }

    _fillSavedCommands(onPick) {
      for (let child = this.savedCommandsList.get_first_child(); child; ) {
        const next = child.get_next_sibling();
        this.savedCommandsList.remove(child);
        child = next;
      }
      const entries = this._savedCommands();
      this.savedCommandsHeading.visible = entries.length > 0;
      for (const { name, command } of entries) {
        const label = new Gtk.Label({ label: name, xalign: 0, ellipsize: Pango.EllipsizeMode.END });
        const button = new Gtk.Button({ child: label, tooltip_text: command, css_classes: ['flat'] });
        button.connect('clicked', () => onPick(command));
        this.savedCommandsList.append(button);
      }
    }

    _syncCommandControls() {
      const command = this._command;
      const scriptTip = command === null ? 'Set command' : `Command: ${command}`;
      const playTip = command === null ? 'Set a command to run' : `Run ${command}`;
      this.commandButton.tooltip_text = scriptTip;
      this.commandButton.update_property([Gtk.AccessibleProperty.LABEL], ['Set command']);
      this.playButton.tooltip_text = playTip;
      this.playButton.update_property([Gtk.AccessibleProperty.LABEL], ['Run command']);
    }

    hasForegroundJob() {
      if (!this.pid) return false;
      return isForegroundJob(this.pid, tpgidFromProcStat(readText(`/proc/${this.pid}/stat`)));
    }

    applyAppearance({ font, palette, opacityPercent, scrollbackLines }) {
      this.terminal.set_font(Pango.FontDescription.from_string(font));
      this.terminal.set_colors(
        toRgba(palette.foreground, 100),
        toRgba(palette.background, opacityPercent),
        palette.colors.map(color => toRgba(color, 100))
      );
      this.terminal.set_scrollback_lines(scrollbackLines);
    }

    minWidthPx() {
      return MIN_COLUMN_CELLS * this.terminal.get_char_width();
    }

    // The char height is valid before the terminal is realized.
    minHeightPx() {
      return TITLE_BAR_PX + MIN_ROW_LINES * this.terminal.get_char_height();
    }

    setFocusedStyle(focused) {
      if (focused) this.add_css_class('gut-column-focused');
      else this.remove_css_class('gut-column-focused');
    }

    grabTerminalFocus() {
      this.terminal.grab_focus();
    }

    // URLs in the output, and OSC 8 hyperlinks that programs mark up,
    // underline on hover and open on Ctrl+click. A plain click still
    // selects text. The gesture runs in the capture phase so it sees the
    // press before VTE starts a selection, and it claims the press only
    // when a link is under the pointer.
    _setUpLinks() {
      this.terminal.allow_hyperlink = true;
      try {
        const regex = Vte.Regex.new_for_match(LINK_PATTERN, -1, LINK_PCRE2_FLAGS);
        const tag = this.terminal.match_add_regex(regex, 0);
        this.terminal.match_set_cursor_name(tag, 'pointer');
      } catch (e) {
        console.warn(`gut: could not set up link matching: ${e.message}`);
      }

      const click = new Gtk.GestureClick({ button: Gdk.BUTTON_PRIMARY });
      click.set_propagation_phase(Gtk.PropagationPhase.CAPTURE);
      click.connect('pressed', (gesture, _nPress, x, y) => {
        if (!(gesture.get_current_event_state() & Gdk.ModifierType.CONTROL_MASK)) return;
        const uri = this._linkAt(x, y);
        if (!uri) return;
        gesture.set_state(Gtk.EventSequenceState.CLAIMED);
        this._openLink(uri);
      });
      this.terminal.add_controller(click);
    }

    _linkAt(x, y) {
      const hyperlink = this.terminal.check_hyperlink_at(x, y);
      if (hyperlink) return hyperlink;
      const [match] = this.terminal.check_match_at(x, y);
      return linkToUri(match);
    }

    _openLink(uri) {
      new Gtk.UriLauncher({ uri }).launch(this.get_root(), null, (launcher, result) => {
        try {
          launcher.launch_finish(result);
        } catch (e) {
          console.warn(`gut: could not open ${uri}: ${e.message}`);
        }
      });
    }

    feedInput(text) {
      this._inputSent = true;
      this.terminal.feed_child(new TextEncoder().encode(text));
    }

    copyToClipboard() {
      this.terminal.copy_clipboard_format(Vte.Format.TEXT);
    }

    pasteFromClipboard() {
      this.terminal.paste_clipboard();
    }

    terminate() {
      this._terminated = true;
      this._cancelRun();
      if (this.pid) this._hangUp(this.pid);
    }

    // Sends SIGHUP to the shell's whole process group.
    _hangUp(pid) {
      try {
        GLib.spawn_async(null, ['kill', '-HUP', '--', `-${pid}`], null, GLib.SpawnFlags.SEARCH_PATH, null);
      } catch (e) {
        console.warn(`gut: could not terminate shell ${pid}: ${e.message}`);
      }
    }

    _syncTitleLabel() {
      this.titleLabel.label = this.getTitle();
    }

    // Hiding the focused entry fires its focus leave, which calls this again,
    // so the renaming flag is cleared before anything else.
    _finishRename({ save, focusTerminal }) {
      if (!this._renaming) return;
      this._renaming = false;
      const text = this.titleEntry.text;
      this.titleLabel.visible = true;
      this.titleEntry.visible = false;
      // Enter on an unchanged automatic title must not pin it as a name.
      if (save && text !== this._renamePrefill) this.setCustomTitle(text);
      if (focusTerminal) this.grabTerminalFocus();
    }

    _isOnBarControl(widget) {
      return (
        widget !== null &&
        [this.closeButton, this.renameButton, this.commandButton, this.playButton, this.titleEntry].some(
          control => widget === control || widget.is_ancestor(control)
        )
      );
    }

    _exitedImmediately() {
      return (
        !this._terminated && !this._inputSent && GLib.get_monotonic_time() - this._spawnedAt < IMMEDIATE_EXIT_MS * 1000
      );
    }
  }
);
