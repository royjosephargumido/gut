// Entry point: gjs -m src/app/main.js [--standalone]
import GLib from 'gi://GLib';
import System from 'system';

// Resolve a dynamic import() by pumping a throwaway main loop instead of a
// top-level `await`: this gjs build never drains the promise job queue again
// for the rest of the process once a dynamic import() has settled via a
// top-level await with no main loop already running (verified empirically -
// any later GLib.timeout_add-resolved promise then hangs forever, even
// though the GSource itself still fires). Settling it while a loop of ours
// is already pumping avoids that; see the fix report for task 14.
function importSync(specifier) {
  const loop = new GLib.MainLoop(null, false);
  let result, error;
  import(specifier).then(
    module => {
      result = module;
      loop.quit();
    },
    e => {
      error = e;
      loop.quit();
    }
  );
  loop.run();
  if (error) throw error;
  return result;
}

const vteVersion = GLib.getenv('GUT_VTE_VERSION') ?? '3.91';
try {
  importSync(`gi://Vte?version=${vteVersion}`);
} catch {
  printerr('gut: VTE for GTK4 is missing. Install it with: sudo apt install gir1.2-vte-3.91');
  System.exit(3);
}

const { GutApplication } = importSync('./application.js');

const args = System.programArgs;
const app = new GutApplication({
  standalone: args.includes('--standalone'),
  smokeScenario: GLib.getenv('GUT_SMOKE'),
});
const status = app.run([System.programInvocationName, ...args.filter(arg => arg !== '--standalone')]);
// A failed smoke scenario sets app.exitCode (see src/app/smoke.js).
System.exit(status !== 0 ? status : app.exitCode);
