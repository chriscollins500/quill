import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import '../js/codec.js';
import '../js/card.js';
import '../js/upgrade.js';
import '../js/package.js';
import '../js/migrate.js';
import '../js/guide.js';

const file = (obj, name = 'legacy.json') => new File([JSON.stringify(obj)], name);
const hash = (b) => createHash('sha256').update(b).digest('hex');
test('reject World Info, mismatched containers and lossy long IDs instead of verifying data loss', async () => {
  await assert.rejects(
    Migration.prepare(file({ name: 'Forest', entries: { 0: { key: ['river'], content: 'A river.' } } }), 0),
    /Lorebook/
  );
  await assert.rejects(Migration.prepare(file({ name: 'Old' }, 'wrong.png'), 0), /extension/);
  const large = '1757194674123456789';
  await assert.rejects(
    Migration.prepare(new File(['{"name":"Old","extensions":{"plugin":' + large + '}}'], 'ID.json'), 0),
    /safe integer/
  );
  const staged = await Migration.prepare(file({ name: 'Old', extensions: { plugin: large } }), 0);
  assert.equal(JSON.parse(new TextDecoder().decode(staged.result)).data.extensions.plugin, large);
});
test('prefixed CHARX imports in batch with every original attachment', async () => {
  const bytes = await CardCodec.writeCharx(
    { name: 'Wave', first_mes: 'a' },
    new Map([['extras/note.txt', new TextEncoder().encode('sun')]])
  );
  const wrapped = new File([Uint8Array.of(255, 216, 255, 217), bytes], 'wave.charx');
  const staged = await Migration.prepare(wrapped, 0);
  const { card, files } = await CardCodec.readCharx(staged.result);
  assert.equal(card.spec, 'chara_card_v3');
  assert.equal(new TextDecoder().decode(files.get('extras/note.txt')), 'sun');
});
test('batch bounds, duplicate names, verified hashes, skipped records and original immutability', async () => {
  const source = file({ name: 'A/B', char_persona: 'sky' });
  const digest = hash(Buffer.from(await source.arrayBuffer()));
  const one = await Migration.prepare(source, 0),
    two = await Migration.prepare(source, 1);
  assert.equal(hash(Buffer.from(await source.arrayBuffer())), digest);
  assert.equal(one.sourceSha256, digest);
  assert.equal(one.sha256, hash(one.result));
  assert.notEqual(one.output, two.output);
  assert(!/[\\/:]/.test(one.output));
  assert.throws(() => Migration.checkFiles(new Array(33).fill(source)), /32/);
  assert.throws(() => Migration.checkFiles([{ size: 128 * 1024 ** 2 + 1 }]), /128/);
  await assert.rejects(Migration.prepare(source, 0, 0), /budget/);
  assert.throws(() => Migration.archive([{ error: 'failed' }]), /No verified/);
  assert(Migration.archive([one, two, { error: 'failed' }]).length > one.result.length + two.result.length);
});
test('large outer ZIP member is allowed while individual CHARX attachments stay limited', async () => {
  const large = new Uint8Array(64 * 1024 ** 2 + 1);
  const files = new Map([['01 - A - V3.charx', large]]);
  await assert.rejects(CardCodec.writeCharx({ name: 'A' }, files), /64 MiB/);
  assert(CardCodec.writeZip(files).length > large.length);
});
test('all four starter stories export with a complete greeting, paired example and unchanged portrait', async () => {
  const portrait = readFileSync('assets/blank.png');
  for (let i = 0; i < 4; i++) {
    const card = Cards.normalize(Guide.seed(i));
    assert.deepEqual(Cards.validate(card).errors, []);
    const bytes = await CardIO.export({ card, portrait }, 'png');
    const { card: out, legacy } = CardCodec.readPng(bytes, { verifyExport: true });
    assert.match(out.data.mes_example, /^<START>\n\{\{user\}\}: .+\n\{\{char\}\}: .+/);
    assert.equal(legacy.data.first_mes, card.data.first_mes);
    assert.equal(hash(CardIO.clean(bytes)), hash(CardIO.clean(portrait)));
  }
});
