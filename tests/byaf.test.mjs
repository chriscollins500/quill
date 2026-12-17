import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import '../js/codec.js';
import '../js/card.js';
import '../js/byaf.js';
import '../js/byaf-host.js';
import '../js/upgrade.js';
import '../js/package.js';
import '../js/migrate.js';
const zip = CardCodec,
  io = CardIO;
const img = new Uint8Array(fs.readFileSync('assets/blank.png'));
const photo = io.clean(new Uint8Array(fs.readFileSync('assets/lyra.png')));
const enc = (obj) => new TextEncoder().encode(JSON.stringify(obj));
const at = '2025-01-01T01:01:01Z';
const plain = () => ({ card: Cards.blank(), files: new Map(), portrait: img });
function fixture(greetings = ['A', 'B', 'C', 'D']) {
  const doc = plain();
  doc.card.data.name = 'Maple';
  const ws = Byaf.workspace(doc);
  const {
    character,
    manifest,
    scenarios: [scene],
    files,
  } = ws;
  character.loreItems = [{ key: 'first,second', value: 'ice' }];
  manifest.scenarios = greetings.map((t, i) => {
    const path = 'scenarios/scene' + i + '.json';
    const data = {
      ...scene,
      title: 'T' + i,
      narrative: 'At ' + i + ' {character}',
      firstMessages: [{ text: t, characterID: character.id }],
      messages: [
        {
          type: 'ai',
          outputs: ['red', 'blue'].map((text) => ({
            text: text + i,
            createdAt: at,
            updatedAt: at,
            activeTimestamp: at,
          })),
        },
      ],
      unknown: { on: false, n: 0, value: null },
    };
    files.set(path, enc(data));
    return path;
  });
  files.set('manifest.json', enc(manifest));
  files.set(manifest.characters[0], enc(character));
  files.set('notes/private.bin', Uint8Array.of(1, 2, 3));
  return files;
}
const open = (files) => io.open(zip.writeZip(files, true), 'maple.byaf');
const cycle = async (doc, mode = 'byaf') =>
  io.open(await io.export(doc, mode), mode === 'charx' ? 'out.charx' : 'out.byaf');
