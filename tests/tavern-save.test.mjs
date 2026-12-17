import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../lib/tavern-files.mjs';
import '../js/byaf.js';
import '../js/byaf-host.js';
import '../js/tavern-draft.js';
import '../js/tavern-scenes.js';
import '../js/tavern-card.js';
import '../js/tavern-save.js';

const photo = new Uint8Array(readFileSync('assets/blank.png'));
const path = 'characters/June.png',
  chat = 'chats/June/Day.jsonl',
  other = 'chats/June/Branch.jsonl';
const image = 'user/images/June/Quill background.png';
const encode = (x) => new TextEncoder().encode(x);
const jsonl = (h) =>
  encode(
    [
      JSON.stringify({ chat_metadata: { scenario: h } }),
      JSON.stringify({ mes: 'Start', send_date: 1700000000000 }),
    ].join('\r\n')
  );
function setup() {
  const card = Cards.blank();
  card.data.name = 'June';
  const raw = Cards.serialize(card);
  raw.chat = 'Day';
  const data = new Map([
    [path, CardCodec.writePng(photo, Cards.serialize(card, 2), raw)],
    [chat, jsonl('View')],
    [other, jsonl('Bridge')],
    ['secrets.json', encode('keep me private')],
  ]);
  const source = {
    paths: [...data.keys()],
    size: (p) => data.get(p).length,
    read: async (p) => data.get(p),
  };
  const persisted = new Map(data),
    log = [];
  const io = {
    password: crypto.randomUUID(),
    read: async (p) => persisted.get(p) ?? null,
    async backup(blob) {
      log.push('backup');
      return blob;
    },
    async write(p, b, prev) {
      assert.deepEqual(persisted.get(p) ?? null, prev);
      log.push(p);
      persisted.set(p, b);
    },
    async remove(p, b) {
      assert.deepEqual(persisted.get(p), b);
      log.push('remove ' + p);
      persisted.delete(p);
    },
  };
  return { source, persisted, log, io, data };
}
async function edited(f) {
  const doc = await TavernSave.open(f.source, path);
  const ws = Byaf.workspace(doc);
  ws.scenarios[0].narrative = 'New view';
  const p = 'backgrounds/new.png';
  ws.files.set(p, photo);
  ws.scenarios[0].backgroundImage = p;
  Object.assign(doc, await Byaf.apply(doc, ws));
  doc.card.data.description = 'Edited';
  return doc;
}
test('requires an unchanged source and a fresh review, with artwork before chats and PNG last', async () => {
  const f = setup(),
    doc = await edited(f);
  const plan = await TavernSave.plan(f.source, structuredClone(doc));
  assert.deepEqual(plan.paths, [image, chat, path]);
  assert(!plan.selection.paths.includes('secrets.json'));
  await TavernSave.commit(plan, f.io);
  assert.deepEqual(f.log, ['backup', image, chat, path]);
  assert.deepEqual(f.persisted.get(other), f.data.get(other));
  await assert.rejects(TavernSave.commit(plan, f.io), /Review/);
  const noChange = await TavernSave.open(f.source, path);
  assert.deepEqual((await TavernSave.plan(f.source, noChange)).paths, []);
  f.data.set(other, jsonl('Changed'));
  await assert.rejects(TavernSave.plan(f.source, doc), /original changed/);
});
test('failed backup, saved corruption and concurrent edits prevent the first profile write', async () => {
  for (const kind of ['denied', 'invalid', 'early', 'late']) {
    const f = setup(),
      plan = await TavernSave.plan(f.source, await edited(f));
    const foreign = jsonl('External');
    if (kind === 'early') f.persisted.set(chat, foreign);
    const backup = async (blob) => {
      if (kind === 'denied') throw Error('denied');
      if (kind === 'invalid') return new Blob([blob.slice(1)]);
      if (kind === 'late') f.persisted.set(other, foreign);
      return blob;
    };
    await assert.rejects(TavernSave.commit(plan, { ...f.io, backup }), /denied|backup|original changed/i);
    assert.deepEqual(f.log, []);
    if (kind === 'early') assert.deepEqual(f.persisted.get(chat), foreign);
    if (kind === 'late') assert.deepEqual(f.persisted.get(other), foreign);
  }
});
test('each failed write, before and after publishing its bytes, restores exactly the original files', async () => {
  for (const stage of [image, chat, path])
    for (const after of [false, true]) {
      const f = setup(),
        plan = await TavernSave.plan(f.source, await edited(f));
      let failed = false;
      const write = async (p, b, prev) => {
        if (p !== stage || failed) return f.io.write(p, b, prev);
        failed = true;
        if (after) await f.io.write(p, b, prev);
        throw Error('disk full');
      };
      await assert.rejects(TavernSave.commit(plan, { ...f.io, write }), /rolled back.*disk full/);
      assert(failed);
      assert.deepEqual(f.persisted, f.data);
    }
});
test('a simultaneous third-party edit is never overwritten by rollback', async () => {
  const f = setup(),
    plan = await TavernSave.plan(f.source, await edited(f));
  const foreign = jsonl('Concurrent');
  const write = async (p, b, prev) => {
    if (p === path) {
      f.persisted.set(chat, foreign);
      throw Error('interrupted');
    }
    return f.io.write(p, b, prev);
  };
  await assert.rejects(TavernSave.commit(plan, { ...f.io, write }), /Recovery needed.*Day.jsonl/);
  assert.deepEqual(f.persisted.get(chat), foreign);
  assert.deepEqual(f.persisted.get(path), f.data.get(path));
  assert(!f.persisted.has(image));
});
test('a stale second plan cannot replace the first completed save', async () => {
  const f = setup();
  const doc = await edited(f);
  const first = await TavernSave.plan(f.source, doc);
  doc.card.data.description = 'Second draft';
  const next = await TavernSave.plan(f.source, doc);
  await TavernSave.commit(first, f.io);
  const bytes = f.persisted.get(path);
  await assert.rejects(TavernSave.commit(next, f.io), /original changed/);
  assert.deepEqual(f.persisted.get(path), bytes);
  assert.equal((await CardIO.open(bytes, path)).card.data.description, 'Edited');
});
