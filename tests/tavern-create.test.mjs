import { avifBase64 as encoded } from './tavern-art.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import '../js/codec.js';
import '../js/card.js';
import '../js/package.js';
import '../js/byaf.js';
import '../js/byaf-host.js';
import '../js/lore.js';
import '../js/tavern-index.js';
import '../js/tavern-draft.js';
import '../js/tavern-stories.js';
import '../js/tavern-create.js';

const { CardCodec: codec, CardIO: io, TavernCreate: create, Byaf } = globalThis;
const read = (p) => new Uint8Array(readFileSync(p));
const sample = read('examples/Lyra Vale.png');
const blank = read('assets/blank.png');
const asFileSource = (files) => ({
  paths: [...files.keys()],
  size: (p) => files.get(p).length,
  read: async (p) => files.get(p),
});
function newDoc(name = 'June') {
  const card = Cards.blank();
  card.data.name = name;
  return { card, portrait: blank, files: new Map() };
}
const unpack = (out) => codec.readPng(out.changes.get(out.path), { inspectFallback: true });
test('a fresh PNG carries active host fields, custom values, favorite, V2 and V3 without inventing a saved conversation', async () => {
  const doc = await io.open(sample, 'Lyra Vale.png');
  Object.assign(doc.card.data.extensions, { fav: true, talkativeness: 0, custom: { f: false, a: [] } });
  const snapshot = structuredClone(doc);
  const out = await create.plan({ paths: [] }, doc);
  assert.deepEqual([...out.changes.keys()], ['characters/Lyra Vale.png']);
  const re = unpack(out);
  for (const v of [re.card, re.legacy]) {
    assert.match(v.chat, /^Lyra Vale - \d{4}-\d{2}-\d{2}@\d{2}h\d{2}m\d{2}s\d{3}ms$/);
    assert(Number.isFinite(Date.parse(v.create_date)));
    assert.equal(v.fav, true);
    assert.equal(v.talkativeness, 0);
    assert.deepEqual(v.data.extensions, doc.card.data.extensions);
    assert.deepEqual(v.data.character_book, doc.card.data.character_book);
  }
  assert.deepEqual(doc, snapshot);
  assert.deepEqual(io.clean(out.changes.get(out.path)), io.clean(sample));
});
test('occupied character, avatar cache, empty chat and international gallery directories allocate one fresh stem', async () => {
  const doc = newDoc('Café');
  const paths = [
    'characters/Cafe\u0301.png',
    'thumbnails/avatar/CAFÉ (2).png',
    'user/images/Café (3)/old.png',
    'characters/Cafe\u0301/note.png',
  ];
  const out = await create.plan({ paths, dirs: ['chats/café (4)'] }, doc);
  assert.equal(out.path, 'characters/Café (5).png');
  assert.equal(unpack(out).card.data.name, 'Café (5)');
  assert.equal(unpack(out).card.data.extensions.display_name, 'Café');
  assert(out.warnings.length > 0);
  const ordinary = await create.plan({ paths: ['characters/café.png'] }, doc);
  assert.equal(ordinary.path, 'characters/Café (2).png');
  assert.equal(unpack(ordinary).card.data.name, 'Café');
});
test('new output paths keep untrusted names and attachment paths inside the profile boundary', async () => {
  for (const name of [
    'CON',
    '..',
    '../../Secret',
    ' /../../ ',
    'bad\\name',
    'NUL',
    '\u202etest',
    'あ'.repeat(500),
  ]) {
    const out = await create.plan({ paths: [] }, newDoc(name));
    assert.match(out.path, /^characters\/[^/.][^/]*\.png$/);
    assert(TavernIndex.allowed(out.path));
    assert(Buffer.byteLength(out.path) < 220);
  }
  const doc = newDoc();
  doc.files.set('../escape.png', blank);
  await assert.rejects(create.plan({ paths: [] }, doc), /Unsafe/);
});
test('BYAF creation materializes both Lyra scenes and opens the first without embedding editor-only records', async () => {
  const doc = await io.open(read('examples/Lyra Vale - SillyTavern.byaf'), 'lyra.byaf');
  const out = await create.plan({ paths: [] }, doc);
  const source = asFileSource(out.changes);
  const active = unpack(out).card;
  assert.equal(active.chat, 'The missing constellation');
  assert(!JSON.stringify(active).includes('quill-byaf/'));
  assert.equal(source.paths.filter((k) => k.startsWith('chats/')).length, 2);
  assert.equal(Byaf.workspace(await TavernDraft.open(source, out.path)).scenarios.length, 2);
});
test('linked World Info activates a matching embedded book only in an unused destination, keeping every source entry', async () => {
  const doc = await io.open(sample, 'lyra.png');
  doc.card.data.extensions.world = doc.card.data.character_book.name;
  const world = 'worlds/' + doc.card.data.extensions.world + '.json';
  const out = await create.plan({ paths: [] }, doc);
  assert.deepEqual([...out.changes.keys()], [world, out.path]);
  const parsed = JSON.parse(new TextDecoder().decode(out.changes.get(world)));
  assert.deepEqual(parsed.originalData, doc.card.data.character_book);
  assert.deepEqual(parsed.entries['0'].key, doc.card.data.character_book.entries[0].keys);
  assert(out.warnings.some((s) => s.includes('profile-wide')));
  const existing = await create.plan({ paths: [world.toUpperCase()] }, doc);
  assert.equal(existing.changes.size, 1);
  assert.match(existing.warnings.join(' '), /existing/);
  for (const world of ['Missing', '../world', 'config']) {
    doc.card.data.extensions.world = world;
    const missing = await create.plan({ paths: [] }, doc);
    assert.equal(missing.changes.size, 1);
    assert(missing.warnings.length);
  }
});
test('typed CHARX sprites, alternate portraits, backdrops and unknown attachments survive creation and reopen without duplicate gallery art', async () => {
  const d = newDoc();
  d.portrait = io.clean(sample);
  for (const [name, type, file] of [
    ['joy', 'emotion', 'joy.png'],
    ['Side', 'icon', 'side.png'],
    ['City', 'background', 'scene.png'],
    ['Sleep mode', 'expression', 'sleep.png'],
  ]) {
    d.files.set(file, blank);
    (d.card.data.assets ??= []).push({ type, name, ext: 'png', uri: 'embedded://' + file });
  }
  d.card.data.assets.unshift({ type: 'icon', name: 'main', ext: 'png', uri: 'ccdefault:' });
  d.files.set('extra.txt', new TextEncoder().encode('opaque'));
  const doc = await io.open(await io.export(d, 'charx'), 'test.charx');
  const out = await create.plan({ paths: [] }, doc);
  assert(out.changes.has('characters/June/joy.png'));
  assert(out.changes.has('characters/June/Side.png'));
  assert(out.changes.has('characters/June/sleep-mode.png'));
  assert(out.changes.has('user/images/June/City.png'));
  const raw = unpack(out);
  assert.deepEqual(raw.files, doc.files);
  const draft = await TavernDraft.open(asFileSource(out.changes), out.path);
  assert.equal(Byaf.workspace(draft).character.images.length, 4);
});
test('new PNG attachments have independent valid CRCs, retain extras, distinguish long and Unicode filenames and reject duplication', async () => {
  const next = newDoc();
  next.files.set('auxiliary/星座.bin', Uint8Array.of(7, 9));
  next.files.set('x'.repeat(100), Uint8Array.of(4));
  const out = await create.plan({ paths: [] }, next);
  const parsed = unpack(out);
  const names = parsed.card.data.extensions.quill_asset_names;
  for (const [alias, original] of Object.entries(names))
    assert.deepEqual(parsed.files.get(alias), next.files.get(original));
  assert.equal(parsed.files.size, 2);
  const b = Buffer.from(out.changes.get(out.path));
  for (let i = 8; i < b.length;) {
    const end = i + 8 + b.readUInt32BE(i);
    assert.equal(crc32(b.subarray(i + 4, end)), b.readUInt32BE(end));
    i = end + 4;
  }
  const files = new Map([['a.bin', Uint8Array.of(1)]]);
  const png = codec.writePng(blank, null, null, { attachments: files });
  assert.throws(() => codec.writePng(png, null, null, { attachments: files }), /Duplicate/);
  assert.throws(
    () => codec.writePng(blank, null, null, { attachments: new Map([['../x', blank]]) }),
    /Unsafe/
  );
});
test('missing, non-PNG and remote artwork use explicit local conversion or a neutral cover', async () => {
  const profile = { paths: [] };
  const doc = newDoc();
  doc.portrait = null;
  doc.card.data.assets = [{ name: 'main', type: 'icon', uri: 'https://example.test/image.png', ext: 'png' }];
  const neutral = await create.plan(profile, doc, { neutral: blank });
  assert.deepEqual(io.clean(neutral.changes.get(neutral.path)), io.clean(blank));
  assert.equal(unpack(neutral).card.data.assets[0].uri, 'https://example.test/image.png');
  doc.portrait = Uint8Array.of(255, 216, 255, 0, 255, 217);
  await assert.rejects(create.plan(profile, doc), /PNG/);
  const converted = await create.plan(profile, doc, {
    raster: async (bytes) => {
      assert.equal(bytes, doc.portrait);
      return blank;
    },
  });
  assert.deepEqual(converted.changes.get('characters/June/Original portrait.jpg'), doc.portrait);
  doc.card.data.assets[0].uri = 'embedded://missing.png';
  await assert.rejects(create.plan(profile, doc, { raster: async () => blank }), /missing/);
});

