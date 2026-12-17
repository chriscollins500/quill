// Run the installed entry point in an isolated realm. Only module bindings,
// DOM, native reads and the timer are supplied by this test. Drive one poll at
// a time and count forbidden requests outside the extension's error handlers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Script } from 'node:vm';
import '../js/tavern-live.js';

const base = 'http://127.0.0.1:8888';
const path = '/scripts/extensions/third-party/Quill-Live/';
const source = readFileSync(new URL('../extensions/Quill-Live/index.js', import.meta.url), 'utf8');
const program = new Script(
  "'use strict';\n" +
    source
      .replace(/^import .* from .*;$/gm, '')
      .replaceAll('import.meta.url', JSON.stringify(base + path + 'index.js')),
  { filename: 'extensions/Quill-Live/index.js' }
);
const file = 'Azul + Rain.png',
  name = 'Dusk',
  unsent = 'Which way?\nStay here.';
const jsonl = (rows) => new TextEncoder().encode(rows.map((r) => JSON.stringify(r)).join('\r\n') + '\r\n');
const initial = () => [
  { chat_metadata: { integrity: 'v1', scenario: 'At the shore.', system_prompt: 'Be kind.' } },
  { name: 'Azul', mes: 'Morning.' },
  { name: 'Reader', is_user: true, mes: 'Hello!' },
  { name: 'Azul', mes: 'Hello.', swipes: ['Hello.', 'Hi.'], swipe_id: 0 },
];
const card = (avatar, description = 'Original') => ({
  avatar,
  chat: name,
  name: 'Azul',
  description,
  json_data: JSON.stringify({ description }),
});
function events() {
  const callbacks = new Map();
  return {
    on(k, fn) {
      if (!callbacks.has(k)) callbacks.set(k, []);
      callbacks.get(k).push(fn);
    },
    emit(k, e) {
      for (const fn of callbacks.get(k) ?? []) fn(e);
    },
  };
}

