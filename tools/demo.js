// Records the README demo: the real gut window plays a short scene, and
// every frame is saved as raw RGBA for tools/encode-gif.mjs. Run it through
// tools/demo.sh, which starts a headless GNOME Shell for it.
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk?version=4.0';
import 'gi://Vte?version=3.91';
import System from 'system';

import { Column } from '../src/app/column.js';
import { loadSettings } from '../src/app/settings.js';
import { GutWindow, loadStyles } from '../src/app/window.js';
import { PALETTES } from '../src/common/palettes.js';

const [framesDir] = System.programArgs;
const repo = GLib.getenv('GUT_REPO');
const BASH = ['/bin/bash', '--norc', '--noprofile'];
const FRAME_MS = 100;
const SCALE = 0.8;

Adw.init();
Adw.StyleManager.get_default().color_scheme = Adw.ColorScheme.FORCE_DARK;
const app = new Adw.Application({ application_id: 'io.github.royjosephargumido.Gut.Demo' });
app.register(null);
loadStyles();
const settings = loadSettings(repo);

const window = new GutWindow({
  application: app,
  settings,
  standalone: false,
  createColumn: cwd => {
    const column = new Column({ cwd, shellArgv: BASH });
    column.applyAppearance({
      font: 'Monospace 11',
      palette: PALETTES['gnome-dark'],
      opacityPercent: 100,
      scrollbackLines: 1000,
    });
    column.spawn().catch(() => {});
    return column;
  },
  onPreferences: () => {},
  onHide: () => {},
});
window.set_default_size(1100, 480);
window.tabs.restore({
  version: 2,
  activeTab: 0,
  tabs: [
    { focusedRow: 0, rows: [{ fraction: 1, focusedColumn: 0, columns: [{ cwd: repo, fraction: 1, name: 'Source' }] }] },
  ],
});
window.present();

const sleep = ms =>
  new Promise(resolve =>
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    })
  );
const columns = () => window.tabs.focusedStack.columns;

async function type(column, text) {
  for (const char of text) {
    column.feedInput(char);
    await sleep(45);
  }
  await sleep(250);
  column.feedInput('\r');
}

// Frames
let frame = 0;
let size = null;
function capture() {
  const width = window.get_width();
  const height = window.get_height();
  const outWidth = Math.round(width * SCALE);
  const outHeight = Math.round(height * SCALE);
  const snapshot = new Gtk.Snapshot();
  snapshot.scale(SCALE, SCALE);
  new Gtk.WidgetPaintable({ widget: window }).snapshot(snapshot, width, height);
  const node = snapshot.to_node();
  if (!node) return;
  const viewport = new Graphene.Rect().init(0, 0, outWidth, outHeight);
  const texture = window.get_renderer().render_texture(node, viewport);
  const downloader = Gdk.TextureDownloader.new(texture);
  downloader.set_format(Gdk.MemoryFormat.R8G8B8A8);
  const [bytes, stride] = downloader.download_bytes();
  size = { width: texture.get_width(), height: texture.get_height(), stride: Number(stride) };
  const name = String(frame++).padStart(4, '0');
  GLib.file_set_contents(GLib.build_filenamev([framesDir, `${name}.rgba`]), bytes.get_data());
}

async function scene() {
  await sleep(1200);
  const recorder = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FRAME_MS, () => {
    capture();
    return GLib.SOURCE_CONTINUE;
  });

  const [source] = columns();
  await sleep(700);
  window.activateAction('new-column');
  await sleep(700);
  window.activateAction('new-row');
  await sleep(800);
  const [, tests, server] = columns();
  tests.setCustomTitle('Tests');
  server.setCustomTitle('Server');
  await sleep(300);

  source.grabTerminalFocus();
  await type(source, 'ls --color=always src/app');
  await sleep(700);

  tests.grabTerminalFocus();
  tests.setCommand('bun run test 2>&1 | tail -5');
  await sleep(300);
  tests.playButton.emit('clicked');
  await sleep(1500);

  // Play starts the server, then restarts it: Ctrl+C first, then the command again.
  server.grabTerminalFocus();
  server.setCommand('while true; do echo "serving at $(date +%T)"; sleep 1; done');
  await sleep(300);
  server.playButton.emit('clicked');
  await sleep(3200);
  server.playButton.emit('clicked');
  await sleep(2600);

  GLib.source_remove(recorder);
  GLib.file_set_contents(
    GLib.build_filenamev([framesDir, 'frames.json']),
    JSON.stringify({ ...size, frameMs: FRAME_MS, count: frame })
  );
  print(`gut: recorded ${frame} frames (${size.width}x${size.height})`);
}

const loop = new GLib.MainLoop(null, false);
scene().then(
  () => loop.quit(),
  e => {
    printerr(`gut: demo failed: ${e.message}\n${e.stack}`);
    loop.quit();
    System.exit(1);
  }
);
loop.run();
