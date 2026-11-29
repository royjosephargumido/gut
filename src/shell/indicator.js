// gut top bar icon: left click toggles gut, right click opens its menu.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

export const GutIndicator = GObject.registerClass(
  {
    GTypeName: 'GutIndicator',
  },
  class GutIndicator extends PanelMenu.Button {
    _init({ onToggle, onConfigure, onAbout }) {
      super._init(0.5, 'gut', false);
      this.icon = new St.Icon({
        icon_name: 'utilities-terminal-symbolic',
        fallback_icon_name: 'application-x-executable-symbolic',
        style_class: 'system-status-icon',
      });
      this.add_child(this.icon);
      // GNOME 50 toggles the menu from a private ClickGesture on any button.
      if (this._clickGesture) this._clickGesture.set_required_button(Clutter.BUTTON_SECONDARY);
      else console.warn('gut: the panel button has no click gesture, so the icon opens its menu on every button');
      const primary = new Clutter.ClickGesture({ required_button: Clutter.BUTTON_PRIMARY });
      primary.connect('recognize', () => onToggle());
      this.add_action(primary);
      this.menu.addAction('Configuration', () => onConfigure());
      this.menu.addAction('About', () => onAbout());
    }
  }
);