function runtime() {
  const bus = events(),
    ui = events();
  const nodes = {
    avatar_url_pole: { value: file },
    form_create: { id: 'form_create', getAttribute: () => 'editcharacter' },
    send_textarea: { value: unsent },
    bg1: { style: {} },
    add_avatar_button: { files: [] },
  };
  const rows = initial();
  const app = {
    generating: false,
    dialog: false,
    warnings: [],
    reads: [],
    blocked: [],
    redraws: [],
    edits: [],
    cards: new Map([[file, card(file, 'Published')]]),
    disk: structuredClone(rows),
    journal: JSON.parse(
      readFileSync(new URL('../extensions/Quill-Live/changes.json', import.meta.url), 'utf8')
    ),
  };
  const host = {
    this_chid: '1',
    characters: [card('Else.png'), card(file)],
    chat: rows.slice(1),
    chat_metadata: rows[0].chat_metadata,
    event_types: { APP_READY: 'ready', CHARACTER_EDITED: 'edited', CHAT_CHANGED: 'chat' },
    eventSource: bus,
    isGenerating: () => app.generating,
    isChatSaving: false,
    swipeState: 'none',
    menu_type: 'character_edit',
    selected_button: 'character_edit',
    getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
    getThumbnailUrl: (kind, f) => '/thumbnail?type=' + kind + '&file=' + encodeURIComponent(f),
    setCharacterName(v) {
      host.name2 = v;
    },
    select_selected_character(id, opts) {
      app.edits.push([Number(id), opts.switchMenu]);
      nodes.avatar_url_pole.value = host.characters[id].avatar;
    },
    printCharacters(reset) {
      app.redraws.push(reset);
    },
    ensureMessageMediaIsArray() {},
    refreshSwipeButtons() {},
    updateMessageElement() {},
    addOneMessage() {},
  };
  function allow(value, method, settings) {
    if (value.origin !== base || settings.redirect !== 'error' || settings.mode !== 'same-origin')
      return false;
    if (method === 'POST')
      return ['/api/characters/get', '/api/chats/get'].includes(value.pathname) && !value.search;
    if (method !== 'GET') return false;
    if (value.pathname === path + 'changes.json') return true;
    return [...app.cards.keys()].some(
      (k) =>
        value.pathname + value.search === host.getThumbnailUrl('avatar', k) ||
        value.pathname === '/characters/' + encodeURIComponent(k)
    );
  }
  async function request(url, opts = {}) {
    const target = new URL(url, base),
      route = target.pathname,
      method = opts.method ?? 'GET';
    if (!allow(target, method, opts)) {
      app.blocked.push([method, target.href]);
      throw Error('Unapproved request');
    }
    app.reads.push(route);
    if (route === path + 'changes.json') return Response.json(app.journal);
    if (method === 'GET') return new Response('image bytes');
    const args = JSON.parse(opts.body);
    if (!app.cards.has(args.avatar_url)) {
      app.blocked.push(['unknown avatar', args.avatar_url]);
      throw Error('Unknown avatar');
    }
    if (route === '/api/chats/get' && (args.file_name !== name || args.avatar_url !== file)) {
      app.blocked.push(['wrong chat', args.file_name]);
      throw Error('Wrong chat');
    }
    const response = Response.json(route === '/api/chats/get' ? app.disk : app.cards.get(args.avatar_url));
    app.onRead?.(route);
    return response;
  }
  const timers = new Map();
  let id = 0;
  const realm = {
    URL,
    TextEncoder,
    TextDecoder,
    crypto,
    performance: { timeOrigin: 1 },
    AbortSignal,
    host,
    selected_group: null,
    DOMPurify: { sanitize: (s) => s },
    background_settings: { url: 'none' },
    updateWorldInfoList: async () => {
      app.world = (app.world || 0) + 1;
    },
    document: {
      addEventListener: ui.on,
      getElementById: (k) => nodes[k],
      images: [],
      documentElement: { dataset: {} },
      querySelector: (s) => (app.dialog && s.includes('dialog[open]') ? {} : null),
      querySelectorAll: () => [],
    },
    window: { addEventListener: ui.on, toastr: { warning: (s) => app.warnings.push(s) } },
    setTimeout(fn) {
      timers.set(++id, fn);
      return id;
    },
    clearTimeout(i) {
      timers.delete(i);
    },
    fetch: request,
  };
  program.runInNewContext(realm);
  bus.emit('ready');
  async function poll() {
    assert.equal(timers.size, 1);
    const [timer, fn] = timers.entries().next().value;
    timers.delete(timer);
    await fn();
    assert.deepEqual(app.blocked, [], 'the companion may only fetch native reads and this profile journal');
    assert.equal(nodes.send_textarea.value, unsent);
  }
  async function save(update, avatar = file) {
    const png = 'characters/' + avatar,
      chat = 'chats/' + file.slice(0, -4) + '/' + name + '.jsonl';
    const before = new Map(),
      changes = new Map(),
      paths = [png];
    if (update) {
      before.set(chat, jsonl(app.disk));
      update(app.disk);
      changes.set(chat, jsonl(app.disk));
      paths.push(chat);
    }
    const e = await TavernLive.event({ path: png, paths }, changes, before);
    app.journal = JSON.parse(
      new TextDecoder().decode(TavernLive.append(new TextEncoder().encode(JSON.stringify(app.journal)), e))
    );
    return e;
  }
  return Object.assign(app, { poll, save, bus, ui, nodes, host, realm });
}

const update = (rows) => {
  Object.assign(rows[0].chat_metadata, { integrity: 'v2', scenario: 'On the pier.' });
  rows[1].mes = 'Evening.';
};
const updates = (app) => app.reads.filter((p) => p !== path + 'changes.json');

test('automatic sync never overlays a locally changed scenario or reply and retries once resolved', async () => {
  for (const change of ['scenario', 'message']) {
    const a = runtime();
    await a.save(update);
    if (change === 'scenario') a.host.chat_metadata.scenario = 'Uncommitted scene';
    else a.host.chat[0].mes = 'Uncommitted greeting';
    const snapshot = structuredClone([a.host.characters, a.host.chat_metadata, a.host.chat]);
    await a.poll();
    assert.deepEqual([a.host.characters, a.host.chat_metadata, a.host.chat], snapshot);
    assert.deepEqual(a.redraws, []);
    assert.equal(a.warnings.length, 1);
    a.host.chat_metadata.scenario = initial()[0].chat_metadata.scenario;
    a.host.chat[0].mes = initial()[1].mes;
    await a.poll();
    assert.equal(a.host.chat[0].mes, 'Evening.');
    assert.equal(a.host.chat_metadata.integrity, 'v2');
    assert.deepEqual(a.redraws, [false]);
  }
});

