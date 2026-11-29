// Where the drop-down window goes on a monitor's work area, the screen edge it
// attaches to, and where it slides from.

export const WIDTH_PERCENT = Object.freeze({ min: 20, max: 100, fallback: 100 });
export const HEIGHT_PERCENT = Object.freeze({ min: 15, max: 100, fallback: 45 });
export const WINDOW_POSITIONS = Object.freeze(['top', 'bottom', 'left', 'right']);

function percent(value, { min, max, fallback }) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

// An unknown position value means the top edge.
export function windowPosition(value) {
  return WINDOW_POSITIONS.includes(value) ? value : 'top';
}

export function isSideEdge(position) {
  const edge = windowPosition(position);
  return edge === 'left' || edge === 'right';
}

// Sizes are edge-relative: `widthPercent` is the length along the screen edge
// and `heightPercent` the depth out from it, so on the left or right edge they
// measure the work area's height and width. Along its edge the window is
// centered, with the leading offset floored.
export function dropdownRect(workArea, { widthPercent, heightPercent, position = 'top' }) {
  const edge = windowPosition(position);
  const side = isSideEdge(edge);
  const edgeSpan = side ? workArea.height : workArea.width;
  const depthSpan = side ? workArea.width : workArea.height;
  const length = Math.round((edgeSpan * percent(widthPercent, WIDTH_PERCENT)) / 100);
  const depth = Math.round((depthSpan * percent(heightPercent, HEIGHT_PERCENT)) / 100);
  const offset = Math.floor((edgeSpan - length) / 2);
  switch (edge) {
    case 'bottom':
      return { x: workArea.x + offset, y: workArea.y + workArea.height - depth, width: length, height: depth };
    case 'left':
      return { x: workArea.x, y: workArea.y + offset, width: depth, height: length };
    case 'right':
      return { x: workArea.x + workArea.width - depth, y: workArea.y + offset, width: depth, height: length };
    default:
      return { x: workArea.x + offset, y: workArea.y, width: length, height: depth };
  }
}

// Mutter auto-maximizes a window that first maps larger than this share of the
// work area of the monitor it is placed on (MAX_UNMAXIMIZED_WINDOW_AREA in
// GNOME Shell 50). The size a window maps with stays below a smaller share.
export const AUTO_MAXIMIZE_AREA = 0.8;
const PLACEMENT_AREA = 0.7;

// The size the drop-down maps with when Mutter places it on `workArea`: `rect`'s
// size, or that size scaled down evenly when it would make Mutter auto-maximize.
export function placementSize(rect, workArea) {
  const area = rect.width * rect.height;
  const limit = workArea.width * workArea.height * PLACEMENT_AREA;
  if (area <= limit) return { width: rect.width, height: rect.height };
  const scale = Math.sqrt(limit / area);
  return { width: Math.floor(rect.width * scale), height: Math.floor(rect.height * scale) };
}

// The depth percent a resized `frame` has, measured out from its screen edge.
export function depthPercentFromFrame(frame, workArea, position) {
  const depth = isSideEdge(position) ? (frame.width * 100) / workArea.width : (frame.height * 100) / workArea.height;
  return percent(depth, HEIGHT_PERCENT);
}

// The translation that moves a window of this size from its resting place to
// wholly past its screen edge. `0 - x` and `0 + x` never yield -0.
export function hiddenTranslation(position, { width, height }) {
  switch (windowPosition(position)) {
    case 'bottom':
      return { x: 0, y: 0 + height };
    case 'left':
      return { x: 0 - width, y: 0 };
    case 'right':
      return { x: 0 + width, y: 0 };
    default:
      return { x: 0, y: 0 - height };
  }
}

// Where a sliding drop-down may paint: `rect` is its monitor in stage
// coordinates, for a box that clips to its allocation. `offset` is what the X
// and Y BindConstraints add to keep a clone of the window actor, which lives in
// stage coordinates, at the actor's position inside that box. They stay separate
// because a GObject constructor throws on unknown keys. `0 - x` never yields -0.
export function slideClipBox(monitor) {
  return {
    rect: { x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height },
    offset: { x: 0 - monitor.x, y: 0 - monitor.y },
  };
}
