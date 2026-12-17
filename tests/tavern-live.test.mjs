// Exercises the real browser source, save transaction, streamed QST writer and
// read-back verifier against a revisioned in-memory host. No live profile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import '../lib/tavern-files.mjs';
import '../js/byaf.js';
import '../js/byaf-host.js';
import '../js/tavern-draft.js';
import '../js/tavern-scenes.js';
import '../js/tavern-stories.js';
import '../js/tavern-card.js';
import '../js/tavern-create.js';
import '../js/tavern-save.js';

const readFile = (p) => new Uint8Array(readFileSync(p));
const art = readFile('assets/blank.png');
const path = 'characters/June.png',
  chat = 'chats/June/Day.jsonl',
  branch = 'chats/June/Branch.jsonl',
  cache = 'thumbnails/avatar/June.png',
  group = 'group chats/Bridge.jsonl',
  settings = 'settings.json';
const encode = (s) => new TextEncoder().encode(s);
const json = (v) => encode(JSON.stringify(v));
const lines = (...rows) => encode(rows.map((o) => JSON.stringify(o)).join('\n'));
const rows = (b) =>
  new TextDecoder()
    .decode(b)
    .split('\n')
    .map((t) => JSON.parse(t));
function card(name) {
  const c = Cards.blank();
  c.data.name = name;
  c.data.description = 'Original';
  const raw = Cards.serialize(c);
  raw.chat = 'Day';
  return CardCodec.writePng(art, Cards.serialize(c, 2), raw);
}
function host() {
  const linked = new Map([
    [path, card('June')],
    ['characters/Alba.png', card('Alba')],
    [
      chat,
      lines(
        {
          chat_metadata: {
            integrity: 'initial',
            scenario: 'Quiet',
            custom_background: 'url("backgrounds/Sky.png")',
            chat_backgrounds: ['backgrounds/Sky.png'],
          },
        },
        { is_user: false, name: 'June', mes: 'Hi.', send_date: 1700000000000 },
        { is_user: true, name: 'Sam', mes: 'Hello.', send_date: 1700000000001 },
        {
          is_user: false,
          name: 'June',
          mes: 'Left.',
          swipes: ['Left.', 'Right.'],
          swipe_id: 0,
          send_date: 1700000000002,
        }
      ),
    ],
    [
      branch,
      lines(
        { chat_metadata: { scenario: 'Branch', main_chat: 'Day' } },
        { mes: 'Other', send_date: 1700000000003 }
      ),
    ],
    ['characters/June/Alt.png', art],
    ['backgrounds/Sky.png', art],
    [
      'groups/Seven.json',
      json({ id: 'Seven', members: ['June.png', 'Alba.png'], chat_id: 'Bridge', chats: ['Bridge'] }),
    ],
    [
      group,
      lines(
        { chat_metadata: { scenario: 'Bridge' } },
        { mes: 'A', extra: { attachments: [{ url: 'user/files/Map.txt' }] } }
      ),
    ],
    ['user/files/Map.txt', encode('north')],
  ]);
  const data = new Map([
    ...linked,
    [cache, art],
    [settings, json({ theme: 'day' })],
    ['secrets.json', encode('private')],
    ['characters/Unrelated.png', card('Unrelated')],
  ]);
  const initial = structuredClone(data);
  const dates = new Map();
  let revision = 100;
  function change(p, b) {
    dates.set(p, ++revision);
    if (b === null) data.delete(p);
    else data.set(p, new Uint8Array(b));
  }
  function directory(base = '') {
    function file(name) {
      const p = base + name;
      return {
        kind: 'file',
        name,
        async getFile() {
          assert(data.has(p));
          return new File([data.get(p)], name, { lastModified: dates.get(p) ?? 1 });
        },
      };
    }
    return {
      kind: 'directory',
      name: base.split('/').at(-2) ?? 'default-user',
      async *values() {
        const paths = new Set(
          [...data.keys()].filter((p) => p.startsWith(base)).map((p) => p.slice(base.length).split('/')[0])
        );
        for (const name of paths) yield data.has(base + name) ? file(name) : directory(base + name + '/');
      },
      async getDirectoryHandle(name) {
        const prefix = base + name + '/';
        assert([...data.keys()].some((p) => p.startsWith(prefix)));
        return directory(prefix);
      },
      async getFileHandle(name) {
        return file(name);
      },
    };
  }
  return { initial, data, linked, change, source: () => TavernVault.directory(directory()) };
}

