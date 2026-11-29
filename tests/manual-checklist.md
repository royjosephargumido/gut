# gut manual test checklist

Run on the real GNOME 50 Wayland session after `tools/install.sh`, logging out
and back in, and `gnome-extensions enable gut@royjosephargumido.github.io`.

## Toggle and focus
- [ ] F11 with gut not running starts it and slides the window down from the top of the monitor with the pointer.
- [ ] The window spans 100% of the width and 45% of the height, directly under the top bar.
- [ ] With the Pin off, F11 while gut is visible and has focus slides it up and hides it.
- [ ] With the Pin on, click another window so gut loses focus but stays visible; F11 gives gut focus back without hiding it.
- [ ] With the Pin on and gut focused, F11 and a left click on the top bar icon keep gut visible, and the Hide button still hides it.
- [ ] gut does not appear in Alt+Tab or in the Overview window picker.
- [ ] gut stays visible when switching workspaces.
- [ ] gut stays above other windows.

## Animation and size
- [ ] Set animation duration to 0 in Preferences; F11 shows and hides instantly with no animation.
- [ ] Set animation duration to 500; the slide is visibly slower.
- [ ] Drag the bottom resize strip; the height changes and is still the same after hiding and showing again.
- [ ] Change Length along edge to 60% in Preferences; the visible window narrows immediately and stays centered.

## Monitors
- [ ] With two monitors and monitor = "Monitor with the mouse pointer", F11 opens gut on the monitor with the pointer.
- [ ] With monitor = "Primary monitor", F11 always opens gut on the primary monitor.
- [ ] With a second monitor placed directly above the monitor gut opens on, show and hide gut: no part of the slide-in or slide-out animation appears on the upper monitor.

## Window position
- [ ] Set Window position to Bottom in Preferences; gut moves at once to the bottom of the work area, 100% wide and 45% tall.
- [ ] With Bottom, F11 slides gut up from the bottom edge of the monitor, and hiding slides it back down past that edge.
- [ ] With Bottom, the resize strip sits at the top of the window; dragging it changes the height, and the new height is still the same after hiding and showing again.
- [ ] Set Window position to Left; gut sits flush with the left edge of the work area, 45% of its width wide and as tall as the work area.
- [ ] With Left, F11 slides gut in from the left edge of the monitor, and hiding slides it back out past that edge.
- [ ] With Left, the resize strip sits on the right side of the window; dragging it changes the width, and the new width is still the same after hiding and showing again.
- [ ] Set Window position to Right; gut sits flush with the right edge of the work area, 45% of its width wide and as tall as the work area.
- [ ] With Right, F11 slides gut in from the right edge of the monitor, and hiding slides it back out past that edge.
- [ ] With Right, the resize strip sits on the left side of the window; dragging it changes the width, and the new width is still the same after hiding and showing again.
- [ ] On the Size page, the subtitles of Length along edge and Depth from edge swap between the monitor width and the monitor height when Window position changes between Top and Left.
- [ ] With Bottom and a second monitor placed directly below the monitor gut opens on, show and hide gut: no part of the slide-in or slide-out animation appears on the lower monitor.
- [ ] With Left and a second monitor placed side by side to the left of the monitor gut opens on, show and hide gut: no part of the slide appears on the left monitor.
- [ ] With Right and a second monitor placed side by side to the right of the monitor gut opens on, show and hide gut: no part of the slide appears on the right monitor.
- [ ] Set Window position back to Top; gut slides down from the top again, with the resize strip at the bottom.

## Hide when focus is lost
- [ ] "Hide when focus is lost" is on by default; clicking another window hides gut.
- [ ] With it on, a "Close column?" confirmation dialog inside gut does not hide gut.

## Top bar
- [ ] A left click on the gut icon shows gut, and a second left click hides it.
- [ ] A right click on the icon opens a menu with Configuration and About, and gut stays visible.
- [ ] Choosing Configuration opens Preferences in front and slides gut away, even when the Pin is on.
- [ ] Choosing About opens the About window with the logo, the name gut, the version with the build commit, the description, a Website link, the copyright, and the GNU General Public License notice; choosing About again brings the same window forward instead of opening a second one.
- [ ] With another extension's preferences window open, choosing Configuration shows the notification "Close the other extension preferences window first" and opens no gut Preferences. Smoke skips this case because its fixture extension has no preferences window.
- [ ] The icon is gone while the screen is locked, and back after unlock.

## Pin and focus
- [ ] On a fresh install, clicking another window hides gut.
- [ ] With the Pin on, clicking another window keeps gut visible, and the Preferences switch "Hide when focus is lost" shows the opposite of the Pin.
- [ ] Opening a panel menu, the "Close terminal?" dialog, or dragging a terminal does not hide gut.
- [ ] With Desktop Icons NG enabled and the Pin off, clicking the desktop wallpaper hides gut, because it focuses the desktop window.

## Toolbar
- [ ] Add Column and Add Row work, and keyboard focus stays in the terminal.
- [ ] Hide slides gut away without closing any tab or terminal; the next F11 shows the same tabs with their programs still running.
- [ ] Tabs show no close button, and clicking the right end of a tab does not close it.

