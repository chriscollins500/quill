import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import '../js/codec.js';
import '../js/card.js';
import '../js/package.js';
import '../js/sample.js';

test('the export gate stops even well-formed PNGs that dropped V3 or V2 data', async () => {
  // Deliberately defective writer still produces valid JSON, correct PNG CRCs and valid specs.
  const card = exampleCard();
  card.data.extensions.plugin = { flags: [0, null, false] };
  const portrait = readFileSync('assets/blank.png');
  for (const [version, mutate, pattern] of [
    [2, (d) => delete d.personality, /data\.personality/],
    [3, (d) => d.extensions.plugin.flags.splice(2, 1), /plugin\.flags/],
    [3, (d) => (d.character_book.entries[0].enabled = false), /entries\[0\]\.enabled/],
    [3, (d) => (d.extensions.plugin.flags[0] = '0'), /plugin\.flags/],
  ]) {
    const faulty = {
      ...CardCodec,
      writePng(image, v2, v3, options) {
        mutate((version === 2 ? v2 : v3).data);
        return CardCodec.writePng(image, v2, v3, options);
      },
    };
    const sandbox = { CardCodec: faulty, Cards, Uint8Array };
    runInNewContext(readFileSync('js/package.js', 'utf8'), sandbox);
    await assert.rejects(sandbox.CardIO.export({ card, portrait }, 'png'), pattern);
  }
  await CardIO.export({ card, portrait }, 'png');
  assert.deepEqual(card.data.extensions.plugin.flags, [0, null, false]);
});
test('V2 preview names actual losses, explicit zero dates and remapped IDs', () => {
  const card = exampleCard();
  card.data.modification_date = 0;
  card.data.character_book.entries[0].id = 'chapter';
  card.data.group_only_greetings = ['Hello'];
  card.data.nickname = 'Mapmaker';
  const warnings = Cards.exportNotes(card, 'v2').join(' ');
  for (const field of ['nickname', 'group greetings', 'modification time', 'text lore IDs'])
    assert(warnings.includes(field));
  assert(!warnings.includes('assets'));
  assert.deepEqual(Cards.exportNotes(card, 'png'), []);
});

const hybrid = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  name: 'Stale',
  creatorcomment: 'Original notes',
  tags: ['A, B', 'C'],
  first_mes: 'Stale greeting',
  system_prompt: 'Keep secrets',
  character_version: '0',
  alternate_greetings: ['Another way in'],
  post_history_instructions: 'Stale',
  extensions: { depth_prompt: { role: 'assistant', depth: 4 }, custom: { f: false } },
  data: {
    name: 'Hybrid',
    first_mes: '',
    post_history_instructions: '',
    extensions: { depth_prompt: { depth: 0 } },
  },
};
test('hybrid V2 metadata moves into missing data fields without reviving stale aliases', async () => {
  const bytes = new TextEncoder().encode(JSON.stringify(hybrid));
  const doc = await CardIO.open(bytes, 'hybrid.json');
  const expected = {
    name: 'Hybrid',
    first_mes: '',
    post_history_instructions: '',
    creator_notes: 'Original notes',
    tags: ['A, B', 'C'],
    system_prompt: 'Keep secrets',
    character_version: '0',
    alternate_greetings: ['Another way in'],
  };
  for (const format of ['json', 'v2', 'png', 'charx']) {
    const wire = await CardIO.export({ ...doc, portrait: readFileSync('assets/blank.png') }, format);
    const { raw } = await CardIO.open(wire, 'roundtrip.' + format);
    for (const [k, v] of Object.entries(expected)) assert.deepEqual(raw.data[k], v, format + ' ' + k);
    assert.deepEqual(raw.data.extensions.depth_prompt, { prompt: '', depth: 0, role: 'assistant' });
    assert.deepEqual(raw.data.extensions.custom, { f: false });
    assert.equal(raw.creatorcomment, expected.creator_notes);
    assert.equal(raw.extensions, undefined);
    assert.equal(raw.system_prompt, undefined);
  }
  const explicit = Cards.normalize({ ...hybrid, data: { ...hybrid.data, tags: [], creator_notes: '' } });
  assert.deepEqual(explicit.data.tags, []);
  assert.equal(explicit.data.creator_notes, '');
});

const complete = {
  scriptName: 'Greet',
  findRegex: '/hi/g',
  replaceString: 'hello',
  placement: [2],
  trimStrings: ['  '],
  disabled: false,
  substituteRegex: 0,
};
test('scoped scripts without an ID gain a stable ID without changing the enable flag', () => {
  const card = exampleCard();
  card.data.extensions.regex_scripts = [
    complete,
    { ...complete, disabled: true },
    { scriptName: 'Partial', disabled: false },
  ];
  const out = Cards.serialize(card);
  const [a, b, c] = out.data.extensions.regex_scripts;
  assert.equal(a.disabled, false);
  assert.equal(b.disabled, true);
  assert.equal(c.disabled, true);
  assert.ok(a.id && b.id && c.id && a.id !== b.id);
  assert.deepEqual(a.trimStrings, ['  ']);
  assert.deepEqual(Cards.serialize(out).data.extensions.regex_scripts, out.data.extensions.regex_scripts);
});
test('legacy regex macro flags normalize to the numeric modes accepted by SillyTavern', () => {
  const card = exampleCard();
  card.data.extensions.regex_scripts = [true, false, '0', '1', '2'].map((substituteRegex, i) => ({
    ...complete,
    id: String(i),
    substituteRegex,
  }));
  const scripts = Cards.serialize(card).data.extensions.regex_scripts;
  assert.deepEqual(
    scripts.map((s) => s.substituteRegex),
    [1, 0, 0, 1, 2]
  );
  card.data.extensions.regex_scripts[0].substituteRegex = 'unknown';
  assert.throws(() => Cards.normalize(card), /substituteRegex/);
});
test('sample text, all metadata and lore match the original example', async () => {
  const { card } = await CardIO.open(readFileSync('examples/Lyra Vale.png'), 'Lyra.png');
  const sample = exampleCard();
  for (const c of [card, sample]) {
    delete c.data.modification_date;
    delete c.data.creation_date;
  }
  assert.deepEqual(sample, card);
});
