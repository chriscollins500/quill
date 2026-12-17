import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../js/codec.js';
import '../js/card.js';
import '../js/package.js';
import '../js/byaf.js';
import '../js/byaf-host.js';
import '../js/tavern-index.js';
import '../js/tavern-draft.js';
import '../js/tavern-scenes.js';

const encode = (s) => new TextEncoder().encode(s);
const text = (b) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
const parse = (b) =>
  text(b)
    .split(/\r?\n/)
    .filter((v) => v.trim())
    .map((v) => JSON.parse(v.trim()));
const art = new Uint8Array(readFileSync('assets/blank.png'));
const p = 'characters/June North.png',
  a = 'chats/June North/Window.jsonl',
  b = 'chats/June North/Branch.jsonl';
const sprite = 'characters/June/Fog.png',
  alt = 'characters/June/Rain/Quiet.png';
const bg = 'backgrounds/High tide.png',
  other = 'user/images/Other/second.png';
const header = {
  user_name: 'unused',
  character_name: 'unused',
  id: 'line 1',
  chat_metadata: {
    scenario: 'View of horizon.',
    custom_background: 'url("backgrounds/High%20tide.png")',
    chat_backgrounds: [bg, other],
    system_prompt: 'Stay awake.',
    byaf_model_settings: { model: 'X', temperature: 0.7, grammar: null, future: { v: 4 } },
    mes_example: '<START>\n{{char}}: Welcome.',
    main_chat: 'Prism',
    extension: { one: ['{}', null, false, '","Test": ', 0] },
  },
};
const welcome = {
  name: 'June',
  is_user: false,
  mes: 'Welcome',
  swipes: ['Welcome'],
  swipe_id: 0,
  send_date: 1712149432112,
  extra: { moon: 0 },
};
const human = {
  is_user: true,
  name: 'Visitor',
  mes: 'Hello!',
  send_date: 1712149432113,
  extra: { image: 'user/images/Visitor/photo.png' },
};
const ai = {
  name: 'June',
  is_user: false,
  mes: 'Night',
  swipes: ['Day', 'Night'],
  swipe_id: 1,
  extra: { attachments: ['a'] },
  send_date: 1712149432116,
  gen_started: 777,
  swipe_info: [
    { send_date: 1712149432115, extra: { stamp: 7 }, future: { other: 1 } },
    { send_date: 1712149432116, extra: { extended: 'B' }, future: 1 },
  ],
};
const prefix = '\uFEFF   ' + JSON.stringify(header) + '\r\n\r\n';
const transcript =
  ' ' + JSON.stringify(welcome) + ' \r\n  ' + JSON.stringify(human) + '\r\n\t' + JSON.stringify(ai) + '\r\n';
function profile(entries) {
  return {
    paths: Object.keys(entries),
    files: entries,
    size: (p) => entries[p].length,
    read: async (p) => entries[p],
  };
}
const apply = (src, changes) => profile({ ...src.files, ...Object.fromEntries(changes) });
function makeSource() {
  const card = Cards.blank();
  Object.assign(card.data, { name: 'June', first_mes: 'Default', scenario: 'Card scenario' });
  const full = Cards.serialize(card);
  full.chat = 'Window';
  return profile({
    [p]: CardCodec.writePng(art, Cards.serialize(card, 2), full),
    [sprite]: art,
    [alt]: art,
    [bg]: art,
    [other]: art,
    [a]: encode(prefix + transcript),
    [b]: encode(
      [
        JSON.stringify({
          chat_metadata: { main_chat: 'Window', scenario: 'Branch', chat_backgrounds: [other] },
        }),
        JSON.stringify(human),
      ].join('\n')
    ),
    'groups/Remote.json': encode('{}'),
    'group chats/Remote.jsonl': encode('{}'),
  });
}
async function prepare(source = makeSource()) {
  const base = await TavernDraft.open(source, p);
  const edit = Byaf.workspace(base);
  const saved = () => Byaf.apply(base, edit);
  const changes = async () => TavernScenes.plan(source, p, base, await saved());
  return { source, base, edit, saved, changes };
}

