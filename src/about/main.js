// Entry point for the standalone About program: gjs -m src/about/main.js.
import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import { ABOUT_APP_ID, aboutRoot, buildAboutDialog, readVersion } from './aboutDialog.js';

const app = new Adw.Application({ application_id: ABOUT_APP_ID, flags: Gio.ApplicationFlags.DEFAULT_FLAGS });
app.connect('activate', () => {
  const existing = app.get_active_window();
  if (existing) {
    existing.present();
    return;
  }
  const root = aboutRoot();
  buildAboutDialog({
    application: app,
    version: readVersion(root),
    logoPath: GLib.build_filenamev([root, 'data', 'icons', 'gut-logo.svg']),
  }).present();
});
System.exit(app.run([System.programInvocationName, ...System.programArgs]));
