// Places, stacks and animates the gut window as a drop-down.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
  depthPercentFromFrame,
  dropdownRect,
  hiddenTranslation,
  placementSize,
  slideClipBox,
} from '../common/geometry.js';

const GEOMETRY_KEYS = ['width-percent', 'height-percent', 'monitor', 'window-position'];
const SLIDE_CLIP_NAME = 'gut-slide-clip';
// How long a shown window may take to reach its drop-down rect before it is
// revealed anyway.
const SETTLE_TIMEOUT_MS = 500;

export class DropdownWindow {
  constructor({ settings }) {
    this._settings = settings;
    this.window = null;
    this.animating = false;
    this._monitor = 0;
    this._targetRect = null;
    this._windowIds = [];
    this._shownId = 0;
    this._goneCallbacks = [];
    this._slidingIn = false;
    this._slideOutAfterSlideIn = null;
    this._slideClip = null;
    this._transparentActor = null;
    this._transparentActorDestroyId = 0;
    this._grabbed = false;
    this._wasMaximized = false;
    this._settleIds = [];
    this._settleTimeoutId = 0;

    this._settingsId = settings.connect('changed', (_settings, key) => {
      if (!GEOMETRY_KEYS.includes(key)) return;
      if (key === 'monitor') {
        this._monitor = this._pickMonitor();
        this._moveSlideClip();
      }
      this._applyGeometry();
    });
    this._monitorsId = Main.layoutManager.connect('monitors-changed', () => {
      this._monitor = Math.min(this._monitor, global.display.get_n_monitors() - 1);
      this._moveSlideClip();
      this._applyGeometry();
    });
    this._grabBeginId = global.display.connect('grab-op-begin', (_display, window) => {
      if (window === this.window) this._grabbed = true;
    });
    this._grabEndId = global.display.connect('grab-op-end', (_display, window) => this._onGrabEnd(window));
  }

  attach(window) {
    this.detach();
    this.window = window;
    this._wasMaximized = false;
    this._monitor = this._pickMonitor();
    window.make_above();
    window.stick();
    window.hide_from_window_list();
    // Mutter places a new window on the pointer's monitor and auto-maximizes it
    // when it covers most of that monitor's work area, so the window maps at a
    // size that avoids this (placementSize()) and gets its drop-down rect once
    // placed. It never stays maximized, and any size or position other than
    // the drop-down's own is undone, except during a resize drag (measured in
    // GNOME Shell 50).
    this._windowIds = [
      window.connect('unmanaged', () => this.detach()),
      ...['notify::maximized-horizontally', 'notify::maximized-vertically'].map(signal =>
        window.connect(signal, () => {
          this._wasMaximized ||= window.maximized_horizontally || window.maximized_vertically;
          this._applyGeometry();
        })
      ),
      ...['size-changed', 'position-changed'].map(signal => window.connect(signal, () => this._keepGeometry())),
    ];
    this._applyGeometry({ placing: true });

    const actor = window.get_compositor_private();
    if (actor) Main.wm.skipNextEffect(actor);
    const duration = actor ? this._settings.get_int('animation-duration-ms') : 0;
    if (duration > 0) {
      this.animating = true;
      this._slidingIn = true;
      const hidden = hiddenTranslation(this._position(), this._targetRect);
      actor.translation_x = hidden.x;
      actor.translation_y = hidden.y;
      this._startSlideClip(actor);
    }
    // A Wayland window is created before it maps; its actor never emits
    // 'first-frame', and Mutter's initial placement on map overrides the
    // position set above (both verified in GNOME Shell 50). So re-apply
    // the geometry once the window is shown - the moment the Shell's map
    // effect runs - and only then focus it or slide it in.
    this._shownId = window.connect('shown', () => {
      window.disconnect(this._shownId);
      this._shownId = 0;
      this._applyGeometry();
      this._whenSettled(actor, duration, () => this._reveal(window, actor, duration));
    });
  }