test('a differently named existing avatar cannot inherit a new gallery or its image assets', async () => {
  const prior = newDoc();
  const old = codec.writePng(blank, Cards.serialize(prior.card, 2), Cards.serialize(prior.card));
  const profile = asFileSource(new Map([['characters/Alternate.png', old]]));
  const doc = newDoc();
  doc.card.data.extensions.display_name = 'Original label';
  doc.card.data.assets = [
    { type: 'emotion', name: 'happy', ext: 'png', uri: 'embedded://happy.png' },
    { type: 'other', name: 'Outlook', ext: 'png', uri: 'embedded://view.png' },
    {
      type: 'expression',
      name: 'Anxious',
      ext: 'png',
      uri: 'data:image/png;base64,' + Buffer.from(blank).toString('base64'),
    },
  ];
  doc.files.set('happy.png', blank);
  doc.files.set('view.png', blank);
  const out = await create.plan(profile, doc);
  assert.equal(out.path, 'characters/June (2).png');
  assert.equal(unpack(out).card.data.name, 'June (2)');
  assert.equal(unpack(out).card.data.extensions.display_name, 'Original label');
  assert.deepEqual(out.changes.get('user/images/June (2)/Outlook.png'), blank);
  assert.deepEqual(out.changes.get('characters/June (2)/happy.png'), blank);
  assert.deepEqual(out.changes.get('characters/June (2)/anxious.png'), blank);
});
test('attached gallery copies remain distinct under different aliases, and malformed PNG attachment types are rejected', async () => {
  const d = newDoc();
  d.card.data.assets = [{ type: 'emotion', name: 'joy', ext: 'png', uri: '__asset:joy.png' }];
  d.files.set('joy.png', blank);
  d.portrait = io.clean(sample);
  const out = await create.plan({ paths: [] }, d);
  out.changes.set('characters/June/Alias.png', blank);
  const re = await TavernDraft.open(asFileSource(out.changes), out.path);
  assert.deepEqual(
    Byaf.workspace(re).character.images.map((i) => i.label),
    ['main', 'joy', 'Alias']
  );
  const malformed = newDoc();
  malformed.files.set('file.bin', new Uint16Array(5));
  await assert.rejects(create.plan({ paths: [] }, malformed), /bytes/);
});

