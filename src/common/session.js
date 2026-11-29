// Session file format: tabs, their rows of columns, sizes, working directories, custom names, and play commands.

import { normalize } from './columnLayout.js';

export const SESSION_VERSION = 2;

export class SessionError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'SessionError';
  }
}

export function emptyState(home) {
  return {
    version: SESSION_VERSION,
    activeTab: 0,
    tabs: [{ focusedRow: 0, rows: [{ fraction: 1, focusedColumn: 0, columns: [{ cwd: home, fraction: 1 }] }] }],
  };
}

export function serialize(state) {
  return `${JSON.stringify(state, null, 2)}\n`;
}

function clampIndex(value, length) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(length - 1, Math.trunc(value)));
}

function isAbsolutePath(value) {
  return typeof value === 'string' && value.startsWith('/');
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function fractionOf(entry) {
  return typeof entry.fraction === 'number' ? entry.fraction : Number.NaN;
}

// Returns { name } when `value` is a string with non-space content, with
// whitespace runs collapsed to one space and the ends trimmed, or {} otherwise,
// so a spread leaves no `name` key on the column.
function nameField(value) {
  if (typeof value !== 'string') return {};
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized ? { name: normalized } : {};
}

// Returns { command } when `value` is a string with non-space content, with
// line breaks turned into spaces and the ends trimmed, or {} otherwise.
// Spacing inside the command is kept, since it can matter to the shell.
function commandField(value) {
  if (typeof value !== 'string') return {};
  const trimmed = value.replace(/[\r\n]+/g, ' ').trim();
  return trimmed ? { command: trimmed } : {};
}

// Parses an object holding `columns` and `focusedColumn`, which is a version 1
// tab or a version 2 row. Returns null when no valid column remains.
function parseColumns(raw, home) {
  if (!isObject(raw) || !Array.isArray(raw.columns)) return null;
  const rawColumns = raw.columns.filter(isObject);
  if (rawColumns.length === 0) return null;
  const fractions = normalize(rawColumns.map(fractionOf));
  const columns = rawColumns.map((c, i) => ({
    cwd: isAbsolutePath(c.cwd) ? c.cwd : home,
    fraction: fractions[i],
    ...nameField(c.name),
    ...commandField(c.command),
  }));
  return { focusedColumn: clampIndex(raw.focusedColumn, columns.length), columns };
}

function parseTabV1(rawTab, home) {
  const row = parseColumns(rawTab, home);
  return row ? { focusedRow: 0, rows: [{ fraction: 1, ...row }] } : null;
}

function parseTabV2(rawTab, home) {
  if (!isObject(rawTab) || !Array.isArray(rawTab.rows)) return null;
  const kept = rawTab.rows
    .map(rawRow => ({ rawRow, row: parseColumns(rawRow, home) }))
    .filter(({ row }) => row !== null);
  if (kept.length === 0) return null;
  const fractions = normalize(kept.map(({ rawRow }) => fractionOf(rawRow)));
  const rows = kept.map(({ row }, i) => ({ fraction: fractions[i], ...row }));
  return { focusedRow: clampIndex(rawTab.focusedRow, rows.length), rows };
}

// A Map, so a version given as a string such as "2" never matches.
const TAB_PARSERS = new Map([
  [1, parseTabV1],
  [2, parseTabV2],
]);

export function parse(text, { home }) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new SessionError(`invalid JSON: ${e.message}`, { cause: e });
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data))
    throw new SessionError('session must be a JSON object');
  const parseTab = TAB_PARSERS.get(data.version);
  if (!parseTab) throw new SessionError(`unsupported session version ${data.version}`);

  const tabs = (Array.isArray(data.tabs) ? data.tabs : [])
    .map(rawTab => parseTab(rawTab, home))
    .filter(tab => tab !== null);
  if (tabs.length === 0) throw new SessionError('session has no tabs with columns');

  return { version: SESSION_VERSION, activeTab: clampIndex(data.activeTab, tabs.length), tabs };
}
