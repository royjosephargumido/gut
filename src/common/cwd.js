// Helpers for finding a terminal's working directory and whether a program
// other than the shell is running in it.

function isAbsolutePath(value) {
  return typeof value === 'string' && value.startsWith('/');
}

export function fileUriToPath(uri) {
  if (typeof uri !== 'string' || !uri.startsWith('file://')) return null;
  const rest = uri.slice('file://'.length);
  const slash = rest.indexOf('/');
  if (slash < 0) return null;
  try {
    const path = decodeURIComponent(rest.slice(slash));
    return isAbsolutePath(path) ? path : null;
  } catch {
    return null;
  }
}

export function tpgidFromProcStat(text) {
  if (typeof text !== 'string') return null;
  const close = text.lastIndexOf(')');
  if (close < 0) return null;
  // After "pid (comm)": state ppid pgrp session tty_nr tpgid ...
  const fields = text
    .slice(close + 1)
    .trim()
    .split(/\s+/);
  if (fields.length < 6 || !/^-?\d+$/.test(fields[5])) return null;
  return Number(fields[5]);
}

export function hasForegroundJob(shellPid, tpgid) {
  return Number.isInteger(tpgid) && tpgid > 0 && tpgid !== shellPid;
}

export function resolveCwd({ oscUri = null, procCwd = null, home }) {
  const fromOsc = fileUriToPath(oscUri);
  if (fromOsc) return fromOsc;
  if (isAbsolutePath(procCwd)) return procCwd;
  return home;
}
