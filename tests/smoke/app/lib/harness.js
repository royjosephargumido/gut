// Minimal async test runner for gjs smoke tests.
import GLib from 'gi://GLib';
import System from 'system';

export function assert(cond, message) {
  if (!cond) throw new Error(`assertion failed: ${message}`);
}

export function assertEqual(actual, expected, message) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${message}: expected ${e}, got ${a}`);
}

export function sleep(ms) {
  return new Promise(resolve => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}

export async function waitFor(predicate, label, timeoutMs = 5000) {
  const deadline = GLib.get_monotonic_time() + timeoutMs * 1000;
  while (!predicate()) {
    if (GLib.get_monotonic_time() > deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(20);
  }
}

export function run(tests) {
  const loop = new GLib.MainLoop(null, false);
  let failures = 0;
  (async () => {
    for (const [name, fn] of tests) {
      try {
        await fn();
        print(`ok - ${name}`);
      } catch (e) {
        failures++;
        print(`not ok - ${name}\n  ${e.message}\n${e.stack}`);
      }
    }
  })().finally(() => loop.quit());
  loop.run();
  System.exit(failures === 0 ? 0 : 1);
}
