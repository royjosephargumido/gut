// Stacks the second virtual monitor directly above the primary and checks that
// the drop-down's slides paint nothing on it, and that a terminal's new output
// shows while the window slides, using fresh stage paints read back as PNG.

import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { loadSettings } from '../../../src/app/settings.js';
import { assert, assertEqual, run, sleep, waitFor } from '../app/lib/harness.js';

const GUT = 'gut@royjosephargumido.github.io';
const APP_ID = 'io.github.royjosephargumido.Gut';
const HOOKS_PATH = '/io/github/royjosephargumido/Gut/TestHooks';
const HOOKS_IFACE = 'io.github.royjosephargumido.Gut.TestHooks';
const DISPLAY_CONFIG = [
  'org.gnome.Mutter.DisplayConfig',
  '/org/gnome/Mutter/DisplayConfig',
  'org.gnome.Mutter.DisplayConfig',
];
const EXTENSIONS = ['org.gnome.Shell.Extensions', '/org/gnome/Shell/Extensions', 'org.gnome.Shell.Extensions'];
// extension.sh starts a 1280x800 primary and a 1280x720 second monitor.
const LOWER = { x: 0, y: 720, width: 1280, height: 800 };
const UPPER = { x: 0, y: 0, width: 1280, height: 720 };
// The primary after a layout change that puts the second monitor to its right.
const LEFT = { x: 0, y: 0, width: 1280, height: 800 };
const CAPTURE = GLib.build_filenamev([GLib.getenv('GUT_SMOKE_DIR'), 'monitors-capture.png']);
// A pixel counts as changed when a color channel differs from the reference by more than this.
const PIXEL_TOLERANCE = 24;
// A capture shows the drop-down when more pixels than this differ from a capture without it.
const MIN_GUT_PIXELS = 10000;
const WATCH_TIMEOUT_MS = 20000;
// The first layout change of a session shows a grey background for about 200 ms
// and fades the wallpaper in until about 1.5 s; later changes repaint at once.
// A reference capture waits until its monitor has not changed for this long.
const SETTLED_MS = 1000;
// The Shell handles a disable of gut only after a settings write, which can land
// too late in a slide, so a detach test runs its slide at most this many times.
const DETACH_ATTEMPTS = 5;
// A window left this far above its resting place paints on the upper monitor,
// below its 25 px shadow and the 7 px between the actor and the monitor's top.
const VISIBLE_DEPTH_PX = 50;
// Written to a shell's pseudo-terminal, these fill the whole terminal with one color.
const FILL_RED = '\x1b[48;2;255;0;0m\x1b[2J';
const FILL_BLUE = '\x1b[48;2;0;0;255m\x1b[2J';
const RESET_TERMINAL = '\x1b[0m\x1b[2J\x1b[H';
// Colors are counted on every COLOR_STEP-th pixel of every COLOR_STEP-th row.
const COLOR_STEP = 4;
const MIN_COLOR_SAMPLES = 400;
// The terminal output changes only once the window is this far into its slide.
const SWITCH_TRANSLATION_PX = 50;
const settings = loadSettings();

function call(name, path, iface, method, params = null, replyType = null) {
  return Gio.DBus.session.call_sync(
    name,
    path,
    iface,
    method,
    params,
    replyType ? new GLib.VariantType(replyType) : null,
    Gio.DBusCallFlags.NONE,
    20000,
    null
  );
}
const hook = (method, params = null, replyType = null) =>
  call('org.gnome.Shell', HOOKS_PATH, HOOKS_IFACE, method, params, replyType);
const state = () => JSON.parse(hook('GetState', null, '(s)').deepUnpack()[0]);
const displayState = () => call(...DISPLAY_CONFIG, 'GetCurrentState').recursiveUnpack();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// GetState, or null while gut is disabled and its hooks are not exported.
function tryState() {
  try {
    return state();
  } catch {
    return null;
  }
}

function logicalMonitors() {
  return displayState()[2].map(([x, y, , , primary, monitors]) => ({ connector: monitors[0][0], x, y, primary }));
}

// Applies `layout` temporarily, keeping each monitor's current mode.
function applyLayout(layout) {
  const [serial, monitors] = displayState();
  const mode = connector => monitors.find(m => m[0][0] === connector)[1].find(m => m[6]['is-current'])[0];
  call(
    ...DISPLAY_CONFIG,
    'ApplyMonitorsConfig',
    new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', [
      serial,
      1,
      layout.map(l => [l.x, l.y, 1.0, 0, l.primary, [[l.connector, mode(l.connector), {}]]]),
      {},
    ])
  );
}