test('stable references survive reordering, metadata edits retain unmapped properties, chat body is byte-exact', async () => {
  const { source, base, edit, saved, changes } = await prepare();
  assert.equal((await changes()).size, 0);
  edit.scenarios.reverse();
  edit.manifest.scenarios.reverse();
  assert.equal((await changes()).size, 0);
  assert.equal(TavernScenes.firstChat(base, await saved()), 'Branch');
  const s = edit.scenarios[1];
  Object.assign(s, {
    narrative: '{character} waves.',
    formattingInstructions: '{{user}} leads.',
    temperature: 0,
    topK: 50,
    topP: 0.5,
    minP: 0.03,
    minPEnabled: false,
    repeatPenalty: 1,
    repeatLastN: 12,
    promptTemplate: null,
    grammar: 'Alpha',
    model: 'Q',
    canDeleteExampleMessages: false,
  });
  s.exampleMessages[0].text = '#{character}: Hello, {user}.';
  const delta = await changes();
  assert.deepEqual([...delta.keys()], [a]);
  assert(text(delta.get(a)).startsWith('\uFEFF   '));
  assert(text(delta.get(a)).endsWith('\r\n\r\n' + transcript));
  const [head] = parse(delta.get(a));
  assert.deepEqual(head, {
    ...header,
    chat_metadata: {
      ...header.chat_metadata,
      scenario: '{{char}} waves.',
      system_prompt: '{{user}} leads.',
      mes_example: '<START>\n{{char}}: Hello, {{user}}.',
      mes_examples_optional: false,
      byaf_model_settings: {
        model: 'Q',
        temperature: 0,
        top_k: 50,
        top_p: 0.5,
        min_p: 0.03,
        min_p_enabled: false,
        repeat_penalty: 1,
        repeat_penalty_tokens: 12,
        by_prompt_template: null,
        grammar: 'Alpha',
        future: { v: 4 },
      },
    },
  });
  assert.equal(text(source.files[a]), prefix + transcript);
  const re = await TavernDraft.open(apply(source, delta), p);
  assert.equal(re.card.data.scenario, 'Card scenario');
  assert.equal(Byaf.workspace(re).scenarios[0].temperature, 0);
});

