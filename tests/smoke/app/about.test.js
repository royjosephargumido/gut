import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import { ABOUT_APP_ID, aboutRoot, buildAboutDialog, loadLogo, readVersion } from '../../../src/about/aboutDialog.js';
import { assert, assertEqual, run, waitFor } from './lib/harness.js';
import { hasOwner, waitExit } from './lib/subprocess.js';

Adw.init();

const LOGO_PATH = GLib.build_filenamev([GLib.get_current_dir(), 'data', 'icons', 'gut-logo.svg']);

// Walks the widget tree from `widget` through get_first_child()/
// get_next_sibling() and collects the `label` text of every Gtk.Label,
// including labels inside Gtk.AboutDialog pages that are not the visible one.
function labels(widget) {
  const found = [];
  (function walk(w) {
    if (!w) return;
    if (w instanceof Gtk.Label) found.push(w.label);
    for (let child = w.get_first_child(); child; child = child.get_next_sibling()) walk(child);
  })(widget);
  return found;
}

function launchAbout() {
  const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.NONE });
  return launcher.spawnv(['gjs', '-m', 'src/about/main.js']);
}

run([
  [
    'buildAboutDialog sets every property',
    () => {
      const dialog = buildAboutDialog({ application: null, version: '9.9.9 (abc1234)', logoPath: LOGO_PATH });
      try {
        assertEqual(dialog.program_name, 'gut', 'program name');
        assertEqual(dialog.version, '9.9.9 (abc1234)', 'version');
        assertEqual(
          dialog.comments,
          'A drop-down terminal for GNOME Shell with tabs, rows, and side-by-side columns.',
          'comments'
        );
        assertEqual(dialog.website, 'https://github.com/royjosephargumido/gut', 'website');
        assertEqual(dialog.website_label, null, 'website label left at its default');
        assertEqual(dialog.copyright, 'Copyright © 2026 Roy Joseph Argumido', 'copyright');
        assertEqual(dialog.license_type, Gtk.License.GPL_3_0, 'license type');
        assertEqual(dialog.hide_on_close, false, 'hide on close');
        assert(dialog.logo !== null, 'logo is set');

        const texts = labels(dialog);
        const dump = () => JSON.stringify(texts);
        assert(
          texts.some(t => /\bgut\b/.test(t) && t.includes('weight="bold"')),
          `name line in ${dump()}`
        );
        assert(
          texts.some(t => t.includes('9.9.9 (abc1234)')),
          `version line in ${dump()}`
        );
        assert(
          texts.some(t => t.includes('>Website</a>')),
          `website link in ${dump()}`
        );
        assert(
          texts.some(t => t.includes('Copyright © 2026 Roy Joseph Argumido')),
          `copyright line in ${dump()}`
        );
        assert(
          texts.some(t => t.includes('GNU General Public License')),
          `license notice in ${dump()}`
        );
      } finally {
        dialog.destroy();
      }
    },
  ],
  [
    "the logo keeps the SVG's intrinsic size",
    () => {
      const logo = loadLogo(LOGO_PATH);
      assertEqual(logo.get_intrinsic_width(), 77, 'intrinsic width');
      assertEqual(logo.get_intrinsic_height(), 165, 'intrinsic height');
    },
  ],
  [
    'the version line equals version-name without build info',
    () => {
      const root = aboutRoot();
      const metadataText = new TextDecoder().decode(
        GLib.file_get_contents(GLib.build_filenamev([root, 'metadata.json']))[1]
      );
      assertEqual(readVersion(root), JSON.parse(metadataText)['version-name'], 'matches metadata.json');
      assertEqual(readVersion(root), '1.0.0', 'matches the version in metadata.json');
    },
  ],
  [
    'build-info.json adds the commit, and a missing or invalid one does not',
    () => {
      const dir = `${GLib.getenv('GUT_SMOKE_DIR')}/about-root`;
      GLib.mkdir_with_parents(dir, 0o700);
      const metadataPath = GLib.build_filenamev([dir, 'metadata.json']);
      const buildInfoPath = GLib.build_filenamev([dir, 'build-info.json']);

      GLib.file_set_contents(metadataPath, JSON.stringify({ 'version-name': '9.9.9' }));
      assertEqual(readVersion(dir), '9.9.9', 'no build-info.json yet');

      GLib.file_set_contents(buildInfoPath, JSON.stringify({ commit: 'abc1234' }));
      assertEqual(readVersion(dir), '9.9.9 (abc1234)', 'commit appended');

      GLib.file_set_contents(buildInfoPath, 'not json');
      assertEqual(readVersion(dir), '9.9.9', 'invalid build-info.json ignored');

      GLib.file_set_contents(buildInfoPath, JSON.stringify({ commit: '' }));
      assertEqual(readVersion(dir), '9.9.9', 'empty commit ignored');
    },
  ],
  [
    'a second launch hands off to the first instance',
    async () => {
      const launched = [];
      try {
        const first = launchAbout();
        launched.push(first);
        await waitFor(() => hasOwner(ABOUT_APP_ID), 'first instance owns the bus name', 15000);

        const second = launchAbout();
        launched.push(second);
        assertEqual(await waitExit(second, 2000), 0, 'second launch exit status');

        assert(first.get_identifier() !== null, 'first instance still running');
        assert(hasOwner(ABOUT_APP_ID), 'first instance still owns the bus name');
      } finally {
        for (const proc of launched.splice(0)) proc.force_exit();
      }
    },
  ],
]);