test('a later native disk change invalidates the chat digest without partially updating memory', async () => {
  const a = runtime();
  await a.save(update);
  const planned = structuredClone(a.disk);
  a.disk[2].mes = 'Changed after Quill verified the save';
  await a.poll();
  assert.deepEqual([{ chat_metadata: a.host.chat_metadata }, ...a.host.chat], initial());
  assert.equal(a.host.characters[1].description, 'Original');
  assert.deepEqual(a.edits, []);
  a.disk = planned;
  await a.poll();
  assert.equal(a.host.characters[1].description, 'Published');
  assert.equal(a.host.chat_metadata.scenario, 'On the pier.');
});

test('generation, save, swipe, dialog, card creation and dirty editor defer changes through the matching native save', async () => {
  const a = runtime();
  await a.save(update);
  for (const [state, k, busy] of [
    [a, 'generating', true],
    [a.host, 'isChatSaving', true],
    [a.host, 'swipeState', 'swiping'],
    [a, 'dialog', true],
    [a.host, 'menu_type', 'create'],
    [a.nodes.add_avatar_button, 'files', [{}]],
  ]) {
    const previous = state[k];
    state[k] = busy;
    await a.poll();
    state[k] = previous;
  }
  a.ui.emit('input', { target: { form: a.nodes.form_create } });
  await a.poll();
  a.bus.emit('edited', { detail: { character: a.host.characters[0] } });
  await a.poll();
  assert.deepEqual(updates(a), []);
  assert.equal(a.host.chat_metadata.integrity, 'v1');
  a.bus.emit('edited', { detail: { character: a.host.characters[1] } });
  await a.poll();
  assert.deepEqual(a.edits, [[1, false]]);
  assert.equal(a.host.chat_metadata.integrity, 'v2');
});

test('blur after a completed card autosave unblocks delivery, while a different value stays protected', async () => {
  for (const next of ['Saved', 'Still editing']) {
    const a = runtime();
    const target = { form: a.nodes.form_create, value: 'Saved' };
    const saved = () => a.bus.emit('edited', { detail: { character: a.host.characters[1] } });
    a.ui.emit('input', { type: 'input', target });
    saved();
    target.value = next;
    a.ui.emit('change', { type: 'change', target });
    await a.save(update);
    await a.poll();
    if (next !== 'Saved') {
      assert.deepEqual(updates(a), []);
      assert.equal(a.host.chat_metadata.integrity, 'v1');
      saved();
      await a.poll();
    }
    assert.equal(a.host.chat_metadata.integrity, 'v2');
  }
});

test('an older card save cannot acknowledge a newer form value on the same avatar', async () => {
  const a = runtime();
  const field = { form: a.nodes.form_create, name: 'description', value: 'First' };
  const save = (description) => a.bus.emit('edited', { detail: { character: card(file, description) } });
  a.ui.emit('input', { type: 'input', target: field });
  field.value = 'Second\nline';
  a.ui.emit('input', { type: 'input', target: field });
  save('First');
  await a.save(update);
  await a.poll();
  assert.deepEqual(updates(a), []);
  assert.equal(a.host.chat_metadata.integrity, 'v1');
  save('Second\r\nline');
  await a.poll();
  assert.equal(a.host.chat_metadata.integrity, 'v2');
});

