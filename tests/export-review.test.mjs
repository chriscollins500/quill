import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { reviewFixture } from './review-fixture.mjs';
import '../js/export-review.js';

const prepare = (doc, format, history = 'include') =>
  ExportReview.prepare(doc, format, history, 'Mira', {
    // The browser test exercises the real canvas. This fixture is already a clean PNG.
    raster: async (image) => CardIO.clean(image),
  });
const full = { portraits: 2, backgrounds: 1, scenarios: 2, messages: 2, alternatives: 1 };
const limited = { portraits: 1, backgrounds: 0, scenarios: 0, messages: 0, alternatives: 0 };

test('review agrees with the archive records, including alternate replies, private files and unknown keys', async () => {
  const doc = await reviewFixture();
  const original = structuredClone(doc);
  for (const mode of ['charx', 'byaf', 'stbyaf']) {
    for (const history of ['include', 'omit']) {
      const file = await prepare(doc, mode, history);
      const report = await ExportReview.inspect(doc, file);
      const omit = history === 'omit';
      assert.deepEqual(report.counts, omit ? { ...full, messages: 0, alternatives: 0 } : full);
      assert(report.fields.kept.includes('extensions.future_box'));
      assert(report.files.kept.includes('quill-byaf/private/extra.txt'));
      const files = await CardCodec.readZip(file.bytes);
      const prefix = mode === 'charx' ? 'quill-byaf/' : '';
      const read = (p) => JSON.parse(Buffer.from(files.get(prefix + p)).toString('utf8'));
      const manifest = read('manifest.json');
      const scenes = manifest.scenarios.map(read);
      const portraits = read(manifest.characters[0]).images;
      assert.equal(portraits.length, report.counts.portraits);
      assert.equal(scenes.length, report.counts.scenarios);
      assert.equal(scenes.filter((s) => s.backgroundImage).length, report.counts.backgrounds);
      assert.equal(scenes.flatMap((s) => s.messages).length, report.counts.messages);
      assert.equal(scenes[1].narrative, 'PRIVATE second scenario');
      const active = scenes[0].messages;
      if (omit) {
        for (const entry of files.values())
          for (const marker of ['PRIVATE swipe', 'PRIVATE reply', 'PRIVATE human'])
            assert(!Buffer.from(entry).includes(marker), 'Private reply retained in ' + mode);
        assert(report.files.changed.includes('quill-byaf/' + manifest.scenarios[0]));
      } else {
        assert.equal(active[1].outputs.length - 1, report.counts.alternatives);
        assert.equal(active[1].outputs[1].text, 'PRIVATE swipe');
      }
      for (const path of report.files.kept) {
        if (!path.startsWith('quill-byaf/') || path.startsWith('quill-byaf/quill-v1/')) continue;
        const wirePath = prefix + path.slice('quill-byaf/'.length);
        // ST-specific projections can store a changed record alongside an exact restoration copy.
        if (mode === 'stbyaf' && wirePath.endsWith('.json')) continue;
        assert.deepEqual(Buffer.from(files.get(wirePath)), Buffer.from(doc.files.get(path)), path);
      }
    }
  }
  assert.deepEqual(doc, original);
});

test('a separate PNG omits private fields at every level and does not weaken full export protections', async () => {
  const doc = await reviewFixture();
  doc.card.custom = 'PRIVATE custom';
  doc.card.data.secret = 'PRIVATE field';
  doc.card.data.creator_notes = 'PRIVATE note';
  doc.card.data.extensions.fav = true;
  await assert.rejects(prepare(doc, 'png'), /BYAF or CHARX/);
  const file = await prepare(doc, 'profile', 'omit');
  const report = await ExportReview.inspect(doc, file);
  assert.deepEqual(report.counts, limited);
  assert.deepEqual(report.files.omitted.sort(), [...doc.files.keys()].sort());
  for (const k of ['extensions.future_box', 'secret', 'root.custom', 'assets'])
    assert(report.fields.omitted.includes(k));
  assert(report.fields.kept.includes('scenario'));
  for (const key of ['creator_notes', 'system_prompt', 'extensions.fav', 'alternate_greetings'])
    assert(report.fields.reset.includes(key), key);
  assert(!JSON.stringify(report.profile).includes('PRIVATE'));
  const { card, legacy } = CardCodec.readPng(file.bytes, { verifyExport: true });
  for (const copy of [card, legacy]) {
    assert(!JSON.stringify(copy).includes('PRIVATE'));
    assert.equal(copy.data.scenario, 'Low tide.');
    assert.equal(copy.data.creator, 'Aster');
    assert.equal(copy.data.extensions.fav, false);
    assert.deepEqual(copy.data.alternate_greetings, []);
  }
  assert.equal(doc.card.data.creator_notes, 'PRIVATE note');
  assert.equal(doc.card.data.extensions.fav, true);
  assert.equal(Byaf.workspace(doc).scenarios[0].messages.length, 2);
});

