import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { makeServer } from '../server.mjs';
import '../js/codec.js';
import '../js/byaf.js';
import '../js/tavern-live.js';

const dir = 'extensions/Quill-Live/';
const signal = dir + 'changes.json',
  manifest = dir + 'manifest.json';
const read = (p) => new Uint8Array(readFileSync(p));
const bytes = (v) => new TextEncoder().encode(JSON.stringify(v));
const parse = (b) => JSON.parse(new TextDecoder().decode(b));
const notice = () =>
  TavernLive.event({ path: 'characters/June.png', paths: ['characters/June.png'] }, new Map(), new Map());

test('the local server shares only the packaged companion archive, matching three supplied files', async (t) => {
  const server = makeServer(randomBytes(32).toString('hex'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(base + '/assets/quill-live.zip');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/zip');
  const zip = new Uint8Array(await response.arrayBuffer());
  assert.deepEqual(zip, read('assets/quill-live.zip'));
  const files = await CardCodec.readZip(zip);
  assert.deepEqual([...files.keys()].sort(), [
    'Quill-Live/changes.json',
    'Quill-Live/index.js',
    'Quill-Live/manifest.json',
  ]);
  for (const [key, b] of files) assert.deepEqual(b, read('extensions/' + key));
  assert.deepEqual(parse(files.get('Quill-Live/changes.json')), { version: 1, events: [] });
  for (const p of [
    signal,
    manifest,
    'assets/other.zip',
    'assets/quill-live.zip.bak',
    'assets/QUILL-LIVE.ZIP',
  ]) {
    assert.equal((await fetch(base + '/' + p)).status, 404, p);
  }
});
test('the producer retains the last 64 successful updates and refuses damaged or oversized signal files', async () => {
  let archive = read(signal);
  const seen = [];
  for (let i = 0; i < 72; i++) {
    const n = await notice();
    archive = TavernLive.append(archive, n);
    seen.push(n);
  }
  assert.deepEqual(parse(archive).events, seen.slice(-64));
  for (const invalid of [
    new Uint8Array(1048577),
    bytes([]),
    bytes({ version: 2, events: [] }),
    bytes({ version: 1, events: [], unexpected: true }),
    bytes({ version: 1, events: [{}] }),
    bytes({ version: 1, events: seen }),
    bytes({ version: 1, events: [{ ...seen[0], avatar: '../elsewhere.png' }] }),
  ])
    assert.throws(() => TavernLive.append(invalid, seen[0]));
});
test('only a recognized companion may receive a notification, with verified readback and no installation writes', async () => {
  const paths = [manifest, signal, dir + 'index.js'];
  assert(TavernLive.installed({ paths }));
  for (const excluded of paths) assert(!TavernLive.installed({ paths: paths.filter((p) => p !== excluded) }));
  const change = await notice();
  const storage = new Map([
    [manifest, read(manifest)],
    [signal, read(signal)],
  ]);
  const writes = [];
  const io = {
    read: async (p) => storage.get(p),
    async write(p, b, prior) {
      assert.equal(p, signal);
      assert.deepEqual(storage.get(p), prior);
      writes.push(p);
      storage.set(p, b);
    },
  };
  for (const wrong of ['js', 'display_name', 'quill_signal']) {
    storage.set(manifest, bytes({ ...parse(read(manifest)), [wrong]: 'other' }));
    await assert.rejects(TavernLive.publish(io, change));
  }
  assert.deepEqual(writes, []);
  storage.set(manifest, read(manifest));
  await assert.rejects(TavernLive.publish({ ...io, write: async () => {} }, change));
  assert.equal(await TavernLive.publish(io, change), true);
  assert.deepEqual(writes, [signal]);
  assert.deepEqual(parse(storage.get(signal)).events, [change]);
});
