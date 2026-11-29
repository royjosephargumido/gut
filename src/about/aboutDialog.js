// Builds the standalone About window's Gtk.AboutDialog and resolves the
// version line it shows. Never imports Vte or gut settings: this program
// only shows information about gut, it never touches a terminal.
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import { formatVersion } from '../common/aboutInfo.js';

export const ABOUT_APP_ID = 'io.github.royjosephargumido.Gut.About';

// Resolves to the repository root when run from the repository, and to the
// installed extension directory when run from an installed copy.
export function aboutRoot() {
  return Gio.File.new_for_uri(import.meta.url)
    .get_parent()
    .get_parent()
    .get_parent()
    .get_path();
}

function readJson(path) {
  const [, bytes] = GLib.file_get_contents(path);
  return JSON.parse(new TextDecoder().decode(bytes));
}

// build-info.json is written by tools/install.sh and is optional: a missing
// file or invalid JSON means no commit to show (spec 12).
function readBuildInfo(path) {
  try {
    return readJson(path);
  } catch {
    return null;
  }
}

export function readVersion(rootDir) {
  const metadata = readJson(GLib.build_filenamev([rootDir, 'metadata.json']));
  const buildInfo = readBuildInfo(GLib.build_filenamev([rootDir, 'build-info.json']));
  return formatVersion(metadata['version-name'], buildInfo);
}

export function loadLogo(logoPath) {
  if (Gtk.Svg) {
    try {
      return Gtk.Svg.new_from_bytes(new GLib.Bytes(GLib.file_get_contents(logoPath)[1]));
    } catch {
      // Fall through to the texture loader below.
    }
  }
  return Gdk.Texture.new_from_filename(logoPath);
}

export function buildAboutDialog({ application, version, logoPath }) {
  return new Gtk.AboutDialog({
    application,
    program_name: 'gut',
    version,
    comments: 'A drop-down terminal for GNOME Shell with tabs, rows, and side-by-side columns.',
    website: 'https://github.com/royjosephargumido/gut',
    copyright: 'Copyright © 2026 Roy Joseph Argumido',
    license_type: Gtk.License.GPL_3_0,
    logo: loadLogo(logoPath),
  });
}
