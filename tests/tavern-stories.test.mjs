import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import '../js/codec.js';
import '../js/card.js';
import '../js/package.js';
import '../js/byaf.js';
import '../js/byaf-host.js';
import '../js/tavern-index.js';
import '../js/tavern-stories.js';
import '../js/tavern-draft.js';

const read = (p) => new Uint8Array(readFileSync(p));
const art = read('assets/blank.png');
const digest = (b) => createHash('sha256').update(b).digest('hex');
const lines = (b) =>
  new TextDecoder()
    .decode(b)
    .split('\n')
    .map((s) => JSON.parse(s));
const nativeChats = (changes) => [...changes].filter(([p]) => p.startsWith('chats/'));
const when = (i) => new Date(1700000000000 + i).toISOString();
const fixture = async () => {
  const raw = { card: Cards.blank(), files: new Map(), portrait: art };
  raw.card.data.name = 'Wren';
  const ws = Byaf.workspace(raw);
  const s = ws.scenarios[0];
  const opening = { text: 'Welcome {user}.', characterID: ws.character.id, createdAt: when(1) };
  Object.assign(s, {
    title: '../night?fall',
    narrative: 'Walk with {character}.',
    firstMessages: [opening],
    exampleMessages: [{ text: '#{character}: Here.', characterID: ws.character.id }],
    model: 'Test',
    temperature: 0,
    topK: 0,
    topP: 0,
    minP: 0,
    minPEnabled: false,
    repeatPenalty: 0,
    repeatLastN: 0,
    promptTemplate: null,
    grammar: 'nope',
    canDeleteExampleMessages: false,
    formattingInstructions: 'Speak as {character}.',
    messages: [
      {
        type: 'ai',
        outputs: [
          { text: 'Same', createdAt: when(2), updatedAt: when(3), activeTimestamp: when(4) },
          { text: 'Same', createdAt: when(5), updatedAt: when(6), activeTimestamp: when(7) },
        ],
      },
      { type: 'human', text: 'I am {user}.', createdAt: when(8), updatedAt: when(9) },
    ],
  });
  const second = structuredClone(s);
  second.title = 'NUL';
  second.backgroundImage = 'backgrounds/active.png';
  second.firstMessages = [];
  second.messages = [second.messages[0]];
  const third = { ...s, title: s.title, backgroundImage: second.backgroundImage, messages: [] };
  ws.scenarios.push(second, third);
  ws.manifest.scenarios.push('scenarios/second.json', 'scenarios/third.json');
  ws.files.set(second.backgroundImage, art);
  ws.files.set('backgrounds/spare.png', art);
  for (const [i, label] of ['Moon', 'moon', '../icon'].entries()) {
    const image = { path: 'images/extra-' + i + '.png', label };
    ws.character.images.push(image);
    ws.files.set(Byaf.imagePath(ws, image), art);
  }
  ws.files.set('notes/private.bin', Uint8Array.of(1, 2, 3));
  return Byaf.apply(raw, ws);
};
test('native reopen retains BYAF reply and edit times and honors a later host swipe selection', async () => {
  const doc = await fixture();
  const { changes } = await TavernStories.plan(doc, 'Wren', 'Visitor');
  const path = 'characters/Wren.png';
  const card = Cards.blank();
  card.data.name = 'Wren';
  changes.set(path, CardCodec.writePng(art, Cards.serialize(card, 2), Cards.serialize(card)));
  const [chat, bytes] = nativeChats(changes)[0];
  const rows = lines(bytes);
  const project = async () => {
    changes.set(chat, new TextEncoder().encode(rows.map((r) => JSON.stringify(r)).join('\n')));
    const source = {
      paths: [...changes.keys()],
      size: (p) => changes.get(p).length,
      read: async (p) => changes.get(p),
    };
    const scenes = Byaf.workspace(await TavernDraft.open(source, path)).scenarios;
    return scenes.find((s) => s.messages.some((m) => m.type === 'human'));
  };
  const scene = await project();
  assert.equal(scene.firstMessages[0].createdAt, when(1));
  assert.deepEqual(
    scene.messages[0].outputs.map((r) => [r.createdAt, r.updatedAt, r.activeTimestamp]),
    [
      [when(2), when(3), when(4)],
      [when(5), when(6), when(7)],
    ]
  );
  assert.equal(scene.messages[1].updatedAt, when(9));
  rows[2].swipe_id = 0;
  const { outputs } = (await project()).messages[0];
  assert(Date.parse(outputs[0].activeTimestamp) > Date.parse(outputs[1].activeTimestamp));
  assert.equal(outputs[0].updatedAt, when(3));
  rows.splice(1, 1);
  rows[1].swipes.length = rows[1].swipe_info.length = 1;
  const withoutOpening = await project();
  assert.equal(withoutOpening.firstMessages.length, 0);
  assert.equal(withoutOpening.messages[0].outputs[0].updatedAt, when(3));
});
test('direct creation preserves turn order, duplicate swipes, per-reply timing, zero settings and independent chat integrity', async () => {
  const doc = await fixture();
  const snapshot = structuredClone(doc);
  const { changes, chat, warnings } = await TavernStories.plan(doc, 'Wren 2', 'Visitor');
  assert.deepEqual(doc, snapshot);
  const chats = nativeChats(changes);
  assert.equal(chats.length, 3);
  assert.equal(chats[0][0], 'chats/Wren 2/' + chat + '.jsonl');
  const [h, opening, ai, user] = lines(chats[0][1]);
  const m = h.chat_metadata;
  assert.equal(m.quill_byaf.title, '../night?fall');
  assert.equal(m.scenario, 'Walk with {{char}}.');
  assert.equal(m.system_prompt, 'Speak as {{char}}.');
  assert.equal(m.mes_example, '<START>\n{{char}}: Here.');
  assert.equal(m.mes_examples_optional, false);
  assert.deepEqual(m.byaf_model_settings, {
    model: 'Test',
    temperature: 0,
    top_k: 0,
    top_p: 0,
    min_p: 0,
    min_p_enabled: false,
    repeat_penalty: 0,
    repeat_penalty_tokens: 0,
    by_prompt_template: null,
    grammar: 'nope',
  });
  assert.deepEqual(
    [opening.name, opening.mes, opening.send_date],
    ['Wren', 'Welcome {{user}}.', Date.parse(when(1))]
  );
  assert.equal(ai.name, 'Wren');
  assert.equal(ai.is_user, false);
  assert.equal(ai.swipe_id, 1);
  assert.deepEqual(ai.swipes, ['Same', 'Same']);
  assert.deepEqual(
    ai.swipe_info.map((info) => info.send_date),
    [Date.parse(when(2)), Date.parse(when(5))]
  );
  assert.equal(ai.send_date, Date.parse(when(5)));
  assert.equal(ai.extra.quill_byaf.activeTimestamp, when(7));
  assert.equal(ai.swipe_info[0].extra.quill_byaf.updatedAt, when(3));
  assert.deepEqual(
    [user.name, user.is_user, user.mes, user.send_date],
    ['Visitor', true, 'I am {{user}}.', Date.parse(when(8))]
  );
  assert.deepEqual(lines(chats[1][1]).slice(1), [ai]);
  const integrity = chats.map(([, b]) => lines(b)[0].chat_metadata.integrity);
  assert.equal(new Set(integrity).size, chats.length);
  for (const token of integrity)
    assert.match(token, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  assert(warnings.some((s) => s.includes('extra archive files')));
});
test('unsafe labels and duplicate titles get unique paths, reusing active and retaining unused backgrounds', async () => {
  const doc = await fixture();
  const { changes } = await TavernStories.plan(doc, 'Wren 2', 'Visitor');
  assert.equal(changes.size, 8);
  assert.equal(new Set([...changes.keys()].map((k) => k.normalize('NFC').toUpperCase())).size, 8);
  for (const p of changes.keys()) {
    assert(TavernIndex.allowed(p));
    assert.match(p, /^(?:characters|chats|user\/images)\/Wren 2\/[^/]+$/);
  }
  assert(changes.has('characters/Wren 2/Moon.png'));
  assert(changes.has('characters/Wren 2/moon 2.png'));
  const [a, b, c] = nativeChats(changes).map(([, v]) => lines(v)[0].chat_metadata);
  assert.equal(a.custom_background, '');
  assert.equal(a.chat_backgrounds.length, 1);
  assert.notEqual(a.chat_backgrounds[0], b.chat_backgrounds[0]);
  assert.deepEqual(b.chat_backgrounds, c.chat_backgrounds);
  assert.equal(b.custom_background, 'url("' + encodeURI(b.chat_backgrounds[0]) + '")');
  for (const p of [a.chat_backgrounds[0], b.chat_backgrounds[0]]) assert.deepEqual(changes.get(p), art);
  for (const stem of ['../outside', 'a/b', 'a\\b', 'NUL', 'C:', 'hidden.', '.hidden', ''])
    await assert.rejects(TavernStories.plan(doc, stem, 'Visitor'), /filename/);
});
test('invalid timestamps never produce a partial set of output files', async () => {
  const doc = await fixture();
  const ws = Byaf.workspace(doc);
  ws.scenarios[1].messages[0].outputs[0].activeTimestamp = 'missing';
  const invalid = await Byaf.apply(doc, ws);
  await assert.rejects(TavernStories.plan(invalid, 'Test', 'Visitor'), /selection date/);
});
test('a standalone PNG gets no invented chats or attached files', async () => {
  const doc = await CardIO.open(read('examples/Lyra Vale.png'), 'lyra.png');
  assert.deepEqual(await TavernStories.plan(doc, 'Lyra Vale', 'Visitor'), {
    changes: new Map(),
    chat: '',
    warnings: [],
  });
});
const publicFiles = 'tests/external/byaf/';
const archive = 'st-import-pr-4701.zip';
const examples = ['backyard-v1.byaf', 'backyard-v1-2.byaf', 'backyard-v1-3.byaf'];
test(
  'five real BYAF fixtures keep all conversation roles, dates, alternate replies, backgrounds and originals',
  { skip: ![archive, ...examples].every((n) => existsSync(publicFiles + n)) },
  async () => {
    const fixtures = [
      ...(await CardCodec.readZip(read(publicFiles + archive))),
      ...examples.map((n) => [n, read(publicFiles + n)]),
    ];
    const totals = { chats: 0, messages: 0, portraits: 0, backgrounds: 0 };
    for (const [file, b] of fixtures) {
      const doc = await CardIO.open(b, file);
      const w = Byaf.workspace(doc);
      const { changes, chat } = await TavernStories.plan(doc, w.character.name, 'Reader');
      const chats = nativeChats(changes);
      assert.equal(chats.length, w.scenarios.length);
      assert.equal(chats[0][0], 'chats/' + w.character.name + '/' + chat + '.jsonl');
      totals.chats += chats.length;
      const media = [...changes]
        .filter(([p]) => !p.startsWith('chats/'))
        .map(([, bytes]) => digest(bytes))
        .sort();
      const artFiles = [...w.files.values()]
        .filter((v) => CardIO.extension(v))
        .map(digest)
        .sort();
      assert.deepEqual(media, artFiles);
      totals.portraits += [...changes.keys()].filter((p) => p.startsWith('characters/')).length;
      totals.backgrounds += [...changes.keys()].filter((p) => p.startsWith('user/images/')).length;
      for (const [i, s] of w.scenarios.entries()) {
        const [header, ...turns] = lines(chats[i][1]),
          meta = header.chat_metadata;
        assert.equal(meta.scenario, Byaf.toST(s.narrative));
        if (s.backgroundImage)
          assert.deepEqual(changes.get(meta.chat_backgrounds[0]), w.files.get(s.backgroundImage));
        if (s.firstMessages.length) assert.equal(turns.shift().mes, Byaf.toST(s.firstMessages[0].text));
        assert.equal(turns.length, s.messages.length);
        totals.messages += turns.length;
        s.messages.forEach((msg, j) => {
          const actual = turns[j];
          if (msg.type === 'human') {
            assert.equal(actual.name, 'Reader');
            assert.equal(actual.is_user, true);
            assert.equal(actual.mes, Byaf.toST(msg.text));
            assert.equal(actual.send_date, Date.parse(msg.createdAt));
          } else {
            const latest = Math.max(...msg.outputs.map((o) => Date.parse(o.activeTimestamp)));
            const selected = msg.outputs.findIndex((o) => Date.parse(o.activeTimestamp) === latest);
            assert.equal(actual.name, w.character.name);
            assert.equal(actual.is_user, false);
            assert.equal(actual.swipe_id, selected);
            assert.equal(actual.mes, Byaf.toST(msg.outputs[selected].text));
            assert.deepEqual(
              actual.swipes,
              msg.outputs.map((o) => Byaf.toST(o.text))
            );
            assert.deepEqual(
              actual.swipe_info.map((o) => o.send_date),
              msg.outputs.map((o) => Date.parse(o.createdAt))
            );
          }
        });
      }
    }
    assert.deepEqual(totals, { chats: 10, messages: 322, portraits: 13, backgrounds: 6 });
  }
);