test('greeting and swipe edits preserve every turn, alternative, branch, date and attachment', async () => {
  const { source, edit, changes } = await prepare();
  const [s] = edit.scenarios;
  s.firstMessages[0].text = 'Second {user}!';
  s.messages[1].outputs[0].activeTimestamp = '2099-01-01T00:00:00Z';
  const delta = await changes();
  assert.deepEqual([...delta.keys()], [a]);
  assert(text(delta.get(a)).startsWith(prefix));
  const [head, greet, user, reply] = parse(delta.get(a));
  assert.deepEqual(head, header);
  assert.deepEqual(greet, { ...welcome, mes: 'Second {{user}}!', swipes: ['Second {{user}}!'] });
  assert.deepEqual(user, human);
  assert.equal(reply.mes, 'Day');
  assert.equal(reply.swipe_id, 0);
  assert.deepEqual(reply.swipes, ai.swipes);
  assert.deepEqual(reply.extra, ai.swipe_info[0].extra);
  assert.equal(reply.send_date, ai.swipe_info[0].send_date);
  assert.deepEqual(reply.swipe_info[1], {
    ...ai.swipe_info[1],
    gen_started: 777,
    extra: { extended: 'B', attachments: ['a'] },
  });
  const re = await TavernDraft.open(apply(source, delta), p);
  const items = Byaf.workspace(re).scenarios[0].messages[1].outputs;
  assert(items[0].activeTimestamp > items[1].activeTimestamp);
});
test('new media, shared backgrounds and removal of the lock preserve original gallery and bytes', async () => {
  const { source, base, edit, changes } = await prepare();
  const [s, branch] = edit.scenarios;
  s.backgroundImage = branch.backgroundImage;
  branch.backgroundImage = 'backgrounds/upload.png';
  edit.files.set(branch.backgroundImage, art);
  const img = { label: 'fog', path: 'images/extra.png' };
  edit.character.images.push(img);
  edit.files.set(Byaf.imagePath(edit, img), art);
  const delta = await changes();
  const dest = 'user/images/June North/Quill background.png';
  assert.deepEqual(delta.get('characters/June/fog 2.png'), art);
  assert.deepEqual(delta.get(dest), art);
  const [head] = parse(delta.get(a));
  assert.equal(head.chat_metadata.custom_background, 'url("' + other + '")');
  assert.deepEqual(head.chat_metadata.chat_backgrounds, header.chat_metadata.chat_backgrounds);
  const [head2] = parse(delta.get(b));
  assert.deepEqual(head2.chat_metadata.chat_backgrounds, [other, dest]);
  assert.equal(head2.chat_metadata.custom_background, 'url("' + encodeURI(dest) + '")');
  const reopen = await prepare(apply(source, delta));
  delete reopen.edit.scenarios[0].backgroundImage;
  const reset = await reopen.changes();
  assert.deepEqual([...reset.keys()], [a]);
  assert.equal(parse(reset.get(a))[0].chat_metadata.custom_background, '');
  assert.deepEqual(
    parse(reset.get(a))[0].chat_metadata.chat_backgrounds,
    header.chat_metadata.chat_backgrounds
  );
  const cleared = await prepare(apply(reopen.source, reset));
  assert.equal(cleared.edit.scenarios[0].backgroundImage, undefined);
  assert.equal([...cleared.edit.files.keys()].filter((f) => f.startsWith('backgrounds/')).length, 3);
  assert.deepEqual(base.card.data.name, 'June');
});
test('a duplicated scenario retains hidden metadata, message attachments and exact native body', async () => {
  const { edit, changes } = await prepare();
  const duplicate = structuredClone(edit.scenarios[0]);
  duplicate.title = 'Window copy';
  duplicate.narrative = 'Fresh';
  edit.scenarios.push(duplicate);
  edit.manifest.scenarios.push('scenarios/copy.json');
  const next = 'chats/June North/Window copy.jsonl';
  const delta = await changes();
  assert.deepEqual([...delta.keys()], [next]);
  assert(text(delta.get(next)).endsWith(transcript));
  assert.deepEqual(parse(delta.get(next))[0], {
    ...header,
    chat_metadata: { ...header.chat_metadata, scenario: 'Fresh' },
  });
});
test('new scene and a user-first greeting insertion never replace the existing messages', async () => {
  const { edit, changes } = await prepare();
  const next = structuredClone(edit.scenarios[1]);
  next.title = 'New scene';
  next.messages = [];
  next.firstMessages = [{ characterID: edit.character.id, text: 'First' }];
  edit.scenarios[1].firstMessages = [{ characterID: edit.character.id, text: 'Older bridge' }];
  edit.scenarios.push(next);
  edit.manifest.scenarios.push('scenarios/new.json');
  const delta = await changes();
  const [, opening, user] = parse(delta.get(b));
  assert.equal(opening.mes, 'Older bridge');
  assert.deepEqual(user, human);
  const [h, first] = parse(delta.get('chats/June North/New scene.jsonl'));
  assert.equal(first.mes, 'First');
  assert.deepEqual(h.chat_metadata.chat_backgrounds, [other]);
});
test('unsafe destinations, unmatched originals and attempted message changes fail before publication', async () => {
  for (const title of [
    'window',
    '../escape',
    'Path/Hidden',
    'CON',
    'Same.jsonl',
    'Bad\\\\path',
    'invisible.',
  ]) {
    const { edit, changes } = await prepare();
    edit.manifest.scenarios.push('scenarios/new.json');
    edit.scenarios.push({ ...edit.scenarios[1], title });
    await assert.rejects(changes(), /valid filename|already uses/);
  }
  const { edit, changes } = await prepare();
  edit.scenarios[0].title = 'Overwrite';
  await assert.rejects(changes(), /original scenario title/);
  edit.scenarios[0].title = 'Window';
  edit.scenarios[0].messages[0].text += 'edit';
  await assert.rejects(changes(), /saved conversation changed/);
  edit.scenarios.shift();
  edit.manifest.scenarios.shift();
  await assert.rejects(changes(), /missing/);
});
test('duplicate JSON members block editing the ambiguous row', async () => {
  const source = makeSource();
  source.files[a] = encode(prefix.replace('"id":', '"id":null,"id":') + transcript);
  const { edit, changes } = await prepare(source);
  edit.scenarios[0].narrative = 'changed';
  await assert.rejects(changes(), /duplicate fields/);
});
test('a character name change copies the native sprite tree without overwriting another gallery', async () => {
  const { source, base } = await prepare();
  const doc = structuredClone(base);
  doc.card.data.name = 'Winter';
  const delta = await TavernScenes.plan(source, p, base, doc);
  assert.deepEqual([...delta.keys()], ['characters/Winter/Fog.png', 'characters/Winter/Rain/Quiet.png']);
  assert.deepEqual(delta.get('characters/Winter/Rain/Quiet.png'), art);
  const conflict = apply(source, new Map([['characters/Winter/note.png', art]]));
  await assert.rejects(TavernScenes.plan(conflict, p, base, doc), /already uses/);
});
test('replacing a card-only portrait retains the pre-edit image even when no BYAF workspace exists', async () => {
  const source = makeSource();
  const base = await CardIO.open(source.files[p], p);
  const doc = structuredClone(base);
  doc.portrait = new Uint8Array(readFileSync('assets/lyra.png'));
  const delta = await TavernScenes.plan(source, p, base, doc);
  assert.equal(delta.size, 1);
  assert.deepEqual(delta.get('characters/June/Original portrait.png'), base.portrait);
});

