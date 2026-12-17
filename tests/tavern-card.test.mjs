import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import '../js/codec.js';
import '../js/card.js';
import '../js/package.js';
import '../js/byaf.js';
import '../js/byaf-host.js';
import '../js/tavern-index.js';
import '../js/tavern-draft.js';
import '../js/tavern-card.js';
import '../js/tavern-scenes.js';

const { CardCodec: codec, CardIO: io, TavernCard: card } = globalThis;
const sample = new Uint8Array(readFileSync('examples/Lyra Vale.png'));
const cover = new Uint8Array(readFileSync('assets/blank.png'));
const decode = (b) => codec.readPng(b, { verifyExport: true });
function textChunk(bytes, key, text) {
  const body = Buffer.from('tEXt' + key + '\0' + text);
  const chunk = Buffer.alloc(body.length + 8);
  chunk.writeUInt32BE(body.length - 4);
  chunk.set(body, 4);
  chunk.writeUInt32BE(crc32(body), body.length + 4);
  return Uint8Array.from(Buffer.concat([bytes.subarray(0, -12), chunk, bytes.subarray(-12)]));
}
function versions() {
  const { card, legacy } = decode(sample);
  for (const [i, c] of [card, legacy].entries()) {
    Object.assign(c, {
      chat: 'Story #2',
      avatar: 'Lyra.png',
      create_date: 'Original date',
      fav: true,
      shallow: false,
      unknown: { v: i },
    });
    Object.assign(c.data.extensions, {
      fav: true,
      opaque: { custom: i },
      world: 'East',
      talkativeness: '0.75',
    });
    c.data.extensions.depth_prompt = { role: 'user', depth: '0', prompt: 'Carry a map', x: i };
    c.data.private = { k: i };
  }
  return { card, legacy };
}
async function edit(bytes, change) {
  const doc = await io.open(bytes, 'source.png');
  const next = structuredClone(doc);
  await change(next);
  const original = bytes.slice();
  const result = await card.merge(bytes, doc, next);
  assert.deepEqual(bytes, original);
  return result;
}
test('native edits on Lyra retain both wire records, aliases, date, favorite, active chat and ancillary image data', async () => {
  const payload = versions();
  const png = textChunk(
    codec.writePng(sample, payload.legacy, payload.card),
    'Independent',
    'old image note'
  );
  assert.equal(await edit(png, () => {}), png);
  const change = (doc) => {
    Object.assign(doc.card.data, {
      description: 'Updated',
      name: 'New display name',
      first_mes: 'New opening',
      creator_notes: 'Welcome',
      tags: ['Mapmaker'],
    });
    doc.card.data.extensions.depth_prompt.prompt = 'Pack a light';
  };
  const ordinary = await io.open(png, 'source.png');
  change(ordinary);
  const shared = decode(await io.export(ordinary, 'png'));
  assert.equal(shared.card.chat, undefined);
  assert.equal(shared.card.fav, false);
  const result = await edit(png, change);
  assert.deepEqual(codec.writePng(result, null, null), codec.writePng(png, null, null));
  for (const w of Object.values(payload)) {
    Object.assign(w.data, {
      description: 'Updated',
      name: 'New display name',
      first_mes: 'New opening',
      creator_notes: 'Welcome',
      tags: ['Mapmaker'],
    });
    Object.assign(w, {
      description: 'Updated',
      name: 'New display name',
      first_mes: 'New opening',
      creatorcomment: 'Welcome',
      tags: ['Mapmaker'],
    });
    w.data.extensions.depth_prompt.prompt = 'Pack a light';
  }
  assert.deepEqual(decode(result), payload);
});
test('V3-only edits stay in V3 while deliberate false, zero, empty values and removals reach both versions', async () => {
  const p = versions();
  const png = codec.writePng(sample, p.legacy, p.card);
  const result = decode(
    await edit(png, ({ card: { data: d } }) => {
      d.nickname = 'Maple';
      d.group_only_greetings = ['Welcome'];
      d.creator_notes = '';
      delete d.extensions.opaque;
      d.extensions.talkativeness = 0;
      d.extensions.fav = false;
    })
  );
  for (const v of Object.values(result)) {
    assert.equal(v.fav, false);
    assert.equal(v.data.extensions.fav, false);
    assert.equal(v.talkativeness, 0);
    assert.equal(v.data.extensions.talkativeness, 0);
    assert.equal(v.creatorcomment, '');
    assert(!Object.hasOwn(v.data.extensions, 'opaque'));
  }
  assert.equal(result.legacy.data.nickname, undefined);
  assert.equal(result.legacy.data.group_only_greetings, undefined);
  assert.equal(result.card.data.nickname, 'Maple');
  assert.deepEqual(result.card.data.group_only_greetings, ['Welcome']);
});
test('primary artwork replacement preserves old PNG attachments without importing unrelated embedded files or card data', async () => {
  const p = versions();
  const asset = { type: 'other', name: 'rules', uri: '__asset:rules.txt', ext: 'txt', x: false };
  p.card.data.assets = [asset];
  const png = textChunk(
    codec.writePng(cover, p.legacy, p.card),
    'chara-ext-asset_:rules.txt',
    Buffer.from('Old rules').toString('base64')
  );
  const replacement = textChunk(sample, 'chara-ext-asset_:unrelated.txt', 'dGVzdA==');
  const result = await edit(png, (d) => (d.portrait = replacement));
  assert.deepEqual(decode(result), p);
  assert.deepEqual(io.clean(result), io.clean(sample));
  assert.deepEqual(codec.readPng(result).files, codec.readPng(png).files);
});
test('V1 and single V2 upgrades keep historic values, effective aliases and host fields', async () => {
  const flat = {
    name: 'Juniper',
    char_name: 'Juniper',
    char_persona: 'Steady',
    chat: 'Snow',
    create_date: '1979',
    fav: true,
    world: 'Ice',
    opaque: ['x'],
  };
  const v2 = versions().legacy;
  delete v2.data.extensions.world;
  v2.world = 'Ice';
  for (const input of [flat, v2]) {
    const png = codec.writePng(cover, input, null);
    const result = await edit(png, (d) =>
      Object.assign(d.card.data, { name: 'Willow', description: 'A surveyor' })
    );
    const reopened = await io.open(result, 'source.png');
    assert.equal(reopened.card.data.extensions.world, 'Ice');
    for (const v of Object.values(decode(result))) {
      assert.equal(v.name, 'Willow');
      assert.equal(v.data.name, 'Willow');
      assert.equal(v.data.description, 'A surveyor');
      assert.equal(v.fav, true);
      assert.equal(v.chat, input.chat);
      assert.equal(v.create_date, input.create_date);
      if (input === flat) {
        assert.deepEqual(v.opaque, ['x']);
        assert.equal(v.char_name, 'Willow');
        assert.equal(v.char_persona, 'A surveyor');
      }
    }
  }
});
test('mirrored legacy records keep original dialogue and note representations, with explicit repairs on editing those fields', async () => {
  const old = versions().legacy;
  Object.assign(old.data.extensions, { depth_prompt: 'Original', talkativeness: 10 });
  old.data.mes_example = old.mes_example = { user: 'Where?', char: 'North.' };
  const png = codec.writePng(cover, old, { ...old, spec: 'chara_card_v3', spec_version: '3.0' });
  const saved = await edit(png, (d) => (d.card.data.description = 'A different detail'));
  for (const v of Object.values(decode(saved))) {
    assert.deepEqual(v.data.mes_example, old.data.mes_example);
    assert.equal(v.data.extensions.depth_prompt, 'Original');
    assert.equal(v.data.extensions.talkativeness, 10);
  }
  const update = await edit(saved, (d) => {
    d.card.data.mes_example = 'New dialogue';
    d.card.data.extensions.depth_prompt.prompt = 'New note';
  });
  const reread = await io.open(update, 'source.png');
  assert.equal(reread.card.data.mes_example, 'New dialogue');
  assert.equal(reread.card.data.extensions.depth_prompt.prompt, 'New note');
  assert.equal(reread.card.data.extensions.talkativeness, 1);
  assert.equal(reread.card.data.extensions.quill_import.talkativeness, 10);
});
test('unsupported attachments, invalid fallbacks and duplicate card chunks cannot disappear silently', async () => {
  const png = codec.writePng(cover, null, versions().card);
  await assert.rejects(
    edit(png, (d) => d.files.set('new.txt', Uint8Array.of(1))),
    /embedded files/
  );
  await assert.rejects(
    edit(
      png,
      (d) => (d.card.data.assets = [{ name: 'photo', ext: 'png', type: 'icon', uri: 'embeded://new.png' }])
    ),
    /embedded file/
  );
  await assert.rejects(
    edit(textChunk(png, 'chara', 'bad'), (d) => (d.card.data.description = 'New')),
    /unreadable/
  );
  await assert.rejects(
    edit(textChunk(png, 'ccv3', 'bad'), (d) => (d.card.data.description = 'New')),
    /duplicate/
  );
  await assert.rejects(
    edit(png, (d) => (d.portrait = null)),
    /PNG/
  );
});

