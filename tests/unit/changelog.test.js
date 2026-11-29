import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import {
  hasSection,
  insertSection,
  previousTag,
  readCommits,
  renderNotes,
  renderSection,
  sectionNotes,
} from '../../tools/changelog.mjs';

const SHA = '0123456789abcdef0123456789abcdef01234567';
const LINK = `([01234567](https://github.com/royjosephargumido/gut/commit/${SHA}))`;
const commit = (subject, extra = {}) => ({ body: '', sha: SHA, subject, ...extra });
const headings = text => text.match(/^### .*$/gmu);

describe('renderSection', () => {
  test('groups commits under the headings in changelog order', () => {
    const section = renderSection('1.2.3', '2026-10-06', [
      commit('chore: bump the dependencies'),
      commit('fix: keep the drawer focus'),
      commit('feat: add a sortable list'),
      commit('update: restyle the tabs'),
      commit('update!: rename the theme key'),
    ]);
    assert.equal(
      section,
      [
        '## [1.2.3] - 2026-10-06',
        '',
        '### ⚠️ Breaking Changes',
        '',
        `- Rename the theme key ${LINK}.`,
        '',
        '### ✨ Added',
        '',
        `- Add a sortable list ${LINK}.`,
        '',
        '### 💅 Changed',
        '',
        `- Restyle the tabs ${LINK}.`,
        '',
        '### 🐛 Fixed',
        '',
        `- Keep the drawer focus ${LINK}.`,
        '',
        '### 🔧 Internal',
        '',
        `- Bump the dependencies ${LINK}.`,
        '',
      ].join('\n')
    );
  });

  test('prefixes the pull request number', () => {
    assert.ok(renderSection('1.2.3', '2026-10-06', [commit('fix: x', { pr: 7 })]).includes(`- PR# 7: X ${LINK}.`));
  });

  test('reads the pull request number from a squash merge suffix and drops the suffix', () => {
    assert.ok(
      renderSection('1.2.3', '2026-10-06', [commit('feat: add a list (#12)')]).includes(`- PR# 12: Add a list ${LINK}.`)
    );
  });

  test('drops the period that ends a subject', () => {
    assert.ok(renderSection('1.2.3', '2026-10-06', [commit('fix: keep focus.')]).includes(`- Keep focus ${LINK}.`));
  });

  test('treats a BREAKING CHANGE footer as breaking', () => {
    const section = renderSection('1.2.3', '2026-10-06', [
      commit('update: drop the old key', { body: 'BREAKING CHANGE: the key moved.' }),
    ]);
    assert.deepEqual(headings(section), ['### ⚠️ Breaking Changes']);
  });

  test('files refactors, docs, tests, builds, and CI under Internal', () => {
    const section = renderSection('1.2.3', '2026-10-06', [
      commit('refactor(lib): split a module'),
      commit('docs: reword a rule'),
      commit('test: cover a case'),
      commit('build: tweak the output'),
      commit('ci: pin an action'),
    ]);
    assert.deepEqual(headings(section), ['### 🔧 Internal']);
  });

  test('files reverts and performance work under Changed', () => {
    const section = renderSection('1.2.3', '2026-10-06', [
      commit('Revert "feat: add a list"'),
      commit('perf: cache a lookup'),
    ]);
    assert.ok(section.includes(`- Revert "feat: add a list" ${LINK}.`));
    assert.ok(section.includes(`- Cache a lookup ${LINK}.`));
    assert.deepEqual(headings(section), ['### 💅 Changed']);
  });

  test('keeps a subject without a type verbatim under Internal', () => {
    assert.ok(
      renderSection('1.2.3', '2026-10-06', [commit('tidy things up.')]).includes(
        `### 🔧 Internal\n\n- Tidy things up ${LINK}.`
      )
    );
  });
});

describe('renderNotes', () => {
  test('renders a release body without the version heading, with a compare link', () => {
    assert.equal(
      renderNotes('1.1.0', [commit('fix: keep focus')], 'v1.0.0'),
      [
        '## 🐛 Fixed',
        '',
        `- Keep focus ${LINK}.`,
        '',
        '**Full Changelog**: https://github.com/royjosephargumido/gut/compare/v1.0.0...v1.1.0',
        '',
      ].join('\n')
    );
  });

  test('leaves out the compare link for the first release', () => {
    assert.equal(renderNotes('1.0.0', [commit('feat: x')]), `## ✨ Added\n\n- X ${LINK}.\n`);
  });
});

const CHANGELOG = [
  '# Changelog',
  '',
  'Intro.',
  '',
  '## [1.2.2] - 2026-10-01',
  '',
  '### 🐛 Fixed',
  '',
  '- Something.',
  '',
  '[1.2.2]: https://github.com/royjosephargumido/gut/releases/tag/v1.2.2',
  '',
].join('\n');

describe('sectionNotes', () => {
  test('renders the version section as a release body, with a compare link', () => {
    assert.equal(
      sectionNotes(CHANGELOG, '1.2.2', 'v1.2.1'),
      [
        '## 🐛 Fixed',
        '',
        '- Something.',
        '',
        '**Full Changelog**: https://github.com/royjosephargumido/gut/compare/v1.2.1...v1.2.2',
        '',
      ].join('\n')
    );
  });

  test('points relative links at the files as of the tag', () => {
    const changelog = '## [1.0.0] - 2026-11-29\n\n- See [the docs](README.md) and [the site](https://example.com).\n';
    assert.equal(
      sectionNotes(changelog, '1.0.0', ''),
      '- See [the docs](https://github.com/royjosephargumido/gut/blob/v1.0.0/README.md) and [the site](https://example.com).\n'
    );
  });

  test('stops at the link definitions', () => {
    const changelog = [
      '## [1.0.0] - 2026-11-29',
      '',
      '- New.',
      '',
      '[1.0.0]: https://github.com/royjosephargumido/gut/releases/tag/v1.0.0',
      '',
    ].join('\n');
    assert.equal(sectionNotes(changelog, '1.0.0', ''), '- New.\n');
  });

  test('returns null when the version has no section', () => {
    assert.equal(sectionNotes(CHANGELOG, '9.9.9', ''), null);
  });
});

describe('hasSection', () => {
  test('finds a bracketed or unbracketed version heading', () => {
    assert.equal(hasSection(CHANGELOG, '1.2.2'), true);
    assert.equal(hasSection('## 0.0.6 - 2025-01-01\n', '0.0.6'), true);
  });

  test('does not match another version', () => {
    assert.equal(hasSection(CHANGELOG, '1.2.3'), false);
    assert.equal(hasSection(CHANGELOG, '1.2.20'), false);
  });
});

describe('insertSection', () => {
  test('adds the section above the newest version and its link above the newest link', () => {
    const section = '## [1.2.3] - 2026-10-06\n\n### ✨ Added\n\n- New.\n';
    assert.equal(
      insertSection(CHANGELOG, '1.2.3', section),
      [
        '# Changelog',
        '',
        'Intro.',
        '',
        '## [1.2.3] - 2026-10-06',
        '',
        '### ✨ Added',
        '',
        '- New.',
        '',
        '## [1.2.2] - 2026-10-01',
        '',
        '### 🐛 Fixed',
        '',
        '- Something.',
        '',
        '[1.2.3]: https://github.com/royjosephargumido/gut/releases/tag/v1.2.3',
        '[1.2.2]: https://github.com/royjosephargumido/gut/releases/tag/v1.2.2',
        '',
      ].join('\n')
    );
  });

  test('appends the section and its link to a changelog without versions', () => {
    assert.equal(
      insertSection('# Changelog\n', '0.0.1', '## [0.0.1] - 2026-10-06\n\n- New.\n'),
      [
        '# Changelog',
        '',
        '## [0.0.1] - 2026-10-06',
        '',
        '- New.',
        '',
        '[0.0.1]: https://github.com/royjosephargumido/gut/releases/tag/v0.0.1',
        '',
      ].join('\n')
    );
  });
});

describe('readCommits and previousTag', () => {
  const repo = mkdtempSync(join(tmpdir(), 'gut-changelog-'));
  after(() => rmSync(repo, { force: true, recursive: true }));

  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args],
      { cwd: repo, encoding: 'utf8' }
    ).trim();
  const empty = message => git('commit', '--allow-empty', '-q', '-m', message);

  test('returns the commits since the previous release tag, oldest first, with merged pull request numbers', () => {
    git('init', '-q', '-b', 'main');
    git('config', 'core.hooksPath', '/dev/null');
    empty('feat: before the last release');
    git('tag', 'v1.0.0');
    empty('fix: pushed straight to main');
    git('switch', '-q', '-c', 'feature');
    empty('feat: first on the branch');
    empty('docs: second on the branch');
    git('switch', '-q', 'main');
    git('merge', '-q', '--no-ff', 'feature', '-m', 'Merge pull request #9 from owner/feature');
    empty('update: squashed (#10)');
    git('tag', 'v1.1.0');

    const since = previousTag(repo);
    assert.equal(since, 'v1.0.0');
    assert.deepEqual(
      readCommits(repo, since).map(({ pr, subject }) => ({ pr, subject })),
      [
        { pr: undefined, subject: 'fix: pushed straight to main' },
        { pr: 9, subject: 'feat: first on the branch' },
        { pr: 9, subject: 'docs: second on the branch' },
        { pr: undefined, subject: 'update: squashed (#10)' },
      ]
    );
  });

  test('finds no previous tag for the first release, and reads every commit', () => {
    const first = mkdtempSync(join(tmpdir(), 'gut-changelog-first-'));
    try {
      const run = (...args) =>
        execFileSync(
          'git',
          ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args],
          { cwd: first, encoding: 'utf8' }
        );
      run('init', '-q', '-b', 'main');
      run('commit', '--allow-empty', '-q', '-m', 'chore: add LICENSE');
      run('commit', '--allow-empty', '-q', '-m', 'feat: add gut');
      run('tag', 'v1.0.0');
      assert.equal(previousTag(first), '');
      assert.deepEqual(
        readCommits(first, '').map(({ subject }) => subject),
        ['chore: add LICENSE', 'feat: add gut']
      );
    } finally {
      rmSync(first, { force: true, recursive: true });
    }
  });
});
