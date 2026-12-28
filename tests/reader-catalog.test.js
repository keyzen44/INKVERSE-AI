/*
 * Runtime contract tests for the reader payload validators.
 *
 * The validator lives in a .ts module because the browser imports it. We
 * transpile that exact source with the project's TypeScript dependency so the
 * test exercises the shipped implementation rather than a copied stub.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/readerCatalog.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  fileName: 'readerCatalog.ts',
}).outputText;
const mod = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const { parseReaderCatalog, parseReaderDiscovery, parseReaderFollowing, isReaderStory } = mod;

const story = { id: 'story-1', title: 'A Story', author: 'Author', chapters: 1, genre: 'Fantasy' };

test('reader catalog accepts valid envelopes with and without pagination metadata', () => {
  assert.deepEqual(parseReaderCatalog({ items: [story], total: 1 }), { items: [story], total: 1, page: 1, limit: 12 });
  assert.deepEqual(parseReaderCatalog({ items: [], total: 0, page: 2, limit: 5 }), { items: [], total: 0, page: 2, limit: 5 });
});

test('reader catalog rejects malformed payloads instead of treating them as empty', () => {
  const bad = [
    null,
    undefined,
    [],
    {},
    { items: [], total: -1 },
    { items: [], total: '0' },
    { items: [], total: 0, page: 0 },
    { items: [], total: 0, limit: 101 },
    { items: 'not-an-array', total: 0 },
    { items: [{ title: 'missing id' }], total: 1 },
    { items: [{ id: 'x', title: '' }], total: 1 },
    { items: [story, story], total: 2, limit: 1 },
  ];
  for (const value of bad) assert.throws(() => parseReaderCatalog(value), /invalid response/);
});

test('discovery validates every collection and author before the UI reads it', () => {
  const value = {
    total: 1,
    featured: [story], trending: [story], recent: [story], recommendations: [story],
    categories: [{ name: 'Fantasy', count: 1 }],
    popularAuthors: [{ id: 'a1', name: 'Author', followers: 2, stories: 1, likes: 3, novels: [story] }],
  };
  const parsed = parseReaderDiscovery(value);
  assert.equal(parsed.total, 1);
  assert.equal(parsed.trending[0].id, 'story-1');
  assert.equal(parsed.popularAuthors[0].name, 'Author');

  assert.throws(() => parseReaderDiscovery({ ...value, trending: null }), /reader universe/);
  assert.throws(() => parseReaderDiscovery({ ...value, categories: [{ name: '', count: 1 }] }), /reader universe/);
  assert.throws(() => parseReaderDiscovery({ ...value, popularAuthors: [{ name: 'No numbers', novels: [] }] }), /reader universe/);
  assert.throws(() => parseReaderDiscovery({ ...value, recommendations: [{ id: 'x' }] }), /reader universe/);
});

test('following feed validates its counts, authors and stories', () => {
  const value = { following: 1, authors: [{ id: 'a1', name: 'Author', followers: 1, novels: [story] }], feed: [story] };
  assert.equal(parseReaderFollowing(value).feed.length, 1);
  assert.throws(() => parseReaderFollowing({ ...value, following: -1 }), /following feed/);
  assert.throws(() => parseReaderFollowing({ ...value, authors: [{}] }), /following feed/);
  assert.throws(() => parseReaderFollowing({ ...value, feed: [{}] }), /following feed/);
});

test('story guard requires a non-empty id and title', () => {
  assert.equal(isReaderStory(story), true);
  assert.equal(isReaderStory({ id: '', title: 'x' }), false);
  assert.equal(isReaderStory({ id: 'x' }), false);
  assert.equal(isReaderStory(null), false);
});