async function projected() {
  const p = versions();
  p.card.data.assets = [{ uri: 'ccdefault:', type: 'icon', name: 'main', ext: 'png', original: true }];
  const png = codec.writePng(cover, p.legacy, p.card);
  const path = 'characters/Lyra.png';
  const chat = (n) =>
    new TextEncoder().encode(
      JSON.stringify({
        chat_metadata: { scenario: 'Chat ' + n, chat_backgrounds: ['backgrounds/Day.png'] },
      }) +
        '\n' +
        JSON.stringify({ mes: 'Private greeting ' + n, send_date: 123456789 })
    );
  const files = {
    [path]: png,
    'characters/Lyra/Happy.png': cover,
    'backgrounds/Day.png': cover,
    'chats/Lyra/Story #2.jsonl': chat(2),
    'chats/Lyra/Story #1.jsonl': chat(1),
  };
  const base = await TavernDraft.open(
    { paths: Object.keys(files), read: async (p) => files[p], size: (p) => files[p].length },
    path
  );
  return { png, p, base };
}
test('active chat ordering changes only its pointer and never embeds private workspaces or scenario text', async () => {
  const { png, p, base } = await projected();
  const ws = Byaf.workspace(base);
  assert.equal(ws.scenarios[0].title, 'Story #2');
  ws.scenarios[0].narrative = 'A revised scene';
  const changed = await Byaf.apply(base, ws);
  assert.equal(await card.merge(png, base, changed), png);
  ws.scenarios.reverse();
  ws.manifest.scenarios.reverse();
  const reordered = await Byaf.apply(base, ws);
  const saved = decode(await card.merge(png, base, reordered));
  p.card.chat = p.legacy.chat = 'Story #1';
  assert.deepEqual(saved, p);
  assert(!/quill-byaf|Private greeting|A revised scene/.test(JSON.stringify(saved)));
});
test('authoring a fresh main portrait retains the original native asset list, with no gallery descriptors in either record', async () => {
  const { png, p, base } = await projected();
  const changed = structuredClone(base);
  changed.portrait = io.clean(sample);
  Object.assign(io.mainOf(changed.card.data.assets), { uri: 'ccdefault:', ext: 'png' });
  const saved = await card.merge(png, base, changed);
  assert.deepEqual(decode(saved), p);
  assert.deepEqual(io.clean(saved), io.clean(sample));
});
test('a raw projected asset edit cannot be silently ignored', async () => {
  const { png, base } = await projected();
  const changed = structuredClone(base);
  changed.card.data.assets[1].name = 'Lost new label';
  await assert.rejects(card.merge(png, base, changed), /Scenarios & images/);
});
test('independent V2 fields inside edited lore entries survive text changes while numeric IDs remain compatible', async () => {
  const p = versions();
  for (const [i, v] of Object.values(p).entries()) {
    v.data.character_book = {
      extensions: {},
      entries: [
        {
          id: i ? 91 : 'Book',
          keys: ['ice'],
          enabled: true,
          content: 'old',
          extensions: { opaque: i },
          insertion_order: 0,
          use_regex: false,
        },
      ],
    };
  }
  const png = codec.writePng(cover, p.legacy, p.card);
  const result = await edit(png, (d) => (d.card.data.character_book.entries[0].content = 'new'));
  for (const w of Object.values(p)) w.data.character_book.entries[0].content = 'new';
  const actual = decode(result);
  assert.deepEqual(actual.legacy.data.character_book, p.legacy.data.character_book);
  assert.deepEqual(actual, p);
});

test('reordering entries preserves the IDs and opaque metadata specific to each version', async () => {
  const p = versions();
  for (const [i, v] of Object.values(p).entries()) {
    v.data.character_book = {
      extensions: {},
      entries: [12, 13].map((id) => ({
        id: i ? id : 'Page ' + id,
        keys: ['Ice'],
        content: 'Facts ' + id,
        insertion_order: id,
        enabled: true,
        use_regex: false,
        extensions: { opaque: [i, id] },
      })),
    };
  }
  const png = codec.writePng(cover, p.legacy, p.card);
  const result = await edit(png, (d) => d.card.data.character_book.entries.reverse());
  for (const v of Object.values(p)) v.data.character_book.entries.reverse();
  assert.deepEqual(decode(result), p);
});
test('removing an original PNG attachment requires an explicit separate export', async () => {
  const p = versions();
  const png = textChunk(codec.writePng(cover, p.legacy, p.card), 'chara-ext-asset_:keep.txt', 'dGVzdA==');
  await assert.rejects(
    edit(png, (d) => d.files.clear()),
    /attachment was removed/
  );
});
