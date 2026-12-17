import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../js/card.js';
globalThis.UI = {};
await import('../js/lore.js');
const { mergeBooks, importBook, toWorld } = loreSection;
const entry = (id, content, extensions = {}) => ({
  ...(id === undefined ? {} : { id }),
  keys: ['/a,b/i', '月'],
  content,
  extensions,
  enabled: true,
  insertion_order: 0,
  use_regex: false,
});
const book = (...entries) => ({ entries, extensions: {}, name: 'Moon' });
const idOf = (e, i) => String(e.id ?? i);

test('merge reserves current and incoming IDs before resolving text, numeric and implicit collisions', () => {
  const current = {
    ...book(entry(undefined, 'implicit'), entry('2', 'existing'), entry('dawn', 'night')),
    name: 'Sky',
    extensions: { custom: [null, 0, false] },
    unknown: { keep: true },
    description: 'Keep me',
    scan_depth: 0,
  };
  const source = {
    ...book(
      entry('0', 'other'),
      entry(undefined, 'imported implicit'),
      entry(2, 'moon'),
      entry('dawn', 'solar'),
      entry('01', 'rain'),
      entry(4, 'evening')
    ),
    name: 'Sea',
    extensions: { custom: true },
    unknown: { keep: false },
    token_budget: 82,
  };
  const saved = structuredClone({ current, source });
  const { book: combined, added, duplicates, remapped } = mergeBooks(current, source);
  assert.deepEqual({ current, source }, saved);
  assert.deepEqual({ ...combined, entries: combined.entries.slice(0, 3) }, current);
  assert.equal(added, 6);
  assert.equal(duplicates, 0);
  assert.deepEqual(
    combined.entries.slice(3).map((e) => e.id),
    [3, 1, 5, 6, '01', 4]
  );
  assert.deepEqual(
    remapped.map(({ from, to }) => [from, to]),
    [
      ['0', 3],
      [2, 5],
      ['dawn', 6],
    ]
  );
  assert.deepEqual(importBook(JSON.stringify(toWorld(combined))), combined);
  assert.deepEqual(mergeBooks(combined, source).book, combined);
  combined.extensions.custom[0] = 1;
  combined.entries.at(-1).keys.length = 0;
  assert.deepEqual({ current, source }, saved);
});
test('ignore only top-level IDs and object order for duplicate checks, including repeated imports', () => {
  const original = entry('old', 'one', { vendor: { key: 'a', id: 0 }, enabled: false });
  const duplicate = entry(0, 'one', { enabled: false, vendor: { id: 0, key: 'a' } });
  const variant = entry(1, 'one', { enabled: false, vendor: { id: 1, key: 'a' } });
  const reversed = entry(2, 'one', original.extensions);
  reversed.keys.reverse();
  const current = book(original);
  const source = book(duplicate, variant, reversed, { ...variant, id: 3 });
  const plan = mergeBooks(current, source);
  assert.equal(plan.duplicates, 2);
  assert.deepEqual(plan.book.entries, [original, variant, reversed]);
  assert.equal(mergeBooks(plan.book, source).added, 0);
  assert.deepEqual(mergeBooks(current, source, { includeDuplicates: true }).book.entries, [
    original,
    ...source.entries,
  ]);
});
test('World Info unknown fields, filters and extension data survive an entry-only merge', () => {
  const current = book(entry(0, 'one'));
  const native = {
    entries: {
      0: {
        uid: 0,
        key: ['hazel'],
        order: 25,
        content: 'two',
        disable: true,
        delay: 0,
        ignoreBudget: true,
        characterFilter: { names: ['Hazel'], isExclude: false },
        opaque: ['nested', null],
        extensions: { vendor: false },
      },
    },
    customBook: 'Must stay out',
  };
  const source = importBook(JSON.stringify(native), 'Native');
  const merged = mergeBooks(current, source).book;
  assert.deepEqual(merged.extensions, {});
  const wi = toWorld(merged);
  assert.equal(wi.entries[1].disable, true);
  assert.equal(wi.entries[1].ignoreBudget, true);
  assert.deepEqual(wi.entries[1].characterFilter, native.entries[0].characterFilter);
  assert.deepEqual(wi.entries[1].opaque, native.entries[0].opaque);
  assert.equal(wi.entries[1].extensions.vendor, false);
  assert.deepEqual(importBook(JSON.stringify(wi)), merged);
});
test('exhaustive small ID combinations agree with an independent lowest-free-ID model', () => {
  const ids = [undefined, 0, 1, 2, '1', '01', 'dawn'];
  let cases = 0;
  for (const left of ids)
    for (const first of ids)
      for (const second of ids) {
        const source = book(entry(first, 'a'), entry(second, 'b'));
        const current = book(entry(left, 'old'));
        const incoming = source.entries.map(idOf);
        if (new Set(incoming).size < 2) {
          assert.throws(() => mergeBooks(current, source), /unique/);
          continue;
        }
        const taken = [...current.entries.map(idOf), ...incoming];
        const lowest = ['0', '1', '2', '3'].find((x) => !taken.includes(x));
        const expected = incoming.map((x) => (current.entries.map(idOf).includes(x) ? lowest : x));
        const actual = mergeBooks(current, source).book.entries;
        assert.deepEqual(actual.map(idOf), [...current.entries.map(idOf), ...expected]);
        cases++;
      }
  assert(cases > 200);
});
test('invalid input and aggregate overflow leave both books untouched', () => {
  const current = book(entry(0, 'keep'));
  const before = structuredClone(current);
  const full = book(...Array.from({ length: 10000 }, (_, i) => entry(i, String(i))));
  for (const [source, pattern] of [
    [book(entry('__proto__', 'bad')), /safe ID/],
    [book(entry(0, 'a'), entry('0', 'b')), /unique/],
    [book({ id: 1 }), /required/],
    [full, /10,000/],
    [book(entry(0, '⚓'.repeat(2800000))), /8 MiB/],
  ]) {
    const snapshot = structuredClone(source);
    assert.throws(() => mergeBooks(current, source), pattern);
    assert.deepEqual(source, snapshot);
    assert.deepEqual(current, before);
  }
});
