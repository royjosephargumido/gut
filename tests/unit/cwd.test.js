import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileUriToPath, hasForegroundJob, resolveCwd, tpgidFromProcStat } from '../../src/common/cwd.js';

test('fileUriToPath handles host, no host, and percent-encoding', () => {
  assert.equal(fileUriToPath('file://laptop/home/u/proj'), '/home/u/proj');
  assert.equal(fileUriToPath('file:///home/u/my%20dir'), '/home/u/my dir');
  assert.equal(fileUriToPath('file:///'), '/');
});

test('fileUriToPath rejects non-file and malformed URIs', () => {
  assert.equal(fileUriToPath('https://example.com/x'), null);
  assert.equal(fileUriToPath('file://hostonly'), null);
  assert.equal(fileUriToPath('file:///bad%zzescape'), null);
  assert.equal(fileUriToPath(null), null);
  assert.equal(fileUriToPath(''), null);
});

test('tpgidFromProcStat reads field 8', () => {
  assert.equal(tpgidFromProcStat('1234 (bash) S 1 1234 1234 34817 5678 4194304 100 0 0 0'), 5678);
});

test('tpgidFromProcStat survives spaces and parentheses in the command name', () => {
  assert.equal(tpgidFromProcStat('42 (my (weird) prog) S 1 42 42 34817 42 0 0'), 42);
});

test('tpgidFromProcStat returns -1 for no controlling terminal', () => {
  assert.equal(tpgidFromProcStat('7 (daemon) S 1 7 7 0 -1 0'), -1);
});

test('tpgidFromProcStat returns null for malformed text', () => {
  assert.equal(tpgidFromProcStat('garbage'), null);
  assert.equal(tpgidFromProcStat('9 (x) S 1'), null);
  assert.equal(tpgidFromProcStat('9 (x) S 1 9 9 0 notanumber'), null);
  assert.equal(tpgidFromProcStat(null), null);
});

test('hasForegroundJob compares tpgid with the shell pid', () => {
  assert.equal(hasForegroundJob(1234, 1234), false);
  assert.equal(hasForegroundJob(1234, 5678), true);
  assert.equal(hasForegroundJob(1234, -1), false);
  assert.equal(hasForegroundJob(1234, null), false);
});

test('resolveCwd prefers OSC 7, then /proc, then home', () => {
  assert.equal(resolveCwd({ oscUri: 'file://h/srv', procCwd: '/tmp', home: '/home/u' }), '/srv');
  assert.equal(resolveCwd({ oscUri: null, procCwd: '/tmp', home: '/home/u' }), '/tmp');
  assert.equal(resolveCwd({ oscUri: 'bogus', procCwd: 'relative', home: '/home/u' }), '/home/u');
  assert.equal(resolveCwd({ home: '/home/u' }), '/home/u');
});
