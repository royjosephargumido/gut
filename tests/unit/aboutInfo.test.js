import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatVersion } from '../../src/common/aboutInfo.js';

test('formatVersion appends the commit when build info has one', () => {
  assert.equal(formatVersion('0.2.0', { commit: 'abc1234' }), '0.2.0 (abc1234)');
});

test('formatVersion falls back to the version name alone', () => {
  assert.equal(formatVersion('0.2.0', null), '0.2.0');
  assert.equal(formatVersion('0.2.0', undefined), '0.2.0');
  assert.equal(formatVersion('0.2.0', {}), '0.2.0');
  assert.equal(formatVersion('0.2.0', { commit: '' }), '0.2.0');
  assert.equal(formatVersion('0.2.0', { commit: 42 }), '0.2.0');
});
