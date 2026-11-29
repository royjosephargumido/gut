<p align="center">
  <img src="data/icons/gut-logo.svg" alt="gut logo" height="240">
</p>

<br>

# gut: Gnome Ubuntu Terminal

A drop-down terminal for GNOME Shell, with tabs, rows and columns, clickable links, and one-click commands.

![gut splitting into three terminals, running a command, and restarting a server with the play button](assets/demo.gif)

## Requirements

- Ubuntu 26.04 with GNOME Shell 50, in a Wayland session.
- VTE for GTK4:

  ```bash
  sudo apt install gir1.2-vte-3.91
  ```

## Install

1. Install VTE for GTK4, if you have not yet:

   ```bash
   sudo apt install gir1.2-vte-3.91
   ```

2. Download `gut-<version>.shell-extension.zip` from the [latest release](https://github.com/royjosephargumido/gut/releases/latest).
3. Install it:

   ```bash
   gnome-extensions install --force gut-*.shell-extension.zip
   ```

4. Log out and back in.
5. Enable the extension:

   ```bash
   gnome-extensions enable gut@royjosephargumido.github.io
   ```

6. Press F11.

### From source

Clone the repository, then run `tools/install.sh` in place of steps 2 and 3.

## Update

1. Install the new version, from a release zip or from source:

   ```bash
   gnome-extensions install --force gut-*.shell-extension.zip   # release zip
   tools/install.sh                                             # source
   ```

2. Quit the running app. This ends every shell running in gut:

   ```bash
   gdbus call --session --dest io.github.royjosephargumido.Gut --object-path /io/github/royjosephargumido/Gut --method io.github.royjosephargumido.Gut.Quit
   ```

3. Press F11 to start the new version.

Log out and back in only when the update changes the extension itself: `extension.js` or `src/shell/`.

## Uninstall

```bash
gnome-extensions uninstall gut@royjosephargumido.github.io
```

Uninstalling keeps your settings and your saved session, so a reinstall picks up where you left off. To remove them too:

```bash
dconf reset -f /org/gnome/shell/extensions/gut/   # settings, shortcuts, and saved commands
rm -rf ~/.local/state/gut                          # the saved session
```

## Layout

- **Session:** gut restores your tabs, rows, row heights, columns, column widths, and each terminal's folder, custom name and play command.
- **Resize:** drag the divider between two columns, the handle between two rows, or the strip on the window's inner edge for gut's depth.
- **Rows:** Add Row inserts a row below the focused row, in the same folder, and gives every row equal height. Closing the last terminal in a row removes the row.
- **Tab title:** the focused terminal's title, with a ` · N` suffix when the tab holds N > 1 terminals across all rows.
- **Closing tabs:** tabs have no close button. A tab closes with its last terminal, or with `Alt+Shift+W`.

## Toolbar

The buttons at the right end of the tab bar, left to right:

| Button | Tooltip | Action |
|---|---|---|
| Script | `Saved commands` | Opens the saved commands list. |
| Add Column | `Add column` | Adds a terminal to the right of the focused terminal. |
| Add Row | `Add row` | Adds a row below the focused row. |
| Pin | `Keep gut open when it loses focus` | Keeps gut visible when it loses focus. |
| Hide | `Hide` | Slides gut away, the same as F11. Shells keep running, and no tab or terminal closes. |

- While pinned, F11 and a left click on the top bar icon only bring gut to the front. `Hide` still slides it away.
- The Pin and the `Hide when focus is lost` switch in Preferences always agree. The switch is on by default, so gut starts unpinned.

## Terminal title bar

Every terminal has a solid title bar with its title and four buttons, left to right:

| Button | Tooltip | Action |
|---|---|---|
| Script | `Set command` | Sets this terminal's command, or picks a saved one. |
| Play | `Run …` | Runs this terminal's command. |
| Pencil | `Rename terminal` | Turns the title into a text box. |
| Trash | `Close terminal` | Closes the terminal and ends its shell. Asks `Close terminal?` first when a program is running. |

- Clicking a title bar focuses that terminal. The focused terminal's title bar uses the accent color.
- Right-clicking a title bar opens a menu with `Rename`, the same as the pencil button, and `Terminate`, the same as the trash button.

### Rename

| Key or action | Result |
|---|---|
| Enter, or clicking elsewhere | Saves the name. |
| Escape | Cancels and keeps the old title. |
| Saving an empty name | Clears the custom name and restores the automatic title. |

- A custom name wins over a title set by a program, such as vim or ssh, and over the folder name.
- The tab title shows the custom name too.
- The name follows its terminal when you drag it, and it is saved in the session file.

### Play a command

1. Click the script button.
2. Type a command, such as `clear && bun run dev`, or pick a saved command.
3. Press Enter.
4. Click play.

| Terminal state | What play does |
|---|---|
| Idle at the prompt | Types the command and presses Enter. |
| A program is running | Sends Ctrl+C, waits for the prompt, then runs the command. |
| The program ignores Ctrl+C for 3 seconds | Leaves the program running and skips the command. |
| No command is set | Opens the command box. |

- In the command box, Enter or clicking elsewhere saves, and Escape cancels.
- Saving an empty box clears the command.
- Each terminal keeps its own command. It follows the terminal when you drag it, and it is saved in the session file.

### Saved commands

- The toolbar's script button holds a list of commands every terminal can pick from.
- Fill in a name, such as `Dev server`, and a command, then press Add. A blank name shows the command instead.
- The pencil next to an entry loads it back into the form to edit. The trash button deletes it.
- The list lives in gut's settings, so it survives a session reset.
- Picking a saved command copies it into the terminal. Editing or deleting the saved one later never changes that copy.

## Drag and drop

Drag a terminal by its title bar onto another terminal in the same tab. The `Drag and drop` choice on the Preferences Behavior page sets what happens:

| Choice | Effect |
|---|---|
| `Swap terminals` (default) | Exchanges the two terminals' positions. |
| `Push terminals` | Shifts the terminals between them toward the dragged terminal's old position. |

A drop never changes any terminal's size.

## Links

- Hovering a link underlines it and shows a pointer cursor.
- Ctrl+click opens it in your default browser or app. A plain click still selects text.
- Detected: `http`, `https`, `ftp`, `file` and `mailto` links, bare `www.` hosts, and links that programs mark up themselves, such as `ls --hyperlink`.

## Top bar icon

| Action | Result |
|---|---|
| Left click | Shows or hides gut, the same as F11. |
| Right click, `Configuration` | Opens gut's Preferences. |
| Right click, `About` | Opens the About window. |

- Both menu items slide a visible gut away first, even when it is pinned, and bring their window to the front.
- The icon is removed while the screen is locked and comes back after you unlock it.

## About window

Shows the gut logo, the name, the version with its build commit when known, a description, a `Website` link, the copyright, and the GNU General Public License notice.

## Shortcuts

You can change every shortcut in Preferences.

| Action | Default |
|---|---|
| Show or hide gut (global) | `F11` |
| New column | `<Alt>d` |
| New row | `<Alt><Shift>d` |
| Close column | `<Alt>w` |
| Focus column left | `<Alt>h` |
| Focus column right | `<Alt>l` |
| Focus terminal above | `<Alt>k` |
| Focus terminal below | `<Alt>j` |
| Move column left | `<Alt><Shift>h` |
| Move column right | `<Alt><Shift>l` |
| Equalize sizes | `<Alt>equal` |
| New tab | `<Alt>t` |
| Close tab | `<Alt><Shift>w` |
| Next tab | `<Alt>n` |
| Previous tab | `<Alt>p` |
| Go to tab 1 | `<Alt>1` |
| Go to tab 2 | `<Alt>2` |
| Go to tab 3 | `<Alt>3` |
| Go to tab 4 | `<Alt>4` |
| Go to tab 5 | `<Alt>5` |
| Go to tab 6 | `<Alt>6` |
| Go to tab 7 | `<Alt>7` |
| Go to tab 8 | `<Alt>8` |
| Go to tab 9 | `<Alt>9` |
| Copy | `<Ctrl><Shift>c` |
| Paste | `<Ctrl><Shift>v` |
| Preferences | `<Alt>comma` |

`Alt+K` and `Alt+J` move focus to the nearest terminal above or below. `Alt+=` equalizes every row's height and every row's column widths in the tab.

## Preferences

Open Preferences with `Alt+,`, from the top bar icon's `Configuration`, or from the Extensions app.

| Page | Settings |
|---|---|
| Behavior | Hotkey, `Hide when focus is lost`, monitor, `Window position`, animation speed, and `Drag and drop`. |
| Size | Length along edge, and depth from edge. |
| Appearance | Font, color scheme, and background opacity. |
| Terminal | Shell command, and scrollback. |
| Shortcuts | Every shortcut in the table above. |

`Window position` attaches gut to the top (the default), bottom, left or right edge of the screen, and gut slides in from that edge. The Size page measures from that edge:

| Window position | Length along edge | Depth from edge |
|---|---|---|
| Top or bottom | Percent of the monitor width. | Percent of the monitor height. |
| Left or right | Percent of the monitor height. | Percent of the monitor width. |

## Troubleshooting

- **Nothing happens on F11:** check that `gnome-extensions info gut@royjosephargumido.github.io` shows `State: ACTIVE`, and that no other app has taken F11.
- **Notification "gut needs VTE":** install `gir1.2-vte-3.91`, as listed under Requirements.
- **Logs:** run `journalctl --user -f -o cat | grep 'gut:'`.

## Development

```bash
bun install     # Biome and the demo encoder; also turns on the pre-push hook
bun run prepush # every check below, in order: run it before you open a PR
bun run test    # unit tests (node)
bun run check   # syntax check + strict schema validation
bun run lint    # Biome: lint rules, formatting, and import order
bun run format  # apply Biome's formatting and import order
bun run smoke   # app and extension tests in a headless nested GNOME Shell
glib-compile-schemas schemas && gjs -m src/app/main.js --standalone   # run the app in a normal window
```

The standalone app uses its own application ID and session file, so it never interferes with the installed drop-down.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the project layout, branching, commit messages, the pre-PR checklist, and releasing.

## Project

- [CHANGELOG.md](CHANGELOG.md): what changed in each version.
- [SECURITY.md](SECURITY.md): how to report a vulnerability, and gut's privacy statement. gut collects no data and makes no network connections of its own.
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md): how everyone taking part in gut is expected to behave.

## License

Copyright © 2026 [Roy Joseph Argumido](mailto:royjosephargumido@gmail.com).

gut is free software under the [GNU General Public License v3.0 or later](LICENSE) (`GPL-3.0-or-later`). You can redistribute and modify it under the terms of version 3 of that license, or any later version. gut comes with no warranty.
