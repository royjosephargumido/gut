import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';

import { isSideEdge } from '../common/geometry.js';
import { spinRow } from './rows.js';

export function buildSizePage(settings) {
  const page = new Adw.PreferencesPage({ title: 'Size', icon_name: 'view-fullscreen-symbolic' });
  const group = new Adw.PreferencesGroup({
    title: 'Window size',
    description: 'Measured from the screen edge set in Window position on the Behavior page',
  });
  page.add(group);

  const width = spinRow({ title: 'Length along edge', min: 20, max: 100, step: 1 });
  settings.bind('width-percent', width, 'value', Gio.SettingsBindFlags.DEFAULT);
  group.add(width);

  const height = spinRow({ title: 'Depth from edge', min: 15, max: 100, step: 1 });
  settings.bind('height-percent', height, 'value', Gio.SettingsBindFlags.DEFAULT);
  group.add(height);

  // On the left or right edge the length runs along the monitor height and the depth across its width.
  const syncSubtitles = () => {
    const side = isSideEdge(settings.get_string('window-position'));
    width.subtitle = `Percent of the monitor ${side ? 'height' : 'width'}`;
    height.subtitle = `Percent of the monitor ${side ? 'width' : 'height'}`;
  };
  syncSubtitles();
  const positionId = settings.connect('changed::window-position', syncSubtitles);
  page.connect('destroy', () => settings.disconnect(positionId));

  return { page, rows: { width, height } };
}
