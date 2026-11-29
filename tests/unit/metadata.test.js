// metadata.json rules from the extensions.gnome.org review guidelines, so
// a release zip stays ready to upload there.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const metadata = JSON.parse(read('metadata.json'));
const pkg = JSON.parse(read('package.json'));

test('metadata.json has every field a review expects', () => {
  for (const key of ['uuid', 'name', 'description', 'shell-version', 'url', 'settings-schema', 'version-name'])
    assert.ok(metadata[key], `metadata.json has ${key}`);
});

test('metadata.json leaves version to extensions.gnome.org', () => {
  assert.equal('version' in metadata, false, 'extensions.gnome.org sets version itself');
});

test('the uuid is name@domain, with no gnome.org domain', () => {
  assert.match(metadata.uuid, /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\.[A-Za-z]+$/);
  assert.doesNotMatch(metadata.uuid, /gnome\.org$/);
});

test('shell-version lists stable releases only', () => {
  assert.ok(Array.isArray(metadata['shell-version']) && metadata['shell-version'].length > 0);
  for (const version of metadata['shell-version'])
    assert.match(version, /^\d+$/, `${version} is a stable major version`);
});

test('the url points at the repository', () => {
  assert.equal(metadata.url, 'https://github.com/royjosephargumido/gut');
});

test('the settings schema id matches the schema file and the uuid owner', () => {
  assert.equal(metadata['settings-schema'], 'org.gnome.shell.extensions.gut');
  assert.match(
    read('schemas/org.gnome.shell.extensions.gut.gschema.xml'),
    /<schema id="org\.gnome\.shell\.extensions\.gut"/
  );
});

test('metadata.json and package.json carry the same version', () => {
  assert.equal(metadata['version-name'], pkg.version);
});

test('extension.js sets up in enable() and tears down in disable()', () => {
  const source = read('extension.js');
  assert.match(source, /\benable\(\)\s*\{/);
  assert.match(source, /\bdisable\(\)\s*\{/);
  assert.doesNotMatch(source, /\bconstructor\s*\(/, 'no work in the constructor');
});

test('CHANGELOG.md has a dated section for the current version', () => {
  const changelog = read('CHANGELOG.md');
  const version = metadata['version-name'].replaceAll('.', '\\.');
  assert.match(
    changelog,
    new RegExp(`^## \\[${version}\\] - \\d{4}-\\d{2}-\\d{2}$`, 'm'),
    'the release workflow takes its notes from this section'
  );
});