function capture(rect) {
  hook('CaptureArea', new GLib.Variant('(iiiis)', [rect.x, rect.y, rect.width, rect.height, CAPTURE]));
  const pixbuf = GdkPixbuf.Pixbuf.new_from_file(CAPTURE);
  Gio.File.new_for_path(CAPTURE).delete(null);
  return pixbuf;
}

function changedPixels(image, reference, tolerance = PIXEL_TOLERANCE) {
  const a = image.get_pixels();
  const b = reference.get_pixels();
  const channels = image.get_n_channels();
  const stride = image.get_rowstride();
  const rowBytes = image.get_width() * channels;
  const height = image.get_height();
  let count = 0;
  for (let row = 0; row < height; row++) {
    for (let i = row * stride; i < row * stride + rowBytes; i += channels) {
      if (
        Math.abs(a[i] - b[i]) > tolerance ||
        Math.abs(a[i + 1] - b[i + 1]) > tolerance ||
        Math.abs(a[i + 2] - b[i + 2]) > tolerance
      )
        count++;
    }
  }
  return count;
}

// Captures every rectangle in `rects` until none of them changed for SETTLED_MS,
// and returns the last captures.
async function settledCaptures(rects) {
  let previous = rects.map(capture);
  let unchangedSince = GLib.get_monotonic_time();
  await waitFor(
    () => {
      const current = rects.map(capture);
      if (current.some((image, i) => changedPixels(image, previous[i], 0) > 0))
        unchangedSince = GLib.get_monotonic_time();
      previous = current;
      return GLib.get_monotonic_time() - unchangedSince >= SETTLED_MS * 1000;
    },
    `settled captures of ${JSON.stringify(rects)}`,
    20000
  );
  return previous;
}

function colorSamples(image) {
  const pixels = image.get_pixels();
  const channels = image.get_n_channels();
  const stride = image.get_rowstride();
  const width = image.get_width();
  const height = image.get_height();
  let red = 0;
  let blue = 0;
  for (let row = 0; row < height; row += COLOR_STEP) {
    for (let column = 0; column < width; column += COLOR_STEP) {
      const i = row * stride + column * channels;
      const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
      if (r > 200 && g < 60 && b < 60) red++;
      else if (b > 200 && r < 60 && g < 60) blue++;
    }
  }
  return { red, blue };
}

// The pseudo-terminals of every shell the app at `appPid` runs, found through /proc.
function appTerminals(appPid) {
  const parents = new Map();
  const proc = Gio.File.new_for_path('/proc').enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
  for (let info = proc.next_file(null); info; info = proc.next_file(null)) {
    if (!/^\d+$/.test(info.get_name())) continue;
    try {
      const stat = new TextDecoder().decode(GLib.file_get_contents(`/proc/${info.get_name()}/stat`)[1]);
      // The fields after "pid (comm) " are the state, then the parent pid.
      parents.set(Number(info.get_name()), Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]));
    } catch {
      // The process exited while the list was read.
    }
  }
  proc.close(null);
  const terminals = new Set();
  const tree = [appPid];
  for (let i = 0; i < tree.length; i++) {
    for (const [pid, parent] of parents) {
      if (parent !== tree[i]) continue;
      tree.push(pid);
      try {
        const input = GLib.file_read_link(`/proc/${pid}/fd/0`);
        if (input.startsWith('/dev/pts/')) terminals.add(input);
      } catch {
        // The process exited or its input is not readable.
      }
    }
  }
  return [...terminals];
}

function writeTerminals(terminals, text) {
  for (const terminal of terminals) {
    const stream = Gio.File.new_for_path(terminal).append_to(Gio.FileCreateFlags.NONE, null);
    try {
      stream.write_all(new TextEncoder().encode(text), null);
    } finally {
      stream.close(null);
    }
  }
}

function inside(rect, monitor) {
  return (
    rect.x >= monitor.x &&
    rect.y >= monitor.y &&
    rect.x + rect.width <= monitor.x + monitor.width &&
    rect.y + rect.height <= monitor.y + monitor.height
  );
}

const processExists = pid => GLib.file_test(`/proc/${pid}`, GLib.FileTest.EXISTS);

function appOnBus() {
  const reply = call(
    'org.freedesktop.DBus',
    '/org/freedesktop/DBus',
    'org.freedesktop.DBus',
    'NameHasOwner',
    new GLib.Variant('(s)', [APP_ID]),
    '(b)'
  );
  return reply.deepUnpack()[0];
}

