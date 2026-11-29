// Test fixture: an extension that does nothing (see rebase.test.js).
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

export default class DummyExtension extends Extension {
  enable() {}

  disable() {}
}