// Restore the actual persisted encrypted bytes into a separate map before
// returning them to the save engine, then compare against the known fixture.
async function unpack(blob, password) {
  const saved = new Map();
  const receipt = await TavernVault.restoreTo(
    blob,
    {
      async start() {},
      async mkdir() {},
      async finish() {},
      async open(p) {
        assert(!saved.has(p));
        const chunks = [];
        return {
          async write(b) {
            chunks.push(b);
          },
          async close() {
            const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
            saved.set(p, bytes);
            return { size: bytes.length, read: async (start, n) => bytes.slice(start, start + n) };
          },
        };
      },
    },
    { password }
  );
  assert.equal(receipt.mode, 'characters');
  return saved;
}

function transaction(h, review, hooks = {}) {
  const password = randomUUID(),
    events = [],
    created = new Set();
  let archive,
    restored,
    verified = false;
  const io = {
    password,
    progress({ phase }) {
      if (phase === 'Backup verified. Saving changes') {
        verified = true;
        events.push('verified');
      }
    },
    read: async (p) => h.data.get(p)?.slice() ?? null,
    async verifyVacant(roots) {
      for (const p of h.data.keys())
        if (roots.some((r) => p === r || p.startsWith(r + '/'))) throw Error('Destination no longer vacant');
    },
    async sink() {
      const parts = [];
      return {
        async write(bytes) {
          parts.push(new Uint8Array(bytes));
        },
        async close() {
          archive = new Blob(parts);
          events.push('backup');
        },
        async abort() {
          archive = null;
        },
      };
    },
    async backup(payload) {
      assert.equal(payload?.mode, 'characters');
      assert(archive?.size);
      restored = await unpack(archive, password);
      if (review.creating) assert.deepEqual([...restored.keys()].sort(), review.paths.slice().sort());
      else assert.deepEqual(restored, h.linked);
      events.push('recovered');
      await hooks.saved?.(archive);
      return hooks.replace?.(archive) ?? archive;
    },
    async write(p, b, prev) {
      assert(verified && restored && review.paths.includes(p));
      assert.deepEqual(h.data.get(p) ?? null, prev);
      if (review.creating) assert.deepEqual(restored.get(p), b);
      if (!prev) created.add(p);
      events.push(p);
      h.change(p, b);
      await hooks.written?.(p);
    },
    async remove(p, b) {
      assert(created.delete(p));
      assert.deepEqual(h.data.get(p), b);
      events.push('remove ' + p);
      h.change(p, null);
    },
    async invalidate(p, prev) {
      assert.equal(p, cache);
      assert.equal(p, review.cache);
      assert.equal(events.at(-1), path);
      if (!Byaf.equal(h.data.get(p), prev)) throw Error('Thumbnail changed');
      h.change(p, null);
      events.push('invalidate');
    },
  };
  return { io, events, saved: () => restored };
}
async function edit(h, portrait = false) {
  const source = await h.source();
  const doc = await TavernSave.open(source, path);
  const ws = Byaf.workspace(doc);
  ws.scenarios[0].narrative = 'Edited';
  ws.scenarios[0].backgroundImage = 'backgrounds/new.png';
  ws.files.set(ws.scenarios[0].backgroundImage, art);
  Object.assign(doc, await Byaf.apply(doc, ws));
  doc.card.data.description = 'A new description';
  if (portrait) {
    doc.portrait = CardIO.clean(readFile('assets/lyra.png'));
    Object.assign(CardIO.mainOf(doc.card.data.assets), { uri: 'ccdefault:', ext: 'png' });
  }
  return TavernSave.plan(source, doc, { live: true });
}

test('live edits verify the full linked set before publication, leave inactive chats alone and tolerate unrelated settings writes', async () => {
  const h = host(),
    review = await edit(h);
  const prefs = json({ theme: 'night' });
  const t = transaction(h, review, { saved: () => h.change(settings, prefs) });
  assert.equal(review.live, true);
  assert.deepEqual(review.selection.paths, [...h.linked.keys()].sort());
  assert.equal(review.cache, undefined);
  const receipt = await TavernSave.commit(review, t.io);
  assert.deepEqual(t.events, ['backup', 'recovered', 'verified', ...review.paths]);
  assert.equal(review.paths.at(-1), path);
  assert.equal(receipt.paths.length, h.linked.size);
  assert.deepEqual(h.data.get(settings), prefs);
  for (const [p, b] of h.initial) if (![path, chat, settings].includes(p)) assert.deepEqual(h.data.get(p), b);
  const [header, ...history] = rows(h.data.get(chat));
  assert.equal(header.chat_metadata.scenario, 'Edited');
  assert.notEqual(header.chat_metadata.integrity, 'initial');
  assert.match(header.chat_metadata.integrity, /^[0-9a-f-]{36}$/);
  assert.deepEqual(history, rows(h.initial.get(chat)).slice(1));
  assert.deepEqual(h.data.get(header.chat_metadata.chat_backgrounds.at(-1)), art);
  assert.equal(CardCodec.readPng(h.data.get(path)).card.data.description, 'A new description');
  assert.deepEqual(t.saved(), h.linked);
});

