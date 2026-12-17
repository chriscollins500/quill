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
import '../js/tavern-merge.js';

const photo = new Uint8Array(readFileSync('assets/blank.png'));
const path = 'characters/June.png',
  chat = 'chats/June/Day.jsonl',
  other = 'chats/June/Branch.jsonl';
const utf8 = new TextEncoder();
const { reconcile, equal } = TavernMerge;
function setup() {
  const card = Cards.blank();
  card.data.name = 'June';
  card.data.description = 'Base';
  card.data.extensions.custom = { count: 1, drop: false };
  const data = new Map();
  function writeCard(selected = 'Day', image = photo) {
    const raw = Cards.serialize(card);
    raw.chat = selected;
    data.set(path, CardCodec.writePng(image, Cards.serialize(card, 2), raw));
  }
  function writeChat(p, scenario, meta = {}, turns = []) {
    data.set(
      p,
      utf8.encode(
        [{ chat_metadata: { scenario, ...meta } }, { mes: 'Opening', send_date: 1 }, ...turns]
          .map((v) => JSON.stringify(v))
          .join('\n')
      )
    );
  }
  writeCard();
  writeChat(chat, 'Daylight');
  writeChat(other, 'Twilight');
  const source = {
    get paths() {
      return [...data.keys()];
    },
    size: (p) => data.get(p).length,
    read: async (p) => data.get(p),
  };
  const open = (cardOnly = false) => TavernSave.open(source, path, cardOnly);
  const paths = async (doc) => (await TavernSave.plan(source, doc, { live: true })).paths;
  return { data, card, writeCard, writeChat, open, paths, source };
}
async function change(doc, edit) {
  const ws = Byaf.workspace(doc);
  edit(ws);
  Object.assign(doc, await Byaf.apply(doc, ws));
}
test('clean rebase uses current IDs, loaded assets and turns, with no writes', async () => {
  const f = setup(),
    base = await f.open(),
    local = structuredClone(base);
  local.migration = { label: 'ignored' };
  delete local.tavern;
  assert(equal(local, base));
  f.data.set('characters/June/joy.png', photo);
  f.writeChat(chat, 'Revised', {}, [{ is_user: true, mes: 'Later', send_date: 5 }]);
  const remote = await f.open();
  const { doc, conflicts, dirty } = await reconcile(base, local, remote);
  assert.deepEqual(conflicts, []);
  assert.equal(dirty, false);
  assert(equal(doc, remote));
  assert.notEqual(doc.card, remote.card);
  assert.notEqual(doc.files, remote.files);
  assert.equal(doc.tavern, remote.tavern);
  assert.deepEqual(doc.migration, remote.migration);
  assert.deepEqual(await f.paths(doc), []);
  const ws = Byaf.workspace(doc);
  assert.equal(ws.character.images.length, 2);
  assert.equal(ws.scenarios[0].messages[0].text, 'Later');
});
test('independent card fields and nested keys merge, preserving explicit false, zero and deletions', async () => {
  const f = setup(),
    base = await f.open(),
    local = structuredClone(base);
  local.card.data.personality = 'Local';
  local.card.data.extensions.custom.count = 0;
  delete local.card.data.extensions.custom.drop;
  f.card.data.description = 'Remote';
  f.card.data.extensions.custom.visible = false;
  f.writeCard();
  const remote = await f.open();
  const original = structuredClone([base, local, remote]);
  const { doc, conflicts, dirty } = await reconcile(base, local, remote);
  assert.equal(dirty, true);
  assert.deepEqual(conflicts, []);
  assert.equal(doc.card.data.description, 'Remote');
  assert.equal(doc.card.data.personality, 'Local');
  assert.deepEqual(doc.card.data.extensions.custom, { count: 0, visible: false });
  assert.deepEqual(await f.paths(doc), [path]);
  doc.card.data.description = 'Detached';
  doc.files.clear();
  assert.deepEqual([base, local, remote], original);
});
test('conflicting arrays, deletion and escaped extension keys require explicit decisions', async () => {
  const f = setup(),
    base = await f.open(),
    local = structuredClone(base);
  local.card.data.tags = ['One'];
  delete local.card.data.extensions.custom.drop;
  local.card.data.extensions.custom['a/b~c'] = '<local>\x00' + 'x'.repeat(500);
  f.card.data.tags = ['Two'];
  f.card.data.extensions.custom.drop = true;
  f.card.data.extensions.custom['a/b~c'] = 'Remote';
  f.writeCard();
  const remote = await f.open();
  const { doc, conflicts } = await reconcile(base, local, remote);
  assert.deepEqual(doc.card.data.tags, ['One']);
  assert.deepEqual(conflicts.map((c) => c.key).sort(), [
    '/data/extensions/custom/a~1b~0c',
    '/data/extensions/custom/drop',
    '/data/tags',
  ]);
  assert(conflicts.every((c) => c.canKeep && c.local.length <= 161 && !/[<>\x00]/.test(c.local)));
  const chosen = await reconcile(
    base,
    local,
    remote,
    Object.fromEntries(conflicts.map((c) => [c.key, c.key.endsWith('/drop') ? 'local' : 'remote']))
  );
  assert.deepEqual(chosen.conflicts, []);
  assert.deepEqual(chosen.doc.card.data.tags, ['Two']);
  assert.equal(chosen.doc.card.data.extensions.custom['a/b~c'], 'Remote');
  assert(!Object.hasOwn(chosen.doc.card.data.extensions.custom, 'drop'));
  assert.deepEqual(await f.paths(chosen.doc), [path]);
});
test('chat edits follow native titles through reordering, extra chats, new replies and gallery additions', async () => {
  const f = setup(),
    base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => {
    ws.scenarios[0].narrative = 'Edited locally';
    ws.scenarios[0].exampleMessages.push({ text: 'Example', characterID: ws.character.id });
  });
  local.card.data.personality = 'Local';
  f.card.data.description = 'Remote';
  f.writeCard('Branch');
  f.writeChat(chat, 'Daylight', { byaf_model_settings: { temperature: 0 }, mes_examples_optional: false }, [
    { is_user: true, mes: 'Later', send_date: 5 },
  ]);
  f.writeChat('chats/June/New.jsonl', 'New');
  f.data.set('characters/June/joy.png', photo);
  const remote = await f.open();
  const { doc, conflicts } = await reconcile(base, local, remote);
  assert.deepEqual(conflicts, []);
  assert.equal(doc.card.data.personality, 'Local');
  assert.equal(doc.card.data.description, 'Remote');
  const current = Byaf.workspace(remote),
    ws = Byaf.workspace(doc);
  assert.deepEqual(ws.manifest, current.manifest);
  assert.equal(ws.scenarios[0].title, 'Branch');
  assert.deepEqual(ws.character.images, current.character.images);
  const day = ws.scenarios.find((s) => s.title === 'Day');
  assert.equal(day.narrative, 'Edited locally');
  assert.equal(day.exampleMessages[0].characterID, current.character.id);
  assert.equal(day.temperature, 0);
  assert.equal(day.canDeleteExampleMessages, false);
  assert.equal(day.messages[0].text, 'Later');
  assert.deepEqual(await f.paths(doc), [chat, path]);
});
test('same-field conflicts preserve incoming history for either choice', async () => {
  const f = setup(),
    base = await f.open(),
    local = structuredClone(base);
  local.card.data.description = 'Local';
  await change(local, (ws) => {
    ws.scenarios[0].narrative = 'Local scene';
  });
  f.card.data.description = 'Remote';
  f.writeCard();
  f.writeChat(chat, 'Remote scene', {}, [{ is_user: true, mes: 'Later', send_date: 5 }]);
  const remote = await f.open();
  const { doc, conflicts } = await reconcile(base, local, remote);
  assert.deepEqual(
    conflicts.map((c) => c.key),
    ['/data/description', '/scenarios/Day/narrative']
  );
  assert.equal(Byaf.workspace(doc).scenarios[0].narrative, 'Local scene');
  for (const side of ['local', 'remote']) {
    const result = await reconcile(
      base,
      local,
      remote,
      Object.fromEntries(conflicts.map((c) => [c.key, side]))
    );
    const s = Byaf.workspace(result.doc).scenarios[0];
    assert.deepEqual(result.conflicts, []);
    assert.equal(s.messages[0].text, 'Later');
    assert.equal(s.narrative, side === 'local' ? 'Local scene' : 'Remote scene');
    assert.deepEqual(await f.paths(result.doc), side === 'local' ? [chat, path] : []);
    assert.equal(result.dirty, side === 'local');
  }
});
test('long competing scenes offer both complete versions behind short previews', async () => {
  const f = setup(),
    base = await f.open(),
    local = structuredClone(base);
  const common = 'One more page from the log. '.repeat(12);
  const mine = common + 'West\n' + common + '<blue>';
  const theirs = common + 'East\n' + common + '<red>';
  await change(local, (ws) => (ws.scenarios[0].narrative = mine));
  f.writeChat(chat, theirs);
  const { conflicts } = await reconcile(base, local, await f.open());
  assert.equal(conflicts.length, 1);
  const [choice] = conflicts;
  assert.match(choice.local, /West/);
  assert.match(choice.remote, /East/);
  assert(choice.local.length <= 161 && choice.remote.length <= 161);
  assert.deepEqual(choice.full, { local: mine, remote: theirs });
});
test('a deleted native chat cannot be recreated by a stale edit or explicit keep', async () => {
  const f = setup(),
    base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => {
    ws.scenarios[1].narrative = 'Edited';
  });
  f.data.delete(other);
  const remote = await f.open();
  const c = await reconcile(base, local, remote);
  assert.equal(c.conflicts.length, 1);
  const [{ key, canKeep }] = c.conflicts;
  assert.equal(canKeep, false);
  const rejected = await reconcile(base, local, remote, { [key]: 'local' });
  assert.deepEqual(rejected.conflicts, c.conflicts);
  const accepted = await reconcile(base, local, remote, { [key]: 'remote' });
  assert.deepEqual(accepted.conflicts, []);
  assert.deepEqual(await f.paths(accepted.doc), []);
  assert.equal(accepted.dirty, false);
});
test('independent gallery additions and a new backdrop keep every current picture', async () => {
  const f = setup();
  f.data.set('characters/June/joy.png', photo);
  const base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => {
    const img = { label: 'Smile', path: 'images/new.png' };
    ws.character.images.push(img);
    ws.files.set(Byaf.imagePath(ws, img), photo);
    ws.files.set('backgrounds/new.png', photo);
    ws.scenarios[0].backgroundImage = 'backgrounds/new.png';
  });
  f.data.set('characters/June/angry.png', photo);
  f.writeChat(chat, 'Changed remotely');
  const remote = await f.open();
  const { doc, conflicts } = await reconcile(base, local, remote);
  assert.deepEqual(conflicts, []);
  const ws = Byaf.workspace(doc),
    current = Byaf.workspace(remote);
  assert.deepEqual(ws.character.images.slice(0, -1), current.character.images);
  assert.equal(ws.character.images.at(-1).label, 'Smile');
  assert.equal(ws.scenarios[0].narrative, 'Changed remotely');
  assert.equal(ws.scenarios[0].backgroundImage, 'backgrounds/new.png');
  assert.deepEqual(await f.paths(doc), [
    'characters/June/Smile.png',
    'user/images/June/Quill background.png',
    chat,
  ]);
});
test('backgrounds match by unique bytes across different projections and scene orders', async () => {
  const f = setup();
  const night = new Uint8Array(readFileSync('assets/lyra.png'));
  f.data.set('backgrounds/day.png', photo);
  f.data.set('backgrounds/night.png', night);
  f.writeChat(chat, 'Daylight', { chat_backgrounds: ['backgrounds/day.png'] });
  f.writeChat(other, 'Twilight', { chat_backgrounds: ['backgrounds/night.png'] });
  const base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => {
    ws.scenarios[0].backgroundImage = ws.scenarios[1].backgroundImage;
  });
  f.writeCard('Branch');
  const remote = await f.open();
  const { doc, conflicts } = await reconcile(base, local, remote);
  assert.deepEqual(conflicts, []);
  const ws = Byaf.workspace(doc);
  assert.equal(ws.scenarios[1].backgroundImage, Byaf.workspace(remote).scenarios[0].backgroundImage);
  assert.deepEqual(await f.paths(doc), [chat]);
});
test('a revised gallery file or dropped attachment needs a separate copy', async () => {
  const f = setup();
  f.data.set('characters/June/joy.png', photo);
  const base = await f.open(),
    local = structuredClone(base);
  const ws = Byaf.workspace(local);
  local.files.set(
    'quill-byaf/' + Byaf.imagePath(ws, ws.character.images[1]),
    new Uint8Array(readFileSync('assets/lyra.png'))
  );
  const remote = await f.open();
  const { doc, conflicts } = await reconcile(base, local, remote);
  assert(conflicts.some((c) => !c.canKeep));
  assert(equal(doc, remote));
  assert.deepEqual(await f.paths(doc), []);
});
test('a local swipe only follows an unchanged reply, never a rewritten conversation', async () => {
  const f = setup();
  const reply = { mes: 'Old', send_date: 5, swipes: ['Old', 'Alternate'], swipe_id: 0 };
  f.writeChat(chat, 'Daylight', {}, [reply]);
  const base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => {
    ws.scenarios[0].messages[0].outputs[1].activeTimestamp = new Date(10).toISOString();
  });
  const turn = { mes: 'After', is_user: true, send_date: 12 };
  f.writeChat(chat, 'Daylight', {}, [reply, turn]);
  const remote = await f.open();
  const result = await reconcile(base, local, remote);
  assert.deepEqual(result.conflicts, []);
  assert.equal(Byaf.workspace(result.doc).scenarios[0].messages.at(-1).text, 'After');
  assert.deepEqual(await f.paths(result.doc), [chat]);
  f.writeChat(chat, 'Daylight', {}, [{ ...reply, swipes: ['Old', 'Revised'] }, turn]);
  const rewritten = await f.open();
  const blocked = await reconcile(base, local, rewritten);
  assert(blocked.conflicts.some((c) => !c.canKeep));
  assert.deepEqual(await f.paths(blocked.doc), []);
});
test('links require the same import and baseline, with support for replayed older links', async () => {
  const f = setup(),
    base = await f.open(),
    local = structuredClone(base);
  local.card.data.description = 'Local';
  f.writeChat(chat, 'Incoming');
  const remote = await f.open();
  for (const changes of [
    { signature: remote.tavern.signature },
    { path: 'characters/Other.png' },
    { cardOnly: true },
  ]) {
    await assert.rejects(
      reconcile(base, { ...local, tavern: { ...local.tavern, ...changes } }, remote),
      /same character|comparison/
    );
  }
  delete local.tavern.scripts;
  delete local.tavern.signature;
  const result = await reconcile(base, local, remote);
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.doc.card.data.description, 'Local');
  assert.equal(Byaf.workspace(result.doc).scenarios[0].narrative, 'Incoming');
  assert.deepEqual(await f.paths(result.doc), [path]);
});
test('an imported card-only draft keeps all opaque extension values through a simultaneous edit', async () => {
  const f = setup();
  f.card.data.extensions.custom.nested = {
    captions: { fr: 'Bienvenue' },
    target: null,
    sequence: [0, false, {}, ''],
  };
  f.writeCard();
  const base = await f.open(true),
    local = structuredClone(base);
  local.card.data.extensions.custom.nested.captions.de = 'Willkommen';
  f.card.data.extensions.custom.nested.captions.it = 'Benvenuto';
  f.writeCard();
  const remote = await f.open(true);
  const { doc, conflicts } = await reconcile(base, local, remote);
  assert.deepEqual(conflicts, []);
  assert.equal(doc.tavern.cardOnly, true);
  assert.deepEqual(doc.card.data.extensions.custom.nested, {
    captions: { fr: 'Bienvenue', it: 'Benvenuto', de: 'Willkommen' },
    target: null,
    sequence: [0, false, {}, ''],
  });
  assert.deepEqual(await f.paths(doc), [path]);
});
test('direct cover replacement is independent of incoming edits and never loses the previous image', async () => {
  const f = setup(),
    base = await f.open(),
    local = structuredClone(base);
  local.portrait = new Uint8Array(readFileSync('assets/lyra.png'));
  Object.assign(local.card.data.assets[0], { uri: 'ccdefault:', ext: 'png' });
  f.card.data.description = 'Incoming';
  f.writeCard();
  const remote = await f.open();
  const { doc, conflicts } = await reconcile(base, local, remote);
  assert.deepEqual(conflicts, []);
  assert.equal(doc.portrait, local.portrait);
  assert.equal(doc.card.data.description, 'Incoming');
  assert.deepEqual(await f.paths(doc), ['characters/June/Original portrait.png', path]);
});
test('undocumented local scenario fields are never thrown away without an explicit choice', async () => {
  const f = setup(),
    base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => {
    ws.scenarios[0].custom = { important: true };
  });
  const remote = await f.open();
  const { doc, conflicts } = await reconcile(base, local, remote);
  assert(conflicts.some((c) => !c.canKeep));
  assert.deepEqual(await f.paths(doc), []);
});
test('removing, reassigning, or changing the hidden metadata of a saved greeting requires a separate copy', async () => {
  const f = setup(),
    base = await f.open(),
    remote = await f.open();
  for (const changeOpening of [
    (scene) => {
      scene.firstMessages = [];
    },
    (scene) => {
      scene.firstMessages[0].characterID = 'someone else';
    },
    (scene) => {
      scene.firstMessages[0].updatedAt = new Date(9).toISOString();
    },
    (scene) => {
      scene.messages.push({ type: 'human', text: 'Unmapped change' });
    },
  ]) {
    const local = structuredClone(base);
    await change(local, (ws) => changeOpening(ws.scenarios[0]));
    const { doc, conflicts } = await reconcile(base, local, remote);
    assert(
      conflicts.some((c) => !c.canKeep),
      String(changeOpening)
    );
    assert.deepEqual(await f.paths(doc), []);
  }
});
test('a local greeting edit must not insert a second opening when the host added swipes', async () => {
  const f = setup(),
    base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => {
    ws.scenarios[0].firstMessages[0].text = 'New';
  });
  f.data.set(
    chat,
    utf8.encode(
      [
        JSON.stringify({ chat_metadata: { scenario: 'Daylight' } }),
        JSON.stringify({ mes: 'Opening', send_date: 1, swipes: ['Opening', 'Alternate'], swipe_id: 0 }),
      ].join('\n')
    )
  );
  const remote = await f.open();
  const { doc, conflicts } = await reconcile(base, local, remote);
  assert(conflicts.some((c) => !c.canKeep));
  assert.deepEqual(await f.paths(doc), []);
  assert.equal(Byaf.workspace(doc).scenarios[0].messages[0].outputs.length, 2);
});
test('all 343 scalar transitions distinguish snapshots with missing, false, zero, empty or null values', async () => {
  const cases = [undefined, null, false, true, 0, '', 'Text'];
  const snapshot = (value) => ({
    card: { data: { extensions: value === undefined ? {} : { setting: value } } },
    files: new Map(),
    portrait: null,
  });
  for (const a of cases)
    for (const b of cases)
      for (const c of cases) {
        const { doc, conflicts, dirty } = await reconcile(snapshot(a), snapshot(b), snapshot(c));
        const expected = b === a ? c : b;
        assert.deepEqual(doc.card, snapshot(expected).card);
        assert.equal(dirty, expected !== c);
        assert.equal(conflicts.length, Number(new Set([a, b, c]).size === 3));
      }
});
function addScenario(ws, title, copy = true) {
  const source = ws.manifest.scenarios[0].slice('scenarios/'.length, -5);
  const id = 'scenarios/' + crypto.randomUUID() + (copy ? '--from-' + source : '') + '.json';
  const scene = structuredClone(ws.scenarios[0]);
  scene.title = title;
  scene.narrative = 'A different story';
  scene.firstMessages = [{ text: 'Welcome to a new story', characterID: ws.character.id }];
  scene.exampleMessages = [{ text: 'An example', characterID: ws.character.id }];
  scene.temperature = 0;
  scene.canDeleteExampleMessages = false;
  if (!copy) scene.messages = [];
  ws.scenarios.push(scene);
  ws.manifest.scenarios.push(id);
}
test('a duplicate and a new chat preserve the right native attachments, speaker IDs, settings and background through live save', async () => {
  const f = setup();
  const bg = 'backgrounds/day.png';
  f.data.set(bg, photo);
  const turn = { mes: 'Question', is_user: true, send_date: 2, extra: { hidden: 'Day turn' } };
  f.writeChat(chat, 'Daylight', { chat_backgrounds: [bg], hidden: 'Day header' }, [turn]);
  f.writeChat(other, 'Twilight', { hidden: 'Other header' }, [{ ...turn, extra: { hidden: 'Other turn' } }]);
  const base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => {
    addScenario(ws, 'Alternate');
    addScenario(ws, 'Unrelated', false);
  });
  f.card.data.description = 'Remote';
  f.writeCard('Branch');
  f.writeChat('chats/June/Other.jsonl', 'Third', {}, [{ ...turn, mes: 'Arrived later' }]);
  const remote = await f.open();
  const { doc, conflicts } = await reconcile(base, local, remote);
  assert.deepEqual(conflicts, []);
  const ws = Byaf.workspace(doc),
    current = Byaf.workspace(remote);
  const day = current.scenarios.findIndex((s) => s.title === 'Day');
  const currentId = current.manifest.scenarios[day].slice('scenarios/'.length, -5);
  assert(ws.manifest.scenarios.at(-2).endsWith('--from-' + currentId + '.json'));
  assert.equal(ws.scenarios[0].title, 'Branch');
  for (const scene of ws.scenarios.slice(-2)) {
    assert.equal(scene.firstMessages[0].characterID, current.character.id);
    assert.equal(scene.exampleMessages[0].characterID, current.character.id);
    assert.equal(scene.backgroundImage, current.scenarios[day].backgroundImage);
  }
  const review = await TavernSave.plan(f.source, doc, { live: true });
  const copy = 'chats/June/Alternate.jsonl',
    fresh = 'chats/June/Unrelated.jsonl';
  assert.deepEqual(review.paths, [copy, fresh]);
  const output = new Map(f.data);
  await TavernSave.commit(review, {
    password: crypto.randomUUID(),
    read: async (p) => output.get(p) ?? null,
    backup: async (blob) => blob,
    write: async (p, bytes) => {
      assert(!output.has(p));
      output.set(p, bytes);
    },
  });
  for (const [p, bytes] of f.data) assert.deepEqual(output.get(p), bytes);
  for (const p of [copy, fresh]) {
    const [header, opening, ...rest] = new TextDecoder()
      .decode(output.get(p))
      .trim()
      .split('\n')
      .map((row) => JSON.parse(row));
    const meta = header.chat_metadata;
    assert.equal(meta.scenario, 'A different story');
    assert.equal(meta.mes_examples_optional, false);
    assert.equal(meta.byaf_model_settings.temperature, 0);
    assert.equal(meta.mes_example, '<START>\nAn example');
    assert.deepEqual(meta.chat_backgrounds, [bg]);
    assert.equal(meta.hidden, p === copy ? 'Day header' : undefined);
    assert.equal(opening.mes, 'Welcome to a new story');
    assert.deepEqual(rest, p === copy ? [turn] : []);
  }
});
test('matching chat names, missing origins and changed source histories cannot silently redirect a duplicate', async () => {
  for (const reason of [
    'collision',
    'removed',
    'new turn',
    'revised opening',
    'forged ID',
    'untagged history',
  ]) {
    const f = setup(),
      turn = { is_user: true, mes: 'Original', send_date: 3 };
    f.writeChat(chat, 'Daylight', {}, [turn]);
    const base = await f.open(),
      local = structuredClone(base);
    await change(local, (ws) => {
      addScenario(ws, 'Branch copy');
      if (reason === 'forged ID')
        ws.manifest.scenarios[2] =
          'scenarios/' + crypto.randomUUID() + '--from-' + crypto.randomUUID() + '.json';
      if (reason === 'untagged history')
        ws.manifest.scenarios[2] = 'scenarios/' + crypto.randomUUID() + '.json';
    });
    if (reason === 'collision') f.writeChat('chats/June/branch COPY.jsonl', 'Incoming');
    if (reason === 'removed') {
      f.data.delete(chat);
      f.writeCard('Branch');
    }
    if (reason === 'new turn')
      f.writeChat(chat, 'Daylight', {}, [turn, { mes: 'Arrived later', send_date: 4 }]);
    if (reason === 'revised opening')
      f.data.set(
        chat,
        utf8.encode(new TextDecoder().decode(f.data.get(chat)).replace('Opening', 'Different'))
      );
    const remote = await f.open();
    const { doc, conflicts } = await reconcile(base, local, remote);
    assert(
      conflicts.some((c) => !c.canKeep),
      reason
    );
    assert.deepEqual(await f.paths(doc), [], reason);
  }
});
test('long previews show the first difference even near the end, without changing the values selected', async () => {
  const f = setup(),
    base = await f.open(),
    local = structuredClone(base);
  const shared = 'Same beginning. '.repeat(100);
  local.card.data.description = shared + 'Local ending';
  f.card.data.description = shared + 'Remote ending';
  f.writeCard();
  const remote = await f.open();
  const { doc, conflicts } = await reconcile(base, local, remote);
  const [c] = conflicts;
  assert.match(c.local, /Local ending/);
  assert.match(c.remote, /Remote ending/);
  assert(c.local.length <= 161 && c.remote.length <= 161);
  assert.equal(doc.card.data.description, local.card.data.description);
  const chosen = await reconcile(base, local, remote, { [c.key]: 'remote' });
  assert.equal(chosen.doc.card.data.description, f.card.data.description);
});
test('a preferred duplicate survives successive incoming turns on another chat before publishing', async () => {
  const f = setup();
  let base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => {
    addScenario(ws, 'Priority');
    for (const list of [ws.scenarios, ws.manifest.scenarios]) list.unshift(list.pop());
  });
  const turns = [];
  for (let n = 1; n <= 2; n++) {
    turns.push({ mes: 'New ' + n, is_user: true, send_date: 10 + n });
    f.writeChat(other, 'Twilight', {}, turns);
    const remote = await f.open();
    const { doc, conflicts } = await reconcile(base, local, remote);
    assert.deepEqual(conflicts, []);
    const ws = Byaf.workspace(doc);
    assert.equal(ws.scenarios[0].title, 'Priority');
    assert.equal(ws.scenarios.find((s) => s.title === 'Branch').messages.length, n);
    const source = Byaf.workspace(remote).manifest.scenarios[0].slice('scenarios/'.length, -5);
    assert(ws.manifest.scenarios[0].endsWith('--from-' + source + '.json'));
    assert.deepEqual(await f.paths(doc), ['chats/June/Priority.jsonl', path]);
    base = remote;
    local = doc;
  }
});
const pixel = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  )
);
function promote(ws, index) {
  const images = ws.character.images;
  images.unshift(...images.splice(index, 1));
}
async function verifyPortraits(doc, labels, cover) {
  function check(result) {
    assert.deepEqual(Byaf.summary(result).portraits, labels);
    assert(Byaf.equal(result.portrait, cover));
    const icons = result.card.data.assets.filter((a) => a.type === 'icon');
    assert.equal(icons.length, labels.length);
    assert.equal(icons[0].name, 'main');
    const ws = Byaf.workspace(result);
    for (const [i, img] of ws.character.images.entries()) {
      const key = 'quill-byaf/' + Byaf.imagePath(ws, img);
      assert.equal(CardIO.pathOf(icons[i]), key);
      assert(Byaf.equal(result.files.get(key), ws.files.get(Byaf.imagePath(ws, img))));
    }
    assert(Byaf.equal(result.files.get(CardIO.pathOf(icons[0])), result.portrait));
  }
  check(doc);
  for (const format of ['byaf', 'charx']) {
    const bytes = await CardIO.export(doc, format);
    check(await CardIO.open(bytes, 'June.' + format));
  }
}
test('Make main keeps the selected gallery asset first through native refresh, BYAF and CHARX', async () => {
  const f = setup(),
    smiling = new Uint8Array(readFileSync('assets/lyra.png'));
  f.data.set('characters/June/smiling.png', smiling);
  const base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => promote(ws, 1));
  f.writeChat(chat, 'Dawn');
  const remote = await f.open();
  const { doc, conflicts } = await reconcile(base, local, remote);
  assert.deepEqual(conflicts, []);
  assert.equal(Byaf.workspace(doc).scenarios[0].narrative, 'Dawn');
  await verifyPortraits(doc, ['smiling', 'main'], smiling);
  assert.deepEqual(await f.paths(doc), ['characters/June/Original portrait.png', path]);
});
test('new gallery portrait promoted to main keeps its order through incoming additions and repeated refresh', async () => {
  const f = setup();
  f.data.set('characters/June/happy.png', photo);
  const base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => {
    const image = { label: 'New cover', path: 'images/new.png' };
    ws.files.set(Byaf.imagePath(ws, image), pixel);
    ws.character.images.push(image);
    promote(ws, 1);
    promote(ws, 2);
  });
  f.data.set('characters/June/sad.png', photo);
  const remote = await f.open();
  const { doc, conflicts } = await reconcile(base, local, remote);
  assert.deepEqual(conflicts, []);
  await verifyPortraits(doc, ['New cover', 'happy', 'main', 'sad'], pixel);
  assert.deepEqual(await f.paths(doc), ['characters/June/Original portrait.png', path]);
  f.writeChat(other, 'Newer');
  const next = await reconcile(remote, doc, await f.open());
  assert.deepEqual(next.conflicts, []);
  await verifyPortraits(next.doc, ['New cover', 'happy', 'main', 'sad'], pixel);
  assert.deepEqual(await f.paths(next.doc), ['characters/June/Original portrait.png', path]);
});
test('Change portrait refreshes the projected cover asset while keeping existing native pictures', async () => {
  const f = setup();
  f.data.set('characters/June/happy.png', photo);
  const base = await f.open(),
    local = structuredClone(base);
  local.portrait = pixel;
  Object.assign(local.card.data.assets[0], { uri: 'ccdefault:', ext: 'png' });
  f.writeChat(chat, 'Dawn');
  const { doc, conflicts } = await reconcile(base, local, await f.open());
  assert.deepEqual(conflicts, []);
  await verifyPortraits(doc, ['main', 'main', 'happy'], pixel);
  assert.deepEqual(await f.paths(doc), ['characters/June/Original portrait.png', path]);
});
test('a missing or replaced selected gallery asset requires review and leaves the current cover untouched', async () => {
  const f = setup();
  f.data.set('characters/June/smiling.png', pixel);
  const base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => promote(ws, 1));
  for (const reason of ['replaced', 'removed']) {
    if (reason === 'replaced') f.data.set('characters/June/smiling.png', photo);
    else f.data.delete('characters/June/smiling.png');
    const remote = await f.open();
    const { doc, conflicts } = await reconcile(base, local, remote);
    assert(
      conflicts.some((c) => !c.canKeep),
      reason
    );
    assert(equal(doc, remote));
    const choices = Object.fromEntries(conflicts.map((c) => [c.key, 'remote']));
    const accepted = await reconcile(base, local, remote, choices);
    assert.deepEqual(accepted.conflicts, []);
    assert.deepEqual(await f.paths(accepted.doc), []);
  }
});
test('a gallery-only refresh can reorder existing portraits without generating synthetic chats', async () => {
  const f = setup();
  f.data.delete(chat);
  f.data.delete(other);
  f.data.set('characters/June/smiling.png', pixel);
  const base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => promote(ws, 1));
  f.data.set('characters/June/angry.png', photo);
  const { doc, conflicts } = await reconcile(base, local, await f.open());
  assert.deepEqual(conflicts, []);
  await verifyPortraits(doc, ['smiling', 'main', 'angry'], pixel);
  assert.deepEqual(await f.paths(doc), ['characters/June/Original portrait.png', path]);
});
test('a duplicate gallery label with identical bytes cannot be silently assigned to a different file', async () => {
  const f = setup();
  f.data.set('characters/June/smiling.png', pixel);
  const base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => promote(ws, 1));
  f.data.set('characters/June/other/smiling.png', pixel);
  const remote = await f.open();
  assert.equal(Byaf.summary(remote).portraits.length, 3);
  const { doc, conflicts } = await reconcile(base, local, remote);
  assert(conflicts.some((c) => !c.canKeep));
  assert.deepEqual(await f.paths(doc), []);
});
test('concurrent cover decisions keep the selected gallery order or the new host cover', async () => {
  const f = setup();
  f.data.set('characters/June/smiling.png', pixel);
  const base = await f.open(),
    local = structuredClone(base);
  await change(local, (ws) => promote(ws, 1));
  f.writeCard('Day', new Uint8Array(readFileSync('assets/lyra.png')));
  const remote = await f.open();
  const { conflicts } = await reconcile(base, local, remote);
  assert.deepEqual(
    conflicts.map((c) => c.key),
    ['/portrait']
  );
  for (const side of ['local', 'remote']) {
    const result = await reconcile(base, local, remote, { '/portrait': side });
    assert.deepEqual(result.conflicts, []);
    const expected = side === 'local' ? local : remote;
    assert.deepEqual(Byaf.summary(result.doc).portraits, Byaf.summary(expected).portraits);
    assert(
      Byaf.equal(result.doc.portrait, result.doc.files.get(CardIO.pathOf(result.doc.card.data.assets[0])))
    );
    assert(Byaf.equal(result.doc.portrait, expected.portrait));
    assert.deepEqual(
      await f.paths(result.doc),
      side === 'local' ? ['characters/June/Original portrait.png', path] : []
    );
  }
});
