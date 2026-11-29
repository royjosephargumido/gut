import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LINK_PATTERN, linkToUri } from '../../src/common/links.js';

function matches(text) {
  return [...text.matchAll(new RegExp(LINK_PATTERN, 'gim'))].map(m => m[0]);
}

test('finds the Vite dev server addresses', () => {
  assert.deepEqual(matches('  ➜  Local:   http://localhost:32100/'), ['http://localhost:32100/']);
  assert.deepEqual(matches('  ➜  Network: http://192.168.1.100:32100/  eno1'), ['http://192.168.1.100:32100/']);
  assert.deepEqual(matches('Scan to open http://192.168.1.100:32100/'), ['http://192.168.1.100:32100/']);
});

test('trims sentence and bracket punctuation from the end', () => {
  assert.deepEqual(matches('see https://example.com/docs.'), ['https://example.com/docs']);
  assert.deepEqual(matches('(https://example.com/a?b=c)'), ['https://example.com/a?b=c']);
  assert.deepEqual(matches("'https://example.com/x',"), ['https://example.com/x']);
});

test('keeps query strings, fragments and percent escapes', () => {
  assert.deepEqual(matches('https://ex.com/p%20q?a=1&b=2#top'), ['https://ex.com/p%20q?a=1&b=2#top']);
});

test('finds other schemes and bare www hosts', () => {
  assert.deepEqual(matches('ftp://files.example.org/pub'), ['ftp://files.example.org/pub']);
  assert.deepEqual(matches('file:///home/u/report.html'), ['file:///home/u/report.html']);
  assert.deepEqual(matches('mailto:dev@example.com'), ['mailto:dev@example.com']);
  assert.deepEqual(matches('go to www.example.com now'), ['www.example.com']);
  assert.deepEqual(matches('HTTPS://EXAMPLE.COM'), ['HTTPS://EXAMPLE.COM']);
});

test('ignores text without a link', () => {
  assert.deepEqual(matches('press h + enter to show help'), []);
  assert.deepEqual(matches('http:// alone'), []);
});

test('linkToUri adds http to bare www hosts only', () => {
  assert.equal(linkToUri('www.example.com'), 'http://www.example.com');
  assert.equal(linkToUri('http://localhost:32100/'), 'http://localhost:32100/');
  assert.equal(linkToUri(''), null);
  assert.equal(linkToUri(null), null);
});
