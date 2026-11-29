import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyState, parse, SESSION_VERSION, SessionError, serialize } from '../../src/common/session.js';

const HOME = '/home/u';

const twoTabs = {
  version: 2,
  activeTab: 1,
  tabs: [
    { focusedRow: 0, rows: [{ fraction: 1, focusedColumn: 0, columns: [{ cwd: '/srv', fraction: 1 }] }] },
    {
      focusedRow: 1,
      rows: [
        {
          fraction: 0.5,
          focusedColumn: 1,
          columns: [
            { cwd: '/home/u/proj', fraction: 0.5 },
            { cwd: '/home/u/logs', fraction: 0.5 },
          ],
        },
        { fraction: 0.5, focusedColumn: 0, columns: [{ cwd: '/home/u', fraction: 1 }] },
      ],
    },
  ],
};

const parseState = state => parse(JSON.stringify(state), { home: HOME });
const oneTab = tab => ({ version: 2, activeTab: 0, tabs: [tab] });

function assertClose(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((f, i) => {
    assert.ok(Math.abs(f - expected[i]) < 1e-9, `${f} vs ${expected[i]}`);
  });
}

test('version constant', () => {
  assert.equal(SESSION_VERSION, 2);
});

test('emptyState has one tab with one row and one home column', () => {
  assert.deepEqual(emptyState(HOME), {
    version: 2,
    activeTab: 0,
    tabs: [{ focusedRow: 0, rows: [{ fraction: 1, focusedColumn: 0, columns: [{ cwd: HOME, fraction: 1 }] }] }],
  });
});

