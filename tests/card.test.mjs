import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import { readFileSync } from 'node:fs';
import '../js/codec.js';
import '../js/card.js';
import '../js/package.js';
import '../js/sample.js';
globalThis.UI = {};
await import('../js/lore.js');
const portrait = readFileSync(new URL('../assets/blank.png', import.meta.url));

test('V1, legacy aliases, zero and explicit nested values survive conversion', () => {
  const legacy = {
    name: 'Bird',
    depth_prompt_prompt: 'hello',
    depth_prompt_depth: 0,
    depth_prompt_role: 'user',
    chat: 'private',
    fav: true,
    talkativeness: '0',
    creatorcomment: 'Notes',
    tags: 'bird, fiction',
  };
  const card = Cards.normalize(legacy);
  const result = Cards.serialize(card);
  assert.deepEqual(result.data.extensions.depth_prompt, { prompt: 'hello', depth: 0, role: 'user' });
  assert.equal(result.talkativeness, 0);
  assert.equal(result.fav, false);
  assert.equal(card.data.extensions.fav, true);
  assert.equal(result.data.creator_notes, 'Notes');
  assert.deepEqual(result.data.tags, ['bird', 'fiction']);
  for (const k of ['chat', 'depth_prompt_prompt', 'depth_prompt_depth', 'depth_prompt_role']) {
    assert(!(k in result));
    assert(!(k in result.data));
  }
  assert.equal(
    Cards.normalize({ ...legacy, extensions: { depth_prompt: { depth: 8 } } }).data.extensions.depth_prompt
      .depth,
    8
  );
});
test('V3 exclusive fields, identifying fields and unknowns round-trip with no stale mirrors', () => {
  const original = exampleCard();
  original.data.nickname = 'Rain';
  original.data.creator_notes_multilingual = { ja: '雨', fr: 'Nuage' };
  original.data.source = ['123'];
  original.data.modification_date = 0;
  original.data.extensions.custom = { none: false, other: [0, 'a', null] };
  original.data.unknown = { keys: ['x'] };
  original.outside = 'v';
  original.data.character_book.entries[0].extensions.future = null;
  const wire = Cards.serialize(original);
  wire.name = 'stale';
  wire.tags = ['wrong'];
  wire.chat = 'private';
  wire.json_data = 'private';
  assert.deepEqual(Cards.normalize(wire), original);
  const copy = Cards.serialize(wire, 2);
  assert.equal(copy.name, 'Lyra Vale');
  assert.equal(copy.data.source, undefined);
  assert.deepEqual(Cards.validate(copy).errors, []);
  assert.deepEqual(copy.data.extensions.custom, original.data.extensions.custom);
});
test('required fields, array types, role, limits and dangerous keys', () => {
  for (const field of Cards.schema.properties.data.required) {
    const input = exampleCard();
    delete input.data[field];
    assert(
      Cards.validate(input).errors.some((msg) => msg.includes('data.' + field)),
      field
    );
  }
  for (const [field, value] of [
    ['tags', [3]],
    ['extensions', { talkativeness: 1.1 }],
    ['extensions', { depth_prompt: { role: 'root' } }],
    ['assets', {}],
    ['creation_date', -1],
    ['creator_notes_multilingual', { 'en-us': 'Howdy' }],
  ]) {
    const card = exampleCard();
    card.data[field] = value;
    assert(Cards.validate(card).errors.length, field);
  }
  for (const text of [
    '{"__proto__":{}}',
    '{"data":{"constructor":1}}',
    '{"a":1e400}',
    '['.repeat(65) + '0' + ']'.repeat(65),
  ])
    assert.throws(() => Cards.parse(text));
  const doc = exampleCard();
  doc.data.extensions.regex_scripts = [{}];
  assert(Cards.validate(doc).errors.length);
  const fixed = Cards.normalize(doc).data.extensions.regex_scripts[0];
  assert.equal(fixed.disabled, true);
  assert.deepEqual(fixed.placement, []);
  assert.deepEqual(fixed.trimStrings, []);
  assert.equal(fixed.replaceString, '');
});
test('V2 projection reserves implicit and numeric lore IDs when converting V3 strings', () => {
  const card = exampleCard(),
    list = card.data.character_book.entries;
  list.push({ ...list[0], id: 'main' }, { ...list[0], id: 2 }, { ...list[0], id: 'extra' }, { ...list[0] });
  delete list[4].id;
  const v2 = Cards.serialize(card, 2),
    entries = v2.data.character_book.entries;
  assert.deepEqual(
    entries.map((e, i) => e.id ?? i),
    [0, 1, 2, 3, 4]
  );
  assert.equal(Cards.serialize(card, 3).data.character_book.entries[1].id, 'main');
  list.push({ ...list[0], id: '4' });
  assert.throws(() => Cards.normalize(card), /unique/);
});
test('native World Info and V3 book conversion preserve extensions, commas and live edits', () => {
  const book = exampleCard().data.character_book;
  book.entries[0].keys = ['/a,b/i'];
  book.entries[0].extensions.unknown = { a: 'one' };
  const wi = loreSection.toWorld(book);
  assert.deepEqual(loreSection.importBook(JSON.stringify(wi)), book);
  wi.entries[0].content = 'Edited natively';
  wi.entries[0].position = 4;
  wi.entries[0].depth = 0;
  const next = loreSection.importBook(JSON.stringify(wi));
  assert.equal(next.entries[0].content, 'Edited natively');
  assert.equal(next.entries[0].extensions.depth, 0);
  assert.equal(next.entries[0].extensions.position, 4);
  assert.deepEqual(next.entries[0].keys, ['/a,b/i']);
  assert.deepEqual(next.entries[0].extensions.unknown, { a: 'one' });
  assert.deepEqual(loreSection.importBook(JSON.stringify({ spec: 'lorebook_v3', data: next })), next);
});
function attachment(path) {
  const bytes = Buffer.from(
    'tEXtchara-ext-asset_:' + path + '\0' + Buffer.from('test ' + path).toString('base64')
  );
  const out = Buffer.alloc(bytes.length + 8);
  out.writeUInt32BE(bytes.length - 4);
  out.set(bytes, 4);
  out.writeUInt32BE(crc32(bytes), out.length - 4);
  return out;
}
test('removing legacy PNG assets cannot leak them through the portrait in PNG, CHARX or clean artwork', async () => {
  const card = exampleCard();
  card.data.assets = ['secret', 'keep'].map((name) => ({
    type: 'other',
    name,
    uri: '__asset:' + name + '.txt',
    ext: 'txt',
  }));
  const png = Buffer.concat([
    portrait.subarray(0, -12),
    attachment('secret.txt'),
    attachment('keep.txt'),
    portrait.subarray(-12),
  ]);
  const draft = await CardIO.open(CardCodec.writePng(png, null, card), 'test.png');
  draft.card.data.assets.shift();
  draft.files.delete('secret.txt');
  const saved = CardCodec.readPng(await CardIO.export(draft, 'png'));
  assert.deepEqual([...saved.files.keys()], ['keep.txt']);
  const pkg = await CardIO.open(await CardIO.export(draft, 'charx'), 'test.charx');
  assert(!pkg.files.has('secret.txt'));
  assert(pkg.files.has('keep.txt'));
  assert.equal(CardCodec.readPng(pkg.portrait).files.size, 0);
  assert.equal(CardCodec.readPng(CardIO.clean(draft.portrait)).files.size, 0);
});
test('missing embedded file fails closed without mutating metadata or original files', async () => {
  const card = exampleCard(),
    files = new Map();
  card.data.assets = [{ name: 'mood', type: 'emotion', uri: 'embeded://assets/mood.png', ext: 'png' }];
  const before = structuredClone(card);
  await assert.rejects(CardIO.export({ card, portrait, files }, 'charx'), /Missing/);
  await assert.rejects(CardIO.export({ card, portrait, files }, 'png'), /CHARX/);
  assert.deepEqual(card, before);
  assert.equal(files.size, 0);
});
