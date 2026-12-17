import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { run } from '../lib/automation.mjs';

const { CardCodec, CardIO, Cards } = globalThis;
function chunk(type, data) {
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length);
  bytes.write(type, 4);
  bytes.set(data, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}
const pixel = (red, ...extra) =>
  Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.from('00000001000000010806000000', 'hex')),
    chunk('IDAT', deflateSync(Buffer.from([0, red, 0, 0, 255]))),
    ...extra,
    chunk('IEND', Buffer.alloc(0)),
  ]);
const old = pixel(0),
  current = pixel(255);
const uri = (path) => 'embeded://' + path;
const inline = (bytes) => 'data:image/png;base64,' + bytes.toString('base64');
const icon = (uri, name = 'main') => ({ type: 'icon', name, uri, ext: 'png', custom: 'kept' });
const sprite = (path) => ({ type: 'emotion', name: 'smile', uri: uri(path), ext: 'png' });
const remote = icon('https://example.test/other.png');
const avatar = 'assets/icon/images/main.png',
  expression = 'assets/smile.png';
const card = (assets) => Cards.normalize({ name: 'Artist', assets });
const input = (bytes, ext = 'charx') => ({
  input: 'source.' + ext,
  sourceBase64: Buffer.from(bytes).toString('base64'),
});
const archive = async (assets = [icon(uri(avatar)), sprite(expression)]) =>
  input(
    await CardCodec.writeCharx(
      card(assets),
      new Map([
        [avatar, old],
        [expression, current],
        ['extra.txt', Buffer.from('extra')],
      ])
    )
  );
const save = async (args, format = 'charx') =>
  (await run('export', { ...args, format }, { http: true })).bytes;
const unpack = async (args) => CardCodec.readCharx(await save(args));

test('asset replacement or removal evicts old portrait and unreferenced files, preserving extras', async () => {
  for (const assets of [[remote], [], null]) {
    const args = { ...(await archive()), patch: { assets } };
    const edited = await run('edit', args, { http: true });
    assert.equal(edited.hasPortrait, false);
    assert.equal(edited.fileCount, 1);
    const { card, files } = await unpack(args);
    assert.deepEqual(card.data.assets, assets ?? undefined);
    assert.deepEqual([...files.keys()], ['extra.txt']);
  }
});

test('changing the icon to an existing file or inline image selects the new bytes in both formats', async () => {
  for (const source of [uri(expression), inline(current)]) {
    const args = { ...(await archive()), patch: { assets: [icon(source, 'cover')] } };
    const { card, files } = await unpack(args);
    const [asset] = card.data.assets;
    assert.deepEqual(asset, icon(asset.uri, 'cover'));
    assert.deepEqual(Buffer.from(files.get(CardIO.pathOf(asset))), current);
    assert.equal(files.size, 2);
    const png = await save(args, 'png');
    assert.deepEqual(Buffer.from(CardIO.clean(png)), current);
    assert.equal(CardCodec.readPng(png).card.data.assets[0].name, 'cover');
  }
});

test('a replacement portrait cannot change a sprite sharing the old path or overwrite archive extras', async () => {
  const assets = [icon(uri(avatar), 'cover'), sprite(avatar)];
  const args = await archive(assets);
  const unchanged = await unpack(args);
  assert.deepEqual(unchanged.card.data.assets, assets);
  const { card, files } = await unpack({ ...args, portraitBase64: current.toString('base64') });
  const [main, other] = card.data.assets;
  assert.deepEqual(main, icon(main.uri, 'cover'));
  assert.deepEqual(other, assets[1]);
  assert.notEqual(main.uri, other.uri);
  assert.deepEqual(Buffer.from(files.get(CardIO.pathOf(main))), current);
  assert.deepEqual(Buffer.from(files.get(avatar)), old);
  assert.deepEqual(Buffer.from(files.get(expression)), current);
});

test('an explicit PNG portrait supersedes an inline or external URI without changing its name', async () => {
  for (const source of [inline(old), remote.uri]) {
    const original = card([icon(source, 'cover')]);
    const args = { card: original, portraitBase64: current.toString('base64') };
    const png = await save(args, 'png');
    assert.deepEqual(CardCodec.readPng(png).card.data.assets, [icon('ccdefault:', 'cover')]);
    assert.deepEqual(Buffer.from(CardIO.clean(png)), current);
    const { card: bundled, files } = await unpack(args);
    const [main] = bundled.data.assets;
    assert.deepEqual(main, icon(main.uri, 'cover'));
    assert.deepEqual(Buffer.from(files.get(CardIO.pathOf(main))), current);
    assert.equal(original.data.assets[0].uri, source);
  }
});

test('missing embedded portrait cannot quietly become a blank or stale image', async () => {
  const args = { ...(await archive()), patch: { assets: [icon(uri('missing.png'))] } };
  for (const format of ['charx', 'png']) await assert.rejects(save(args, format), /Missing/);
});

test('removed legacy PNG attachments stay out of PNG and CHARX through a merge patch', async () => {
  const attachment = (name) => chunk('tEXt', Buffer.from('chara-ext-asset_:' + name + '\0dGVzdA=='));
  const assets = ['secret', 'keep'].map((name) => ({
    name,
    type: 'other',
    ext: 'txt',
    uri: '__asset:' + name,
  }));
  const bytes = CardCodec.writePng(pixel(0, attachment('secret'), attachment('keep')), null, card(assets));
  const args = { ...input(bytes, 'png'), patch: { assets: assets.slice(1) } };
  assert.deepEqual([...CardCodec.readPng(await save(args, 'png')).files.keys()], ['keep']);
  assert.equal((await unpack(args)).files.has('secret'), false);
});

test('raw edits validate the new portrait before mutating the draft or its files', async () => {
  const doc = await CardIO.open(Buffer.from((await archive()).sourceBase64, 'base64'), 'source.charx');
  const previous = structuredClone(doc);
  assert.throws(() => CardIO.replaceCard(doc, card([icon(inline(old.subarray(0, 20)))])), /PNG/);
  assert.deepEqual(doc, previous);
  CardIO.replaceCard(doc, card([remote]));
  assert.equal(doc.portrait, null);
  assert.deepEqual([...doc.files.keys()], ['extra.txt']);
  assert.deepEqual(doc.card.data.assets, [remote]);
});

test('both PNG chunks use the same generated ID for a legacy regex script', async () => {
  const draft = card([]);
  draft.data.extensions.regex_scripts = [
    {
      scriptName: 'Greet',
      findRegex: '/hi/g',
      replaceString: 'hello',
      placement: [2],
      trimStrings: ['  '],
      disabled: false,
      substituteRegex: 0,
    },
  ];
  const png = Buffer.from(await CardIO.export({ card: draft, portrait: current }, 'png'));
  const marker = Buffer.from('tEXtchara\0');
  const index = png.indexOf(marker);
  assert(index > 4);
  const text = png.toString('ascii', index + marker.length, index + 4 + png.readUInt32BE(index - 4));
  const v2 = JSON.parse(Buffer.from(text, 'base64'));
  const v3 = CardCodec.readPng(png).card;
  const [script] = v3.data.extensions.regex_scripts;
  assert(script.id);
  assert.equal(script.disabled, false);
  assert.deepEqual(v2.data.extensions.regex_scripts, [script]);
});