// A stopped app handles no hide or quit the Shell sends, so its window stays mapped.
function signalProcess(pid, signal) {
  Gio.Subprocess.new(['kill', `-${signal}`, `${pid}`], Gio.SubprocessFlags.NONE).wait_check(null);
}

// A pointer barrier, such as the hot corner's, can hold back a motion, so the
// motion repeats until the pointer is there.
async function movePointer({ x, y }) {
  await waitFor(
    () => {
      hook('MovePointer', new GLib.Variant('(ii)', [x, y]));
      return same(state().pointer, [x, y]);
    },
    `the pointer at ${x}, ${y}`,
    10000
  );
}

// Runs every step, also after one throws, then throws the first error.
async function runSteps(steps) {
  const errors = [];
  for (const step of steps) {
    try {
      await step();
    } catch (e) {
      errors.push(e);
    }
  }
  if (errors.length > 0) throw errors[0];
}

async function hideDropdown() {
  await waitFor(() => !state().starting, 'app started', 20000);
  if (!state().windowVisible) return;
  hook('Hide');
  await waitFor(() => !state().windowVisible, 'drop-down hidden', 10000);
}

// Runs `body` with the lower primary monitor under the upper one and gut on the
// primary with a `durationMs` slide. `body` gets captures of both monitors
// without gut and both connectors. Every cleanup step runs, also after `body`
// or an earlier step throws.
async function onStackedMonitors(body, { durationMs = 500 } = {}) {
  const original = logicalMonitors();
  const primary = original.find(m => m.primary).connector;
  const other = original.find(m => !m.primary).connector;
  await runSteps([
    async () => {
      applyLayout([
        { connector: primary, x: LOWER.x, y: LOWER.y, primary: true },
        { connector: other, x: UPPER.x, y: UPPER.y, primary: false },
      ]);
      await waitFor(() => logicalMonitors().some(m => m.primary && m.y === LOWER.y), 'stacked monitors', 10000);
      settings.set_string('monitor', 'primary');
      settings.set_boolean('hide-on-focus-loss', false);
      settings.set_int('animation-duration-ms', durationMs);
      settings.reset('window-position');
      Gio.Settings.sync();
      const expected = {
        monitor: 'primary',
        hideOnFocusLoss: false,
        animationDurationMs: durationMs,
        windowPosition: 'top',
      };
      await waitFor(() => same(state().settings, expected), 'the Shell reads the new settings', 10000);
      await hideDropdown();
      const [upper, lower] = await settledCaptures([UPPER, LOWER]);
      await body({ upper, lower, primary, other });
    },
    () => hideDropdown(),
    async () => {
      applyLayout(original);
      await waitFor(() => same(logicalMonitors(), original), 'original monitors', 10000);
    },
    () => settings.reset('monitor'),
    () => settings.reset('hide-on-focus-loss'),
    () => settings.reset('animation-duration-ms'),
    () => Gio.Settings.sync(),
  ]);
}

// Reads the state until `done(state)` holds, and records `record(state, samples)` for each read before that.
async function watch(done, record) {
  const deadline = GLib.get_monotonic_time() + WATCH_TIMEOUT_MS * 1000;
  const samples = [];
  for (;;) {
    const s = state();
    if (done(s)) return samples;
    if (GLib.get_monotonic_time() > deadline)
      throw new Error(`timed out watching the drop-down: ${JSON.stringify(samples)}`);
    samples.push(record(s, samples));
    await sleep(10);
  }
}

const slideSample = s => ({
  animating: s.animating,
  ty: s.slide.actorTranslationY,
  opacity: s.slide.actorOpacity,
  clipBoxes: s.slide.clipBoxes,
  slidingIn: s.slide.slidingIn,
  slideOutQueued: s.slide.slideOutQueued,
});

const slideInUnderWay = s =>
  s.animating && s.slide.slidingIn && s.slide.actorTranslationY !== null && s.slide.actorTranslationY > -250;

// The gut pixels in a capture of `area`, and whether a slide still runs once the capture is taken.
function captureDuringSlide(area, reference) {
  const changed = changedPixels(capture(area), reference);
  return { changed, animating: state().animating };
}

const showsDropdown = result => result?.animating && result.changed > MIN_GUT_PIXELS;

