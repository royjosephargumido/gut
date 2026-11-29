// Pure decisions for the drop-down toggle; no GNOME imports so node can test it.

export const ToggleAction = Object.freeze({
  LAUNCH: 'launch',
  SHOW: 'show',
  HIDE: 'hide',
  FOCUS: 'focus',
  NONE: 'none',
});

// A pinned drop-down stays open: the toggle only brings it to the front.
export function decideToggle({ appRunning, windowVisible, windowFocused, animating, pinned }) {
  if (animating) return ToggleAction.NONE;
  if (!appRunning) return ToggleAction.LAUNCH;
  if (!windowVisible) return ToggleAction.SHOW;
  return windowFocused && !pinned ? ToggleAction.HIDE : ToggleAction.FOCUS;
}

export function shouldHideOnFocusChange({ enabled, windowVisible, animating, focusWindowIsNull, focusOwnedByApp }) {
  return enabled && windowVisible && !animating && !focusWindowIsNull && !focusOwnedByApp;
}