  // Runs `reveal` once the window has its drop-down rect, or after
  // SETTLE_TIMEOUT_MS. A window placed on another monitor gets that rect only
  // after it is shown, and until then it stays transparent, so its resize is
  // never seen.
  _whenSettled(actor, duration, reveal) {
    if (this._atTarget()) {
      reveal();
      return;
    }
    if (duration === 0) this._setTransparent(actor);
    const window = this.window;
    const settle = () => {
      for (const id of this._settleIds) window.disconnect(id);
      this._settleIds = [];
      if (this._settleTimeoutId) GLib.source_remove(this._settleTimeoutId);
      this._settleTimeoutId = 0;
      reveal();
    };
    // Connected after _keepGeometry(), so each change is checked once it is undone.
    this._settleIds = ['size-changed', 'position-changed'].map(signal =>
      window.connect(signal, () => {
        if (this._atTarget()) settle();
      })
    );
    this._settleTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_TIMEOUT_MS, () => {
      this._settleTimeoutId = 0;
      settle();
      return GLib.SOURCE_REMOVE;
    });
  }

  _reveal(window, actor, duration) {
    if (duration === 0) {
      this._endSlideClip({ restoreOpacity: true });
      Main.activateWindow(window);
      return;
    }
    actor.ease({
      translation_x: 0,
      translation_y: 0,
      duration,
      mode: Clutter.AnimationMode.EASE_OUT_QUAD,
      onStopped: () => {
        this.animating = false;
        this._slidingIn = false;
        if (this.window !== window) return;
        const slideOutDone = this._slideOutAfterSlideIn;
        this._slideOutAfterSlideIn = null;
        if (slideOutDone) {
          this.slideOut(slideOutDone);
        } else {
          this._endSlideClip({ restoreOpacity: true });
          Main.activateWindow(window);
        }
      },
    });
  }

  // A slide-out requested while the window slides in runs once the slide-in
  // ends, so a hide is never lost. One requested during a slide-out is
  // already covered by that slide-out.
  slideOut(done) {
    if (this.animating) {
      if (this._slidingIn) this._slideOutAfterSlideIn = done;
      return;
    }
    const actor = this.window?.get_compositor_private();
    const duration = this._settings.get_int('animation-duration-ms');
    if (!actor || duration === 0) {
      // A slide-in whose queued slide-out runs without animation left its clip.
      this._endSlideClip({ restoreOpacity: false });
      if (actor) Main.wm.skipNextEffect(actor);
      done();
      return;
    }
    this.animating = true;
    this._startSlideClip(actor);
    const hidden = hiddenTranslation(this._position(), { width: actor.width, height: actor.height });
    actor.ease({
      translation_x: hidden.x,
      translation_y: hidden.y,
      duration,
      mode: Clutter.AnimationMode.EASE_IN_QUAD,
      onStopped: () => {
        this.animating = false;
        // The actor now sits past its screen edge, so it stays transparent
        // until the app's hide destroys it.
        this._endSlideClip({ restoreOpacity: false });
        Main.wm.skipNextEffect(actor);
        done();
      },
    });
  }

  // A clip on a translated window actor is ignored (measured in GNOME Shell 50),
  // so while the window slides it is transparent and a clone of it slides
  // inside a box that clips to the target monitor. This keeps the slide off a
  // neighboring monitor past the screen edge the window slides from. A
  // slide-out queued after a slide-in keeps the same box.
  _startSlideClip(actor) {
    if (this._slideClip) return;
    const monitor = Main.layoutManager.monitors[this._monitor];
    if (!monitor) return;
    const { rect, offset } = slideClipBox(monitor);
    const box = new Clutter.Actor({ name: SLIDE_CLIP_NAME, clip_to_allocation: true, ...rect });
    const clone = new Clutter.Clone({ source: actor });
    const bindX = new Clutter.BindConstraint({
      source: actor,
      coordinate: Clutter.BindCoordinate.X,
      offset: offset.x,
    });
    const bindY = new Clutter.BindConstraint({
      source: actor,
      coordinate: Clutter.BindCoordinate.Y,
      offset: offset.y,
    });
    clone.add_constraint(bindX);
    clone.add_constraint(bindY);
    clone.add_constraint(new Clutter.BindConstraint({ source: actor, coordinate: Clutter.BindCoordinate.SIZE }));
    const bindings = ['translation-x', 'translation-y'].map(property =>
      actor.bind_property(property, clone, property, GObject.BindingFlags.SYNC_CREATE)
    );
    box.add_child(clone);
    // Above every window and below the top bar, which still covers the window.
    Main.layoutManager.uiGroup.insert_child_above(box, global.window_group);
    this._slideClip = { box, bindings, bindX, bindY };
    this._setTransparent(actor);
  }

  // A monitor change or a monitor setting change during a slide moves the box
  // and the clone's offsets to the target monitor's current rectangle.
  _moveSlideClip() {
    const clip = this._slideClip;
    const monitor = Main.layoutManager.monitors[this._monitor];
    if (!clip || !monitor) return;
    const { rect, offset } = slideClipBox(monitor);
    Object.assign(clip.box, rect);
    clip.bindX.offset = offset.x;
    clip.bindY.offset = offset.y;
  }

  // A window actor is destroyed before its window emits 'unmanaged', so a
  // transparent actor is forgotten on 'destroy' and never touched afterwards.
  _setTransparent(actor) {
    actor.opacity = 0;
    if (this._transparentActor === actor) return;
    this._transparentActor = actor;
    this._transparentActorDestroyId = actor.connect('destroy', () => {
      this._transparentActor = null;
      this._transparentActorDestroyId = 0;
      this._endSlideClip({ restoreOpacity: false });
    });
  }

  _endSlideClip({ restoreOpacity }) {
    const clip = this._slideClip;
    if (clip) {
      this._slideClip = null;
      for (const binding of clip.bindings) binding.unbind();
      clip.box.destroy();
    }
    const actor = this._transparentActor;
    if (!restoreOpacity || !actor) return;
    actor.disconnect(this._transparentActorDestroyId);
    this._transparentActor = null;
    this._transparentActorDestroyId = 0;
    // A slide stopped by detach() leaves the actor translated, partly or
    // wholly past its screen edge, so it paints again only at rest.
    actor.translation_x = 0;
    actor.translation_y = 0;
    actor.opacity = 255;
  }

  targetRect() {
    return this._targetRect;
  }

  // For the test hooks: the slide clip boxes on the stage and how the window actor paints.
  slideState() {
    const actor = this.window?.get_compositor_private() ?? null;
    return {
      clipBoxes: Main.layoutManager.uiGroup
        .get_children()
        .filter(child => child.name === SLIDE_CLIP_NAME)
        .map(box => ({ x: box.x, y: box.y, width: box.width, height: box.height })),
      actorOpacity: actor?.opacity ?? null,
      actorTranslationX: actor?.translation_x ?? null,
      actorTranslationY: actor?.translation_y ?? null,
      actorWidth: actor?.width ?? null,
      actorHeight: actor?.height ?? null,
      actorHasClip: actor?.has_clip ?? null,
      slidingIn: this._slidingIn,
      wasMaximized: this._wasMaximized,
      slideOutQueued: this._slideOutAfterSlideIn !== null,
    };
  }

  // Runs `callback` now when no window is attached, otherwise once at the end
  // of the next detach().
  whenGone(callback) {
    if (this.window === null) {
      callback();
      return;
    }
    this._goneCallbacks.push(callback);
  }

  detach() {
    const actor = this.window?.get_compositor_private();
    if (this.window) {
      if (this._shownId) this.window.disconnect(this._shownId);
      for (const id of this._windowIds) this.window.disconnect(id);
    }
    for (const id of this._settleIds) this.window?.disconnect(id);
    this._settleIds = [];
    if (this._settleTimeoutId) GLib.source_remove(this._settleTimeoutId);
    this._settleTimeoutId = 0;
    this._shownId = 0;
    this._windowIds = [];
    this.window = null;
    this._grabbed = false;
    this.animating = false;
    this._slidingIn = false;
    this._slideOutAfterSlideIn = null;
    // Removing a transition runs its onStopped callback synchronously, so do
    // it once the window is detached; no easing callback outlives detach().
    actor?.remove_all_transitions();
    this._endSlideClip({ restoreOpacity: true });
    const callbacks = this._goneCallbacks;
    this._goneCallbacks = [];
    for (const callback of callbacks) callback();
  }

  destroy() {
    // No pending whenGone() callback runs while the extension is disabled.
    this._goneCallbacks = [];
    this.detach();
    this._settings.disconnect(this._settingsId);
    Main.layoutManager.disconnect(this._monitorsId);
    global.display.disconnect(this._grabBeginId);
    global.display.disconnect(this._grabEndId);
  }

  _pickMonitor() {
    return this._settings.get_string('monitor') === 'primary'
      ? Main.layoutManager.primaryIndex
      : global.display.get_current_monitor();
  }

  _workArea() {
    return this.window.get_work_area_for_monitor(this._monitor);
  }

  _position() {
    return this._settings.get_string('window-position');
  }

  // While `placing`, the window has not mapped yet, so Mutter will place it on
  // the pointer's monitor and keep only its size.
  _applyGeometry({ placing = false } = {}) {
    if (!this.window) return;
    const workArea = this._workArea();
    this._targetRect = dropdownRect(
      { x: workArea.x, y: workArea.y, width: workArea.width, height: workArea.height },
      {
        widthPercent: this._settings.get_int('width-percent'),
        heightPercent: this._settings.get_int('height-percent'),
        position: this._position(),
      }
    );
    let { x, y, width, height } = this._targetRect;
    if (placing)
      ({ width, height } = placementSize(
        this._targetRect,
        this.window.get_work_area_for_monitor(global.display.get_current_monitor())
      ));
    if (this.window.maximized_horizontally || this.window.maximized_vertically) this.window.unmaximize();
    // Mutter fits a resize to the monitor the window is on, so a window on
    // another monitor moves to its own monitor first.
    if (!placing && this.window.get_monitor() !== this._monitor) this.window.move_frame(false, x, y);
    this.window.move_resize_frame(false, x, y, width, height);
  }

  _atTarget() {
    const frame = this.window.get_frame_rect();
    const target = this._targetRect;
    return (
      frame.x === target.x && frame.y === target.y && frame.width === target.width && frame.height === target.height
    );
  }

  _keepGeometry() {
    if (!this.window || this._grabbed || !this._targetRect) return;
    if (!this._atTarget()) this._applyGeometry();
  }

  _onGrabEnd(window) {
    if (!this.window || window !== this.window) return;
    this._grabbed = false;
    // The resize strip changes the depth, which height-percent stores for every edge.
    const percent = depthPercentFromFrame(window.get_frame_rect(), this._workArea(), this._position());
    if (percent !== this._settings.get_int('height-percent')) this._settings.set_int('height-percent', percent);
    else this._applyGeometry();
  }
}
