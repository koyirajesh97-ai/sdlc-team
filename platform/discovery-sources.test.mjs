import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeDiscoverySources } from './discovery-sources.mjs';

test('accepts omitted references and preserves explicit owner provenance', () => {
  assert.deepEqual(normalizeDiscoverySources(undefined), []);
  assert.deepEqual(normalizeDiscoverySources([]), []);
  const normalized = normalizeDiscoverySources([{
    title: ' Node.js release schedule ',
    url: 'HTTPS://NODEJS.ORG:443/en/about/previous-releases',
    fetchedAt: '2026-12-01',
  }]);
  assert.deepEqual(normalized, [{
    title: 'Node.js release schedule',
    url: 'https://nodejs.org/en/about/previous-releases',
    provenance: 'owner-supplied',
  }]);
  assert.deepEqual(normalizeDiscoverySources(normalized), normalized);
});

test('rejects invalid records and attempts to assert another provenance', () => {
  for (const value of [null, {}, 'reference', [null], [[]], [{ provenance: 'verified' }]]) {
    assert.throws(() => normalizeDiscoverySources(value), TypeError);
  }
  const url = 'https://nodejs.org/';
  for (const title of ['', '  ', 'Bad\u0000 title', 'a'.repeat(161)]) {
    assert.throws(() => normalizeDiscoverySources([{ title, url }]), /needs a title/);
  }
  assert.throws(() => normalizeDiscoverySources(Array(9).fill({ title: 'Node.js', url })), /up to 8/);
});

test('limits references to HTTPS links with DNS-style hostnames and no URL credentials', () => {
  for (const url of [
    'http://nodejs.org/', 'javascript:alert(1)', '//nodejs.org/', 'https:///nodejs.org/',
    'https://user:password@nodejs.org/', 'https://127.0.0.1/', 'https://[::1]/',
    'https://localhost/', 'https://system.localhost/', 'https://nodejs.org/bad\\route',
    'https://nodejs.org/has a space', 'https://nodejs.org/bad\u0000route',
    `https://nodejs.org/${'a'.repeat(2048)}`,
  ]) {
    assert.throws(() => normalizeDiscoverySources([{ title: 'Source', url }]), /public HTTPS URL/);
  }
});

test('detects duplicates after URL canonicalization and preserves distinct sections', () => {
  const source = { title: 'SQLite', url: 'https://sqlite.org/lang_transaction.html' };
  assert.throws(() => normalizeDiscoverySources([
    source,
    { title: 'Transaction reference', url: 'https://SQLITE.org:443/lang_transaction.html' },
  ]), /duplicates an earlier reference/);
  assert.equal(normalizeDiscoverySources([
    source,
    { title: 'Transaction details', url: `${source.url}#transactions` },
  ]).length, 2);
});
