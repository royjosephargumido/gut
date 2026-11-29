import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AUTO_MAXIMIZE_AREA,
  depthPercentFromFrame,
  dropdownRect,
  HEIGHT_PERCENT,
  hiddenTranslation,
  isSideEdge,
  placementSize,
  slideClipBox,
  WIDTH_PERCENT,
  WINDOW_POSITIONS,
  windowPosition,
} from '../../src/common/geometry.js';

const laptop = { x: 0, y: 32, width: 1920, height: 1048 };
const second = { x: 1920, y: 0, width: 2560, height: 1440 };

test('percent limits', () => {
  assert.deepEqual(WIDTH_PERCENT, { min: 20, max: 100, fallback: 100 });
  assert.deepEqual(HEIGHT_PERCENT, { min: 15, max: 100, fallback: 45 });
});

test('default size spans the work area width below the top bar', () => {
  assert.deepEqual(dropdownRect(laptop, { widthPercent: 100, heightPercent: 45 }), {
    x: 0,
    y: 32,
    width: 1920,
    height: 472,
  });
});

test('narrower window is centered on its own monitor', () => {
  assert.deepEqual(dropdownRect(second, { widthPercent: 50, heightPercent: 30 }), {
    x: 2560,
    y: 0,
    width: 1280,
    height: 432,
  });
});

test('odd leftover width floors the left offset', () => {
  assert.deepEqual(dropdownRect({ x: 0, y: 0, width: 1001, height: 1000 }, { widthPercent: 50, heightPercent: 50 }), {
    x: 250,
    y: 0,
    width: 501,
    height: 500,
  });
});

test('percents are clamped', () => {
  assert.deepEqual(dropdownRect(laptop, { widthPercent: 5, heightPercent: 1 }), {
    x: 768,
    y: 32,
    width: 384,
    height: 157,
  });
  assert.deepEqual(dropdownRect(laptop, { widthPercent: 150, heightPercent: 400 }), {
    x: 0,
    y: 32,
    width: 1920,
    height: 1048,
  });
});

test('non-finite percents use fallbacks', () => {
  assert.deepEqual(dropdownRect(laptop, { widthPercent: Number.NaN, heightPercent: undefined }), {
    x: 0,
    y: 32,
    width: 1920,
    height: 472,
  });
});

test('depthPercentFromFrame rounds and clamps', () => {
  assert.equal(depthPercentFromFrame({ width: 1920, height: 472 }, laptop, 'top'), 45);
  assert.equal(depthPercentFromFrame({ width: 1920, height: 10 }, laptop, 'top'), 15);
  assert.equal(depthPercentFromFrame({ width: 1920, height: 5000 }, laptop, 'top'), 100);
});

test('window positions and the fallback to top', () => {
  assert.deepEqual(WINDOW_POSITIONS, ['top', 'bottom', 'left', 'right']);
  assert.ok(Object.isFrozen(WINDOW_POSITIONS));
  for (const position of WINDOW_POSITIONS) assert.equal(windowPosition(position), position);
  for (const unknown of ['middle', '', 'TOP', undefined, null, 3]) assert.equal(windowPosition(unknown), 'top');
  assert.deepEqual(WINDOW_POSITIONS.map(isSideEdge), [false, false, true, true]);
  assert.equal(isSideEdge('middle'), false);
});

test('a missing position places the window on the top edge', () => {
  assert.deepEqual(
    dropdownRect(second, { widthPercent: 50, heightPercent: 30 }),
    dropdownRect(second, { widthPercent: 50, heightPercent: 30, position: 'top' })
  );
});

test('an unknown position falls back to the top edge', () => {
  assert.deepEqual(dropdownRect(laptop, { widthPercent: 100, heightPercent: 45, position: 'middle' }), {
    x: 0,
    y: 32,
    width: 1920,
    height: 472,
  });
});

test('bottom: full length, flush with the work area bottom', () => {
  assert.deepEqual(dropdownRect(laptop, { widthPercent: 100, heightPercent: 45, position: 'bottom' }), {
    x: 0,
    y: 608,
    width: 1920,
    height: 472,
  });
});

