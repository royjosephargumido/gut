// Loads the gut GSettings schema from <root>/schemas, where <root> is the
// repository in development and the extension directory when installed.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { ACTIONS } from '../common/shortcuts.js';

export const SCHEMA_ID = 'org.gnome.shell.extensions.gut';

// This file lives at <root>/src/app/settings.js.
export function projectRoot() {
  return Gio.File.new_for_uri(import.meta.url)
    .get_parent()
    .get_parent()
    .get_parent()
    .get_path();
}

export function loadSettings(rootDir = projectRoot()) {
  const schemaDir = GLib.build_filenamev([rootDir, 'schemas']);
  const source = Gio.SettingsSchemaSource.new_from_directory(schemaDir, Gio.SettingsSchemaSource.get_default(), false);
  const schema = source.lookup(SCHEMA_ID, false);
  if (!schema) throw new Error(`gut: schema ${SCHEMA_ID} not found in ${schemaDir}`);
  return new Gio.Settings({ settings_schema: schema });
}

export function bindingsFromSettings(settings) {
  return Object.fromEntries(ACTIONS.map(action => [action.id, settings.get_strv(action.settingsKey)]));
}
