// Small helpers shared by the preference pages.
import Adw from 'gi://Adw?version=1';
import Gtk from 'gi://Gtk?version=4.0';

export function bindChoiceRow(row, settings, key, values) {
  const sync = () => {
    const index = values.indexOf(settings.get_string(key));
    row.selected = Math.max(index, 0);
  };
  sync();
  const id = settings.connect(`changed::${key}`, sync);
  row.connect('notify::selected', () => {
    const value = values[row.selected];
    if (value !== undefined && value !== settings.get_string(key)) settings.set_string(key, value);
  });
  row.connect('destroy', () => settings.disconnect(id));
}

export function spinRow({ title, subtitle = '', min, max, step }) {
  return new Adw.SpinRow({
    title,
    subtitle,
    adjustment: new Gtk.Adjustment({ lower: min, upper: max, step_increment: step, page_increment: step * 10 }),
  });
}

export function applyCapturedShortcut(settings, key, result) {
  if (result === null) return;
  settings.set_strv(key, result === '' ? [] : [result]);
}