// Captures the upper monitor until `done(state)` holds, recording the slide state
// before each capture. Until one capture shows the drop-down during the slide,
// it also captures the lower monitor while the window is well into its slide.
function watchUpper(references, done) {
  return watch(done, (s, samples) => {
    const sample = { ...slideSample(s), changed: changedPixels(capture(UPPER), references.upper), lower: null };
    if (
      s.animating &&
      sample.ty !== null &&
      sample.ty > -250 &&
      sample.ty < -50 &&
      !samples.some(earlier => showsDropdown(earlier.lower))
    )
      sample.lower = captureDuringSlide(LOWER, references.lower);
    return sample;
  });
}

function assertStayedOnLower(samples, label) {
  const translated = samples.filter(sample => sample.ty !== null && sample.ty < -100);
  assert(
    translated.length > 0,
    `${label}: a capture while the window is more than 100 px into its slide (${JSON.stringify(samples)})`
  );
  assertEqual(
    samples.filter(sample => sample.changed > 0),
    [],
    `${label}: captures with gut pixels on the upper monitor`
  );
  for (const sample of samples.filter(s => s.animating && s.ty !== null)) {
    assertEqual(sample.clipBoxes, [LOWER], `${label}: the sliding window is clipped to the lower monitor`);
    assertEqual(sample.opacity, 0, `${label}: only the clipped clone paints while the window slides`);
  }
  assert(
    samples.some(sample => showsDropdown(sample.lower)),
    `${label}: a capture of the lower monitor during the slide shows the drop-down (${JSON.stringify(samples)})`
  );
}

// Shows the drop-down with every terminal filled red, and returns the terminals
// and the drop-down's rectangle once a capture shows the red.
async function showRedTerminals() {
  hook('Toggle');
  await waitFor(
    () => {
      const s = state();
      return s.windowVisible && !s.animating;
    },
    'drop-down shown',
    20000
  );
  const { appPid, rect } = state();
  let terminals = [];
  await waitFor(
    () => {
      terminals = appTerminals(appPid);
      return terminals.length > 0;
    },
    "the app's terminals",
    10000
  );
  writeTerminals(terminals, FILL_RED);
  await waitFor(() => colorSamples(capture(rect)).red > MIN_COLOR_SAMPLES, 'red terminals on screen', 10000);
  return { terminals, rect };
}

// Captures `area` until `done(state)` holds. The first capture taken more than
// SWITCH_TRANSLATION_PX into the slide that shows red turns every terminal blue,
// so a later capture taken during the slide shows blue only if the terminal
// drew its new output while the window was sliding.
function watchOutput(area, terminals, done) {
  const deadline = GLib.get_monotonic_time() + WATCH_TIMEOUT_MS * 1000;
  const samples = [];
  let switched = false;
  for (;;) {
    const colors = colorSamples(capture(area));
    const s = state();
    if (done(s)) return samples;
    if (GLib.get_monotonic_time() > deadline)
      throw new Error(`timed out watching the terminal output: ${JSON.stringify(samples)}`);
    samples.push({ animating: s.animating, ty: s.slide.actorTranslationY, switched, ...colors });
    if (
      !switched &&
      s.animating &&
      s.slide.actorTranslationY < -SWITCH_TRANSLATION_PX &&
      colors.red > MIN_COLOR_SAMPLES
    ) {
      writeTerminals(terminals, FILL_BLUE);
      switched = true;
    }
  }
}

function assertOutputDrawnDuringSlide(samples, label) {
  assert(
    samples.some(sample => !sample.switched && sample.animating && sample.red > MIN_COLOR_SAMPLES),
    `${label}: a capture during the slide shows the red terminal (${JSON.stringify(samples)})`
  );
  assert(
    samples.some(sample => sample.switched && sample.animating && sample.blue > MIN_COLOR_SAMPLES),
    `${label}: a capture during the same slide shows the terminal's new blue output (${JSON.stringify(samples)})`
  );
}

function assertNoClipAttached(label, monitor = LOWER) {
  const { slide, rect } = state();
  assertEqual(
    [slide.clipBoxes, slide.actorOpacity, slide.actorTranslationY, slide.actorHasClip],
    [[], 255, 0, false],
    `${label}: clip boxes, actor opacity, translation and actor clip`
  );
  assert(inside(rect, monitor), `${label}: the drop-down is on its monitor (${JSON.stringify(rect)})`);
}

async function showSettled() {
  hook('Toggle');
  await waitFor(
    () => {
      const s = state();
      return s.windowVisible && !s.animating;
    },
    'drop-down shown',
    20000
  );
}

