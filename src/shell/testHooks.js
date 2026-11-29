// D-Bus hooks for end-to-end tests. Exported only when GUT_TEST_HOOKS=1.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

export const TEST_HOOKS_PATH = '/io/github/royjosephargumido/Gut/TestHooks';
export const TEST_HOOKS_INTERFACE = 'io.github.royjosephargumido.Gut.TestHooks';

const XML = `
<node>
  <interface name="${TEST_HOOKS_INTERFACE}">
    <method name="Toggle"/>
    <method name="Hide"/>
    <method name="CaptureArea">
      <arg type="i" direction="in" name="x"/>
      <arg type="i" direction="in" name="y"/>
      <arg type="i" direction="in" name="width"/>
      <arg type="i" direction="in" name="height"/>
      <arg type="s" direction="in" name="path"/>
    </method>
    <method name="GetState">
      <arg type="s" direction="out" name="json"/>
    </method>
    <method name="GetIndicator">
      <arg type="s" direction="out" name="json"/>
    </method>
    <method name="ClickIndicator">
      <arg type="u" direction="in" name="button"/>
    </method>
    <method name="MovePointer">
      <arg type="i" direction="in" name="x"/>
      <arg type="i" direction="in" name="y"/>
    </method>
    <method name="MoveResizeWindow">
      <arg type="i" direction="in" name="x"/>
      <arg type="i" direction="in" name="y"/>
      <arg type="i" direction="in" name="width"/>
      <arg type="i" direction="in" name="height"/>
    </method>
    <method name="CloseIndicatorMenu"/>
    <method name="ActivateMenuItem">
      <arg type="i" direction="in" name="index"/>
    </method>
    <method name="GetWindows">
      <arg type="s" direction="out" name="json"/>
    </method>
    <method name="CloseWindows">
      <arg type="s" direction="in" name="wmClassOrAppId"/>
    </method>
  </interface>
</node>`;

const PRESS_DELAY_MS = 30;
// The release must come at least 60 ms after the press for the click to count.
const RELEASE_DELAY_MS = 80;

function menuItems(indicator) {
  return indicator.menu._getMenuItems().filter(item => item instanceof PopupMenu.PopupBaseMenuItem);
}

function activateMenuItem(indicator, index) {
  const item = indicator ? menuItems(indicator)[index] : undefined;
  if (!item) throw new Error(`gut: no menu item ${index}`);
  item.activate(Clutter.get_current_event());
}

function describeWindows() {
  return {
    windows: global.display
      .list_all_windows()
      .map(window => [window.get_wm_class(), window.get_title(), window.get_gtk_application_id()]),
    focus: global.display.focus_window?.get_wm_class() ?? null,
  };
}

function closeWindows(wmClassOrAppId) {
  // A D-Bus call has no current event, so global.get_current_time() is 0, which
  // Mutter rejects as the serial of the ping that delete() sends.
  const time = global.display.get_current_time_roundtrip();
  for (const window of global.display.list_all_windows()) {
    if (window.get_wm_class() === wmClassOrAppId || window.get_gtk_application_id() === wmClassOrAppId)
      window.delete(time);
  }
}

function describeIndicator(indicator, uuid) {
  if (!indicator) {
    return {
      present: false,
      parentName: null,
      iconName: null,
      hasIcon: false,
      items: [],
      menuOpen: false,
      overviewVisible: Main.overview.visible,
    };
  }
  const iconName = indicator.icon.icon_name;
  return {
    present: Main.panel.statusArea[uuid] === indicator,
    parentName: indicator.container.get_parent()?.get_name() ?? null,
    iconName,
    hasIcon: new St.IconTheme().has_icon(iconName),
    items: menuItems(indicator).map(item => item.label.text),
    menuOpen: indicator.menu.isOpen,
    overviewVisible: Main.overview.visible,
  };
}

function after(ms, callback) {
  GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    callback();
    return GLib.SOURCE_REMOVE;
  });
}

// Paints the stage afresh and saves the stage area as PNG at `path`.
async function captureArea(x, y, width, height, path) {
  const [content, scale] = await new Shell.Screenshot().screenshot_stage_to_content();
  const stream = Gio.File.new_for_path(path).replace(null, false, Gio.FileCreateFlags.NONE, null);
  try {
    await Shell.Screenshot.composite_to_stream(
      content.get_texture(),
      x,
      y,
      width,
      height,
      scale,
      null,
      0,
      0,
      1,
      stream
    );
  } finally {
    stream.close(null);
  }
}

export function exportTestHooks({ uuid, toggle, hide, getState, getIndicator, getWindow }) {
  if (GLib.getenv('GUT_TEST_HOOKS') !== '1') return null;
  // captureArea awaits these, so promisify them here instead of relying on GNOME
  // Shell's screenshot.js to have done it. A second call changes nothing.
  Gio._promisify(Shell.Screenshot.prototype, 'screenshot_stage_to_content');
  Gio._promisify(Shell.Screenshot, 'composite_to_stream');
  let pointer = global.stage.context
    .get_backend()
    .get_default_seat()
    .create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
  const exported = Gio.DBusExportedObject.wrapJSObject(XML, {
    Toggle: () => toggle(),
    Hide: () => hide(),
    CaptureAreaAsync: ([x, y, width, height, path], invocation) => {
      captureArea(x, y, width, height, path).then(
        () => invocation.return_value(null),
        e => invocation.return_dbus_error(`${TEST_HOOKS_INTERFACE}.Error`, `${e}`)
      );
    },
    GetState: () => JSON.stringify(getState()),
    GetIndicator: () => JSON.stringify(describeIndicator(getIndicator(), uuid)),
    ClickIndicatorAsync: ([button], invocation) => {
      const indicator = getIndicator();
      if (!indicator) {
        invocation.return_dbus_error(`${TEST_HOOKS_INTERFACE}.Error`, 'no indicator');
        return;
      }
      // Keep the device for the whole click even if the hooks are unexported meanwhile.
      const device = pointer;
      const [x, y] = indicator.get_transformed_position();
      const [width, height] = indicator.get_transformed_size();
      device.notify_absolute_motion(GLib.get_monotonic_time(), x + width / 2, y + height / 2);
      after(PRESS_DELAY_MS, () => {
        device.notify_button(GLib.get_monotonic_time(), button, Clutter.ButtonState.PRESSED);
        after(RELEASE_DELAY_MS, () => {
          device.notify_button(GLib.get_monotonic_time(), button, Clutter.ButtonState.RELEASED);
          invocation.return_value(null);
        });
      });
    },
    MovePointer: (x, y) => pointer.notify_absolute_motion(GLib.get_monotonic_time(), x, y),
    // Moves and resizes the drop-down from outside gut, as a late configure does.
    MoveResizeWindow: (x, y, width, height) => getWindow()?.move_resize_frame(false, x, y, width, height),
    CloseIndicatorMenu: () => getIndicator()?.menu.close(),
    ActivateMenuItem: index => activateMenuItem(getIndicator(), index),
    GetWindows: () => JSON.stringify(describeWindows()),
    CloseWindows: wmClassOrAppId => closeWindows(wmClassOrAppId),
  });
  exported.export(Gio.DBus.session, TEST_HOOKS_PATH);
  return {
    unexport: () => {
      exported.unexport();
      pointer = null;
    },
  };
}
