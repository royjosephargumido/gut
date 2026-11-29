// Pure size math for side-by-side columns and stacked rows. Sizes are
// fractions of the usable length (total minus handles), one per entry,
// summing to 1. The helpers work on either axis: rows use `x` as the offset
// and `width` as the size, the same slot shape columns use.

export const HANDLE_PX = 6;
export const MIN_COLUMN_CELLS = 20;
export const MIN_ROW_LINES = 4;
export const TITLE_BAR_PX = 24;

function checkIndex(index, length, what) {
  if (!Number.isInteger(index) || index < 0 || index >= length) throw new RangeError(`${what} ${index} out of range`);
}

export function equal(n) {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`column count must be a positive integer, got ${n}`);
  return Array.from({ length: n }, () => 1 / n);
}

export function insertAfter(fractions, index) {
  return { fractions: equal(fractions.length + 1), index: index + 1 };
}

export function remove(fractions, index) {
  if (!Number.isInteger(index) || index < 0 || index >= fractions.length)
    throw new RangeError(`column index ${index} out of range`);
  return fractions.length === 1 ? [] : equal(fractions.length - 1);
}

export function swap(fractions, i, j) {
  const out = fractions.slice();
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

export function resizeDivider(fractions, divider, delta, minFraction) {
  const out = fractions.slice();
  const pair = out[divider] + out[divider + 1];
  const min = Math.min(minFraction, pair / 2);
  const left = Math.max(min, Math.min(pair - min, out[divider] + delta));
  out[divider] = left;
  out[divider + 1] = pair - left;
  return out;
}

export function normalize(fractions) {
  if (fractions.length === 0) return [];
  const isValid = f => Number.isFinite(f) && f > 0;
  const valid = fractions.filter(isValid);
  if (valid.length === 0) return equal(fractions.length);
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  const filled = fractions.map(f => (isValid(f) ? f : mean));
  const sum = filled.reduce((a, b) => a + b, 0);
  return filled.map(f => f / sum);
}

export function minFraction(totalPx, minColumnPx, handlePx, n) {
  const usable = totalPx - handlePx * (n - 1);
  if (usable <= 0) return 1 / n;
  return Math.min(1 / n, minColumnPx / usable);
}

export function canInsert(n, totalPx, minColumnPx, handlePx) {
  const usable = totalPx - handlePx * n;
  return usable / (n + 1) >= minColumnPx;
}

export function allocate(fractions, totalPx, handlePx) {
  const n = fractions.length;
  if (n === 0) return [];
  const usable = Math.max(0, totalPx - handlePx * (n - 1));
  const out = [];
  let x = 0;
  let used = 0;
  for (let i = 0; i < n; i++) {
    const width = i === n - 1 ? usable - used : Math.floor(fractions[i] * usable);
    out.push({ x, width });
    used += width;
    x += width + handlePx;
  }
  return out;
}

export function move(array, from, to) {
  checkIndex(from, array.length, 'move source index');
  checkIndex(to, array.length, 'move target index');
  const out = array.slice();
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

export function nearestIndex(sourceSlots, sourceIndex, targetSlots) {
  checkIndex(sourceIndex, sourceSlots.length, 'source slot index');
  if (targetSlots.length === 0) throw new RangeError('target slots must not be empty');
  const center = slot => slot.x + slot.width / 2;
  const source = center(sourceSlots[sourceIndex]);
  let best = 0;
  for (let i = 1; i < targetSlots.length; i++) {
    if (Math.abs(center(targetSlots[i]) - source) < Math.abs(center(targetSlots[best]) - source)) best = i;
  }
  return best;
}