## Rows
- [ ] Alt+Shift+D adds a row below the focused row, in the same folder, and all rows become equal height.
- [ ] Dragging a row divider resizes the two neighboring rows and stops at about 4 lines plus the title bar.
- [ ] Alt+K and Alt+J move focus to the nearest terminal above and below the current one.
- [ ] Alt+= equalizes all row heights and every row's column widths in the tab.
- [ ] Closing the last terminal of a row removes the row.
- [ ] The tab title counts all terminals in the tab, not only those in the focused row.
- [ ] The gaps between terminals and the resize strip at the bottom are solid, with no wallpaper showing through, and turn the accent color on hover.

## Title bar
- [ ] The focused terminal's title bar uses the accent color.
- [ ] The trash button closes an idle terminal at once, and asks "Close terminal?" while `sleep 100` runs in it.
- [ ] Clicking a title bar focuses that terminal.
- [ ] The unfocused title bar is solid, with no wallpaper or window showing through it, also while dragging a terminal.
- [ ] The pencil button turns the title into a text box, and Enter saves the name.
- [ ] Escape cancels a rename and keeps the old title.
- [ ] Saving an empty name restores the automatic title.
- [ ] Clicking elsewhere while renaming saves the typed name, and so does hiding the drop-down.
- [ ] Right-clicking a title bar shows Rename and Terminate.
- [ ] Choosing Rename from the right-click menu turns the title into a text box with the title selected.
- [ ] Terminate closes an idle terminal at once and asks "Close terminal?" while `sleep 100` runs.
- [ ] Running `vim` in a renamed terminal keeps the custom name in the bar and the tab.
- [ ] A renamed terminal keeps its name after logging out and back in.
- [ ] A renamed terminal keeps its name after you drag it to another position.

## Drag and drop
- [ ] With "Swap terminals", dragging the first of three terminals in a row onto the third gives third, second, first.
- [ ] With "Push terminals", the same drag gives second, third, first.
- [ ] Dragging onto a terminal in another row swaps them; a `sleep 1000` running in the moved terminal keeps running.
- [ ] Pressing and dragging inside a terminal's body selects text instead of starting a drag.
- [ ] The hovered drop target shows an accent outline, and the dragged terminal's own position shows none.
- [ ] Escape cancels a drag.
- [ ] Dragging onto the hot corner does not open the overview.
- [ ] Known limitation: if you open the overview another way during a drag, hovering a window preview for 750 ms activates that window and hides an unpinned gut.
- [ ] No terminal size changes after a drop.

## Columns and tabs
- [ ] Alt+D adds a column to the right in the same folder; all columns become equal width.
- [ ] Dragging a divider resizes the two neighbors and stops at about 20 characters.
- [ ] Alt+W on a column running `sleep 100` asks for confirmation; on an idle column it closes immediately.
- [ ] Closing the last tab hides gut; the next F11 shows a fresh tab.

## Restore
- [ ] Create 2 tabs with 3 and 2 columns in different folders, log out and back in, press F11: tabs, columns, widths and folders are restored.
- [ ] Create a tab with 2 rows of different heights, log out and back in, press F11: rows and row heights are restored.
- [ ] An existing session file from the previous version loads without creating `session.json.bak`.

## Preferences
- [ ] Alt+, opens Preferences.
- [ ] With gut visible and the Pin on, pressing Alt+, slides gut away, and the Preferences window ends up in front with focus.
- [ ] Changing the color scheme, font and background opacity updates open terminals immediately.
- [ ] Rebinding "New column" to another shortcut works immediately; binding two actions to the same shortcut shows a warning icon.

## Screen lock
- [ ] With gut visible, lock the screen and unlock: shells are still running (run `sleep 1000` first and check it is still there), and F11 works again after unlock.
- [ ] Enable gut with `gnome-extensions enable` without logging out, run `sleep 1000` in gut, lock and unlock: the `sleep` is still running.

## About look
- [ ] On the real desktop with the Yaru theme, the About window looks right, including the logo.

## Links
- [ ] Run `npx vite` or `echo http://localhost:3000/.` in gut; hovering the URL underlines it and shows a pointer cursor, without the trailing period.
- [ ] Ctrl+click the URL; it opens in the default browser.
- [ ] A plain click or drag over the URL selects text and opens nothing.
- [ ] Ctrl+click a file name from `ls --hyperlink`; it opens in its default app.

## Play a command
- [ ] The script button shows the script icon; clicking it opens the command box, and Enter saves `clear && bun run dev`.
- [ ] Play runs the command; play again while it runs stops it with Ctrl+C and starts it again.
- [ ] Escape in the command box keeps the old command.
- [ ] The command comes back after gut quits and restarts.
- [ ] The toolbar script button adds `Dev server` with `clear && bun run dev`, edits it with the pencil, and deletes it with the trash button.
- [ ] A terminal's script box lists the saved commands; picking one sets that terminal's command, and editing the saved one later leaves the terminal's copy alone.
