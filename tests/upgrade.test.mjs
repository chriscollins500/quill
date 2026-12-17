import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../js/codec.js';
import '../js/card.js';
import '../js/package.js';
import '../js/sample.js';
const info = async (input, card = Cards.normalize(input)) => {
  await import('../js/upgrade.js');
  return Upgrade.inspect(input, card);
};
const aliases = {
  char_name: 'Eos',
  char_persona: 'Cartographer',
  world_scenario: 'A ridge',
  char_greeting: 'Hello, {{user}}!',
  example_dialogue: '<START>\n{{char}}: Dawn.',
  creatorcomment: 'Fiction',
};
const fields = {
  name: 'Eos',
  description: 'Cartographer',
  scenario: 'A ridge',
  first_mes: 'Hello, {{user}}!',
  mes_example: '<START>\n{{char}}: Dawn.',
  creator_notes: 'Fiction',
};
test('nested Gradio aliases and flat cards with a version header recover all prose', async () => {
  for (const original of [
    aliases,
    { data: aliases },
    ...['1', '2', '3'].map((v) => ({ ...aliases, spec: 'chara_card_v' + v, spec_version: v + '.0' })),
  ]) {
    const input = structuredClone(original),
      card = Cards.normalize(input);
    assert.deepEqual(input, original);
    for (const [k, v] of Object.entries(fields)) assert.equal(card.data[k], v, k);
    for (const k of [...Object.keys(aliases), 'spec', 'spec_version'])
      assert(!Object.hasOwn(card.data, k), k);
    assert.deepEqual(Cards.normalize(card), card);
    assert.equal((await info(input, card)).legacy, true);
  }
});
test('old nullable prose and single greetings upgrade without relaxing strict V3 validation', async () => {
  const raw = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: 'Dove',
      description: null,
      creator_notes: null,
      tags: null,
      character_version: 0,
      alternate_greetings: 'Hey',
      character_book: null,
    },
  };
  const card = Cards.normalize(raw);
  assert.equal(card.data.description, '');
  assert.equal(card.data.creator_notes, '');
  assert.deepEqual(card.data.tags, []);
  assert.equal(card.data.character_version, '0');
  assert.deepEqual(card.data.alternate_greetings, ['Hey']);
  assert(!Object.hasOwn(card.data, 'character_book'));
  assert(Cards.validate(raw).errors.length);
  assert.throws(() => Cards.normalize({ ...raw, spec: 'chara_card_v3', spec_version: '3.0' }), /description/);
  assert.throws(() => Cards.normalize({ name: 'Dove', description: [1] }), /description/);
  const report = await info(raw, card);
  assert.match(report.changes.join(' '), /description/i);
  assert.match(report.changes.join(' '), /version/i);
});
test('depth, world and group controls recover from legacy placements and preserve custom siblings', async () => {
  const raw = {
    name: 'A',
    world: 'Sky',
    depth_prompt_prompt: 'Top',
    depth_prompt_depth: 8,
    data: {
      talkativeness: '0',
      fav: true,
      depth_prompt_role: 'assistant',
      depth_prompt: { prompt: 'Nested', future: [0, null] },
      extensions: { depth_prompt: { depth: 0 }, custom: { world: [0, false] } },
    },
  };
  const c = Cards.normalize(raw);
  assert.deepEqual(c.data.extensions, {
    world: 'Sky',
    fav: true,
    talkativeness: 0,
    depth_prompt: { depth: 0, role: 'assistant', prompt: 'Nested', future: [0, null] },
    custom: { world: [0, false] },
  });
  const report = await info(raw, c);
  assert.match(report.warnings.join(' '), /depth/i);
  assert.match(report.warnings.join(' '), /World Info/i);
  assert.equal(Cards.serialize(c).data.extensions.fav, false);
  for (const k of [
    'world',
    'depth_prompt',
    'depth_prompt_role',
    'depth_prompt_prompt',
    'depth_prompt_depth',
    'fav',
    'talkativeness',
  ]) {
    assert(!Object.hasOwn(c, k), k);
    assert(!Object.hasOwn(c.data, k), k);
  }
  assert.deepEqual(Cards.normalize({ name: 'A', world: { custom: true } }).data.world, { custom: true });
});
test('reject unsupported specifications and broken envelopes before any upgrade can mask them', () => {
  for (const input of [
    { spec: 'chara_card_v4', spec_version: '4.0', data: { name: 'X' } },
    { spec: 'chara_card_v3', spec_version: '3.1', data: { name: 'X' } },
    { spec: 'lorebook_v3', data: { name: 'X', entries: [] } },
    { spec: 'other', data: { name: 'X' } },
    { name: 'X', data: [] },
  ])
    assert.throws(() => Cards.normalize(input), /unsupported|character card|version/i);
});
test('review reports hybrid conflicts without leaking prose or unknown keys', async () => {
  const secret = 'NEVER SHOW THIS';
  const raw = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    name: secret,
    description: secret,
    creatorcomment: secret,
    chat: secret,
    extensions: { opaque: { [secret]: true }, depth_prompt: { depth: 9 } },
    data: {
      name: 'P',
      description: '',
      creator_notes: '',
      extensions: { opaque: { [secret]: false }, depth_prompt: { depth: 0 } },
    },
  };
  const card = Cards.normalize(raw),
    report = await info(raw, card);
  assert.equal(card.data.description, '');
  assert.equal(card.data.creator_notes, '');
  assert.deepEqual(card.data.extensions.opaque, { [secret]: false });
  assert(!JSON.stringify(report).includes(secret));
  assert.equal(report.legacy, true);
  assert.match(report.warnings.join(' '), /description/i);
  assert.match(report.warnings.join(' '), /extension/i);
  assert.match(report.changes.join(' '), /chat/i);
  assert(report.changes.length <= 16 && report.warnings.length <= 12);
});
test('the native writer can put a V3 header around V2 data and reports distinguish this from complete V3', async () => {
  const clean = exampleCard(),
    wire = Cards.serialize(clean);
  assert.equal((await info(wire)).legacy, false);
  const thin = Cards.serialize(clean, 2);
  thin.spec = 'chara_card_v3';
  thin.spec_version = '3.0';
  const report = await info(thin);
  assert.equal(report.legacy, true);
  assert.match(report.changes.join(' '), /group/i);
  const bad = structuredClone(wire);
  bad.data.extensions.regex_scripts = [{ scriptName: 'raw', disabled: false }];
  const review = await info(bad);
  assert(review.legacy);
  assert.match(review.warnings.join(' '), /disabled/i);
});
test('upgrades retain all unknown sibling values and portrait through PNG, V3, V2 and CHARX', async () => {
  const raw = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    foreignTop: [null],
    data: {
      ...aliases,
      modification_date: 0,
      foreign: 12,
      extensions: { opaque: { extra: false } },
      character_book: {
        name: 'Birds',
        extra: 0,
        entries: [
          {
            id: 7,
            keys: ['lark'],
            content: 'A bird',
            enabled: true,
            insertion_order: 0,
            extensions: { position: 0, custom: 1 },
            unknown: [null],
          },
        ],
      },
    },
  };
  const source = structuredClone(raw);
  const card = Cards.normalize(raw);
  assert.equal(card.data.name, 'Eos');
  const entry = card.data.character_book.entries[0];
  assert.equal(entry.use_regex, false);
  assert.equal(entry.position, 'before_char');
  const portrait = readFileSync('assets/blank.png');
  for (const format of ['png', 'json', 'charx', 'v2']) {
    const bytes = await CardIO.export({ card, portrait }, format);
    const doc = await CardIO.open(bytes, 'out.' + format);
    assert.equal(doc.raw.spec, format === 'v2' ? 'chara_card_v2' : 'chara_card_v3');
    assert.deepEqual(doc.raw.foreignTop, [null]);
    assert.deepEqual(doc.card.data.extensions.opaque, { extra: false });
    assert.deepEqual(doc.card.data.character_book.entries[0], entry);
    assert.equal(doc.card.data.foreign, 12);
    if (format === 'png' || format === 'charx')
      assert.deepEqual(Buffer.from(doc.portrait), Buffer.from(CardIO.clean(portrait)));
  }
  assert.deepEqual(raw, source);
});
test('conflicts, script repairs, and private metadata are covered for thin wrappers', async () => {
  const card = Cards.serialize(exampleCard());
  card.name = 'Obsolete';
  card.chat = 'old chat';
  card.data.character_book.extensions = null;
  card.data.extensions.talkativeness = '0';
  const review = await info(card);
  assert.equal(review.legacy, true);
  assert.match(review.warnings.join(' '), /name/);
  assert.match(review.changes.join(' '), /lorebook extensions/i);
  const normalized = Cards.normalize(card);
  assert.equal(normalized.data.extensions.talkativeness, 0);
  assert.equal((await info(Cards.serialize(normalized))).legacy, false);
  assert(!Object.hasOwn(normalized, 'chat'));
});
test('a deep extension comparison respects explicit values and never promotes opaque scripts', async () => {
  let branch = [{ opaque: 0 }];
  for (let i = 0; i < 45; i++) branch = [branch];
  const input = {
    name: 'Vela',
    regex_scripts: [{ findRegex: 'hidden' }],
    depth_prompt: { depth: 1, legacy: { a: 0 } },
    extensions: { custom: branch },
    data: { extensions: { custom: structuredClone(branch), depth_prompt: { legacy: { b: false } } } },
  };
  const card = Cards.normalize(input);
  const report = await info(input, card);
  assert(!report.warnings.join('').includes('Conflicting'));
  assert.deepEqual(card.data.extensions.depth_prompt.legacy, { a: 0, b: false });
  assert.deepEqual(card.data.extensions.custom, branch);
  assert.deepEqual(card.regex_scripts, input.regex_scripts);
  assert(!Object.hasOwn(card.data.extensions, 'regex_scripts'));
  const mismatched = structuredClone(input);
  mismatched.data.extensions.custom = [];
  assert.match((await info(mismatched)).warnings.join(' '), /extension/i);
});
test('all 486 mixed prose layouts obey the same precedence and remain stable after export', () => {
  let cases = 0;
  for (const [alias, key] of Object.entries(Cards.aliases)) {
    for (let state = 0; state < 81; state++) {
      const input = {
        spec: 'chara_card_v2',
        spec_version: '2.0',
        data: key === 'name' ? {} : { name: 'Test' },
      };
      const slots = [
        [input, alias],
        [input.data, alias],
        [input, key],
        [input.data, key],
      ];
      let expected = '';
      for (const [i, [obj, name]] of slots.entries()) {
        const mode = Math.floor(state / 3 ** i) % 3;
        if (mode > 0) expected = obj[name] = mode === 1 ? '' : 'value ' + i;
      }
      const canonical = Cards.normalize(input);
      assert.equal(canonical.data[key], expected, alias + ' state ' + state);
      if (canonical.data.name) {
        const exported = Cards.serialize(canonical);
        assert.equal(Cards.normalize(exported).data[key], expected);
      }
      cases++;
    }
  }
  assert.equal(cases, 486);
});
test('only an exact V2 mirror allows PNG-specific legacy recovery and leaves the raw V3 intact', async () => {
  const source = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: 'A',
      description: null,
      first_mes: 'Hello',
      talkativeness: 0,
      world: 'Oasis',
      depth_prompt: { depth: 5, prompt: 'Remember' },
      extensions: { custom: [{ opaque: true }] },
    },
  };
  const upgraded = { ...source, spec: 'chara_card_v3', spec_version: '3.0' };
  const portrait = readFileSync('assets/blank.png');
  const load = (v2, v3 = upgraded) => CardIO.open(CardCodec.writePng(portrait, v2, v3), 'old.png');
  const doc = await load(source);
  assert.deepEqual(doc.raw, upgraded);
  assert.throws(() => Cards.normalize(doc.raw), /description/);
  assert.deepEqual(doc.card, Cards.normalize(source));
  assert.equal(doc.card.data.extensions.talkativeness, 0);
  assert.match((await info(doc.raw, doc.card)).changes.join(' '), /V2.*V3/);
  for (const other of [
    null,
    { ...source, spec_version: '1.0' },
    { ...source, extra: true },
    { ...source, data: { ...source.data, extensions: { custom: [{ opaque: false }] } } },
  ])
    await assert.rejects(load(other), /description/);
  const genuine = { ...upgraded, data: { ...upgraded.data, description: 'V3' } };
  assert.deepEqual((await load(source, genuine)).card, Cards.normalize(genuine));
});
