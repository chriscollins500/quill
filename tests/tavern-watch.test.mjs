import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import '../lib/tavern-files.mjs';
import '../js/byaf.js';
import '../js/byaf-host.js';
import '../js/tavern-draft.js';
import '../js/tavern-save.js';

const code = new Script(readFileSync(new URL('../js/tavern-watch.js', import.meta.url), 'utf8'));
const path = 'characters/Lyra.png',
  chat = 'chats/Lyra/Day.jsonl';
const other = 'chats/Another/Secret.jsonl';
const gallery = 'characters/Lyra Vale/pensive.png';
const avatar = readFileSync(new URL('../examples/Lyra Vale.png', import.meta.url));

// The only capabilities are directory listing, metadata and immutable byte
// snapshots. Manually advance the observer to replay the same races.
async function fixture(cardOnly = false) {
  const files = new Map(),
    access = [],
    errors = [],
    received = [];
  const set = (p, bytes, time = 1) =>
    files.set(p, new File([bytes], p.split('/').at(-1), { lastModified: time }));
  set(path, avatar);
  set(chat, '{"chat_metadata":{"scenario":"Dawn"}}');
  set(other, '{}');
  set('settings.json', '{}');
  set('secrets.json', '{}');
  set('characters/Another.png', avatar);
  set('extensions/anything/manifest.json', '{}');
  let now = 0,
    scheduled,
    blocked = false,
    fail = false,
    observer,
    stops = 0;
  const directory = (base = '') => ({
    kind: 'directory',
    name: base.split('/').at(-2),
    async *values() {
      if (fail) throw new DOMException('Denied', 'NotAllowedError');
      const children = new Set(
        [...files.keys()].filter((p) => p.startsWith(base)).map((p) => p.slice(base.length).split('/')[0])
      );
      for (const name of children)
        yield files.has(base + name) ? this.getFileHandle(name) : this.getDirectoryHandle(name);
    },
    getDirectoryHandle(name) {
      return directory(base + name + '/');
    },
    getFileHandle(name) {
      return {
        name,
        kind: 'file',
        async getFile() {
          access.push(base + name);
          return files.get(base + name);
        },
      };
    },
  });
  const context = {
    TavernVault,
    TavernSave,
    TavernIndex,
    window: new EventTarget(),
    document: new EventTarget(),
    Date: { now: () => now },
    setTimeout(fn, delay) {
      assert(!scheduled);
      return (scheduled = { fn, delay });
    },
    clearTimeout(id) {
      if (scheduled === id) scheduled = null;
    },
    FileSystemObserver: class {
      constructor(callback) {
        observer = callback;
      }
      observe() {
        return Promise.resolve();
      }
      disconnect() {
        stops++;
      }
    },
  };
  code.runInNewContext(context);
  const api = context.TavernWatch;
  const root = directory(),
    link = { path, cardOnly };
  const source = await api.incoming(root, link);
  const remember = (source) =>
    api.track(
      link,
      source,
      new Map((cardOnly ? [path] : [path, chat]).map((p) => [p, true])),
      cardOnly ? [] : ['characters/Lyra Vale']
    );
  remember(source);
  access.length = 0;
  const state = {
    access,
    errors,
    received,
    root,
    source,
    link,
    set,
    api,
    block(v) {
      blocked = v;
    },
    deny(v) {
      fail = v;
    },
    stops: () => stops,
    scheduled: () => scheduled,
    event(p) {
      observer([{ relativePathComponents: p.split('/'), changedHandle: { kind: 'file' } }]);
    },
    async tick(elapsed) {
      const t = scheduled;
      assert(t);
      scheduled = null;
      now += elapsed ?? t.delay;
      await t.fn();
    },
  };
  state.job = api.observe(root, {
    link,
    active: () => true,
    ready: () => !blocked,
    error: (e) => errors.push(e.name),
    async receive(fresh, valid) {
      if (state.gate) await state.gate();
      if (!valid()) return;
      const doc = await api.read(fresh, link);
      received.push(doc.tavern.signature);
      remember(fresh);
      return link;
    },
  });
  return state;
}

test('idle metadata probes stay on the linked card, chat, sprite and settings paths', async () => {
  const f = await fixture();
  await f.tick();
  assert.deepEqual(f.access.sort(), [path, chat, 'settings.json'].sort());
  assert(!f.source.paths.includes(other));
  assert(!f.source.paths.includes('secrets.json'));
  assert(!f.source.paths.includes('characters/Another.png'));
  const old = f.scheduled();
  f.event(other);
  assert.equal(f.scheduled(), old);
  f.set(gallery, avatar);
  await f.tick();
  assert.equal(f.received.length, 1);
  f.set(chat, '{"chat_metadata":{"scenario":"Dusk"}}'); // same length and time
  await f.tick();
  assert.equal(f.received.length, 1);
  await f.tick(60001);
  assert.equal(f.received.length, 2);
  assert.notEqual(f.received[0], f.received[1]);
  f.event(chat);
  await f.tick();
  assert.equal(f.received.length, 3);
  assert.deepEqual(f.errors, []);
});

test('card-only probes exclude settings, conversations, and image folders even on forced reads', async () => {
  const f = await fixture(true);
  f.set(gallery, avatar);
  f.set('settings.json', 'invalid');
  f.set(chat, '');
  await f.tick();
  await f.tick(60001);
  assert.deepEqual([...new Set(f.access)], [path]);
  assert.equal(f.received.length, 1);
  assert.deepEqual(f.errors, []);
});

test('revoked access, empty chat and partial settings do not consume a change', async () => {
  const f = await fixture();
  f.deny(true);
  await f.tick();
  f.deny(false);
  f.set(chat, '');
  await f.tick();
  f.set(chat, '{"chat_metadata":{"scenario":"Dusk"}}');
  f.set('settings.json', '{');
  await f.tick();
  assert.deepEqual(f.errors, ['NotAllowedError', 'Error', 'Error']);
  assert.deepEqual(f.received, []);
  f.set('settings.json', '{}');
  await f.tick();
  assert.equal(f.received.length, 1);
});

test('event bursts coalesce, in-flight work cannot cross an edit or draft switch', async () => {
  const f = await fixture();
  f.event(path);
  f.event(path);
  f.gate = () => f.block(true);
  await f.tick();
  assert.deepEqual(f.received, []);
  await f.tick();
  f.block(false);
  f.gate = undefined;
  await f.tick();
  assert.equal(f.received.length, 1);
  const { promise, resolve } = Promise.withResolvers();
  const started = Promise.withResolvers();
  f.gate = () => {
    started.resolve();
    return promise;
  };
  f.job.refresh();
  const reading = f.tick();
  await started.promise;
  f.event(chat);
  assert(!f.scheduled());
  f.job.stop();
  resolve();
  await reading;
  assert.equal(f.received.length, 1);
  assert.equal(f.stops(), 1);
  assert(!f.scheduled());
  assert.deepEqual(f.errors, []);
});
