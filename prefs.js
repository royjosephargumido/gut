// gut preferences, shown by the GNOME Extensions app.
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { buildAppearancePage } from './src/prefs/appearancePage.js';
import { buildBehaviorPage } from './src/prefs/behaviorPage.js';
import { buildShortcutsPage } from './src/prefs/shortcutsPage.js';
import { buildSizePage } from './src/prefs/sizePage.js';
import { buildTerminalPage } from './src/prefs/terminalPage.js';

export default class GutPreferences extends ExtensionPreferences {
  fillPreferencesWindow(window) {
    const settings = this.getSettings();
    window._gutSettings = settings;
    const builders = [buildBehaviorPage, buildSizePage, buildAppearancePage, buildTerminalPage, buildShortcutsPage];
    for (const build of builders) window.add(build(settings).page);
  }
}
