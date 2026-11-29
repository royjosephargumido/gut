import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideToggle, shouldHideOnFocusChange, ToggleAction } from '../../src/shell/toggle.js';

const base = { appRunning: true, windowVisible: true, windowFocused: true, animating: false, pinned: false };

test('ToggleAction values', () => {
  assert.deepEqual({ ...ToggleAction }, { LAUNCH: 'launch', SHOW: 'show', HIDE: 'hide', FOCUS: 'focus', NONE: 'none' });
  assert.ok(Object.isFrozen(ToggleAction));
});

test('ignores presses while animating', () => {
  assert.equal(decideToggle({ ...base, animating: true }), ToggleAction.NONE);
  assert.equal(decideToggle({ ...base, appRunning: false, animating: true }), ToggleAction.NONE);
});

test('launches when the app is not running', () => {
  assert.equal(
    decideToggle({ ...base, appRunning: false, windowVisible: false, windowFocused: false }),
    ToggleAction.LAUNCH
  );
});

test('shows a hidden window', () => {
  assert.equal(decideToggle({ ...base, windowVisible: false, windowFocused: false }), ToggleAction.SHOW);
});

test('hides a visible focused window', () => {
  assert.equal(decideToggle(base), ToggleAction.HIDE);
});

test('focuses a visible unfocused window', () => {
  assert.equal(decideToggle({ ...base, windowFocused: false }), ToggleAction.FOCUS);
});

test('a pinned visible window is focused, never hidden', () => {
  assert.equal(decideToggle({ ...base, pinned: true }), ToggleAction.FOCUS);
  assert.equal(decideToggle({ ...base, pinned: true, windowFocused: false }), ToggleAction.FOCUS);
});

test('the pin never blocks launching, showing, or the animation guard', () => {
  assert.equal(
    decideToggle({ ...base, pinned: true, appRunning: false, windowVisible: false, windowFocused: false }),
    ToggleAction.LAUNCH
  );
  assert.equal(decideToggle({ ...base, pinned: true, windowVisible: false, windowFocused: false }), ToggleAction.SHOW);
  assert.equal(decideToggle({ ...base, pinned: true, animating: true }), ToggleAction.NONE);
});

test('hide on focus loss only when enabled, visible, idle and focus left the app', () => {
  const idle = {
    enabled: true,
    windowVisible: true,
    animating: false,
    focusWindowIsNull: false,
    focusOwnedByApp: false,
  };
  assert.equal(shouldHideOnFocusChange(idle), true);
  assert.equal(shouldHideOnFocusChange({ ...idle, enabled: false }), false);
  assert.equal(shouldHideOnFocusChange({ ...idle, windowVisible: false }), false);
  assert.equal(shouldHideOnFocusChange({ ...idle, animating: true }), false);
  assert.equal(shouldHideOnFocusChange({ ...idle, focusOwnedByApp: true }), false);
});

test('hide on focus loss ignores a null focus window', () => {
  const base = { enabled: true, windowVisible: true, animating: false, focusOwnedByApp: false };
  assert.equal(shouldHideOnFocusChange({ ...base, focusWindowIsNull: true }), false);
  assert.equal(shouldHideOnFocusChange({ ...base, focusWindowIsNull: false }), true);
});
