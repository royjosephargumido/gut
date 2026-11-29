import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import { SCHEME_IDS } from '../common/palettes.js';
import { bindChoiceRow, spinRow } from './rows.js';

const SCHEME_LABELS = ['Follow system', 'GNOME Light', 'GNOME Dark', 'Solarized Light', 'Solarized Dark'];

export function buildAppearancePage(settings) {
  const page = new Adw.PreferencesPage({ title: 'Appearance', icon_name: 'applications-graphics-symbolic' });

  const fontGroup = new Adw.PreferencesGroup({ title: 'Font' });
  page.add(fontGroup);
  const useSystemFont = new Adw.SwitchRow({ title: 'Use the system monospace font' });
  settings.bind('use-system-font', useSystemFont, 'active', Gio.SettingsBindFlags.DEFAULT);
  fontGroup.add(useSystemFont);

  const fontButton = new Gtk.FontDialogButton({
    dialog: new Gtk.FontDialog({ title: 'Terminal font' }),
    level: Gtk.FontLevel.FONT,
    valign: Gtk.Align.CENTER,
  });
  const syncFont = () => {
    const wanted = settings.get_string('custom-font');
    if (fontButton.font_desc?.to_string() !== wanted) fontButton.font_desc = Pango.FontDescription.from_string(wanted);
  };
  syncFont();
  const fontId = settings.connect('changed::custom-font', syncFont);
  fontButton.connect('notify::font-desc', () => {
    const value = fontButton.font_desc?.to_string();
    if (value && value !== settings.get_string('custom-font')) settings.set_string('custom-font', value);
  });
  const customFont = new Adw.ActionRow({ title: 'Custom font' });
  customFont.add_suffix(fontButton);
  customFont.connect('destroy', () => settings.disconnect(fontId));
  settings.bind('use-system-font', customFont, 'sensitive', Gio.SettingsBindFlags.INVERT_BOOLEAN);
  fontGroup.add(customFont);

  const colorGroup = new Adw.PreferencesGroup({ title: 'Colors' });
  page.add(colorGroup);
  const colorScheme = new Adw.ComboRow({ title: 'Color scheme', model: Gtk.StringList.new(SCHEME_LABELS) });
  bindChoiceRow(colorScheme, settings, 'color-scheme', [...SCHEME_IDS]);
  colorGroup.add(colorScheme);
  const opacity = spinRow({ title: 'Background opacity', subtitle: 'Percent', min: 50, max: 100, step: 1 });
  settings.bind('background-opacity', opacity, 'value', Gio.SettingsBindFlags.DEFAULT);
  colorGroup.add(opacity);

  return { page, rows: { useSystemFont, customFont, fontButton, colorScheme, opacity } };
}
