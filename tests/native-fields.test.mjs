import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import '../js/codec.js';
import '../js/card.js';
import '../js/package.js';
import '../js/sample.js';
globalThis.UI = {};
await import('../js/lore.js');

test('hybrid extensions retain nested siblings but never revive an explicit null, empty or zero', () => {
  const result = Cards.normalize({
    extensions: {
      chub: { full_path: 'a/b' },
      risuai: { source: ['risurealm:abc'] },
      sd_character_prompt: { negative: 'fog' },
      thirdParty: { context: { flag: true, rate: 4 }, labels: ['old'] },
    },
    data: {
      name: 'A',
      extensions: {
        chub: { count: 3 },
        risuai: { custom: 1 },
        sd_character_prompt: { positive: 'sun' },
        thirdParty: { context: { rate: 0 }, labels: [] },
      },
    },
  });
  const e = result.data.extensions;
  assert.equal(Cards.characterSource(e), 'https://chub.ai/characters/a/b');
  assert.deepEqual(e.risuai, { source: ['risurealm:abc'], custom: 1 });
  assert.deepEqual(e.sd_character_prompt, { positive: 'sun', negative: 'fog' });
  assert.deepEqual(e.thirdParty, { context: { flag: true, rate: 0 }, labels: [] });
  assert.equal(
    Cards.normalize({ extensions: e, data: { name: 'A', extensions: { sd_character_prompt: null } } }).data
      .extensions.sd_character_prompt,
    null
  );
});
test('only complete legacy scripts inherit native enablement and inert rules receive warnings', () => {
  const complete = {
    scriptName: 'rule',
    findRegex: '/cat/g',
    replaceString: 'dog',
    trimStrings: [],
    placement: [1],
  };
  const card = Cards.normalize({
    name: 'Mira',
    extensions: { regex_scripts: [complete, { findRegex: 'x' }] },
  });
  const [script, broken] = card.data.extensions.regex_scripts;
  assert.equal(script.disabled, false);
  assert.equal(broken.disabled, true);
  const second = { ...script, placement: [4], minDepth: 3, maxDepth: 2 };
  card.data.extensions.regex_scripts.push(second);
  const text = Cards.validate(card).warnings.join(' ');
  for (const hint of ['ID', 'placement', 'depth']) assert(text.includes(hint), hint);
  assert.deepEqual(Cards.serialize(card).data.extensions.regex_scripts[2], second);
});
test('native World Info without the selective and probability switches keeps its activation semantics', () => {
  const original = {
    uid: 0,
    key: ['x'],
    keysecondary: ['y'],
    content: 'v',
    probability: 0,
    groupWeight: null,
  };
  const item = (w) => loreSection.importBook(JSON.stringify({ entries: { 0: w } }), 'Test').entries[0];
  const e = item(original);
  assert.equal(e.selective, false);
  assert.equal(e.extensions.useProbability, false);
  assert.equal(e.extensions.group_weight, null);
  assert.equal(e.extensions.probability, 0);
  const enabled = item({ ...original, selective: true, useProbability: true });
  assert.equal(enabled.selective, true);
  assert.equal(enabled.extensions.useProbability, true);
});
const portrait = fs.readFileSync('assets/blank.png');
test('the SD extension can unshare the character prompt without breaking the card', async () => {
  const card = exampleCard();
  card.data.extensions.sd_character_prompt = null;
  for (const format of ['json', 'v2', 'png', 'charx']) {
    const bytes = await CardIO.export({ card, portrait }, format);
    const { raw } = await CardIO.open(bytes, 'card.' + format);
    assert.equal(raw.data.extensions.sd_character_prompt, null);
  }
  card.data.extensions.sd_character_prompt = { positive: 4 };
  assert.throws(() => Cards.normalize(card), /positive/);
});
test('SillyTavern source precedence stays independent from V3 provenance', () => {
  const e = {
    chub: { full_path: 'a/b' },
    pygmalion_id: 123,
    github_repo: 'a/b',
    source_url: 'https://example.org/',
    risuai: { source: ['risurealm:abc'] },
    perchance_data: { slug: 'p' },
  };
  for (const [key, url] of [
    ['chub', 'https://chub.ai/characters/a/b'],
    ['pygmalion_id', 'https://pygmalion.chat/123'],
    ['github_repo', 'https://github.com/a/b'],
    ['source_url', 'https://example.org/'],
    ['risuai', 'https://realm.risuai.net/character/abc'],
    ['perchance_data', 'https://perchance.org/ai-character-chat?data=p'],
  ]) {
    assert.equal(Cards.characterSource(e), url);
    delete e[key];
  }
  assert.equal(Cards.characterSource(e), '');
});
test('all 22 V3 data fields and every ST extension, book and script field retain custom siblings', async () => {
  const card = exampleCard(),
    d = card.data;
  const shape = Cards.schema.properties.data.properties;
  Object.assign(d, {
    nickname: 'L',
    source: ['unknown:abc'],
    assets: [{ name: 'snow', type: 'emotion', ext: 'png', uri: 'https://example.org/n.png', notes: '❄' }],
    creator_notes_multilingual: { de: 'Prüfung', en: 'English' },
    group_only_greetings: ['Welcome all.'],
    modification_date: 0,
  });
  const script = {
    id: '1',
    scriptName: 's',
    findRegex: '/q/g',
    replaceString: 'z',
    trimStrings: ['  '],
    placement: [2],
    disabled: true,
    markdownOnly: false,
    promptOnly: false,
    runOnEdit: true,
    substituteRegex: 0,
    minDepth: null,
    maxDepth: 2,
  };
  const b = d.character_book,
    entry = b.entries[0];
  Object.assign(b, { description: 'book', scan_depth: 0, token_budget: 100, recursive_scanning: false });
  Object.assign(entry, { case_sensitive: true, name: 'Lore', priority: 0 });
  const wi = shape.character_book.properties.entries.items.properties.extensions.properties;
  for (const [k, v] of Object.entries(wi))
    entry.extensions[k] =
      v.enum?.[0] ??
      (v.type === 'string'
        ? 'q'
        : v.type === 'array'
          ? ['normal']
          : [v.type].flat().includes('boolean')
            ? false
            : 0);
  entry.extensions.case_sensitive = true;
  entry.extensions.position = 1;
  Object.assign(d.extensions, {
    sd_character_prompt: { positive: 'dawn', negative: 'smoke' },
    regex_scripts: [script],
    chub: { full_path: 'a/b', other: 2 },
    pygmalion_id: 3,
    source_url: 'example',
    github_repo: 'a/b',
    risuai: { source: ['risurealm:000', 'other'], custom: [null, false, 0] },
    perchance_data: { slug: 'p', extra: 0 },
  });
  const check = (supplied, model) =>
    assert.deepEqual(Object.keys(supplied).sort(), Object.keys(model).sort());
  check(d, shape);
  check(b, shape.character_book.properties);
  check(entry, shape.character_book.properties.entries.items.properties);
  check(d.extensions, shape.extensions.properties);
  check(script, shape.extensions.properties.regex_scripts.items.properties);
  for (const format of ['png', 'json', 'charx', 'v2']) {
    const out = await CardIO.open(await CardIO.export({ card, portrait }, format), 'out.' + format);
    const expected = structuredClone(d);
    if (format === 'v2')
      for (const key of [
        'nickname',
        'source',
        'assets',
        'group_only_greetings',
        'creation_date',
        'modification_date',
        'creator_notes_multilingual',
      ])
        delete expected[key];
    if (format === 'charx')
      expected.assets.unshift({
        type: 'icon',
        name: 'main',
        uri: 'embeded://assets/icon/images/main.png',
        ext: 'png',
      });
    assert.deepEqual(out.raw.data, expected, format);
  }
});