test('private histories can be omitted from all native records including compatibility backups', async () => {
  const doc = await open(fixture());
  for (const format of ['byaf', 'stbyaf', 'charx']) {
    const bytes = await io.export(doc, format, { history: 'omit' });
    for (const [, v] of await zip.readZip(bytes)) assert.equal(Buffer.from(v).includes('blue0'), false);
    const copy = await io.open(bytes, format === 'charx' ? 'x.charx' : 'x.byaf');
    assert(Byaf.workspace(copy).scenarios.every((s) => !s.messages.length && s.firstMessages.length));
    assert.equal(Byaf.workspace(doc).scenarios[0].messages[0].outputs[1].text, 'blue0');
  }
});
function sameFiles(expected, actual) {
  assert.equal(actual.size, expected.size);
  for (const [path, b] of expected) assert.deepEqual(actual.get(path), b, path);
}
test('no-op BYAF, ST compatibility, batch upgrade and CHARX recover every source file', async () => {
  const f = fixture(),
    bytes = zip.writeZip(f, true),
    doc = await open(f);
  const batch = await Migration.prepare(new File([bytes], 'maple.byaf'), 0);
  assert.equal(batch.report.label, 'Backyard BYAF v1');
  assert.equal(batch.format, 'charx');
  for (const next of [doc, await cycle(doc, 'stbyaf'), await io.open(batch.result, batch.output)]) {
    sameFiles(f, await zip.readZip(await io.export(next, 'byaf')));
    for (const format of ['json', 'png', 'v2'])
      await assert.rejects(io.export(next, format), /BYAF or CHARX/);
  }
});
test('editing first message leaves identical secondary opening intact, even across another save', async () => {
  let doc = await open(fixture(['same', 'same']));
  doc.card.data.first_mes = 'new';
  for (const format of ['byaf', 'byaf', 'charx', 'stbyaf', 'byaf']) {
    doc = await cycle(doc, format);
    const s = Byaf.workspace(doc).scenarios;
    assert.equal(s[1].firstMessages[0]?.text, 'same');
    assert.equal(s[0].firstMessages[0].text, 'new');
  }
});
test('deleting an alternate leaves surviving greetings attached to their own histories', async () => {
  let doc = await open(fixture());
  doc.card.data.alternate_greetings.shift();
  doc = await cycle(doc);
  const ss = Byaf.workspace(doc).scenarios;
  assert.deepEqual(
    ss.map((s) => s.firstMessages[0]?.text),
    ['A', undefined, 'C', 'D']
  );
  assert.deepEqual(
    ss.map((s) => s.messages[0].outputs[1].text),
    ['blue0', 'blue1', 'blue2', 'blue3']
  );
});
test('a repeated alternate does not coalesce independent scenarios or reuse archive paths', async () => {
  const doc = await open(fixture(['A', 'B', 'C']));
  doc.card.data.alternate_greetings = ['B', 'B', 'C'];
  const copy = await cycle(doc);
  const scenes = Byaf.workspace(copy).scenarios;
  assert.deepEqual(
    scenes.map((s) => s.firstMessages[0].text),
    ['A', 'B', 'B', 'C']
  );
  assert.deepEqual(
    scenes.map((s) => s.messages.length),
    [1, 1, 0, 1]
  );
  assert.deepEqual((await cycle(copy)).card.data.alternate_greetings, ['B', 'B', 'C']);
});
test('CHARX replacement preserves the former cover as an alternate without modifying the source', async () => {
  const doc = await open(fixture());
  const path = CardIO.pathOf(doc.card.data.assets[0]);
  const next = await cycle({ ...doc, portrait: photo, replacePortrait: true }, 'charx');
  assert.equal(next.files.get(path)?.length, img.length);
  assert.deepEqual(next.files.get(path), img);
  assert.deepEqual(doc.files.get(path), img);
  const ws = Byaf.workspace(await cycle(next));
  assert.equal(ws.character.images.length, 2);
  assert.deepEqual(ws.files.get(Byaf.imagePath(ws, ws.character.images[0])), photo);
});
test('disabled V3 lore never becomes unconditional after projecting into a BYAF chat', async () => {
  const doc = await open(fixture());
  doc.card.data.character_book.entries[0].enabled = false;
  for (const mode of ['byaf', 'stbyaf']) {
    const bytes = await io.export(doc, mode),
      files = await zip.readZip(bytes);
    const m = JSON.parse(new TextDecoder().decode(files.get('manifest.json')));
    assert.deepEqual(JSON.parse(new TextDecoder().decode(files.get(m.characters[0]))).loreItems, []);
    const restored = await io.open(bytes, 'test.byaf');
    assert.equal(restored.card.data.character_book.entries[0].enabled, false);
  }
});
test('reserved paths, aliases, missing references and malformed native data fail before publication', async () => {
  const doc = plain();
  doc.card.data.name = 'Maple';
  doc.files.set('quill-byaf/unrelated.txt', enc('private'));
  await assert.rejects(io.export(doc, 'byaf'), /reserved/i);
  for (const patch of [
    { characters: ['../secret'] },
    { characters: ['x', 'y'] },
    { scenarios: ['missing.json'] },
    { scenarios: ['x', 'x'] },
    { schemaVersion: 2 },
  ]) {
    const f = fixture(),
      m = JSON.parse(new TextDecoder().decode(f.get('manifest.json')));
    f.set('manifest.json', enc({ ...m, ...patch }));
    await assert.rejects(open(f));
  }
  const f = fixture();
  f.delete([...f.keys()].find((p) => p.includes('/images/')));
  await assert.rejects(open(f), /Missing image/);
});
test('detached V3 companion keeps custom fields and attachments and detects conflicting native edits', async () => {
  const doc = plain();
  Object.assign(doc.card.data, {
    name: 'Sera',
    description: 'Description',
    personality: 'Voice',
    first_mes: '{{char}} greets {{user}}',
    alternate_greetings: ['rain', 'sun'],
    group_only_greetings: ['all'],
    assets: [{ name: 'hello', type: 'other', uri: 'embeded://files/msg.txt', ext: 'txt' }],
  });
  doc.files.set('files/msg.txt', enc('hi'));
  doc.card.data.extensions.local = { x: [null, false, 0] };
  const restored = await cycle(doc),
    ws = Byaf.workspace(restored);
  assert.equal(ws.character.persona, 'Description\n\nVoice');
  assert.equal(ws.character.name, 'Sera');
  assert.equal(ws.scenarios.length, 3);
  assert.equal(ws.scenarios[0].firstMessages[0].text, '{character} greets {user}');
  assert.deepEqual(restored.files.get('files/msg.txt'), enc('hi'));
  Cards.verifyExport(doc.card, Cards.serialize(restored.card), 3);
  const f = await zip.readZip(await io.export(doc, 'byaf'));
  const manifest = JSON.parse(new TextDecoder().decode(f.get('manifest.json')));
  f.set(manifest.scenarios[1], enc({ changed: true }));
  await assert.rejects(open(f), /changed outside/);
});
