// Pure drag-and-drop rules for terminals laid out in rows of columns.
// Positions are { row, column } within one tab.

import { move } from './columnLayout.js';

const BEHAVIORS = ['swap', 'push'];

function checkPosition(rows, position, what) {
  const valid =
    position !== null &&
    typeof position === 'object' &&
    Number.isInteger(position.row) &&
    position.row >= 0 &&
    position.row < rows.length &&
    Number.isInteger(position.column) &&
    position.column >= 0 &&
    position.column < rows[position.row].length;
  if (!valid) throw new RangeError(`${what} position ${JSON.stringify(position)} out of range`);
}

export function moveTerminal(rows, from, to, behavior) {
  if (!BEHAVIORS.includes(behavior)) throw new RangeError(`unknown drop behavior ${behavior}`);
  checkPosition(rows, from, 'source');
  checkPosition(rows, to, 'target');
  const out = rows.map(row => row.slice());
  if (from.row === to.row && from.column === to.column) return out;
  if (behavior === 'push' && from.row === to.row) {
    out[from.row] = move(rows[from.row], from.column, to.column);
    return out;
  }
  out[from.row][from.column] = rows[to.row][to.column];
  out[to.row][to.column] = rows[from.row][from.column];
  return out;
}

// A drop target's accept handler cannot run in tests without a real GdkDrop,
// so its decision lives here.
export function acceptsTerminalDrop({ hasColumnType, supportsMove, source, self }) {
  return hasColumnType && supportsMove && source !== null && source !== self;
}
