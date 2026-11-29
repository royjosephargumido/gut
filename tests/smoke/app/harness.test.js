// Guards the smoke harness itself: test shells must never see the developer's
// real HOME, where bash writes (and truncates) its history file.
import GLib from 'gi://GLib';
import { assert, assertEqual, run } from './lib/harness.js';

run([
  [
    'HOME is inside the smoke directory',
    () => {
      const dir = GLib.getenv('GUT_SMOKE_DIR');
      assert(dir && dir !== '/', `GUT_SMOKE_DIR is set (${dir})`);
      const home = GLib.get_home_dir();
      assert(home.startsWith(`${dir}/`), `home ${home} is inside ${dir}`);
    },
  ],
  [
    'HISTFILE is /dev/null',
    () => {
      assertEqual(GLib.getenv('HISTFILE'), '/dev/null', 'HISTFILE');
    },
  ],
]);