test('V2 review uses raw exported fields and catches a file swapped after preparation', async () => {
  const doc = await reviewFixture();
  doc.files.clear();
  delete doc.card.data.assets;
  const v2 = await prepare(doc, 'v2');
  const report = await ExportReview.inspect(doc, v2);
  assert(report.fields.omitted.includes('group_only_greetings'));
  assert(report.fields.kept.includes('extensions.future_box'));
  assert.equal(report.counts.portraits, 0);
  const png = await prepare(doc, 'png');
  const fullPng = await ExportReview.inspect(doc, png);
  assert(fullPng.fields.kept.includes('group_only_greetings'));
  assert(fullPng.fallback.omitted.includes('group_only_greetings'));
  assert(fullPng.fields.kept.includes('extensions.future_box'));
  const different = await prepare(doc, 'profile');
  const alternate = await ExportReview.inspect(doc, { ...png, bytes: different.bytes });
  assert(alternate.fields.omitted.includes('extensions.future_box'));
});

const host = process.env.SILLYTAVERN_ROOT;
test(
  'independent SillyTavern parsers agree with the reviewed portrait, files and scenarios',
  {
    skip: host ? false : 'Set SILLYTAVERN_ROOT for native readers.',
  },
  async (t) => {
    const fromHost = (path) => import(pathToFileURL(join(host, 'src', path)));
    const { read } = await fromHost('character-card-parser.js');
    const { CharXParser } = await fromHost('charx.js');
    const { ByafParser } = await fromHost('byaf.js');
    const doc = await reviewFixture();
    // The native BYAF reader unconditionally opens ./public/img/ai4.png.
    const cwd = process.cwd();
    t.after(() => process.chdir(cwd));
    process.chdir(host);
    for (const mode of ['profile', 'charx', 'byaf', 'stbyaf']) {
      const file = await prepare(doc, mode);
      const review = await ExportReview.inspect(doc, file);
      const bytes = Buffer.from(file.bytes);
      if (mode === 'profile') {
        const { data } = JSON.parse(read(bytes));
        assert.equal(data.description, doc.card.data.description);
        assert.equal(data.extensions.future_box, undefined);
        assert.deepEqual(review.counts, limited);
        for (const [k, v] of review.profile) assert.equal(data[k], v);
      } else if (mode === 'charx') {
        const { card, avatar, extractedBuffers } = await new CharXParser(bytes).parse();
        assert.deepEqual(avatar, Buffer.from(doc.portrait));
        assert.deepEqual(card.data.extensions.future_box, doc.card.data.extensions.future_box);
        assert.equal(card.data.assets.filter((a) => a.type === 'icon').length, review.counts.portraits);
        for (const [path, data] of extractedBuffers)
          assert.deepEqual(data, Buffer.from(doc.files.get(path)), path);
      } else {
        const { card, images, scenarios, chatBackgrounds } = await new ByafParser(bytes).parse();
        assert.equal(card.data.name, doc.card.data.name);
        assert.equal(card.data.scenario, doc.card.data.scenario);
        assert.equal(images.length, review.counts.portraits);
        assert.equal(scenarios.length, review.counts.scenarios);
        assert.equal(chatBackgrounds.length, review.counts.backgrounds);
        assert.equal(scenarios.flatMap((s) => s.messages).length, review.counts.messages);
        assert.equal(scenarios[0].messages[1].outputs.length - 1, review.counts.alternatives);
        assert.deepEqual(images[0].image, Buffer.from(doc.portrait));
        assert.deepEqual(images[1].image, Buffer.from(doc.files.get('quill-byaf/scenarios/mist.png')));
        assert.equal(card.data.extensions.future_box, undefined);
        assert(review.fields.kept.includes('extensions.future_box'));
      }
    }
  }
);
