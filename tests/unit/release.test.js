import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { bumpLevel, isUserFacing, nextVersion, plan, setJsonString } from '../../tools/release.mjs';

const commit = (subject, body = '') => ({ subject, body });

describe('isUserFacing', () => {
  test('is true for feat, fix, perf, update, and reverts', () => {
    for (const subject of ['feat: x', 'fix: x', 'perf: x', 'update: x', 'revert: x', 'Revert "feat: x"'])
      assert.equal(isUserFacing([commit(subject)]), true, subject);
  });

  test('is true for a breaking change of any type', () => {
    assert.equal(isUserFacing([commit('chore!: drop the old session format')]), true);
    assert.equal(isUserFacing([commit('refactor: move the store', 'BREAKING CHANGE: the key moved.')]), true);
  });

  test('is false for docs, chore, ci, test, refactor, and build only', () => {
    const internal = ['docs: x', 'chore: x', 'ci: x', 'test: x', 'refactor: x', 'build: x', 'tidy things up'];
    assert.equal(isUserFacing(internal.map(subject => commit(subject))), false);
    assert.equal(isUserFacing([]), false);
  });

  test('ignores release commits', () => {
    assert.equal(isUserFacing([commit('chore: release v1.0.1.')]), false);
  });
});

describe('bumpLevel and nextVersion', () => {
  test('a breaking change bumps the major', () => {
    assert.equal(bumpLevel([commit('fix: x'), commit('update!: rename the setting')]), 'major');
    assert.equal(nextVersion('1.4.2', [commit('fix: x', 'BREAKING CHANGE: the key moved.')]), '2.0.0');
  });

  test('a feat bumps the minor', () => {
    assert.equal(nextVersion('1.4.2', [commit('fix: x'), commit('feat(links): add y')]), '1.5.0');
  });

  test('anything else bumps the patch', () => {
    assert.equal(nextVersion('1.4.2', [commit('fix: x'), commit('docs: y')]), '1.4.3');
  });

  test('the first release is 1.0.0', () => {
    assert.equal(nextVersion('', [commit('feat: add gut')]), '1.0.0');
  });
});

describe('setJsonString', () => {
  test('changes only the named top-level key and keeps the formatting', () => {
    const metadata = readFileSync(new URL('../../metadata.json', import.meta.url), 'utf8');
    const updated = setJsonString(metadata, 'version-name', '9.9.9');
    assert.equal(JSON.parse(updated)['version-name'], '9.9.9');
    const before = metadata.split('\n');
    assert.equal(updated.split('\n').filter((line, i) => line !== before[i]).length, 1, 'one line changes');
  });

  test('leaves nested keys alone and reports a missing key', () => {
    const text = '{\n  "version": "1.0.0",\n  "nested": {\n    "version": "0.1.0"\n  }\n}\n';
    assert.equal(setJsonString(text, 'version', '1.0.1'), text.replace('"1.0.0"', '"1.0.1"'));
    assert.throws(() => setJsonString(text, 'missing', '1.0.1'), /no "missing" string/);
  });
});

describe('plan', () => {
  test('releases 1.0.0 first, then only after user-facing commits', () => {
    const repo = mkdtempSync(join(tmpdir(), 'gut-release-'));
    try {
      const git = (...args) =>
        execFileSync(
          'git',
          ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args],
          { cwd: repo, encoding: 'utf8' }
        );
      const empty = message => git('commit', '--allow-empty', '-q', '-m', message);
      git('init', '-q', '-b', 'main');
      empty('feat: add gut.');
      assert.deepEqual(plan(repo), { release: true, version: '1.0.0', since: '' });

      git('tag', 'v1.0.0');
      empty('docs: reword the README.');
      assert.equal(plan(repo).release, false, 'docs only');

      empty('fix: keep focus after a drop. (#7)');
      assert.deepEqual(plan(repo), { release: true, version: '1.0.1', since: 'v1.0.0' });

      empty('feat: add a tab menu. (#8)');
      assert.equal(plan(repo).version, '1.1.0');
    } finally {
      rmSync(repo, { force: true, recursive: true });
    }
  });
});
