// node tests/presets.mjs [--record]. See docs/testing.md for the acceptance rules.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { compareCards, st } from './runtime.mjs';
import { nativeSweep } from './preset-probe.mjs';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const report = path.resolve(import.meta.dirname, '../docs/presets.json');
const record = process.argv.includes('--record');
if (record) {
  assert.equal(fs.realpathSync(path.dirname(report)), path.dirname(report));
  assert(!fs.existsSync(report), 'Evidence exists. Run without --record to verify.');
}
const files = {};
function inventory(kind) {
  const dir = path.join(st, 'default/content/presets', kind);
  assert.equal(fs.realpathSync(dir), dir);
  const list = {};
  for (const name of fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    const file = path.join(dir, name);
    assert.equal(fs.realpathSync(file), file);
    const bytes = fs.readFileSync(file);
    files[kind + '/' + name] = sha(bytes);
    const obj = JSON.parse(bytes);
    const key = ['openai', 'textgen'].includes(kind) ? name.slice(0, -5) : obj.name;
    assert(key && !Object.hasOwn(list, key));
    list[key] = obj;
  }
  return list;
}
const installed = Object.fromEntries(
  ['openai', 'context', 'instruct', 'sysprompt', 'textgen'].map((kind) => [kind, inventory(kind)])
);
const counts = Object.fromEntries(
  Object.entries(installed).map(([kind, presets]) => [kind, Object.keys(presets).length])
);
assert.deepEqual(
  counts,
  { openai: 1, context: 34, instruct: 38, sysprompt: 13, textgen: 6 },
  'Review the shipped preset inventory'
);
const user = 'What is in the water clock?';
const book = 'North pier ledger';
const item = (id, content, position = 0) => ({
  id,
  content,
  keys: ['water clock'],
  constant: false,
  selective: false,
  secondary_keys: [],
  enabled: true,
  insertion_order: 100,
  position: position ? 'after_char' : 'before_char',
  use_regex: false,
  extensions: { position },
});
const data = {
  name: 'Rhea North',
  description: '{{char}} tends the silver garden.',
  personality: 'Curious and softly spoken.',
  scenario: '{{user}} visits the orchard before dusk.',
  first_mes: 'Welcome to the willow gate, {{user}}.',
  mes_example: '<START>\n{{user}}: Which bird was that?\n{{char}}: A pearl finch.',
  alternate_greetings: ['An unopened invitation.'],
  group_only_greetings: ['Gather up the letters.'],
  creator: 'Amber Press',
  creator_notes: 'Use the alternate setting.',
  character_version: 'first spring',
  creator_notes_multilingual: { fr: 'Le printemps arrive.' },
  nickname: 'Cartwheel',
  tags: ['Clockwork'],
  source: ['https://example.org/north-pier'],
  creation_date: 1700000000,
  modification_date: 0,
  system_prompt: 'Use a lilting meter.',
  post_history_instructions: 'End with a river proverb.',
  extensions: {
    depth_prompt: { prompt: 'Remember the blue envelope.', role: 'system', depth: 1 },
    fav: false,
    world: '',
    talkativeness: 0.25,
    sd_character_prompt: { positive: 'brown cape', negative: 'cyan cape' },
    nested: { key: [false, null, 0, 'unpublished detail'] },
  },
  character_book: {
    name: book,
    extensions: {},
    entries: [
      item(1, 'Keep the glass bell dry.'),
      item(2, 'The chimes predict snow.', 1),
      { ...item(3, 'The clock is broken.'), enabled: false },
      { ...item(4, 'A storm is coming.'), keys: ['thunderhead'] },
    ],
  },
};
const positive = {
  description: 'Rhea North tends the silver garden.',
  personality: data.personality,
  scenario: 'Ari visits the orchard before dusk.',
  opening: 'Welcome to the willow gate, Ari.',
  exampleUser: 'Which bird was that?',
  exampleCharacter: 'A pearl finch.',
  note: data.extensions.depth_prompt.prompt,
  system: data.system_prompt,
  post: data.post_history_instructions,
  before: data.character_book.entries[0].content,
  after: data.character_book.entries[1].content,
  user,
};
const absent = [
  data.alternate_greetings[0],
  data.group_only_greetings[0],
  data.creator,
  data.creator_notes,
  data.creator_notes_multilingual.fr,
  data.character_version,
  data.nickname,
  data.tags[0],
  data.source[0],
  data.character_book.entries[2].content,
  data.character_book.entries[3].content,
  ...Object.values(data.extensions.sd_character_prompt),
  data.extensions.nested.key.at(-1),
  '{{char}}',
  '{{user}}',
];
const baseline = {
  mode: 'text',
  context: 'ChatML',
  instruct: 'ChatML',
  sampling: 'Default',
  system: 'Neutral - Chat',
  enabled: true,
  preferSystem: true,
  preferAfter: true,
  omit: [],
};
const cases = [];
const add = (id, options = {}) => cases.push({ ...baseline, id, ...options });
add('chat/default', { mode: 'chat' });
add('chat/no-overrides', { mode: 'chat', preferSystem: false, preferAfter: false, omit: ['system', 'post'] });
for (const sampling of Object.keys(installed.textgen)) add('sampler/' + sampling, { sampling });
for (const context of Object.keys(installed.context)) add('context/' + context, { context });
for (const instruct of Object.keys(installed.instruct)) add('instruct/' + instruct, { instruct });
for (const context of Object.keys(installed.context))
  if (Object.hasOwn(installed.instruct, context)) add('matched/' + context, { context, instruct: context });