test('RisuAI arrays keep metadata while valid local expressions are extracted in host order and never overwrite same-label art', async () => {
  const doc = newDoc();
  const image = Buffer.from(blank).toString('base64');
  const raw = {
    source: ['risurealm:sample', 'other'],
    opaque: { versions: [0, false] },
    additionalAssets: [
      ['surprise', image, { custom: true }],
      ['joy', image],
      ['unsafe/leaf', image],
    ],
    emotions: [
      ['Joy', image, 'source field'],
      ['joy', 'data:image/png;base64,' + image],
      ['ignored', '%%%'],
      ['unavailable', 'dGVzdA=='],
      [],
    ],
  };
  doc.card.data.extensions.risuai = structuredClone(raw);
  const out = await create.plan({ paths: ['characters/June.png'] }, doc);
  const actual = unpack(out);
  assert.deepEqual(actual.card.data.extensions.risuai, raw);
  assert.deepEqual(actual.legacy.data.extensions.risuai, raw);
  assert.equal(actual.card.data.name, 'June (2)');
  for (const label of ['surprise', 'joy', 'unsafe_leaf', 'Joy-2', 'joy-3'])
    assert.deepEqual(out.changes.get('characters/June (2)/' + label + '.png'), blank);
  assert.equal(out.changes.size, 6);
  assert.match(out.warnings.join(' '), /RisuAI/);
  assert.deepEqual(doc.card.data.extensions.risuai, raw);
});

test('AVIF covers become native PNGs while JSON, CHARX and standalone originals survive intact', async () => {
  const avif = new Uint8Array(Buffer.from(encoded, 'base64'));
  const draft = newDoc();
  draft.portrait = avif;
  const data = newDoc().card;
  const uri = 'data:image/avif;base64,' + encoded;
  data.data.assets = [{ type: 'icon', name: 'main', uri, ext: 'avif' }];
  const json = await io.open(new TextEncoder().encode(JSON.stringify(data)), 'inline.json');
  const archive = await io.open(await io.export(draft, 'charx'), 'portrait.charx');
  for (const doc of [json, archive, draft]) {
    const result = await create.plan({ paths: [] }, doc, {
      raster: async (b) => {
        assert.deepEqual(b, avif);
        return blank;
      },
    });
    const back = unpack(result);
    assert.equal(result.changes.size, 1);
    assert.match(result.warnings.join(' '), /AVIF/);
    if (doc === json) {
      assert.equal(back.card.data.assets[0].uri, uri);
      assert.equal(back.files.size, 0);
    } else assert.deepEqual([...back.files.values()], [avif]);
  }
});