test('bottom: a shorter window is centered along the edge of its own monitor', () => {
  assert.deepEqual(dropdownRect(second, { widthPercent: 50, heightPercent: 30, position: 'bottom' }), {
    x: 2560,
    y: 1008,
    width: 1280,
    height: 432,
  });
});

test('left: depth is a percent of the work area width, length of its height', () => {
  assert.deepEqual(dropdownRect(laptop, { widthPercent: 100, heightPercent: 45, position: 'left' }), {
    x: 0,
    y: 32,
    width: 864,
    height: 1048,
  });
});

test('left: a shorter window is centered along the edge of its own monitor', () => {
  assert.deepEqual(dropdownRect(second, { widthPercent: 50, heightPercent: 30, position: 'left' }), {
    x: 1920,
    y: 360,
    width: 768,
    height: 720,
  });
});

test('right: flush with the work area right edge', () => {
  assert.deepEqual(dropdownRect(laptop, { widthPercent: 100, heightPercent: 45, position: 'right' }), {
    x: 1056,
    y: 32,
    width: 864,
    height: 1048,
  });
  assert.deepEqual(dropdownRect(second, { widthPercent: 50, heightPercent: 30, position: 'right' }), {
    x: 3712,
    y: 360,
    width: 768,
    height: 720,
  });
});

test('side edges floor the top offset of an odd leftover height', () => {
  const odd = { x: 0, y: 0, width: 1000, height: 1001 };
  assert.deepEqual(dropdownRect(odd, { widthPercent: 50, heightPercent: 50, position: 'left' }), {
    x: 0,
    y: 250,
    width: 500,
    height: 501,
  });
  assert.deepEqual(dropdownRect(odd, { widthPercent: 50, heightPercent: 50, position: 'right' }), {
    x: 500,
    y: 250,
    width: 500,
    height: 501,
  });
});

test('side edges clamp percents and use fallbacks', () => {
  assert.deepEqual(dropdownRect(laptop, { widthPercent: 5, heightPercent: 1, position: 'left' }), {
    x: 0,
    y: 451,
    width: 288,
    height: 210,
  });
  assert.deepEqual(dropdownRect(laptop, { widthPercent: Number.NaN, heightPercent: undefined, position: 'right' }), {
    x: 1056,
    y: 32,
    width: 864,
    height: 1048,
  });
});

test('depthPercentFromFrame reads the height on the top and bottom edges', () => {
  const frame = { width: 400, height: 472 };
  assert.equal(depthPercentFromFrame(frame, laptop, 'top'), 45);
  assert.equal(depthPercentFromFrame(frame, laptop, 'bottom'), 45);
  assert.equal(depthPercentFromFrame(frame, laptop, 'middle'), 45);
});

test('depthPercentFromFrame reads the width on the left and right edges', () => {
  const frame = { width: 864, height: 100 };
  assert.equal(depthPercentFromFrame(frame, laptop, 'left'), 45);
  assert.equal(depthPercentFromFrame(frame, laptop, 'right'), 45);
  assert.equal(depthPercentFromFrame({ width: 10, height: 1048 }, laptop, 'left'), 15);
  assert.equal(depthPercentFromFrame({ width: 5000, height: 1048 }, laptop, 'right'), 100);
});

test('hiddenTranslation moves the window wholly past its screen edge', () => {
  const size = { width: 864, height: 472 };
  assert.deepEqual(hiddenTranslation('top', size), { x: 0, y: -472 });
  assert.deepEqual(hiddenTranslation('bottom', size), { x: 0, y: 472 });
  assert.deepEqual(hiddenTranslation('left', size), { x: -864, y: 0 });
  assert.deepEqual(hiddenTranslation('right', size), { x: 864, y: 0 });
  assert.deepEqual(hiddenTranslation('middle', size), { x: 0, y: -472 });
});

test('hiddenTranslation never yields -0', () => {
  for (const position of WINDOW_POSITIONS) {
    for (const size of [
      { width: 0, height: 0 },
      { width: -0, height: -0 },
      { width: 10, height: 10 },
    ]) {
      const { x, y } = hiddenTranslation(position, size);
      assert.ok(!Object.is(x, -0) && !Object.is(y, -0), `${position} ${JSON.stringify(size)}`);
    }
  }
});