test('a save must acknowledge every edited field, including normalized tags and depth values', async () => {
  const a = runtime();
  for (const [name, value] of [
    ['tags', 'blue, , sunset '],
    ['depth_prompt_depth', '0'],
    ['depth_prompt_prompt', 'Keep quiet.'],
    ['talkativeness', '0.8'],
  ]) {
    const target = { form: a.nodes.form_create, name, value };
    a.ui.emit('input', { type: 'input', target });
  }
  await a.save(update);
  const save = (tags, depth) => {
    const data = {
      tags,
      extensions: { talkativeness: '0.8', depth_prompt: { prompt: 'Keep quiet.', depth } },
    };
    a.bus.emit('edited', { detail: { character: { avatar: file, data } } });
  };
  save(['blue'], 0);
  await a.poll();
  save(['blue', 'sunset'], 4);
  await a.poll();
  assert.deepEqual(updates(a), []);
  save(['blue', 'sunset'], 0);
  await a.poll();
  assert.equal(a.host.chat_metadata.integrity, 'v2');
});

test('a client that becomes busy during an authenticated read defers the complete update', async () => {
  const a = runtime();
  await a.save(update);
  a.onRead = (route) => {
    if (route === '/api/chats/get') a.generating = true;
  };
  await a.poll();
  assert.equal(a.host.chat_metadata.integrity, 'v1');
  assert.equal(a.host.chat[0].mes, 'Morning.');
  assert.deepEqual(a.redraws, []);
  a.onRead = null;
  a.generating = false;
  await a.poll();
  assert.equal(a.host.chat[0].mes, 'Evening.');
});

test('rapid consecutive changes compose per field without redirecting the selected chat or losing local data', async () => {
  const a = runtime();
  const keep = a.host.characters[0],
    current = a.host.chat,
    first = current[0];
  first.swipes = [first.mes];
  a.host.chat_metadata.note = 'Local annotation';
  current.push({ mes: 'Unsent local turn', is_user: true });
  a.cards.get(file).chat = 'Preferred on next open';
  a.generating = true;
  await a.save(update);
  await a.poll();
  await a.save((rows) => {
    Object.assign(rows[0].chat_metadata, {
      integrity: 'v3',
      scenario: 'On the ferry.',
      system_prompt: 'Stay warm.',
    });
    Object.assign(rows[3], { swipe_id: 1, mes: 'Hi.' });
  });
  a.generating = false;
  await a.poll();
  assert.equal(a.host.chat, current);
  assert.equal(a.host.chat[0], first);
  assert.deepEqual(first.swipes, ['Evening.']);
  assert.equal(a.host.chat[2].mes, 'Hi.');
  assert.equal(a.host.chat[2].swipe_id, 1);
  assert.equal(a.host.chat.at(-1).mes, 'Unsent local turn');
  assert.equal(a.host.chat_metadata.note, 'Local annotation');
  assert.equal(a.host.chat_metadata.integrity, 'v3');
  assert.equal(a.host.chat_metadata.scenario, 'On the ferry.');
  assert.equal(a.host.chat_metadata.system_prompt, 'Stay warm.');
  assert.equal(a.host.characters[0], keep);
  assert.equal(a.host.characters[1].chat, name);
  assert.equal(a.host.this_chid, '1');
  const seen = updates(a);
  await a.poll();
  assert.deepEqual(updates(a), seen, 'the same signal was applied twice');
  await a.save((rows) => {
    Object.assign(rows[0].chat_metadata, { integrity: 'v4', scenario: 'At the inn.' });
  });
  await a.poll();
  assert.equal(a.host.chat_metadata.integrity, 'v4');
  assert.equal(a.host.chat_metadata.scenario, 'At the inn.');
  assert.equal(a.host.characters[1].chat, name);
  assert.equal(a.host.chat.at(-1).mes, 'Unsent local turn');
});

test('a synthetic opening swipe changed after planning cannot be overwritten by a mirrored greeting', async () => {
  const a = runtime();
  a.host.chat[0].swipes = ['Morning.'];
  await a.save(update);
  a.journal.events[0].world = true;
  // Force an edit between planning the opening and the final apply guard.
  a.realm.updateWorldInfoList = async () => {
    a.host.chat[0].swipes[0] = 'Uncommitted choice';
  };
  await a.poll();
  assert.deepEqual(a.host.chat[0].swipes, ['Uncommitted choice']);
  assert.equal(a.host.chat[0].mes, 'Morning.');
  assert.equal(a.host.chat_metadata.integrity, 'v1');
  assert.deepEqual(a.redraws, []);
});