for (const system of Object.keys(installed.sysprompt))
  add('system/' + system, { system, preferSystem: false, omit: ['system'] });
add('control/no-instruct', { instruct: null });
add('control/disabled-system', { enabled: false, omit: ['system', 'post'] });
add('control/no-card-post', { preferAfter: false, omit: ['post'] });
const slots = {
  system: 'system',
  before: 'wiBefore',
  description: 'description',
  personality: 'personality',
  scenario: 'scenario',
  after: 'wiAfter',
};
for (const omit of Object.keys(slots)) {
  const story = installed.context.ChatML.story_string.replace('{{' + slots[omit] + '}}', '');
  assert.notEqual(story, installed.context.ChatML.story_string);
  add('control/no-' + omit, { story, omit: [omit] });
}
add('control/restored');
function check(test, result) {
  assert.equal(result.id, test.id);
  const text = test.mode === 'chat' ? result.prompt.map((m) => m.content).join('\n') : result.prompt;
  for (const [key, marker] of Object.entries(positive))
    assert.equal(text.includes(marker), !test.omit.includes(key), test.id + ' marker ' + key);
  for (const marker of absent) assert(!text.includes(marker), test.id + ' unexpected ' + marker);
  assert(text.indexOf(positive.note) < text.indexOf(user), test.id + ' depth');
  if (!test.omit.includes('post'))
    assert(text.indexOf(user) < text.indexOf(positive.post), test.id + ' post order');
  if (test.mode === 'text') {
    const { temp, top_p, top_k } = installed.textgen[test.sampling];
    assert.deepEqual(result.parameters, { temperature: temp, top_p, top_k }, test.id + ' sampler arguments');
    for (const [name, preset] of Object.entries(installed.sysprompt)) {
      if (!preset.content) continue;
      const expected = preset.content.replaceAll('{{char}}', data.name).replaceAll('{{user}}', 'Ari');
      assert.equal(text.includes(expected), test.id === 'system/' + name, test.id + ' system text ' + name);
    }
  }
}
async function probe(page, [index], phase) {
  const { context, instruct, sysprompt } = installed;
  const output = await page.evaluate(nativeSweep, {
    index,
    cases,
    user,
    book,
    catalog: { context, instruct, sysprompt },
  });
  assert.equal(output.length, cases.length);
  for (const [i, result] of output.entries()) {
    try {
      check(cases[i], result);
    } catch (error) {
      if (process.env.PRESET_DEBUG) console.log(result);
      throw error;
    }
  }
  const fixed = output.find((o) => o.id === 'sampler/Default');
  for (const result of output.filter((o) => o.id.startsWith('sampler/') || o.id === 'control/restored'))
    assert.equal(result.prompt, fixed.prompt, result.id + ' changed the prompt');
  const mutant = { ...fixed, prompt: fixed.prompt.replace(positive.personality, '') };
  assert.throws(
    () =>
      check(
        cases.find((c) => c.id === fixed.id),
        mutant
      ),
    /marker personality/
  );
  console.log(
    'PASS',
    phase,
    output.length,
    'prompts, field markers, sampler parity and intentional personality omission'
  );
  return output;
}
const { results, ...meta } = await compareCards([data], probe, { presets: true });
const prompts = results.map(({ id, prompt }) => [id, sha(JSON.stringify(prompt))]);
const summary = {
  command: 'node tests/presets.mjs',
  node: process.version,
  ...meta,
  sha256: {
    ...meta.sha256,
    inventory: sha(JSON.stringify(files)),
    test: sha(fs.readFileSync(import.meta.filename)),
    probe: sha(fs.readFileSync(new URL('./preset-probe.mjs', import.meta.url))),
  },
  counts,
  pairedPrompts: prompts.length,
  uniquePrompts: new Set(prompts.map(([, hash]) => hash)).size,
  fields: Object.keys(positive),
  negativeMarkers: absent.length,
  omissions: Object.fromEntries(cases.filter((c) => c.omit.length).map((c) => [c.id, c.omit])),
  parameters: Object.fromEntries(
    results.filter((r) => r.id.startsWith('sampler/')).map((r) => [r.id, r.parameters])
  ),
  promptSha256: Object.fromEntries(prompts),
};
console.log(
  'PASS',
  summary.version,
  summary.counts,
  summary.pairedPrompts,
  'paired prompts',
  summary.uniquePrompts,
  'unique',
  meta.sha256.standalone
);
if (record) fs.writeFileSync(report, JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
