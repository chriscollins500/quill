const test = require('node:test');
const assert = require('node:assert/strict');
const { crc32, deflateSync, deflateRawSync } = require('node:zlib');
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { createRequire } = require('node:module');
const { buffer } = require('node:stream/consumers');
const { createHash } = require('node:crypto');
require('../js/codec.js');

const { readPng, writePng, readCharx, writeCharx, limits } = globalThis.CardCodec;

const data = {
  name: '艾琳 • Érin 🤍', description: 'A marine biologist.', personality: 'Kind',
  scenario: 'At sea', first_mes: 'Welcome, {{user}}!', mes_example: '', creator: 'Lab',
  creator_notes: '', tags: ['方言'], character_version: '2', system_prompt: '',
  post_history_instructions: '', alternate_greetings: ['Hi 👋'], extensions: {
    unrecognized: { nested: [{ test: true }] },
  },
};
const v2 = { spec: 'chara_card_v2', spec_version: '2.0', data };
const v3 = {
  spec: 'chara_card_v3', spec_version: '3.0', data: {
    ...data, group_only_greetings: ['Hello all'], nickname: 'E',
    assets: [
      { name: 'main', type: 'icon', ext: 'png', uri: 'embeded://assets/icon/images/main.png' },
      { name: 'happy', type: 'emotion', ext: 'png', uri: 'embeded://assets/emotion/images/smile.png' },
      { name: 'main', type: 'background', ext: 'png', uri: 'embeded://assets/background/images/bg.png' },
    ],
  },
};