// Disables gut for real and enables it again, and returns how many milliseconds
// after the monotonic time `since` (in microseconds) its hooks were gone.
async function disableAndEnableGut(since) {
  call(...EXTENSIONS, 'DisableExtension', new GLib.Variant('(s)', [GUT]), '(b)');
  await waitFor(() => tryState() === null, 'gut disabled', 10000);
  const elapsedMs = (GLib.get_monotonic_time() - since) / 1000;
  call(...EXTENSIONS, 'EnableExtension', new GLib.Variant('(s)', [GUT]), '(b)');
  await waitFor(() => tryState() !== null, 'gut enabled again', 10000);
  return elapsedMs;
}

// With the app at `appPid` stopped, `detach()` detaches the window through a
// disable of gut. Then the window, still mapped because the app cannot quit,
// must paint nothing on the upper monitor, show on the lower one, and leave no
// clip box. Afterwards the app resumes and quits.
async function assertDetachStaysOnLower(references, label, appPid, detach) {
  await runSteps([
    async () => {
      await detach();
      assertEqual(state().slide.clipBoxes, [], `${label}: clip boxes after the detach`);
      assertEqual(
        changedPixels(capture(UPPER), references.upper),
        0,
        `${label}: gut pixels on the upper monitor after the detach`
      );
      const shown = changedPixels(capture(LOWER), references.lower);
      assert(shown > MIN_GUT_PIXELS, `${label}: the detached window shows on the lower monitor (${shown} px)`);
    },
    () => signalProcess(appPid, 'CONT'),
    () => waitFor(() => !processExists(appPid) && !appOnBus(), `${label}: the app quit`, 10000),
  ]);
}

const slideStarted = (kind, s) =>
  s.animating &&
  s.slide.actorTranslationY !== null &&
  (kind === 'in'
    ? s.slide.slidingIn && s.slide.actorTranslationY > -s.expectedRect.height
    : !s.slide.slidingIn && s.slide.actorTranslationY < -VISIBLE_DEPTH_PX);

// How long from state `s` the sliding window stays more than VISIBLE_DEPTH_PX
// above its resting place. With p the elapsed fraction, a slide-in moves the
// window to -height * (1 - p)^2 and a slide-out to -actorHeight * p^2, which
// stays that far up until the slide ends.
function visibleMsLeft(kind, s) {
  const depth = -s.slide.actorTranslationY;
  const duration = s.settings.animationDurationMs;
  if (kind === 'out') return duration * (1 - Math.sqrt(depth / s.slide.actorHeight));
  const height = s.expectedRect.height;
  return duration * (Math.sqrt(depth / height) - Math.sqrt(VISIBLE_DEPTH_PX / height));
}

// Disables gut while a slide-`kind` runs, with the app stopped, and checks where
// the detached window paints. A disable that lands once the window is close to
// rest still checks the window, and the slide runs again, up to DETACH_ATTEMPTS times.
async function detachDuringSlide(references, kind) {
  const label = `slide-${kind}`;
  const late = [];
  for (let attempt = 0; attempt < DETACH_ATTEMPTS; attempt++) {
    if (kind === 'in') {
      hook('Toggle');
      await waitFor(() => state().slide.slidingIn, 'the slide-in started', 20000);
    } else {
      await showSettled();
    }
    const { appPid } = state();
    let slide = null;
    let msLeft = 0;
    let elapsedMs = 0;
    await assertDetachStaysOnLower(references, label, appPid, async () => {
      if (kind === 'out') {
        signalProcess(appPid, 'STOP');
        hook('Hide');
      }
      await waitFor(
        () => {
          slide = state();
          return slideStarted(kind, slide);
        },
        `the ${label} under way`,
        20000
      );
      if (kind === 'in') {
        signalProcess(appPid, 'STOP');
        slide = state();
      }
      const since = GLib.get_monotonic_time();
      msLeft = visibleMsLeft(kind, slide);
      elapsedMs = await disableAndEnableGut(since);
    });
    if (elapsedMs < msLeft) return;
    late.push({ elapsedMs, msLeft, translationY: slide.slide.actorTranslationY });
  }
  throw new Error(`${label}: no disable landed before its slide ended: ${JSON.stringify(late)}`);
}