test('the favorite toggle defers a form update even before its debounced save has started', async () => {
  const a = runtime();
  await a.save(null);
  a.ui.emit('click', { target: { closest: (s) => (s.includes('#favorite_button') ? {} : null) } });
  await a.poll();
  assert.deepEqual(updates(a), []);
  a.bus.emit('edited', { detail: { character: a.host.characters[1] } });
  await a.poll();
  assert.equal(a.host.characters[1].description, 'Published');
});

test('inserting an opening and then editing a shifted row preserves the original conversation', async () => {
  const a = runtime();
  const row = a.host.chat[0];
  const extra = { is_user: true, mes: 'New local note' };
  a.host.chat.push(extra);
  await a.save((rows) => {
    rows[0].chat_metadata.integrity = 'v2';
    rows.splice(1, 0, { mes: 'An opening.', name: 'Azul' });
  });
  await a.save((rows) => {
    rows[0].chat_metadata.integrity = 'v3';
    rows[1].mes = 'Revised opening.';
    rows[2].mes = 'Revised first reply.';
  });
  await a.poll();
  assert.equal(a.host.chat[0].mes, 'Revised opening.');
  assert.equal(a.host.chat[1], row);
  assert.equal(row.mes, 'Revised first reply.');
  assert.equal(a.host.chat.at(-1), extra);
  assert.equal(a.host.chat.length, 5);
});

test('a new card and an updated member leave the active group, chat, IDs and unrelated objects in place', async () => {
  const a = runtime();
  const keep = a.host.characters[0];
  a.realm.selected_group = 'Group 7';
  a.host.this_chid = undefined;
  a.nodes.avatar_url_pole.value = '';
  const newFile = 'Aardvark.png';
  a.cards.set(newFile, card(newFile, 'New'));
  const e = await a.save(null, newFile);
  a.journal.events[0].world = true;
  await a.save(update);
  await a.poll();
  assert.equal(e.avatar, newFile);
  assert.equal(a.world, 1);
  assert.equal(a.host.characters[0], keep);
  assert.equal(a.host.characters[1].description, 'Published');
  assert.equal(a.host.characters[2].avatar, newFile);
  assert.equal(a.host.this_chid, undefined);
  assert.equal(a.realm.selected_group, 'Group 7');
  assert(!a.reads.includes('/api/chats/get'));
  assert.deepEqual([{ chat_metadata: a.host.chat_metadata }, ...a.host.chat], initial());
  assert.deepEqual(a.edits, []);
});

test('malformed, stale and oversized signals never reach character, chat, image or write routes', async () => {
  const a = runtime();
  const event = await a.save(update),
    delta = event.chats[0];
  a.journal.events = [
    null,
    { ...event, avatar: '../private.png' },
    { ...event, avatar: 'https://example.invalid/card.png' },
    { ...event, avatar: 'C:\\private.png' },
    { ...event, avatar: 'no-card.json' },
    { ...event, chats: [{ ...delta, after: 'wrong' }] },
    { ...event, chats: [{ ...delta, count: -1 }] },
    { ...event, chats: [{ ...delta, meta: { constructor: null } }] },
    { ...event, chats: [{ ...delta, rows: [[0, { name: null }]] }] },
    { ...event, chats: [{ ...delta, rows: [[delta.count, {}]] }] },
    { ...event, at: 0 },
  ];
  await a.poll();
  a.journal = { version: 1, events: Array(65).fill({ ...event, id: crypto.randomUUID() }) };
  await a.poll();
  a.journal = { version: 1, events: [{ ...event, id: crypto.randomUUID(), padding: 'X'.repeat(1024 ** 2) }] };
  await a.poll();
  a.journal = { version: 2, events: [{ ...event, id: crypto.randomUUID() }] };
  await a.poll();
  assert.deepEqual(updates(a), []);
  assert.deepEqual(a.redraws, []);
  assert.deepEqual([{ chat_metadata: a.host.chat_metadata }, ...a.host.chat], initial());
});