function chunk(type, body) {
  const bytes = Buffer.alloc(12 + body.length);
  bytes.writeUInt32BE(body.length, 0);
  bytes.write(type, 4, 'ascii');
  bytes.set(body, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

const header = Buffer.from('89504e470d0a1a0a', 'hex');
const image = chunk('IHDR', Buffer.from('00000001000000010806000000', 'hex'));
const pixels = chunk('IDAT', deflateSync(Buffer.from([0, 31, 41, 62, 255])));
const end = chunk('IEND', Buffer.alloc(0));
const pngWith = (...extra) => Buffer.concat([header, image, pixels, ...extra, end]);
const tiny = pngWith();
const cardText = (key, object) => chunk('tEXt',
  Buffer.from(key + '\0' + Buffer.from(JSON.stringify(object)).toString('base64')));
const attachments = new Map([
  ...v3.data.assets.map(asset => [asset.uri.slice('embeded://'.length), new Uint8Array(tiny)]),
  ['meta/ミニ.json', Uint8Array.of(123, 125)],
  ['extra.dat', Uint8Array.of(0, 1, 2, 255)],
  ['empty', new Uint8Array()],
]);

test('PNG uses independently verified CRC, UTF-8 and base64 with canonical chunk placement', () => {
  assert.deepEqual(readPng(tiny), { card: null, width: 1, height: 1, files: new Map(), keyword: null });
  const both = writePng(tiny, v2, v3);
  assert.deepEqual(Buffer.from(both), pngWith(cardText('chara', v2), cardText('ccv3', v3)));
  assert.deepEqual(readPng(both).card, v3);
  assert.deepEqual(readPng(writePng(tiny, v2, null)).card, v2);
  assert.deepEqual(readPng(writePng(tiny, null, v3)).card, v3);
  assert.deepEqual(Buffer.from(writePng(both, null, null)), tiny);
});

test('PNG reads the first ccv3, handles legacy cards and replaces all stale card metadata', () => {
  const a = cardText('cHARa', v2);
  const b = cardText('CcV3', v3);
  const c = cardText('ccv3', { name: 'duplicate' });
  const old = pngWith(a, b, c, a);
  assert.deepEqual(readPng(old).card, v3);
  assert.deepEqual(writePng(old, v2, v3), writePng(tiny, v2, v3));
  assert.equal(readPng(pngWith(cardText('chara', { name: 'legacy' }))).card.name, 'legacy');
  assert.throws(() => readPng(pngWith(a, chunk('tEXt', Buffer.from('ccv3\0!')))), /base64/);
  assert.throws(() => readPng(pngWith(chunk('tEXt', Buffer.from('ccv3\0ew==')))), /JSON/);
});

test('privacy option removes ordinary metadata without recompressing frames or dropping attachments', () => {
  const attachmentsChunk = chunk('tEXt', Buffer.from('chara-ext-asset_:art/1.png\0' + tiny.toString('base64')));
  const animation = chunk('acTL', Buffer.from('0000000100000000', 'hex'));
  const frame = chunk('fcTL', Buffer.from('0000000000000001000000010000000000000000000100010000', 'hex'));
  const apng = Buffer.concat([header, image, animation, frame, pixels, attachmentsChunk, end]);
  const photo = Buffer.concat([apng.subarray(0, -12),
    chunk('tEXt', Buffer.from('prompt\0private')),
    chunk('iTXt', Buffer.from('note\0\0\0\0\0private')),
    chunk('zTXt', Buffer.concat([Buffer.from('note\0\0'), deflateSync('private')])),
    chunk('tIME', Buffer.from('07ea0b1e0f1d01', 'hex')), end]);
  assert.deepEqual(Buffer.from(writePng(photo, null, null)), photo);
  const cleaned = writePng(photo, v2, v3, { stripMetadata: true });
  assert.deepEqual(Buffer.from(writePng(cleaned, null, null)), apng);
  assert.deepEqual(Buffer.from(readPng(cleaned).files.get('art/1.png')), tiny);
});

test('PNG rejects corruption, impossible sizes, invalid payloads and unsafe attachments', () => {
  const invalid = Buffer.from(tiny);
  invalid[30] ^= 1;
  assert.throws(() => readPng(invalid), /checksum/);
  assert.throws(() => writePng(invalid, null, v3), /checksum/);
  const large = chunk('IHDR', Buffer.from('00004000000040000806000000', 'hex'));
  assert.throws(() => readPng(Buffer.concat([header, large, pixels, end])), /dimensions/);
  assert.throws(() => readPng(Buffer.concat([header, image, end])), /incomplete/);
  assert.throws(() => readPng(pngWith(chunk('tEXt', Buffer.from('chara-ext-asset_:../a\0Yg==')))), /Unsafe/);
  assert.throws(() => readPng(pngWith(cardText('ccv3', []))), /object/);
  for (let i = 0; i < tiny.length; i++) assert.throws(() => readPng(tiny.subarray(0, i)));
  assert.throws(() => writePng(tiny, null, { name: 'a'.repeat(limits.json) }), /8 MiB/);
});

test('CHARX retains unknown files and Unicode names, allows prefixes, and is deterministic', async () => {
  const bytes = await writeCharx(v3, attachments);
  const prefix = Buffer.from('thumbnail PK\x03\x04');
  const { card, files } = await readCharx(Buffer.concat([prefix, bytes]));
  assert.deepEqual(card, v3);
  assert.deepEqual(files, attachments);
  assert.deepEqual(await writeCharx(card, files), bytes);
  bytes.fill(0);
  assert.deepEqual(files, attachments);
});

test('CHARX rejects every truncated prefix and verifies data CRCs', async () => {
  const valid = await writeCharx({ spec: 'chara_card_v3' });
  for (let i = 0; i < valid.length; i++) await assert.rejects(readCharx(valid.subarray(0, i)));
  const corrupt = valid.slice();
  // Change valid JSON to different valid JSON, so the checksum is the only detector.
  corrupt[Buffer.from(corrupt).indexOf('chara_card_v3')] ^= 1;
  await assert.rejects(readCharx(corrupt), /checksum/);
});

test('archive rejects unsafe paths, duplicate entries, links, encryption and header mismatches', async () => {
  for (const path of ['card.json', '../a', 'C:\\temp', '/absolute', './dot', 'aa//bb', 'a/../b', '\0']) {
    await assert.rejects(writeCharx(v3, new Map([[path, tiny]])), /reserved|Unsafe/);
  }
  const initial = Buffer.from(await writeCharx(v3, new Map([['notes.txt', tiny]])));
  const local = initial.indexOf('notes.txt') - 30;
  const central = initial.lastIndexOf('notes.txt') - 46;
  for (const [badPath, expected] of [['../aa.txt', /Unsafe/], ['card.json', /Duplicate/]]) {
    const bytes = Buffer.from(initial);
    bytes.write(badPath, local + 30);
    bytes.write(badPath, central + 46);
    await assert.rejects(readCharx(bytes), expected);
  }
  const linked = Buffer.from(initial);
  linked.writeUInt32LE(0xa1ff0000, central + 38);
  await assert.rejects(readCharx(linked), /Links/);
  const encrypted = Buffer.from(initial);
  encrypted[central + 8] |= 1;
  await assert.rejects(readCharx(encrypted), /Encrypted/);
  const mismatched = Buffer.from(initial);
  mismatched[local + 30] = 65;
  await assert.rejects(readCharx(mismatched), /mismatched/);
  const overlapping = Buffer.from(initial);
  const firstCentral = initial.indexOf(Buffer.from('504b0102', 'hex'));
  for (const at of [18, 22, firstCentral + 20, firstCentral + 24]) {
    overlapping.writeUInt32LE(overlapping.readUInt32LE(at) + 1, at);
  }
  await assert.rejects(readCharx(overlapping), /Overlapping/);
});

// Build an independent single-entry DEFLATE fixture with an optional streaming descriptor.
function deflated(card, delta, descriptor) {
  const payload = Buffer.from(JSON.stringify(card));
  const compressed = deflateRawSync(payload);
  const local = Buffer.alloc(39);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(descriptor ? 8 : 0, 6);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(9, 26);
  local.write('card.json', 30);
  const fields = Buffer.alloc(12);
  fields.writeUInt32LE(crc32(payload));
  fields.writeUInt32LE(compressed.length, 4);
  fields.writeUInt32LE(payload.length + delta, 8);
  if (!descriptor) local.set(fields, 14);
  const file = Buffer.concat([local, compressed,
    ...(descriptor === 'signed' ? [Buffer.from('504b0708', 'hex')] : []),
    ...(descriptor ? [fields] : [])]);
  const directory = Buffer.alloc(55);
  directory.writeUInt32LE(0x02014b50);
  directory.writeUInt16LE(20, 4);
  directory.set(local.subarray(4, 30), 6);
  directory.set(fields, 16);
  directory.write('card.json', 46);
  const footer = Buffer.alloc(22);
  footer.writeUInt32LE(0x06054b50);
  footer.writeUInt16LE(1, 8);
  footer.writeUInt16LE(1, 10);
  footer.writeUInt32LE(directory.length, 12);
  footer.writeUInt32LE(file.length, 16);
  return Buffer.concat([file, directory, footer]);
}

test('DEFLATE handles streaming descriptors and enforces actual expanded size', async () => {
  for (const descriptor of [false, 'signed', 'unsigned']) {
    const result = await readCharx(deflated(v3, 0, descriptor));
    assert.deepEqual(result.card, v3);
  }
  const repeated = { text: 'x'.repeat(256 * 1024) };
  await assert.rejects(readCharx(deflated(repeated, -256 * 1024)), /exceeds its declared size/);
  await assert.rejects(readCharx(deflated(v3, 1)), /Truncated/);
  await assert.rejects(readCharx(deflated(v3, limits.json)), /size limits/);
  const damaged = deflated(v3, 0, 'signed');
  damaged[damaged.length - 22 - 55 - 1] ^= 1;
  await assert.rejects(readCharx(damaged), /descriptor/);
});

const st = process.env.SILLYTAVERN_ROOT;
const available = { skip: st && existsSync(join(st, 'src', 'character-card-parser.js')) ? false : 'Set SILLYTAVERN_ROOT.' };
const fromST = name => import(pathToFileURL(join(st, 'src', name)));

test('installed SillyTavern reads both PNG variants and our codec edits its stock card', available, async t => {
  const { read, write } = await fromST('character-card-parser.js');
  const stock = readFileSync(join(st, 'default/content/default_Seraphina.png'));
  const version = JSON.parse(readFileSync(join(st, 'package.json'))).version;
  t.diagnostic('SillyTavern ' + version + ', stock SHA-256 ' + createHash('sha256').update(stock).digest('hex'));
  assert.deepEqual(readPng(stock).card, JSON.parse(read(stock)));
  assert.deepEqual(JSON.parse(read(Buffer.from(writePng(stock, v2, v3)))), v3);
  assert.deepEqual(JSON.parse(read(Buffer.from(writePng(stock, v2, null)))), v2);
  const produced = write(stock, JSON.stringify(v2));
  assert.deepEqual(readPng(produced).card, JSON.parse(read(produced)));
});

test('installed SillyTavern CharXParser reads exported JSON, icon, expression and background', available, async () => {
  const { CharXParser } = await fromST('charx.js');
  const bytes = await writeCharx(v3, attachments);
  const { card, avatar, auxiliaryAssets, extractedBuffers } = await new CharXParser(bytes).parse();
  assert.deepEqual(card, v3);
  assert.deepEqual(avatar, tiny);
  assert.deepEqual(auxiliaryAssets.map(asset => asset.storageCategory), ['sprite', 'background']);
  assert.equal(extractedBuffers.size, 3);
  for (const [path, contents] of extractedBuffers) assert.deepEqual(contents, Buffer.from(attachments.get(path)));
});

test('reads an independently generated zip-stream archive with directory records and comments', available, async () => {
  const ZipStream = createRequire(join(st, 'package.json'))('zip-stream');
  const stream = new ZipStream({ comment: 'independent author' });
  const contents = buffer(stream);
  const append = (name, bytes) => new Promise((resolve, reject) =>
    stream.entry(Buffer.from(bytes), { name }, err => err ? reject(err) : resolve()));
  await append('assets/', '');
  for (const [name, bytes] of attachments) await append(name, bytes);
  await append('card.json', JSON.stringify(v3));
  stream.finalize();
  const { card, files } = await readCharx(await contents);
  assert.deepEqual(card, v3);
  assert.deepEqual(files, attachments);
});