// The stage area a clone of the window actor paints in: the clone sits at the
// actor's stage position plus the box offset, moved by the translation, and the
// box clips it to its own size.
function paintedArea({ rect, offset }, actor, translationY) {
  const left = Math.max(0, actor.x + offset.x);
  const right = Math.min(rect.width, actor.x + offset.x + actor.width);
  const top = Math.max(0, actor.y + offset.y + translationY);
  const bottom = Math.min(rect.height, actor.y + offset.y + translationY + actor.height);
  if (right <= left || bottom <= top) return null;
  return { x: rect.x + left, y: rect.y + top, width: right - left, height: bottom - top };
}

function inside(area, monitor) {
  return (
    area.x >= monitor.x &&
    area.y >= monitor.y &&
    area.x + area.width <= monitor.x + monitor.width &&
    area.y + area.height <= monitor.y + monitor.height
  );
}

// Your stacked layout: DP-1 is primary, and HDMI-2 sits directly above it.
const dp1 = { x: 0, y: 1080, width: 3440, height: 1440 };
const hdmi2 = { x: 749, y: 0, width: 1920, height: 1080 };
// On DP-1 with a 32 px top bar and 45 % height, the 3440x634 frame plus the
// 25 px GTK shadow on each side gives this actor.
const dp1Actor = { x: -25, y: 1087, width: 3490, height: 684 };

test('slideClipBox on the monitor below another covers that monitor only', () => {
  assert.deepEqual(slideClipBox(dp1), {
    rect: { x: 0, y: 1080, width: 3440, height: 1440 },
    offset: { x: 0, y: -1080 },
  });
});

test('slideClipBox on the monitor above another covers that monitor only', () => {
  assert.deepEqual(slideClipBox(hdmi2), {
    rect: { x: 749, y: 0, width: 1920, height: 1080 },
    offset: { x: -749, y: 0 },
  });
});

test('slideClipBox on a single monitor at the origin has zero offsets', () => {
  assert.deepEqual(slideClipBox({ x: 0, y: 0, width: 1280, height: 800 }), {
    rect: { x: 0, y: 0, width: 1280, height: 800 },
    offset: { x: 0, y: 0 },
  });
});

test('slideClipBox on a side-by-side monitor covers that monitor only', () => {
  assert.deepEqual(slideClipBox(second), {
    rect: { x: 1920, y: 0, width: 2560, height: 1440 },
    offset: { x: -1920, y: 0 },
  });
});

test('slideClipBox ignores extra monitor fields', () => {
  assert.deepEqual(slideClipBox({ ...dp1, index: 0, geometry_scale: 1 }), slideClipBox(dp1));
});

test('a slide-in under a monitor above paints only on its own monitor', () => {
  const box = slideClipBox(dp1);
  assert.deepEqual(paintedArea(box, dp1Actor, -634), { x: 0, y: 1080, width: 3440, height: 57 });
  assert.deepEqual(paintedArea(box, dp1Actor, -317), { x: 0, y: 1080, width: 3440, height: 374 });
  assert.deepEqual(paintedArea(box, dp1Actor, 0), { x: 0, y: 1087, width: 3440, height: 684 });
});

test('a slide-out under a monitor above paints only on its own monitor', () => {
  const box = slideClipBox(dp1);
  assert.deepEqual(paintedArea(box, dp1Actor, -342), { x: 0, y: 1080, width: 3440, height: 349 });
  assert.deepEqual(paintedArea(box, dp1Actor, -684), { x: 0, y: 1080, width: 3440, height: 7 });
  assert.equal(paintedArea(box, dp1Actor, -700), null);
});