test('a linked group edit or tampered persisted archive prevents every write', async () => {
  for (const problem of ['group', 'cipher']) {
    const h = host(),
      review = await edit(h);
    const changed = lines({ chat_metadata: {} }, { mes: 'Elsewhere' });
    const t = transaction(
      h,
      review,
      problem === 'group'
        ? { saved: () => h.change(group, changed) }
        : { replace: (b) => b.slice(0, b.size - 1) }
    );
    await assert.rejects(
      TavernSave.commit(review, t.io),
      problem === 'group' ? /linked file changed/i : /backup|length/i
    );
    assert.deepEqual(t.events, ['backup', 'recovered']);
    if (problem === 'group') h.initial.set(group, changed);
    assert.deepEqual(h.data, h.initial);
  }
});
test('a post-publication failure rolls back the live PNG, chat integrity, history and added art', async () => {
  const h = host(),
    review = await edit(h);
  let stopped = false;
  const t = transaction(h, review, {
    written(p) {
      if (p === path && !stopped) {
        stopped = true;
        throw Error('simulated disk interruption');
      }
    },
  });
  await assert.rejects(TavernSave.commit(review, t.io), /rolled back.*disk interruption/i);
  assert(stopped);
  assert.deepEqual(t.events.slice(3), [...review.paths, path, chat, 'remove ' + review.paths[0]]);
  assert.deepEqual(h.data, h.initial);
  assert.deepEqual(t.saved(), h.linked);
});

test('thumbnail invalidation runs only for the changed cover and preserves a concurrent replacement', async () => {
  for (const changed of [false, true]) {
    const h = host(),
      review = await edit(h, true);
    assert.equal(review.cache, cache);
    const fresh = CardIO.clean(readFile('assets/lyra.png'));
    const t = transaction(h, review, {
      saved: () => {
        if (changed) h.change(cache, fresh);
      },
    });
    const result = await TavernSave.commit(review, t.io);
    assert.equal(!!result.staleThumbnail, changed);
    assert.equal(t.events.includes('invalidate'), !changed);
    assert.equal(h.data.has(cache), changed);
    if (changed) assert.deepEqual(h.data.get(cache), fresh);
    assert.deepEqual(CardIO.clean(h.data.get(path)), fresh);
    assert.deepEqual(h.data.get('characters/June/Original portrait.png'), CardIO.clean(h.initial.get(path)));
  }
});

const options = {
  neutral: art,
  userName: 'Sam',
  // The browser checks the real conversion. Here the source JPEG must
  // survive even though the injected rasterizer yields a distinct PNG.
  raster: async () => art,
};
const sourceArchive = 'tests/external/byaf/st-import-pr-4701.zip';
async function newCharacter() {
  const doc = await CardIO.open(card('June'), 'June.png');
  const ws = Byaf.workspace(doc);
  ws.scenarios[0].narrative = 'Before sunset';
  ws.scenarios[0].firstMessages = [{ characterID: ws.character.id, text: 'Here I am.' }];
  ws.scenarios[0].backgroundImage = 'backgrounds/sky.png';
  ws.files.set(ws.scenarios[0].backgroundImage, art);
  const alt = { label: 'Night', path: 'images/night.png' };
  ws.character.images.push(alt);
  ws.files.set(Byaf.imagePath(ws, alt), art);
  return Byaf.apply(doc, ws);
}
test(
  'real BYAF creation verifies the entire staged character and retains original media before publishing the PNG',
  { skip: !existsSync(sourceArchive) },
  async () => {
    const entries = await CardCodec.readZip(readFile(sourceArchive));
    const [filename, archive] = [...entries].find(([p]) => p.startsWith('Noor-'));
    const doc = await CardIO.open(archive, filename);
    const h = host();
    const review = await TavernSave.create(await h.source(), doc, options);
    assert.equal(review.creating, true);
    assert.equal(review.path, 'characters/Noor.png');
    assert.equal(review.paths.at(-1), review.path);
    assert.equal(review.paths.length, 11);
    assert.equal(review.paths.filter((p) => p.startsWith('chats/')).length, 4);
    assert.equal(review.paths.filter((p) => p.startsWith('characters/Noor/')).length, 3);
    assert.equal(review.paths.filter((p) => p.startsWith('user/images/Noor/')).length, 3);
    const t = transaction(h, review);
    await TavernSave.commit(review, t.io);
    assert.deepEqual(t.events, ['backup', 'recovered', 'verified', ...review.paths]);
    for (const [p, b] of h.initial) assert.deepEqual(h.data.get(p), b);
    for (const [p, b] of t.saved()) assert.deepEqual(h.data.get(p), b);
    assert.deepEqual(h.data.get('characters/Noor/Original portrait.jpg'), doc.portrait);
    const reopened = await TavernSave.open(await h.source(), review.path);
    const scenes = Byaf.workspace(reopened).scenarios;
    assert.equal(scenes[0].title, 'Chat 4');
    assert.equal(scenes.length, 4);
    assert.equal(
      scenes.reduce((n, s) => n + s.messages.length, 0),
      12
    );
    assert.equal(scenes.filter((s) => s.backgroundImage).length, 3);
  }
);