run([
  [
    'a slide-in paints nothing on the monitor above',
    async () => {
      await onStackedMonitors(async references => {
        hook('Toggle');
        const samples = await watchUpper(references, s => s.windowVisible && !s.animating);
        assertStayedOnLower(samples, 'slide-in');
        assertNoClipAttached('after the slide-in');
      });
    },
  ],
  [
    'a slide-out paints nothing on the monitor above',
    async () => {
      await onStackedMonitors(async references => {
        await showSettled();
        hook('Hide');
        const samples = await watchUpper(references, s => !s.windowVisible);
        assertStayedOnLower(samples, 'slide-out');
        assertEqual(state().slide.clipBoxes, [], 'no clip box after the slide-out');
        assertEqual(
          changedPixels(capture(UPPER), references.upper),
          0,
          'gut pixels on the upper monitor after the hide'
        );
      });
    },
  ],
  [
    'a slide-out queued during a slide-in paints nothing on the monitor above',
    async () => {
      await onStackedMonitors(async references => {
        hook('Toggle');
        await waitFor(() => slideInUnderWay(state()), 'the slide-in under way', 20000);
        hook('Hide');
        const queued = state().slide;
        assertEqual(
          [queued.slidingIn, queued.slideOutQueued],
          [true, true],
          `right after the hide, the slide-in runs with a slide-out queued (${JSON.stringify(queued)})`
        );
        const samples = await watchUpper(references, s => !s.windowVisible);
        assertStayedOnLower(samples, 'queued slide-out');
        const slideOut = samples.findIndex(sample => !sample.slidingIn);
        assert(
          slideOut >= 0 && samples[slideOut].animating,
          `the queued slide-out runs animated once the slide-in ends (${JSON.stringify(samples)})`
        );
        assertEqual(
          samples.slice(0, slideOut).filter(sample => !sample.slideOutQueued),
          [],
          'samples of the slide-in without the queued slide-out'
        );
        assertEqual(
          samples.slice(slideOut).filter(sample => sample.slidingIn || sample.slideOutQueued),
          [],
          'samples after the slide-in that slide in or still queue a slide-out'
        );
        assertEqual(state().slide.clipBoxes, [], 'no clip box after the queued slide-out');
      });
    },
  ],
  [
    'a terminal draws new output while the drop-down slides out',
    async () => {
      await onStackedMonitors(async () => {
        let terminals = [];
        try {
          const shown = await showRedTerminals();
          terminals = shown.terminals;
          hook('Hide');
          const samples = watchOutput(shown.rect, terminals, s => !s.windowVisible);
          assertOutputDrawnDuringSlide(samples, 'slide-out');
        } finally {
          writeTerminals(terminals, RESET_TERMINAL);
        }
      });
    },
  ],
  [
    'a terminal draws new output while the drop-down slides in',
    async () => {
      await onStackedMonitors(async () => {
        let terminals = [];
        try {
          const shown = await showRedTerminals();
          terminals = shown.terminals;
          await hideDropdown();
          hook('Toggle');
          const samples = watchOutput(shown.rect, terminals, s => s.windowVisible && !s.animating);
          assertOutputDrawnDuringSlide(samples, 'slide-in');
        } finally {
          writeTerminals(terminals, RESET_TERMINAL);
        }
      });
    },
  ],
  [
    'no clip box exists when animation-duration-ms is 0',
    async () => {
      await onStackedMonitors(
        async () => {
          hook('Toggle');
          const showing = await watch(s => s.windowVisible && s.windowFocused, slideSample);
          assertEqual(
            showing.filter(sample => sample.clipBoxes.length > 0 || sample.opacity === 0),
            [],
            'samples with a clip box or a transparent window while the drop-down shows'
          );
          assertNoClipAttached('after the unanimated show');
          const { appPid } = state();
          await runSteps([
            () => {
              signalProcess(appPid, 'STOP');
              hook('Hide');
              const s = state();
              assertEqual(
                [s.windowVisible, s.animating, s.slide.clipBoxes, s.slide.actorOpacity],
                [true, false, [], 255],
                'right after the unanimated hide, before the app hides the window'
              );
            },
            () => signalProcess(appPid, 'CONT'),
          ]);
          const hiding = await watch(s => !s.windowVisible, slideSample);
          assertEqual(
            hiding.filter(sample => sample.clipBoxes.length > 0),
            [],
            'samples with a clip box while the drop-down hides'
          );
        },
        { durationMs: 0 }
      );
    },
  ],
  [
    'an unanimated slide-out queued during a slide-in ends the clip box',
    async () => {
      await onStackedMonitors(async () => {
        hook('Toggle');
        await waitFor(() => state().slide.slidingIn, 'the slide-in started', 20000);
        settings.set_int('animation-duration-ms', 0);
        Gio.Settings.sync();
        await waitFor(() => state().settings.animationDurationMs === 0, 'the Shell reads duration 0', 10000);
        let slide = null;
        await waitFor(
          () => {
            slide = state();
            return slideInUnderWay(slide) || !slide.slide.slidingIn;
          },
          'the slide-in under way',
          20000
        );
        const { appPid } = slide;
        await runSteps([
          async () => {
            signalProcess(appPid, 'STOP');
            hook('Hide');
            const queued = state().slide;
            assertEqual(
              [queued.slidingIn, queued.slideOutQueued, queued.clipBoxes],
              [true, true, [LOWER]],
              'right after the hide, the clipped slide-in runs with a slide-out queued'
            );
            await waitFor(() => !state().animating, 'the slide-in ended', 10000);
            const s = state();
            assertEqual(
              [s.windowVisible, s.slide.clipBoxes],
              [true, []],
              'once the slide-in ends, before the app hides the window: attached, clip boxes'
            );
          },
          () => signalProcess(appPid, 'CONT'),
        ]);
        await waitFor(() => !state().windowVisible, 'drop-down hidden', 10000);
      });
    },
  ],
  [
    'a monitor layout change during a slide moves the clip to the new monitor rectangle',
    async () => {
      await onStackedMonitors(async ({ lower, primary, other }) => {
        hook('Toggle');
        await waitFor(() => slideInUnderWay(state()), 'the slide-in under way', 20000);
        applyLayout([
          { connector: primary, x: LEFT.x, y: LEFT.y, primary: true },
          { connector: other, x: LEFT.width, y: 0, primary: false },
        ]);
        const samples = await watch(
          s => !s.animating,
          (s, earlier) => ({
            ...slideSample(s),
            left:
              s.animating && !earlier.some(sample => showsDropdown(sample.left))
                ? captureDuringSlide(LEFT, lower)
                : null,
          })
        );
        const moved = samples.findIndex(sample => sample.animating && same(sample.clipBoxes, [LEFT]));
        assert(moved >= 0, `the clip moves to the new monitor rectangle during the slide (${JSON.stringify(samples)})`);
        assertEqual(
          samples.slice(moved).filter(sample => sample.animating && !same(sample.clipBoxes, [LEFT])),
          [],
          'samples clipped elsewhere after the clip moved'
        );
        assert(
          samples.some(sample => showsDropdown(sample.left)),
          `a capture of the moved monitor during the slide shows the drop-down (${JSON.stringify(samples)})`
        );
        assertEqual(state().slide.clipBoxes, [], 'no clip box after the slide-in');
      });
    },
  ],
  [
    'a monitor setting change during a slide moves the clip to the new monitor',
    async () => {
      await onStackedMonitors(async () => {
        await runSteps([
          async () => {
            await movePointer({ x: UPPER.x + UPPER.width / 2, y: UPPER.y + UPPER.height / 2 });
            hook('Toggle');
            await waitFor(() => slideInUnderWay(state()), 'the slide-in under way', 20000);
            settings.set_string('monitor', 'pointer');
            Gio.Settings.sync();
            // GSettings returns the new value one dispatch before its
            // 'changed' handlers run, so the clip is checked on its own.
            const samples = await watch(s => !s.animating, slideSample);
            const onUpper = sample => same(sample.clipBoxes, [UPPER]);
            const moved = samples.findIndex(sample => sample.animating && onUpper(sample));
            assert(moved >= 0, `the clip moves to the pointer's monitor during the slide (${JSON.stringify(samples)})`);
            assertEqual(
              samples.slice(0, moved).filter(sample => !same(sample.clipBoxes, [LOWER])),
              [],
              'samples before the clip moved that are not clipped to the lower monitor'
            );
            assertEqual(
              samples.slice(moved).filter(sample => sample.animating && !onUpper(sample)),
              [],
              'samples clipped elsewhere after the clip moved'
            );
            assertNoClipAttached('after the slide-in', UPPER);
          },
          () => movePointer({ x: LOWER.x + LOWER.width / 2, y: LOWER.y + LOWER.height / 2 }),
        ]);
      });
    },
  ],
  [
    'a show on the primary while the pointer is on a smaller monitor keeps the set size',
    async () => {
      await onStackedMonitors(
        async () => {
          await runSteps([
            async () => {
              // Mutter auto-maximizes a new window that covers more than 80 percent of
              // its monitor's work area. At this height the drop-down covers more
              // than that of the upper monitor, where the window first maps, but
              // less than that of the primary.
              settings.set_int('height-percent', 78);
              Gio.Settings.sync();
              await movePointer({ x: UPPER.x + UPPER.width / 2, y: UPPER.y + UPPER.height / 2 });
              await showSettled();
              let s = null;
              try {
                await waitFor(
                  () => {
                    s = state();
                    return same(s.rect, s.expectedRect) && !s.maximized;
                  },
                  'the drop-down at its set size',
                  5000
                );
              } catch (e) {
                throw new Error(
                  `${e.message}: rect ${JSON.stringify(s?.rect)}, expected ${JSON.stringify(
                    s?.expectedRect
                  )}, maximized ${s?.maximized}`,
                  { cause: e }
                );
              }
              assert(inside(s.rect, LOWER), `the drop-down is on the primary (${JSON.stringify(s.rect)})`);
            },
            () => hideDropdown(),
            () => movePointer({ x: LOWER.x + LOWER.width / 2, y: LOWER.y + LOWER.height / 2 }),
            () => settings.reset('height-percent'),
            () => Gio.Settings.sync(),
          ]);
        },
        { durationMs: 0 }
      );
    },
  ],
  [
    'a slide-in from the primary while the pointer is on a smaller monitor keeps one size',
    async () => {
      await onStackedMonitors(async () => {
        await runSteps([
          async () => {
            // See the test above: at this height Mutter would auto-maximize the
            // window it places on the upper monitor.
            settings.set_int('height-percent', 78);
            Gio.Settings.sync();
            await movePointer({ x: UPPER.x + UPPER.width / 2, y: UPPER.y + UPPER.height / 2 });
            hook('Toggle');
            const samples = await watch(
              s => s.windowVisible && !s.animating,
              s => ({
                animating: s.animating,
                maximized: s.maximized,
                ty: s.slide.actorTranslationY,
                size: [s.slide.actorWidth, s.slide.actorHeight],
              })
            );
            const s = state();
            const final = [s.slide.actorWidth, s.slide.actorHeight];
            const moving = samples.filter(
              sample => sample.animating && sample.ty !== null && sample.ty > -s.rect.height
            );
            assert(moving.length > 0, `samples while the window slides in (${JSON.stringify(samples)})`);
            assertEqual(
              moving.filter(sample => !same(sample.size, final)),
              [],
              `samples of the sliding window at another size than its final ${JSON.stringify(final)}`
            );
            assertEqual(
              [samples.filter(sample => sample.maximized), s.slide.wasMaximized],
              [[], false],
              'samples of a maximized window, and whether the window was ever maximized'
            );
            assertEqual(s.rect, s.expectedRect, 'the drop-down rect after the slide-in');
          },
          () => hideDropdown(),
          () => movePointer({ x: LOWER.x + LOWER.width / 2, y: LOWER.y + LOWER.height / 2 }),
          () => settings.reset('height-percent'),
          () => Gio.Settings.sync(),
        ]);
      });
    },
  ],
  [
    'a size change from outside gut is undone',
    async () => {
      await onStackedMonitors(
        async () => {
          await showSettled();
          const { expectedRect } = state();
          // Un-maximizing the auto-maximized window makes Mutter configure the size
          // it saved before the maximize, which can reach the app after gut's own
          // geometry and leave the window too narrow.
          hook(
            'MoveResizeWindow',
            new GLib.Variant('(iiii)', [
              expectedRect.x,
              expectedRect.y,
              expectedRect.width - 300,
              expectedRect.height - 100,
            ])
          );
          // The outside change lands within this time, and gut undoes it at once.
          await sleep(SETTLED_MS);
          const s = state();
          assertEqual(s.rect, expectedRect, 'the drop-down rect after the outside size change');
        },
        { durationMs: 0 }
      );
    },
  ],
  [
    'a disable during a slide-in paints nothing on the monitor above',
    async () => {
      await onStackedMonitors(references => detachDuringSlide(references, 'in'));
    },
  ],
  [
    'a disable during a slide-out paints nothing on the monitor above',
    async () => {
      await onStackedMonitors(references => detachDuringSlide(references, 'out'));
    },
  ],
  [
    'a disable after a slide-out, before the hide lands, paints nothing on the monitor above',
    async () => {
      await onStackedMonitors(async references => {
        await showSettled();
        const { appPid } = state();
        signalProcess(appPid, 'STOP');
        await assertDetachStaysOnLower(references, 'after the slide-out', appPid, async () => {
          hook('Hide');
          await waitFor(
            () => {
              const s = state();
              return s.windowVisible && !s.animating;
            },
            'the slide-out ended with the window still attached',
            10000
          );
          await disableAndEnableGut(GLib.get_monotonic_time());
        });
      });
    },
  ],
]);