test('adding a portrait alone to a card-only draft must not synthesize chats or steal the active chat', async () => {
  const source = makeSource(),
    base = await CardIO.open(source.files[p], p),
    ws = Byaf.workspace(base);
  const img = { label: 'Guest', path: 'images/guest.png' };
  ws.character.images.push(img);
  ws.files.set(Byaf.imagePath(ws, img), art);
  const doc = await Byaf.apply(base, ws);
  assert.equal(TavernScenes.firstChat(base, doc), undefined);
  const delta = await TavernScenes.plan(source, p, base, doc);
  assert.deepEqual([...delta.keys()], ['characters/June/Guest.png']);
});
test('duplicate of an opening-only native chat keeps the original chat metadata and date', async () => {
  const source = makeSource();
  source.files[a] = encode(prefix + JSON.stringify(welcome) + '\r\n');
  const { edit, changes } = await prepare(source);
  const next = structuredClone(edit.scenarios[0]);
  next.title = 'Window copy';
  next.narrative = 'New scene';
  edit.scenarios.push(next);
  edit.manifest.scenarios.push('scenarios/duplicate.json');
  const delta = await changes();
  const [head, first] = parse(delta.get('chats/June North/Window copy.jsonl'));
  assert.equal(head.chat_metadata.main_chat, 'Prism');
  assert.deepEqual(first, welcome);
});

test('the original scenario ID distinguishes duplicated branches even with identical visible histories', async () => {
  const source = makeSource();
  source.files[b] = encode(prefix.replace('Prism', 'Horizon') + transcript);
  const { edit, changes } = await prepare(source);
  const copy = structuredClone(edit.scenarios[1]);
  copy.title = 'Dawn';
  edit.scenarios.push(copy);
  edit.manifest.scenarios.push('scenarios/unknown.json');
  await assert.rejects(changes(), /unique source/);
  const original = edit.manifest.scenarios[1].slice('scenarios/'.length);
  edit.manifest.scenarios[2] = 'scenarios/' + crypto.randomUUID() + '--from-' + original;
  const delta = await changes();
  assert.deepEqual(delta.get('chats/June North/Dawn.jsonl'), source.files[b]);
});