test('existing PNG, orphaned chat folder and cached thumbnail all reserve names, duplicate pending creations cannot overwrite', async () => {
  const h = host();
  h.change('chats/June (2)/Lost.jsonl', lines({ chat_metadata: {} }, { mes: 'Old' }));
  h.change('thumbnails/avatar/June (3).png', art);
  const before = structuredClone(h.data);
  const doc = await newCharacter();
  const first = await TavernSave.create(await h.source(), doc, options);
  const second = await TavernSave.create(await h.source(), doc, options);
  assert.equal(first.path, 'characters/June (4).png');
  assert.equal(second.path, first.path);
  const t = transaction(h, first);
  await TavernSave.commit(first, t.io);
  assert.deepEqual(t.events, ['backup', 'recovered', 'verified', ...first.paths]);
  for (const [p, b] of before) assert.deepEqual(h.data.get(p), b);
  for (const [p, b] of t.saved()) assert.deepEqual(h.data.get(p), b);
  const published = structuredClone(h.data);
  const conflict = transaction(h, second);
  await assert.rejects(TavernSave.commit(second, conflict.io), /vacant|changed/i);
  assert.deepEqual(conflict.events, []);
  assert.deepEqual(h.data, published);
});

test('a plain duplicate cannot inherit another character’s gallery or linked media', async () => {
  const h = host();
  h.change('user/images/June/Private.png', art);
  const doc = await CardIO.open(card('June'), 'June.png');
  const review = await TavernSave.create(await h.source(), doc, options);
  assert.equal(review.path, 'characters/June (2).png');
  const t = transaction(h, review);
  await TavernSave.commit(review, t.io);
  const now = await h.source();
  assert.deepEqual(await TavernIndex.gallery(now, review.path), []);
  assert.deepEqual((await TavernIndex.collect(now, [review.path])).paths, [review.path]);
  assert.equal(Byaf.is(await TavernSave.open(now, review.path)), false);
});

test('a new foreign gallery entry during backup blocks publication even if every proposed filename is free', async () => {
  const h = host(),
    review = await TavernSave.create(await h.source(), await newCharacter(), options);
  const foreign = 'characters/June (2)/NotQuill.png';
  assert(!review.paths.includes(foreign));
  const t = transaction(h, review, { saved: () => h.change(foreign, art) });
  await assert.rejects(TavernSave.commit(review, t.io), /vacant/);
  assert.deepEqual(t.events, ['backup', 'recovered']);
  assert.deepEqual(h.data, new Map([...h.initial, [foreign, art]]));
});

test('a failed new PNG write recovers all newly created media and chats, leaving a verified standalone backup', async () => {
  const h = host(),
    review = await TavernSave.create(await h.source(), await newCharacter(), options);
  const t = transaction(h, review, {
    written(p) {
      if (p === review.path) throw Error('power loss after publish');
    },
  });
  await assert.rejects(TavernSave.commit(review, t.io), /rolled back.*power loss/);
  assert.deepEqual(h.data, h.initial);
  assert.equal(t.saved().size, 4);
  assert.deepEqual(t.events.slice(3), [
    ...review.paths,
    ...review.paths
      .slice()
      .reverse()
      .map((p) => 'remove ' + p),
  ]);
  assert(t.saved().has('chats/June (2)/June.jsonl'));
  assert(t.saved().has('characters/June (2)/Night.png'));
});

test('a different, correctly authenticated archive cannot replace the staged backup', async () => {
  const h = host(),
    review = await TavernSave.create(await h.source(), await newCharacter(), options);
  const t = transaction(h, review, {
    async replace() {
      const copy = new Map(t.saved());
      const p = review.paths.find((v) => v.startsWith('chats/'));
      const wrong = rows(copy.get(p));
      wrong[0].chat_metadata.scenario = 'Before sunrise';
      copy.set(p, lines(...wrong));
      return TavernVault.backup(
        { paths: [...copy.keys()], size: (p) => copy.get(p).length, read: async (p) => copy.get(p) },
        { paths: [review.path], password: t.io.password }
      );
    },
  });
  await assert.rejects(TavernSave.commit(review, t.io), /Backup content differs/);
  assert.deepEqual(t.events, ['backup', 'recovered']);
  assert.deepEqual(h.data, h.initial);
});