test('serialize uses 2-space indent and trailing newline', () => {
  const text = serialize(emptyState(HOME));
  assert.ok(text.endsWith('}\n'));
  assert.match(text, /^\{\n {2}"version": 2,/);
});

test('parse round-trips a valid version 2 state', () => {
  assert.deepEqual(parse(serialize(twoTabs), { home: HOME }), twoTabs);
});

test('parse migrates version 1 to one row per tab', () => {
  const v1 = {
    version: 1,
    activeTab: 1,
    tabs: [
      { focusedColumn: 0, columns: [{ cwd: '/srv', fraction: 1 }] },
      {
        focusedColumn: 1,
        columns: [
          { cwd: '/home/u/proj', fraction: 0.5 },
          { cwd: '/home/u/logs', fraction: 0.5 },
        ],
      },
    ],
  };
  const migrated = parseState(v1);
  assert.deepEqual(migrated, {
    version: 2,
    activeTab: 1,
    tabs: [
      { focusedRow: 0, rows: [{ fraction: 1, focusedColumn: 0, columns: [{ cwd: '/srv', fraction: 1 }] }] },
      {
        focusedRow: 0,
        rows: [
          {
            fraction: 1,
            focusedColumn: 1,
            columns: [
              { cwd: '/home/u/proj', fraction: 0.5 },
              { cwd: '/home/u/logs', fraction: 0.5 },
            ],
          },
        ],
      },
    ],
  });
  assert.ok(serialize(migrated).startsWith('{\n  "version": 2,'));
});

test('parse rejects invalid JSON, non-objects, and unsupported versions', () => {
  assert.throws(() => parse('{nope', { home: HOME }), SessionError);
  assert.throws(() => parse('[]', { home: HOME }), SessionError);
  assert.throws(() => parse('null', { home: HOME }), SessionError);
  assert.throws(() => parseState({ ...twoTabs, version: 0 }), SessionError);
  assert.throws(() => parseState({ ...twoTabs, version: 3 }), SessionError);
  assert.throws(() => parseState({ ...twoTabs, version: '2' }), SessionError);
  assert.throws(() => parseState({ activeTab: 0, tabs: twoTabs.tabs }), SessionError);
});

test('SessionError has its name set', () => {
  try {
    parse('{nope', { home: HOME });
    assert.fail('expected throw');
  } catch (e) {
    assert.equal(e.name, 'SessionError');
  }
});

test('parse drops rows without columns and tabs without rows, and fails when none remain', () => {
  const state = parseState({
    version: 2,
    activeTab: 0,
    tabs: [
      { focusedRow: 0, rows: [] },
      {
        focusedRow: 0,
        rows: [
          { fraction: 1, focusedColumn: 0, columns: [] },
          { fraction: 3, focusedColumn: 0, columns: [{ cwd: '/srv', fraction: 1 }] },
          { nope: true },
        ],
      },
      { nope: true },
    ],
  });
  assert.equal(state.tabs.length, 1);
  assert.equal(state.tabs[0].rows.length, 1);
  assert.equal(state.tabs[0].rows[0].fraction, 1);
  assert.equal(state.tabs[0].rows[0].columns[0].cwd, '/srv');
  assert.throws(() => parseState({ version: 2, activeTab: 0, tabs: [] }), SessionError);
  assert.throws(() => parseState({ version: 2 }), SessionError);
  assert.throws(
    () =>
      parseState({
        version: 1,
        activeTab: 0,
        tabs: [
          { focusedColumn: 0, columns: [] },
          { focusedColumn: 0, columns: [] },
        ],
      }),
    SessionError
  );
});

test('parse replaces non-absolute or missing cwd with home', () => {
  const state = parseState(
    oneTab({
      focusedRow: 0,
      rows: [
        {
          fraction: 1,
          focusedColumn: 0,
          columns: [{ cwd: 'relative/dir', fraction: 0.5 }, { fraction: 0.5 }, { cwd: 42, fraction: 1 }],
        },
      ],
    })
  );
  assert.deepEqual(
    state.tabs[0].rows[0].columns.map(c => c.cwd),
    [HOME, HOME, HOME]
  );
});

test('parse normalizes column and row fractions', () => {
  const columns = parseState(
    oneTab({
      focusedRow: 0,
      rows: [
        {
          fraction: 1,
          focusedColumn: 0,
          columns: [
            { cwd: '/a', fraction: 1 },
            { cwd: '/b', fraction: 3 },
            { cwd: '/c', fraction: 'x' },
          ],
        },
      ],
    })
  ).tabs[0].rows[0].columns;
  assertClose(
    columns.map(c => c.fraction),
    [1 / 6, 3 / 6, 2 / 6]
  );

  const row = fraction => ({ fraction, focusedColumn: 0, columns: [{ cwd: '/a', fraction: 1 }] });
  const rows = parseState(oneTab({ focusedRow: 0, rows: [row(1), row(3), row('x')] })).tabs[0].rows;
  assertClose(
    rows.map(r => r.fraction),
    [1 / 6, 3 / 6, 2 / 6]
  );
});

test('parse keeps a version 2 column name', () => {
  const state = parseState(
    oneTab({
      focusedRow: 0,
      rows: [
        {
          fraction: 1,
          focusedColumn: 0,
          columns: [{ cwd: '/a', fraction: 1, name: 'Build' }],
        },
      ],
    })
  );
  assert.equal(state.tabs[0].rows[0].columns[0].name, 'Build');
});

test('parse trims a column name with surrounding spaces', () => {
  const state = parseState(
    oneTab({
      focusedRow: 0,
      rows: [
        {
          fraction: 1,
          focusedColumn: 0,
          columns: [{ cwd: '/a', fraction: 1, name: '  Build  ' }],
        },
      ],
    })
  );
  assert.equal(state.tabs[0].rows[0].columns[0].name, 'Build');
});

test('parse collapses whitespace inside a column name', () => {
  const columns = parseState(
    oneTab({
      focusedRow: 0,
      rows: [
        {
          fraction: 1,
          focusedColumn: 0,
          columns: [
            { cwd: '/a', fraction: 1, name: 'one\ntwo' },
            { cwd: '/b', fraction: 1, name: '  a \t b  ' },
          ],
        },
      ],
    })
  ).tabs[0].rows[0].columns;
  assert.deepEqual(
    columns.map(c => c.name),
    ['one two', 'a b']
  );
});

test('parse drops an empty, whitespace-only, or non-string column name', () => {
  const columns = parseState(
    oneTab({
      focusedRow: 0,
      rows: [
        {
          fraction: 1,
          focusedColumn: 0,
          columns: [
            { cwd: '/a', fraction: 1, name: '' },
            { cwd: '/b', fraction: 1, name: '   ' },
            { cwd: '/c', fraction: 1, name: 42 },
          ],
        },
      ],
    })
  ).tabs[0].rows[0].columns;
  for (const column of columns) assert.equal(Object.hasOwn(column, 'name'), false);
});

test('a column without a name has no name key', () => {
  const state = parseState(
    oneTab({
      focusedRow: 0,
      rows: [{ fraction: 1, focusedColumn: 0, columns: [{ cwd: '/a', fraction: 1 }] }],
    })
  );
  assert.equal(Object.hasOwn(state.tabs[0].rows[0].columns[0], 'name'), false);
});

test('parse keeps a version 1 tab column name too', () => {
  const migrated = parseState({
    version: 1,
    activeTab: 0,
    tabs: [{ focusedColumn: 0, columns: [{ cwd: '/srv', fraction: 1, name: 'Logs' }] }],
  });
  assert.equal(migrated.tabs[0].rows[0].columns[0].name, 'Logs');
});

test('serialize then parse round-trips a named column', () => {
  const named = oneTab({
    focusedRow: 0,
    rows: [{ fraction: 1, focusedColumn: 0, columns: [{ cwd: '/a', fraction: 1, name: 'Build' }] }],
  });
  assert.deepEqual(parse(serialize(named), { home: HOME }), named);
});

test('parse clamps activeTab, focusedRow, and focusedColumn', () => {
  const base = { version: 2, tabs: twoTabs.tabs };
  const at = activeTab => parseState({ ...base, activeTab }).activeTab;
  assert.equal(at(99), 1);
  assert.equal(at(-3), 0);
  assert.equal(at('x'), 0);
  assert.equal(at(1.7), 1);
  assert.equal(at(undefined), 0);

  const twoRows = twoTabs.tabs[1].rows;
  const focusedRow = value => parseState(oneTab({ focusedRow: value, rows: twoRows })).tabs[0].focusedRow;
  assert.equal(focusedRow(7), 1);
  assert.equal(focusedRow('x'), 0);

  const focusedColumn = parseState(
    oneTab({
      focusedRow: 0,
      rows: [
        {
          fraction: 1,
          focusedColumn: 5,
          columns: [
            { cwd: '/a', fraction: 0.5 },
            { cwd: '/b', fraction: 0.5 },
          ],
        },
      ],
    })
  ).tabs[0].rows[0].focusedColumn;
  assert.equal(focusedColumn, 1);
});

test('parse keeps a column command, trimming only its ends', () => {
  const columns = parseState(
    oneTab({
      focusedRow: 0,
      rows: [
        {
          fraction: 1,
          focusedColumn: 0,
          columns: [
            { cwd: '/a', fraction: 1, command: '  clear && bun run dev  ' },
            { cwd: '/b', fraction: 1, command: 'echo "a  b"\nls' },
          ],
        },
      ],
    })
  ).tabs[0].rows[0].columns;
  assert.deepEqual(
    columns.map(c => c.command),
    ['clear && bun run dev', 'echo "a  b" ls']
  );
});

test('parse drops an empty or non-string column command', () => {
  const columns = parseState(
    oneTab({
      focusedRow: 0,
      rows: [
        {
          fraction: 1,
          focusedColumn: 0,
          columns: [
            { cwd: '/a', fraction: 1, command: '   ' },
            { cwd: '/b', fraction: 1, command: 7 },
          ],
        },
      ],
    })
  ).tabs[0].rows[0].columns;
  assert.ok(columns.every(c => !('command' in c)));
});

test('parse keeps the JSON error as the cause of a SessionError', () => {
  try {
    parse('{not json', { home: HOME });
    assert.fail('parse should throw');
  } catch (e) {
    assert.ok(e instanceof SessionError);
    assert.ok(e.cause instanceof SyntaxError);
  }
});
