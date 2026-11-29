// Scripted scenarios used only by tests/smoke/app/application.test.js (GUT_SMOKE=...).
import GLib from 'gi://GLib';

function waitUntil(predicate, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const deadline = GLib.get_monotonic_time() + timeoutMs * 1000;
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => {
      if (predicate()) {
        resolve();
        return GLib.SOURCE_REMOVE;
      }
      if (GLib.get_monotonic_time() > deadline) {
        reject(new Error('gut: smoke scenario timed out'));
        return GLib.SOURCE_REMOVE;
      }
      return GLib.SOURCE_CONTINUE;
    });
  });
}

function delay(ms) {
  return new Promise(resolve => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}

const spawned = tabs => () => tabs.allColumns().every(column => column.pid);

export async function runSmokeScenario(app, window, scenario) {
  const tabs = window.tabs;
  try {
    await waitUntil(spawned(tabs));
    if (scenario === 'layout') {
      tabs.newTab();
      const stack = tabs.focusedStack;
      stack.insertColumn();
      stack.insertColumn();
      await waitUntil(spawned(tabs));
      stack.moveFocused(-1);
      await tabs.closeFocusedColumn();
      if (!stack.insertRow()) throw new Error('gut: smoke scenario could not add a row');
      await waitUntil(spawned(tabs));
      if (!stack.moveTerminal(stack.rows[1].columns[0], stack.rows[0].columns[0], 'swap'))
        throw new Error('gut: smoke scenario could not move a terminal');
    } else if (scenario === 'restore-check') {
      const state = tabs.toSessionState();
      const second = state.tabs[1];
      const matches =
        state.tabs.length === 2 &&
        state.activeTab === 1 &&
        second.rows.length === 2 &&
        second.rows[0].columns.length === 2 &&
        second.rows[1].columns.length === 1;
      if (!matches) throw new Error(`gut: restored layout mismatch: ${JSON.stringify(state)}`);
    } else if (scenario === 'hide') {
      for (const stack of tabs.stacks) tabs.closeTab(stack);
      await waitUntil(() => tabs.view.n_pages === 1 && tabs.allColumns().length === 1);
    } else if (scenario === 'hide-button') {
      const pages = tabs.view.n_pages;
      const columns = tabs.allColumns().length;
      window.toolbar.hide.emit('clicked');
      await delay(500);
      if (tabs.view.n_pages !== pages || tabs.allColumns().length !== columns)
        throw new Error('gut: the Hide button changed the tabs');
    } else {
      throw new Error(`gut: unknown smoke scenario ${scenario}`);
    }
    app.Quit();
  } catch (e) {
    printerr(e.message);
    app.exitCode = 1;
    app.Quit();
  }
}