test('a slide on the upper monitor never paints on the monitor below', () => {
  const box = slideClipBox(hdmi2);
  // 100 % height on HDMI-2, which has no top bar: the 25 px bottom shadow of
  // the 1920x1080 frame reaches DP-1.
  const actor = { x: 724, y: -25, width: 1970, height: 1130 };
  for (const translationY of [-1080, -540, 0]) {
    const area = paintedArea(box, actor, translationY);
    assert.ok(inside(area, hdmi2), `inside HDMI-2 at ${translationY}: ${JSON.stringify(area)}`);
  }
  assert.deepEqual(paintedArea(box, actor, -1080), { x: 749, y: 0, width: 1920, height: 25 });
  assert.deepEqual(paintedArea(box, actor, -540), { x: 749, y: 0, width: 1920, height: 565 });
  assert.deepEqual(paintedArea(box, actor, 0), { x: 749, y: 0, width: 1920, height: 1080 });
});

test('a slide on a side-by-side monitor keeps its shadow off the neighbor', () => {
  const box = slideClipBox(second);
  // 45 % height on a monitor without a top bar: a 2560x648 frame at (1920, 0).
  const actor = { x: 1895, y: -25, width: 2610, height: 698 };
  for (const translationY of [-648, -324, 0])
    assert.ok(inside(paintedArea(box, actor, translationY), second), `inside the second monitor at ${translationY}`);
  assert.deepEqual(paintedArea(box, actor, -648), { x: 1920, y: 0, width: 2560, height: 25 });
  assert.deepEqual(paintedArea(box, actor, -324), { x: 1920, y: 0, width: 2560, height: 349 });
  assert.deepEqual(paintedArea(box, actor, 0), { x: 1920, y: 0, width: 2560, height: 673 });
});

test('a slide on a single monitor paints what the actor covers on it', () => {
  const box = slideClipBox({ x: 0, y: 0, width: 1280, height: 800 });
  // 45 % of the 768 px work area below a 32 px top bar: a 1280x346 frame at (0, 32).
  const actor = { x: -25, y: 7, width: 1330, height: 396 };
  assert.deepEqual(paintedArea(box, actor, -346), { x: 0, y: 0, width: 1280, height: 57 });
  assert.deepEqual(paintedArea(box, actor, -173), { x: 0, y: 0, width: 1280, height: 230 });
  assert.deepEqual(paintedArea(box, actor, 0), { x: 0, y: 7, width: 1280, height: 396 });
});

test('a window narrower than its monitor keeps its full width while it slides', () => {
  const box = slideClipBox(dp1);
  // 50 % width: the 1720 px frame is centered at x 860, and the shadow adds 25 px each side.
  const actor = { x: 835, y: 1087, width: 1770, height: 684 };
  assert.deepEqual(paintedArea(box, actor, -634), { x: 835, y: 1080, width: 1770, height: 57 });
  assert.deepEqual(paintedArea(box, actor, -317), { x: 835, y: 1080, width: 1770, height: 374 });
  assert.deepEqual(paintedArea(box, actor, 0), { x: 835, y: 1087, width: 1770, height: 684 });
});

test('a drop-down that Mutter would not auto-maximize maps at its own size', () => {
  const rect = dropdownRect(second, { widthPercent: 100, heightPercent: 40 });
  assert.deepEqual(placementSize(rect, second), { width: rect.width, height: rect.height });
});

test('a drop-down placed on a smaller monitor maps small enough not to be auto-maximized', () => {
  // 100 % by 40 % of a 3440x1412 work area, placed first on a 1920x1080 monitor.
  const rect = { x: 1920, y: 28, width: 3440, height: 565 };
  const smaller = { x: 0, y: 0, width: 1920, height: 1080 };
  const size = placementSize(rect, smaller);
  assert.ok(
    size.width * size.height <= smaller.width * smaller.height * AUTO_MAXIMIZE_AREA,
    `${size.width}x${size.height}`
  );
  // The aspect ratio stays within a pixel.
  assert.ok(Math.abs(size.width / size.height - rect.width / rect.height) < 0.01);
});

test('a drop-down too large for its own monitor maps small enough not to be auto-maximized', () => {
  const rect = dropdownRect(laptop, { widthPercent: 100, heightPercent: 95 });
  const size = placementSize(rect, laptop);
  assert.ok(
    size.width * size.height <= laptop.width * laptop.height * AUTO_MAXIMIZE_AREA,
    `${size.width}x${size.height}`
  );
});
